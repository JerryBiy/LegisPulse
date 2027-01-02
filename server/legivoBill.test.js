import test from "node:test";
import assert from "node:assert/strict";
import {Readable} from "node:stream";
import {Buffer} from "node:buffer";
import {buildLegivoHandler} from "./legivo.js";
import {createBillReader,extractReview,purposeEntries} from "./legivoBill.js";
import {relatedDates,supportsBillFinding} from "./legivoDates.js";
import {contentDigest} from "./legivoIngest.js";
import {createGeorgiaDetails} from "./georgiaDetail.js";
import {billsInQuestion,reviewDraft} from "../src/lib/legivoEvidence.js";

const selected={state:"GA",session_id:2167,profile:"representative",team_id:null};
const session={...selected,year_start:2025,year_end:2026,is_special:false};
const record={...session,bill_number:"HB268",legiscan_id:"1955594",ga_session_id:1033,ga_library:"20252026",ga_legislation_id:69929};
const bill={...record,bill_id:1955594,texts:[
  {name:"HB 268/AP*",type:"Enrolled",date:"2025-04-01",doc_id:238529},
  {name:"LC 49 2197/a",date:"2025-02-05",doc_id:231344,lc:"LC 49 2197/A"}
]};
const listing={kind:"bill",visibility:"archive",state:"GA",session:2167,bill:"HB268",ref:"bill:1955594",
  url:"https://www.legis.ga.gov/legislation/69929",excerpt:"signed · Education · State archive listing",indexed:"2026-01-01"};
const filters={bill:"HB268",meeting:"",version:"",query:"",scope:"official"};
const body={intent:"research",question:"hb 268",allowPublicAI:true,selected,filters};
const env={PULSE_AI_ENABLED:"true",OPENAI_API_KEY:"synthetic"};
const contents="25 HB 268/AP House Bill 268 (AS PASSED HOUSE AND SENATE)\nAN ACT\nTo require public schools to implement a mobile panic alert system; to provide for the transfer of student records between schools; to provide for related matters. BE IT ENACTED. Section 20-2-591. A school shall test this system.";
const json=content=>new Response(JSON.stringify(content));
function setup({send,meter=(_user,_kind,send)=>send,config=env,identity=record,content=contents,source=listing,versions=bill.texts,client={}}={}){
  const calls=[];
  const details={bill:async()=>({...bill,texts:versions}),text:async(r,id)=>{
    calls.push(id);
    return {...r,doc_id:id,source:"Georgia General Assembly",state_link:"https://www.legis.ga.gov/api/legislation/document/20252026/"+id,
      bill_id:1955594,content,mime:"text/plain"};
  }};
  const readBill=createBillReader({details,archive:{find:async()=>identity}});
  const authenticate=async()=>({principal:"mock-user",selected,sessions:[session],client:{
    rpc:async(_,args)=>({data:{sources:args.p_version&&source.kind!=="version"?[]:[source],selected}}),...client}});
  const handler=buildLegivoHandler({meter,env:config,authenticate,readBill,send:async(url,options)=>{
    calls.push("completion");
    return send(url,JSON.parse(options.body));
  }});
  async function run(input=body){
    const req=Readable.from([Buffer.from(JSON.stringify(input))]);
    req.method="POST";req.headers={authorization:"Bearer synthetic"};
    let status=200,result;
    await handler(req,{setHeader:()=>{},writeHead:n=>{status=n},end:value=>{result=JSON.parse(value)}});
    return {status,result};
  }
  return {run,calls};
}

