-- Staging only. Legacy attachment strings remain intact and resolve to authorized object keys.
begin;
update storage.buckets set public=false, file_size_limit=least(coalesce(file_size_limit,10485760),10485760)
where id='team-chat-files';
do $$begin if not exists(select from storage.buckets where id='team-chat-files' and not public)
 then raise exception 'Private chat bucket missing';end if;end$$;
drop policy if exists "Anyone can read chat files" on storage.objects;
drop policy if exists "Team members can upload chat files" on storage.objects;
drop policy if exists "Users can delete own chat files" on storage.objects;
create function pulse.chat_path(url text) returns text language sql immutable set search_path='' as $$
 select regexp_replace(url,'^https://[^/]+/storage/v1/object/public/team-chat-files/','')
$$;
create function pulse.attachment_visible(object_name text) returns boolean language sql stable security definer set search_path='' as $$
 select exists(select from public.team_chat_messages m
 where m.team_id::text=split_part(object_name,'/',2) and m.user_id::text=split_part(object_name,'/',1)
 and pulse.allowed(m.team_id,'read') and pulse.chat_path(m.attachment_url)=object_name
 and m.created_at>=now()-interval '17 days 12 hours')
$$;
create index pulse_attachment_path on public.team_chat_messages(pulse.chat_path(attachment_url)) where attachment_url is not null;
create policy pulse_download on storage.objects for select to authenticated using
 (bucket_id='team-chat-files' and pulse.attachment_visible(name));
create policy pulse_upload on storage.objects for insert to authenticated with check
 (bucket_id='team-chat-files' and split_part(name,'/',1)=auth.uid()::text
 and name ~ '^[0-9a-f-]+/[0-9a-f-]+/[a-zA-Z0-9_-]+[.][a-zA-Z0-9]{1,12}$'
 and exists(select from public.get_my_team_ids() t where t::text=split_part(name,'/',2) and pulse.allowed(t,'upload')));
create policy pulse_remove_file on storage.objects for delete to authenticated using
 (bucket_id='team-chat-files' and split_part(name,'/',1)=auth.uid()::text and pulse.attachment_visible(name));
-- Restrictive fence also covers any permissive policies installed outside the migrations.
create policy pulse_storage_fence on storage.objects as restrictive for select to public
 using(bucket_id<>'team-chat-files' or (auth.uid() is not null and pulse.attachment_visible(name)));
create policy pulse_storage_no_overwrite on storage.objects as restrictive for update to public
 using(bucket_id<>'team-chat-files') with check(bucket_id<>'team-chat-files');
create function pulse.chat_guard() returns trigger language plpgsql security definer set search_path='' as $$
begin
 if auth.uid() is distinct from new.user_id or not pulse.allowed(new.team_id,'collaborate') then
   raise exception 'Cannot post to workspace' using errcode='42501'; end if;
 new.created_at:=now();
 if new.attachment_url is not null then
  if not pulse.allowed(new.team_id,'upload') or split_part(new.attachment_url,'/',1)<>new.user_id::text
     or split_part(new.attachment_url,'/',2)<>new.team_id::text
     or not exists(select from storage.objects where bucket_id='team-chat-files' and name=new.attachment_url)
  then raise exception 'Attachment outside scope' using errcode='42501'; end if;
 end if;
 return new;
end $$;
create trigger pulse_chat_validate before insert on public.team_chat_messages for each row execute function pulse.chat_guard();
create policy pulse_own_chat_delete on public.team_chat_messages as restrictive for delete to authenticated
 using(pulse.allowed(team_id,'collaborate') and user_id=auth.uid() and created_at>=now()-interval '2 minutes');
create policy pulse_current_chat on public.team_chat_messages as restrictive for select to authenticated
 using(pulse.allowed(team_id,'read') and created_at>=now()-interval '17 days 12 hours');
create or replace function public.get_team_chat_messages(p_team_id uuid)
 returns table(id uuid, team_id uuid,user_id uuid,message text,created_at timestamptz,
 sender_name text,sender_email text,sender_avatar_url text,attachment_url text,attachment_name text,
 attachment_type text,attachment_size bigint)
 language sql security definer stable set search_path='' as $$
 select m.id,m.team_id,m.user_id,m.message,m.created_at,p.name,p.email,p.avatar_url,
 m.attachment_url,m.attachment_name,m.attachment_type,m.attachment_size
 from public.team_chat_messages m left join public.profiles p on p.id=m.user_id
 where m.team_id=p_team_id and pulse.allowed(p_team_id,'read')
 and m.created_at>=now()-interval '17 days 12 hours' order by m.created_at asc limit 200
