// Trusted CLI job. Never register this as an HTTP route.
import {createHash} from "node:crypto";
import {Buffer} from "node:buffer";
import {pathToFileURL} from "node:url";
import {setTimeout as pause} from "node:timers/promises";
import {createClient} from "@supabase/supabase-js";
import {parse} from "parse5";
import {extractLCNumber} from "../src/services/legiscanMapping.js";
import {normalizeBill,safeSource} from "../src/lib/legivoEvidence.js";

const numeric=value=>/^[1-9]\d*$/.test(String(value))&&Number.isSafeInteger(Number(value));
const invalid=()=>{throw Error("Invalid source")};
const maxLength=400000;
export const contentDigest=content=>createHash("sha256").update(content.normalize("NFC").replace(/\s+/gu," ").trim()).digest("hex");
function clean(text){
  return text.replace(/\r\n?/g,"\n").replace(/[^\S\n]+/g," ").replace(/\n{3,}/g,"\n\n").trim();
}
function fromHTML(text){
  const elements=[parse(text)],parts=[];
  while(elements.length){
    const el=elements.pop();
    if(["script","style","head","template","noscript"].includes(el.nodeName))continue;
    if(el.nodeName==="#text")parts.push(el.value);
    if(["br","p","div","section","tr","li","h1","h2","h3"].includes(el.nodeName))parts.push("\n");
    if(el.nodeName==="td")parts.push(" ");
    for(let i=(el.childNodes?.length||0)-1;i>=0;i--)elements.push(el.childNodes[i]);
  }
  return clean(parts.join(""));
}

export async function fromPDF(buffer,{verifyMetadata=null,reading=false}={}) {
  const pdf=await import("pdfjs-dist/legacy/build/pdf.mjs");
  const task=pdf.getDocument({data:new Uint8Array(buffer),isEvalSupported:false,disableFontFace:true,
    useSystemFonts:false,stopAtErrors:true,verbosity:0});
  const anchors=[];
  let content="",review=false;
  try{
    const doc=await task.promise;
    if(verifyMetadata)verifyMetadata((await doc.getMetadata()).info);
    if(doc.numPages<1||doc.numPages>300)invalid();
    for(let i=1;i<=doc.numPages;i++){
      const page=await doc.getPage(i);
      try{
        const value=await page.getTextContent();
        // Georgia prints consecutive line numbers in the left margin. Only
        // remove isolated margin glyphs on reading copies. Leave the original
        // snapshots, page anchors and checksums used by the importer intact.
        const margin=item=>item.transform?.[4]<60 && /^\d{1,5}$/.test(item.str);
        const numbers=reading?value.items.filter(margin).map(item=>Number(item.str)):[];
        const numbered=numbers.length>=2 && numbers.every((n,i)=>i===0 || n===numbers[i-1]+1);
        const body=clean(value.items.map(item=>numbered&&margin(item)?"\n":
          item.str?item.str+(item.hasEOL?"\n":" "):"").join(""));
        if(!body || body.includes("\uFFFD"))review=true;
        if(content)content+="\n";
        anchors.push({label:"Page "+i,offset:Array.from(content).length});
        content+=body;
        if(content.length>maxLength)invalid();
      }finally{page.cleanup()}
    }
    return {anchors,content,extraction:review?"ocr-review":"pdf"};
  }finally{await task.destroy()}
}

function payloadBytes(text){
  const b64=text.doc||text.document;
  if(typeof b64==="string" && b64){
    const value=b64.replace(/\s+/g,"");
    if(value.length>16000000||!/^[a-z0-9+/]+={0,2}$/i.test(value))invalid();
    return Buffer.from(value,"base64");
  }
  const raw=text.text||text.content||text.body||text.full_text;
  if(typeof raw!=="string"||raw.length>maxLength)invalid();
  return Buffer.from(raw,"utf8");
}
async function extract(text,reading){
  const bytes=payloadBytes(text);
  if(bytes.subarray(0,5).toString("ascii")==="%PDF-")return fromPDF(bytes,{reading});
  if(/pdf/i.test(text.mime||""))invalid();
  const raw=new TextDecoder("utf-8",{fatal:true}).decode(bytes);
  const html=/html/i.test(text.mime||"")||/<(?:html|body|p|div|table|section)\b/i.test(raw);
  const content=html?fromHTML(raw):clean(raw);
  const anchors=[{offset:0,label:"Start"}];
  for(const m of content.matchAll(/^\s*((?:section|article)\s+[\dA-Z.-]{1,14})\b/gim)){
    if(anchors.length>500)break;
    anchors.push({offset:Array.from(content.slice(0,m.index)).length,label:m[1]});
  }
  return {content,anchors,extraction:html?"html":"text"};
}