test("a listing alone triggers a scoped, live bill read and three independently checked kinds of finding",async()=>{
  let request;
  const {run,calls}=setup({send:async(url,input)=>{
    request=input;
    const {sources}=JSON.parse(input.messages[1].content);
    const passage=sources[0].passages.find(p=>p.text.includes("alert system")).id;
    const entries=[
      {passage,label:"Proposal",analysis:"The bill requires a mobile alert system."},
      {passage,label:"For",analysis:"An alert could help responders coordinate."},
      {passage,label:"Against",analysis:"Implementation could require extra training."},
      {passage,label:"Proposal",analysis:"This costs $9234."},
      {passage,label:"For",analysis:"See Code section 20-2-268."},
      {passage:500,label:"Against",analysis:"Invented source."}
    ];
    return json({choices:[{finish_reason:"stop",message:{content:JSON.stringify({entries})}}],usage:{total_tokens:325}});
  }});
  const {status,result}=await run();
  assert.equal(status,200);
  assert.deepEqual(calls,[238529,"completion"]);
  assert.equal(request.response_format.type,"json_schema");
  assert.deepEqual(request.response_format.json_schema.schema.properties.entries.items.properties.label.enum,["Proposal","For","Against"]);
  assert.doesNotMatch(request.messages[1].content,/archive listing|bill:1955594|team_id|1955594/);
  assert.deepEqual(result.entries.map(e=>e.label),["Proposal","For","Against"]);
  assert.equal(result.review.issue,null);
  assert.ok(result.entries.every(e=>e.quote.includes("panic alert system")));
  assert.deepEqual(result.review.codes,[{code:"20-2-591",page:null}]);
  assert.equal(result.backing.source.ref,listing.ref);
  assert.equal(result.sources[0].ref,listing.ref);
  assert.equal(result.sources[0].passages,undefined);
  assert.equal(result.tokens,325);
  const saved=reviewDraft(result).text;
  for(const t of ["What the bill does","Case for","Case against","20-2-591","/20252026/238529"])assert.ok(saved.includes(t));
  assert.doesNotMatch(saved,/9234|20-2-268|Invented source|For review/);
});

test("briefing uses witness questions, answers the user's focus, and rejects summary labels and invented costs",async()=>{
  let payload;
  const {run}=setup({send:async(_,input)=>{
    payload=input;
    const {sources}=JSON.parse(input.messages[1].content);
    const passage=sources[0].passages.find(p=>p.text.includes("alert system")).id;
    const entries=[
      {passage,label:"Against",analysis:"Wrong mode."},
      {passage,label:"Answer",analysis:"Public schools would need a mobile alert system."},
      {passage,label:"Provision",analysis:"The requirement covers mobile panic alerts."},
      {passage,label:"Issue",analysis:"The cost is $3000."},
      {passage,label:"Issue",analysis:"Installation and maintenance responsibilities."},
      {passage,label:"Question",analysis:"What training would schools need for the alert system?"},
      {passage,label:"Question",analysis:"Someone has already answered this."}
    ];
    return json({choices:[{message:{content:JSON.stringify({entries})}}]});
  }});
  const {status,result}=await run({...body,intent:"brief",question:"Who has to install alerts under HB 268?"});
  assert.equal(status,200);
  assert.match(payload.messages[0].content,/committee brief/i);
  const labels=["Answer","Provision","Issue","Question"];
  assert.deepEqual(payload.response_format.json_schema.schema.properties.entries.items.properties.label.enum,labels);
  assert.deepEqual(result.entries.map(e=>e.label),labels);
  const text=reviewDraft(result).text;
  assert.match(text,/Your question[\s\S]*Key provisions[\s\S]*Issues to examine[\s\S]*Questions for witnesses/);
  assert.doesNotMatch(text,/Wrong mode|already answered|3000|Case for|Georgia Code sections|Possible arguments/);
});

test("briefs stay distinct when AI is off and do not pretend to answer unsupported questions",async()=>{
  const {run,calls}=setup({config:{PULSE_AI_ENABLED:"false"}});
  const {result}=await run({...body,intent:"brief",question:"What is the cost of HB 268?"});
  assert.equal(result.review.kind,"brief");
  const text=reviewDraft(result).text;
  assert.match(text,/couldn’t confirm an answer/);
  assert.match(text,/How will schools test alerts/);
  assert.doesNotMatch(text,/Case against|Case for/);
  assert.deepEqual(calls,[238529]);
});

