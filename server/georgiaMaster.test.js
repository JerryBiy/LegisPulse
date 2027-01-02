import test from "node:test";
import assert from "node:assert/strict";
import {createGeorgiaArchive,refreshArchive,archiveSession,readArchive,newGeorgiaSessions} from "./archive.js";
import {officialMaster,matchGeorgiaSession,georgiaStatus,reconcileGeorgia} from "./georgiaMaster.js";
import {currentLcFromVersions} from "./lcRecheck.js";

const entry={id:1033,description:"2025-2026 Regular Session",type:1,library:"20252026"};
const special={id:1034,description:"2026 Special Session",type:2,library:"2026EX"};
const directory={sessions:[entry,special]};
const session=archiveSession({session_id:2167,year_start:2025,year_end:2026,state:"GA",session_name:entry.description});
const extra={...session,year_start:2026,session_id:2268,is_special:true,session_name:"2026 1st Special Session"};
const row=(n=1,s=entry)=>({
  session:s,legislationId:70000+n,caption:"Example "+n,number:n,suffix:s.type===2?"EX":"",
  chamberType:1,documentType:1,sponsors:[{memberId:135,sequence:1,name:"Citizen, Sam "}],
  status:"House Second Readers",statusDate:"01/15/2026",houseCommittee:{name:"Transportation"}
});
const saved={state:"GA",session_id:2167,bill_number:"HB1",legiscan_id:"1916703",title:"Historical"};
const list=(rows)=>({results:rows,resultCount:rows.length});
const denied=async()=>{throw Error("offline")};
const directoryOr=(value)=>async path=>path.startsWith("/committees/")?directory:value;
const mirror=async()=>({members:[{session:"2025-2026",member_id:135,party:"R"}]});

test("The LC scan honors the current draft and ignores amendments and notices",()=>{
  assert.equal(currentLcFromVersions([
    {name:"Local Ad",versionNumber:9},
    {name:"Floor amendment LC 11 3333",versionNumber:8},
    {name:"LC 11 2222",versionNumber:7},
    {name:"LC 11 1111/hs",versionNumber:6,isCurrent:true}
  ]),"LC 11 1111/HS");
});

test("Future session activation reuses a registered placeholder and never guesses ambiguous specials",()=>{
  const current={id:1035,type:1,library:"20272028",description:"2027-2028 Regular Session"};
  const called={id:1036,type:2,library:"2027EX",description:"2027 Special Session"};
  const known=[{...session,year_start:2027,year_end:2028,session_id:2293}];
  const sessions=[entry,special,current,called];
  const incoming=newGeorgiaSessions(known,{sessions},2027);
  assert.deepEqual(incoming.map(r=>r.session_id),[9001036]);
  assert.equal(newGeorgiaSessions(known,{sessions:[...sessions,{...called,id:1037,library:"2027EX2"}]},2027).length,0);
});
const use=(overrides={})=>createGeorgiaArchive({load:async()=>[saved],
  official:directoryOr(list([row()])),commons:mirror,secondary:denied,...overrides});

test("Official pagination, stable IDs, sponsor party, committee and status",async()=>{
  const records=Array.from({length:412},(_,i)=>row(i+1));
  let calls=0;
  const official=async (path,{method,body})=>{
    assert.equal(body.sessionId,1033);
    assert.equal(method,"POST");
    const i=Number(path.split("/").at(-1));
    calls++;
    return {results:records.slice(i*200,i*200+200),resultCount:records.length};
  };
  const batch=await officialMaster(session,matchGeorgiaSession(session,directory),official,mirror);
  const result=reconcileGeorgia(session,batch,[saved],"georgia");
  assert.equal(calls,3);
  assert.equal(result.records.length,412);
  const [a,b]=result.records;
  assert.equal(a.legiscan_id,"1916703");
  assert.equal(b.legiscan_id,"8000070002");
  assert.equal(a.url,"https://www.legis.ga.gov/legislation/70001");
  assert.deepEqual(a.sponsors,["Sam Citizen"]);
  assert.equal(a.sponsor_party,"R");
  assert.equal(a.current_committee,"Transportation");
  assert.equal(a.last_action_date,"2026-01-15");
  assert.equal(a.status,"passed_second_reading");
  assert.equal(result.session.dataset_hash,reconcileGeorgia(session,{...batch,rows:[...batch.rows].reverse()},[saved],"georgia").session.dataset_hash);
  assert.equal(georgiaStatus("House Assigned to Finance","HB1"),"in_committee");
  assert.equal(georgiaStatus("House Date Vetoed by Governor","HB1"),"vetoed");
  assert.equal(georgiaStatus("House Date Signed by Governor","HB1"),"signed");
  assert.equal(georgiaStatus("House Read and Adopted","HR111"),"adopted");
  assert.equal(georgiaStatus("House Tabled","HB10"),"tabled");
  assert.equal(georgiaStatus("Senate Passed/Adopted By Substitute","HB10"),"awaiting_concurrence");
});

