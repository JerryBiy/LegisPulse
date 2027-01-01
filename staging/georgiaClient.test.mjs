import test, {after, beforeEach} from "node:test";
import assert from "node:assert/strict";
import {createServer} from "vite";
import React from "react";
import {renderToStaticMarkup} from "react-dom/server";

// Load the browser modules with their normal Vite import paths. Stub only the
// network/database boundary. No listening port, real project or session token.
const mockId = "\0georgia-client-test";
const app = await createServer({
  configFile:false,envFile:false,logLevel:"silent",
  server:{middlewareMode:true,hmr:false,watch:null},
  optimizeDeps:{noDiscovery:true,include:[]},
  plugins:[{
    name:"georgia-client-test",
    resolveId(id) {
      if (["@/lib/provider","@/lib/supabase","@/api/apiClient"].includes(id)) return mockId;
      if (id === "@/services/legiscan") return this.resolve("/src/services/legiscan.js");
    },
    load(id) {
      if (id !== mockId) return;
      return `
        export const fixture = {};
        export const currentScope = () => fixture.scope;
        export const providerRequest = (...args) => fixture.request(...args);
        export const api = {entities:{Bill:{
          list:(...args)=>fixture.list(...args),
          replaceAll:(...args)=>fixture.upsert(...args),
        }}};
      `;
    }
  }],
});
after(()=>app.close());
const {fixture} = await app.ssrLoadModule("@/lib/provider");
const client = await app.ssrLoadModule("/src/services/legiscan.js");
const {syncBillsForSession,syncAllBillSessions,changedBillRows} = await app.ssrLoadModule("/src/services/billSync.js");

const session = {state:"GA",session_name:"Synthetic Regular",session_id:100,year_start:2025,prior:false};
const settings = {sessionId:100,session,state:"GA"};
const link = "https://www.legis.ga.gov/legislation/20";
const record = {
  state:"GA",session_id:100,legiscan_id:"8000000020",bill_number:"HB10",title:"Fixture",
  chamber:"house",bill_type:"bill",status:"in_committee",url:link,
  sponsors:["Example"],co_sponsors:[],sponsor:"Example",
};
const checkedAt = "2026-01-02T03:04:05.000Z";
const master = {status:"OK",source:"georgia",checkedAt,session,records:[record],stale:false};
const calls = [];
const writes = [];
let stored;
beforeEach(()=>{
  stored=[];
  calls.length=writes.length=0;
  fixture.scope="river";
  fixture.list=async()=>stored;
  fixture.upsert=async(rows,sid,state)=>{
    assert.deepEqual([sid,state],[100,"GA"]);
    writes.push(rows);
    return rows;
  };
  fixture.reply = ()=>master;
  fixture.request=async(kind,body)=>{
    assert.equal(kind,"georgia");
    calls.push(body);
    return Response.json(await fixture.reply(body));
  };
});

test("repeated checks skip the full session transfer and personal writes on a matching hash",async()=>{
  fixture.list=async()=>{throw Error("Unexpected second download")};
  fixture.reply=({params})=>{
    assert.equal(params.ifHash,"matching");
    return {status:"OK",unchanged:true,checkedAt,source:"georgia",stale:false,
      session:{...session,bill_count:1,dataset_hash:"matching"}};
  };
  const result=await syncBillsForSession({...settings,ifHash:"matching"});
  assert.equal(result.unchanged,true);
  assert.equal(result.total,1);
  assert.equal(result.updated,0);
  assert.equal(writes.length,0);
});

test("concurrent refresh shares one request and updates only changed Georgia records",async()=>{
  const old = {...record,legiscan_id:"71"};
  const [existing] = changedBillRows([old],[],session);
  stored=[{...existing,analysis:"private"}];
  const [a,b]=await Promise.all([syncBillsForSession(settings),syncBillsForSession(settings)]);
  assert.equal(a.updated,0);
  assert.equal(a.bills[0].analysis,"private");
  assert.equal(a,b);
  assert.deepEqual(calls,[{operation:"getMasterList",params:{id:100}}]);
  assert.equal(writes.length,0);
  fixture.reply=()=>({...master,source:"commons",records:[{...record,title:"Updated"}]});
  const c = await syncBillsForSession(settings);
  assert.equal(c.source,"commons");
  assert.equal(c.checkedAt,checkedAt);
  assert.equal(c.updated,1);
  assert.equal(writes[0][0].legiscan_id,"71");
  assert.equal(writes[0][0].title,"Updated");
  assert.ok(!Object.hasOwn(writes[0][0],"analysis"));
});

