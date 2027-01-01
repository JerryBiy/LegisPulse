-- Durable, review-only automations. Scope comes from a confirmed account and pulse.contexts.
-- The browser has no grants on queue, audit or memory tables. Service jobs never adopt a user JWT.
begin;
create table pulse.wf_rules (
 id uuid primary key default gen_random_uuid(),
 owner_id uuid not null references auth.users on delete cascade,
 team_id uuid references pulse.workspaces on delete cascade,
 jurisdiction text not null, session_id bigint not null,
 kind text not null check(kind in ('bill','hearing','followup','deadline')),
 status text not null check(status in ('active','paused','cancelled','suggested','rejected')),
 zone text not null default 'America/New_York', lead_hours int not null default 24 check(lead_hours between 1 and 168),
 daily_limit int not null default 10 check(daily_limit between 1 and 50),
 created_at timestamptz not null default now(), activated_at timestamptz, next_at timestamptz,
 version int not null default 1, attempts int not null default 0, reason text,
 foreign key(jurisdiction,session_id) references public.bill_session_sync_state(state,session_id),
 unique nulls not distinct(owner_id,team_id,jurisdiction,session_id,kind)
);
create index wf_due on pulse.wf_rules(next_at) where status='active';
create index wf_bill_watchers on pulse.wf_rules(jurisdiction,session_id) where status='active' and kind='bill';
create table pulse.wf_tasks (
 id uuid primary key default gen_random_uuid(), owner_id uuid references auth.users on delete cascade not null,
 team_id uuid references pulse.workspaces on delete cascade,
 jurisdiction text not null,session_id bigint not null,shared boolean not null default false,
 title text not null check(length(trim(title)) between 1 and 180),
 due_at timestamptz, state text not null default 'open' check(state in ('open','done','cancelled')),
 created_at timestamptz not null default now(), updated_at timestamptz not null default now(),
 check(not shared or team_id is not null),
 foreign key(jurisdiction,session_id) references public.bill_session_sync_state(state,session_id)
);
create index wf_tasks_scope on pulse.wf_tasks(jurisdiction,session_id,team_id,state,due_at);
create table pulse.wf_events (
 id uuid primary key default gen_random_uuid(),jurisdiction text not null,session_id bigint not null,
 bill text not null, kind text not null check(kind in ('version','status','document')), source_id text not null,
 prior text not null, current_value text not null, observed_at timestamptz not null default clock_timestamp(),
 prior_document uuid references public.research_versions on delete cascade,
 current_document uuid references public.research_versions on delete cascade
);
create index wf_events_scope on pulse.wf_events(jurisdiction,session_id,observed_at);
-- The LC scraper and the text archive may report the same edition in either order.
create unique index wf_edition on pulse.wf_events(jurisdiction,session_id,bill,source_id,
 md5(regexp_replace(upper(prior),'[[:space:]]+','','g')),
 md5(regexp_replace(upper(current_value),'[[:space:]]+','','g'))) where kind='version';
create unique index wf_document_pair on pulse.wf_events(prior_document,current_document)
 where prior_document is not null;
