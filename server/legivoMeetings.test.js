import assert from "node:assert/strict";
import {Buffer} from "node:buffer";
import {Readable} from "node:stream";
import test from "node:test";
import {buildLegivoHandler} from "./legivo.js";
import {buildProviderHandler} from "./providers.js";
import {createRecordingReader} from "./legivoMeetings.js";
import {createCommons} from "./georgiaCommons.js";
import {meetingKind,turnLink,turnTime} from "../src/lib/legivoTasks.js";
import {reviewDraft} from "../src/lib/legivoEvidence.js";

const session={state:"GA",session_id:2167,session_name:"2025-2026 Regular Session",year_start:2025,year_end:2026,is_special:false};
const selected={state:"GA",session_id:2167,profile:"staff",team_id:null};
const date="2026-02-05",slug=date+"/house-rules",id="meeting:"+slug;
const url="https://georgiacommons.org/state/legislative/meetings/"+slug;
const video="https://vimeo.com/12345678";
const doc={slug,meeting_id:12345678,meeting_date:date,url,video_url:video,corpus:{id},session:{name:session.session_name,id:1033},
  transcript_path:"/api/documents/"+id+"/parts/transcript"};
const filters={scope:"official",query:"",bill:"",version:"",meeting:id};
const input={intent:"meeting",allowPublicAI:false,question:"",selected,filters};
const env={PULSE_AI_ENABLED:"true",OPENAI_API_KEY:"synthetic"};
const authenticate=async()=>({principal:"test",selected,sessions:[session]});
const turns=[
  "The committee is considering HB 268 and emergency alert systems in schools.",
  "We passed some bills a session or two back.",
  "Does this bill pass?",
  "The motion carries.",
  "Please send the revised report by Monday."
].map((text,seq)=>({text,seq,start_seconds:seq*20.7}));
const listing={id,date,url,title:"House Rules Committee",doc_type:"meeting_transcript",collection:"legislative_meetings"};

function fixture({change={},rows=turns}={}){
  const calls=[];
  const reader=createRecordingReader({commons:async path=>{
    calls.push(path);
    if(path.startsWith("search?"))return path.includes("cursor=")?{results:[listing]}:
      {results:[{...listing,url:"https://example.org/other",id:id+"-other"}],next_cursor:"page-2"};
    if(path==="documents/"+id)return {...doc,...change};
    const start=Number(new URLSearchParams(path.split("?")[1]).get("start"));
    return {meeting:doc,total_turns:rows.length,start,turns:rows.slice(start,start+3),next_start:start+3<rows.length?start+3:null};
  }});
  return {reader,calls};
}
async function post(handler,data,kind){
  const req=Readable.from([Buffer.from(JSON.stringify(data))]);
  req.method="POST";req.headers={authorization:"Bearer test"};
  let status=200,body;
  await handler(req,{setHeader:()=>{},writeHead:s=>{status=s},end:json=>{body=JSON.parse(json)}},kind);
  return {status,body};
}

test("the selected session determines the cached directory, with no arbitrary URLs or user search strings",async()=>{
  const {reader,calls}=fixture();
  const provider=buildProviderHandler({meter:(_user,_kind,send)=>send,authenticate,recordings:reader,env});
  const search=sessionId=>post(provider,{operation:"listRecordings",params:{sessionId,state:"GA"}},"georgia");
  assert.equal((await search(2268)).status,403);
  assert.equal(calls.length,0);
  const [first,again]=await Promise.all([search(2167),search(2167)]);
  assert.deepEqual(first,again);
  assert.deepEqual(first.body.recordings,[{id,date,title:listing.title}]);
  assert.equal(calls.length,2);
  assert.match(calls[0],/session=2025-2026/);
  assert.match(calls[1],/cursor=page-2/);
  let sent=false;
  const guarded=createCommons({send:async()=>{sent=true;throw Error()}});
  for(const path of ["documents/"+id+"/parts/transcript?start=0&limit=500&url=x","documents/"+id+"/../other",
    "documents/"+id+"/parts/summary",calls[0]+"&q=other",calls[0]+"&limit=200"])
    await assert.rejects(guarded(path));
  assert.equal(sent,false);
});

