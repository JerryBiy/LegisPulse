// Official Georgia General Assembly details and document bytes. Public sources only.
import {Buffer} from "node:buffer";
import {commonsSlug,normalizeCommonsBill} from "./georgiaCommons.js";
import {versionChamber} from "../src/services/legisGa.js";
import {georgiaStatus} from "./georgiaMaster.js";
import {extractLCNumber} from "../src/services/legiscanMapping.js";

const origin="https://www.legis.ga.gov";
const commonsBase="https://api.georgiacommons.org/api/";
const positive=n=>["number","string"].includes(typeof n)&&/^[1-9]\d*$/.test(String(n))&&Number.isSafeInteger(Number(n));
const string=s=>typeof s==="string"?s.trim():"";
const list=value=>Array.isArray(value)?value:[];
const fail=(message,status=502)=>{throw Object.assign(Error(message),{status})};
const validBill=n=>/^(HB|SB|HR|SR)[1-9]\d{0,5}[A-Z]{0,5}$/.test(n);
const knownParty=p=>/^[RDI]$/.test(p)?p:null;
const names=name=>{
  const [last,first]=string(name).split(",").map(x=>x.trim());
  return first?first+" "+last:last;
};
function scope(record){
  const {bill_number,ga_session_id,ga_legislation_id,ga_library,session_id,legiscan_id}=record;
  const special=[true,1,"1"].includes(record.is_special);
  const gaBill=record.ga_bill_number||(special?bill_number+"EX":bill_number);
  const first=Number(record.year_start),last=Number(record.year_end);
  if((record.state!=null&&record.state!=="GA")||![ga_session_id,ga_legislation_id,session_id,legiscan_id].every(positive)||
     (!special&&![false,0,"0"].includes(record.is_special))||
     !validBill(bill_number)||!validBill(gaBill)||!Number.isInteger(first)||!Number.isInteger(last)||
     first<1900||last!==first+(special?0:1)||last>2199||
     (gaBill!==bill_number&&(!special||gaBill!==bill_number+"EX")))fail("Invalid Georgia identity",400);
  const library=ga_library||(special?"":String(first)+last);
  if(special?!new RegExp("^"+first+"(?:EX|SP)[A-Z0-9]{0,4}$").test(library):library!==String(first)+last)
    fail("Invalid session library",400);
  let slug;
  try{slug=commonsSlug({...record,state:"GA"})}catch{/* An unmapped special session stays official-only. */}
  const canonical=slug?"bill:"+slug+"/"+bill_number.toLowerCase():null;
  return {gaBill,library,first,last,canonical,slug,special};
}

