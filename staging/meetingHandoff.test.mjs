import test from "node:test";
import assert from "node:assert/strict";
import { buildNotes, transcriptBills } from "../src/lib/legivoTasks.js";
import { matchingNotes, matchingAgenda, mentionedBill, specialSession } from "../src/lib/meetingLinks.js";
import { followUp, taskSource } from "../src/lib/legivoFollowup.js";

const regular={state:"GA",year_start:2025,year_end:2026,special:false,session_id:2167};
const special={state:"GA",year_start:2026,year_end:2026,special:true,session_id:2268};
const agenda={id:"committee-1",chamber:2,title:"Urban Affairs Committee",start_time:"2026-12-16T01:30:00Z",videoUrl:"https://vimeo.com/showcase/1234567"};
const notes={session_id:2167,chamber:"Senate",title:"Senate Urban Affairs Committee, December 15, 2026",meeting_date:"2026-12-15",video_id:"1249425978"};

test("transcript mentions retain EX across whitespace, caption boundaries and saved notes",()=>{
  const turns=[
    {seconds:2,text:"The committee discussed Senate Bill 3 EX, SB 3EX and SB-15."},
    {seconds:21,text:"Next we will review House Resolution number 6"},
    {seconds:24,text:"EX with the committee. HB 2 exempts several counties."},
    {seconds:40,text:"The committee reviewed HB 5-EX and SB 3."}
  ];
  const expected=[{bill:"SB3EX",seconds:2},{bill:"SB15",seconds:2},{bill:"HR6EX",seconds:21},{bill:"HB2",seconds:24},{bill:"HB5EX",seconds:40},{bill:"SB3",seconds:40}];
  assert.deepEqual(transcriptBills(turns),expected);
  assert.deepEqual(buildNotes(turns).bills,expected);
});

test("SB 3 EX needs one date-matched GA special session and that session's archive record",()=>{
  const date="2026-12-23";
  const base={session_id:2167,bill_number:"SB3",title:"Regular bill"};
  const matching={session_id:2268,bill_number:"SB3",title:"Election equipment"};
  assert.equal(specialSession([regular,special],date).session_id,2268);
  assert.equal(specialSession([regular,special],"2025-12-23"),null);
  assert.equal(specialSession([regular,special],""),null);
  assert.equal(specialSession([regular,special,{...special,session_id:3000}],date),null);
  assert.equal(mentionedBill("SB 3 EX",regular,null,[base]),null);
  assert.equal(mentionedBill("SB 3 EX",regular,regular,[base]),null);
  assert.equal(mentionedBill("SB 3 EX",regular,special,[base]),null);
  assert.equal(mentionedBill("SB 3 EX2",regular,special,[matching]),null);
  assert.deepEqual(mentionedBill("SB 3 EX",regular,special,[base,matching]),
    {number:"SB3",session:special,title:"Election equipment"});
  assert.deepEqual(mentionedBill("SB 3",regular,special,[matching]),{number:"SB3",session:regular});
});

test("calendar and automatic notes use the Georgia date, chamber and unique committee",()=>{
  assert.equal(matchingNotes(agenda,[notes],2167),notes);
  assert.equal(matchingAgenda(notes,[agenda]),agenda);
  assert.equal(matchingAgenda(notes,[agenda,{...agenda,id:"duplicate"}]),null);
  assert.equal(matchingNotes(agenda,[notes,{...notes,video_id:"23456789"}],2167),null);
  assert.equal(matchingNotes(agenda,[notes],2268),null);
  assert.equal(matchingNotes({...agenda,session_id:2268},[notes],2167),null);
  for(const change of [{chamber:1},{title:"Rural Affairs Committee"},{start_time:"2026-12-16T12:00:00Z"},{start_time:"invalid"}]){
    assert.equal(matchingNotes({...agenda,...change},[notes],2167),null);
  }
});

test("joint hearings can appear on both calendars, but a recording ID overrides title overlap",()=>{
  const title="Joint Election Equipment Specifications and Standards Committee";
  const house={...agenda,id:"house",title,chamber:1};
  const senate={...agenda,id:"senate",title};
  const hearing={...notes,title:"Senate "+title+", December 15, 2026"};
  assert.equal(matchingNotes(house,[hearing],2167),hearing);
  assert.equal(matchingAgenda(hearing,[house,senate]),senate);
  const linked={...agenda,videoUrl:"https://vimeo.com/"+notes.video_id};
  assert.equal(matchingNotes(linked,[{...notes,video_id:"23456789"}],2167),null);
  assert.equal(matchingNotes(linked,[notes,{...notes,video_id:"23456789"}],2167),notes);
});

const source={visibility:"archive",state:"GA",bill:"HB268",url:"https://www.legis.ga.gov/api/legislation/document/20252026/238529"};
test("a task preserves its selected question, document and page, including after reload",()=>{
  const analysis="How will schools test alerts with emergency responders?";
  const result=followUp(source,{label:"Question",page:7,analysis});
  assert.equal(result.bill,"HB268");
  assert.match(result.title,/HB 268 · p\. 7 .*Ask a witness/);
  assert.ok(result.title.endsWith(analysis));
  assert.deepEqual(taskSource(result.title),{page:"7",href:source.url+"#page=7"});
  assert.equal(taskSource(result.title.replace("20252026","../../")),null);
  assert.equal(followUp({...source,visibility:"workspace"},{analysis}),null);
});

test("the longest Legivo question fits in a cited task without shortening",()=>{
  const analysis="How will schools test alerts with emergency responders? ".repeat(16).slice(0,679)+"?";
  const result=followUp(source,{label:"Question",page:47,analysis});
  assert.ok(result.title.endsWith(analysis));
  assert.equal(result.original,"");
  assert.equal(taskSource(result.title).page,"47");
});

test("long highlights make the original available for review and never invent a source",()=>{
  const analysis="A long highlight from a committee brief. ".repeat(25);
  const result=followUp({...source,url:"https://example.org/20252026/238529"},{label:"Issue",page:4,analysis});
  assert.match(result.title,/^HB 268 · p\. 4 · Review .*…$/);
  assert.ok(result.title.length<=800);
  assert.equal(result.original,analysis.trim());
  assert.equal(taskSource(result.title),null);
});
