// Read a single public measure using the same session, document identities and
// PDF parser as the bill viewer. No write privileges or indexing job required.
import {georgiaArchive,commons} from "./archive.js";
import {createGeorgiaDetails} from "./georgiaDetail.js";
import {legisGaFetch} from "./lcRecheck.js";
import {contentDigest,snapshot} from "./legivoIngest.js";
import {rankBillPassages,separateDates} from "./legivoDates.js";
import {normalizeBill,normalizeEvidence,queryArgs,scopeMatches,safeSource} from "../src/lib/legivoEvidence.js";

const check=ok=>{if(!ok)throw Error("Unverified Georgia bill text")};
const squash=s=>s.replace(/\s+/g," ").trim();
const officialBase="https://www.legis.ga.gov/legislation/";
const digits=/^[1-9]\d*$/;
const codePattern=/\b[1-9]\d?[A-Z]?-[1-9]\d{0,2}[A-Z]?-[1-9]\d{0,3}(?:\.\d+)*\b/g;
const purposeEnd=/\bBE IT (?:ENACTED|RESOLVED)\b/i;
const legislativeVerb=/\b(?:require[sd]?|prohibit[sed]*|authorize[sd]?|establish(?:es)?|create[sd]?|shall|must|may not|repeal[sed]*|provide[sd]? for)\b/i;

// Older indexed PDFs preserve Georgia's margin glyphs after each line.
// Only strip runs of consecutive line labels in a temporary reading copy.
function archivedLines(text){
  const lines=text.split("\n");
  const numbers=lines.map(line=>Number(line.match(/ (\d{1,5})\s*$/)?.[1]));
  for(let start=0;start<lines.length;){
    let end=start+1;
    while(end<lines.length&&numbers[end]===numbers[end-1]+1)end++;
    if(end-start>=5)for(let j=start;j<end;j++)lines[j]=lines[j].replace(/ \d{1,5}\s*$/,"");
    start=end;
  }
  return lines.join("\n");
}

export function pages(row){
  if(row.extraction!=="pdf")return [{page:null,text:squash(row.content)}];
  const chars=Array.from(row.content);
  return row.anchors.map(({offset},i)=>{
    const text=chars.slice(offset,row.anchors[i+1]?.offset).join("")
      .replace(/^\d\d\s+(?:(?:HB|SB|HR|SR)\s*\d+[A-Z]*(?:\/[A-Z]+\*?)?|LC\s+\d+\s+\d+[A-Z]*(?:\/[A-Z]+)?)\s*/i,"")
      .replace(/[HS]\.\s*[BR]\.\s*\d+[A-Z]*\s*-\s*\d+\s*-\s*$/i,"");
    return {page:i+1,text:squash(row.checked?text:archivedLines(text))};
  });
}

// Match the complete section number, including decimal subdivisions. Index the
// first occurrence in the whole document, independently of the model's window.
function references(parts){
  const codes=new Map();
  for(const {text,page} of parts){
    for(const match of text.matchAll(codePattern)){
      const code=match[0];
      if(codes.has(code))continue;
      const before=text.slice(Math.max(0,match.index-32),match.index);
      // 9-1-1 is normally the emergency service. An explicit Code reference
      // still counts. Exclude dates, phone numbers and longer dashed strings.
      if((code==="9-1-1"&&!/Code Section\s*$/i.test(before))||/-$/.test(before)||
        text[match.index+code.length]==="-"||/^\d{1,2}-\d{1,2}-(?:19|20)\d{2}$/.test(code))continue;
      codes.set(code,{code,page});
    }
  }
  return [...codes.values()];
}

function splitPassages(text){
  const blocks=[];
  while(text.length>420){
    const head=text.slice(0,419);
    const stop=Math.max(head.lastIndexOf("; "),head.lastIndexOf(". "));
    const end=stop>=80?stop+1:head.lastIndexOf(" ")>180?head.lastIndexOf(" "):419;
    blocks.push(text.slice(0,end));
    // A long clause can put the date on one side of a cut and the duty
    // on the other. Overlap only hard cuts, never join different pages.
    const overlap=stop>=80?-1:head.indexOf(" ",end-148);
    text=text.slice(overlap<0?end:overlap+1).trimStart();
  }
  if(text.length>=12)blocks.push(text);
  return blocks;
}

function sample(rows,n){
  if(rows.length<=n)return rows;
  return Array.from({length:n},(_,i)=>rows[Math.round(i*(rows.length-1)/Math.max(n-1,1))]);
}