create table pulse.wf_reviews (
 id uuid primary key default gen_random_uuid(), owner_id uuid references auth.users on delete cascade not null,
 team_id uuid references pulse.workspaces on delete cascade,
 jurisdiction text not null,session_id bigint not null,
 kind text not null check(kind in ('bill','hearing','followup','deadline','email')),
 rule_id uuid references pulse.wf_rules on delete cascade,
 source_id text not null, revision text not null, evidence jsonb not null default '{}',
 title text not null check(length(trim(title)) between 1 and 250),
 body text not null check(length(trim(body)) between 1 and 40000),
 reason text not null, priority smallint not null default 1,
 status text not null default 'pending' check(status in ('pending','approved','declined','dismissed')),
 version int not null default 1, created_at timestamptz not null default now(), decided_at timestamptz,
 recipients jsonb,
 foreign key(jurisdiction,session_id) references public.bill_session_sync_state(state,session_id),
 unique nulls not distinct(owner_id,team_id,jurisdiction,session_id,kind,source_id,revision)
);
create index wf_queue on pulse.wf_reviews(owner_id,team_id,jurisdiction,session_id,status,created_at desc);
create index wf_budget on pulse.wf_reviews(rule_id,created_at);
-- A receipt is evidence of internal approval only. This installation has no network delivery path.
create table pulse.wf_outbox (
 review_id uuid primary key references pulse.wf_reviews on delete cascade,
 approved_by uuid not null references auth.users on delete cascade,
 approved_version int not null, approved_at timestamptz not null default now(),
 transport text not null default 'review-only' check(transport='review-only'), mock_receipt_at timestamptz
);
create table pulse.wf_runs (
 id bigint generated always as identity primary key, rule_id uuid not null references pulse.wf_rules on delete cascade,
 version int not null, occurred_at timestamptz not null default now(),
 outcome text not null check(outcome in ('finished','limited','blocked','retry','failed')),
 produced int not null default 0, elapsed_ms numeric not null, issue text
);
create index wf_runs_recent on pulse.wf_runs(rule_id,occurred_at desc);
create index wf_runs_expiry on pulse.wf_runs(occurred_at);
create table pulse.wf_settings (
 owner_id uuid not null references auth.users on delete cascade,team_id uuid references pulse.workspaces on delete cascade,
 jurisdiction text not null,session_id bigint not null,enabled boolean not null default true,
 allow_metrics boolean not null default false,
 unique nulls not distinct(owner_id,team_id,jurisdiction,session_id)
);
create table pulse.wf_memory (
 id uuid primary key default gen_random_uuid(),owner_id uuid not null references auth.users on delete cascade,
 team_id uuid references pulse.workspaces on delete cascade,jurisdiction text not null,session_id bigint not null,
 scope text not null check(scope in ('personal','organization')), kind text not null check(kind in ('priority','format','template')),
 value text not null check(length(trim(value)) between 1 and 2000),
 purpose text not null, origin text not null default 'entered', status text not null default 'approved'
 check(status in ('approved','disabled','rejected')), version int not null default 1,
 created_at timestamptz not null default now(),updated_at timestamptz not null default now(),
 expires_at timestamptz not null, check(scope='personal' or team_id is not null)
);
create index wf_memory_scope on pulse.wf_memory(jurisdiction,session_id,team_id,expires_at);
create table pulse.wf_feedback (
 id uuid primary key default gen_random_uuid(),owner_id uuid not null references auth.users on delete cascade,
 team_id uuid references pulse.workspaces on delete cascade,jurisdiction text not null,session_id bigint not null,
 kind text not null check(length(kind) between 1 and 64), record text check(length(record)<=120),
 verdict text not null check(verdict in ('helpful','dismissed','corrected','edited','approved','declined','completed','rejected','enabled')),
 comment text check(length(comment)<=2000), created_at timestamptz not null default now()
);
create index wf_feedback_scope on pulse.wf_feedback(owner_id,team_id,jurisdiction,session_id,created_at desc);
do $$ declare t text;
begin
 foreach t in array array['wf_rules','wf_tasks','wf_events','wf_reviews','wf_outbox','wf_runs','wf_settings','wf_memory','wf_feedback'] loop
  execute format('alter table pulse.%I enable row level security',t);
  execute format('revoke all on pulse.%I from public,anon,authenticated,service_role',t);
 end loop;
end $$;

-- Capture source changes transactionally. A changed master-list hash alone is not a text revision.
create function pulse.wf_event() returns trigger language plpgsql security definer set search_path='' as $$
declare before_value text; after_value text; v_kind text; upstream text;
begin
 if not exists(select from pulse.wf_rules where jurisdiction=new.state and session_id=new.session_id
    and kind='bill' and status='active') then return null;end if;
 if tg_table_name='bill_lc_history' then
   before_value:=case when tg_op='UPDATE' then old.current_lc else new.previous_lc end;
   after_value:=new.current_lc;
   before_value:=upper(regexp_replace(before_value,'[[:space:]]+',' ','g'));
   after_value:=upper(regexp_replace(after_value,'[[:space:]]+',' ','g'));
   v_kind:='version';
 else
   before_value:=old.payload->>'status';after_value:=new.payload->>'status';v_kind:='status';
 end if;
 if nullif(trim(before_value),'') is null or nullif(trim(after_value),'') is null
   or trim(before_value)=trim(after_value) then return null;end if;
 select legiscan_id into upstream from public.legislative_bill_cache
  where state=new.state and session_id=new.session_id and bill_number=new.bill_number;
 if upstream is not null and (new.legiscan_id is null or new.legiscan_id=upstream) then
  insert into pulse.wf_events(jurisdiction,session_id,bill,kind,source_id,prior,current_value)
   values(new.state,new.session_id,new.bill_number,v_kind,upstream,trim(before_value),trim(after_value))
   on conflict do nothing;
 end if;
 return null;
end $$;
create trigger wf_bill_version after insert or update of current_lc on public.bill_lc_history
 for each row execute function pulse.wf_event();
create trigger wf_bill_status after update of payload on public.legislative_bill_cache
 for each row when ((old.payload->>'status') is distinct from (new.payload->>'status')) execute function pulse.wf_event();