test("sources only does not send a prompt, includes Code references and shares only public snapshots",async()=>{
  const {run,calls}=setup();
  const payload={...body,question:"",allowPublicAI:false};
  const [{status,result}]=await Promise.all([run(payload),run(payload)]);
  assert.equal(status,200);
  assert.equal(result.review.requestedAI,false);
  assert.equal(result.review.issue,null);
  assert.ok(result.entries.every(e=>e.extract&&e.label==="Proposal"));
  assert.match(result.entries[0].analysis,/panic alert system/);
  assert.equal((await run({...payload,question:"private"})).status,400);
  assert.equal((await run({...payload,filters:{...filters,scope:"workspace"}})).status,400);
  assert.deepEqual(calls,[238529]);
});

test("sources-only summaries lead with the tax exemption, not the compliance boilerplate",()=>{
  const content="AN ACT To provide a homestead exemption from municipal ad valorem taxes in the City of West Point; "+
    "to provide for definitions; to provide for compliance with constitutional requirements and local tax law; "+
    "to provide for effective dates; BE IT ENACTED. SECTION 1.";
  const {passages}=extractReview({content,anchors:[{offset:0}],extraction:"pdf"});
  const entries=purposeEntries(passages);
  assert.equal(entries.length,1);
  assert.match(entries[0].analysis,/provide a homestead exemption from municipal ad valorem taxes/);
  assert.ok(content.includes(entries[0].quote));
  assert.equal(entries[0].page,1);
});

test("AI outages, unsupported responses and disabled AI retain document evidence with an explicit fallback",async()=>{
  for(const [config,send,issue] of [
    [{PULSE_AI_ENABLED:"false"},null,"unavailable"],
    [env,async()=>{throw Error("private error")},"unavailable"],
    [env,async()=>new Response("limit",{status:429}),"limited"],
    [env,async()=>json({choices:[{message:{content:"{}",tool_calls:[{}]}}]}),"rejected"],
    [env,async()=>json({choices:[{message:{content:'{"entries":[]}'}}]}),"partial"]
  ]){
    const {run,calls}=setup({send,config});
    const {status,result}=await run();
    assert.equal(status,200);
    assert.equal(result.review.issue,issue);
    assert.ok(result.entries.every(e=>e.extract));
    assert.deepEqual(new Set(result.entries.map(e=>e.label)),new Set(["Proposal","For","Against"]));
    assert.doesNotMatch(JSON.stringify(result),/private error/);
    assert.equal(calls.length,send?2:1);
  }
});

test("wrong bill, wrong session, unconfirmed draft and missing text cannot fall through to title-only AI",async()=>{
  for(const patch of [{identity:{...record,session_id:2268}},{identity:{...record,legiscan_id:"124"}},
    {content:contents.replaceAll("268","276")},{versions:[]},{content:""}]){
    const {run,calls}=setup(patch);
    const {status,result}=await run();
    assert.equal(status,422);
    assert.equal(result.reason,"bill_text");
    assert.equal(calls.includes("completion"),false);
  }
  const {run,calls}=setup();
  const filter=version=>({...body,filters:{...filters,version}});
  assert.equal((await run(filter("unknown"))).status,422);
  assert.equal(calls.length,0);
  assert.equal((await run(filter("231344"))).result.review.document,"GA-1033-69929-231344");
  assert.equal(calls[0],231344);
  const denied=setup({source:{...listing,visibility:"team"}});
  assert.equal((await denied.run()).status,403);
  assert.deepEqual(denied.calls,[]);
});

