-- Optional one-shot test. Run manually as the operator after deploying
-- the matching Render build. No client or schedule starts this automatically.
-- Uses the public 3 March 2026 Georgia House recording 1170095830.
-- Replays the audio twice (growing playlist, then complete archive), using
-- the existing service, CPU and media transfer budget. Writes only to isolated
-- test tables and the shared dispatch lease. The schedule removes itself.
-- A second launch fails closed so a finished report cannot be overwritten.
do $start$
begin
  if not exists(select 1 from pulse.speech_dispatch where id=1 and enabled) then
    raise exception 'Enable the cloud speech worker first';
  end if;
  insert into public.legivo_replay_runs(id) values(1);
  perform cron.schedule('legivo-one-time-replay','30 seconds',$job$
    do $finish$
    begin
      if not pulse.tick_replay() then
        perform cron.unschedule('legivo-one-time-replay');
      end if;
    end;
    $finish$;
  $job$);
  perform pulse.tick_replay();
end;
$start$;

-- Inspect progress without returning the dispatch credential.
select phase,attempts,started_at,finished_at,error_code,events
from public.legivo_replay_runs where id=1;