-- Compare only the affected bills after the entire ingestion statement. Equal LC numbers,
-- missing dates and ambiguous OCR never prove a substitution. Retain both document references.
create function pulse.wf_documents() returns trigger language plpgsql security definer set search_path='' as $$
begin
 if not exists(select from pulse.wf_rules where kind='bill' and status='active') then return null;end if;
 with touched as (select distinct state,session_id,bill_number from imported i where document_kind='text'
    and exists(select from pulse.wf_rules where jurisdiction=i.state and session_id=i.session_id
      and kind='bill' and status='active')),
 snapshots as (
   select v.state,v.session_id,v.bill_number,v.id,v.external_id,v.issued,v.lc,v.extraction,v.checksum,
    count(*) over(partition by v.state,v.session_id,v.bill_number,v.external_id) copies,
    count(*) over(partition by v.state,v.session_id,v.bill_number,v.issued) same_day
   from public.research_versions v join touched using(state,session_id,bill_number) where v.document_kind='text'
 ), ordered as (
   select x.*,row_number() over seq pos, lag(x.checksum) over seq newer,
    bool_or(x.issued is null or x.extraction='ocr-review' or x.copies>1)
      over(partition by x.state,x.session_id,x.bill_number) uncertain
   from snapshots x window seq as (partition by x.state,x.session_id,x.bill_number order by x.issued desc nulls last,x.id)
 ), prior as (
   select distinct on (state,session_id,bill_number) * from ordered where checksum<>newer
   order by state,session_id,bill_number,pos
 )
 insert into pulse.wf_events(jurisdiction,session_id,bill,source_id,kind,prior,current_value,prior_document,current_document)
 select n.state,n.session_id,n.bill_number,c.legiscan_id,
   case when not n.uncertain and n.same_day=1 and p.same_day=1 and
     nullif(regexp_replace(upper(n.lc),'[[:space:]]+','','g'),'')<>nullif(regexp_replace(upper(p.lc),'[[:space:]]+','','g'),'')
     then 'version' else 'document' end,
   coalesce(nullif(p.lc,''),'Doc '||p.external_id), coalesce(nullif(n.lc,''),'Doc '||n.external_id),p.id,n.id
 from ordered n join prior p using(state,session_id,bill_number)
 join public.legislative_bill_cache c using(state,session_id,bill_number)
 where n.pos=1 and c.legiscan_id is not null and exists(select from imported i where i.id in (p.id,n.id))
 on conflict do nothing;
 return null;
end $$;
create trigger wf_bill_documents after insert on public.research_versions
 referencing new table as imported for each statement execute function pulse.wf_documents();

create function pulse.wf_active(u uuid,t uuid,s text,sid bigint) returns boolean language sql stable set search_path='' as $$
 select exists(select from auth.users a where a.id=u and a.email_confirmed_at is not null)
 and exists(select from pulse.jurisdictions j join public.bill_session_sync_state d on d.state=j.code
  where j.code=s and d.session_id=sid and j.enabled)
 and (t is null or exists(select from public.team_members m join public.teams w on m.team_id=w.id
  join pulse.roles a on a.code=case when w.created_by=u then 'owner' else m.access_role end
  where m.team_id=t and m.user_id=u and m.status='active' and w.created_by is not null
  and 'read'=any(a.capabilities)
  and not exists(select from pulse.quarantine q where q.kind='membership' and q.legacy_key=m.id::text)))
$$;
create function pulse.wf_tracks(u uuid,t uuid,s text,sid bigint,b text,upstream text)
 returns boolean language sql stable set search_path='' as $$
 select case when t is null then exists(select from public.tracked_bill_ids p where p.user_id=u
   and p.state=s and p.session_id=sid and p.bill_number=b and (p.legiscan_id is null or p.legiscan_id=upstream))
 else exists(select from public.team_bills p where p.team_id=t and p.state=s and p.session_id=sid
   and p.bill_number=b and (p.legiscan_id is null or p.legiscan_id=upstream)) end
$$;
create function pulse.wf_source_ok(r pulse.wf_reviews) returns boolean language sql stable set search_path='' as $$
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
 when 'deadline' then exists(select from pulse.wf_tasks t where t.id::text=r.source_id and t.state='open'
    and t.team_id is not distinct from r.team_id and t.jurisdiction=r.jurisdiction and t.session_id=r.session_id
    and (t.owner_id=r.owner_id or t.shared) and t.updated_at=(r.evidence->>'observed')::timestamptz)
 when 'email' then exists(select from public.email_lists l where l.user_id=r.owner_id and l.id=r.source_id
     and l.recipients=r.recipients and coalesce(l.extra->>'is_active','true')='true')
 else false end
$$;

-- Each candidate is a private draft in the selected workspace. No LLM or external delivery
-- runs in the scheduler. Changing, deleting or revoking a source suppresses stale drafts.
create function pulse.wf_candidates(r pulse.wf_rules)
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

create function pulse.wf_execute(rule_key uuid) returns integer language plpgsql set search_path='' as $$
declare r pulse.wf_rules; remaining int; made int:=0; outcome_label text:='finished'; failure text;
 started timestamptz:=clock_timestamp(); day_start timestamptz;
