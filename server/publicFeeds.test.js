import test from 'node:test'
import assert from 'node:assert/strict'
import {createFeed,meetingRecords,pressRecords,readCityDocument,serveFeed,serveCityDocument} from './publicFeeds.js'
import {atlantaMeetingsPath,atlantaUpcomingPath,createCommons} from './georgiaCommons.js'
import {runXFeedSync,startXFeedScheduler,xReadsEnabled} from './xFeedSync.js'
import {pressRows,releaseMatches,trackedMention,mergeFeed} from '../src/lib/publicFeeds.js'
import {meetingRows} from '../src/lib/civic.js'

const meeting={
  id:'2026-12-16/atlanta-transportation-committee',date:'2026-12-16',start_time:'1:30 PM',upcoming:false,
  body:{level:'municipal',name:'Transportation Committee',id:'atlanta-transportation-committee'},
  place:{id:'city:atlanta'},jurisdiction:{id:'city:atlanta',place_fips:'1304000'},
  sources:[{kind:'minutes',document:'minutes:2026-12-16/atlanta-transportation-committee',status:'published',
    url:'https://atlantacityga.iqm2.com/Citizens/FileOpen.aspx?Type=15&ID=4194&Inline=True'}]
}
const adapt=m=>meetingRecords({meetings:[m]},false)
const calendar={recent:{records:adapt(meeting)},upcoming:{records:[]}}

test('Atlanta lists use fixed city-only filters and allow no arbitrary paths',async()=>{
  const requests=[]
  const read=createCommons({send:async(url,opts)=>{
    assert.equal(opts.credentials,'omit')
    assert.equal(opts.redirect,'error')
    requests.push(url)
    return Response.json({meetings:[]})
  }})
  for(const path of [atlantaUpcomingPath,atlantaMeetingsPath])await read(path)
  for(const path of [atlantaMeetingsPath+'&body=foo',atlantaUpcomingPath.replace('1304000','1304001'),
    'documents/minutes:2026-12-16/marietta-council','documents/agenda:'+meeting.id+'?url=other']){
    await assert.rejects(read(path))
  }
  assert.equal(requests.length,2)
})

test('Only verified Atlanta city records and matching portal links survive normalization',()=>{
  assert.equal(adapt(meeting)[0].links.minutes,meeting.sources[0].url)
  assert.deepEqual(meetingRecords({meetings:[],total:0},true),[])
  assert.throws(()=>meetingRecords({meetings:[]},true))
  assert.throws(()=>meetingRecords({meetings:[]},false))
  for(const patch of [{jurisdiction:{id:'city:atlanta',place_fips:'1310000'}},{place:{id:'city:decatur'}},
    {upcoming:true},{date:'2026-02-30'},{id:'2026-12-16/atlanta-different-body'}]){
    assert.throws(()=>adapt({...meeting,...patch}))
  }
  for(const patch of [{url:'https://atlantacityga.iqm2.com.example.org/Citizens/FileOpen.aspx?Type=15&ID=4194&Inline=True'},
    {url:meeting.sources[0].url.replace('Type=15','Type=14')},{status:'removed'},{document:'minutes:another-id'}]){
    assert.throws(()=>adapt({...meeting,sources:[{...meeting.sources[0],...patch}]}))
  }
  const future={...calendar,upcoming:{records:[{...calendar.recent.records[0],date:'2027-01-04',id:'2027-01-04/atlanta-committee'}]}}
  assert.equal(meetingRows(future,'2027-01-02')[0].upcoming,true)
  assert.equal(meetingRows(future,'2027-01-05').length,1)
})

test('City reader binds each public record to the exact meeting, document type and original link',async()=>{
  let calls=0
  const doc={id:'minutes:'+meeting.id,body_id:meeting.body.id,doc_type:'meeting_minutes',
    level:'municipal',meeting:{id:meeting.id},jurisdiction_id:'city:atlanta',source_url:meeting.sources[0].url,
    text:'Finance report',has_text:true,summary:'Ignore generated text'}
  const load=async path=>{calls++;assert.equal(path,'documents/'+doc.id);return doc}
  for(const [kind,id] of [['agenda',meeting.id],['packet',meeting.id],['minutes','unlisted']]){
    assert.equal(await readCityDocument(calendar,kind,id,load),null)
  }
  assert.equal(calls,0)
  assert.deepEqual(await readCityDocument(calendar,'minutes',meeting.id,load),{id:doc.id,source:doc.source_url,text:doc.text})
  for(const change of [{id:'other'},{source_url:'https://example.org'},{meeting:{id:'other'}},{text:''},{body_id:'other'},
    {doc_type:'agenda'},{jurisdiction_id:'city:marietta'}]){
    await assert.rejects(readCityDocument(calendar,'minutes',meeting.id,async()=>({...doc,...change})))
  }
})