$$;

-- Legacy transcripts are never assumed public. Keep ownerless rows for records review.
alter table public.meeting_transcripts add column team_id uuid references public.teams,
 add column visibility text not null default 'private' check(visibility in ('private','team','public')),
 add constraint transcript_owner_scope check((visibility='team')=(team_id is not null));
insert into pulse.quarantine select 'transcript',id::text,'unverified ownership'
 from public.meeting_transcripts where created_by is null;
drop index public.meeting_transcripts_state_session_meeting_key;
create unique index pulse_transcript_scope on public.meeting_transcripts
 (state,session_id,meeting_id,visibility,team_id,(case when visibility='private' then created_by end))
 nulls not distinct where meeting_id is not null;
create trigger pulse_recording_scope before update on public.meeting_transcripts for each row
 execute function pulse.lock_scope('created_by','team_id','visibility','state','session_id','meeting_id');
create function pulse.transcript_access(v text,t uuid,creator uuid,write_access boolean) returns boolean
 language sql stable set search_path='' as $$
 select case when v='public' then not write_access and auth.uid() is not null
 when v='team' then pulse.allowed(t,case when write_access then 'collaborate' else 'read' end)
 else creator=auth.uid() end
$$;
create policy pulse_transcripts on public.meeting_transcripts as restrictive for all to authenticated
 using(pulse.transcript_access(visibility,team_id,created_by,false))
 with check(pulse.transcript_access(visibility,team_id,created_by,true));
create policy pulse_transcript_create on public.meeting_transcripts as restrictive for insert to authenticated
 with check(created_by=auth.uid() and visibility<>'public');
create policy pulse_segments on public.meeting_transcript_segments as restrictive for all to authenticated
 using(exists(select from public.meeting_transcripts t where t.id=transcript_id))
 with check(exists(select from public.meeting_transcripts t where t.id=transcript_id
 and pulse.transcript_access(t.visibility,t.team_id,t.created_by,true)));
create policy pulse_favorites on public.meeting_favorites as restrictive for all to authenticated
 using(exists(select from public.meeting_transcripts t where t.id=transcript_id));
create policy pulse_alerts on public.meeting_alerts as restrictive for all to authenticated
 using(transcript_id is null or exists(select from public.meeting_transcripts t where t.id=transcript_id
 and t.state=meeting_alerts.state and t.session_id=meeting_alerts.session_id));
-- A social lead remains visible only while personally tracked or tracked in this workspace.
create policy pulse_alert_scope on public.notifications as restrictive for select to authenticated
 using(type is distinct from 'x_early_alert' or
 exists(select from public.tracked_bill_ids p where p.user_id=auth.uid() and p.state=notifications.state
 and p.session_id=notifications.session_id and p.bill_number=notifications.bill_id)
 or exists(select from public.team_bills t where t.state=notifications.state
 and t.session_id=notifications.session_id and t.bill_number=notifications.bill_id));
-- Workers must prove the requesting principal can still work on this transcript.
create function public.pulse_worker_authorized(p_id uuid) returns boolean language sql stable security definer set search_path='' as $$
 select exists(select from public.meeting_transcripts t join auth.users u on u.id=t.created_by
 where t.id=p_id and t.status in ('requested','live') and u.email_confirmed_at is not null
 and (t.visibility='private' or (t.visibility='team' and exists(
 select from public.team_members m join public.teams w on w.id=m.team_id where m.team_id=t.team_id
 and m.user_id=t.created_by and m.status='active' and m.access_role<>'viewer'
 and not exists(select from pulse.quarantine q where q.kind='membership' and q.legacy_key=m.id::text)))))
$$;
revoke execute on function public.pulse_worker_authorized(uuid) from public,anon,authenticated;
grant execute on function public.pulse_worker_authorized(uuid) to service_role;
revoke execute on function pulse.chat_path(text),pulse.chat_guard(),pulse.attachment_visible(text),
 pulse.transcript_access(text,uuid,uuid,boolean) from public,anon,authenticated;
grant execute on function pulse.attachment_visible(text),pulse.transcript_access(text,uuid,uuid,boolean) to authenticated;
commit;
