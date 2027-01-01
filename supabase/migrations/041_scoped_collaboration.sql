-- Preserve legacy identifiers. Limit collaboration to the selected, still-active workspace.
begin;
revoke insert,update,delete,truncate,references,trigger on public.teams,public.team_members from anon,authenticated;
drop policy if exists "Users can activate their own invite" on public.team_members;
create policy selected_roster on public.team_members as restrictive for select to authenticated
 using(pulse.allowed(team_id,'read'));
create policy selected_team on public.teams as restrictive for select to authenticated
 using(pulse.allowed(id,'read'));
-- Controllers do not get direct write access to membership rows.
create function pulse.membership_event() returns trigger language plpgsql security definer set search_path='' as $$
declare t uuid:=coalesce(new.team_id,old.team_id); m uuid:=coalesce(new.id,old.id);
begin
 insert into pulse.audit(actor,team_id,event,record_key)
 values(auth.uid(),t,'membership.'||lower(tg_op)||'.'||coalesce(new.status,'removed')||'.'||coalesce(new.access_role,old.access_role),m::text);
 if tg_op='DELETE' or (tg_op='UPDATE' and old.status='active' and new.status<>'active') then
  update pulse.contexts set team_id=null where principal=old.user_id and team_id=old.team_id;
 end if;
 return null;
end $$;
create trigger pulse_members after insert or update or delete on public.team_members
 for each row execute function pulse.membership_event();

create function public.invite_workspace_member(p_team uuid,p_email text) returns public.team_members
 language plpgsql security definer set search_path='' as $$
declare result public.team_members; mail text:=lower(btrim(p_email));
begin
 if not pulse.allowed(p_team,'manage') or mail !~ '^[^[:space:]@]+@[^[:space:]@]+[.][^[:space:]@]+$'
    or length(mail)>254 then raise exception 'Invite denied' using errcode='42501'; end if;
 perform 1 from public.teams where id=p_team for update;
 if exists(select from public.team_members where team_id=p_team and lower(email)=mail
   and (status<>'pending' or invite_expires_at>now())) then raise exception 'Already invited or active'; end if;
 delete from public.team_members where team_id=p_team and lower(email)=mail and status='pending'
 and invite_expires_at<=now();
 insert into public.team_members(team_id,email,status,role,invite_expires_at)
 values(p_team,mail,'pending','member',now()+interval '7 days') returning * into result;
 return result;
end $$;
create or replace function public.get_my_pending_invites()
 returns table(id uuid,team_id uuid,invite_email text,role text,status text,team_name text)
 language sql stable security definer set search_path='' as $$
 select m.id,m.team_id,m.email,m.role,m.status,t.name from public.team_members m
 join public.teams t on t.id=m.team_id join auth.users u on lower(u.email)=lower(m.email)
 where u.id=auth.uid() and u.email_confirmed_at is not null and m.status='pending'
 and m.invite_expires_at>now()
$$;
create function public.accept_workspace_invite(p_invite uuid) returns uuid
 language plpgsql security definer set search_path='' as $$
declare t uuid;
begin
 select team_id into t from public.get_my_pending_invites() where id=p_invite;
 perform 1 from public.teams where id=t for update;
 if t is null or exists(select from public.team_members where team_id=t and user_id=auth.uid() and status='active')
 then raise exception 'Invite unavailable' using errcode='42501'; end if;
 update public.team_members m set status='active',user_id=auth.uid(),joined_at=now(),invite_expires_at=null,
 role='member',access_role='member' where m.id=p_invite and m.team_id=t and m.status='pending'
 and m.invite_expires_at>now() and lower(m.email)=(select lower(email) from auth.users where id=auth.uid() and email_confirmed_at is not null);
 if not found then raise exception 'Invite unavailable'; end if;
 return t;
end $$;
revoke execute on function public.accept_my_team_invites() from public,anon,authenticated;
create function public.set_workspace_role(p_member uuid,p_role text) returns void
 language plpgsql security definer set search_path='' as $$
declare t uuid;
begin
 select team_id into t from public.team_members where id=p_member and role='member' and status='active'
 and user_id<>auth.uid() for update;
 if not pulse.allowed(t,'roles') or p_role='owner' then raise exception 'Role change denied' using errcode='42501'; end if;
 delete from pulse.grants where membership=p_member;
 update public.team_members set access_role=p_role where id=p_member;
end $$;
create or replace function public.remove_team_member(member_id uuid) returns void
 language plpgsql security definer set search_path='' as $$
begin
 delete from public.team_members m where m.id=member_id and m.role<>'owner'
 and pulse.allowed(m.team_id,'manage') and (m.access_role<>'admin' or pulse.allowed(m.team_id,'roles'))
 and not exists(select from public.teams t where t.id=m.team_id and t.created_by=m.user_id);
 if not found then raise exception 'Removal denied' using errcode='42501'; end if;
end $$;
-- Distinct, immutable scopes. A private draft and a shared copy never share comments.
do $$ declare con text;
begin
 select conname into strict con from pg_constraint where conrelid='public.meeting_notes'::regclass
 and contype='u' and pg_get_constraintdef(oid)='UNIQUE (author_id, state, session_id, meeting_id, bill_number)';
 execute format('alter table public.meeting_notes drop constraint %I',con);
