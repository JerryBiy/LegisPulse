import test from "node:test";
import assert from "node:assert/strict";
import {baseline,seed,migrate,request} from "./database.mjs";
import {mergeCues,inspectVideo,parseRoom,publicSources,sessionFor,meetingDate} from "../supabase/functions/meeting-sweep/sources.js";
import {digest,rotate,mayReplace,collect,device} from "../supabase/functions/meeting-sweep/collector.js";

const id="123456789", person="10000000-0000-4000-8000-000000000002";
const pair={video_id:id,chamber:"House",title:"Rules",meeting_date:"2026-03-05",session_id:9001};
const sessions=[{state:"GA",year_start:2025,year_end:2026,is_special:false,session_id:9001}];
const turns=[{seconds:12,text:"House Bill 268 addresses emergency alerts in public schools."},
  {seconds:25,text:"The motion passes."},{seconds:30,text:"Please send the report to committee members."}];

test("Automatic publications are scoped by session, independent of private transcripts and read-only",async t=>{
  const db=await baseline();
  t.after(()=>db.close());
  await seed(db);
  await migrate(db,"all");
  const key=await db.query("select pulse.request_meeting_sweep() as active");
  assert.equal(key.rows[0].active,false);
  await request(db,person,"select set_pulse_context(null,'GA',9001,'representative')");
  await db.query("insert into ga_meeting_briefs(video_id,session_id,chamber,meeting_date,title,status) values ('1234567',9001,'House',current_date,'Rules','live'),('1234568',9002,'House',current_date,'Rules','pending')");
  assert.deepEqual(await request(db,person,"select video_id from ga_meeting_briefs"),[{video_id:"1234567"}]);
  for(const sql of ["update ga_meeting_briefs set title='forged'","select * from legivo_sweep_control",
    "select pulse.request_meeting_sweep()","delete from ga_meeting_briefs"])
    await assert.rejects(request(db,person,sql));
  await assert.rejects(db.transaction(async tx=>{await tx.exec("set local role anon;select * from ga_meeting_briefs")}));
});
test("Official room and video identity, calendar date, and transcript links are checked before any fetch",async()=>{
  const room=parseRoom('<script type="application/ld+json">'+JSON.stringify({"@graph":[{itemListElement:[
    {"@type":"VideoObject",embedUrl:"https://player.vimeo.com/video/"+id+"?public=1",name:"Rules"},
    {"@type":"VideoObject",embedUrl:"https://other.test/video/"+id,name:"fake"}]}]})+'</script>');
  assert.equal(room.length,1);
  const video={id,privacy:"anybody",owner:{id:138794257},title:"3.5.26 Rules",live_event:{status:"pending"}};
  assert.equal(inspectVideo(id,{video}).pending,true);
  assert.equal(inspectVideo(id,{video:{...video,live_event:{status:"streaming"}}}).live,true);
  assert.equal(meetingDate("3.5.26 Rules"),"2026-03-05");
  assert.equal(meetingDate("2.31.26 Rules"),null);
  assert.equal(sessionFor(sessions,"2026-03-05","Special Session"),null);
  for(const change of [{privacy:"unlisted"},{id:124},{owner:{id:13}}])
    assert.throws(()=>inspectVideo(id,{video:{...video,...change}}));
  let sent=0;
  const client=publicSources(null,()=>{sent++});
  await assert.rejects(client.captions("https://example.com/1.vtt"));
  await assert.rejects(client.video("../index"));
  await assert.rejects(client.room(id+"/private"));
  assert.equal(sent,0);
  assert.deepEqual(rotate([1,2,3],1,2),[3,1]);
});
test("Notes join sentence fragments, extract bill mentions and preserve verified results over late voice jobs",()=>{
  const result=digest({...pair,turns:mergeCues([{start:1,text:"House Bill"},{start:3,text:"268 concerns school safety."},
    {start:15,text:"The motion passes."},{start:30,text:"I move to approve a resolution."}])});
  assert.deepEqual(result.notes.bills,[{bill:"HB268",seconds:1}]);
  assert.deepEqual(result.notes.entries.filter(e=>e.label==="Decision").map(e=>e.seconds),[15]);
  assert.equal(mayReplace({origin:"commons",status:"ready"},{origin:"whisper",status:"partial"}),false);
  assert.equal(mayReplace({origin:"vimeo",status:"ready"},{origin:"commons",status:"ready"}),true);
  assert.equal(mayReplace({origin:"whisper",status:"partial"},{origin:"vimeo",status:"ready"}),true);
});

