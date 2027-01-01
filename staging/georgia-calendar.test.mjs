import test from "node:test";
import assert from "node:assert/strict";
import {
  deriveSpecialSessionWindows, filterMeetingsForSession, normalizeMeeting,
  matchMeetingToCommittee, meetingAgendaQueryKey, fetchBillVersionsGa,
  fetchCommitteeBills, resolveLegisGaSessionMapping, specialSessionQuery,
} from "../src/services/legisGa.js";
import {legivoContext} from "../src/components/experience/priorities.js";

const regular = {gaSessionId:501,yearStart:2025,yearEnd:2026,isSpecialSession:false};
const special = {gaSessionId:502,yearStart:2026,yearEnd:2026,isSpecialSession:true};
const event = (id,date,subject,fields={}) =>
  normalizeMeeting({id,start:date+"T09:00:00-05:00",subject,chamber:1,...fields});
const floor = [
  event(1,"2026-01-12","Floor Session (LD 1)"),
  event(2,"2026-01-13","FLOOR SESSION (LD2)"),
  event(3,"2026-06-17","FLOOR SESSION (LD1)"),
  event(4,"2026-06-23","Floor Session (LD 5)"),
];
const windows = deriveSpecialSessionWindows(floor);

test("annual opening belongs to the regular biennium and June's called session stays separate", () => {
  assert.deepEqual(windows,[{startDate:"2026-06-17",endDate:"2026-06-23"}]);
  const events = [
    ...floor,
    event(5,"2026-06-18","Education Committee"),
    event(6,"2026-06-18","Interim study committee"),
    event(7,"2027-01-11","Floor session LD1"),
    event(8,"2026-03-02","Rules Committee",{sessionId:599}),
  ];
  const ids = mapping => filterMeetingsForSession(events,mapping,windows).map(e=>e.id);
  assert.deepEqual(ids(regular),["legis-1","legis-2"]);
  assert.deepEqual(ids(special),["legis-3","legis-4","legis-5"]);
  assert.deepEqual(filterMeetingsForSession(events,special,[]),[]);
  assert.throws(()=>normalizeMeeting({id:2,subject:"Date missing"}),/date/);
});

test("multiple crossover-day Rules meetings keep distinct scoped agendas, chambers and links", () => {
  const id = "A".repeat(152)+"+/=";
  const first = event(id,"2026-03-06","Rules Committee",{agendaUri:"http://fixture.invalid/A%2FB&amp;C.pdf"});
  const second = event(52,"2026-03-06","Rules Committee",{agendaUri:"https://fixture.invalid/later.pdf"});
  const sameUrl = {...second, agendaUrl:first.agendaUrl};
  assert.equal(first.agendaUrl,"https://fixture.invalid/A%2FB&C.pdf");
  const key = meeting => meetingAgendaQueryKey(501,meeting);
  assert.notDeepEqual(key(first),key(sameUrl));
  assert.notDeepEqual(key(first),key({...first,start_time:"2026-03-06T14:00:00-05:00"}));
  assert.notDeepEqual(key(second),key(sameUrl));
  assert.notDeepEqual(key(first),meetingAgendaQueryKey(502,first));
  const committees = [{name:"Rules",id:31,chamberType:1},{name:"Rules",id:32,chamberType:2}];
  assert.equal(matchMeetingToCommittee(first,committees)?.id,31);
  assert.equal(matchMeetingToCommittee({...first,chamber:2},committees)?.id,32);
  assert.equal(matchMeetingToCommittee(first,[committees[1]]),null);
  assert.equal(matchMeetingToCommittee({...first,chamber:null},committees),null);
  const link = new URLSearchParams({meetingId:first.id,sessionId:"9001",state:"GA"});
  assert.equal(legivoContext("MeetingWorkspace",link,{state:"GA",session_id:9001}).meeting, first.id);
});

// Simulate only provider responses. No network, project credentials or hosted data.
test("exact session directory matching, cross-session bill rejection and document provenance", async t => {
  const sessions = [
    {id:501,type:1,description:"2025-2026 Regular Session",library:"20252026"},
    {id:502,type:2,description:"2026 Special Session",library:"2026EX"},
  ];
  t.mock.method(globalThis,"fetch",async url=>{
    const path = new URL(url).pathname;
    if (path.endsWith("/authentication/token")) return Response.json("local-fixture");
    if (path.endsWith("/committees/details/87")) return Response.json({sessionId:501,sessions});
    if (path.endsWith("/Legislation/Search/50/0")) return Response.json({results:[{session:{id:502}}]});
    if (path.endsWith("/legislation/Detail/10") || path.endsWith("/legislation/Detail/11"))
      return Response.json({id:10,versions:[
        {id:33,versionNumber:3,name:"Sen Ctee Sub LC 32 1234S/RCS",isCurrent:true},
        {id:22,versionNumber:2,name:"LC 32 1234/a",isCurrent:false},
      ]});
    throw Error("Unexpected public request");
  });
  const mapped = await resolveLegisGaSessionMapping({session_id:9001,year_start:2025,year_end:2026,special:false});
  assert.equal(mapped.gaSessionId,501);
  assert.deepEqual(mapped.specialYears,[2026]);
  const alternate = await resolveLegisGaSessionMapping({session_id:9002,year_start:2026,year_end:2026,special:true});
  assert.equal(alternate.gaSessionId,502);
  await assert.rejects(resolveLegisGaSessionMapping({session_id:9003,year_start:2027,year_end:2028,special:false}),/No exact/);
  assert.deepEqual(await specialSessionQuery({...mapped,specialYears:[]}).queryFn(),[]);
  await assert.rejects(fetchCommitteeBills(87,501),/different session/);
  const versions = await fetchBillVersionsGa(10);
  assert.deepEqual(versions.map(v=>[v.documentId,v.versionNumber,v.lc,v.chamber,v.isCurrent]),[
    [22,2,"LC 32 1234/A",null,false],[33,3,"LC 32 1234S/RCS","Senate",true],
  ]);
  await assert.rejects(fetchBillVersionsGa(11),/another bill/);
});