export function extractReview(row,question=""){
  const parts=pages(row);
  const codes=references(parts);
  const purpose=[],operative=[];
  let intro=true;
  for(const {page,text} of parts){
    const start=text.search(purposeEnd);
    const lead=intro?(start>=0?text.slice(0,start):text):"";
    const description=lead.replace(/^.*?\b(?:AN ACT|A RESOLUTION)\b\s*/i,"");
    if(intro && (start>=0||page>=4||page===null))intro=false;
    const provisions=start>=0?text.slice(start):lead?"":text;
    for(const [section,bin] of [[description,purpose],[provisions,operative]]){
      for(const phrase of splitPassages(section).flatMap(separateDates))bin.push({text:phrase,page});
    }
  }
  const all=[...purpose,...operative];
  check(all.length);
  // Short measures fit as-is. On longer ones, reserve space for the
  // operative language answering the question before sampling duties.
  let passages=all;
  if(all.length>32){
    const relevant=rankBillPassages(parts.some(p=>purposeEnd.test(p.text))?operative:all,question);
    const chosen=new Set([...sample(purpose,relevant.length>6?7:14),...relevant]);
    for(const pool of [operative.filter(b=>legislativeVerb.test(b.text)),operative,all]){
      if(chosen.size===32)break;
      for(const p of sample(pool.filter(b=>!chosen.has(b)),32-chosen.size))chosen.add(p);
    }
    passages=all.filter(p=>chosen.has(p));
  }
  return {codes,passages,pageCount:row.extraction==="pdf"?row.anchors.length:null};
}

// An outage should still leave a readable summary of the publisher's stated
// purposes. Never attribute a policy argument to a legislator or a witness.
export function purposeEntries(passages){
  const clauses=[];
  for(const p of passages){
    // Georgia frequently introduces the principal change after a long
    // "To amend ... so as to ..." preamble. Keep that operative clause.
    for(const match of p.text.matchAll(/(?:^|; |\bso as )to ((?:require|allow|establish|prohibit|create|provide|authorize|revise|repeal|extend|designate|increase|reduce|recognize|commend|urge|amend(?![^;]*\bso as to\b))\b[^;]{24,330})(?=;|\.$)/gi)){
      const phrase=match[1];
      // Captions can start with "provide a ...", then list procedural clauses.
      // Do not let a stock compliance clause stand in for the proposal.
      if(/related matters|effective date|conforming changes|so as to|statutory construction|^provide for (?:compliance with constitutional requirements|definitions?\b|applicability\b)|\bsuch\b|\bthereof\b/i.test(phrase))continue;
      clauses.push({p,phrase});
    }
  }
  // Prefer a concrete action to a generic "provide for" preface when both
  // are available, preserving the order of the remaining subjects.
  if(/^provide for /i.test(clauses[0]?.phrase)){
    const first=clauses.findIndex(c=>/^(?:require|allow|establish|prohibit|create|authorize|revise|increase|reduce)\b/i.test(c.phrase));
    if(first>0)clauses.unshift(...clauses.splice(first,1));
  }
  const chosen=sample(clauses,3);
  if(chosen.length)return chosen.map(({p,phrase})=>({
    index:1,page:p.page,label:"Proposal",quote:p.text,analysis:"The measure would "+phrase.replace(/\.$/,"")+".",extract:true
  }));
  const p=passages.find(p=>legislativeVerb.test(p.text))||passages[0];
  return p?[{index:1,page:p.page,label:"Proposal",quote:p.text,analysis:p.text,extract:true}]:[];
}

// Committee preparation stays separate from arguments for and against.
// Each question needs an identifiable mechanism in this specific text.
export function briefEntries(passages){
  const entries=purposeEntries(passages).slice(0,2).map(e=>({...e,label:"Provision"}));
  const topics=[
    [/\b(?:emergency|panic) alert system\b/i,"Installation and ongoing testing of the alert system",
      "How will schools test alerts with emergency responders and pay for maintenance?"],
    [/\b(?:disclosure|transfer|sharing|release) of (?:student|personal|medical|education) (?:records|information|data)\b/i,
      "Access to sensitive records","Who would be allowed to receive the records, and how would access be audited?"],
    [/\bgrants?\b/i,"Selection of grant recipients","How would applicants be evaluated and the grant funds tracked?"],
    [/\b(?:submit|file|publish|prepare) (?:an? |the )?(?:annual |quarterly |monthly )?report\b/i,
      "Reporting workload","What data would the report require and who would verify it?"],
    [/\b(?:fee|fine|penalty)\b/i,"Administration of fees or penalties","Who would assess the charge and how could an error be corrected?"],
    [/\b(?:shall|must|required to|to require)\b/i,"Responsibility for compliance","Which agency or office would verify compliance with this requirement?"]
  ];
  for(const [pattern,issue,question] of topics){
    if(entries.some(e=>e.label==="Issue")&&pattern===topics.at(-1)[0])break;
    const p=passages.find(p=>pattern.test(p.text));
    if(!p)continue;
    const citation={index:1,page:p.page,quote:p.text,extract:true};
    entries.push({...citation,label:"Issue",analysis:issue},{...citation,label:"Question",analysis:question});
    if(entries.filter(e=>e.label==="Question").length===2)break;
  }
  return entries;
}