// Minimal PostgREST adapter for scheduled runs. No web calls or API credentials.
function fixture(run){
  const rows=[];
  const db={from(name){
    let data=name==="legivo_replay_runs"?[run]:name===(run?"legivo_replay_meetings":"ga_meeting_briefs")?rows:name==="bill_session_sync_state"?sessions:[];
    let upsert,patch,one=false;
    const api={select:()=>api,order:()=>api,limit:()=>api,gte:()=>api,maybeSingle(){one=true;return api},
      eq(k,v){data=data.filter(a=>a[k]===v);return api},in(k,v){data=data.filter(a=>v.includes(a[k]));return api},
      upsert(row){upsert=row;return api},update(row){patch=row;return api},
      then(done){if(upsert)rows.push({turns:[],notes:{entries:[],bills:[]},...upsert});if(patch)for(const row of data)Object.assign(row,patch);
        done({data:one?data[0]:data,error:null})}};
    return api;
  }};
  return {db,rows};
}
test("Repeated room scans, live partials, recording completion, and caption recovery produce one set of notes",async()=>{
  const {db,rows}=fixture();
  const date=new Date("2026-03-05T18:00:00Z");
  let live=true;
  const sources={room:async()=>[{id,title:"Rules"}],recent:async()=>[],captions:async()=>turns,
    video:async()=>({id,live,chamber:"House",title:"Rules",day:"2026-03-05",caption:live?null:"caption"})};
  await collect(db,sources,{cycle:1,rooms:[]},date);
  assert.equal(rows[0].status,"live");
  assert.equal((await device(db,{action:"poll"},date)).jobs[0].video_id,id);
  const command={action:"submit",complete:false,id,turns};
  await device(db,command,date);
  await device(db,command,date);
  assert.equal(rows[0].origin,"whisper");
  assert.equal(rows[0].turns.length,3);
  assert.equal(rows[0].notes.entries.length,3);
  live=false;
  await collect(db,sources,{cycle:2,rooms:[]},date);
  assert.equal(rows.length,1);
  assert.equal(rows[0].origin,"vimeo");
  assert.equal(rows[0].status,"ready");
  assert.ok((await device(db,command,date)).stop);
});

test("Pending rooms are rechecked during other rotations and replay speech replaces live timestamps",async()=>{
  const {db,rows}=fixture();
  const date=new Date("2026-03-05T18:00:00Z");
  let pending=true,live=false;
  const sources={room:async()=>pending?[{id,title:"Rules"}]:[],recent:async()=>[],
    video:async()=>({id,pending,live,chamber:"House",title:"Rules",day:"2026-03-05"})};
  const control=await collect(db,sources,{cycle:1,rooms:[]},date);
  assert.equal(rows.length,0);
  pending=false;live=true;
  await collect(db,sources,{cycle:2,...control},date);
  assert.equal(rows[0].status,"live");
  const input={action:"submit",complete:false,id,turns:[{seconds:3,text:"Hello."}]};
  assert.ok((await device(db,input,date)).saved);
  assert.equal((await device(db,{...input,complete:true},date)).saved,undefined);
  await device(db,{...input,turns},date);
  live=false;
  await collect(db,sources,{cycle:3,...control},date);
  assert.equal(rows[0].status,"partial");
  const final=[{seconds:75,text:"The motion carries."}];
  assert.ok((await device(db,{...input,complete:true,turns:final,restart:true},date)).saved);
  assert.deepEqual(rows[0].turns,final);
  assert.equal(rows[0].status,"ready");
  assert.equal(rows[0].notes.entries[0].label,"Decision");
});

test("Only a matching test ticket can simulate a live to recording transition in the isolated store",async()=>{
  const {processReplay,sandbox}=await import("../server/speechReplay.js");
  const {processSpeech}=await import("../server/cloudSpeech.js");
  const control={id:1,phase:"live",position:{},events:[],ticket:"valid"};
  const {db,rows}=fixture(control);
  assert.throws(()=>sandbox(db).from("private_meetings"));
  const results=[];
  db.rpc=async(_,args)=>{results.push(args.p_result)};
  const claim={lease:"held"};
  const settings={
    processJob:(db,job,props)=>processSpeech(db,job,{...props,room:()=>true}),
    lookup:async id=>({id,title:"3.3.26 Technology & Infrastructure Innovation",day:"2026-03-03",chamber:"House"}),
    run:async job=>{
      const live=job.status==="live";
      return {turns,position:{next:14,offset:42,heard:true,live},bytes:1234,restart:!live,complete:!live,end_of_broadcast:live}
    }
  };
  await processReplay(db,claim,"invalid",settings);
  assert.equal(rows.length,0);
  await processReplay(db,claim,"valid",settings);
  assert.equal(control.phase,"recording",control.error_code);
  assert.equal(control.live_copy.status,"live");
  control.ticket="again";
  await processReplay(db,claim,"again",settings);
  assert.equal(control.phase,"done",control.error_code);
  assert.deepEqual(results,["failed","verified","verified"]);
  assert.equal(rows.length,1);
  assert.equal(rows[0].status,"ready");
  assert.deepEqual(rows[0].notes,control.live_copy.notes);
  assert.equal(rows[0].turns.length,turns.length);
});

test("Automatic notes favor policy effects and examples over introductions, copies and floor procedure",()=>{
  const turns=[
    "I am pleased to present the bill to the full committee this morning.",
    "Does every member of the committee have a copy of the bill?",
    "THIS WOULD REQUIRE A PERMIT FOR LARGER BUILDINGS",
    "Applicants would have to file electronically by March.",
    "For example, a duplex would be exempt from that threshold.",
    "Are there any further questions from the committee on this bill?",
    "I hear a motion. Do we have a second?"
  ].map((text,i)=>({text,seconds:i*10}));
  const notes=digest({...pair,turns}).notes;
  assert.deepEqual(notes.entries.map(e=>e.seconds),[20,30,40]);
  assert.ok(notes.entries.every(e=>e.label==="Discussion"&&turns[e.turn].text===e.quote));
});
