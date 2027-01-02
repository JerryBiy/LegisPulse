import { sessionCaption } from "@/components/experience/priorities";
import { useWorkspace } from "@/lib/WorkspaceContext";
import { useState } from "react";
import { Link } from "react-router-dom";
import { ArrowUpRight, BookOpen, ClipboardCheck, ExternalLink } from "lucide-react";
import { supabase } from "@/lib/supabase";
import { dateText, fieldClass, linkClass } from "@/lib/legivo";
import { isStale, safeSource, scopes, sourceLabels } from "@/lib/legivoEvidence";

export function Filters({filters,change,billOnly=false}) {
  return <div className="grid grid-cols-2 gap-3 text-xs font-medium text-slate-700">
    <label className="col-span-2">Search in
      <select className={fieldClass} value={filters.scope} onChange={e=>change("scope",e.target.value)}>
        {Object.entries(scopes).map(([id,name])=><option value={id} key={id}>{name}</option>)}
      </select>
    </label>
    {!billOnly&&<label>Bill number
      <input maxLength={24} className={fieldClass} placeholder="HB 10" value={filters.bill} onChange={e=>change("bill",e.target.value)}/>
    </label>}
    <label className={billOnly?"col-span-2":""}>Exact version
      <input maxLength={120} className={fieldClass} placeholder="LC or document ID" value={filters.version} onChange={e=>change("version",e.target.value)}/>
    </label>
    {!billOnly&&<label className="col-span-2">Meeting ID
      <input maxLength={200} className={fieldClass} placeholder="Optional archive ID" value={filters.meeting} onChange={e=>change("meeting",e.target.value)}/>
    </label>}
  </div>;
}

function FullText({source}) {
  const [body,setBody]=useState("");
  const [error,setError]=useState(false);
  const [pending,setPending]=useState(false);
  async function read(){
    if(body){setBody("");return}
    setError(false);
    setPending(true);
    const field=source.kind==="version"?"content":"body";
    try{
      const {data,error}=await supabase.from(source.kind==="version"?"research_versions":"research_documents")
        .select(field).eq("id",source.ref.split(":")[1]).single();
      if(error||!data?.[field])throw Error();
      setBody(data[field]);
    }catch{setError(true)}
    finally{setPending(false)}
  }
  return <div className="mt-2">
    <button className={linkClass} disabled={pending} onClick={read}><BookOpen size={14}/>{pending?"Checking access…":body?"Close full text":"Read full text"}</button>
    {error&&<span role="alert" className="ml-2 text-sm text-rose-700">Text unavailable. Search again to verify access.</span>}
    {body&&<div tabIndex={0} className="mt-3 max-h-96 overflow-y-auto whitespace-pre-wrap rounded-lg bg-slate-50 p-4 text-sm leading-6 text-slate-800">{body}</div>}
  </div>;
}

export default function Sources({sources,ask=false}) {
  const { sessions }=useWorkspace();
  return <ol className="divide-y divide-slate-200 rounded-xl border border-slate-200 bg-white">
    {sources.map((row,i)=>{
      const href=safeSource(row.url);
      const params=new URLSearchParams({from:"Knowledge",sessionId:String(row.session),state:row.state});
      if(row.bill)params.set("bill",row.bill);
      if(row.meeting)params.set("meeting",row.meeting);
      if(row.kind==="version")params.set("version",row.ref.split(":")[1]);
      return <li key={row.ref} className="p-4 text-sm [overflow-wrap:anywhere]">
        <div className="flex flex-wrap items-center gap-2 text-xs text-slate-600">
          <span className="font-semibold text-teal-800">[{i+1}] {sourceLabels[row.kind]}</span>
          <span>{row.visibility}</span>
          <span>{row.state} · {sessionCaption(sessions.find(s=>Number(s.session_id)===Number(row.session)))}</span>
          {row.visibility==="archive"&&isStale(row.indexed)&&<span className="rounded bg-amber-50 px-1 text-amber-900">Check freshness</span>}
        </div>
        <h3 className="mt-2 font-semibold leading-5 text-slate-900">{row.title}</h3>
        <p className="mt-1 text-xs leading-5 text-slate-600">{[row.issued?.slice(0,10),row.version,row.anchor].filter(Boolean).join(" · ")}</p>
        {row.excerpt&&<p className="mt-3 whitespace-pre-wrap leading-6 text-slate-700">{row.excerpt}</p>}
        <details className="mt-2 text-xs text-slate-600">
          <summary className="cursor-pointer">Record details</summary>
          <p className="pt-1">{row.ref}</p><p>Indexed {dateText(row.indexed)}</p>
        </details>
        {!row.direct&&(row.kind==="version"||row.kind==="doc")&&<FullText source={row}/>}
        <div className="mt-2 flex flex-wrap gap-4">
          {href&&<a className={linkClass} href={href} target="_blank" rel="noopener noreferrer">Open source <ExternalLink size={14}/></a>}
          {ask&&row.visibility==="archive"&&<Link className={linkClass} to={"/Legivo?"+params}>Ask Legivo <ArrowUpRight size={16}/></Link>}
          {row.kind==="version"&&row.bill&&<Link className={linkClass} to={"/Comparison?"+new URLSearchParams({from:"Knowledge",bill:row.bill,state:row.state,sessionId:String(row.session)})}><ClipboardCheck size={14}/>Review versions</Link>}
        </div>
      </li>;
    })}
  </ol>;
}
