import {test} from 'node:test'
import assert from 'node:assert/strict'
import {readFile} from 'node:fs/promises'
import {adaptAtlanta,refreshAtlanta,serveAtlanta} from '../server/atlanta.js'
import {civicRows,councilRows,filterCityRows,allowedCitySource,mergeAtlantaSnapshot,questionFor,lenses} from '../src/lib/civic.js'
import {atlantaOrdinances,ordinanceText,meetingItems,serveAtlantaCouncil} from '../server/atlantaCouncil.js'
import {atlantaOrdinancesPath,createCommons} from '../server/georgiaCommons.js'
import {baseline,seed,migrate,request} from './database.mjs'

const snapshot=JSON.parse(await readFile(new URL('../src/data/atlanta.json',import.meta.url),'utf8'))
const source='https://atlantacityga.iqm2.com/Citizens/'
const entry=ref=>{
  const item={id:'ordinance:city:atlanta/'+ref.toLowerCase(),doc_type:'ordinance',number:ref,
    jurisdiction_id:'city:atlanta',place:{id:'city:atlanta'},body_id:'atlanta-city-council',portal_url:source+'Detail_LegiFile.aspx?ID=39967',
    title:'An ordinance adopting the fiscal year 2027 proposed budget',date_filed:'2026-04-03',status:'Adopted Substitute as Amended',status_date:'2026-06-15'}
  return {item,level:'municipal',jurisdiction:item.jurisdiction_id,body:item.body_id,id:item.id,doc_type:item.doc_type}
}
test('Atlanta ordinance pagination admits only a complete, distinct city index and fixed cursors',async()=>{
  const one=entry('26-O-1236'),two=entry('26-O-1237'),calls=[]
  const get=createCommons({send:async(url,opts)=>{
    calls.push(url)
    assert.equal(opts.credentials,'omit')
    assert.equal(opts.redirect,'error')
    return Response.json({total:2,results:calls.length===1?[one]:[two],next_cursor:calls.length===1?'p2.xyz':null})
  }})
  const records=await atlantaOrdinances(get)
  assert.equal(records.length,2)
  assert.equal(records[0].status,one.item.status)
  assert.ok(calls[1].endsWith(atlantaOrdinancesPath+'&cursor=p2.xyz'))
  for(const input of [atlantaOrdinancesPath+'&q=name',atlantaOrdinancesPath+'&cursor=0&limit=2',
    atlantaOrdinancesPath.replace('1304000','1310000'),'documents/ordinance:city:decatur/26-o-1236']){
    await assert.rejects(get(input))
  }
  assert.equal(calls.length,2)
  for(const data of [{total:2,results:[one]},{total:2,results:[one,one]},
    {total:1,results:[{...one,jurisdiction:'city:other'}]},
    {total:1,results:[{...one,item:{...one.item,portal_url:'https://example.com/'}}]},
    {total:1,results:[{...one,item:{...one.item,status_date:'2026-02-29'}}]},
    {total:2,results:[one],next_cursor:'untrusted&limit=5'}]){
    await assert.rejects(atlantaOrdinances(async()=>data))
  }
})
test('Ordinance reader checks city, body, source, exact document and trusted budget exhibits',async()=>{
  const ref='26-O-1236'
  const records=await atlantaOrdinances(async()=>({total:1,results:[entry(ref)]}))
  const data={...entry(ref).item,source_url:records[0].url,level:'municipal',has_text:true,text:'Budget cover page',
    attachments:[{name:'Budget',url:source+'FileOpen.aspx?Type=4&ID=109330'},
      {name:'Bad URL',url:'https://example.org/Citizens/FileOpen.aspx?Type=4&ID=2'}]}
  let calls=0
  const get=async path=>{assert.equal(path,'documents/'+data.id);calls++;return data}
  assert.equal(await ordinanceText({records},'26-O-1235',get),null)
  assert.equal(calls,0)
  const doc=await ordinanceText({records},ref,get)
  assert.equal(doc.text,data.text)
  assert.deepEqual(doc.files,[data.attachments[0]])
  for(const patch of [{id:'other'},{source_url:source+'Detail_LegiFile.aspx?ID=1'},{jurisdiction_id:'city:other'}]){
    await assert.rejects(ordinanceText({records},ref,async()=>({...data,...patch})))
  }
})
test('Council activity distinguishes numbered headings from citations, minutes from agendas and budgets from other items',async()=>{
  const ref='26-O-1236'
  const records=await atlantaOrdinances(async()=>({total:1,results:[entry(ref)]}))
  const meeting={id:'2026-12-07/atlanta-city-council',date:'2026-12-07',title:'Atlanta City Council',
    links:{minutes:source+'FileOpen.aspx?Type=15&ID=4184&Inline=True'}}
  const items=meetingItems(meeting,'minutes',{text:'26-R-4334 (4) ****A RESOLUTION BY COUNCILMEMBER KELSEA BOND TO\nREQUEST A REPORT ON ORDINANCE 18-O-1522; AND FOR OTHER PURPOSES.\nRESULT: FAVORABLE\n26-O-1666 (6) - AN ORDINANCE TO AMEND THE CITY CODE.'})
  assert.deepEqual(items.map(i=>i.ref),['26-R-4334','26-O-1666'])
  assert.doesNotMatch(items[0].title,/FAVORABLE/)
  const flags={checked:'2027-01-02T12:00:00Z',available:true}
  const rows=councilRows({ordinances:{records,...flags},minutes:{records:items,...flags},agenda:{records:items,...flags}})
  assert.equal(rows.length,3)
  assert.equal(filterCityRows(rows,'budget','26 o 1236')[0].ref,ref)
  assert.equal(filterCityRows(rows,'resolution','4334').length,1)
  assert.equal(filterCityRows(rows,'ordinance','18-O-1522').length,0)
  assert.equal(councilRows({minutes:{records:items,...flags}},true).every(r=>!r.available),true)
})
test('City reader rejects offline, disabled and unrecognized requests without provider access',async()=>{
  for(const [query,env] of [['',{PULSE_OFFLINE:'true'}],['',{VITE_MUNICIPAL_ENABLED:'false'}],['?url=bad',{}],
    ['?ordinance=26-O-1236&ordinance=26-O-1237',{}],['?ordinance=26-R-4321',{}]]){
    let status
    await serveAtlantaCouncil({method:'GET'},{writeHead(n){status=n;return this},end(){}},new URL('https://localhost/'+query),env)
    assert.equal(status,404)
  }
})
test('Atlanta records retain evidence on partial failure and never invent budgets, minutes or final actions',async()=>{
  const last=await refreshAtlanta(snapshot,async()=>'<html>Unavailable</html>')
  assert.equal(last.agendas.available,false)
  assert.equal(last.action.checked,snapshot.action.checked)
  assert.equal(last.action.checksum,snapshot.action.checksum)
  assert.equal(civicRows(last).filter(row=>row.ref==='26-O-1236').length,2)
  assert.equal(last.minutes.records[0].kind,'directory')
  assert.notEqual(lenses.mayor.tab,lenses.council.tab)
  assert.throws(()=>adaptAtlanta('action','26-O-1236 proposed'))
  assert.throws(()=>adaptAtlanta('agendas','<a href="https://example.invalid">Zoning - May 7, 2026</a>'))
  assert.equal(allowedCitySource('https://citycouncil.atlantaga.gov.example.invalid'),false)
  assert.equal(allowedCitySource('javascript:alert(1)'),false)
  assert.match(questionFor({title:'MARTA extension'}),/transit/)
})
test('Committee meetings stay separate even on the same day',()=>{
  const html=[['101','Finance'],['102','Zoning']].map(([n,t])=>'<a href="https://atlantacityga.iqm2.com/Citizens/Detail_Meeting.aspx?ID='+n+'">'+t+' - Dec 12, 2026</a>').join('')
  const rows=adaptAtlanta('agendas',html)
  assert.deepEqual(rows.map(r=>r.date),['2026-12-12','2026-12-12'])
  assert.notEqual(rows[0].ref,rows[1].ref)
})
test('Atlanta keeps newer records through host outages, invalid indexes and rolled-back snapshots',()=>{
  const checked=new Date(Date.parse(snapshot.agendas.checked)+3600000).toISOString()
  const update={agendas:{...snapshot.agendas,checked},budget:{...snapshot.budget,records:[]},
    minutes:{...snapshot.minutes,records:[{title:'Link',ref:'Meeting',url:'https://example.org/'}]}}
  const next=mergeAtlantaSnapshot(snapshot,update)
  assert.equal(next.agendas.checked,checked)
  assert.equal(next.agendas.available,true)
  assert.equal(next.budget.available,false)
  assert.equal(next.minutes.available,false)
  assert.equal(civicRows(next).length,civicRows(snapshot).length)
  const restarted=mergeAtlantaSnapshot(next,snapshot)
  assert.equal(restarted.agendas.checked,checked)
  assert.equal(restarted.agendas.available,false)
  const offline=mergeAtlantaSnapshot(next,null)
  assert.equal(civicRows(offline).every(r=>!r.available),true)
  assert.equal(offline.agendas.checked,checked)
})
test('Only unavailable city indexes retry between hourly checks',async()=>{
  const fresh=structuredClone(snapshot)
  for(const row of Object.values(fresh))row.checked=new Date().toISOString()
  fresh.agendas.available=false
  const calls=[]
  const result=await refreshAtlanta(fresh,async(url)=>{
    calls.push(url)
    return '<a href="https://atlantacityga.iqm2.com/Citizens/Detail_Meeting.aspx?ID=123">Finance - Oct 2, 2026</a>'
  },true)
  assert.deepEqual(calls,[fresh.agendas.source])
  assert.equal(result.agendas.available,true)
  assert.equal(result.agendas.records[0].title,'Finance')
  assert.equal(result.budget.checked,fresh.budget.checked)
})
test('Offline city endpoint labels bundled records as saved',async()=>{
  let status,data
  await serveAtlanta({method:'GET'},{writeHead:s=>{status=s},end:text=>{data=JSON.parse(text)}},{PULSE_OFFLINE:'true'})
  assert.equal(status,200)
  assert.equal(civicRows(data).length,civicRows(snapshot).length)
  assert.equal(civicRows(data).every(r=>!r.available),true)
})
test('Atlanta state impact results follow the selected Georgia session and profile-independent permissions',async t=>{
 const db=await baseline()
 t.after(()=>db.close())
 await seed(db)
 await migrate(db,'all')
 await db.exec("update legislative_bill_cache set payload=payload||jsonb_build_object('title','City of Atlanta '||session_id) where bill_number in ('HB10','HR10')")
 const q=(user,sql,args=[])=>request(db,'10000000-0000-4000-8000-00000000000'+user,sql,args)
 for(const [user,sid,profile] of [[2,9001,'staff'],[4,9002,'analyst']]){
   await q(user,"select set_pulse_context(null,'GA',$1,$2)",[sid,profile])
   const load=id=>q(user,'select title from atlanta_state_items($1)',[id])
   assert.deepEqual(await load(sid),[{title:'City of Atlanta '+sid}])
   assert.deepEqual(await load(sid===9001?9002:9001),[])
   await assert.rejects(q(user,"select set_pulse_context(null,'GA',$1,'mayor')",[sid]))
 }
 assert.equal((await db.query("select has_function_privilege('anon','public.atlanta_state_items(bigint)','execute') ok")).rows[0].ok,false)
})