// Fiscal documents require a separately approved fiscal-note source adapter.
// Only the bill text connector below runs by default.
export async function snapshot({identity,meta,text,kind="text",reading=false}){
  const document=String(meta.doc_id||meta.text_id||meta.id||"");
  const linked=text.doc_id||text.text_id||text.id;
  if(!numeric(document)||String(linked)!==document||!["text","fiscal"].includes(kind)||
    identity.state!=="GA"||!numeric(identity.session_id)||!numeric(identity.legiscan_id)||
    !identity.bill_number||normalizeBill(identity.bill_number)!==identity.bill_number||
    (text.bill_id!=null&&String(text.bill_id)!==String(identity.legiscan_id))||
    (text.state&&text.state!==identity.state)||(text.session_id&&Number(text.session_id)!==Number(identity.session_id)))invalid();
  const external_id=externalId(identity,document);
  if(identity.ga_session_id&&(Number(text.ga_session_id)!==Number(identity.ga_session_id)||
     Number(text.ga_legislation_id)!==Number(identity.ga_legislation_id)))invalid();
  const url=[text.state_link,meta.state_link,text.url,meta.url].map(safeSource).find(Boolean);
  if(!url)invalid();
  const extracted=await extract({...text,mime:text.mime||meta.mime},reading);
  const {content}=extracted;
  if(!content.trim()||content.includes("\0")||content.length>maxLength)invalid();
  const raw=content.slice(0,1500).match(/\bLC\s+\d{2,3}\s+\d{3,5}[a-z]*(?:[ \t]*\/[ \t]*[a-z]+\b|[ \t]+(?:RCS|SCS|HS|S|ERS|ER|SUB|AP|SB|CS|HL|HR|EC|AM|ENR|RH|RS|PH|PS)\b)?\b/i)?.[0]||null;
  const observedLC=extractLCNumber(raw);
  if(meta.lc&&observedLC&&observedLC.split("/")[0]!==meta.lc.split("/")[0])invalid();
  const date=meta.date||text.date||"";
  const issued=/^\d{4}-\d\d-\d\d$/.test(date)&&Number.isFinite(Date.parse(date))
    &&new Date(date).toISOString().slice(0,10)===date?date:null;
  const title=String(meta.name||meta.type||text.type||("Document "+external_id)).slice(0,240);
  const chamber=String(meta.chamber||text.chamber||"").toLowerCase();
  return {
    state:"GA",session_id:identity.session_id,bill_number:identity.bill_number,
    external_id,document_kind:kind,title,source_url:url,issued,
    chamber:["house","senate","joint"].includes(chamber)?chamber:null,
    lc:observedLC||meta.lc||null,raw_lc:raw||meta.lc||null,checksum:contentDigest(content),...extracted
  };
}

function externalId(record,id){
  if(!record.ga_session_id&&!record.ga_legislation_id)return String(id);
  if(!numeric(record.ga_session_id)||!numeric(record.ga_legislation_id)||!numeric(id))invalid();
  return "GA-"+record.ga_session_id+"-"+record.ga_legislation_id+"-"+id;
}

async function retry(read,sleep) {
  for(let attempt=0;attempt<3;attempt++){
    await sleep(attempt?1000*2**attempt:350);
    try{return await read()}
    catch(error){
      if(error.status&&error.status<500&&error.status!==429)throw error;
    }
  }
  throw Error("Georgia source unavailable");
}
async function georgiaSource(env,sessionId){
  const [{loadGeorgiaArchive},{createGeorgiaDetails},{legisGaFetch},{createCommons}]=await Promise.all([
    import("./archive.js"),import("./georgiaDetail.js"),import("./lcRecheck.js"),import("./georgiaCommons.js")
  ]);
  return {archive:await loadGeorgiaArchive({env,sessionId}),
    details:createGeorgiaDetails({official:legisGaFetch,commons:createCommons()})};
}
export function database(env){
  const client=createClient(env.SUPABASE_URL,env.SUPABASE_SERVICE_ROLE_KEY,{
    auth:{autoRefreshToken:false,persistSession:false,detectSessionInUrl:false}
  });
  const result=async statement=>{
    const {data,error}=await statement;
    if(error)throw Error("Database request failed");
    return data;
  };
  return {
    resolve:key=>result(client.from("legislative_bill_cache").select("legiscan_id").match(key).single()),
    existing:key=>result(client.from("research_versions").select("external_id,checksum,issued,extraction")
      .match(key).eq("document_kind","text")),
    save:async row=>(await result(client.from("research_versions").upsert(row,{
      onConflict:"state,session_id,bill_number,document_kind,external_id,checksum",ignoreDuplicates:true
    }).select("id"))).length,
    log:row=>result(client.from("research_imports").insert(row))
  };
}