test("references span the full text and only include first page links, including decimal and lettered sections",()=>{
  const first="AN ACT To require all relevant records pursuant to Code Section 20-2-591. Dial 9-1-1. ";
  const middle="The authority shall review every submission. ".repeat(1000);
  const last="Code sections 49-4A-8 and 20-2-2084.1 refer to 20-2-591.";
  const {codes,passages}=extractReview({content:first+middle+last,anchors:[{offset:0},{offset:first.length},{offset:first.length+middle.length}],extraction:"pdf"},"submission");
  assert.deepEqual(codes,[{code:"20-2-591",page:1},{code:"49-4A-8",page:3},{code:"20-2-2084.1",page:3}]);
  assert.ok(passages.length<=32&&passages.every(p=>p.text.length<=420));
  assert.deepEqual(billsInQuestion("What would House Bill 268 do? hb-268 and SB 1."),["HB268","HB268","SB1"]);
});

function pdfPages(texts){
  let content="";
  const anchors=texts.map(t=>{
    const offset=content.length;
    content+=t+"\n";
    return {offset};
  });
  return {anchors,content,extraction:"pdf",checked:true};
}

test("a question with two deadlines reaches both operative provisions across a long document",()=>{
  const texts=Array.from({length:57},()=>
    "Public schools shall maintain a school safety plan for each public school. ".repeat(13));
  texts[0]="AN ACT To require mobile panic alerts and school safety plans; to add behavioral health provisions. BE IT ENACTED.";
  texts[3]="Not later than July 1, 2026, each public school shall implement a mobile panic alert system.";
  texts[4]="Not later than July 1, 2026, each public school shall procure school mapping data.";
  texts[46]="No later than January 1, 2027, each public school safety plan shall include provisions to address behavioral health needs.";
  texts[56]="Unrelated Code Section 40-1-2 applies to traffic reports.";
  const question="HB 268: By what dates must public schools implement mobile panic alerts and include behavioral health provisions in school safety plans?";
  const {passages,codes,pageCount}=extractReview(pdfPages(texts),question);
  assert.equal(pageCount,57);
  assert.ok(passages.length<=32);
  assert.ok(passages.every(p=>p.text.length<=420&&texts[p.page-1].includes(p.text)));
  assert.deepEqual(codes,[{code:"40-1-2",page:57}]);
  const both=relatedDates(passages,question,[]);
  assert.deepEqual(both.map(p=>p.page).sort((a,b)=>a-b),[4,47]);
  assert.ok(both.every(p=>p.extract&&texts[p.page-1].includes(p.quote)));
  assert.deepEqual(relatedDates(passages,question,[{analysis:"The plan is due January 1, 2027."}]).map(p=>p.page),[4]);
  assert.deepEqual(relatedDates(passages,"When are the harbor permits due?",[]),[]);
  const alert="Public schools must implement mobile panic alerts by July 1, 2026.";
  assert.equal(supportsBillFinding(alert,texts[3],question,passages),true);
  assert.equal(supportsBillFinding(alert,texts[4],question,passages),false);
});

test("short bills retain expiry clauses without a legislative verb and separate approval conditions",()=>{
  const texts=[
    "AN ACT To provide an exemption for eligible persons; to provide for a referendum. BE IT ENACTED.",
    "A taxpayer shall complete the official form for the previous tax year. ".repeat(14),
    "The exemption covers the years following approval and ending on December 31, 2039.",
    "If more than half the votes are for approval, Section 1 shall become effective on January 1, 2027.",
    "All laws and parts of laws in conflict with this Act are repealed."
  ];
  const question="What must happen before the exemption applies, and when does it end?";
  const {passages}=extractReview(pdfPages(texts),question);
  assert.deepEqual(relatedDates(passages,question,[]).map(p=>p.page).sort(),[3,4]);
  const missing=relatedDates(passages,question,[{analysis:"Voter approval would make it effective on January 1, 2027."}]);
  assert.equal(missing.length,1);
  assert.equal(missing[0].page,3);
  assert.match(missing[0].analysis,/December 31, 2039/);
});