test("free notes read every transcript page, keep times and omit speculative decisions without contacting AI",async()=>{
  const {reader,calls}=fixture();
  let paid=0;
  const handler=buildLegivoHandler({meter:(_user,_kind,send)=>send,env,authenticate,readMeeting:reader.read,send:()=>{paid++}});
  const {status,body}=await post(handler,input);
  assert.equal(status,200);
  assert.equal(paid,0);
  assert.equal(body.backing,null);
  assert.deepEqual(calls.slice(-2),[0,3].map(n=>"documents/"+id+"/parts/transcript?start="+n+"&limit=500"));
  assert.equal(body.recording.turns.length,5);
  assert.deepEqual(body.entries.filter(e=>e.label==="Decision").map(e=>e.quote),["The motion carries."]);
  assert.ok(body.entries.every(e=>e.extract));
  const draft=reviewDraft(body).text;
  assert.match(draft,/Discussion[\s\S]+Decisions[\s\S]+Follow-ups[\s\S]+Georgia Commons/);
  assert.ok(draft.includes(video+"#t=62s"));
  assert.doesNotMatch(draft,/witnesses|Case for|Code sections/);
  assert.equal(turnTime(3723.7),"1:02:03");
  assert.equal(turnLink("https://example.org/123",1),null);
  assert.equal((await post(handler,{...input,question:"private input"})).status,400);
  assert.equal((await post(handler,{...input,filters:{...filters,scope:"workspace"}})).status,400);
  assert.equal((await post(handler,{...input,filters:{...filters,meeting:"capture:private"}})).status,400);
});

test("AI notes use transcript passages only, preserving supported discussion when a vote or assignment is invented",async()=>{
  let payload;
  const handler=buildLegivoHandler({meter:(_user,_kind,send)=>send,env,authenticate,readMeeting:fixture().reader.read,send:async(_,req)=>{
    payload=JSON.parse(req.body);
    const records=JSON.parse(payload.messages[1].content).sources;
    const passage=records[0].passages.find(p=>p.text.includes("alert systems")).id;
    const entries=[
      {label:"Answer",passage,analysis:"The discussion concerned school alert systems."},
      {label:"Discussion",passage,analysis:"HB 268 was under consideration."},
      {label:"Decision",passage,analysis:"HB 268 passed."},
      {label:"Discussion",passage,analysis:"The committee passed the bill."},
      {label:"Follow-up",passage,analysis:"The chair will send a letter."},
      {label:"Discussion",passage,analysis:"SB 268 was under consideration."},
      {label:"For",passage,analysis:"Everyone was in favor."}
    ];
    return new Response(JSON.stringify({choices:[{message:{content:JSON.stringify({entries})}}]}));
  }});
  const {body}=await post(handler,{...input,question:"What was discussed about HB 268?",allowPublicAI:true});
  assert.deepEqual(payload.response_format.json_schema.schema.properties.entries.items.properties.label.enum,
    ["Answer","Discussion","Decision","Follow-up"]);
  assert.match(payload.messages[0].content,/machine transcript/);
  assert.doesNotMatch(payload.messages[1].content,/video_url|total_turns|transcript_path|vimeo\.com|team_id/);
  assert.deepEqual(body.entries.map(e=>e.label),["Answer","Discussion"]);
  assert.equal(body.entries[0].seconds,0);
  assert.match(reviewDraft(body).text,/No decision could be confirmed/);
  assert.doesNotMatch(reviewDraft(body).text,/letter|passed|SB 268|in favor/);
});

test("mismatched transcripts, cross-session results and incomplete turns cannot produce notes",async()=>{
  for(const bad of [{change:{session:{id:1034,name:"2026 Special Session"}}},{change:{meeting_id:4321}},
    {change:{transcript_path:"https://example.org/"}},{rows:turns.slice(1)}]){
    const handler=buildLegivoHandler({meter:(_user,_kind,send)=>send,env,authenticate,readMeeting:fixture(bad).reader.read});
    assert.equal((await post(handler,input)).body.reason,"recording");
  }
  const {reader}=fixture();
  await assert.rejects(reader.read({ctx:await authenticate(),filters:{...filters,meeting:id+"-other"}}));
  for(const quote of ["The bill was approved last year.","The motion carries if the chair agrees.",
    "I move to approve HB 268.","Did the motion pass?","We passed some bills a session or two back."])
    assert.equal(meetingKind(quote),"Discussion");
});