export async function ingestVersions({bills,env=process.env,store,source=georgiaSource,sleep=pause}){
  const session_id=Number(env.PULSE_SESSION_ID??env.LEGISCAN_SESSION_ID);
  if(env.PULSE_ARCHIVE_ENABLED!=="true"||env.PULSE_OFFLINE==="true"||!numeric(session_id))
    throw Error("Archive job disabled or missing settings");
  const numbers=[...new Set(bills.map(normalizeBill))];
  if(!numbers.length||numbers.length>50||numbers.includes(null))throw Error("Provide 1 to 50 GA bill numbers");
  const db=store||database(env);
  const {archive,details}=await source(env,session_id);
  if(archive.stale||archive.session?.state!=="GA"||Number(archive.session.session_id)!==session_id||
    !Array.isArray(archive.records))throw Error("Georgia archive identity or freshness unavailable");
  const results=[];
  for(const bill_number of numbers){
    const key={state:"GA",session_id,bill_number};
    const log={...key,scanned:0,stored:0,outcome:"unavailable"};
    results.push(log);
    let resolved;
    try{resolved=await db.resolve(key)}catch{continue}
    if(!numeric(resolved?.legiscan_id))continue;
    try{
      const matches=archive.records.filter(r=>r.bill_number===bill_number);
      const identity=matches[0];
      if(matches.length!==1||identity.state!=="GA"||Number(identity.session_id)!==session_id||
        !numeric(identity.ga_legislation_id)||!numeric(identity.ga_session_id)||
        String(identity.legiscan_id)!==String(resolved.legiscan_id)){log.outcome="conflict";continue}
      const bill=await retry(()=>details.bill(identity),sleep);
      if(bill?.state!=="GA"||Number(bill.session_id??bill.session?.session_id)!==session_id||
        Number(bill.ga_session_id)!==Number(identity.ga_session_id)||Number(bill.ga_legislation_id)!==Number(identity.ga_legislation_id)||
        normalizeBill(bill.bill_number||bill.number)!==bill_number||String(bill.bill_id)!==String(identity.legiscan_id)){
        log.outcome="conflict";continue;
      }
      if(!Array.isArray(bill.texts)||!bill.texts.length){log.outcome="incomplete";continue}
      const known=await db.existing(key);
      const seen=new Set();
      let conflict=false,incomplete=false,remaining=32;
      for(const meta of bill.texts){
        const id=String(meta?.doc_id||meta?.text_id||meta?.id||"");
        if(!numeric(id)){incomplete=true;continue}
        const external=externalId(identity,id);
        if(seen.has(external))continue;
        seen.add(external);log.scanned++;
        const previous=known.filter(v=>v.external_id===external);
        if(previous.length>1)conflict=true;
        if(previous.length&&env.PULSE_REINDEX!=="true")continue;
        if(remaining--<=0){incomplete=true;continue}
        try{
          const text=await retry(()=>details.text(identity,id),sleep);
          const row=await snapshot({identity,meta,text});
          if(previous.some(v=>v.checksum!==row.checksum))conflict=true;
          if(!row.issued||row.extraction==="ocr-review")incomplete=true;
          log.stored+=await db.save(row);
        }catch{incomplete=true}
      }
      if(known.some(v=>v.external_id.startsWith("GA-")&&!seen.has(v.external_id)))conflict=true;
      log.outcome=conflict?"conflict":incomplete?"incomplete":"ok";
    }catch{log.outcome="unavailable"}
    finally{await db.log(log)}
  }
  return results;
}
if(process.argv[1]&&import.meta.url===pathToFileURL(process.argv[1]).href){
  ingestVersions({bills:process.argv.slice(2)}).then(rows=>{
    for(const row of rows)console.log(row.bill_number,row.outcome,"scanned",row.scanned,"stored",row.stored);
    if(rows.some(r=>r.outcome!=="ok"))process.exitCode=1;
  }).catch(()=>{console.error("Check archive settings, bill numbers and provider or database access.");process.exitCode=1});
}
