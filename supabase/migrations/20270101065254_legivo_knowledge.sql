-- Public sources are attached to their existing canonical GA item.
-- No indexing job or model principal receives a path to bypass row security.
begin;

create table public.research_versions (
 id uuid primary key default gen_random_uuid(),
 state text not null check (state='GA'), session_id bigint not null,
 bill_number text not null, external_id text not null check(length(external_id) between 1 and 120),
 document_kind text not null check(document_kind in ('text','fiscal')),
 title text not null, source_url text not null check(source_url ~ '^https://[^/]+/'),
 issued date, chamber text check(chamber in ('house','senate','joint')),
 lc text, raw_lc text, checksum text not null check(checksum ~ '^[a-f0-9]{64}$'),
 content text not null check(length(content) between 1 and 400000),
 extraction text not null check(extraction in ('text','html','pdf','ocr-review')),
 anchors jsonb not null default '[]' check(jsonb_typeof(anchors)='array'),
 imported_at timestamptz not null default now(),
 foreign key(state,session_id,bill_number) references public.legislative_bill_cache(state,session_id,bill_number),
 unique(state,session_id,bill_number,document_kind,external_id,checksum)
);
create index research_version_order on public.research_versions(state,session_id,bill_number,issued desc);
create index research_version_terms on public.research_versions using gin (to_tsvector('english',content));
create index research_archive_terms on public.legislative_bill_cache using gin
 (to_tsvector('english',coalesce(payload->>'title','')||' '||coalesce(payload->>'description','')||' '||coalesce(payload->>'last_action','')||' '||coalesce(payload->>'current_committee','')||' '||coalesce(payload->>'sponsor','')));
create table public.research_imports (
 id uuid primary key default gen_random_uuid(), state text not null check(state='GA'),
 session_id bigint not null, bill_number text not null, attempted_at timestamptz not null default now(),
 outcome text not null check(outcome in ('ok','incomplete','unavailable','conflict')),
 scanned integer not null check(scanned>=0), stored integer not null check(stored>=0),
 foreign key(state,session_id,bill_number) references public.legislative_bill_cache(state,session_id,bill_number)
);
create index research_latest_import on public.research_imports(state,session_id,bill_number,attempted_at desc);

-- Editable documents are separate from authoritative, immutable snapshots.
create table public.research_documents (
 id uuid primary key default gen_random_uuid(), owner_id uuid not null default auth.uid() references auth.users on delete cascade,
 team_id uuid references public.teams on delete cascade,
 state text not null, session_id bigint not null, title text not null check(length(trim(title)) between 1 and 180),
 body text not null check(length(trim(body)) between 1 and 80000),
 bill_number text, created_at timestamptz not null default now(),
 foreign key(state,session_id) references public.bill_session_sync_state(state,session_id),
 foreign key(state,session_id,bill_number) references public.legislative_bill_cache(state,session_id,bill_number)
);
create index research_document_terms on public.research_documents using gin (to_tsvector('english',title||' '||body));
create index research_document_scope on public.research_documents(owner_id,team_id,state,session_id);

create table public.research_artifacts (
 id uuid primary key default gen_random_uuid(), owner_id uuid not null default auth.uid() references auth.users on delete cascade,
 team_id uuid references public.teams on delete cascade,
 state text not null, session_id bigint not null, title text not null check(length(trim(title)) between 1 and 180),
 body text not null check(length(trim(body)) between 1 and 50000),
 source_refs text[] not null check(cardinality(source_refs) between 1 and 24),
 series uuid not null default gen_random_uuid(), revision int not null default 1 check(revision>0),
 created_at timestamptz not null default now(),
 unique(owner_id,series,revision),
 foreign key(state,session_id) references public.bill_session_sync_state(state,session_id)
);
create index research_revision_history on public.research_artifacts(owner_id,state,session_id,team_id,created_at desc);

