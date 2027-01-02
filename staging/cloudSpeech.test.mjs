import {test} from 'node:test'
import assert from 'node:assert/strict'
import {Readable} from 'node:stream'
import {baseline,migrate,request,seed} from './database.mjs'
import {processSpeech,buildSpeechHandler} from '../server/cloudSpeech.js'

test('Cloud speech queue skips idle and captioned rooms, validates leases, retries and resumes in the database',async t=>{
  const db=await baseline()
  t.after(()=>db.close())
  await seed(db)
  await migrate(db,'all')
  const one=async(sql,params=[])=>(await db.query(sql,params)).rows[0].result
  const issue=()=>one('select pulse.issue_speech_ticket() result')
  const claim=ticket=>one('select claim_cloud_speech($1) result',[ticket])
  const finish=(lease,state,pos=null)=>one('select finish_cloud_speech($1,$2,$3,123) result',[lease,state,pos?JSON.stringify(pos):null])
  const actor='10000000-0000-4000-8000-000000000002'
  await assert.rejects(request(db,actor,"select claim_cloud_speech(gen_random_uuid())"))
  await assert.rejects(request(db,actor,'select pulse.issue_speech_ticket()'))
  await assert.rejects(request(db,actor,'select * from pulse.speech_progress'))
  await assert.rejects(request(db,actor,'select * from public.legivo_replay_meetings'))
  await assert.rejects(request(db,actor,'select * from public.legivo_replay_runs'))
  await assert.rejects(request(db,actor,'select pulse.tick_replay()'))
  assert.equal(await one('select pulse.tick_replay() result'),false)
  await db.exec("set role service_role; insert into public.legivo_replay_meetings(video_id,session_id,meeting_date,chamber,title,status) values ('1170095830',9001,'2026-03-03','House','Rehearsal','live'); reset role")
  assert.equal(await one('select count(*)::int result from public.ga_meeting_briefs'),0)
  assert.equal(await issue(),null)
  await db.exec("update public.legivo_sweep_control set enabled=true; update pulse.speech_dispatch set enabled=true")
  assert.equal(await issue(),null)
  const probe=await one('select pulse.issue_speech_ticket(true) result')
  const testJob=await claim(probe)
  assert.equal(testJob.check_only,true)
  assert.equal(await finish(testJob.lease,'verified'),true)
  await db.exec("insert into public.ga_meeting_briefs(video_id,session_id,meeting_date,chamber,title,status) values ('1234567890',9001,current_date,'House','Test session','pending')")
  assert.equal(await issue(),null)
  await db.exec("update public.ga_meeting_briefs set updated_at=now()-interval '31 minutes'")
  const first=await issue()
  assert.ok(first)
  assert.equal(await issue(),null)
  const job=await claim(first)
  assert.equal(job.video_id,'1234567890')
  assert.equal(await claim(first),null)
  assert.equal(await issue(),null)
  const next={next:12,offset:88,live:false,heard:true}
  assert.equal(await finish(job.lease,'advanced',next),true)
  assert.equal(await finish(job.lease,'advanced',next),false)
  const second=await claim(await issue())
  assert.deepEqual(second.position,next)
  await finish(second.lease,'failed')
  assert.equal(await issue(),null)
  await db.exec("update pulse.speech_progress set retry_at=null; update pulse.speech_dispatch set daily_bytes=536870912")
  assert.equal(await issue(),null)
  await db.exec("update pulse.speech_dispatch set byte_day=current_date-1")
  const third=await issue()
  assert.ok(third)
  await db.exec("update public.ga_meeting_briefs set origin='vimeo',status='live'")
  assert.equal(await claim(third),null)
  assert.equal(await issue(),null)
})

test('Requests cannot select a recording or reuse a ticket. Missing credentials never start a worker',async()=>{
  let available=true,starts=0
  const ticket='11111111-1111-1111-1111-111111111111'
  const handler=buildSpeechHandler({env:{},getClient:()=>({rpc:async(name,args)=>{
    assert.deepEqual(args,{p_ticket:ticket})
    const data=available?{lease:'held',video_id:'123456'}:null
    available=false
    return {data}
  }}),processJob:async(_,job)=>{assert.equal(job.video_id,'123456');starts++}})
  const trigger=async body=>{
    let code
    const req=Readable.from([JSON.stringify(body)])
    req.method='POST'
    await handler(req,{writeHead:n=>{code=n},end:()=>{}})
    return code
  }
  assert.equal(await trigger({ticket:'x'}),401)
  assert.equal(await trigger({ticket,video_id:'unauthorized'}),202)
  assert.equal(await trigger({ticket}),401)
  assert.equal(starts,1)
})

test('Speech progress survives silence and cloud limits. The verifier never publishes a meeting',async()=>{
  const reports=[]
  const db={rpc:async(name,args)=>{reports.push(args);return {data:true}}}
  const position={next:10,offset:76,live:false,heard:false}
  const job={lease:'lease',video_id:'123456',status:'pending',position:{}}
  const work={run:async()=>({position,complete:false,turns:[],bytes:400,restart:false}),room:()=>true}
  await processSpeech(db,job,work)
  assert.deepEqual(reports.at(-1).p_position,position)
  assert.equal(reports.at(-1).p_result,'advanced')
  await processSpeech(db,job,{...work,room:()=>false})
  assert.equal(reports.at(-1).p_result,'busy')
  await processSpeech(db,{check_only:true,lease:'check'},{room:()=>true,run:async()=>({ok:true,peak_mb:160,elapsed_ms:530})})
  assert.equal(reports.at(-1).p_result,'verified')
  assert.equal(reports.at(-1).p_position,null)
  await processSpeech(db,job,{...work,run:async()=>({wait:true})})
  assert.equal(reports.at(-1).p_result,'waiting')
  await processSpeech(db,job,{room:()=>true,run:async()=>({position:{...position,heard:true},turns:[{seconds:0,text:'Report'}],bytes:200,restart:true,complete:true}),
    publish:async(_,args,date,origin)=>{assert.equal(origin,'zipformer');assert.equal(args.expectedLive,false);return {saved:true}}})
  assert.equal(reports.at(-1).p_result,'complete')
})