test("commencement and delayed sections are distinct from incidental appeal periods",()=>{
  const question="When does the bill take effect, and do any sections have a different effective date?";
  const texts=[
    "AN ACT To provide for permits. BE IT ENACTED.",
    "A permit holder may appeal within 30 days of the effective date of the decision.",
    "Except as provided below, this Act shall become effective on September 28, 2031. Sections 4 and 7 take effect on May 11, 2032."
  ];
  const {passages}=extractReview(pdfPages(texts),question);
  assert.equal(passages.filter(p=>p.page===3).length,2);
  assert.ok(!passages.some(p=>p.text.includes("2031")&&p.text.includes("2032")));
  const missing=relatedDates(passages,question,[{analysis:"The general date is September 28, 2031."}]);
  assert.equal(missing.length,1);
  assert.equal(missing[0].page,3);
  assert.match(missing[0].analysis,/Sections 4 and 7 take effect on May 11, 2032/);
  assert.deepEqual(relatedDates(passages,question,[{analysis:texts[2]}]),[]);
});

test("dates are checked as units and an excerpt cannot establish an omission",()=>{
  const quote="The report is due no later than April 17, 2034 and the fee expires November 5, 2035.";
  for(const analysis of [
    "The fee expires April 5, 2035.","A report is due November 17, 2034.","The fee expires in 2025.",
    "The bill does not state an end date.","An effective date isn't specified.","No separate deadline appears here.",
    "The act is silent on expiration.","There is no date for the second requirement."
  ])assert.equal(supportsBillFinding(analysis,quote),false,analysis);
  assert.equal(supportsBillFinding("The report is due no later than April 17, 2034.",quote),true);
  assert.equal(supportsBillFinding("The fee does not apply to residents.","This fee shall not apply to residents."),true);
});

test("the prompt accepts separately cited answers, removes an unsupported denial and supplies the missing date as bill text",async()=>{
  const question="HB 268: When are the permit applications due and when does the registration fee expire?";
  const content=contents+" Permit applications are due by May 3, 2031. "+
    "A separate general rule applies to lawfully submitted forms. ".repeat(16)+
    "The registration fee expires on August 26, 2034.";
  for(const omit of [false,true]){
    const {run,calls}=setup({content,send:async(_,input)=>{
      assert.match(input.messages[0].content,/separate Answer entry/);
      const passages=JSON.parse(input.messages[1].content).sources[0].passages;
      const application=passages.find(p=>p.text.includes("May 3")).id;
      const fee=passages.find(p=>p.text.includes("August 26")).id;
      const entries=[
        {passage:application,label:"Answer",analysis:"Permit applications are due by May 3, 2031."},
        {passage:omit?application:fee,label:"Answer",analysis:omit?"The bill does not specify an end date.":"The registration fee expires on August 26, 2034."},
        {passage:application,label:"Proposal",analysis:"The text sets a permit application deadline."},
        {passage:application,label:"For",analysis:"A deadline might help agencies plan."},
        {passage:application,label:"Against",analysis:"A deadline could burden late applicants."}
      ];
      return json({choices:[{message:{content:JSON.stringify({entries})}}]});
    }});
    const {status,result}=await run({...body,question});
    assert.equal(status,200);
    assert.deepEqual(calls,[238529,"completion"]);
    const answers=result.entries.filter(e=>e.label==="Answer");
    assert.equal(answers.length,2);
    assert.match(answers[0].quote,/May 3, 2031/);
    assert.match(answers[1].quote,/August 26, 2034/);
    assert.equal(!!answers[1].extract,omit);
    assert.equal(result.review.partialAnswer,omit);
    assert.equal(result.review.issue,omit?"partial":null);
    const draft=reviewDraft({...result,review:{...result.review,excerptPages:18,pageCount:57}});
    assert.match(draft.note,/excerpts from 18 of 57 pages/);
    assert.equal(draft.note.includes("Some parts need checking"),omit);
    assert.doesNotMatch(draft.text,/does not specify/);
  }
});

