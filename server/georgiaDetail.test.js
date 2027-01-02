import {test} from "node:test";
import assert from "node:assert/strict";
import {Buffer} from "node:buffer";
import {createGeorgiaDetails} from "./georgiaDetail.js";

const record={state:"GA",session_id:2167,legiscan_id:"8000070829",bill_number:"HB638",
  ga_legislation_id:70829,ga_session_id:1033,ga_library:"20252026",year_start:2025,year_end:2026,is_special:false,
  status:"in_committee",current_committee:"Transportation"};
const detail={id:70829,session:{id:1033,type:1,library:"20252026"},chamber:1,documentType:1,number:"638",suffix:"",
  title:"Transit lane proposal",firstReader:"A synthetic description.",status:"Senate Recommitted",
  versions:[
    {id:233987,name:"LC 39 4663/a",versionNumber:2},
    {id:235321,name:"LC 39 4730S/hs",versionNumber:4},
    {id:235321,name:"LC 39 4730S/hs",versionNumber:4},
    {id:235528,name:"LC 39 4730S/hcs",versionNumber:5},
    {id:999,name:"Floor amendment LC 39 4731",versionNumber:6}
  ],
  sponsors:[{memberId:1,name:"Example, Pat ",sequence:1,sessionId:1033},{name:"Another Session",sessionId:1034}],
  committees:[{id:2,name:"Transportation",sessionId:0}],
  statusHistory:[{name:"House Hopper",date:"2025-02-26T12:26:00"},{name:"Senate Recommitted",date:"2026-01-12T11:28:32"},
    {name:"Impossible",date:"2025-02-30T00:00:00"},{name:"Invalid",date:"2025-01-01T25:00:00"}],
  votes:[{id:25062,number:221,caption:"PASSAGE",name:"House Vote #221",date:"2025-03-06T16:34:00",yea:145,nay:22,notVoting:5,excused:8}]
};
const base="https://www.legis.ga.gov/api/legislation/document/";
const mirror={
  bill_id:70829,session_id:1033,bill_number:"HB638",session_slug:"2025-2026",public_id:"2025-2026/hb638",
  state_url:"https://www.legis.ga.gov/legislation/70829",title:"Transit lane proposal",
  plain_language_summary:"Never use this generated summary",description:"Public description",
  sponsors_json:[{member_id:1,name:"Pat Example",party:"D",sponsor_order:1}],
  versions_json:detail.versions.slice(0,2).map(v=>({id:v.id,name:v.name,kind:"bill_text",version_number:v.versionNumber,
    url:base+"20252026/"+v.id,first_seen:"2025-02-30"})),
  votes_json:[{roll_call_id:25062,date:"2025-03-06",yea:145,nay:22,passed:1,chamber:"H"}],
  history_json:[{action:"House Hopper",date:"2025-02-26",timestamp:"2025-02-26T12:26:00"}],
  corpus:{id:"bill:2025-2026/hb638",versions:[{id:"bill:2025-2026/hb638@235321",published_at:"2025-03-05T00:00:00+00:00"}]}
};
const unavailable=async()=>{throw Error("Source unavailable")};
const guard=async promise=>assert.rejects(promise,e=>[400,404,502].includes(e.status));
const fixture=options=>createGeorgiaDetails({official:async()=>structuredClone(detail),commons:async()=>structuredClone(mirror),
  send:unavailable,...options});

test("Georgia official detail binds agency and archive identifiers, resolves timestamps and preserves newest-first ordering",async()=>{
  const calls=[];
  const service=fixture({official:async path=>{calls.push(path);return detail},commons:async path=>{calls.push(path);return mirror}});
  const [first,bill]=await Promise.all([service.bill(record),service.bill(record)]);
  assert.deepEqual(calls,["/legislation/Detail/70829","documents/bill:2025-2026/hb638"]);
  assert.equal(bill.bill_id,8000070829);
  assert.equal(bill.bill_number,"HB638");assert.equal(bill.number,"HB638");
  assert.equal(bill.session.session_id,2167);assert.equal(bill.session_id,2167);
  assert.equal(bill.ga_session_id,1033);assert.equal(bill.ga_legislation_id,70829);
  assert.equal(bill.description,detail.firstReader);
  assert.equal(bill.committee.name,"Transportation");
  assert.equal(bill.sponsors.length,1);
  assert.equal(bill.sponsors[0].name,"Pat Example");
  assert.equal(bill.sponsors[0].party,"D");
  assert.equal(bill.history.length,2);assert.equal(bill.history[0].date,"2026-01-12");
  assert.equal(bill.votes[0].passed,1);assert.equal(bill.votes[0].nv,5);
  assert.deepEqual(bill.texts.map(v=>v.doc_id),[235528,235321,233987]);
  assert.deepEqual(bill.texts.map(v=>v.date),[null,"2025-03-05",null]);
  assert.equal(bill.texts[1].state_link,base+"20252026/235321");
  assert.equal(bill.texts[1].mime,"application/pdf");
  first.texts[0].state_link="https://invalid.invalid/";
  assert.equal((await service.bill(record)).texts[0].state_link,base+"20252026/235528");
  assert.doesNotMatch(JSON.stringify(bill),/Never use/);
});

