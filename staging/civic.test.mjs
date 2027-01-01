import {test} from 'node:test'
import assert from 'node:assert/strict'
import {readFile} from 'node:fs/promises'
import {adaptAtlanta,refreshAtlanta} from '../server/atlanta.js'
import {civicRows,allowedCitySource,questionFor,lenses} from '../src/lib/civic.js'
import {baseline,seed,migrate,request} from './database.mjs'

const snapshot=JSON.parse(await readFile(new URL('../src/data/atlanta.json',import.meta.url),'utf8'))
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