// Limited, conditional readings for common legislative mechanisms. Only show
// an inference when its premise is printed in a selected passage.
export function policyEntries(passages){
  const rules=[
    [/\b(?:require|establish|provide for)\b[^;]{0,140}\b(?:emergency|panic) alert system\b/i,
      "A shared alert system could help responders coordinate faster in an emergency.",
      "Buying, maintaining and testing an alert system could strain local budgets and staff time."],
    [/\b(?:disclosure|transfer|sharing|release) of (?:student|personal|medical|education) (?:records|information|data)\b/i,
      "Sharing records could help the receiving institution act on important information sooner.",
      "Sharing sensitive records could expose private information to more people than necessary."],
    [/\b(?:shall|must|required to)\b[^;.]{0,90}\b(?:submit|file|publish|prepare) (?:an? |the )?(?:annual |quarterly |monthly )?report\b/i,
      "A reporting requirement could make it easier to compare results and identify problems.",
      "Preparing reports could divert staff time from delivering services."],
    [/\b(?:establish|provide for|authorize)\b[^;]{0,70}\bgrants?\b/i,
      "Grants could help participants who cannot cover the initial expense.",
      "Applicants with more administrative capacity may be better placed to secure the funds."],
    [/\b(?:shall|must|is required to|to require)\b/i,
      "An explicit requirement could make expectations clearer and encourage consistent compliance.",
      "A uniform requirement could limit flexibility where local circumstances differ."]
  ];
  const entries=[];
  for(const [match,positive,negative] of rules){
    if(entries.length && match===rules.at(-1)[0])break;
    const p=passages.find(p=>match.test(p.text));
    if(!p)continue;
    for(const [label,analysis] of [["For",positive],["Against",negative]])
      entries.push({index:1,page:p.page,label,analysis,quote:p.text,extract:true});
    if(entries.length===4)break;
  }
  return entries;
}

function verifyHeader(row,record){
  check(row.extraction!=="ocr-review" && row.content.trim().length>=40);
  const head=squash(row.content.slice(0,430));
  const long=head.match(/\b(House|Senate)\s+(Bill|Resolution)\s+(\d+[A-Za-z]*)\b/i);
  const short=head.match(/\b(?:HB|HR|SB|SR)\s*\d+[A-Z]*\b/i);
  const ids=[long&&long[1][0]+long[2][0]+long[3],short?.[0]].filter(Boolean);
  for(const n of ids)check([record.bill_number,record.ga_bill_number].includes(normalizeBill(n)));
  const year=head.match(/^(\d{2})\s+(?:LC|HB|HR|SB|SR)\b/i)?.[1];
  if(year)check([record.year_start-1,record.year_start,record.year_end].some(y=>String(y).slice(-2)===year));
}

function exactVersion(meta,v,identity){
  return [String(meta.doc_id),"GA-"+identity.ga_session_id+"-"+identity.ga_legislation_id+"-"+meta.doc_id,
    meta.lc,meta.name].some(x=>x&&squash(x).toUpperCase()===squash(v).toUpperCase());
}

async function indexedVersion(ctx,source){
  const id=source.ref.slice(8);
  const {data,error}=await ctx.client.from("research_versions")
    .select("state,session_id,bill_number,external_id,document_kind,content,anchors,extraction,source_url,issued,lc,title,checksum")
    .eq("id",id).eq("state","GA").eq("session_id",ctx.selected.session_id).eq("bill_number",source.bill)
    .eq("document_kind","text").maybeSingle();
  check(!error&&data?.state==="GA"&&data.bill_number===source.bill&&data.document_kind==="text"&&
    Number(data.session_id)===Number(ctx.selected.session_id)&&safeSource(data.source_url)===safeSource(source.url)&&
    source.anchor.includes(data.checksum.slice(0,12))&&data.extraction!=="ocr-review"&&
    data.content?.includes(source.excerpt)&&data.checksum===contentDigest(data.content));
  return data;
}

