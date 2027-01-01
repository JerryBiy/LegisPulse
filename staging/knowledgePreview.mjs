// Synthetic snapshots for the offline PGlite browser preview only.
export async function seedKnowledge(db) {
  await db.exec(`insert into public.research_versions
    (state,session_id,bill_number,external_id,document_kind,title,source_url,issued,chamber,lc,raw_lc,checksum,content,extraction,anchors)
   values
    ('GA',9001,'HB10','fixture-a','text','Synthetic transportation draft','https://fixture.invalid/a','2025-01-05','house',
     'LC 52 2837S','LC 52 2837S',repeat('a',64),E'LC 52 2837S\nSECTION 1.\nA synthetic report is due May 1.','text','[{"label":"Section 1","offset":0}]'),
    ('GA',9001,'HB10','fixture-b','text','Synthetic transportation substitute','https://fixture.invalid/b','2025-01-08','senate',
     'LC 52 2837RCS','LC 52 2837RCS',repeat('b',64),E'LC 52 2837RCS\nSECTION 1.\nA synthetic report is due July 1.','text','[{"label":"Section 1","offset":0}]')
   on conflict do nothing`)
}

export async function knowledgePreview({name,body,url,method,run,rpc}) {
  if(name==='pulse_research')return rpc('pulse_research($1,$2,$3,$4,$5)',body.p_query??'',body.p_scope??'official',body.p_bill??null,body.p_version??null,body.p_meeting??null)
  if(name==='pulse_research_health')return rpc('pulse_research_health()')
  if(name==='pulse_version_changes')return run('select * from pulse_version_changes($1::text[])',body.p_bills)
  const key = n => url.searchParams.get(n)?.replace(/^eq\./,'')
  if(name==='research_documents'&&method==='POST')return run('insert into research_documents(team_id,state,session_id,title,body,bill_number) values($1,$2,$3,$4,$5,$6) returning *',body.team_id,body.state,body.session_id,body.title,body.body,body.bill_number??null)
  if(name==='research_artifacts'&&method==='POST')return run('insert into research_artifacts(team_id,state,session_id,title,body,source_refs,series,revision) values($1,$2,$3,$4,$5,$6,$7,$8) returning *',body.team_id,body.state,body.session_id,body.title,body.body,body.source_refs,body.series,body.revision)
  if(name==='research_runs'&&method==='POST')return run('insert into research_runs(team_id,state,session_id,intent,outcome,tool,model,prompt_version,sources,tokens,elapsed_ms,estimate_usd) values($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12) returning *',body.team_id,body.state,body.session_id,body.intent,body.outcome,body.tool,body.model,body.prompt_version,body.sources,body.tokens,body.elapsed_ms,body.estimate_usd)
  if(name==='research_documents'&&method==='DELETE')return run('delete from research_documents where id=$1 returning id',key('id'))
  if(name==='research_artifacts'&&method==='DELETE')return run('delete from research_artifacts where series=$1 returning id',key('series'))
  if(!['GET','HEAD'].includes(method))throw Error('Unavailable')
  if(name==='research_versions') {
    let records=await run('select * from research_versions order by issued desc')
    for(const k of ['id','state','session_id','bill_number']){
      const v=key(k)
      if(!v)continue
      const list=v.replace(/^in\.\(|\)$/g,'').split(',')
      records=records.filter(r=>list.includes(String(r[k])))
    }
    return records
  }
  if(['research_documents','research_artifacts','research_runs'].includes(name)){
    let records=await run('select * from '+name+' order by created_at desc limit 50')
    if(key('id'))records=records.filter(r=>r.id===key('id'))
    return records
  }
  throw Error('Unavailable')
}
