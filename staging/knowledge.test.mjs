import { test } from 'node:test'
import assert from 'node:assert/strict'
import { baseline, migrate, request, seed } from './database.mjs'
import { seedKnowledge } from './knowledgePreview.mjs'

const person=i=>'10000000-0000-4000-8000-00000000000'+i
const river='20000000-0000-4000-8000-000000000001'
const pine='20000000-0000-4000-8000-000000000002'

test('Research honors live session and source permissions',async t=>{
 const db=await baseline()
 t.after(()=>db.close())
 await seed(db)
 await migrate(db,'legivo_knowledge')
 await seedKnowledge(db)
 await t.test('Trusted worker can idempotently insert an existing public source without update access',async()=>{
   await db.transaction(async tx=>{
     await tx.exec('set local role service_role')
     const result=await tx.query(`insert into research_versions(state,session_id,bill_number,external_id,document_kind,title,source_url,issued,chamber,lc,checksum,content,extraction)
       select state,session_id,bill_number,external_id,document_kind,title,source_url,issued,chamber,lc,checksum,content,extraction from research_versions
       on conflict (state,session_id,bill_number,document_kind,external_id,checksum) do nothing returning id`)
     assert.equal(result.rows.length,0)
     const privileges=await tx.query("select has_table_privilege(current_user,'public.research_versions','update') allowed")
     assert.equal(privileges.rows[0].allowed,false)
   })
 })
 const run=(i,sql,...args)=>request(db,person(i),sql,args)
 const one=async(...args)=>(await run(...args))[0]
 const choose=(i,team,sid=9001)=>run(i,"select set_pulse_context($1,'GA',$2,'staff')",team,sid)
 const search=async(i,q='',scope='combined',bill=null,version=null,meeting=null)=>
   (await one(i,'select pulse_research($1,$2,$3,$4,$5) as r',q,scope,bill,version,meeting)).r.sources
 const change=i=>run(i,"select * from pulse_version_changes(array['HB10'])")
 const denied=x=>assert.rejects(x,e=>e.code==='42501')
 await choose(1,river);await choose(2,river);await choose(3,pine);await choose(4,null)

 await t.test('Scoped keyword and structured filters, citation anchors, exact LC and date order',async()=>{
   const [v]=await search(1,'report','official','hb 10','LC 52 2837RCS')
   assert.equal(v.kind,'version');assert.match(v.anchor,/Section 1/)
   assert.equal(v.session,9001);assert.equal(v.url,'https://fixture.invalid/b')
   assert.equal((await search(1,'','official','HB10','missing')).length,0)
   assert.equal((await search(1,'','official','SB10')).length,1)
   const [pair]=await change(1)
   assert.equal(pair.outcome,'changed')
   assert.equal(pair.current_lc,'LC 52 2837RCS')
   assert.equal(pair.previous_lc,'LC 52 2837S')
   await choose(2,river,9002)
   assert.deepEqual(await change(2),[])
   assert.deepEqual(await search(2,'report','official'),[])
   await choose(2,river)
   await denied(run(1,"update research_versions set title='changed'"))
   await denied(run(1,"insert into research_versions(state) values ('ZZ')"))
   const health=(await one(1,'select pulse_research_health() h')).h
   assert.equal(health.versions,2);assert.equal(health.bills,4)
 })
 await t.test('Equivalent documents do not create events and ambiguous sequences require review',async()=>{
   await db.exec(`insert into research_versions(state,session_id,bill_number,external_id,document_kind,title,source_url,issued,chamber,lc,checksum,content,extraction)
     select state,session_id,'SB10',external_id,document_kind,title,source_url,issued,chamber,lc,repeat('c',64),'Identical','text' from research_versions;
     update research_versions set issued='2025-01-08' where bill_number='HB10';`)
   assert.deepEqual(await run(1,"select * from pulse_version_changes(array['SB10'])"),[])
   assert.equal((await change(1))[0].outcome,'review')
 })
 await t.test('Working agendas stay linked to the right hearing and transcript citations identify uncertainty',async()=>{
   await run(1,`insert into meeting_agenda_workspaces(state,session_id,meeting_id,meeting_title,meeting_start,committee_name,official_agenda_bill_numbers) values
     ('GA',9001,'first','Rules AM','2025-01-06 09:00:00+00','Rules','{HB10}'),('GA',9001,'second','Rules PM','2025-01-06 14:00:00+00','Rules','{SB10}')`)
   assert.equal((await search(1,'','workspace','HB10',null,'first')).length,1)
   assert.deepEqual(await search(1,'','workspace','SB10',null,'first'),[])
   await db.query(`with transcript as (insert into meeting_transcripts(state,session_id,meeting_id,title,created_by,status) values('GA',9001,'first','Rules',$1,'live') returning id)
      insert into meeting_transcript_segments(transcript_id,seq,start_ms,text) select id,1,45000,'Possible amendment' from transcript`,[person(1)])
   const [part]=await search(1,'amendment','workspace',null,null,'first')
   assert.match(part.anchor,/45 s.*Unknown speaker/)
   assert.deepEqual(await search(2,'amendment','workspace',null,null,'first'),[])
 })
 await t.test('Notes, documents and drafts are isolated. Deleting the evidence revokes access immediately',async()=>{
   const notes=i=>search(i,'River','workspace')
   assert.equal((await notes(2)).length,1);assert.deepEqual(await notes(3),[])
   assert.deepEqual(await search(2,'private','workspace'),[])
   const insertDoc=(i,team)=>one(i,"insert into research_documents(team_id,state,session_id,title,body,bill_number) values($1,'GA',9001,'File','Spearmint','HB10') returning id",team)
   await denied(insertDoc(3,river))
   const doc=await insertDoc(1,river)
   assert.equal((await search(2,'spearmint','workspace')).length,1)
   assert.deepEqual(await search(2,'spearmint','official'),[])
   assert.deepEqual(await search(3,'spearmint','workspace'),[])
   const save=(i,team,ref)=>one(i,`insert into research_artifacts(team_id,state,session_id,title,body,source_refs) values($1,'GA',9001,'Notes','Draft',array[$2::text]) returning series`,team,ref)
   await denied(save(3,pine,'doc:'+doc.id))
   const {series}=await save(2,river,'doc:'+doc.id)
   const drafts=i=>run(i,'select id from research_artifacts where series=$1',series)
   assert.equal((await drafts(2)).length,1)
   assert.deepEqual(await drafts(1),[])
   await choose(2,pine);assert.deepEqual(await drafts(2),[])
   await choose(2,river)
   await run(1,'delete from research_documents where id=$1',doc.id)
   assert.deepEqual(await drafts(2),[])
   assert.deepEqual(await search(2,'spearmint','workspace'),[])
   await denied(run(2,"update research_artifacts set body='overwrite'"))
 })
 await t.test('Run metadata, cross-tab narrowing and offboarding',async()=>{
   await run(2,`insert into research_runs(team_id,state,session_id,intent,outcome,tool,prompt_version,sources,elapsed_ms)
    values($1,'GA',9001,'brief','extract','combined','test-1',2,1)`,river)
   assert.equal((await run(1,'select * from research_runs')).length,0)
   await denied(request(db,person(2),'select pulse_research() ',[],pine))
   await run(1,'select remove_team_member(id) from team_members where team_id=$1 and user_id=$2',river,person(2))
   assert.deepEqual(await run(2,'select * from research_runs'),[])
   assert.deepEqual(await search(2,'River','workspace'),[])
 })
})
