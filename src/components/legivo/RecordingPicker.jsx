import { useEffect, useState } from "react";
import { Link } from "react-router-dom";
import { useQuery } from "@tanstack/react-query";
import { Mic, Search } from "lucide-react";
import { currentScope } from "@/lib/supabase";
import { listRecordings } from "@/lib/legivoRecordings";
import { fieldClass, linkClass } from "@/lib/legivo";

export default function RecordingPicker({selected,filters,choose}){
  const saved=filters.scope==="workspace";
  const [search,setSearch]=useState("");
  const {data=[],isLoading,isError,refetch}=useQuery({
    queryKey:["legivo","recordings",currentScope(),saved],
    queryFn:()=>listRecordings(selected,saved),retry:false,staleTime:saved?0:900000,gcTime:saved?0:900000
  });
  const current=data.find(r=>r.id===filters.meeting);
  const terms=search.toLowerCase().trim().split(/\s+/);
  const matches=data.filter(r=>terms.every(t=>(r.title+" "+r.date).toLowerCase().includes(t)));
  const rows=matches.slice(0,80);
  if(current&&!rows.includes(current))rows.unshift(current);
  const linked=saved&&filters.meeting&&!filters.meeting.startsWith("capture:");
  const linkedRows=linked?data.filter(r=>r.meeting===filters.meeting||"GA:"+selected.session_id+":"+r.meeting===filters.meeting):[];
  const linkedId=linkedRows.length===1?linkedRows[0].id:"";
  useEffect(()=>{
    if(linkedId)choose(linkedId,"workspace");
  },[linkedId,choose]);
  return <div className="space-y-3">
    <div className="flex flex-wrap items-center justify-between gap-2 text-sm">
      <div className="flex flex-wrap gap-x-4 gap-y-2" role="group" aria-label="Transcript source">
        {["official","workspace"].map((scope,i)=><button key={scope} type="button" aria-pressed={filters.scope===scope}
          className={"py-1 font-medium "+(filters.scope===scope?"text-teal-800 underline decoration-2 underline-offset-4":"text-slate-600 hover:text-teal-800")}
          onClick={()=>{if(filters.scope!==scope&&choose("",scope))setSearch("")}}>{i?"Saved recordings":"Public recordings"}</button>)}
      </div>
      <Link to="/MeetingIntelligence" className={linkClass+" text-xs"}><Mic size={14}/>Capture audio · paid</Link>
    </div>
    {isLoading?<p role="status" className="text-sm text-slate-600">Finding transcripts for this session…</p>:
      isError?<p role="alert" className="text-sm">Couldn’t load recordings. <button type="button" className={linkClass} onClick={()=>refetch()}>Try again</button></p>:
      !data.length?<p className="text-sm text-slate-600">{saved?"No saved recordings in this workspace and session.":"No public transcripts found for this session."}</p>:
      <div className="space-y-2">
        <label className="relative block">
          <Search className="absolute left-3 top-2.5 text-slate-500" size={16}/>
          <input type="search" aria-label="Filter meetings" placeholder="Search by committee or date" maxLength={120}
            className={fieldClass+" pl-9"} value={search} onChange={e=>{
              if(!filters.meeting||choose("",filters.scope))setSearch(e.target.value);
            }}/>
        </label>
        <select aria-label="Select a meeting" value={current?.id||""} disabled={!rows.length} className={fieldClass}
          onChange={e=>choose(e.target.value,filters.scope)}>
          <option value="">{!rows.length?"No matching recordings":matches.length>80?"Choose a meeting · latest 80 of "+matches.length:"Choose a meeting"}</option>
          {rows.map(r=><option key={r.id} value={r.id}>{saved&&r.date?r.date+" · ":""}{r.title}</option>)}
        </select>
        {linked&&!linkedId&&<p className="text-xs text-slate-600">Choose a saved transcript for this meeting or search public recordings.</p>}
      </div>}
    {!saved&&<p className="text-xs leading-5 text-slate-600">
      Free machine transcripts from <a className="text-teal-800 underline" href="https://georgiacommons.org/state/legislative/meetings" target="_blank" rel="noopener noreferrer">Georgia Commons</a>. Some meetings may be missing.
    </p>}
  </div>;
}