test("Regular HB1 and HB1EX keep separate database and Georgia identities",async()=>{
  const archive=use({load:async()=>[],official:async (path,request)=>!request?directory:
    list([request.body.sessionId===1033 ? row() : {...row(1,special),legislationId:74753}])});
  const a=(await archive.get(session)).records[0];
  const b=(await archive.get(extra)).records[0];
  assert.equal(a.bill_number,b.bill_number);
  assert.equal(b.ga_bill_number,"HB1EX");
  assert.notEqual(a.legiscan_id,b.legiscan_id);
  assert.equal(b.ga_library,"2026EX");
  assert.equal(b.ga_session_id,1034);
  assert.throws(()=>matchGeorgiaSession(session,{sessions:[entry,entry]}),/Ambiguous/);
});

test("Malformed, mixed, truncated and regressing responses keep the last trusted archive",async()=>{
  for(const response of [null,list([]),list([row(),row()]),list([row(1,special)]),list([row(2)]),
    list([{...row(),statusDate:"02/31/2026"}]),{results:[row()],resultCount:200}]){
    const snap=await use({official:directoryOr(response)}).get(session);
    assert.equal(snap.stale,true);
    assert.equal(snap.checkedAt,null);
    assert.deepEqual(snap.records,[saved]);
  }
  const alias={...saved,ga_legislation_id:99999};
  assert.equal((await use({load:async()=>[alias]}).get(session)).stale,true);
  await assert.rejects(use({official:denied,load:async()=>[]}).get(session),/No verifiable/);
  const unpublished=await use({load:async()=>[]}).get({...session,session_id:2293,year_start:2027,year_end:2028});
  assert.equal(unpublished.reason,"unpublished");
  assert.equal(unpublished.stale,true);
});

test("One transient Georgia page failure is retried, rate limits and repeated failures stop",async()=>{
  const match=matchGeorgiaSession(session,directory);
  let calls=0;
  const read=(status,successAt)=>async()=>{
    if (++calls===successAt) return list([row()]);
    throw Object.assign(Error("unavailable"),{sourceStatus:status});
  };
  assert.equal((await officialMaster(session,match,read(504,2),mirror)).rows.length,1);
  assert.equal(calls,2);
  calls=0;
  await assert.rejects(officialMaster(session,match,read(429,2),mirror));
  assert.equal(calls,1);
  calls=0;
  await assert.rejects(officialMaster(session,match,read(503,3),mirror));
  assert.equal(calls,2);
});

test("Concurrent reads coalesce, expired reads detect updates and outages retain their original check time",async()=>{
  let time=10, calls=0;
  const open={...session,year_end:2028,year_start:2027};
  const current={...entry,description:"2027-2028 Regular Session",library:"20272028"};
  const archive=use({now:()=>time,official:async path=>{
    if(path.startsWith("/committees/"))return {sessions:[current]};
    calls++;
    if(calls>2) throw Error("source failed");
    return list([{...row(1,current),caption:"Change "+calls}]);
  }});
  const [a,b]=await Promise.all([archive.get(open),archive.get(open)]);
  assert.equal(a,b);
  assert.equal(calls,1);
  time+=180000;
  const updated=await archive.get(open);
  assert.notEqual(updated.session.dataset_hash,a.session.dataset_hash);
  time+=180000;
  const offline=await archive.get(open);
  assert.equal(offline.checkedAt,updated.checkedAt);
  assert.equal(offline.stale,true);
  assert.equal(offline.records[0].title,"Change 2");
});

