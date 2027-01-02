-- Keep the existing workflow owner, workspace, daily limit and review rules.
-- Extend only the follow-up branch. Replacing in place preserves grants and callers.
create or replace function pulse.wf_source_ok(r pulse.wf_reviews) returns boolean language sql stable set search_path='' as $$
 select case r.kind
 when 'bill' then exists(select from pulse.wf_events e join public.legislative_bill_cache c
    on c.state=e.jurisdiction and c.session_id=e.session_id and c.legiscan_id=e.source_id and c.bill_number=e.bill
    where e.id::text=r.source_id and e.jurisdiction=r.jurisdiction and e.session_id=r.session_id
    and pulse.wf_tracks(r.owner_id,r.team_id,r.jurisdiction,r.session_id,e.bill,e.source_id))
 when 'hearing' then exists(select from public.meeting_agenda_workspaces a
    where a.id::text=r.source_id and a.user_id=r.owner_id and a.state=r.jurisdiction and a.session_id=r.session_id
    and a.updated_at=(r.evidence->>'observed')::timestamptz)
 when 'followup' then exists(select from public.meeting_transcripts t
    where t.id::text=r.source_id and t.state=r.jurisdiction and t.session_id=r.session_id and t.status='completed'
    and (t.visibility='public' or (t.visibility='private' and t.created_by=r.owner_id and r.team_id is null)
      or (t.visibility='team' and t.team_id=r.team_id))
    and t.updated_at=(r.evidence->>'observed')::timestamptz)
   or exists(select from public.ga_meeting_briefs g
    where r.jurisdiction='GA' and g.session_id=r.session_id and g.status='ready'
     and g.video_id=r.evidence->>'video' and r.source_id='broadcast:'||g.video_id
     and g.updated_at=(r.evidence->>'observed')::timestamptz)
 when 'deadline' then exists(select from pulse.wf_tasks t where t.id::text=r.source_id and t.state='open'
    and t.team_id is not distinct from r.team_id and t.jurisdiction=r.jurisdiction and t.session_id=r.session_id
    and (t.owner_id=r.owner_id or t.shared) and t.updated_at=(r.evidence->>'observed')::timestamptz)
 when 'email' then exists(select from public.email_lists l where l.user_id=r.owner_id and l.id=r.source_id
     and l.recipients=r.recipients and coalesce(l.extra->>'is_active','true')='true')
 else false end
$$;

