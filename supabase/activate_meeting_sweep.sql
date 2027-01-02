-- Run as project owner once the meeting-sweep function has been deployed.
-- pg_cron and pg_net must be available on this Supabase instance.
-- Replace PROJECT_REF with the public project reference. No service keys.
create extension if not exists pg_net with schema extensions;
update public.legivo_sweep_control
  set endpoint='https://PROJECT_REF.supabase.co/functions/v1/meeting-sweep',enabled=true where id=1;
select cron.schedule('legivo-public-meetings','*/3 * * * *',$job$
  select pulse.request_meeting_sweep()
    where extract(minute from now())::int % 15=0
       or (extract(isodow from now() at time zone 'America/New_York')<=5
           and extract(hour from now() at time zone 'America/New_York') between 6 and 22)
       or exists(select 1 from public.ga_meeting_briefs
           where status='live' and checked_at>now()-interval '3 hours');
$job$);
select pulse.request_meeting_sweep();