begin
 select * into r from pulse.wf_rules where id=rule_key and status='active' for update;
 if not found then return 0;end if;
 if not pulse.wf_active(r.owner_id,r.team_id,r.jurisdiction,r.session_id) then
   outcome_label:='blocked';
   update pulse.wf_rules set status='paused',next_at=null,version=version+1 where id=r.id;
 else
  begin
   day_start:=date_trunc('day',now() at time zone r.zone) at time zone r.zone;
   select r.daily_limit-count(*) into remaining from pulse.wf_reviews where rule_id=r.id and created_at>=day_start;
   if remaining>0 then
    insert into pulse.wf_reviews(owner_id,team_id,jurisdiction,session_id,rule_id,kind,source_id,revision,evidence,title,body,reason,priority)
      select r.owner_id,r.team_id,r.jurisdiction,r.session_id,r.id,r.kind,c.source_id,c.revision,c.evidence,c.title,c.body,c.reason,c.priority
      from pulse.wf_candidates(r) c where not exists(select from pulse.wf_reviews prior
       where prior.rule_id=r.id and prior.source_id=c.source_id and prior.revision=c.revision)
      limit remaining on conflict do nothing;
    get diagnostics made=row_count;
   else outcome_label:='limited'; end if;
   update pulse.wf_rules set next_at=case when remaining<=made
     then (date_trunc('day',now() at time zone r.zone)+interval '1 day') at time zone r.zone
     else now()+interval '5 minutes' end, attempts=0 where id=r.id;
  exception when others then
   made:=0;failure:=sqlstate;
   outcome_label:=case when r.attempts>=2 then 'failed' else 'retry' end;
   update pulse.wf_rules set attempts=attempts+1, next_at=case when r.attempts>=2 then null
    else now()+make_interval(mins=>5*(r.attempts+1)) end where id=r.id;
  end;
 end if;
 insert into pulse.wf_runs(rule_id,version,outcome,produced,elapsed_ms,issue)
   values(r.id,r.version,outcome_label,made,round(1000*extract(epoch from clock_timestamp()-started),1),failure);
 return made;
end $$;

create function pulse.workflow_tick() returns integer language plpgsql set search_path='' as $$
declare rule_key uuid; produced int:=0;
begin
 -- No inserts, scans of source tables, or writes on an idle installation.
 if not exists(select from pulse.wf_rules where status='active' and next_at<=now()) then return 0;end if;
 for rule_key in select id from pulse.wf_rules where status='active' and next_at<=now()
  order by next_at limit 20 for update skip locked loop
  produced:=produced+pulse.wf_execute(rule_key);
 end loop;
 return produced;
end $$;

-- Retention must continue even when the last user pauses the last rule.
create function pulse.workflow_expire() returns void language plpgsql set search_path='' as $$
begin
 delete from pulse.wf_memory where expires_at<=now();
 delete from pulse.wf_runs where occurred_at<now()-interval '30 days';
 delete from pulse.wf_feedback where created_at<now()-interval '1 year';
 delete from pulse.wf_events where observed_at<now()-interval '90 days';
 delete from pulse.wf_reviews where created_at<now()-interval '90 days';
end $$;

-- Offboarding must block pending work at once, even if the employee rejoins later.
create function pulse.wf_offboard() returns trigger language plpgsql security definer set search_path='' as $$
begin
 if old.user_id is not null and old.status='active' and (tg_op='DELETE' or new.status<>'active' or new.user_id is distinct from old.user_id) then
   update pulse.wf_rules set status='paused',next_at=null,version=version+1
    where team_id=old.team_id and owner_id=old.user_id and status='active';
   update pulse.wf_reviews set status='dismissed',decided_at=now()
    where team_id=old.team_id and owner_id=old.user_id and status='pending';
 end if;
 return null;
end $$;
create trigger wf_offboard after delete or update of status,user_id on public.team_members
 for each row execute function pulse.wf_offboard();

-- Operator-only transport for synthetic acceptance tests. It has no network privileges or
-- endpoint. A timestamp on the original receipt is the idempotent result.
create function pulse.workflow_mock_delivery(draft_id uuid, expected_version int, confirmed boolean default false)
 returns timestamptz language plpgsql set search_path='' as $$
declare d pulse.wf_reviews; receipt timestamptz;
begin
 if confirmed is distinct from true then raise insufficient_privilege;end if;
 select * into d from pulse.wf_reviews where id=draft_id and version=expected_version and kind='email'
   and status='approved' and created_at>now()-interval '90 days' for update;
 if not found or not pulse.wf_active(d.owner_id,d.team_id,d.jurisdiction,d.session_id)
   or not pulse.wf_source_ok(d)
   or exists(select from jsonb_array_elements_text(d.recipients) address where address !~* '[.]invalid$') then
   raise insufficient_privilege;end if;
 perform 1 from public.email_lists where user_id=d.owner_id and id=d.source_id and recipients=d.recipients
   and coalesce(extra->>'is_active','true')='true' for share;
 if not found then raise insufficient_privilege;end if;
 update pulse.wf_outbox set mock_receipt_at=coalesce(mock_receipt_at,clock_timestamp())
   where review_id=d.id and approved_version=d.version and approved_by=d.owner_id
   returning mock_receipt_at into receipt;
 if not found then raise insufficient_privilege;end if;
 return receipt;
