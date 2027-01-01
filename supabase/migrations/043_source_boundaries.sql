-- Only service jobs can publish shared provider material. Browser refreshes keep personal enrichment.
begin;
do $$ declare n text;
begin
 foreach n in array array['legislative_bill_cache','bill_session_sync_state','bill_lc_history','ga_meetings_cache',
  'legislative_events','x_posts','x_feed_sync_state','x_bill_movements','x_unmatched_posts'] loop
 execute format('revoke insert, update, delete, truncate, references, trigger on public.%I from public,authenticated,anon',n);
 end loop;
 for n in select tablename from pg_tables where schemaname='public' and rowsecurity loop
 execute format('revoke truncate, references, trigger on public.%I from public,authenticated,anon',n);
 end loop;
end $$;
revoke execute on function public.sync_legislative_bill_cache(text,bigint,jsonb) from public,anon,authenticated;
revoke execute on function public.record_x_bill_early_alert(text,bigint,text,text,integer,jsonb) from public,anon,authenticated;
-- User-specific GA calendar refreshes cannot poison shared cached schedules.
create table public.meeting_observations (
  user_id uuid not null default auth.uid() references auth.users(id) on delete cascade,
  state text not null, session_id bigint not null, id text not null, start_time timestamptz not null, data jsonb not null,
  foreign key(state,session_id) references public.bill_session_sync_state(state,session_id),
  primary key(user_id,state,session_id,id)
);
alter table public.meeting_observations enable row level security;
revoke all on public.meeting_observations from public,anon,authenticated;
grant select,insert,update,delete on public.meeting_observations to authenticated;
create policy own_observations on public.meeting_observations for all to authenticated
 using(user_id=auth.uid()) with check(user_id=auth.uid());
-- Authorize entity identifiers on direct writes. Do not silently change any legacy association.
create function pulse.check_bill() returns trigger language plpgsql security definer set search_path='' as $$
declare ref text:=upper(regexp_replace(new.bill_number,'[[:space:]]','','g'));
begin
 if not exists(select from public.bill_session_sync_state s join pulse.jurisdictions j on j.code=s.state
  where j.enabled and s.state=new.state and s.session_id=new.session_id) then
   raise exception 'Unregistered session' using errcode='42501';
 end if;
 if exists(select from pulse.items i where i.state=new.state and i.session_id=new.session_id
  and ((i.upstream_id=new.legiscan_id and i.item_type||i.identifier is distinct from ref)
    or (i.item_type||i.identifier=ref and new.legiscan_id is not null and i.upstream_id<>new.legiscan_id))) then
   raise exception 'Conflicting bill identity' using errcode='23514';
 end if;
 return new;
end $$;
create trigger pulse_check_personal before insert or update of state,session_id,bill_number,legiscan_id
 on public.tracked_bill_ids for each row execute function pulse.check_bill();
create trigger pulse_check_team before insert or update of state,session_id,bill_number,legiscan_id
 on public.team_bills for each row execute function pulse.check_bill();
create trigger pulse_check_metadata before insert or update of state,session_id,bill_number,legiscan_id
 on public.user_bill_metadata for each row execute function pulse.check_bill();

-- Route note search, explicit export and future tools through the same scoped predicate.
create function public.workspace_evidence(p_team uuid,p_note uuid,p_action text,p_query text default '')
returns table(id uuid,body_html text) language plpgsql security invoker set search_path='' as $$
begin
 if p_action not in ('read','search','export','ai_read','notify') or not pulse.allowed(p_team,
   case when p_action='search' then 'read' else p_action end,p_note::text)
 then raise exception 'Action unavailable' using errcode='42501'; end if;
 return query select n.id,n.body_html from public.meeting_notes n where n.team_id=p_team and
 (p_note is null or n.id=p_note) and position(lower(p_query) in lower(n.body_html))>0
 order by n.updated_at desc limit 50;
end $$;
revoke execute on function public.workspace_evidence(uuid,uuid,text,text) from public,anon;
grant execute on function public.workspace_evidence(uuid,uuid,text,text) to authenticated;
revoke execute on function pulse.check_bill() from public,anon,authenticated;

-- Exclude a stale or offboarded principal at the database write boundary too.
create function pulse.guard_worker() returns trigger language plpgsql security definer set search_path='' as $$
begin
 if auth.uid() is null and not public.pulse_worker_authorized(new.transcript_id)
 then raise exception 'Recording is no longer authorized' using errcode='42501'; end if;
 return new;
end $$;
create trigger pulse_guard_segment before insert on public.meeting_transcript_segments for each row
 execute function pulse.guard_worker();
revoke execute on function pulse.guard_worker() from public,anon,authenticated;
commit;