test("an unpublished session, stale archive or missing timestamp cannot overwrite stored bills",async()=>{
  stored=[record];
  for(const patch of [{stale:true,reason:"unpublished",records:[]},{source:"archive"},{checkedAt:null}]) {
    fixture.reply=()=>({...master,...patch});
    const result=await syncBillsForSession(settings);
    assert.equal(result.stale,true);
    assert.deepEqual(result.bills,stored);
    assert.equal(result.updated,0);
  }
  assert.equal(writes.length,0);
});

test("mixed, repeated and late results are rejected before a write",async()=>{
  for(const patch of [{session:{session_id:101}},{records:[record,record]},{records:[{...record,state:"AL"}]}]) {
    fixture.reply=()=>({...master,...patch});
    await assert.rejects(syncBillsForSession(settings),/session/);
  }
  fixture.reply=()=>{fixture.scope="pine";return master;};
  await assert.rejects(syncBillsForSession(settings),/Workspace changed/);
  assert.equal(writes.length,0);
});

test("a refresh never walks the historical archive",async()=>{
  await syncAllBillSessions({sessions:[session,{...session,session_id:101,prior:true}]});
  assert.deepEqual(calls,[{operation:"getMasterList",params:{id:100}}]);
});

test("retired archive-only rows are counted but never written over working copies",async()=>{
  const retired = {...record,bill_number:"SB8",legiscan_id:"805",archiveOnly:true};
  fixture.reply=()=>({...master,records:[retired,record],archiveOnly:1});
  stored=[{...retired,title:"Original working copy"}];
  const result=await syncBillsForSession(settings);
  assert.equal(result.archiveOnly,1);
  assert.equal(result.total,2);
  assert.equal(result.updated,1);
  assert.deepEqual(writes[0].map(bill=>bill.bill_number),["HB10"]);
});

test("sponsor, PDF and text requests carry both bill and session identity",async()=>{
  const pdf="https://www.legis.ga.gov/api/legislation/document/20252026/22";
  const texts=[{doc_id:21,version_number:1},{doc_id:22,version_number:2,state_link:pdf,mime:"application/pdf",lc:"LC 31 0010S"}];
  const bill={...record,bill_id:record.legiscan_id,sponsors:[{name:"Example"}],texts};
  fixture.reply=({operation,params})=>operation==="getBill" ? {bill} :
    {text:{doc_id:params.id,content:"Readable Georgia text "+params.id,mime:"text/plain"}};
  const doc=await client.fetchBillPDFLink(record);
  assert.equal(doc.pdfLink,pdf);
  assert.deepEqual(doc.sponsorNames,["Example"]);
  const latest=await client.fetchNewestBillText(record);
  assert.equal(latest.text,"Readable Georgia text 22");
  assert.equal(latest.lc,"LC 31 0010S");
  assert.deepEqual(calls[0],{operation:"getBill",params:{id:"8000000020",sessionId:100,billNumber:"HB10"}});
  assert.deepEqual(calls.at(-1),{operation:"getBillText",params:{id:22,billId:"8000000020",sessionId:100,billNumber:"HB10"}});
  fixture.reply=()=>({bill:{...bill,session_id:101}});
  await assert.rejects(client.fetchNewestBillText(record),/verified/);
  fixture.reply=({operation})=>operation==="getBill" ? {bill} : {text:{doc_id:21,content:"Different document"}};
  await assert.rejects(client.fetchNewestBillText(record),/unavailable/);
});