end $$;

-- Aggregate consented outcomes only. No identifiers, prompts, recipient addresses, comments or private text.
create function pulse.workflow_metrics() returns table(period date,signal text,samples bigint)
 language sql stable set search_path='' as $$
 select date_trunc('month',f.created_at at time zone 'UTC')::date,f.verdict,count(*)
 from pulse.wf_feedback f join pulse.wf_settings s on f.owner_id=s.owner_id and f.team_id is not distinct from s.team_id
 and f.jurisdiction=s.jurisdiction and f.session_id=s.session_id
 where s.allow_metrics and s.enabled and pulse.wf_active(f.owner_id,f.team_id,f.jurisdiction,f.session_id)
 group by 1,2 having count(distinct f.owner_id)>=5
$$;

create function pulse.workflow_api(p_action text,p_body jsonb)
 returns jsonb language plpgsql security definer set search_path='' as $$
declare
 u uuid:=auth.uid(); t uuid; s text; sid bigint; admin boolean; collaborate boolean;
 rid uuid:=nullif(p_body->>'id','')::uuid; result jsonb:='{}'; h text;
 r pulse.wf_rules; d pulse.wf_reviews; m pulse.wf_memory; l public.email_lists;
 v_kind text:=p_body->>'kind'; v_status text:=p_body->>'status'; v_zone text:=coalesce(p_body->>'zone','America/New_York');
 v_hrs int:=coalesce((p_body->>'lead_hours')::int,24); v_limit int:=coalesce((p_body->>'daily_limit')::int,10);
 enabled_now boolean:=true; metrics_now boolean:=false; v_scope text; feedback_kind text; signal text; rec_key text;
