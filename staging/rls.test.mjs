import test from 'node:test'
import assert from 'node:assert/strict'
import {baseline,fresh,migrate,seed,request} from './database.mjs'

const user=i=>'10000000-0000-4000-8000-00000000000'+i
const A='20000000-0000-4000-8000-000000000001'
const B='20000000-0000-4000-8000-000000000002'
let db
const run=(i,sql,...args)=>request(db,user(i),sql,args)
const one=async(...args)=>(await run(...args))[0]
const select=async(i,t,p='staff',state='GA',sid=9001)=>
  (await one(i,'select set_pulse_context($1,$2,$3,$4) as result',t,state,sid,p)).result
const denied=promise=>assert.rejects(promise,e=>['42501','23514'].includes(e.code))
const count=async(i,table)=>(await one(i,'select count(*)::int n from '+table)).n
const admin=async(sql,...args)=>(await db.query(sql,args)).rows
const evidence=(i,t,id,action)=>run(i,"select * from workspace_evidence($1,$2,$3,'River')",t,id,action)
const digest=async()=>{
 const tables={
  'auth.users':'id,email',teams:'id,created_by,team_code',team_members:'id,team_id,user_id,status,role',
  bills:'id,user_id,state,session_id,bill_number,ai_analysis',tracked_bill_ids:'user_id,bill_id,state,session_id,bill_number',
  team_bills:'team_id,state,session_id,bill_number,added_by',meeting_notes:'id,team_id,author_id,visibility,body_html',
  team_chat_messages:'id,team_id,user_id,attachment_url', 'storage.objects':'id,name,bucket_id',
  meeting_transcripts:'id,created_by,meeting_id',legislative_bill_cache:'state,session_id,bill_number,legiscan_id,payload'
 }
 const result={}
 for(const [table,fields] of Object.entries(tables)){
  result[table]=(await admin("select count(*)::int n, md5(string_agg(to_jsonb(t)::text,',' order by to_jsonb(t)::text)) fingerprint from (select "+fields+" from "+table+") t"))[0]
 }
 return result
}
test('Phase 1 isolated PostgreSQL rehearsal',async t=>{
 db=await baseline()
 t.after(async()=>db.close())
 await seed(db)
 const before=await digest()
 const backup=await db.dumpDataDir('gzip')
 // Exercise both the hosted legacy baseline and the clean replay below.
 await db.exec(`drop policy "Users can insert their own profile" on public.profiles;
   create function public.my_team_ids() returns setof uuid language sql security definer
   as $$select team_id from public.team_members where user_id=auth.uid()$$;`)
 await migrate(db)
 await t.test('Older installations restrict internal RPCs, repair profiles and scope avatar listings',async()=>{
  const exposed=await admin(`select proname from pg_proc where pronamespace='public'::regnamespace
   and prosecdef and has_function_privilege('anon',oid,'execute')`)
  assert.deepEqual(exposed,[])
  await denied(run(1,'select my_team_ids()'))
  assert.equal((await admin(`select count(*)::int n from pg_policies where schemaname='public'
    and tablename='profiles' and cmd='INSERT' and roles='{authenticated}'`))[0].n,1)
  await db.transaction(async tx=>{
   await tx.query("insert into storage.objects(bucket_id,name) values('profile-avatars',$1),('profile-avatars',$2)",[user(1)+'/a.png',user(2)+'/b.png'])
   await tx.exec('set local role authenticated')
   await tx.query("select set_config('request.jwt.claim.sub',$1,true)",[user(1)])
   const files=await tx.query("select name from storage.objects where bucket_id='profile-avatars'")
   assert.deepEqual(files.rows,[{name:user(1)+'/a.png'}])
   await tx.exec('reset role')
   await tx.query("delete from storage.objects where bucket_id='profile-avatars' and name in ($1,$2)",[user(1)+'/a.png',user(2)+'/b.png'])
  })
 })
 await t.test('Ownership and legacy references reconcile',async()=>{
  assert.deepEqual(await digest(),before)
  console.log('Reconciled rows',JSON.stringify(Object.fromEntries(Object.entries(before).map(([k,v])=>[k,v.n]))))
  assert.equal((await admin('select * from pulse.workspaces')).length,2)
  assert.equal((await admin("select * from pulse.quarantine where kind='transcript'")).length,1)
  assert.equal((await admin("select public from storage.buckets where id='team-chat-files'"))[0].public,false)
 })
 await t.test('Distinct jurisdictions, sessions, types and chambers. No conflicting tracking identifiers',async()=>{
  const items=await run(1,"select * from legislative_identities where identifier='10'")
  assert.equal(new Set(items.map(r=>r.id)).size,12)
  assert.equal(new Set(items.map(r=>[r.state,r.session_id,r.item_type,r.origin_chamber].join())).size,12)
  assert.equal(await count(1,'tracked_bill_ids'),1)
  await denied(run(1,"update tracked_bill_ids set legiscan_id='HB9001'"))
  await denied(run(1,"update tracked_bill_ids set state='ZZ'"))
  assert.equal((await one(1,'select bill_id from tracked_bill_ids')).bill_id,'GA:9001:SB9001')
 })
 await t.test('Verified context. Profile changes preserve permissions and invalid contexts fail',async()=>{
  const ctx=await select(2,null)
  assert.equal(ctx.workspaces.length,2)
  assert.equal(ctx.sessions.length,2)
  assert.equal(await count(2,'teams'),0)
  const staff=await select(2,A)
  for(const p of ['representative','analyst','senator'])assert.deepEqual((await select(2,A,p)).workspaces,staff.workspaces)
  await denied(select(2,A,'mayor'))
  await denied(select(4,null,'mayor'))
  await run(2,"update profiles set email='other@example.invalid' where id=auth.uid()")
  assert.equal((await one(2,"select email from profiles where id=auth.uid()")).email,'person2@example.invalid')
  await denied(select(2,A,'analyst','ZZ'))
  await denied(select(2,A,'staff','GA',1234))
  await denied(select(4,A))
  await denied(run(2,"update team_members set role='owner'"))
  await denied(run(2,'select * from pulse.audit'))
  assert.equal((await select(2,A,'staff','GA',9002)).selected.session_id,9002)
 })
 await select(1,A,'representative')
 await select(2,A)
 await select(3,B,'analyst')
 await select(4,null)
 const {id:note}=await one(1,"select id from meeting_notes where visibility='team'")
 const {id:m}=await one(1,'select id from team_members where user_id=$1',user(2))
 await t.test('Private drafts, separate shared copy and comment isolation',async()=>{
  assert.equal(await count(1,'meeting_notes'),2)
  assert.equal(await count(2,'meeting_notes'),1)
  assert.equal(await count(3,'meeting_notes'),0)
  await denied(run(1,"update meeting_notes set visibility='team',team_id=$1 where visibility='private'",A))
  await run(1,"insert into meeting_notes(team_id,visibility,state,session_id,meeting_id,meeting_title,meeting_start,committee_name,bill_number,body_html) select $1,'team',state,session_id,meeting_id,meeting_title,meeting_start,committee_name,bill_number,'Shared copy' from meeting_notes where visibility='private'",A)
  assert.equal(await count(1,'meeting_notes'),3)
  await run(2,"insert into meeting_note_comments(note_id,body) values($1,'Team reply')",note)
  assert.equal(await count(1,'meeting_note_comments'),1)
  assert.equal(await count(3,'meeting_note_comments'),0)
  await denied(run(3,"insert into meeting_note_comments(note_id,body) values($1,'Invalid')",note))
 })
 await t.test('Search, exports, AI retrieval and notifications need matching rights',async()=>{
  assert.equal((await evidence(2,A,note,'search')).length,1)
  assert.equal((await evidence(3,B,note,'read')).length,0)
  await denied(evidence(3,A,note,'search'))
  for(const action of ['ai_read','export','notify']){
   await denied(evidence(2,A,note,action))
   await admin("insert into pulse.grants(membership,action,resource) values($1,$2,$3)",m,action,note)
   assert.equal((await evidence(2,A,note,action)).length,1)
   await denied(evidence(2,A,null,action))
  }
 })
 await t.test('Legacy attachments, scoped uploads and message access',async()=>{
  assert.equal(await count(2,'storage.objects'),1)
  assert.equal(await count(3,'storage.objects'),0)
  const path=user(2)+'/'+A+'/sample.pdf'
  await run(2,"insert into storage.objects(bucket_id,name) values('team-chat-files',$1)",path)
  assert.equal(await count(2,'storage.objects'),1)
  await run(2,"select * from send_team_chat_message($1,'Check',$2,'sample.pdf','application/pdf',100)",A,path)
  assert.equal(await count(1,'storage.objects'),2)
  assert.equal((await run(3,'select * from get_team_chat_messages($1)',A)).length,0)
  await denied(run(3,"select * from send_team_chat_message($1,'Check',$2)",B,path))
  await denied(run(3,"insert into storage.objects(bucket_id,name) values('team-chat-files',$1)",user(3)+'/'+A+'/other.pdf'))
 })
 await t.test('Official projection excludes user fields. Shared writers denied. Personal calendar survives',async()=>{
  const bill=await one(2,"select * from get_team_bills_data('GA',9001,array['HB10'])")
  assert.match(bill.title,/Synthetic/)
  assert.equal(bill.ai_analysis,null)
  assert.equal(bill.user_id,null)
  assert.equal((await run(2,"select * from get_team_bills_data('GA',9002,array['HB10'])")).length,0)
  for(const tbl of ['legislative_bill_cache','ga_meetings_cache','bill_session_sync_state','bill_lc_history','x_posts'])
    await denied(run(1,'delete from '+tbl))
  await run(1,"insert into meeting_observations(state,session_id,id,start_time,data) values('GA',9001,'local',now(),'{}')")
  assert.equal(await count(2,'meeting_observations'),0)
 })
 await t.test('Session switch conceals earlier notes and team tracking, including retrieval and notices',async()=>{
  await admin("insert into notifications(id,user_id,state,session_id,type,bill_id) values('notice',$1,'GA',9001,'x_early_alert','HB10')",user(2))
  assert.equal(await count(2,'notifications'),1)
  await select(2,A,'analyst','GA',9002)
  for(const tbl of ['team_bills','meeting_notes','meeting_note_comments','notifications']) assert.equal(await count(2,tbl),0)
  assert.equal((await evidence(2,A,note,'search')).length,0)
  await denied(run(2,"insert into team_bills(team_id,bill_number,state,session_id,legiscan_id,added_by) values($1,'HR10','GA',9001,'HR9001',auth.uid())",A))
  await select(2,A)
  await run(2,"insert into team_bills(team_id,bill_number,state,session_id,legiscan_id,added_by) values($1,'HR10','GA',9001,'HR9001',auth.uid())",A)
  assert.equal(await count(1,'team_bills'),2)
  await run(2,"update team_bills set policy_assistant=$1 where bill_number='HR10'",user(1))
  await denied(run(2,"update team_bills set policy_assistant=$1 where bill_number='HR10'",user(3)))
  await run(2,"delete from team_bills where bill_number='HR10'")
  assert.equal(await count(1,'team_bills'),1)
 })
 await t.test('Office switch drops prior roster, notes, files and cache',async()=>{
  await select(2,B)
  assert.deepEqual(await request(db,user(2),'select * from team_bills',[],A),[])
  assert.deepEqual(await request(db,user(2),'select * from team_bills',[],'personal'),[])
  assert.equal((await one(2,'select id from teams')).id,B)
  for(const name of ['storage.objects','meeting_notes','team_chat_messages','meeting_note_comments'])assert.equal(await count(2,name),0)
  assert.deepEqual(await run(2,'select team_id from team_bills'),[{team_id:B}])
  await denied(evidence(2,A,note,'search'))
  await select(2,A)
 })
 await t.test('Verified invitation is individual, expiring, revocable and single use',async()=>{
  const invite=async()=>(await one(1,"select (invite_workspace_member($1,'person5@example.invalid')).id",A)).id
  const id=await invite()
  await denied(run(4,'select accept_workspace_invite($1)',id))
  await admin("update team_members set invite_expires_at=now()-interval '1 minute' where id=$1",id)
  await denied(run(5,'select accept_workspace_invite($1)',id))
  await run(1,'select remove_team_member($1)',id)
  const next=await invite()
  await run(5,'select accept_workspace_invite($1)',next)
  await denied(run(5,'select accept_workspace_invite($1)',next))
  await select(5,A)
  await run(5,"select * from send_team_chat_message($1,'Hello')",A)
  await denied(run(5,"select set_workspace_role($1,'admin')",next))
  await run(1,'select remove_team_member($1)',next)
  await denied(select(5,A))
 })
 await t.test('Create team and code-based approval preserve legacy workflows',async()=>{
  const newTeam=await one(5,"select * from create_team('New office')")
  await select(5,newTeam.id)
  await run(4,'select join_team_by_code($1)',newTeam.team_code)
  await denied(select(4,newTeam.id))
  const pending=await one(5,"select id from team_members where status='pending_approval'")
  await run(5,'select approve_join_request($1)',pending.id)
  await select(4,newTeam.id)
  assert.equal(await count(4,'teams'),1)
 })
 await t.test('Worker permission and transcript isolation before and after role change',async()=>{
  assert.equal(await count(2,'meeting_transcripts'),0)
  const {id}=await one(2,"insert into meeting_transcripts(state,session_id,meeting_id,title,visibility,team_id,created_by,status) values('GA',9001,'new','Committee','team',$1,auth.uid(),'requested') returning id",A)
  assert.equal(await count(3,'meeting_transcripts'),0)
  const allowed=async()=> (await admin('select pulse_worker_authorized($1) ok',id))[0].ok
  assert.ok(await allowed())
  await denied(run(2,'select pulse_worker_authorized($1)',id))
  await run(1,"select set_workspace_role($1,'viewer')",m)
  assert.equal(await allowed(),false)
  await denied(run(2,"select * from send_team_chat_message($1,'Test')",A))
  await denied(evidence(2,A,note,'export'))
  assert.equal((await run(2,'delete from team_bills returning id')).length,0)
 })
 await t.test('Offboarding removes effective access immediately and leaves personal data',async()=>{
  await run(1,'select remove_team_member($1)',m)
  const ctx=(await one(2,'select pulse_context() result')).result
  assert.equal(ctx.selected.team_id,null)
  assert.equal(ctx.workspaces.length,1)
  for(const table of ['team_bills','meeting_notes','meeting_transcripts','storage.objects','team_chat_messages','team_members'])assert.equal(await count(2,table),0)
  assert.equal(await count(2,'tracked_bill_ids'),1)
  assert.equal(await count(2,'notifications'),0)
  await denied(select(2,A))
  assert.ok((await admin("select * from pulse.audit where event like 'membership.delete.%' and record_key=$1",m)).length)
 })
 await t.test('Office rename and owner transfer require current access',async()=>{
  await select(3,null)
  await denied(run(3,"select rename_team($1,'Invalid')",B))
  await select(3,B)
  await run(3,"select rename_team($1,'Renamed')",B)
  assert.equal((await select(3,B)).workspaces[0].office,'Renamed')
  await run(3,'select leave_my_team($1)',B)
  await denied(select(3,B))
  assert.equal((await select(2,B)).workspaces[0].access,'owner')
 })
 await t.test('Archive writes are service-only, scoped, atomic and hydratable',async()=>{
  const session=JSON.stringify({session_id:9003,state:'GA',session_name:'Demo',year_start:2025,year_end:2026})
  const item={state:'GA',session_id:9003,legiscan_id:'309',bill_number:'HB10',title:'Restored',status:'introduced',bill_type:'bill',chamber:'house'}
  const sql='select publish_ga_archive($1,$2) as n'
  const items=JSON.stringify([item])
  await denied(run(1,sql,session,items))
  const publish=records=>db.transaction(async tx=>{
   await tx.exec('set local role service_role')
   return (await tx.query(sql,[session,records])).rows[0].n
  })
  assert.equal(await publish(items),1)
  await denied(publish(JSON.stringify([{...item,legiscan_id:'310'}])))
  await denied(publish(JSON.stringify([{...item,state:'ZZ'}])))
  assert.equal((await one(1,"select upstream_id from legislative_identities where session_id=9003")).upstream_id,'309')
  await run(1,"select hydrate_cached_session_bills('GA',9003)")
  assert.equal((await one(1,'select title from bills where session_id=9003')).title,'Restored')
  assert.equal((await run(2,'select title from bills where session_id=9003')).length,0)
 })
 await t.test('Restore pre-migration snapshot, reconcile and rehearse another forward run',async()=>{
  await db.close()
  db=await fresh({loadDataDir:backup})
  assert.deepEqual(await digest(),before)
  assert.equal((await admin("select to_regnamespace('pulse') r"))[0].r,null)
  await migrate(db)
  assert.deepEqual(await digest(),before)
 })
})
