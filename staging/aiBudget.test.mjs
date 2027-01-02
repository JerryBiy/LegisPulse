import {test} from 'node:test'
import assert from 'node:assert/strict'
import {baseline,seed,migrate,request} from './database.mjs'
import {createMeter,chatQuote,audioQuote} from '../server/aiBudget.js'

const a='10000000-0000-4000-8000-000000000002', b='10000000-0000-4000-8000-000000000003'
test('Monthly AI budget is per account, transactional, upgradeable, and unaffected by workspace switches',async t=>{
  const db=await baseline()
  t.after(()=>db.close())
  await seed(db)
  await migrate(db,'all')
  const view=async user=>(await request(db,user,'select ai_monthly_usage() data'))[0].data
  const admin=(sql,args)=>db.transaction(async tx=>{
    await tx.exec('set local role service_role')
    return (await tx.query(sql,args)).rows[0].result
  })
  const reserve=(who,amount,kind='legivo')=>admin('select reserve_ai_cost($1,$2,$3) result',[who,kind,amount])
  const finish=(ticket,cost)=>admin('select finish_ai_cost($1,$2) result',[ticket,cost])
  assert.equal((await view(a)).limit_micros,10000000)
  assert.equal((await view(a)).plan,'starter')
  for(const sql of ['select * from pulse.ai_holds','select * from pulse.ai_months',"select reserve_ai_cost(auth.uid(),'legivo',1)","select finish_ai_cost(gen_random_uuid(),0)"]){
    await assert.rejects(request(db,a,sql))
  }
  await assert.rejects(reserve(a,-10))
  const ids=await Promise.all([reserve(a,7500000),reserve(a,7500000,'speech')])
  assert.equal(ids.filter(Boolean).length,1)
  const ticket=ids.find(Boolean)
  assert.equal((await view(a)).reserved_micros,7500000)
  assert.equal((await view(b)).reserved_micros,0)
  assert.equal(await finish(ticket,6500000),true)
  assert.equal(await finish(ticket,0),false)
  assert.equal((await view(a)).used_micros,6500000)
  assert.equal(await reserve(a,3500001,'analysis'),null)
  const exact=await reserve(a,3500000,'speech')
  assert.ok(exact)
  assert.equal(await reserve(a,1,'transcribe'),null)
  assert.ok(await reserve(b,10000000))
  await finish(exact,3500000)
  assert.equal(await reserve(a,1),null)
  await db.query("insert into pulse.ai_plans values('plus',20000000)")
  await db.query("insert into pulse.ai_assignments values ($1,'plus')",[a])
  assert.equal((await view(a)).limit_micros,20000000)
  assert.equal((await view(b)).limit_micros,10000000)
  await db.query("update pulse.ai_months set period=period-interval '1 month' where principal=$1",[a])
  assert.equal((await view(a)).used_micros,0)
  assert.ok(await reserve(a,20000000))
})

const payload=JSON.stringify({model:'gpt-6-luna',messages:[{role:'user',content:'HB 268'}],max_completion_tokens:1800})
test('Chat and manual speech use verified rates and measured seconds',async()=>{
  const q=chatQuote({},payload)
  assert.ok(q.max>900)
  assert.equal(q.final({usage:{prompt_tokens:100,completion_tokens:60}}),40)
  assert.equal(q.final({}),q.max)
  assert.throws(()=>chatQuote({},payload.replace('gpt-6-luna','other')))
  const form=new FormData()
  form.append('model','gpt-transcribe')
  form.append('seconds','0')
  form.append('file',new Blob(['audio']))
  const voice=await audioQuote({},form,async()=>({seconds:20,audio:new Blob(['pcm'])}))
  assert.equal(voice.max,1500)
  assert.equal(form.get('file').name,'capture.wav')
})
test('Paid requests stop before dispatch when refused, settle malformed answers, and retain uncertain costs',async()=>{
  const calls=[]
  let paid=0,mode='limit'
  const db={rpc:async(name,args)=>{
    calls.push({name,...args})
    if(name==='finish_ai_cost')return {data:true}
    if(mode==='offline')return {error:true}
    return {data:mode==='limit'?null:'ticket'}
  }}
  const send=createMeter({},{getClient:()=>db})(a,'analysis',async()=>{
    paid++
    if(mode==='disconnect')throw Error('uncertain')
    if(mode==='refused')return new Response('',{status:401})
    return Response.json({usage:{prompt_tokens:100,completion_tokens:60}})
  })
  const invoke=()=>send('mock',{body:payload})
  await assert.rejects(invoke(),{status:402})
  mode='offline'
  await assert.rejects(invoke(),{status:503})
  assert.equal(paid,0)
  mode='success'
  await invoke()
  assert.equal(calls.at(-2).p_user_id,a)
  assert.equal(calls.at(-1).p_amount,40)
  mode='refused'
  await invoke()
  assert.equal(calls.at(-1).p_amount,0)
  mode='disconnect'
  await assert.rejects(invoke())
  assert.equal(calls.at(-1).p_amount,calls.at(-2).p_amount)
})