test("one getBill opens the record and preserves local fields and committee annotations",async()=>{
  const pdf=link+"/version/2";
  const texts=[
    {doc_id:201,version_number:1,lc:"LC 31 0010",state_link:link+"/version/1"},
    {doc_id:202,version_number:2,lc:"LC 31 0010S",state_link:pdf,mime:"application/pdf"},
  ];
  const action={date:"2025-01-18",action:"House Committee Favorably Reported",chamber:"H"};
  const row={...record,analysis:"Private",summary:"Saved brief",history:[
    {...action,committee_name:"Education"},
    {date:"2025-01-17",action:"Earlier annotation"},
  ]};
  const bill={
    ...record,bill_id:record.legiscan_id,source:"Georgia General Assembly",
    sponsors:[{name:"First",party:"R"},{name:"Second"}],texts,
    committee:{name:"Rules"},committees:[{committee_id:18,name:"Education"}],
    votes:[{roll_call_id:97,date:"2025-01-20",yea:43,nay:0,nv:null,desc:"Final passage",url:link+"#97"}],
    history:[{date:"2025-01-20",action:"House vote"},action],
  };
  fixture.reply=({operation,params})=>operation==="getBill" ? {bill} :
    {text:{doc_id:params.id,content:"Document "+params.id,mime:"text/plain"}};
  const {detail,pdfLink}=await client.fetchBillPDFLink(row);
  const merged=client.withBillDetails(row,detail);
  assert.equal(pdfLink,pdf);
  assert.equal(merged.current_committee,"Rules");
  assert.deepEqual(merged.committees,bill.committees);
  assert.deepEqual(merged.votes,bill.votes);
  assert.deepEqual(merged.sponsors,["First","Second"]);
  assert.equal(merged.sponsor_party,"R");
  assert.equal(merged.lc_number,"LC 31 0010S");
  assert.deepEqual(merged.texts.map(t=>t.doc_id),[202,201]);
  assert.deepEqual(merged.history,[bill.history[0],...row.history]);
  assert.equal(merged.summary,row.summary);
  assert.equal(merged.analysis,row.analysis);
  assert.equal(row.history.length,2);
  assert.equal(client.withBillDetails(row,{...detail,session_id:101}),row);
  assert.equal(client.withBillDetails(row,{...detail,bill_number:"HB11"}),row);
  const {default:BillRecord}=await app.ssrLoadModule("/src/components/bills/BillRecord.jsx");
  const html=renderToStaticMarkup(React.createElement(BillRecord,{bill:merged,provenance:detail.source}));
  for (const label of ["Education","House vote","Earlier annotation","Final passage","Yea 43","Nay 0","Not voting —","LC 31 0010S",pdf]) {
    assert.ok(html.includes(label),label);
  }
  assert.equal(calls.length,1);
  assert.equal(writes.length,0);
  const versions=await client.fetchBillTextVersionsForAI(row);
  assert.deepEqual(versions.map(v=>[v.doc_id,v.lc,v.newest]),[[202,"LC 31 0010S",true],[201,"LC 31 0010",false]]);
});

test("preview targets stay bounded across a large session and accept an exact bill lookup",()=>{
  const rows=Array.from({length:5000},(_,i)=>({...record,legiscan_id:String(i+1),bill_number:"HB"+(i+1)}));
  const numbers=rows.map(row=>row.bill_number);
  const targets=client.selectBillPreviews(rows,numbers,"hb 5000",100);
  assert.equal(targets.length,7);
  assert.equal(targets.at(-1),rows.at(-1));
  assert.equal(client.selectBillPreviews(rows,numbers,"HB1",100).length,6);
  assert.deepEqual(client.selectBillPreviews(rows,[],"hb 5000",100),[rows.at(-1)]);
  assert.deepEqual(client.selectBillPreviews(rows,numbers,"hb 5000",101),[]);
  assert.deepEqual(client.selectBillPreviews(rows,[],"Education",100),[]);
});

test("only Georgia links appear for archived bills, manual attachments retain safe links",()=>{
  assert.equal(client.billSourceLink({...record,url:"https://legiscan.com/GA/bill/HB10"}),null);
  assert.equal(client.billSourceLink({...record,url:"https://openstates.org/ga/bill/HB10",pdf_url:link}),link);
  assert.equal(client.billSourceLink({pdf_url:"https://example.org/local.pdf"}),"https://example.org/local.pdf");
  assert.equal(client.billSourceLink({pdf_url:"javascript:alert(1)"}),null);
  assert.equal(client.officialBillLink("https://www.legis.ga.gov.example.org/doc"),null);
});