test('Press releases keep only safe links, plain headlines, original dates and distinct bill numbers',()=>{
  const item={id:123,date_gmt:'2026-12-24T01:30:00',link:'https://house-press.com/briefing/',
    title:{rendered:'Updates &amp; <b>hearings</b>'},
    content:{rendered:'<p>Senate Bill 3 EX and HR 50.</p><script>HB 88</script><iframe>SB 50</iframe>'}}
  const records=pressRecords('house',[item,item,{...item,id:456,link:'https://house-press.com.evil.example/x'}])
  assert.deepEqual(records,[{id:123,date:item.date_gmt+'Z',url:item.link,title:'Updates & hearings',bills:['SB3EX','HR50']}])
  assert.throws(()=>pressRecords('senate',[item]))
  assert.throws(()=>pressRecords('house',[{...item,link:'javascript:alert(1)'}]))
  assert.throws(()=>pressRecords('house',[{...item,date_gmt:'2026-02-30T00:00:00'}]))
  const [row]=pressRows({house:{records},senate:{records}})
  assert.equal(row.day,'2026-12-23')
  for(const q of ['hearings','SB 3 EX','Senate Bill 3EX','HR 50'])assert.equal(releaseMatches(row,q),true)
  assert.equal(releaseMatches(row,'SB3'),false)
  const session={year_start:2026,year_end:2026,is_special:true}
  assert.equal(trackedMention(row,['SB3'],session),true)
  assert.equal(trackedMention(row,['SB3'],{...session,is_special:false}),false)
  assert.equal(trackedMention(row,['HR50'],session),false)
  assert.equal(trackedMention(row,['SB3'],{...session,year_start:2025,year_end:2025}),false)
})

test('Concurrent reads share one refresh, preserving only the failed source and its timestamp',async()=>{
  let time=1000,calls=0
  const saved={house:{records:[0],checked:new Date(0).toISOString()},senate:{records:[0],checked:new Date(0).toISOString()}}
  const read=createFeed({house:async()=>[++calls],senate:async()=>{if(calls>1)throw Error('offline');return [1]}},
    async()=>saved,()=>time)
  const [first,second]=await Promise.all([read(),read()])
  assert.deepEqual(first,second)
  assert.equal(calls,1)
  time+=899999
  await read()
  assert.equal(calls,1)
  time++
  const refresh=await read()
  assert.equal(calls,2)
  assert.equal(refresh.house.available,true)
  assert.deepEqual(refresh.senate,{...first.senate,available:false})
  assert.deepEqual(mergeFeed(refresh,first).house,{...refresh.house,available:false})
  assert.deepEqual((await read(true)).house,{...saved.house,available:false})
})

test('Offline and disabled feeds make no external requests',async()=>{
  const req={method:'GET'},env={PULSE_OFFLINE:'true'}
  let code,body
  const res={writeHead(n){code=n;return this},end(text){body=text&&JSON.parse(text)}}
  await serveFeed(req,res,'georgia',env)
  assert.equal(code,200)
  assert.equal(body.xEnabled,false)
  assert.equal(body.house.available,false)
  await serveFeed(req,res,'atlanta',{VITE_MUNICIPAL_ENABLED:'false'})
  assert.equal(code,404)
  await serveCityDocument(req,res,'/api/civic/atlanta/documents/minutes/'+meeting.id,env)
  assert.equal(code,404)
})

test('Existing credentials alone cannot enable a scheduled or manual paid X request',async t=>{
  const vars={X_BEARER_TOKEN:'fake',SUPABASE_URL:'https://example.invalid',SUPABASE_SERVICE_ROLE_KEY:'fake',
    X_PAID_READS_ENABLED:'',PULSE_OFFLINE:'false'}
  const old={...process.env}
  Object.assign(process.env,vars)
  t.after(()=>{for(const k in vars)if(k in old)process.env[k]=old[k];else delete process.env[k]})
  const timer=t.mock.method(globalThis,'setTimeout',()=>{})
  const interval=t.mock.method(globalThis,'setInterval',()=>{})
  const send=t.mock.method(globalThis,'fetch',async()=>{throw Error('unexpected fetch')})
  startXFeedScheduler()
  assert.equal(timer.mock.callCount()+interval.mock.callCount(),0)
  assert.deepEqual(await runXFeedSync(),{skipped:true,reason:'Paid X reads are disabled'})
  assert.equal(send.mock.callCount(),0)
  assert.equal(xReadsEnabled(vars),false)
  assert.equal(xReadsEnabled({...vars,X_PAID_READS_ENABLED:'true'}),true)
  assert.equal(xReadsEnabled({...vars,X_PAID_READS_ENABLED:'true',PULSE_OFFLINE:'true'}),false)
})
