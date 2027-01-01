import { test } from "node:test"
import assert from "node:assert/strict"
import { createCommons, commonsMaster, commonsSlug, normalizeCommonsBill } from "./georgiaCommons.js"

const regular = { state:"GA", session_id:2167, year_start:2025, year_end:2026, session_name:"2025-2026 Regular Session", is_special:false }
const special = { state:"GA", session_id:2268, year_start:2026, year_end:2026, session_name:"2026 1st Special Session", is_special:true }
function card(n, session = regular) {
  const slug = commonsSlug(session), number = "HB"+n, id = 40000+n
  const publicId = slug + "/" + number.toLowerCase()
  return {
    collection:"bills",doc_type:"bill",id:"bill:"+publicId,
    item:{
      title:"Fixture "+n,description:"Source title",session_id:session.is_special ? 1034 : 1033,
      session_slug:slug,session_name:session.is_special ? "2026 Special Session" : regular.session_name,
      public_id:publicId,number_slug:number.toLowerCase(),bill_id:id,bill_number:number,bill_type:"B",chamber:"H",
      state_url:"https://www.legis.ga.gov/legislation/"+id,
      status:1,status_text:"Introduced",last_action:"House Assigned to Rules",last_action_date:"2026-01-12",
      plain_language_summary:"Generated content",headline:"Generated content",topic_tags:["Generated content"]
    }
  }
}
function page(rows, { total=rows.length, next=null, session=regular }={}) {
  return {total,documents_found:total,total_kind:"matched",next_cursor:next,results:rows,
    interpretation:{applied_filters:{collections:["bills"],doc_types:["bill"],session:commonsSlug(session)}}}
}

test("Georgia Commons distinguishes regular and confirmed first special sessions",async()=>{
  assert.equal(commonsSlug(regular),"2025-2026")
  assert.equal(commonsSlug(special),"2026-special")
  const one=card(1,special)
  const result=await commonsMaster(special,async path=>{
    assert.match(path,/session=2026-special/)
    return page([one],{session:special})
  })
  assert.equal(result.gaSessionId,1034)
  assert.equal(result.rows[0].bill_number,"HB1")
  assert.equal(result.rows[0].ga_bill_number,"HB1EX")
  assert.equal(result.rows[0].ga_legislation_id,40001)
  const suffix=part=>normalizeCommonsBill({...one.item,bill_number:"HB1"+part,number_slug:"hb1"+part.toLowerCase(),
    public_id:"2026-special/hb1"+part.toLowerCase()},special)
  assert.equal(suffix("EX").bill_number,"HB1")
  assert.equal(suffix("EX").ga_bill_number,"HB1EX")
  assert.equal(suffix("A").bill_number,"HB1A")
  assert.equal(suffix("A").ga_bill_number,"HB1A")
  for (const invalid of [
    {...special,session_name:"2026 2nd Special Session"},{...special,session_name:"2026 Second Special Session"},
    {...special,session_name:"2026 Special Session #2"},
    {...special,year_start:2025},{...special,state:"SC"},{...special,is_special:false},
    {...regular,session_name:"2023-2024 Regular Session"},{...regular,year_end:2029},
    {...special,ga_library:"2026EX2"},{...regular,session_name:"2026 Special Session"}
  ]) assert.throws(()=>commonsSlug(invalid),/Ambiguous/)
})

test("Georgia Commons walks the full cursor chain, retaining official fields and source links",async()=>{
  const seen=[]
  const rows=Array.from({length:201},(_,i)=>card(i+1))
  const index=await commonsMaster(regular,async path=>{
    const query=new URLSearchParams(path.split("?")[1])
    assert.equal(query.get("session"),"2025-2026")
    assert.equal(query.get("limit"),"200")
    assert.equal(query.get("items"),"true")
    seen.push(query.get("cursor"))
    return seen.length===1 ? page(rows.slice(0,200),{total:201,next:"next-key"}) : page(rows.slice(200),{total:201})
  })
  assert.deepEqual(seen,[null,"next-key"])
  assert.equal(index.rows.length,201)
  assert.equal(index.gaSessionId,1033)
  assert.ok(Number.isFinite(Date.parse(index.checkedAt)))
  const first=index.rows[0]
  assert.equal(first.url,"https://www.legis.ga.gov/legislation/40001")
  assert.equal(first.status,"in_committee")
  assert.equal(first.current_committee,"Rules")
  assert.equal(first.sponsor,null)
  assert.deepEqual(first.sponsors,[])
  assert.equal(first.ga_bill_number,"HB1")
  assert.equal(first.legiscan_id,undefined)
  assert.ok(!JSON.stringify(index).includes("Generated content"))
})