create or replace function pulse.wf_candidates(r pulse.wf_rules)
returns table(source_id text,revision text,evidence jsonb,title text,body text,reason text,priority smallint)
language plpgsql stable set search_path='' as $$
begin
 if r.kind='bill' then
  return query
   select e.id::text, e.id::text, jsonb_build_object('bill',e.bill,'previous',e.prior,'current',e.current_value,
    'type',e.kind,'observed',e.observed_at,'provider_id',e.source_id,'url',c.payload->>'url',
    'documents',case when e.current_document is not null then jsonb_build_array(e.prior_document,e.current_document) end),
    e.bill||case e.kind when 'version' then ' · LC changed' when 'document' then ' · Compare source documents' else ' · Status changed' end,
    left(concat_ws(chr(10),c.payload->>'title',e.prior||case when e.kind='document' then ' / ' else ' → ' end||e.current_value,
      case when e.kind='version' then 'Compare the two source documents before interpreting changes.'
        when e.kind='document' then 'The files differ. Verify their headers and dates before inferring any change or sequence.'
        else 'Status change only. No text change inferred.' end,
      'Source record '||e.source_id||' · '||r.jurisdiction||' / '||r.session_id),40000),
    case when r.team_id is null then 'You track this bill.' else 'The selected office tracks this bill.' end,3::smallint
   from pulse.wf_events e join public.legislative_bill_cache c on c.state=e.jurisdiction and c.session_id=e.session_id
    and c.bill_number=e.bill and c.legiscan_id=e.source_id
   where e.jurisdiction=r.jurisdiction and e.session_id=r.session_id and e.observed_at>=r.activated_at
     and pulse.wf_tracks(r.owner_id,r.team_id,e.jurisdiction,e.session_id,e.bill,e.source_id)
   order by e.observed_at;
 elsif r.kind='hearing' then
  return query
   select a.id::text,extract(epoch from a.updated_at)::text,
    jsonb_build_object('meeting',a.meeting_id,'when',a.meeting_start,'observed',a.updated_at,'url',a.agenda_url,
      'type',case when a.updated_at>a.created_at then 'agenda_updated' else 'hearing_scheduled' end,
      'stale',a.updated_at<now()-interval '1 day' or a.agenda_url is null),
    left(a.committee_name||' · Hearing brief',250),
    left(concat_ws(chr(10),a.meeting_title,
     to_char(a.meeting_start at time zone r.zone,'YYYY-MM-DD HH24:MI')||' '||r.zone,a.location,
     case when a.updated_at<now()-interval '1 day' or a.agenda_url is null
      then 'Verify the agenda and time. This saved snapshot is old or lacks a source link.' end,
     'Agenda snapshot · '||coalesce(nullif(array_to_string(a.official_agenda_bill_numbers,', '),''),'No verified bill references.'),
     (select string_agg(b.bill_number||' — '||coalesce(b.payload->>'title','Title unavailable'),chr(10) order by b.bill_number)
       from public.legislative_bill_cache b where b.state=r.jurisdiction and b.session_id=r.session_id
         and b.bill_number=any(a.official_agenda_bill_numbers)),
     'Review bill text and prepare questions before the hearing.'),40000),
    'A saved agenda falls within your '||r.lead_hours||'-hour preparation window.',2::smallint
   from public.meeting_agenda_workspaces a where a.user_id=r.owner_id and a.state=r.jurisdiction and a.session_id=r.session_id
    and a.meeting_start>now() and a.meeting_start<=now()+make_interval(hours=>r.lead_hours) order by a.meeting_start;
 elsif r.kind='followup' then
  return query
   select t.id::text,extract(epoch from t.updated_at)::text,
    jsonb_build_object('type','meeting_completed','meeting',t.meeting_id,'transcript',t.id,'observed',t.updated_at,'url',t.video_url),
    left(t.title||' · Follow-up',250),
    left(concat_ws(chr(10),'Review proposed actions against the recording. Speakers are unverified.',
      coalesce((select string_agg(coalesce('['||s.start_ms/1000||'s] ','[Time unavailable] ')||
       left(s.text,600),chr(10) order by s.seq) from (select seq,start_ms,text from public.meeting_transcript_segments
       where transcript_id=t.id and text ~* '(follow[ -]?up|please|amend|request|action|deadline|[?])' order by seq limit 15) s),
       'No timestamped action cues. Review the transcript manually.'),
       'Confirm each owner and deadline before creating tasks.'),40000),
    'A completed recording in the selected session is ready for review.',2::smallint
    from public.meeting_transcripts t where t.state=r.jurisdiction and t.session_id=r.session_id and t.status='completed'
     and t.updated_at>=r.activated_at and (t.visibility='public' or (t.visibility='private' and t.created_by=r.owner_id and r.team_id is null)
       or (t.visibility='team' and t.team_id=r.team_id)) order by t.updated_at;
  -- A public recording only produces a draft when a completed transcript has an
  -- actual follow-up excerpt. A check, live stream or partial transcript cannot.
  return query
   select 'broadcast:'||g.video_id,extract(epoch from g.updated_at)::text,
    jsonb_build_object('type','broadcast_ready','video',g.video_id,'observed',g.updated_at,
      'url','https://vimeo.com/'||g.video_id,'date',g.meeting_date),
    left(g.title,230)||' · Follow-up',
    concat_ws(chr(10),'Check these transcript excerpts against the recording.',cues.passages,
      'Confirm who is responsible and when the work is due before creating a task.'),
    'New Georgia meeting notes include a possible follow-up.',2::smallint
   from public.ga_meeting_briefs g
   cross join lateral (
    select string_agg(coalesce('['||c.at_sec||'s] ','')||c.excerpt,chr(10) order by c.seq) as passages
    from (select case when e.item->>'seconds' ~ '^[0-9]{1,7}([.][0-9]+)?$' then e.item->>'seconds' end as at_sec,
      left(btrim(e.item->>'quote'),600) as excerpt, e.seq
      from jsonb_array_elements(g.notes->'entries') with ordinality as e(item,seq)
      where e.item->>'label'='Follow-up' and btrim(e.item->>'quote')<>''
      order by e.seq limit 10) c
   ) cues
   where r.jurisdiction='GA' and g.session_id=r.session_id and g.status='ready'
    and g.updated_at>=r.activated_at and cues.passages is not null
   order by g.updated_at,g.video_id;
 elsif r.kind='deadline' then
  return query
   select d.id::text,extract(epoch from d.updated_at)::text,
    jsonb_build_object('type','task_due','task',d.id,'when',d.due_at,'observed',d.updated_at),d.title,
    'Due '||to_char(d.due_at at time zone r.zone,'YYYY-MM-DD HH24:MI')||' '||r.zone,
    'An open assignment is due within your reminder window.',3::smallint
   from pulse.wf_tasks d where d.jurisdiction=r.jurisdiction and d.session_id=r.session_id
    and d.team_id is not distinct from r.team_id and (d.owner_id=r.owner_id or d.shared) and d.state='open'
    and d.due_at between now()-interval '1 day' and now()+make_interval(hours=>r.lead_hours) order by d.due_at;
 end if;
end $$;

revoke all on function pulse.wf_source_ok(pulse.wf_reviews),pulse.wf_candidates(pulse.wf_rules)
 from public,anon,authenticated;
