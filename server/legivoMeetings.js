import {archiveSession,commons as sharedCommons} from "./archive.js";
import {commonsSlug,recordingPattern} from "./georgiaCommons.js";
import {meetingPassages} from "../src/lib/legivoTasks.js";
import {queryArgs,scopeMatches} from "../src/lib/legivoEvidence.js";

const check=ok=>{if(!ok)throw Error("Cannot verify public recording")};
const base="https://georgiacommons.org/state/legislative/meetings/";
const recordingURL=id=>base+id.slice(8);
const text=(s,max)=>typeof s==="string"&&s.trim().length>0&&s.length<=max&&!s.includes("\0");
const validDate=value=>/^\d{4}-\d\d-\d\d$/.test(value)&&Number.isFinite(Date.parse(value))&&new Date(value).toISOString().slice(0,10)===value;

function agendaKey(url){
  try{
    const u=new URL(url);
    if(!/^https?:$/.test(u.protocol)||u.hostname!=="www.legis.ga.gov"||!u.pathname.startsWith("/api/document/agendas/"))return "";
    return decodeURIComponent(u.pathname);
  }catch{return ""}
}

// The calendar and the video publisher have different IDs. Bind a private
// draft to a calendar record only on an unambiguous agenda and start time.
async function calendarSource(ctx,doc){
  const key=agendaKey(doc.agenda_url);
  if(!key||!Number.isFinite(Date.parse(doc.start_time)))return null;
  try{
    const {data,error}=await ctx.client.from("ga_meetings_cache").select("id,agenda_url")
      .eq("state","GA").eq("session_id",ctx.selected.session_id).eq("start_time",doc.start_time).limit(50);
    if(error||!data||data.length>=50)return null;
    const matches=data.filter(r=>agendaKey(r.agenda_url)===key);
    if(matches.length!==1||matches[0].id.length>200)return null;
    const filters={scope:"official",query:"",meeting:matches[0].id,bill:"",version:""};
    const {data:result,error:failed}=await ctx.client.rpc("pulse_research",queryArgs(filters));
    const source=result?.sources?.find(s=>s.kind==="meeting"&&s.meeting===filters.meeting&&s.visibility==="archive"&&
      s.state==="GA"&&Number(s.session)===Number(ctx.selected.session_id)&&s.ref==="meeting:"+filters.meeting);
    return !failed&&scopeMatches(result?.selected,ctx.selected)&&source?{source,filters}:null;
  }catch{return null}
}

export function createRecordingReader({commons=sharedCommons}={}){
  const directories=new Map();
  async function load(session,slug){
    const rows=new Map(),seen=new Set();
    let cursor="";
    for(let i=0;i<30;i++){
      const params=new URLSearchParams({collection:"legislative_meetings",doc_type:"meeting_transcript",session:slug,
        items:"false",limit:"200",facets:"false",passages:"0"});
      if(cursor)params.set("cursor",cursor);
      const page=await commons("search?"+params);
      check(Array.isArray(page.results)&&page.results.length<=200);
      for(const m of page.results){
        if(m.doc_type!=="meeting_transcript"||m.collection!=="legislative_meetings"||!recordingPattern.test(m.id)||
          m.id.slice(8,18)!==m.date||!validDate(m.date)||!text(m.title,360)||m.url!==recordingURL(m.id)||
          Number(m.date.slice(0,4))<session.year_start-1||Number(m.date.slice(0,4))>session.year_end+1)continue;
        rows.set(m.id,{id:m.id,date:m.date,title:m.title});
      }
      if(!page.next_cursor)return [...rows.values()].sort((a,b)=>b.date.localeCompare(a.date)||a.title.localeCompare(b.title));
      cursor=page.next_cursor;
      check(!seen.has(cursor)&&/^[\w.=-]{1,1200}$/.test(cursor));seen.add(cursor);
    }
    throw Error("Incomplete recording directory");
  }
  async function list(input){
    const session=archiveSession(input),slug=commonsSlug(session);
    const known=directories.get(slug);
    if(known?.until>Date.now())return known.pending;
    const pending=load(session,slug);
    directories.set(slug,{pending,until:Date.now()+15*60000});
    try{return await pending}catch(e){directories.delete(slug);throw e}
  }
  async function read({ctx,filters,question}){
    const session=ctx.sessions?.find(s=>s.state==="GA"&&Number(s.session_id)===Number(ctx.selected.session_id));
    const id=filters.meeting;
    check(session&&recordingPattern.test(id));
    const listing=(await list(session)).find(m=>m.id===id);
    check(listing);
    const doc=await commons("documents/"+id);
    const slug=id.slice(8);
    const agency=doc.session?.id;
    const video=String(doc.meeting_id);
    check(doc.corpus?.id===id&&doc.slug===slug&&doc.meeting_date===listing.date&&doc.url===recordingURL(id)&&
      commonsSessionMatches(session,doc.session)&&Number.isSafeInteger(agency)&&agency>0&&/^[1-9]\d{1,14}$/.test(video)&&
      doc.video_url==="https://vimeo.com/"+video&&doc.transcript_path==="/api/documents/"+id+"/parts/transcript");
    const turns=[];
    let total,chars=0;
    for(let page=0;page<20;page++){
      const batch=await commons("documents/"+id+"/parts/transcript?start="+turns.length+"&limit=500");
      if(!page)total=batch.total_turns;
      check(Number.isSafeInteger(total)&&total>0&&total<=10000&&batch.total_turns===total&&batch.start===turns.length&&
        batch.meeting?.slug===slug&&String(batch.meeting?.meeting_id)===video&&batch.meeting?.meeting_date===listing.date&&
        Array.isArray(batch.turns)&&batch.turns.length>0&&batch.turns.length<=500);
      for(const t of batch.turns){
        const seconds=t.start_seconds;
        check(t.seq===turns.length&&Number.isFinite(seconds)&&seconds>=0&&seconds<86400&&text(t.text,20000));
        chars+=t.text.length;check(chars<=1800000);
        turns.push({seconds,text:t.text.trim()});
      }
      if(batch.next_start==null)break;
      check(turns.length===batch.next_start&&turns.length<total);
    }
    check(turns.length===total);
    const passages=meetingPassages(turns,question);
    check(passages.length);
    const backing=await calendarSource(ctx,doc);
    const source={kind:"meeting",direct:true,title:listing.title,state:"GA",session:session.session_id,visibility:"archive",
      meeting:id,ref:backing?.source.ref||id,url:doc.url,issued:listing.date,anchor:"Georgia Commons · Machine transcript",
      excerpt:passages.map(p=>p.text).join("\n"),passages,indexed:doc.updated_at||null};
    return {source,backing,document:id,publisher:"Georgia Commons",recording:{turns,video:doc.video_url}};
  }
  return {list,read};
}
function commonsSessionMatches(session,source){
  if(typeof source?.name!=="string")return false;
  const key=commonsSlug(archiveSession(session));
  try{
    const received=commonsSlug({...archiveSession(session),session_name:source.name,is_special:/\bspecial\b/i.test(source.name)});
    return key===received&&source.name.includes(String(session.year_start))&&
      source.name.includes(String(session.year_end));
  }catch{return false}
}

export const recordingReader=createRecordingReader();