test("Trusted publication requires opt-in, complete official data and an acknowledged write",async()=>{
  const env={PULSE_ARCHIVE_ENABLED:"true"};
  let count=0;
  const client={rpc:async (name,args)=>{
    assert.equal(name,"publish_ga_archive");
    assert.equal(args.p_records[0].legiscan_id,saved.legiscan_id);
    assert.equal(args.p_session.session_id,2167);
    count++; return {data:1};
  }};
  const archive=use();
  assert.equal(await refreshArchive({env,archive,client,session}),1);
  const prior=await archive.get(session);
  assert.equal(await refreshArchive({env,archive,client,session:prior.session}),0);
  for (const settings of [{},{...env,PULSE_OFFLINE:"true"}])
    await assert.rejects(refreshArchive({env:settings,archive,client,session}),/disabled/);
  const fallback=use({official:denied,secondary:async()=>({rows:prior.records,gaSessionId:1033,checkedAt:prior.checkedAt})});
  assert.equal((await fallback.get(session)).source,"commons");
  await assert.rejects(refreshArchive({env,archive:fallback,client,session}),/official/);
  const closed=use({load:async()=>[saved,{...saved,bill_number:"HB2",legiscan_id:"234"}]});
  const history={...session,is_prior:true};
  const restored=await closed.get(history);
  assert.equal(restored.archiveOnly,1);
  assert.equal(restored.records[1].archiveOnly,true);
  await assert.rejects(refreshArchive({env,archive:closed,session:history,client}),/official/);
  assert.equal(count,1);
});

test("Only validated shared rows are read and old third-party links are suppressed",async()=>{
  const fetchRows=()=>({
    select(){return this},eq(){return this},order(){return this},
    range(){return {data:[{...saved,id:"HB1",payload:{url:"https://example.org/old"}}],count:1}}
  });
  const client={from:name=>{assert.equal(name,"legislative_bill_cache");return fetchRows()}};
  const [r]=await readArchive(client,session);
  assert.equal(r.url,null);
  assert.equal(r.legiscan_id,saved.legiscan_id);
  await assert.rejects(readArchive(client,{...session,bill_count:999}),/Incomplete/);
});

test("Direct lookup uses trusted archive mapping without a full master-list download",async()=>{
  const archive=use({official:denied,load:denied});
  const filters={};
  const client={from:table=>{
    assert.equal(table,"legislative_bill_cache");
    return {select(){return this},eq(field,value){filters[field]=value;return this},
      maybeSingle:async()=>({data:{...saved,payload:{...saved,ga_session_id:1033,ga_legislation_id:70001}}})};
  }};
  const record=await archive.find(session,client,saved.legiscan_id,"HB1");
  assert.deepEqual(filters,{state:"GA",session_id:2167,legiscan_id:saved.legiscan_id,bill_number:"HB1"});
  assert.equal(record.ga_legislation_id,70001);
  await assert.rejects(archive.find(extra,client,saved.legiscan_id,"HB1"));
});

test("Official text search quotes the phrase, honors session and checks page boundaries",async()=>{
  const requests=[];
  const official=async(path,options)=>{
    if(path.startsWith("/committees/"))return directory;
    requests.push({path,...options});
    return {resultCount:11,results:[row(3,special)]};
  };
  const found=await createGeorgiaArchive({official}).search(extra,"election equipment",1);
  assert.deepEqual(requests,[{path:"/Legislation/Search/10/1",method:"POST",
    body:{sessionId:1034,keywords:'"election equipment"'}}]);
  assert.deepEqual(found,{total:11,more:false,rows:[{id:70003,title:"Example 3",number:"HB3"}]});
  const search=(result,s=session)=>createGeorgiaArchive({official:directoryOr(result)}).search(s,"panic alert",0);
  assert.deepEqual(await search(null),{total:0,rows:[]});
  await assert.rejects(search({resultCount:9,results:[row()]}));
  await assert.rejects(search(list([row(),row()])));
  await assert.rejects(search(list([row(3,special)])));
  await assert.rejects(createGeorgiaArchive({official:denied}).search(session,"panic alert",0));
  assert.equal((await search(null,{...session,year_start:2027,year_end:2028,bill_count:0})).unpublished,true);
});