-- Keep bounded run metadata, never prompts, raw model output, access tokens or private reasoning.
create table public.research_runs (
 id uuid primary key default gen_random_uuid(), owner_id uuid not null default auth.uid() references auth.users on delete cascade,
 team_id uuid references public.teams on delete cascade, state text not null, session_id bigint not null,
 intent text not null check(intent in ('research','brief','draft','meeting','fiscal','compare','verify','monitor','workflow')),
 outcome text not null check(outcome in ('extract','unavailable','verified','rejected','no-evidence')),
 tool text not null check(tool in ('official','workspace','combined')), model text check(length(model)<=80),
 prompt_version text not null check(length(prompt_version)<=32),
 sources integer not null check(sources between 0 and 24),
 tokens integer not null default 0 check(tokens between 0 and 1000000),
 elapsed_ms integer not null check(elapsed_ms between 0 and 600000),
 estimate_usd numeric(12,6) check(estimate_usd>=0), created_at timestamptz not null default now(),
 foreign key(state,session_id) references public.bill_session_sync_state(state,session_id)
);
create index research_run_scope on public.research_runs(owner_id,state,session_id,team_id,created_at desc);
do $$ declare t text;
begin
 foreach t in array array['research_versions','research_imports','research_documents','research_artifacts','research_runs'] loop
   execute format('alter table public.%I enable row level security',t);
   execute format('revoke all on public.%I from public,anon,authenticated,service_role',t);
   execute format('grant select on public.%I to authenticated',t);
 end loop;
end $$;
grant select,insert on public.research_versions,public.research_imports to service_role;
grant delete on public.research_documents,public.research_artifacts to authenticated;
grant insert (team_id,state,session_id,title,body,bill_number) on public.research_documents to authenticated;
grant insert (team_id,state,session_id,title,body,source_refs,series,revision) on public.research_artifacts to authenticated;
grant insert (team_id,state,session_id,intent,outcome,tool,model,prompt_version,sources,tokens,elapsed_ms,estimate_usd) on public.research_runs to authenticated;

create policy research_sources on public.research_versions for select to authenticated using(pulse.in_session(state,session_id));
create policy research_import_log on public.research_imports for select to authenticated using(pulse.in_session(state,session_id));

create function pulse.research_scope(t uuid,s text,sid bigint,a text) returns boolean
language sql stable security invoker set search_path='' as $$
 select pulse.in_session(s,sid)
   and (public.pulse_context()->'selected'->>'team_id') is not distinct from t::text
   and (t is null or pulse.allowed(t,a))
$$;
revoke all on function pulse.research_scope(uuid,text,bigint,text) from public,anon;
grant execute on function pulse.research_scope(uuid,text,bigint,text) to authenticated;
create policy research_doc_read on public.research_documents for select to authenticated using(
 (owner_id=(select auth.uid()) or team_id is not null) and pulse.research_scope(team_id,state,session_id,'read')
);
create policy research_doc_insert on public.research_documents for insert to authenticated with check(
 owner_id=(select auth.uid()) and pulse.research_scope(team_id,state,session_id,'upload')
);
create policy research_doc_delete on public.research_documents for delete to authenticated using(
 (owner_id=(select auth.uid()) or pulse.allowed(team_id,'manage')) and pulse.research_scope(team_id,state,session_id,'read')
);

-- Saved drafts depend on original sources. Removing a note, file or permission
-- immediately makes every dependent draft unreadable, including historical revisions.
create function pulse.references_visible(s text,sid bigint,refs text[]) returns boolean
language sql stable security invoker set search_path='' as $$
 select not exists(
   select from unnest(refs) as r(k)
   where case split_part(k,':',1)
    when 'bill' then not exists(select from public.legislative_bill_cache b where b.state=s and b.session_id=sid and b.legiscan_id=substr(k,6))
    when 'version' then not exists(select from public.research_versions v where v.state=s and v.session_id=sid and v.id::text=substr(k,9))
    when 'meeting' then not exists(select from public.ga_meetings_cache m where m.state=s and m.session_id=sid and m.id=substr(k,9))
    when 'agenda' then not exists(select from public.meeting_agenda_workspaces w where w.state=s and w.session_id=sid and w.id::text=substr(k,8))
    when 'note' then not exists(select from public.meeting_notes n where n.state=s and n.session_id=sid and n.id::text=substr(k,6))
    when 'segment' then not exists(select from public.meeting_transcript_segments g join public.meeting_transcripts x on x.id=g.transcript_id
      where x.state=s and x.session_id=sid and g.id::text=substr(k,9))
    when 'doc' then not exists(select from public.research_documents d where d.state=s and d.session_id=sid and d.id::text=substr(k,5))
    else true end
 )