function day(value,s){
  const match=string(value).match(/^(\d{4}-\d\d-\d\d)(?:T(?:[01]\d|2[0-3]):[0-5]\d:[0-5]\d(?:\.\d+)?(?:Z|[+-]\d\d:\d\d)?)?$/);
  if(!match||!Number.isFinite(Date.parse(value))||new Date(match[1]).toISOString().slice(0,10)!==match[1])return null;
  // A measure can be prefiled in the last months of the preceding year.
  return match[1]>=String(s.first-1)+"-10-01"&&match[1]<=String(s.last)+"-12-31"?match[1]:null;
}
function sameOfficial(data,r,s){
  const chamber={1:"H",2:"S"}[data.chamber];
  const kind={1:"B",2:"R"}[data.documentType];
  const number=chamber+kind+String(data.number)+string(data.suffix).toUpperCase();
  return Number(data.id)===Number(r.ga_legislation_id)&&Number(data.session?.id)===Number(r.ga_session_id)&&
    data.session?.library===s.library&&Number(data.session?.type)===(s.special?2:1)&&number===s.gaBill;
}
function sameCommons(data,r,s){
  return s.canonical&&data?.corpus?.id===s.canonical&&data.session_slug===s.slug&&
    Number(data.session_id)===Number(r.ga_session_id)&&Number(data.bill_id)===Number(r.ga_legislation_id)&&
    data.bill_number===r.bill_number&&(!data.public_id||"bill:"+data.public_id===s.canonical)&&
    (!data.state_url||data.state_url===origin+"/legislation/"+r.ga_legislation_id);
}
function officialVersions(data,mirror,s){
  const versions=[];
  const indexed=new Map();
  const published=new Map(list(mirror?.corpus?.versions).map(v=>[v.id,day(v.published_at,s)]));
  for(const v of list(mirror?.versions_json)){
    if(v.kind!=="bill_text"||!positive(v.id))continue;
    const id=Number(v.id);
    if(v.url!==origin+"/api/legislation/document/"+s.library+"/"+id)continue;
    indexed.set(id,v);
  }
  const rows=list(data?.versions).length?data.versions:[...indexed.values()];
  const seen=new Set();
  for(const v of rows){
    if(!positive(v?.id))continue;
    const id=Number(v.id),copy=indexed.get(id);
    if(seen.has(id))continue;
    const name=string(v.name);
    // Local advertisements, fiscal notes and amendments are separate documents.
    const lc=extractLCNumber(name);
    // The passed text can be labeled "HB 268/AP*" with no LC number. Verify
    // the printed measure instead of relying on a secondary index to admit it.
    const passed=name.replace(/\s+/g,"").toUpperCase().match(/^((?:HB|SB|HR|SR)\d+[A-Z]*)\/AP\*?$/);
    if(passed && passed[1]!==s.gaBill)continue;
    if(!copy&&((!lc&&!passed)||/\bamend(?:ment)?\b|\blocal ad\b|\bfiscal note\b/i.test(name)))continue;
    if(copy&&lc&&extractLCNumber(copy.name)&&lc!==extractLCNumber(copy.name))continue;
    seen.add(id);
    const stamp=published.get(s.canonical+"@"+id);
    const date=day(v.date,s)||stamp||null;
    const sequence=v.versionNumber??v.version_number;
    versions.push({
      doc_id:id,name,lc,isCurrent:v.isCurrent===true,version_number:positive(sequence)?Number(sequence):null,
      chamber:versionChamber(name),date,type:string(copy?.type)||(passed?"As passed":name)||"Bill text",
      mime:"application/pdf",state_link:origin+"/api/legislation/document/"+s.library+"/"+id,
      commons_id:copy&&published.has(s.canonical+"@"+id)?s.canonical+"@"+id:null
    });
  }
  return versions.sort((a,b)=>Number(b.isCurrent)-Number(a.isCurrent)||b.version_number-a.version_number||String(b.date||"").localeCompare(a.date||""));
}
// Georgia's keyword index also returns floor amendments. Keep them out of
// bill.texts, draft generation, version comparisons and the regular PDF route.
function relatedAmendments(data,s,texts) {
  const seen=new Set(texts.map(v=>v.doc_id));
  return list(data?.versions).flatMap(v=>{
    const id=Number(v?.id),name=string(v?.name);
    if(!positive(v?.id)||seen.has(id)||!/\b(?:amend(?:ment)?s?|[HS](?:CS)?FA)\b/i.test(name))return [];
    const number=name.toUpperCase().match(/\b[HS][BR]\s*\d+[A-Z]*\b/)?.[0]?.replace(/\s/g,"");
    if(number && number!==s.gaBill)return [];
    seen.add(id);
    return [{doc_id:id,name,amendment:true,mime:"application/pdf",
      state_link:origin+"/api/legislation/document/"+s.library+"/"+id}];
  });
}
function sponsors(data,mirror,record){
  const copies=list(mirror?.sponsors_json);
  const rows=list(data?.sponsors).length?data.sponsors:copies;
  return rows.filter(v=>v&&(!v.sessionId||Number(v.sessionId)===Number(record.ga_session_id)))
    .sort((a,b)=>(a.sequence??a.sponsor_order)-(b.sequence??b.sponsor_order))
    .map(v=>{
      const id=Number(v.memberId??v.member_id);
      const match=copies.find(c=>positive(id)&&Number(c.member_id)===id);
      return {name:names(v.name),people_id:positive(id)?id:null,party:knownParty(match?.party),
        district:string(v.district)||string(match?.district),sponsor_order:v.sequence??v.sponsor_order};
    }).filter(v=>v.name);
}
function historyRows(rows,s){
  return rows.map(v=>{
    const date=day(v?.date,s);
    const action=string(v?.name)||string(v?.action);
    const chamber=/^House\b/i.test(action)?"H":/^Senate\b/i.test(action)?"S":v?.chamber;
    return {date,action,chamber:["H","S"].includes(chamber)?chamber:null,timestamp:day(v?.timestamp,s)?v.timestamp:v?.date};
  }).filter(v=>v.date&&v.action).sort((a,b)=>b.timestamp.localeCompare(a.timestamp));
}
function count(n){return Number.isInteger(n)&&n>=0&&n<=500?n:null}
function voteRows(data,mirror,s,link){
  const votes=list(mirror?.votes_json);
  return (list(data?.votes).length?data.votes:votes).flatMap(v=>{
    const date=day(v?.date,s),id=Number(v?.id??v?.roll_call_id);
    if(!positive(id)||!date)return [];
    const match=votes.find(m=>Number(m.roll_call_id)===id&&m.date===date&&m.yea===v.yea&&m.nay===v.nay);
    const desc=string(v.desc)||[string(v.caption),string(v.name)].filter(Boolean).join(" · ");
    return [{roll_call_id:id,date,desc,yea:count(v.yea),nay:count(v.nay),nv:count(v.notVoting??v.nv),
      absent:count(v.excused??v.absent),passed:[0,1].includes(match?.passed)?match.passed:null,
      chamber:match?.chamber||(/\bHouse\b/.test(desc)?"H":/\bSenate\b/.test(desc)?"S":null),url:link+"#"+id}];
  }).sort((a,b)=>b.date.localeCompare(a.date));
}
function normalize(r,s,data,mirror){
  let status=r.status;
  if(!status&&mirror){
    try{status=normalizeCommonsBill(mirror,r).status}catch{/* Incomplete secondary fields do not imply a status. */}
  }
  const link=origin+"/legislation/"+r.ga_legislation_id;
  const history=historyRows(list(data?.statusHistory).length?data.statusHistory:list(mirror?.history_json),s);
  if(data && history.length && (!r.last_action_date || history[0].date >= r.last_action_date)) {
    const observed=georgiaStatus(history[0].action,r.bill_number);
    if (observed!=="introduced" || !status) status=observed;
  }
  const committees=list(data?.committees).filter(v=>positive(v?.id)&&string(v.name)&&
    (!v.sessionId||Number(v.sessionId)===Number(r.ga_session_id))).map(v=>({committee_id:Number(v.id),name:string(v.name)}));
  const texts=officialVersions(data,mirror,s);
  const current=string(r.current_committee);
  const committee=current?committees.find(c=>c.name===current)||{name:current}:committees.length===1?committees[0]:null;
  return {
    state:"GA",session_id:Number(r.session_id),session:{session_id:Number(r.session_id),year_start:s.first,year_end:s.last},
    ga_legislation_id:Number(r.ga_legislation_id),ga_session_id:Number(r.ga_session_id),
    bill_id:Number(r.legiscan_id),bill_number:r.bill_number,number:r.bill_number,
    title:string(data?.title)||string(mirror?.title)||string(r.title),
    description:string(data?.firstReader)||string(mirror?.description)||string(r.description),
    status,status_desc:string(data?.status)||string(mirror?.status_text)||string(r.last_action),
    status_date:history[0]?.date||day(mirror?.status_date,s)||day(r.last_action_date,s),
    state_link:link,url:link,chamber:r.bill_number.startsWith("H")?"house":"senate",committee,committees,
    history,votes:voteRows(data,mirror,s,link),sponsors:sponsors(data,mirror,r),
    texts,amendments:relatedAmendments(data,s,texts),source:data?"Georgia General Assembly":"Georgia Commons"
  };
}

