-- Each POST carries a single-use nonce. The caller cannot supply an input URL,
-- a transcription, a video ID, or an identity. Only public broadcasts qualify.
alter table public.ga_meeting_briefs drop constraint ga_meeting_briefs_origin_check;
alter table public.ga_meeting_briefs add constraint ga_meeting_briefs_origin_check
  check(origin in ('vimeo','commons','whisper','zipformer'));
create table pulse.speech_dispatch (
  id integer primary key check(id=1),
  enabled boolean not null default false,
  endpoint text check(endpoint='https://legistrack-ga.onrender.com/api/internal/cloud-speech'),
  ticket uuid, sent_at timestamptz, lease uuid, claimed_at timestamptz,
  video_id text, check_only boolean not null default false,
  byte_day date, daily_bytes bigint not null default 0,
  finished_at timestamptz, result text, successful_windows bigint not null default 0
);
insert into pulse.speech_dispatch(id) values(1);
create table pulse.speech_progress (
  video_id text primary key references public.ga_meeting_briefs(video_id) on delete cascade,
  cursor_data jsonb not null default '{}', updated_at timestamptz, retry_at timestamptz,
  failures integer not null default 0
);
alter table pulse.speech_dispatch enable row level security;
alter table pulse.speech_progress enable row level security;
revoke all on pulse.speech_dispatch,pulse.speech_progress from public,anon,authenticated,service_role;

create function pulse.issue_speech_ticket(probe boolean default false) returns uuid
language plpgsql security invoker set search_path='' as $$
declare
  v_video text;
  job pulse.speech_dispatch;
  current_day date:=(now() at time zone 'UTC')::date;
  token uuid:=gen_random_uuid();
begin
  select * into job from pulse.speech_dispatch where id=1 for update;
  if not job.enabled or (job.ticket is not null and job.sent_at>now()-interval '3 minutes')
    or (job.lease is not null and job.claimed_at>now()-interval '4 minutes')
    or not exists (select from public.legivo_sweep_control where id=1 and enabled)
    then return null; end if;
  if not probe then
    -- Recheck live rooms first. A 30-minute grace period lets replays acquire free captions.
    if job.byte_day=current_day and job.daily_bytes>=512*1024*1024 then return null; end if;
    select b.video_id into v_video from public.ga_meeting_briefs b
      left join pulse.speech_progress p on p.video_id=b.video_id
      where b.status in ('live','pending','partial') and (b.origin is null or b.origin in ('zipformer','whisper'))
        and b.meeting_date>=current_day-14 and b.meeting_date<=current_day
        and (b.status='live' or b.origin is not null or b.updated_at<=now()-interval '30 minutes')
        and (p.retry_at is null or p.retry_at<=now())
      order by (b.status='live') desc,p.updated_at asc nulls first,b.meeting_date desc,b.video_id limit 1;
    if not found then return null; end if;
  end if;
  update pulse.speech_dispatch set video_id=v_video,ticket=token,sent_at=now(),lease=null,
    check_only=probe,byte_day=current_day,daily_bytes=case when byte_day=current_day then daily_bytes else 0 end
    where id=1;
  return token;
end
$$;

create function pulse.dispatch_speech(probe boolean default false) returns boolean
language plpgsql security invoker set search_path='' as $$
declare token uuid; dest text;
begin
  select endpoint into dest from pulse.speech_dispatch where id=1 and enabled;
  if dest is null then return false; end if;
  token:=pulse.issue_speech_ticket(probe);
  if token is null then return false; end if;
  perform net.http_post(url:=dest,headers:='{"Content-Type":"application/json"}'::jsonb,
    body:=jsonb_build_object('ticket',token),timeout_milliseconds:=120000);
  return true;
end
$$;

create function public.claim_cloud_speech(p_ticket uuid) returns jsonb
language plpgsql security definer set search_path='' as $$
declare job pulse.speech_dispatch; payload jsonb;
begin
  update pulse.speech_dispatch set ticket=null,lease=gen_random_uuid(),claimed_at=now()
    where id=1 and enabled and ticket=p_ticket and sent_at>=now()-interval '3 minutes'
    returning * into job;
  if not found then return null; end if;
  if job.check_only then return jsonb_build_object('lease',job.lease,'check_only',true); end if;
  select jsonb_build_object('lease',job.lease,'video_id',b.video_id,'status',b.status,
    'position',coalesce(p.cursor_data,'{}'::jsonb)) into payload
    from public.ga_meeting_briefs b left join pulse.speech_progress p on p.video_id=b.video_id
    where b.video_id=job.video_id and b.status in ('live','pending','partial')
    and (b.origin is null or b.origin in ('zipformer','whisper'));
  if payload is null then update pulse.speech_dispatch set lease=null where id=1; end if;
  return payload;
end
$$;

create function public.finish_cloud_speech(p_lease uuid,p_result text,p_position jsonb,p_bytes integer)
returns boolean language plpgsql security definer set search_path='' as $$
declare job pulse.speech_dispatch; tries integer; delay_seconds integer;
begin
  if p_result not in ('verified','busy','waiting','failed','advanced','complete','silent','superseded')
    or p_bytes not between 0 and 40000000 or length(p_position::text)>512 then raise exception 'Invalid speech status'; end if;
  update pulse.speech_dispatch set result=p_result,finished_at=now(),daily_bytes=daily_bytes+p_bytes,
    successful_windows=successful_windows+case when p_result in ('advanced','complete') then 1 else 0 end,lease=null
    where id=1 and lease=p_lease returning * into job;
  if not found then return false; end if;
  if job.check_only or not exists(select from public.ga_meeting_briefs where video_id=job.video_id) then return true; end if;
  select failures into tries from pulse.speech_progress where video_id=job.video_id;
  tries:=case when p_result in ('failed','waiting') then least(coalesce(tries,0)+1,8) else 0 end;
  delay_seconds:=case when p_result='silent' then 86400 when p_result='busy' then 120
    when p_result='superseded' then 60 when tries>0 then least(60*power(2,tries-1),10800)::int else 0 end;
  insert into pulse.speech_progress(video_id,cursor_data,updated_at,retry_at,failures)
    values(job.video_id,coalesce(p_position,'{}'),now(),now()+delay_seconds*interval '1 second',tries)
    on conflict(video_id) do update set updated_at=excluded.updated_at,retry_at=excluded.retry_at,
      failures=excluded.failures,cursor_data=coalesce(p_position,pulse.speech_progress.cursor_data);
  return true;
end
$$;
revoke all on function pulse.issue_speech_ticket(boolean),pulse.dispatch_speech(boolean),
  public.claim_cloud_speech(uuid),public.finish_cloud_speech(uuid,text,jsonb,integer) from public,anon,authenticated,service_role;
grant execute on function public.claim_cloud_speech(uuid),public.finish_cloud_speech(uuid,text,jsonb,integer) to service_role;