$$;
revoke all on function pulse.references_visible(text,bigint,text[]) from public,anon;
grant execute on function pulse.references_visible(text,bigint,text[]) to authenticated;
create policy research_draft_read on public.research_artifacts for select to authenticated using(
 owner_id=(select auth.uid()) and pulse.research_scope(team_id,state,session_id,'read')
 and pulse.references_visible(state,session_id,source_refs)
);
create policy research_draft_insert on public.research_artifacts for insert to authenticated with check(
 owner_id=(select auth.uid()) and pulse.research_scope(team_id,state,session_id,'collaborate')
 and pulse.references_visible(state,session_id,source_refs)
);
create policy research_draft_delete on public.research_artifacts for delete to authenticated using(
 owner_id=(select auth.uid()) and pulse.research_scope(team_id,state,session_id,'read')
);
create policy research_log_read on public.research_runs for select to authenticated using(
 owner_id=(select auth.uid()) and pulse.research_scope(team_id,state,session_id,'read')
);
create policy research_log_insert on public.research_runs for insert to authenticated with check(
 owner_id=(select auth.uid()) and pulse.research_scope(team_id,state,session_id,'read')
);

create function pulse.research_action() returns trigger
language plpgsql security definer set search_path='' as $$
begin
 insert into pulse.audit(actor,team_id,event,record_key) values(auth.uid(),coalesce(new.team_id,old.team_id),
   tg_table_name||'.'||lower(tg_op),coalesce(new.id,old.id)::text);
 return null;
end $$;
revoke all on function pulse.research_action() from public,anon,authenticated;
create trigger research_save after insert or delete on public.research_artifacts for each row execute function pulse.research_action();
create trigger research_edit after insert or delete on public.research_documents for each row execute function pulse.research_action();
create trigger research_log after insert on public.research_runs for each row execute function pulse.research_action();

-- Exact, session-bound identities are stronger filters than a user's natural-language question.
create function public.pulse_research(
 p_query text default '', p_scope text default 'official', p_bill text default null,
 p_version text default null, p_meeting text default null
) returns jsonb language plpgsql stable security invoker set search_path='' as $$
declare
 ctx jsonb:=public.pulse_context()->'selected';
 s text:=ctx->>'state'; sid bigint:=(ctx->>'session_id')::bigint;
 b text:=nullif(upper(regexp_replace(p_bill,'[[:space:]]','','g')),'');
 m text:=nullif(trim(p_meeting),''); v text:=nullif(trim(p_version),'');
 q text:=trim(coalesce(p_query,'')); search_terms tsquery;
 sources jsonb;
