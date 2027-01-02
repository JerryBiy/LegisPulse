// Test a built Render artifact and backend together without sending external requests.
import assert from 'node:assert/strict'
import {spawn} from 'node:child_process'
import {once} from 'node:events'
import {setTimeout as delay} from 'node:timers/promises'
import {readFile,readdir} from 'node:fs/promises'
import {createServer} from 'node:net'
const probe=createServer()
probe.listen(0,'127.0.0.1')
await once(probe,'listening')
const port=probe.address().port
await new Promise(resolve=>probe.close(resolve))
const base='http://127.0.0.1:'+port
const app=spawn(process.execPath,['server.js'],{cwd:new URL('../',import.meta.url),env:{
  PORT:String(port),SYSTEMROOT:process.env.SYSTEMROOT||'',PULSE_OFFLINE:'true',RENDER:'true'
},stdio:['ignore','pipe','inherit']})
try{
  for(let i=0;i<60;i++){
    if(app.exitCode!==null)throw Error('Server unexpectedly exited')
    try{if((await fetch(base)).ok)break}catch{await delay(150)}
  }
  const routes=['/','/Dashboard','/Team','/Calendar','/TrackedBills','/Legivo','/Knowledge','/Workspace','/Automations','/Preferences','/Civic','/XFeed']
  for(const route of routes){
    const r=await fetch(base+route)
    assert.ok(r.ok,route)
    assert.match(await r.text(),/id="root"/)
  }
  for(const path of ['/api/civic/atlanta/meetings','/api/updates/georgia']){
    const r=await fetch(base+path)
    assert.equal(r.status,200)
    const data=await r.json()
    if(data.house){
      assert.equal(data.xEnabled,false)
      assert.ok(data.senate.records.length&&data.house.records.length)
      assert.equal(data.house.available,false)
    }else{
      assert.equal(data.upcoming.available,false)
      assert.ok(data.recent.records.length)
    }
    assert.equal((await fetch(base+path,{method:'POST'})).status,404)
  }
  const get=await fetch(base+'/api/civic/atlanta')
  assert.equal(get.status,200)
  const records=await get.json()
  assert.ok(records.action.records.some(r=>r.ref==='26-O-1236'))
  assert.equal((await fetch(base+'/api/civic/atlanta',{method:'POST'})).status,404)
  for(const route of ['/api/providers/legiscan','/api/providers/openstates','/api/providers/openstates-graphql','/api/openstates-graphql']){
    assert.equal((await fetch(base+route,{method:'POST'})).status,404)
  }
  for(const route of ['/api/legivo','/api/providers/georgia','/api/providers/analysis','/api/providers/speech','/api/lc-recheck','/api/x-feed-sync']){
    const r=await fetch(base+route,{method:'POST',headers:{'content-type':'application/json'},body:'{}'})
    assert.ok([401,403,503].includes(r.status),route+' '+r.status)
    console.log(route,'without credentials or offline',r.status)
  }
  const root=new URL('../dist/assets/',import.meta.url)
  for(const file of await readdir(root))if(file.endsWith('.js')){
    const body=await readFile(new URL(file,root),'utf8')
    assert.ok(!body.includes('never-include-server-secret-token')&&!body.includes('SUPABASE_SERVICE_ROLE_KEY'),file)
  }
  console.log('Render artifact smoke passed',routes.length,'routes, 6 restricted and 4 retired endpoints, Atlanta indexes, Georgia press and secret exclusions')
}finally{
  if(app.exitCode===null)app.kill()
}