end $$;
alter table public.meeting_notes add constraint pulse_note_identity
 unique nulls not distinct(author_id,state,session_id,meeting_id,bill_number,team_id);
create function pulse.lock_scope() returns trigger language plpgsql set search_path='' as $$
declare k text;
begin
 foreach k in array tg_argv loop
  if to_jsonb(old)->k is distinct from to_jsonb(new)->k then raise exception 'Scope is immutable' using errcode='42501';end if;
 end loop;
 return new;
end $$;
create trigger pulse_note_scope before update on public.meeting_notes for each row
 execute function pulse.lock_scope('team_id','visibility','author_id','meeting_id','state','session_id','bill_number');
create trigger pulse_comment_scope before update on public.meeting_note_comments for each row
 execute function pulse.lock_scope('note_id','author_id');
create policy pulse_notes on public.meeting_notes as restrictive for all to authenticated
 using ((visibility='private' and team_id is null and author_id=auth.uid()) or (visibility='team' and pulse.allowed(team_id,'read')))
 with check(author_id=auth.uid() and ((visibility='private' and team_id is null) or (visibility='team' and pulse.allowed(team_id,'collaborate'))));
create policy pulse_note_delete on public.meeting_notes as restrictive for delete to authenticated
 using(team_id is null or pulse.allowed(team_id,'collaborate'));
create or replace function public.can_read_meeting_note(p_note_id uuid) returns boolean
 language sql stable security invoker set search_path='' as $$
 select exists(select from public.meeting_notes where id=p_note_id)
$$;
create or replace function public.can_comment_on_meeting_note(p_note_id uuid) returns boolean
 language sql stable security invoker set search_path='' as $$
 select exists(select from public.meeting_notes where id=p_note_id and visibility='team' and pulse.allowed(team_id,'collaborate'))
$$;
create policy pulse_comments on public.meeting_note_comments as restrictive for all to authenticated
 using(public.can_read_meeting_note(note_id)) with check(public.can_comment_on_meeting_note(note_id));
create policy pulse_delete_comment on public.meeting_note_comments as restrictive for delete to authenticated
 using(public.can_comment_on_meeting_note(note_id));
create policy pulse_team_write on public.team_bills as restrictive for all to authenticated
 using(pulse.allowed(team_id,'read')) with check(pulse.allowed(team_id,'track'));
create policy pulse_team_delete on public.team_bills as restrictive for delete to authenticated using(pulse.allowed(team_id,'track'));
create policy pulse_team_update on public.team_bills as restrictive for update to authenticated using(pulse.allowed(team_id,'track'));
create trigger pulse_bill_scope before update on public.team_bills for each row
 execute function pulse.lock_scope('team_id','state','session_id','bill_number');
-- Legacy return signature retained. Never select a teammate's private bills row.
create or replace function public.get_team_bills_data(p_state text,p_session_id bigint,p_bill_numbers text[])
 returns setof public.bills language sql stable security invoker set search_path='' as $$
 select (jsonb_populate_record(null::public.bills,jsonb_build_object(
 'id',coalesce(c.state||':'||c.session_id||':'||c.legiscan_id,t.id::text),
 'bill_number',t.bill_number,'legiscan_id',t.legiscan_id,'state',t.state,'session_id',t.session_id,
 'title',coalesce(c.payload->>'title',t.bill_number),'status',c.payload->>'status',
 'description',c.payload->>'description','chamber',c.payload->>'chamber',
 'bill_type',c.payload->>'bill_type','sponsor',c.payload->>'sponsor',
 'last_action',c.payload->>'last_action','last_action_date',c.payload->>'last_action_date'
 ))).* from public.team_bills t left join public.legislative_bill_cache c
 on c.state=t.state and c.session_id=t.session_id and c.bill_number=t.bill_number
 and (t.legiscan_id is null or t.legiscan_id=c.legiscan_id)
 where t.state=upper(trim(p_state)) and t.session_id=p_session_id and t.bill_number=any(p_bill_numbers)
 and pulse.allowed(t.team_id,'read')
$$;

-- Do not grant automatic RPC access to anonymous callers.
do $$ declare f regprocedure;
begin
 for f in select oid::regprocedure from pg_proc where pronamespace='public'::regnamespace and
 proname in ('set_workspace_role','invite_workspace_member','accept_workspace_invite','get_my_pending_invites',
 'get_my_owned_team_ids','get_my_team_ids','get_team_bills_data','remove_team_member','create_team',
 'decline_my_team_invite','join_team_by_code','approve_join_request','decline_join_request',
 'leave_my_team','rename_team','get_team_member_profiles','get_team_chat_messages','send_team_chat_message',
 'can_read_meeting_note','can_comment_on_meeting_note') loop
 execute format('revoke execute on function %s from public,anon',f);
 execute format('grant execute on function %s to authenticated',f);
 end loop;
end $$;
revoke execute on function public.cleanup_old_chat_messages() from public,anon,authenticated;
revoke execute on function pulse.membership_event(),pulse.lock_scope() from public,anon,authenticated;
commit;
