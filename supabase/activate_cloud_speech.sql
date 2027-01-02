-- Run as database owner after the Render build passes. No service key or
-- microphone access is required. Replace the fixed destination in the table
-- constraint as well if moving the application to a different host.
update pulse.speech_dispatch set enabled=true,
  endpoint='https://legistrack-ga.onrender.com/api/internal/cloud-speech' where id=1;
select pulse.dispatch_speech(true);

-- Check this result after the job completes before enabling recurring work.
-- select result,finished_at from pulse.speech_dispatch where id=1;
-- The one-time probe uses pinned public test speech. It publishes no notes.
-- For a successful deployment, run the following block separately.
do $activation$
begin
  if not exists(select from pulse.speech_dispatch where id=1 and result='verified'
       and finished_at>=sent_at and finished_at>now()-interval '30 minutes')
    then raise exception 'Verify cloud inference first'; end if;
  perform cron.schedule('legivo-cloud-speech','* * * * *',$job$select pulse.dispatch_speech();$job$);
end
$activation$;
