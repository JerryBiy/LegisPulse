import test from 'node:test'
import assert from 'node:assert/strict'
import {readBillPages,checkMasterSession} from '../src/services/archivePages.js'
const bills=Array.from({length:5480},(_,i)=>({state:'GA',session_id:2167,id:'id'+i}))
test('5,480 rows including pages subject to a smaller PostgREST limit are returned once and in order',async()=>{
  let calls=0
  const out=await readBillPages(async (from,to,first)=>{
    calls++
    return {data:bills.slice(from,Math.min(from+700,to+1)),count:first?bills.length:null}
  },'GA',2167)
  assert.deepEqual(out,bills)
  assert.equal(calls,8)
})
test('retry overlap, refuse repeated or wrong-session rows, distinguish empty from failed',async()=>{
  let attempt=0
  const read=()=>readBillPages(async (from,to,first)=>{
    if(first)attempt++
    return {data:from===1000&&attempt===1?bills.slice(0,1000):bills.slice(from,to+1),count:5480}
  },'GA',2167)
  assert.deepEqual(await read(),bills)
  assert.equal(attempt,2)
  await assert.rejects(readBillPages(async()=>({data:[bills[0],bills[0]],count:2}),'GA',2167))
  await assert.rejects(readBillPages(async()=>({data:bills}),'GA',2268))
  await assert.rejects(readBillPages(async()=>({error:Error('offline')}),'GA',2268))
  assert.deepEqual(await readBillPages(async()=>({data:[],count:0}),'GA',2293),[])
})
test('LegiScan master responses must belong to the requested Georgia session',()=>{
  const bill={number:'HB1',bill_id:1}
  for(const session of [{session_id:2167},{session:{state:'GA',session_id:'2167'}}]){
    assert.ok(checkMasterSession({masterlist:{session,0:{bill}}},2167))
  }
  for(const session of [{session_id:2268},{session_id:2167,state:'TN'},{}]){
    assert.throws(()=>checkMasterSession({masterlist:{session,0:bill}},2167))
  }
  assert.throws(()=>checkMasterSession({masterlist:{session:{session_id:2167},0:{...bill,session_id:2268}}},2167))
})