async function bytes(send,url,limit){
  const response=await send(url,{redirect:"error",credentials:"omit",signal:AbortSignal.timeout(25000)});
  if(!response.ok||response.redirected||Number(response.headers.get("content-length"))>limit||!response.body){
    await response.body?.cancel();
    fail("Georgia document unavailable");
  }
  const chunks=[];
  let length=0;
  for await(const part of response.body){
    length+=part.byteLength;
    if(length>limit)fail("Georgia document too large");
    chunks.push(part);
  }
  return Buffer.concat(chunks);
}
function checkPrintedIdentity(text,r,s,version){
  const head=text.slice(0,600).replace(/\s+/g," ");
  const long=head.match(/\b(House|Senate)\s+(Bill|Resolution)\s+(\d+[A-Za-z]*)\b/i);
  const bill=long?long[1][0]+long[2][0]+long[3]:head.match(/\b(?:HB|HR|SB|SR)\s*\d+[a-z]*\b/i)?.[0];
  if(bill&&![r.bill_number,s.gaBill].includes(bill.replace(/\s+/g,"").toUpperCase()))fail("Georgia document identity mismatch");
  const printed=extractLCNumber(head);
  if(printed&&version.lc&&printed.split("/")[0]!==version.lc.split("/")[0])fail("Georgia LC mismatch");
}

