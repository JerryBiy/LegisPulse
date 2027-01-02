import test from "node:test";
import assert from "node:assert/strict";
import {
  differentLC, legivoContext, priorityBills, professionalViews, sessionOptions, sessionCaption
} from "../src/components/experience/priorities.js";

const selected = { state:"GA", session_id:9001 };
const scope = { state:selected.state, sessionId:selected.session_id };
const bill = (bill_number, fields={}) => ({
  ...selected, bill_number, title:"Water use", last_action_date:"2025-03-05", ...fields,
});
const input = {
  ...scope, tracked:["HB7"], office:["SB4"],
  versions:{ HB7:{previous_lc:"LC 42 0001",current_lc:"LC 42 0001S"} },
  bills:[
    bill("HB9", {last_action:"House Passed/Adopted"}),
    bill("SB4", {last_action:"Referred to committee"}),
    bill("HB7"),
    bill("SR1", {last_action:"Senate adopted"}),
    bill("HB7", {session_id:9002, title:"Special session"}),
    bill("HR3", {state:"NC",title:"Different state"}),
  ],
};

test("four professional profiles prioritize the same authorized session differently", () => {
  const originals = structuredClone(input);
  for (const [profile,top] of Object.entries({staff:"SB4",analyst:"HB7",representative:"HB9",senator:"SR1"})) {
    const ordered = priorityBills({...input,profile});
    assert.equal(ordered[0].bill.bill_number,top,profile);
    assert.deepEqual(ordered.map(e=>e.bill.bill_number).sort(),["HB7","HB9","SB4","SR1"]);
    assert.ok(ordered.every(({bill})=>bill.session_id === 9001 && bill.state === "GA"));
    assert.ok(["brief","research"].includes(professionalViews[profile].intent));
  }
  assert.deepEqual(input, originals);
});

test("LC updates need both identifiers and never predict textual changes", () => {
  assert.equal(differentLC(null),false);
  assert.equal(differentLC({current_lc:"LC 42 0001"}),false);
  assert.equal(differentLC({current_lc:"A",previous_lc:"A"}),false);
  assert.equal(differentLC(input.versions.HB7),true);
  const row = priorityBills({...input,profile:"analyst",bills:[bill("HB7",{url:"https://example.test"})]})[0];
  assert.equal(row.reason,"Check versions");
});

test("recent dates and natural bill numbers break ties, only priorities affect topic ranking", () => {
  const args = {...input,profile:"staff",office:[],tracked:[],versions:{},
    bills:[bill("HB11"),bill("HB2"),bill("HB5",{title:"Public transit",last_action_date:"2025-03-01"})]};
  const list = preferences => priorityBills({...args,preferences}).map(e=>e.bill.bill_number);
  assert.deepEqual(list([]),["HB2","HB11","HB5"]);
  assert.deepEqual(list([{kind:"style",value:"transit"}]),list([]));
  assert.deepEqual(list([{kind:"priority",value:" Transit "}]),["HB5","HB2","HB11"]);
  assert.deepEqual(priorityBills({...args,bills:[]}),[]);
});

test("empty archive choices exclude selected, empty, and out-of-state sessions", () => {
  const sessions = [
    {...selected,bill_count:5}, {...selected,session_id:9,bill_count:0},
    {session_id:6,state:"GA",year_start:2023,bill_count:10},
    {session_id:8,state:"GA",year_start:2025,bill_count:7},
    {session_id:4,state:"SC",year_start:2025,bill_count:6},
  ];
  assert.deepEqual(sessionOptions(sessions,selected).map(s=>s.session_id),[8,6]);
});

test("context accepts only scoped legislative identifiers and omits unrelated query values", () => {
  const from = "Dashboard";
  const allowed = legivoContext(from,"?state=GA&sessionId=9001&bill=hb+9&version=LC+42+0001&team=A&q=private",selected);
  assert.deepEqual(allowed,{from,bill:"HB9",version:"LC 42 0001"});
  assert.deepEqual(legivoContext(from,"?bill=HB9&sessionId=9002",selected),{from});
  assert.deepEqual(legivoContext(from,"?bill=HB9&session=9002&sessionId=9001",selected),{from});
  assert.deepEqual(legivoContext(from,"?bill=HB9&session=9001",selected),{from,bill:"HB9"});
  assert.deepEqual(legivoContext(from,"?meeting=77&state=NC",selected),{from});
  assert.deepEqual(legivoContext(from,"?bill=../../index&version=BAD&meetingId=bad/id",selected),{from});
  assert.deepEqual(legivoContext("MeetingWorkspace","?meetingId=legis-72",selected),{from:"MeetingWorkspace",meeting:"legis-72"});
});

test("Show human Georgia sessions and prefer a regular archive over the most recent special",()=>{
  const regular={state:"GA",session_id:2167,session_name:"2025-2026 Regular Session",year_start:2025,bill_count:5480};
  const special={state:"GA",session_id:2268,session_name:"2026 1st Special Session",year_start:2026,bill_count:176,is_special:true};
  assert.equal(sessionCaption(regular),"2025–26 Regular");
  assert.equal(sessionCaption(special),"2026 1st Special");
  assert.deepEqual(sessionOptions([special,regular],selected),[regular,special]);
  const live={...special,special:true,is_special:undefined};
  assert.deepEqual(sessionOptions([live,regular],selected),[regular,live]);
});

test("Bill search accepts phrases and topics without treating HB 2 as HB 268",async()=>{
  const {billSearch,searchBillRows}=await import("../src/lib/billSearch.js");
  const proposal={bill_number:"HB268", title:"Education; safety, health, and well-being of students and school communities; provide"};
  const data=[{bill_number:"HB2",title:"Transportation",last_action:"House vote"},proposal];
  for(const term of ["HB 268","House Bill 268","What would HB-268 change?","school safety","Which Georgia bills affect school safety?"])
    assert.deepEqual(searchBillRows(data,term),[proposal]);
  assert.deepEqual(searchBillRows(data,"HB 2"),[data[0]]);
  assert.equal(billSearch("vote").score(data[0],true),20);
  assert.deepEqual(searchBillRows(data,"unrelated topic"),[]);
});