begin
 if u is null or jsonb_typeof(p_body) is distinct from 'object' or octet_length(p_body::text)>180000 then
  raise exception 'Invalid workflow context' using errcode='42501';end if;
 select team_id,state,session_id into t,s,sid from pulse.contexts where principal=u for share;
 h:=nullif(current_setting('request.headers',true),'')::jsonb->>'x-legispulse-team';
 if not found or not pulse.wf_active(u,t,s,sid) or (t is not null and not pulse.allowed(t,'read'))
   or (h is not null and h<>coalesce(t::text,'personal')) then
   raise exception 'Workspace unavailable' using errcode='42501';end if;
 if (p_action not in ('preferences','view','summary') or p_body<>'{}'::jsonb) and
   ((p_body->>'session_id')::bigint is distinct from sid or p_body->>'state' is distinct from s or
     p_body->>'office' is distinct from coalesce(t::text,'personal')) then
  raise exception 'Workspace changed. Refresh and try again.' using errcode='42501';end if;
 admin:=t is not null and pulse.allowed(t,'manage');
 collaborate:=t is not null and pulse.allowed(t,'collaborate');
 select x.enabled,x.allow_metrics into enabled_now,metrics_now from pulse.wf_settings x
   where x.owner_id=u and x.team_id is not distinct from t and x.jurisdiction=s and x.session_id=sid;
 enabled_now:=coalesce(enabled_now,true);metrics_now:=coalesce(metrics_now,false);

 if p_action in ('view','preferences','summary') then
   result:=jsonb_build_object('enabled',enabled_now,'metrics',metrics_now,'admin',admin,'collaborate',collaborate,
    'scheduled',exists(select from pg_extension where extname='pg_cron'),
    'preferences',coalesce((select jsonb_agg(jsonb_build_object('id',a.id,'kind',a.kind,'scope',a.scope,'value',a.value)
     order by a.updated_at desc) from pulse.wf_memory a where enabled_now and a.team_id is not distinct from t
     and a.jurisdiction=s and a.session_id=sid and (a.owner_id=u or a.scope='organization')
     and a.expires_at>now() and a.status='approved'),'[]'::jsonb));
   if p_action='preferences' then return result;end if;
   result:=result||jsonb_build_object(
    'rules',coalesce((select jsonb_agg(to_jsonb(a)-'owner_id') from pulse.wf_rules a where a.owner_id=u
     and a.team_id is not distinct from t and a.jurisdiction=s and a.session_id=sid),'[]'::jsonb),
    'tasks',coalesce((select jsonb_agg(to_jsonb(a)-'owner_id'||jsonb_build_object('mine',a.owner_id=u)
      order by (a.state='open') desc,a.due_at asc nulls last,a.created_at desc)
     from pulse.wf_tasks a where a.team_id is not distinct from t and a.jurisdiction=s and a.session_id=sid
     and (a.owner_id=u or a.shared)),'[]'::jsonb),
    'reviews',coalesce((select jsonb_agg(a.item) from (select case when p_action='summary' then
     jsonb_build_object('id',b.id,'kind',b.kind,'title',b.title,'status',b.status,'priority',b.priority,
      'created_at',b.created_at,'reason',b.reason,'evidence',jsonb_strip_nulls(jsonb_build_object(
      'task',b.evidence->'task','when',b.evidence->'when','bill',b.evidence->'bill','meeting',b.evidence->'meeting')))
     else to_jsonb(b)-'owner_id'||jsonb_build_object('approval',
     exists(select from pulse.wf_outbox o where o.review_id=b.id and o.approved_version=b.version)) end item
     from pulse.wf_reviews b where b.owner_id=u and b.team_id is not distinct from t and b.jurisdiction=s
     and b.session_id=sid and (p_action='view' or b.status='pending') and pulse.wf_source_ok(b) and b.created_at>now()-interval '90 days'
     order by (b.status='pending') desc,b.created_at desc limit 150) a),'[]'::jsonb));
   if p_action='summary' then return result;end if;
   return result||jsonb_build_object(
    'runs',coalesce((select jsonb_agg(b.item) from (select to_jsonb(a)||jsonb_build_object('kind',q.kind) item
     from pulse.wf_runs a join pulse.wf_rules q on q.id=a.rule_id where q.owner_id=u and q.team_id is not distinct from t
     and q.jurisdiction=s and q.session_id=sid order by a.id desc limit 40) b),'[]'::jsonb),
    'memories',coalesce((select jsonb_agg(to_jsonb(a)-'owner_id' ||jsonb_build_object('mine',a.owner_id=u) order by a.updated_at desc)
      from pulse.wf_memory a where a.team_id is not distinct from t and a.jurisdiction=s and a.session_id=sid
      and ((a.scope='personal' and a.owner_id=u) or (a.scope='organization' and (admin or a.status='approved')))
      and a.expires_at>now()),'[]'::jsonb),
    'feedback',coalesce((select jsonb_agg(b.item) from (select to_jsonb(a)-'owner_id' item from pulse.wf_feedback a
      where a.owner_id=u and a.team_id is not distinct from t and a.jurisdiction=s and a.session_id=sid
      and a.created_at>now()-interval '1 year' order by a.created_at desc limit 50) b),'[]'::jsonb)
   );

 elsif p_action='task' then
   if coalesce((p_body->>'shared')::boolean,false) and not collaborate then raise insufficient_privilege;end if;
   insert into pulse.wf_tasks(owner_id,team_id,jurisdiction,session_id,title,shared,due_at)
     values(u,t,s,sid,trim(p_body->>'title'),coalesce((p_body->>'shared')::boolean,false),nullif(p_body->>'due_at','')::timestamptz)
     returning id into rid;
 elsif p_action='task_state' then
   update pulse.wf_tasks a set state=v_status,updated_at=clock_timestamp()
    where a.id=rid and a.team_id is not distinct from t and a.jurisdiction=s and a.session_id=sid
     and ((a.owner_id=u and (not a.shared or collaborate)) or (a.shared and admin));
   if not found then raise insufficient_privilege;end if;
   if v_status='done' then feedback_kind:='deadline';signal:='completed';end if;
 elsif p_action='rule' then
   if v_status is null or v_status not in ('active','paused','rejected','cancelled') or
      v_zone not in (select name from pg_timezone_names) then raise exception 'Invalid rule settings';end if;
   select * into r from pulse.wf_rules a where a.owner_id=u and a.team_id is not distinct from t and
    a.jurisdiction=s and a.session_id=sid and a.kind=v_kind for update;
   if found then
    if rid is distinct from r.id or r.version is distinct from (p_body->>'version')::int then
      raise exception 'Rule changed. Refresh first.';end if;
    if r.status='suggested' then feedback_kind:=r.kind;signal:=case when v_status='active' then 'enabled' else 'rejected' end;end if;
    update pulse.wf_rules set status=v_status,zone=v_zone,lead_hours=v_hrs,daily_limit=v_limit,
      version=version+1,attempts=0,next_at=case when v_status='active' then now() end,
      activated_at=case when v_status='active' and r.status<>'active' then clock_timestamp() else r.activated_at end
      where id=r.id;
   else
    if v_status<>'active' or rid is not null then raise insufficient_privilege;end if;
    insert into pulse.wf_rules(owner_id,team_id,jurisdiction,session_id,kind,status,zone,lead_hours,daily_limit,activated_at,next_at)
      values(u,t,s,sid,v_kind,v_status,v_zone,v_hrs,v_limit,clock_timestamp(),now()) returning id into rid;
   end if;
 elsif p_action='run' then
   select * into r from pulse.wf_rules a where a.owner_id=u and a.id=rid and a.team_id is not distinct from t
    and a.jurisdiction=s and a.session_id=sid and a.status='active' for update;
   if not found then raise insufficient_privilege;end if;
   if exists(select from pulse.wf_runs where rule_id=rid and occurred_at>now()-interval '1 minute' offset 5) then
    raise exception 'Too many checks. Wait one minute.';end if;
   result:=jsonb_build_object('made',pulse.wf_execute(rid));
 elsif p_action='email' then
   select * into l from public.email_lists where id=p_body->>'list_id' and user_id=u for share;
   if not found or coalesce(l.extra->>'is_active','true')<>'true'
    or jsonb_typeof(l.recipients) is distinct from 'array' or l.recipients is distinct from p_body->'recipients'
    or jsonb_array_length(l.recipients) not between 1 and 250
    or exists(select from jsonb_array_elements_text(l.recipients) e where e is null or length(e)>254 or
      e!~'^[^[:space:],;@]+@[^[:space:],;@]+[.][^[:space:],;@]+$')
    or jsonb_array_length(l.recipients)<>(select count(distinct lower(e)) from jsonb_array_elements_text(l.recipients) e)
    then raise exception 'Recipients changed or are invalid. Review the list.';end if;
   if p_body->>'title' ~ '[[:cntrl:]]' then raise exception 'Invalid subject';end if;
   insert into pulse.wf_reviews(owner_id,team_id,jurisdiction,session_id,kind,source_id,revision,evidence,title,body,reason,recipients)
    values(u,t,s,sid,'email',l.id,md5(jsonb_build_array(l.recipients,p_body->>'title',p_body->>'body')::text),
      jsonb_build_object('group',l.name),p_body->>'title',p_body->>'body','Personal recipient list. Delivery is disabled.',l.recipients)
   on conflict(owner_id,team_id,jurisdiction,session_id,kind,source_id,revision) do update set revision=excluded.revision
   returning id into rid;
 elsif p_action in ('decide','edit_review') then
   select * into d from pulse.wf_reviews a where a.id=rid and a.owner_id=u and a.team_id is not distinct from t
     and a.jurisdiction=s and a.session_id=sid and a.created_at>now()-interval '90 days' for update;
   if not found or d.version is distinct from (p_body->>'version')::int or not pulse.wf_source_ok(d)
     then raise exception 'The draft or source changed. Refresh before reviewing.' using errcode='42501';end if;
   if d.kind='email' then
     perform 1 from public.email_lists a where a.user_id=u and a.id=d.source_id and a.recipients=d.recipients
      and coalesce(a.extra->>'is_active','true')='true' for share;
     if not found then raise insufficient_privilege;end if;
   end if;
   if p_action='edit_review' then
     if d.status<>'pending' then raise insufficient_privilege;end if;
     update pulse.wf_reviews set body=p_body->>'body',version=version+1 where id=d.id;
     signal:='edited';
   else
     if v_status is null or v_status not in ('approved','declined','dismissed') then raise insufficient_privilege;end if;
     if v_status='approved' and (d.body is distinct from p_body->>'body' or d.title is distinct from p_body->>'title'
       or coalesce(d.recipients,'[]'::jsonb) is distinct from p_body->'recipients') then
      raise exception 'Review the exact text and recipients first.';end if;
     if d.status=v_status then return jsonb_build_object('id',rid,'duplicate',true);end if;
     if d.status<>'pending' then raise insufficient_privilege;end if;
     update pulse.wf_reviews set status=v_status,decided_at=now() where id=d.id;
     if d.kind='email' and v_status='approved' then
       insert into pulse.wf_outbox(review_id,approved_by,approved_version) values(d.id,u,d.version)
       on conflict(review_id) do nothing;
     end if;
     signal:=v_status;
   end if;
   feedback_kind:=d.kind;
 elsif p_action='memory' then
   if rid is not null then
    select * into m from pulse.wf_memory a where a.id=rid and a.team_id is not distinct from t
      and a.jurisdiction=s and a.session_id=sid and ((a.owner_id=u and a.scope='personal') or (a.scope='organization' and admin))
      and a.expires_at>now() for update;
    if not found or m.version is distinct from (p_body->>'version')::int then raise insufficient_privilege;end if;
    if v_status='delete' then delete from pulse.wf_memory where id=rid;
    else
     update pulse.wf_memory set value=coalesce(p_body->>'value',m.value),status=coalesce(v_status,m.status),
       version=version+1,updated_at=now() where id=rid;
    end if;
   else
    v_scope:=p_body->>'scope';
    if v_scope='organization' and not admin then raise insufficient_privilege;end if;
    insert into pulse.wf_memory(owner_id,team_id,jurisdiction,session_id,scope,kind,value,purpose,expires_at)
     values(u,t,s,sid,v_scope,v_kind,trim(p_body->>'value'),
       case v_kind when 'priority' then 'Rank attention items' when 'format' then 'Guide draft format' else 'Reusable drafting template' end,
       now()+make_interval(days=>least(365,greatest(1,coalesce((p_body->>'days')::int,90)))))
    returning id into rid;
   end if;
 elsif p_action='settings' then
   insert into pulse.wf_settings(owner_id,team_id,jurisdiction,session_id,enabled,allow_metrics)
    values(u,t,s,sid,(p_body->>'enabled')::boolean,coalesce((p_body->>'metrics')::boolean,false))
    on conflict(owner_id,team_id,jurisdiction,session_id) do update set enabled=excluded.enabled,allow_metrics=excluded.allow_metrics;
   if (p_body->>'enabled')::boolean=false then
    delete from pulse.wf_rules where owner_id=u and team_id is not distinct from t and jurisdiction=s and session_id=sid
     and status='suggested';
   end if;
 elsif p_action='feedback' then
   feedback_kind:=p_body->>'kind';signal:=p_body->>'verdict';rec_key:=p_body->>'record';
   if feedback_kind is null or signal is null or signal not in ('helpful','dismissed','corrected','edited') then
    raise exception 'Invalid feedback';end if;
 elsif p_action in ('forget_feedback','clear_feedback') then
   if p_action='clear_feedback' then
    delete from pulse.wf_feedback where owner_id=u and team_id is not distinct from t and jurisdiction=s and session_id=sid;
   else
   delete from pulse.wf_feedback where id=rid and owner_id=u and team_id is not distinct from t
    and jurisdiction=s and session_id=sid;
   if not found then raise insufficient_privilege;end if;
   end if;
   delete from pulse.wf_rules where owner_id=u and team_id is not distinct from t and jurisdiction=s
    and session_id=sid and status='suggested';
 else raise exception 'Unsupported workflow action' using errcode='42501';end if;

 if feedback_kind is not null and enabled_now then
  insert into pulse.wf_feedback(owner_id,team_id,jurisdiction,session_id,kind,verdict,record,comment)
    values(u,t,s,sid,feedback_kind,signal,coalesce(rec_key,rid::text),case when p_action='feedback' then p_body->>'comment' end);
  if signal in ('helpful','edited','completed') and (select count(distinct f.record) from pulse.wf_feedback f
    where f.owner_id=u and f.team_id is not distinct from t and f.jurisdiction=s and f.session_id=sid
    and f.kind=feedback_kind and f.verdict in ('helpful','edited','completed') and f.created_at>=now()-interval '30 days')>=3 then
   v_kind:=case when feedback_kind in ('meeting','followup','minutes') then 'followup'
     when feedback_kind in ('brief','hearing','committee') then 'hearing' when feedback_kind='deadline' then 'deadline' else 'bill' end;
   insert into pulse.wf_rules(owner_id,team_id,jurisdiction,session_id,kind,status,reason)
    values(u,t,s,sid,v_kind,'suggested','Three distinct related actions in the past 30 days. Review the schedule before enabling.')
    on conflict do nothing;
  end if;
 end if;
 insert into pulse.audit(actor,team_id,event,record_key) values(u,t,'workflow.'||p_action,rid::text);
 return result||jsonb_build_object('id',rid,'adaptation',enabled_now);
