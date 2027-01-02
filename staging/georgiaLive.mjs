// Explicit live public-source check. No Supabase, user data, OpenAI or writes.
// Run after a Georgia website change to check the directory, documents and backup.
import assert from "node:assert/strict";
import {createGeorgiaArchive} from "../server/archive.js";
import {createCommons,commonsMaster} from "../server/georgiaCommons.js";
import {createGeorgiaDetails} from "../server/georgiaDetail.js";
import {legisGaFetch} from "../server/lcRecheck.js";
import {snapshot} from "../server/legivoIngest.js";
import {createBillReader} from "../server/legivoBill.js";

if(process.env.PULSE_OFFLINE==="true") throw Error("Live source checks are disabled");
const commons=createCommons();
const details=createGeorgiaDetails({official:legisGaFetch,commons});
const cases=[
  {session_id:2268,year_start:2026,is_special:true,session_name:"2026 1st Special Session",
    number:"HB1",existing:"2154054",agency:74753},
  {session_id:2167,year_start:2025,is_special:false,session_name:"2025-2026 Regular Session",
    number:"HB638",existing:"1985908",agency:70829}
];
for(const {number,existing,agency,...fields} of cases) {
  if(!fields.is_special && !process.argv.includes("--regular"))continue;
  const session={...fields,state:"GA",year_end:2026};
  const archive=createGeorgiaArchive({commons,load:async()=>[{
    state:"GA",session_id:session.session_id,bill_number:number,legiscan_id:existing
  }]});
  const source=await archive.get(session);
  assert.equal(source.source,"georgia");
  assert.equal(source.stale,false);
  const record=source.records.find(row=>row.bill_number===number);
  assert.equal(record.legiscan_id,existing);
  assert.equal(record.ga_legislation_id,agency);
  const fallback=await commonsMaster(session,commons);
  assert.equal(source.records.length,fallback.rows.length);
  const byNumber=new Map(fallback.rows.map(r=>[r.bill_number,r]));
  for(const row of source.records) {
    const other=byNumber.get(row.bill_number);
    assert.equal(row.ga_legislation_id,other?.ga_legislation_id,row.bill_number);
    assert.equal(row.ga_session_id,other.ga_session_id,row.bill_number);
  }
  const bill=await details.bill(record);
  assert.ok(bill.votes.length && bill.sponsors.length && bill.history.length && bill.texts.length);
  const meta=bill.texts[0];
  const text=await details.text(record,meta.doc_id);
  const result=await snapshot({identity:record,meta,text});
  assert.ok(result.content.length>150);
  assert.equal(result.extraction,"pdf");
  console.log(session.session_name,source.records.length,"matched IDs",number,
    bill.history.length,"actions",bill.votes.length,"votes",bill.texts.length,"drafts",result.lc);
  if(!session.is_special){
    const hb=source.records.find(r=>r.bill_number==="HB268");
    const read=createBillReader({archive,details});
    const doc=await read({ctx:{selected:session,sessions:[session]},question:"hb 268",
      filters:{bill:hb.bill_number,version:"",query:"",scope:"official",meeting:""},
      sources:[{state:"GA",session:session.session_id,visibility:"archive",kind:"bill",ref:"bill:"+hb.legiscan_id,
        bill:hb.bill_number,url:hb.url}]});
    assert.equal(doc.document,"GA-1033-69929-238529");
    assert.equal(doc.pageCount,57);
    assert.ok(doc.source.passages.some(p=>p.text.includes("panic alert system")));
    assert.ok(doc.codes.some(c=>c.code==="20-2-591"&&c.page===4));
    assert.ok(doc.codes.some(c=>c.code==="49-4A-8"));
    assert.ok(!doc.codes.some(c=>c.code==="9-1-1"));
    console.log("Legivo HB 268",doc.pageCount,"pages",doc.codes.length,"Code references");
  }
}