export function createDocumentReader(details){
  // Only public, validated snapshots enter this small cache. Questions,
  // user objects and derived answers never do.
  const cache=new Map();
  let running=0;
  async function document(identity,meta){
    const key=[identity.session_id,identity.ga_session_id,identity.ga_legislation_id,identity.bill_number,meta.doc_id].join("/");
    const known=cache.get(key);
    if(known?.expires>Date.now())return known.work;
    check(running<3);
    running++;
    const work=(async()=>{
      const text=await details.text(identity,meta.doc_id);
      const row=await snapshot({identity,meta,text,reading:true});
      verifyHeader(row,identity);
      return {...row,checked:new Date().toISOString(),publisher:text.source};
    })();
    if(cache.size>=16)cache.delete(cache.keys().next().value);
    cache.set(key,{work,expires:Date.now()+120000});
    try{return await work}
    catch(error){if(cache.get(key)?.work===work)cache.delete(key);throw error}
    finally{running--}
  }
  return document;
}

export function createBillReader({archive=georgiaArchive,details=createGeorgiaDetails({official:legisGaFetch,commons})}={}){
  const document=createDocumentReader(details);
  return async function read({ctx,filters,question,sources}){
    const session=ctx.sessions?.find(s=>s.state==="GA"&&Number(s.session_id)===Number(ctx.selected.session_id));
    check(session);
    const number=normalizeBill(filters.bill);
    const version=filters.version.trim();
    const indexed=sources.filter(s=>s.kind==="version"&&s.anchor?.startsWith("text")&&!s.anchor.includes("OCR review"));
    let backing=sources.find(s=>s.kind==="bill"),row,meta,archived=false;
    const base={...filters,version:"",query:""};
    if(version && indexed.length===1){
      backing=indexed[0];
      row=await indexedVersion(ctx,backing);
    }else{
      if(!backing){
        const {data,error}=await ctx.client.rpc("pulse_research",queryArgs(base));
        check(!error&&scopeMatches(data?.selected,ctx.selected));
        backing=data.sources?.find(s=>s.kind==="bill");
      }
      check(backing?.visibility==="archive"&&backing.state==="GA"&&backing.bill===number&&
        Number(backing.session)===Number(session.session_id)&&/^bill:\d+$/.test(backing.ref));
      backing=normalizeEvidence(backing);
      const id=backing.ref.slice(5);
      const identity=await archive.find(session,ctx.client,id,number);
      check(identity?.bill_number===number&&identity.state==="GA"&&Number(identity.session_id)===Number(session.session_id)&&
        String(identity.legiscan_id)===id&&digits.test(identity.ga_legislation_id)&&
        (!backing.url||backing.url===officialBase+identity.ga_legislation_id));
      const bill=await details.bill(identity).catch(()=>null);
      if(bill){
        check(bill.bill_number===number&&bill.state==="GA"&&Number(bill.session_id)===Number(identity.session_id)&&
          Number(bill.ga_legislation_id)===Number(identity.ga_legislation_id)&&Number(bill.ga_session_id)===Number(identity.ga_session_id)&&
          String(bill.bill_id)===id);
        const list=version?bill.texts.filter(v=>exactVersion(v,version,identity)):bill.texts;
        check(list?.length && (!version||list.length===1));
        meta=list[0];
        row=await document(identity,meta).catch(()=>null);
      }
      if(!row){
        // If the publisher identified a current document, an older one must
        // never stand in for it. Otherwise label the newest dated archive copy.
        check(!version&&indexed.length);
        const prefix="GA-"+identity.ga_session_id+"-"+identity.ga_legislation_id+"-";
        const matches=indexed.filter(r=>r.anchor.includes("Doc "+prefix+(meta?meta.doc_id+" ·":""))&&r.issued)
          .sort((a,b)=>b.issued.localeCompare(a.issued));
        check(matches.length&&matches[0].issued!==matches[1]?.issued);
        backing=matches[0];
        row=await indexedVersion(ctx,backing);
        check(row.external_id.startsWith(prefix)&&(!meta||row.external_id===prefix+meta.doc_id));
        verifyHeader(row,identity);
        archived=true;
      }
    }
    check(row?.content&&safeSource(row.source_url));
    const {codes,passages,pageCount}=extractReview(row,question);
    const source={
      kind:"version",ref:backing.ref,direct:true,state:"GA",session:backing.session,visibility:"archive",bill:number,
      title:number+" · "+(meta?.type||row.title),anchor:"text · "+row.external_id+" · "+row.checksum.slice(0,12),
      version:row.lc||meta?.name||row.title||row.external_id,issued:row.issued,indexed:row.checked||backing.indexed,
      url:row.source_url,excerpt:passages.map(p=>p.text).join("\n"),passages
    };
    return {source,codes,pageCount,archived,document:row.external_id,publisher:row.publisher||"Indexed document",
      backing:{source:backing,filters:backing.kind==="bill"?base:filters}};
  };
}
