// Read-only Georgia General Assembly PDF adapter. No token, database or third-party API required.
import {pathToFileURL} from "node:url";
import {writeFile} from "node:fs/promises";
import {extractLCNumber} from "../src/services/legiscanMapping.js";
import {normalizeBill} from "../src/lib/legivoEvidence.js";
import {fromPDF,contentDigest} from "./legivoIngest.js";

// Approved regular session crosswalk. Special sessions need their own confirmation.
const sessions=new Map([[2167,{ga:1033,folder:"20252026",firstYear:2025,lastYear:2026}]]);
const check=(condition,message)=>{if(!condition)throw Error(message)};
export function verifyGeorgiaHeader(content,item,session){
  const header=content.slice(0,320).replace(/\s+/g," ");
  const number=header.match(/\b(House|Senate)\s+(Bill|Resolution)\s+(\d+[A-Za-z]*)\b/i);
  const bill=number?normalizeBill(number[1][0]+number[2][0]+number[3]):
    normalizeBill(header.match(/\b(?:HB|SB|HR|SR)\s*\d+[A-Z]*\b/i)?.[0]);
  const year=Number(item.issued.slice(0,4));
  check(year>=session.firstYear&&year<=session.lastYear&&header.startsWith(String(year).slice(2)+" "),"Year mismatch");
  check(bill&&bill===item.bill,"Bill number mismatch");
  const lc=extractLCNumber(header);
  check(lc&&item.lc===lc&&header.includes(lc),"LC mismatch");
  check(item.chamber==="house"?/\bHouse\b/i.test(header):item.chamber==="senate"&&/\bSenate\b/i.test(header),"Chamber unconfirmed");
  return lc;
}

export async function readGeorgiaDraft(item,{send=fetch}={}){
  const session=sessions.get(item.session);
  check(session&&item.gaSession===session.ga,"Unapproved session pair");
  check(Number.isSafeInteger(item.document)&&item.document>0&&Number.isSafeInteger(item.legislation)&&item.legislation>0,"Missing public identifiers");
  check(/^\d{4}-\d{2}-\d{2}$/.test(item.issued)&&new Date(item.issued).toISOString().slice(0,10)===item.issued,"Invalid revision date");
  const source_url="https://www.legis.ga.gov/api/legislation/document/"+session.folder+"/"+item.document;
  const response=await send(source_url,{redirect:"error",signal:AbortSignal.timeout(25000)});
  check(response.ok&&Number(response.headers.get("content-length"))<=12000000,"PDF unavailable");
  const bytes=new Uint8Array(await response.arrayBuffer());
  check(bytes.byteLength<=12000000&&String.fromCharCode(...bytes.slice(0,5))==="%PDF-","Invalid PDF");
  let created;
  const parsed=await fromPDF(bytes,{verifyMetadata(info){
    const date=info?.CreationDate?.match(/^D:(\d{4})(\d\d)(\d\d)/);
    check(date&&info.Title?.split(/[\\/]+/).at(-1)===item.document+".wpd","Publisher document identity mismatch");
    created=date.slice(1).join("-");
    const age=Date.parse(item.issued)-Date.parse(created);
    check(age>=0&&age<=7*86400000,"Revision date does not agree with publisher metadata");
  }});
  check(parsed.extraction==="pdf","OCR review needed");
  const lc=verifyGeorgiaHeader(parsed.content,item,session);
  return {
    state:"GA",session_id:item.session,bill_number:item.bill,external_id:"GA-"+session.ga+"-"+item.legislation+"-"+item.document,
    document_kind:"text",title:item.title+" · Georgia PDF created "+created,
    source_url,issued:item.issued,chamber:item.chamber,lc,raw_lc:lc,
    checksum:contentDigest(parsed.content),...parsed
  };
}

// Source revision dates and version URLs verified against https://legiscan.com/GA/drafts/HB638/2025
// and https://www.legis.ga.gov/legislation/70829. Two distinct LC drafts only.
export const georgiaExample=[
  {session:2167,gaSession:1033,legislation:70829,bill:"HB638",document:233987,issued:"2025-02-27",chamber:"house",lc:"LC 39 4663",title:"Introduced"},
  {session:2167,gaSession:1033,legislation:70829,bill:"HB638",document:235321,issued:"2025-03-05",chamber:"house",lc:"LC 39 4730S",title:"Transportation committee substitute"}
];
if(process.argv[1]&&import.meta.url===pathToFileURL(process.argv[1]).href){
  try{
    check(process.env.PULSE_OFFLINE!=="true"&&process.argv.length===3,"Specify an unused JSON filename");
    const rows=[];
    for(const item of georgiaExample)rows.push(await readGeorgiaDraft(item));
    check(rows[0].checksum!==rows[1].checksum,"Expected distinct source text");
    await writeFile(process.argv[2],JSON.stringify(rows),{flag:"wx"});
    console.log("Verified Georgia draft count",rows.length);
  }catch(error){console.error("Georgia verification stopped.",error.message);process.exitCode=1}
}
