begin;
-- Ambient collaboration, retrieval and alerts are limited to the approved session too.
-- Personal bill hydration, explicit legacy import and cross-session comparisons remain available.
create function pulse.in_session(s text,sid bigint) returns boolean language sql stable security definer set search_path='' as $$
 select exists(select from pulse.contexts c join pulse.jurisdictions j on c.state=j.code and j.enabled
  where c.principal=auth.uid() and c.state=s and c.session_id=sid)
$$;
revoke execute on function pulse.in_session(text,bigint) from public,anon;
grant execute on function pulse.in_session(text,bigint) to authenticated;
do $$ declare n text;
begin
 foreach n in array array['team_bills','meeting_notes','meeting_transcripts','meeting_alerts','notifications',
 'meeting_observations','user_committee_assignments','meeting_agenda_workspaces'] loop
 execute format('create policy pulse_session_only on public.%I as restrictive for all to authenticated
   using (pulse.in_session(state, session_id)) with check (pulse.in_session(state,session_id))',n);
 end loop;
end $$;

-- Roster updates are mediated by the existing RPC signatures, with a final trigger boundary.
create function pulse.management_scope() returns trigger language plpgsql security definer set search_path='' as $$
begin
 if auth.uid() is null then return coalesce(new,old);end if;
 if tg_table_name='teams' then
   if not pulse.allowed(old.id,'roles') then raise exception 'Office selection required' using errcode='42501'; end if;
   if tg_op='UPDATE' and new.name is distinct from old.name then
     update pulse.organizations set name=new.name where id=old.id and provisional;
   end if;
   insert into pulse.audit(actor,team_id,event,record_key) values(auth.uid(),old.id,'team.'||lower(tg_op),old.id::text);
 elsif old.status='pending_approval' and exists(select from public.teams where id=old.team_id)
 and not pulse.allowed(old.team_id,'roles') then
   raise exception 'Owner approval required' using errcode='42501';
 end if;
 return coalesce(new,old);
end $$;
revoke execute on function pulse.management_scope() from public,anon,authenticated;
create trigger pulse_management before update or delete on public.teams for each row execute function pulse.management_scope();
create trigger pulse_approval before update or delete on public.team_members for each row
 when (old.status='pending_approval') execute function pulse.management_scope();

-- Explicitly prevent new filename writes and edits from bypassing the attachment lifecycle.
revoke update on public.team_chat_messages from public,anon,authenticated;
grant execute on function pulse.chat_path(text) to authenticated;
create policy pulse_storage_add_fence on storage.objects as restrictive for insert to authenticated with check
 (bucket_id<>'team-chat-files' or (split_part(name,'/',1)=auth.uid()::text
  and name ~ '^[0-9a-f-]+/[0-9a-f-]+/[a-zA-Z0-9_-]+[.][a-zA-Z0-9]{1,12}$'
  and exists(select from public.get_my_team_ids() t where t::text=split_part(name,'/',2) and pulse.allowed(t,'upload'))));
create policy pulse_storage_delete_fence on storage.objects as restrictive for delete to authenticated using
 (bucket_id<>'team-chat-files' or (split_part(name,'/',1)=auth.uid()::text and pulse.attachment_visible(name)));
create policy pulse_anon_chat_storage_fence on storage.objects as restrictive for all to anon
 using(bucket_id<>'team-chat-files') with check(bucket_id<>'team-chat-files');

-- Team assignment and authorship must be grounded in current membership.
create policy pulse_track_identity on public.team_bills as restrictive for insert to authenticated
 with check(added_by=auth.uid());
create trigger pulse_track_creator before update on public.team_bills for each row
 execute function pulse.lock_scope('added_by','legiscan_id');
create function pulse.assignment_scope() returns trigger language plpgsql security definer set search_path='' as $$
begin
 if nullif(new.policy_assistant::text,'') is not null and not exists(select from public.team_members m
   where m.team_id=new.team_id and m.status='active' and m.user_id::text=new.policy_assistant::text
    and not exists(select from pulse.quarantine q where q.kind='membership' and q.legacy_key=m.id::text))
 then raise exception 'Assignee outside workspace' using errcode='42501'; end if;
 return new;
end $$;
create trigger pulse_assignment_scope before insert or update of policy_assistant on public.team_bills
 for each row execute function pulse.assignment_scope();
revoke execute on function pulse.assignment_scope() from public,anon,authenticated;

-- Older hosted installations may lack the profile repair policy from 001.
-- The profile binding trigger in 044 derives the email from the signed-in account.
drop policy if exists "Users can insert their own profile" on public.profiles;
create policy "Users can insert their own profile" on public.profiles for insert to authenticated
 with check ((select auth.uid())=id);

-- Avatar URLs still work. The Storage API only needs to list the caller's own files for upserts.
drop policy if exists "Anyone can read profile avatars" on storage.objects;
create policy pulse_own_avatar on storage.objects for select to authenticated
 using (bucket_id='profile-avatars' and (storage.foldername(name))[1]=(select auth.uid())::text);

-- Restrict internal functions even on projects that automatically grant new RPCs.
-- my_team_ids is an optional legacy helper, separate from the active get_my_team_ids.
do $$ declare f regprocedure;
begin
 for f in select p.oid::regprocedure from pg_proc p where p.pronamespace='public'::regnamespace
 and p.pronargs=0 and p.proname in ('handle_new_user','my_team_ids','trg_assign_team_code',
 'update_bill_lc_history_timestamp','update_calendar_event_timestamp','update_ga_meetings_cache_timestamp',
 'update_meeting_transcript_timestamp','generate_unique_team_code','set_meeting_note_comment_metadata',
 'set_meeting_workflow_metadata') loop
   execute format('revoke execute on function %s from public,anon,authenticated',f);
   execute format('alter function %s set search_path to %L',f,'');
 end loop;
end $$;
revoke execute on function public.hydrate_cached_session_bills(text,bigint),
 public.sync_session_bills(text,bigint,jsonb) from public,anon;
grant execute on function public.hydrate_cached_session_bills(text,bigint),
 public.sync_session_bills(text,bigint,jsonb) to authenticated;
commit;
