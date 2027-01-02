import { Link, useNavigate } from "react-router-dom";
import { useQuery } from "@tanstack/react-query";
import { useWorkspace } from "@/lib/WorkspaceContext";
import { useMemo, useState } from "react";
import { ExternalLink, FileText } from "lucide-react";
import { billForSession, billLabel, safeSource } from "@/lib/legivoEvidence";
import { fieldClass, linkClass } from "@/lib/legivo";
import { noFinding, tasks, transcriptBills, turnLink, turnTime } from "@/lib/legivoTasks";
import { mentionedBill, specialSession } from "@/lib/meetingLinks";
import { currentScope, supabase } from "@/lib/supabase";
import { sessionCaption } from "@/components/experience/priorities";

function Timestamp({video,seconds}){
  const link=turnLink(video,seconds);
  const text=turnTime(seconds);
  if(!text)return null;
  return link?<a className="whitespace-nowrap font-mono text-xs text-teal-800 hover:underline" target="_blank" rel="noopener noreferrer"
    href={link} aria-label={"Play recording at "+text}>{text}<ExternalLink size={11} className="ml-1 inline"/></a>:
    <span className="font-mono text-xs text-slate-600">{text}</span>;
}

function Mentions({bills,video,source}){
  const {selected,sessions,change}=useWorkspace();
  const navigate=useNavigate();
  const key=currentScope();
  const special=specialSession(sessions,source.issued);
  const numbers=bills.filter(({bill})=>/^[HS][BR]\d+EX$/.test(bill)).map(({bill})=>billForSession(bill,special));
  const lookup=useQuery({
    queryKey:["legivo","special-bills",key,special?.session_id,numbers],
    enabled:!!key&&!!special&&!!numbers.length&&source.visibility!=="workspace",
    queryFn:async({signal})=>{
      const {data,error}=await supabase.from("legislative_bill_cache").select("session_id,bill_number,payload->>title")
        .eq("state","GA").eq("session_id",special.session_id).in("bill_number",numbers).abortSignal(signal);
      if(error||currentScope()!==key)throw Error("Bill lookup unavailable.");
      return data;
    },retry:1,staleTime:300000
  });
  return <section>
    <h3 className="mb-2 font-semibold">Bills mentioned</h3>
    <div className="flex flex-wrap gap-2">{bills.map(({bill,seconds})=>{
      const match=mentionedBill(bill,selected,special,lookup.data);
      const url=match&&"/Legivo?"+new URLSearchParams({intent:"research",bill:match.number,sessionId:String(match.session.session_id),state:selected.state});
      const switchSession=match&&match.session.session_id!==selected.session_id;
      return <div className="rounded-md border border-teal-100 bg-white px-2 py-1 text-sm" key={bill}>
        {!match?<span>{bill} · {lookup.isLoading?"Checking session…":"Session unconfirmed"}</span>:
          switchSession?<button type="button" className="text-left font-medium text-teal-800 underline"
            onClick={()=>{navigate(url);change({p_session:match.session.session_id})}}>
            {billLabel(bill)} · Switch to {sessionCaption(match.session)}
          </button>:<Link className="font-medium text-teal-800 underline" aria-label={"Summarize "+bill} to={url}>{billLabel(bill)}</Link>}
        {" "}<Timestamp video={video} seconds={seconds}/>
        {match?.title&&<p className="mt-1 text-xs text-slate-600">{match.title}</p>}
      </div>;
    })}</div>
    {lookup.isError&&<button type="button" className={linkClass} onClick={()=>lookup.refetch()}>Retry special-session lookup</button>}
  </section>;
}

export default function MeetingReview({record,embedded=false}){
  const {sources:[source],review,entries,recording:{turns,video},note}=record;
  const bills=useMemo(()=>record.recording.bills??transcriptBills(turns),[record.recording.bills,turns]);
  const [search,setSearch]=useState("");
  const [limit,setLimit]=useState(80);
  const value=search.trim().toLowerCase();
  const matches=turns.filter(t=>!value||t.text.toLowerCase().includes(value));
  const groups=review.focused?[["Answer","Your question"],...tasks.meeting.groups]:tasks.meeting.groups;
  const url=safeSource(source.url);
  return <div className="space-y-5 [overflow-wrap:anywhere]">
    <header>
      {!embedded&&<>
        <p className="text-xs font-semibold text-teal-700">Meeting notes</p>
        <h2 className="mt-1 text-xl font-semibold tracking-tight">{source.title}</h2>
      </>}
      <p className="mt-1 text-xs leading-5 text-slate-600">
        {url?<a href={url} className="font-medium text-teal-800 hover:underline" target="_blank" rel="noopener noreferrer">{review.publisher} <ExternalLink size={12} className="inline"/></a>:review.publisher}
        {" · Machine transcript excerpts. Check names, votes and dates against the recording."}
      </p>
    </header>
    {note&&<p role="status" className="rounded-lg bg-slate-100 p-3 text-sm text-slate-700">{note}</p>}
    {!!bills.length&&<Mentions bills={bills} video={video} source={source}/>}
    {groups.map(([label,heading])=>{
      const items=entries.filter(e=>e.label===label);
      return <section key={label} className="border-t border-slate-100 pt-4">
        <h3 className="mb-2 font-semibold">{heading}</h3>
        {items.length?<ul className="space-y-3 text-[15px] leading-6 text-slate-800">
          {items.map((e,i)=><li key={i}>
            {e.extract?"“"+e.quote+"”":e.analysis} <Timestamp video={video} seconds={e.seconds}/>
            {!e.extract&&<details className="mt-1 text-sm text-slate-600">
              <summary className="cursor-pointer text-xs font-medium text-teal-800">Check passage</summary>
              <blockquote className="mt-1 border-l-2 border-teal-300 pl-3">{e.quote}</blockquote>
            </details>}
          </li>)}
        </ul>:<p className="text-sm text-slate-600">{noFinding(label)}</p>}
      </section>;
    })}
    {turns.length>0?<details className="rounded-lg border border-slate-200 p-3 text-sm">
      <summary className="cursor-pointer font-semibold text-teal-800"><FileText size={15} className="mr-1 inline"/>Full transcript ({turns.length} passages)</summary>
      <input type="search" className={fieldClass+" my-3"} placeholder="Search transcript" aria-label="Search transcript" value={search}
        onChange={e=>{setSearch(e.target.value);setLimit(80)}}/>
      <div tabIndex={0} className="max-h-96 space-y-3 overflow-y-auto pr-2 leading-6 text-slate-800">
        {matches.slice(0,limit).map(({seconds,text},i)=><p key={i}><Timestamp video={video} seconds={seconds}/> {text}</p>)}
        {!matches.length&&<p>No matching passages.</p>}
        {matches.length>limit&&<button className={linkClass} onClick={()=>setLimit(limit+80)}>Show more passages</button>}
      </div>
    </details>:<p className="text-sm text-slate-600">The cached transcript has expired. Use the source link above to check the recording.</p>}
  </div>;
}
