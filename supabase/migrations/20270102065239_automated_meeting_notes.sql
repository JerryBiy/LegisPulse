-- Public legislative broadcasts only. No integration with user captures, private
-- notes or office data. Scheduler requests expire and can only be claimed once.
create table public.ga_meeting_briefs (
  video_id text primary key check (video_id ~ '^[1-9][0-9]{5,14}$'),
  session_id integer not null check (session_id>0),
  meeting_date date not null,
  chamber text not null check(chamber in ('House','Senate')),
  title text not null check(length(title) between 1 and 360),
  status text not null check(status in ('live','pending','partial','ready')),
  origin text check(origin in ('vimeo','commons','whisper')),
  commons_id text check(commons_id ~ '^meeting:[0-9]{4}-[0-9]{2}-[0-9]{2}/[a-z0-9-]+$'),
  notes jsonb not null default '{"entries":[],"bills":[]}'::jsonb,
  turns jsonb not null default '[]'::jsonb,
  checked_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  created_at timestamptz not null default now(),
  check(jsonb_typeof(turns)='array' and jsonb_array_length(turns)<=30000),
  check(jsonb_typeof(notes->'entries')='array' and jsonb_typeof(notes->'bills')='array'),
  check(status not in ('partial','ready') or (origin is not null and jsonb_array_length(notes->'entries')>0))
);
create index ga_meeting_briefs_history on public.ga_meeting_briefs(session_id,meeting_date desc);
create index ga_meeting_briefs_queue on public.ga_meeting_briefs(status,checked_at);
alter table public.ga_meeting_briefs enable row level security;
revoke all on public.ga_meeting_briefs from public,anon,authenticated;
grant select on public.ga_meeting_briefs to authenticated;
grant select,insert,update,delete on public.ga_meeting_briefs to service_role;
create policy read_ga_meeting_briefs on public.ga_meeting_briefs for select to authenticated
 using ((select auth.uid()) is not null and
   (select public.pulse_context()->'selected'->>'state')='GA' and
   session_id=(select (public.pulse_context()->'selected'->>'session_id')::int));

create table public.legivo_sweep_control (
  id int primary key check(id=1),
  enabled boolean not null default false,
  endpoint text check(endpoint ~ '^https://[a-z0-9]{20}\.supabase\.co/functions/v1/meeting-sweep$'),
  nonce uuid, requested_at timestamptz, started_at timestamptz, finished_at timestamptz,
  cycle bigint not null default 0, report jsonb not null default '{}',
  device_hash text check(device_hash ~ '^[a-f0-9]{64}$'), device_seen timestamptz,
  rooms text[] not null default '{}'
);
alter table public.legivo_sweep_control enable row level security;
revoke all on public.legivo_sweep_control from public,anon,authenticated;
grant select,update on public.legivo_sweep_control to service_role;
create policy scheduler_only on public.legivo_sweep_control for all to service_role using(true) with check(true);
insert into public.legivo_sweep_control(id) values (1);

-- Called only by the database owner. The activation script installs pg_net.
create or replace function pulse.request_meeting_sweep() returns boolean
language plpgsql security invoker set search_path='' as $$
declare job public.legivo_sweep_control;
begin
  update public.legivo_sweep_control
    set nonce=gen_random_uuid(),requested_at=clock_timestamp(),cycle=cycle+1
  where id=1 and enabled and endpoint is not null and
    (requested_at is null or finished_at>=requested_at or requested_at<now()-interval '3 minutes')
  returning * into job;
  if not found then return false; end if;
  -- Keep summaries and source links. Expire cached text first when space
  -- is tight. A late correction must leave the archived notes readable.
  if job.cycle%48=0 then
    with ranked as (
      select video_id,meeting_date,
        sum(pg_column_size(turns)) over (order by meeting_date desc,video_id) bytes
      from public.ga_meeting_briefs where status='ready' and jsonb_array_length(turns)>0
    )
    update public.ga_meeting_briefs b set turns='[]' from ranked r
      where b.video_id=r.video_id and (r.bytes>24000000 or r.meeting_date<current_date-60);
    delete from public.ga_meeting_briefs where status='pending' and meeting_date<current_date-30;
  end if;
  perform net.http_post(url:=job.endpoint,headers:='{"Content-Type":"application/json"}'::jsonb,
    body:=jsonb_build_object('ticket',job.nonce),timeout_milliseconds:=95000);
  return true;
end $$;
revoke all on function pulse.request_meeting_sweep() from public,anon,authenticated,service_role;