begin
 if s is distinct from 'GA' or sid is null or not pulse.in_session(s,sid)
   or (ctx->>'team_id' is not null and not pulse.allowed((ctx->>'team_id')::uuid,'read'))
 then raise exception 'Select a valid workspace and session' using errcode='42501';end if;
 if p_scope is null or p_scope not in ('official','workspace','combined') or length(q)>180
  or length(m)>200 or length(v)>120 or (b is not null and b !~ '^(HB|HR|SB|SR)[0-9]+[A-Z]*$')
 then raise exception 'Invalid source filters' using errcode='22023';end if;
 search_terms:=plainto_tsquery('english',q);
 with
 bills as (
  select 'bill' kind, 'bill:'||x.legiscan_id ref, x.bill_number||' · '||coalesce(x.payload->>'title','Untitled') title,
   left(concat_ws(' · ', x.payload->>'description', x.payload->>'status',x.payload->>'last_action',
    x.payload->>'current_committee',x.payload->>'sponsor'),1200) excerpt,
   x.payload->>'url' url,x.payload->>'last_action_date' issued,x.updated_at indexed,
   'LegiScan '||x.legiscan_id anchor, x.bill_number as bill, null::text version, null::text meeting, 'archive' visibility,
   case when b is not null then 85 else 45 end + ts_rank(to_tsvector('english',coalesce(payload->>'title','')||' '||coalesce(payload->>'description','')||' '||coalesce(payload->>'last_action','')||' '||coalesce(payload->>'current_committee','')||' '||coalesce(payload->>'sponsor','')),search_terms) score
  from public.legislative_bill_cache x
  where x.state=s and x.session_id=sid and p_scope<>'workspace' and v is null
   and (b is null or x.bill_number=b) and (m is null or b is not null)
   and (q='' or x.bill_number=upper(replace(q,' ','')) or to_tsvector('english',coalesce(payload->>'title','')||' '||coalesce(payload->>'description','')||' '||coalesce(payload->>'last_action','')||' '||coalesce(payload->>'current_committee','')||' '||coalesce(payload->>'sponsor','')) @@ search_terms)
  order by score desc,issued desc nulls last,ref limit 10
 ),
 versions as (
  select 'version' kind,'version:'||x.id ref,x.bill_number||' · '||x.title title,
   substr(x.content,pos.off,1400) excerpt,x.source_url url,x.issued::text issued,x.imported_at indexed,
   concat_ws(' · ',x.document_kind,x.chamber,'Doc '||x.external_id,
     (select a->>'label' from jsonb_array_elements(x.anchors) a where (a->>'offset')::int<pos.off order by (a->>'offset')::int desc limit 1),
     'Characters '||pos.off||'–'||least(length(x.content),pos.off+1399),
     left(x.checksum,12),case when x.extraction='ocr-review' then 'OCR review required' end) anchor,
   x.bill_number bill,coalesce(x.lc,x.external_id) version,null::text meeting,'archive' visibility,90 score
  from public.research_versions x
   cross join lateral (select greatest(1,position(lower(q) in lower(x.content))-200) off) pos
  where x.state=s and x.session_id=sid and p_scope<>'workspace'
   and (b is null or x.bill_number=b) and (m is null or b is not null)
   and (v is null or x.id::text=v or x.external_id=v or upper(x.lc)=upper(v))
   and (q='' or to_tsvector('english',x.content) @@ search_terms or x.bill_number=upper(replace(q,' ','')))
  order by x.issued desc nulls last,x.id limit 8
 ),
 meetings as (
  select 'meeting' kind,'meeting:'||x.id ref,x.title,
   left(concat_ws(' · ',x.description,x.location,x.classification,x.data->>'legislativeDay'),900) excerpt,
   coalesce(x.agenda_url,x.schedule_url) url,x.start_time::text issued,x.updated_at indexed,
   'Meeting '||x.id anchor,null::text bill,null::text version,x.id meeting,'archive' visibility,55 score
  from public.ga_meetings_cache x
  where x.state=s and x.session_id=sid and p_scope<>'workspace' and v is null and b is null
   and (m is null or m=x.id) and (q='' or to_tsvector('english',x.title||' '||coalesce(x.description,'')) @@ search_terms)
  order by x.start_time desc,x.id limit 5
 ),
 agendas as (
  select 'agenda' kind,'agenda:'||x.id ref,x.meeting_title title,
   left(concat_ws(' · ',x.committee_name,x.location,'Agenda snapshot '||array_to_string(x.official_agenda_bill_numbers,', ')),1100) excerpt,
   x.agenda_url url,x.meeting_start::text issued,x.updated_at indexed,'Meeting '||x.meeting_id anchor,null::text bill,
   null::text version,x.meeting_id meeting,'personal' visibility,80 score
  from public.meeting_agenda_workspaces x
  where x.state=s and x.session_id=sid and p_scope<>'official' and v is null and (m is null or x.meeting_id=m)
   and (b is null or b=any(x.official_agenda_bill_numbers))
   and (q='' or to_tsvector('english',x.meeting_title||' '||x.committee_name) @@ search_terms)
  order by x.meeting_start desc,x.id limit 4
 ),
 notes as (
  select 'note' kind,'note:'||x.id ref,x.meeting_title||' · '||x.bill_number title,
   left(regexp_replace(x.body_html,'<[^>]*>',' ','g'),1200) excerpt,null::text url,x.meeting_start::text issued,
   x.updated_at indexed,'Meeting '||x.meeting_id anchor,x.bill_number bill,null::text version,x.meeting_id meeting,
   x.visibility,75 score
  from public.meeting_notes x
  where x.state=s and x.session_id=sid and p_scope<>'official' and v is null
   and (m is null or x.meeting_id=m) and (b is null or x.bill_number=b)
   and (q='' or to_tsvector('english',x.meeting_title||' '||x.body_html) @@ search_terms)
  order by x.updated_at desc,x.id limit 5
 ),
 segments as (
  select 'segment' kind,'segment:'||g.id ref,x.title,
   left(g.text,1100) excerpt,x.video_url url,x.start_time::text issued,g.created_at indexed,
   concat_ws(' · ','Segment '||g.seq,coalesce((g.start_ms/1000)::text||' s','Timestamp unavailable'),
    case when nullif(g.speaker,'') is null then 'Unknown speaker' else 'Unverified speaker '||g.speaker end) anchor,
   null::text bill,null::text version,x.meeting_id meeting,x.visibility,78 score
  from public.meeting_transcripts x join public.meeting_transcript_segments g on g.transcript_id=x.id
  where x.state=s and x.session_id=sid and p_scope<>'official' and v is null
   and (m is null or x.meeting_id=m) and (b is null or b=any(x.mentioned_bills))
   and (q='' or to_tsvector('english',g.text) @@ search_terms)
  order by x.start_time desc nulls last,x.id,g.seq limit 6
 ),
 docs as (
  select 'doc' kind,'doc:'||x.id ref,x.title,substr(x.body,greatest(1,position(lower(q) in lower(x.body))-160),1200) excerpt,
   null::text url,x.created_at::text issued,x.created_at indexed,'Document '||x.id anchor,x.bill_number bill,
   null::text version,null::text meeting,case when x.team_id is null then 'personal' else 'team' end visibility,72 score
  from public.research_documents x
  where x.state=s and x.session_id=sid and p_scope<>'official' and m is null and v is null
   and (b is null or x.bill_number=b) and (q='' or to_tsvector('english',title||' '||body) @@ search_terms)
  order by x.created_at desc,x.id limit 5
 ),
 ranked as (
   select * from bills union all select * from versions union all select * from meetings
    union all select * from agendas union all select * from notes union all select * from segments union all select * from docs
   order by score desc, issued desc nulls last,ref limit 24
 )
 select coalesce(jsonb_agg((to_jsonb(r)-'score')||jsonb_build_object('state',s,'session',sid)
    order by r.score desc,r.issued desc nulls last,r.ref),'[]') into sources from ranked r;
 return jsonb_build_object('selected',ctx,'sources',sources,'retrieved',now());