export function createGeorgiaDetails({official,commons,send=fetch}={}){
  // Reuse the validated bill/document association for subsequent text requests.
  const cache=new Map();
  async function load(r,s){
    const [primary,fallback]=await Promise.allSettled([
      Promise.resolve().then(()=>official("/legislation/Detail/"+r.ga_legislation_id)),
      s.canonical?Promise.resolve().then(()=>commons("documents/"+s.canonical)):null
    ]);
    const data=primary.status==="fulfilled"?primary.value:null;
    let mirror=fallback.status==="fulfilled"?fallback.value:null;
    if(data&&!sameOfficial(data,r,s))fail("Georgia source identity mismatch");
    if(mirror&&!sameCommons(mirror,r,s))mirror=null;
    if(!data&&!mirror)fail("Georgia bill unavailable");
    return normalize(r,s,data,mirror);
  }
  async function detail(record){
    const s=scope(record);
    const key=JSON.stringify([record.session_id,record.legiscan_id,record.bill_number,record.ga_session_id,
      record.ga_legislation_id,s.library,s.gaBill,s.slug]);
    const now=Date.now();
    const known=cache.get(key);
    if(known&&known.expiry>now)return known.pending;
    if(cache.size>=160)cache.delete(cache.keys().next().value);
    const pending=load(record,s);
    cache.set(key,{pending,expiry:now+90000});
    try{return await pending}
    catch(error){if(cache.get(key)?.pending===pending)cache.delete(key);throw error}
  }
  async function text(record,docId,includeAmendments=false){
    if(!positive(docId))fail("Invalid document number",400);
    const s=scope(record);
    const bill=await detail(record);
    const version=bill.texts.find(item=>item.doc_id===Number(docId))||
      (includeAmendments&&bill.amendments.find(item=>item.doc_id===Number(docId)));
    if(!version)fail("Unlinked Georgia document",404);
    const meta={...version,bill_id:bill.bill_id,session_id:bill.session_id,state:"GA",
      ga_session_id:bill.ga_session_id,ga_legislation_id:bill.ga_legislation_id};
    let file;
    try{file=await bytes(send,version.state_link,12000000)}catch{/* Try only the exact indexed public version. */}
    if(file&&file.subarray(0,5).toString("ascii")==="%PDF-"&&file.subarray(-1024).includes("%%EOF")){
      return {...meta,doc:file.toString("base64"),source:"Georgia General Assembly"};
    }
    if(!version.commons_id)fail("Georgia PDF unavailable");
    const url=commonsBase+"documents/"+version.commons_id+"/text";
    const raw=await bytes(send,url,1600000);
    const content=new TextDecoder("utf-8",{fatal:true}).decode(raw).trim();
    if(content.length<40||content.length>400000||content.includes("\0")||/<(?:html|body|script|!doctype)\b/i.test(content))fail("Georgia text unavailable");
    checkPrintedIdentity(content,record,s,version);
    return {...meta,content,mime:"text/plain",source:"Georgia Commons",state_link:url,official_url:version.state_link};
  }
  return {bill:async record=>structuredClone(await detail(record)),text:(r,id)=>text(r,id),preview:(r,id)=>text(r,id,true)};
}