test("passed Georgia text is kept without Commons and unrelated AP labels and floor amendments stay excluded",async()=>{
  const official=async()=>({id:69929,session:{id:1033,library:"20252026",type:1},chamber:1,documentType:1,number:"268",
    versions:[{id:238529,name:"HB 268/AP*",versionNumber:14},{id:2,name:"SB 268/AP",versionNumber:19},
      {id:9,name:"Sen Floor Amend 2 AM 49 0268",versionNumber:12},{id:231344,name:"LC 49 2197/a",versionNumber:2}]});
  const service=createGeorgiaDetails({official,commons:async()=>{throw Error("offline")}});
  assert.deepEqual((await service.bill(record)).texts.map(v=>v.doc_id),[238529,231344]);
});

test("archived copies require a matching checksum and cannot substitute for another known version",async()=>{
  const row={state:"GA",session_id:2167,bill_number:"HB268",document_kind:"text",extraction:"pdf",anchors:[{offset:0}],
    issued:"2025-04-01",title:"HB 268/AP*",external_id:"GA-1033-69929-238529",content:contents,checksum:contentDigest(contents),
    source_url:"https://www.legis.ga.gov/api/legislation/document/20252026/238529"};
  const source={...listing,ref:"version:fixture",kind:"version",issued:row.issued,url:row.source_url,excerpt:contents.slice(0,30),
    anchor:"text · Doc "+row.external_id+" · Page 1 · "+row.checksum.slice(0,12)};
  const client={from(){return this},select(){return this},eq(){return this},async maybeSingle(){return {data:row}}};
  const ctx={client,selected,sessions:[session]};
  const input={ctx,filters,question:"HB 268",sources:[source,listing]};
  const reader=createBillReader({archive:{find:async()=>record},details:{bill:async()=>bill,text:async()=>{throw Error("offline")}}});
  const found=await reader(input);
  assert.ok(found.archived);
  assert.equal(found.backing.source.ref,source.ref);
  assert.equal(found.source.url,row.source_url);
  assert.deepEqual(found.codes,[{code:"20-2-591",page:1}]);
  const exact=await reader({...input,filters:{...filters,version:"fixture"},sources:[source]});
  assert.equal(exact.archived,false);
  assert.equal(exact.source.ref,source.ref);
  await assert.rejects(reader({...input,sources:[listing,{...source,anchor:source.anchor.replace("238529","231344")}]}));
  row.content+=" Tampered after import.";
  await assert.rejects(reader(input));
});

test("a private search, an absent document or a mismatched bill cannot be sent to the AI provider",async()=>{
  for(const scope of ["workspace","combined"]){
    const {run,calls}=setup();
    assert.equal((await run({...body,filters:{...filters,scope}})).status,400);
    assert.deepEqual(calls,[]);
  }
  const {run,calls}=setup({source:{...listing,bill:"HB267"}});
  assert.equal((await run()).status,403);
  assert.deepEqual(calls,[]);
});

test("The principal change in a Georgia amending bill precedes its procedural clauses",()=>{
  const text="To amend Chapter 2 of Title 21 of the Official Code of Georgia Annotated, relating to elections, "+
    "so as to establish the Election Equipment Specifications and Standards Committee to prepare recommendations for election equipment; "+
    "to provide for membership and duties; to provide for reporting; to provide for input from certain stakeholders.";
  const [first]=purposeEntries([{page:1,text}]);
  assert.match(first.analysis,/would establish the Election Equipment/);
  assert.equal(first.quote,text);
});

test("the monthly limit leaves the bill text and verified passages available without paid retries",async()=>{
  const {run,calls}=setup({meter:()=>async()=>{throw Object.assign(Error("Limit"),{status:402})}})
  const {status,result}=await run()
  assert.equal(status,200)
  assert.equal(result.review.issue,"budget")
  assert.ok(result.entries.length>0)
  assert.ok(!calls.includes("completion"))
})