end $$;

create function public.pulse_version_changes(p_bills text[])
returns table (bill_number text,current_id uuid, previous_id uuid,current_lc text,previous_lc text,
 "current_date" date,previous_date date,outcome text)
language sql stable security invoker set search_path='' as $$
 with snapshots as (
  select v.*,count(*) over(partition by v.bill_number,v.external_id) duplicates
  from public.research_versions v
  where v.document_kind='text' and v.bill_number=any(p_bills)
   and pulse.in_session(v.state,v.session_id)
 ), ordered as (
  select x.*,row_number() over(partition by x.bill_number order by x.issued desc nulls last,x.id) seq,
    count(*) over(partition by x.bill_number,x.issued) same_day,
    bool_or(x.issued is null or x.extraction='ocr-review' or x.duplicates>1) over(partition by x.bill_number) uncertain,
    lag(x.checksum) over(partition by x.bill_number order by x.issued desc nulls last,x.id) newer
  from snapshots x
 ), previous as (
  select distinct on (x.bill_number) x.* from ordered x where x.newer<>x.checksum order by x.bill_number,x.seq
 )
 select n.bill_number,n.id,p.id,n.lc,p.lc,n.issued,p.issued,
   case when n.uncertain or n.same_day>1 or p.same_day>1 then 'review' else 'changed' end
 from ordered n join previous p on n.bill_number=p.bill_number where n.seq=1 order by n.bill_number
$$;

create function public.pulse_research_health() returns jsonb
language sql stable security invoker set search_path='' as $$
 with c as (select public.pulse_context()->'selected' ctx),
 scope as (select ctx->>'state' s,(ctx->>'session_id')::bigint sid from c),
 records as (select * from public.research_versions v, scope where v.state=s and v.session_id=sid),
 latest as (select distinct on (i.bill_number) i.* from public.research_imports i,scope
  where i.state=s and i.session_id=sid order by i.bill_number,i.attempted_at desc)
 select jsonb_build_object('bills',(select count(*) from public.legislative_bill_cache b where b.state=s and b.session_id=sid),
  'updated',(select x.last_synced_at from public.bill_session_sync_state x where x.state=s and x.session_id=sid),
  'versions',(select count(*) from records),'documents',(select count(*) from public.research_documents),
  'meetings',(select count(*) from public.ga_meetings_cache x where x.state=s and x.session_id=sid),
  'review',(select count(*) from records where extraction='ocr-review' or issued is null),
  'duplicates',(select count(*) from (select 1 from records group by bill_number,checksum having count(*)>1) u),
  'failures',(select coalesce(jsonb_agg(x),'[]') from (select bill_number,outcome,attempted_at from latest where outcome<>'ok' order by attempted_at desc limit 8) x),
  'lastImport',(select max(attempted_at) from latest)) from scope where pulse.in_session(s,sid)
$$;
revoke all on function public.pulse_research(text,text,text,text,text),public.pulse_research_health(),
 public.pulse_version_changes(text[]) from public,anon;
grant execute on function public.pulse_research(text,text,text,text,text),public.pulse_research_health(),
 public.pulse_version_changes(text[]) to authenticated;
notify pgrst,'reload schema';
commit;
