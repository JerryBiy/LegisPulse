-- A single fixed, public committee recording for an operator-only integration test.
-- Neither relation is used by the meeting library, event delivery or user searches.
create table public.legivo_replay_meetings (
  like public.ga_meeting_briefs including defaults including constraints,
  primary key(video_id),
  check(video_id='1170095830' and meeting_date=date '2026-03-03')
);
create table public.legivo_replay_runs (
  id integer primary key check(id=1),
  phase text not null default 'live' check(phase in ('live','recording','done','failed')),
  ticket uuid,
  started_at timestamptz not null default now(),
  next_at timestamptz not null default now(),
  finished_at timestamptz,
  attempts int not null default 0,
  position jsonb not null default '{}',
  events jsonb not null default '[]',
  live_copy jsonb,
  error_code text
);
alter table public.legivo_replay_meetings enable row level security;
alter table public.legivo_replay_runs enable row level security;
revoke all on public.legivo_replay_meetings,public.legivo_replay_runs from anon,authenticated,service_role,public;
grant select,insert,update on public.legivo_replay_meetings to service_role;
grant select,update on public.legivo_replay_runs to service_role;

-- No schedule is installed by this migration. One expiring run, no public trigger.
create function pulse.tick_replay() returns boolean
language plpgsql security invoker set search_path='' as $$
declare r public.legivo_replay_runs; token uuid; dest text;
begin
  select * into r from public.legivo_replay_runs where id=1 for update;
  if not found or r.phase in ('done','failed') then return false; end if;
  if now()-r.started_at>interval '24 minutes' or r.attempts>=16 then
    update public.legivo_replay_runs set phase='failed',finished_at=now(),error_code='timeout',ticket=null where id=1;
    return false;
  end if;
  if now()<r.next_at then return true; end if;
  -- Real work has priority. Stop dispatching the fixture if a real live event begins.
  if exists(select from public.ga_meeting_briefs where status='live' and checked_at>now()-interval '30 minutes')
    then return true; end if;
  select endpoint into dest from pulse.speech_dispatch where id=1 and enabled;
  if dest is null then return false; end if;
  token:=pulse.issue_speech_ticket(true);
  if token is null then return true; end if;
  update public.legivo_replay_runs set ticket=token,attempts=attempts+1 where id=1;
  perform net.http_post(url:=dest,headers:='{"Content-Type":"application/json"}'::jsonb,
    body:=jsonb_build_object('ticket',token,'replay',true),timeout_milliseconds:=120000);
  return true;
end
$$;
revoke all on function pulse.tick_replay() from public,anon,authenticated,service_role;
