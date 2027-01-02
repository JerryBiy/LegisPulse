import { Link } from "react-router-dom";
import { useState } from "react";
import { useQuery } from "@tanstack/react-query";
import { ChevronDown, Download, Radio } from "lucide-react";
import { currentScope, supabase } from "@/lib/supabase";
import { fieldClass, linkClass } from "@/lib/legivo";
import { reviewDraft } from "@/lib/legivoEvidence";
import MeetingReview from "./MeetingReview";

const status={live:"Live",pending:"Awaiting transcript",partial:"Partial notes",ready:"Notes ready"};
const publisher={commons:"Georgia Commons",vimeo:"Georgia General Assembly · Vimeo captions",whisper:"Georgia General Assembly · Local Whisper"};
export function downloadNotes(text){
  const url=URL.createObjectURL(new Blob([text],{type:"text/plain;charset=utf-8"}));
  const anchor=document.createElement("a");
  anchor.href=url;anchor.download="Legivo-meeting-notes.txt";anchor.click();
  setTimeout(()=>URL.revokeObjectURL(url),1000);
}

function Publication({item}){
  const key=currentScope();
  const {data,isError,refetch}=useQuery({
    queryKey:["legivo","automatic-meeting",key,item.video_id,item.updated_at],
    queryFn:async()=>{
      const {data,error}=await supabase.from("ga_meeting_briefs").select("turns,notes,commons_id,origin,status,title,meeting_date")
        .eq("session_id",item.session_id).eq("video_id",item.video_id).single();
      if(error||!data||key!==currentScope())throw Error("Notes unavailable.");
      return data;
    },gcTime:0,retry:1
  });
  const video="https://vimeo.com/"+item.video_id;
  if(isError)return <button type="button" className={linkClass} onClick={()=>refetch()}>Notes unavailable · Retry</button>;
  if(!data)return <p role="status" className="text-sm">Opening notes…</p>;
  if(!data.notes.entries.length)return <div className="space-y-2 text-sm text-slate-600">
    <p>{data.status==="live"?"The broadcast is live. Notes will appear here as speech becomes available.":"Waiting for captions or a transcription. This page checks for updates automatically."}</p>
    <a className={linkClass} target="_blank" rel="noopener noreferrer" href={video}>Open broadcast</a>
  </div>;
  const url=data.commons_id?"https://georgiacommons.org/state/legislative/meetings/"+data.commons_id.slice(8):video;
  const record={
    review:{kind:"meeting",publisher:publisher[data.origin],document:item.video_id,requestedAI:false},
    sources:[{title:data.title,issued:data.meeting_date,url}],entries:data.notes.entries,
    recording:{turns:data.turns,video,bills:data.notes.bills},note:data.status==="ready"?"":"Partial transcript. Notes may change as more speech becomes available."
  };
  return <div className="space-y-4">
    <MeetingReview record={record} embedded/>
    <button type="button" className={linkClass} onClick={()=>downloadNotes(reviewDraft(record).text)}><Download size={15}/>Download notes</button>
  </div>;
}

export function useAutomaticMeetings(sessionId,focus=""){
  const key=currentScope();
  return useQuery({
    queryKey:["legivo","automatic-meetings",key,sessionId,focus],
    enabled:!!key&&!!sessionId,
    queryFn:async()=>{
      const query=supabase.from("ga_meeting_briefs")
        .select("video_id,session_id,title,meeting_date,chamber,status,updated_at")
        .eq("session_id",sessionId).order("meeting_date",{ascending:false}).order("updated_at",{ascending:false}).limit(500);
      const {data,error}=await (focus?query.eq("video_id",focus):query);
      if(error||key!==currentScope())throw Error("Automatic notes unavailable.");
      return data.sort((a,b)=>Number(b.status==="live")-Number(a.status==="live"));
    },retry:1,refetchInterval:120000,refetchOnWindowFocus:true,staleTime:30000,gcTime:0
  });
}

export default function AutomaticNotes({sessionId,video=""}){
  const focus=/^[1-9][0-9]{5,14}$/.test(video)?video:"";
  const [opened,setOpened]=useState(focus);
  const [filter,setFilter]=useState("");
  const [limit,setLimit]=useState(4);
  const {data=[],isError,isLoading,refetch}=useAutomaticMeetings(sessionId,focus);
  if(isError)return <button type="button" className={linkClass} onClick={()=>refetch()}>Automatic notes unavailable · Retry</button>;
  if(isLoading||!sessionId)return null;
  if(!data.length)return <p className="rounded-lg border border-slate-200 bg-white p-3 text-sm text-slate-600">
    {focus?"These notes are unavailable in this session.":"Automatic notes will appear here when a broadcast is available for this session."}
  </p>;
  const rows=data.filter(item=>(item.meeting_date+" "+item.chamber+" "+item.title).toLowerCase().includes(filter.trim().toLowerCase()));
  return <section className="rounded-xl border border-slate-200 bg-white p-4 text-slate-900">
    <h2 className="flex items-center gap-2 font-semibold"><Radio size={17} className="text-teal-700"/>Automatic meeting notes</h2>
    {focus&&<Link className={linkClass} to={"/Legivo?intent=meeting&sessionId="+sessionId}>All meeting notes</Link>}
    <p className="my-1 text-xs leading-5 text-slate-600">Open a Georgia broadcast to read its latest notes. No AI credits needed.</p>
    {data.length>4&&<input className={fieldClass+" mb-2"} type="search" aria-label="Filter automatic notes" placeholder="Search notes by meeting or date" value={filter} onChange={e=>{setFilter(e.target.value);setLimit(4)}}/>}
    {rows.slice(0,limit).map(item=><div key={item.video_id} className="border-b border-slate-100 last:border-0">
      <button type="button" onClick={()=>setOpened(opened===item.video_id?"":item.video_id)}
        aria-expanded={opened===item.video_id} className="flex w-full items-center justify-between gap-3 py-3 text-left text-sm hover:text-teal-800">
        <span className="min-w-0"><span className="block text-xs text-slate-500">{item.meeting_date.slice(0,10)} · {item.chamber}</span>
          <span className="block font-medium [overflow-wrap:anywhere]">{item.title}</span></span>
        <span className="flex max-w-28 shrink-0 items-center gap-1 text-xs font-semibold text-teal-800">{status[item.status]}
          <ChevronDown size={15} className={opened===item.video_id?"rotate-180":""}/></span>
      </button>
      {opened===item.video_id&&<div className="mb-3 rounded-xl bg-slate-50 p-3 sm:p-5"><Publication item={item}/></div>}
    </div>)}
    {!rows.length&&<p className="text-sm text-slate-500">No matching notes.</p>}
    {rows.length>limit&&<button type="button" className={linkClass+" mt-3"} onClick={()=>setLimit(limit+20)}>More meetings</button>}
  </section>;
}