end $$;
create function public.workflow_center(p_action text,p_body jsonb default '{}'::jsonb) returns jsonb
 language sql security invoker set search_path='' as $$select pulse.workflow_api(p_action,p_body)$$;
revoke all on function pulse.wf_event(),pulse.wf_documents(),pulse.workflow_mock_delivery(uuid,int,boolean),
 pulse.wf_active(uuid,uuid,text,bigint),pulse.wf_tracks(uuid,uuid,text,bigint,text,text),
 pulse.wf_source_ok(pulse.wf_reviews),pulse.wf_candidates(pulse.wf_rules),pulse.wf_execute(uuid),pulse.workflow_tick(),
 pulse.wf_offboard(),pulse.workflow_metrics(),pulse.workflow_expire(),pulse.workflow_api(text,jsonb),public.workflow_center(text,jsonb)
 from public,anon,authenticated,service_role;
grant execute on function pulse.workflow_api(text,jsonb),public.workflow_center(text,jsonb) to authenticated;

-- pg_cron is optional. No extension is installed, no outbound job or rule is enabled by default.
do $$begin
 if exists(select from pg_extension where extname='pg_cron') then
  perform cron.schedule('legispulse-workflow-tick','*/5 * * * *','select pulse.workflow_tick()');
  perform cron.schedule('legispulse-workflow-retention','37 4 * * *','select pulse.workflow_expire()');
 end if;
end$$;
notify pgrst,'reload schema';
commit;