test("Georgia Commons normalizes sponsor order and avoids confusing failed bills with vetoes",()=>{
  const row=card(6).item
  row.sponsors_json=[{name:"Co sponsor",party:"D",sponsor_order:2},{name:"Lead sponsor",party:"R",sponsor_order:1}]
  row.status=6
  row.status_text="Failed"
  row.last_action="House Lost Reconsidered Bill/Resolution"
  const out=normalizeCommonsBill(row,regular)
  assert.deepEqual(out.sponsors,["Lead sponsor","Co sponsor"])
  assert.equal(out.sponsor,"Lead sponsor")
  assert.equal(out.sponsor_party,"R")
  assert.deepEqual(out.co_sponsors,["Co sponsor"])
  assert.equal(out.status,"dead")
  assert.equal(out.current_committee,null)
  const res=normalizeCommonsBill({...row,bill_number:"SR6A",bill_type:"R",chamber:"S",number_slug:"sr6a",
    public_id:"2025-2026/sr6a",status_text:"Passed",last_action:"Senate Read and Adopted"},regular)
  assert.equal(res.bill_type,"resolution")
  assert.equal(res.chamber,"senate")
  assert.equal(res.ga_bill_number,"SR6A")
  assert.equal(res.status,"adopted")
})

test("Georgia Commons rejects an empty, partial, mixed, ambiguous, or changing master list",async()=>{
  const good=card(1)
  const broken=changes=>({...card(2),item:{...card(2).item,...changes}})
  for (const bad of [
    page([]),page([good],{total:2}),page([good],{next:"extra"}),page([good,good]),
    page([good,card(2,special)]),page([good,broken({session_id:999})]),
    page([good,broken({bill_id:40001,state_url:null})]),
    page([broken({bill_number:"HB3"})]),page([broken({title:""})]),
    page([broken({chamber:"S"})]),page([broken({state_url:"https://example.invalid/"})]),
    page([broken({last_action_date:"2026-02-30"})]),page([broken({session_slug:"2026-special"})]),
    page([{...good,doc_type:"amendment"}]),page([{...good,id:"bill:2026-special/hb1"}]),
    {...page([good]),total_kind:"approximate"},{...page([good]),documents_found:3},page([good],{session:special})
  ]) await assert.rejects(commonsMaster(regular,async()=>bad))
  for (const later of [page([card(2)],{total:3,next:"same"}),page([card(2)],{total:2})]) {
    let calls=0
    await assert.rejects(commonsMaster(regular,async()=>++calls===1 ? page([good],{total:3,next:"same"}) : later))
    assert.equal(calls,2)
  }
})

test("Georgia Commons client permits canonical lookups only and coalesces cached requests",async()=>{
  let calls=0
  const c=createCommons({send:async(url,options)=>{
    calls++
    assert.ok(url.startsWith("https://api.georgiacommons.org/api/"))
    assert.equal(options.redirect,"error")
    assert.equal(options.credentials,"omit")
    assert.equal(options.method,"GET")
    assert.equal(options.headers.Authorization,undefined)
    return Response.json({ok:true})
  }})
  const path="documents/bill:2025-2026/hb136"
  const records=await Promise.all([c(path),c("/"+path)])
  records[0].ok=false
  assert.equal((await c(path)).ok,true)
  assert.equal(calls,1)
  await c("/members?session=2025-2026")
  await c("documents?ids=bill:2025-2026/hb136,bill:2025-2026/hr2")
  await c("search?collection=bills&doc_type=bill&session=2026-special&items=true&limit=200&facets=false&cursor=abc.def")
  for(const bad of ["https://example.invalid/api/search","//example.invalid/","../search",
    "documents/%2e%2e/anything","documents/bill:2025-2026/hb1#x","documents/bill:2026-special/hb1?x=y",
    "documents?ids=minutes:2026/session","members?session=2025-2026&session=2026-special",
    "members?session=2025-2026&url=https%3A%2F%2Fexample.invalid","search?q=private"])await assert.rejects(c(bad))
  assert.equal(calls,4)
})

test("Georgia Commons client rejects redirects and oversized data, backing off on throttling",async()=>{
  let calls=0
  const c=createCommons({send:async()=>{
    calls++
    if(calls===1)return Response.redirect("https://example.invalid")
    if(calls===2)return new Response("{}",{headers:{"content-length":"999999999"}})
    if(calls===3)return new Response("x".repeat(8*1024*1024+1))
    if(calls===4)return new Response("not JSON")
    return new Response(null,{status:429,headers:{"Retry-After":"60"}})
  }})
  for(let n=1;n<=4;n++)await assert.rejects(c("documents/bill:2025-2026/hb"+n))
  await assert.rejects(c("documents/bill:2025-2026/hb5"),{status:429})
  await assert.rejects(c("documents/bill:2025-2026/hb6"),{status:429})
  assert.equal(calls,5)
})