test("Only document IDs linked to the verified bill can load the official PDF",async()=>{
  const sent=[];
  const sample=Buffer.from("%PDF-1.4\nsynthetic\n%%EOF");
  const service=fixture({commons:unavailable,send:async(url,opts)=>{
    sent.push([url,opts.redirect,opts.credentials]);
    return new Response(sample);
  }});
  for(const id of ["../235321","2e4",0,-1,1.2,999,123456,[235321]])await guard(service.text(record,id));
  assert.equal(sent.length,0);
  const result=await service.text(record,"235321");
  assert.deepEqual(sent,[[base+"20252026/235321","error","omit"]]);
  assert.deepEqual(Buffer.from(result.doc,"base64"),sample);
  assert.equal(result.doc_id,235321);assert.equal(result.bill_id,8000070829);
  assert.equal(result.mime,"application/pdf");
  assert.equal(result.source,"Georgia General Assembly");
});

test("Georgia Commons fallback requests the exact older document and never substitutes the current text",async()=>{
  const sent=[];
  const fragment="The House Committee on Transportation offers the following substitute to HB 638:\nA BILL";
  const service=fixture({official:unavailable,send:async url=>{
    sent.push(url);
    return url.startsWith(base)?new Response("busy",{status:503}):new Response(fragment);
  }});
  const bill=await service.bill(record);
  assert.equal(bill.source,"Georgia Commons");
  assert.equal(bill.description,"Public description");
  assert.equal(bill.history[0].action,"House Hopper");
  const text=await service.text(record,235321);
  assert.deepEqual(sent,[base+"20252026/235321","https://api.georgiacommons.org/api/documents/bill:2025-2026/hb638@235321/text"]);
  assert.equal(text.content,fragment);assert.equal(text.doc,undefined);
  assert.equal(text.source,"Georgia Commons");assert.equal(text.mime,"text/plain");
  assert.equal(text.official_url,sent[0]);assert.equal(text.state_link,sent[1]);
  await guard(service.text(record,233987));
  assert.equal(sent.length,3);
});

test("The official current marker wins over a numerically newer substitute",async()=>{
  const value=structuredClone(detail);
  value.versions[1].isCurrent=true;
  const bill=await fixture({official:async()=>value}).bill(record);
  assert.equal(bill.texts[0].doc_id,235321);
  assert.equal(bill.texts[0].isCurrent,true);
});

test("Wrong official identity, unverified mirrors and malformed response bodies cannot cross a session or bill",async()=>{
  for(const patch of [{id:70830},{session:{...detail.session,id:1034}},{session:{...detail.session,library:"2026EX"}},
    {session:{...detail.session,type:2}},{chamber:2},{documentType:2},{number:"639"},{suffix:"EX"}]){
    await guard(fixture({official:async()=>({...detail,...patch})}).bill(record));
  }
  for(const patch of [{session_id:1034},{bill_number:"HB639"},{bill_id:70830},{public_id:"2025-2026/hb639"},
    {corpus:{id:"bill:2026-special/hb638"}},{state_url:"https://invalid.invalid/"}]){
    await guard(fixture({official:unavailable,commons:async()=>({...mirror,...patch})}).bill(record));
  }
  let calls=0;
  const service=fixture({official:async()=>{calls++},commons:async()=>{calls++}});
  for(const patch of [{state:"CA"},{ga_legislation_id:"../../1"},{ga_library:"20252026/.."},
    {is_special:true},{bill_number:"HB-1"},{ga_bill_number:"HB639"}]){
    await guard(service.bill({...record,...patch}));
  }
  assert.equal(calls,0);
  for(const fragment of ["<html>Provider unavailable. Retry or check the service later.</html>",
    "House Bill 639\nThis synthetic record belongs to the wrong measure.",
    "LC 99 9999\nHouse Bill 638\nWrong legislative counsel number."]){
    await guard(fixture({send:async url=>url.startsWith(base)?new Response("<html>"):new Response(fragment)}).text(record,235321));
  }
});

test("Georgia special-session HB1EX maps only to HB1 in its own archive and excludes the local advertising notice",async()=>{
  const special={...record,bill_number:"HB1",ga_bill_number:"HB1EX",ga_session_id:1034,ga_legislation_id:74753,
    session_id:2268,ga_library:"2026EX",year_start:2026,year_end:2026,is_special:true};
  const paths=[];
  const service=fixture({official:async path=>{
    paths.push(path);
    return {...detail,id:74753,session:{type:2,library:"2026EX",id:1034},number:"1",suffix:"EX",
      versions:[{id:249298,name:"LC 46 1571/a",versionNumber:3},{id:249505,name:"Local Ad",versionNumber:2}]};
  },commons:async path=>{paths.push(path);return null}});
  const bill=await service.bill(special);
  assert.deepEqual(paths,["/legislation/Detail/74753","documents/bill:2026-special/hb1"]);
  assert.equal(bill.bill_number,"HB1");assert.equal(bill.session_id,2268);
  assert.deepEqual(bill.texts.map(v=>v.doc_id),[249298]);
  assert.equal(bill.texts[0].state_link,base+"2026EX/249298");
  await guard(service.text(special,249505));
});

test("Only the explicit search preview adapter can read an associated floor amendment",async()=>{
  const urls=[];
  const service=fixture({send:async url=>{urls.push(url);return new Response("%PDF-1.4 synthetic%%EOF")}});
  const bill=await service.bill(record);
  assert.deepEqual(bill.amendments.map(m=>m.doc_id),[999]);
  assert.ok(bill.texts.every(v=>v.doc_id!==999));
  await guard(service.text(record,999));
  await guard(service.preview(record,888));
  const extra=await service.preview(record,999);
  assert.equal(extra.amendment,true);
  assert.deepEqual(urls,[base+"20252026/999"]);
});
