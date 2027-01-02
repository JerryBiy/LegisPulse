import { useEffect, useState } from "react";
import { useQuery } from "@tanstack/react-query";
import { Link } from "react-router-dom";
import { BookOpen, ExternalLink } from "lucide-react";
import { useLegislativeSession } from "@/lib/LegislativeSessionContext";
import { textPhrase } from "@/lib/billSearch";
import { billLabel, billInQuestion, safeSource } from "@/lib/legivoEvidence";
import { providerRequest } from "@/lib/provider";
import { currentScope } from "@/lib/supabase";

const link="font-medium text-teal-800 hover:underline";
const cache={retry:false, staleTime:90000, refetchOnWindowFocus:false};
async function read(operation,params) {
  const scope=currentScope();
  const response=await providerRequest("georgia",{operation,params});
  const body=await response.json();
  if(!scope||scope!==currentScope()||body.status!=="OK"||body.phrase!==params.phrase||
    Number(body.session_id)!==Number(params.sessionId))throw Error("Session changed");
  return body;
}

function Preview({sessionId,row,phrase}) {
  const [document,setDocument]=useState(null);
  const {data,isLoading,isError,refetch}=useQuery({...cache,
    queryKey:["georgia-passage",sessionId,row.id,phrase,document],
    queryFn:async()=>{
      const body=await read("previewText",{sessionId,id:row.id,billNumber:row.number,phrase,document});
      if(body.number!==row.number||!safeSource(body.url)||!Array.isArray(body.matches)||
        (document!==null&&document!==body.document))throw Error();
      return body;
    }
  });
  if(isLoading)return <p role="status" className="mt-2">Checking the document…</p>;
  if(isError||!data)return <p className="mt-2">Couldn’t check this version.{" "}
    <button type="button" className={link} onClick={()=>refetch()}>Retry</button>
    {document!==null&&<button type="button" className={"ml-2 "+link} onClick={()=>setDocument(null)}>Latest text</button>}</p>;
  return <div className="mt-2 space-y-2 rounded-lg bg-white p-3 text-sm ring-1 ring-slate-200">
    <div className="flex flex-wrap items-center gap-2">
      {data.versions.length>1?<select className="max-w-full rounded border border-slate-200 py-1 text-xs" aria-label={"Text version of "+billLabel(row.number)}
        value={data.document} onChange={e=>setDocument(Number(e.target.value))}>
        {data.versions.map((v,i)=><option key={v.id} value={v.id}>{v.amendment?"Amendment · ":i===0?"Latest bill · ":""}{v.name} · {v.id}</option>)}
      </select>:<strong>{data.version}</strong>}
      <a href={data.url} className={"inline-flex items-center gap-1 "+link} target="_blank" rel="noreferrer">Document <ExternalLink size={12}/></a>
    </div>
    {data.versions.some(v=>v.amendment&&v.id===data.document)&&<p className="text-amber-900">Amendment text. Verify adoption in the official record.</p>}
    {!data.matches.length&&<p>The exact phrase wasn’t found in this version’s extracted text.
      {data.versions.length>1?" Check other versions or amendments.":" Check the original document."}</p>}
    {data.matches.map(m=><p key={m.page||"text"} className="break-words leading-6">
      {m.page&&<a href={data.url+"#page="+m.page} className={link} target="_blank" rel="noreferrer">Page {m.page} · </a>}
      {m.before}<mark className="bg-amber-100 text-slate-950">{m.match}</mark>{m.after}
    </p>)}
  </div>;
}

function Results({phrase,sessionId,choose,immediate}) {
  const [expanded,setExpanded]=useState(false);
  const [page,setPage]=useState(0);
  const [open,setOpen]=useState(null);
  const [ready,setReady]=useState(immediate);
  useEffect(()=>{
    if(ready)return;
    const handle=setTimeout(()=>setReady(true),550);
    return ()=>clearTimeout(handle);
  },[ready]);
  const {data,isError,refetch}=useQuery({...cache,enabled:ready,
    queryKey:["georgia-text",sessionId,phrase,page],
    queryFn:async()=>{
      const body=await read("searchText",{sessionId,phrase,page});
      if(body.page!==page||!Array.isArray(body.rows))throw Error();
      return body;
    }
  });
  const move=value=>{setOpen(null);setExpanded(true);setPage(value)};
  if(isError)return <p role="alert" className="px-4 py-3 text-sm text-amber-900">
    Georgia full-text search is unavailable.{" "}<button type="button" onClick={()=>refetch()} className={link}>Retry</button>
    {page>0&&<button type="button" onClick={()=>move(0)} className={"ml-3 "+link}>First page</button>}</p>;
  if(!data)return <p role="status" className="px-4 py-3 text-sm text-slate-600">Searching Georgia bill text…</p>;
  if(data.unpublished)return <p className="p-3 text-sm">Georgia hasn’t published a search index for this session yet.</p>;
  return <section aria-label="Full-text results" className="rounded-xl border border-teal-100 bg-teal-50/50 px-4 text-sm text-slate-700">
    <div className="flex flex-wrap items-center justify-between gap-1 py-3">
      <span className="inline-flex min-w-0 items-center gap-1.5 font-semibold text-teal-950" role="status">
        <BookOpen size={15} className="shrink-0"/>{data.total.toLocaleString("en-US")} full-text {data.total===1?"match":"matches"}
      </span>
      <span className="text-xs text-slate-600">Georgia General Assembly · All bills in this session</span>
    </div>
    {!data.total&&<p className="pb-3">Try a shorter phrase or a different session.</p>}
    <ol className="divide-y divide-teal-100">
      {data.rows.slice(0,expanded?undefined:3).map(row=>{
        const params=new URLSearchParams({bill:row.number,sessionId:String(sessionId),state:"GA"});
        const label=billLabel(row.number);
        const name=<><strong className="mr-2 text-teal-800">{label}</strong>{row.title}</>;
        return <li key={row.id} className="border-teal-100 py-2.5 first:border-t">
          {choose?<button type="button" onClick={()=>choose(row.number)} className="block w-full break-words text-left leading-5 hover:underline">{name}</button>:
            <Link className="block break-words leading-5 hover:underline" to={"/Dashboard?"+params}>{name}</Link>}
          <div className="mt-1.5 flex flex-wrap items-center gap-x-4 gap-y-1 text-xs">
            <button type="button" className={link} aria-expanded={row.id===open}
              onClick={()=>setOpen(open===row.id?null:row.id)}>{row.id===open?"Hide text":"Check passage"}</button>
            {choose?<button type="button" className={link} onClick={()=>choose(row.number)}>Use {label}</button>:
              <Link to={"/Legivo?"+params} className={link}>Ask Legivo</Link>}
            <a className={link} target="_blank" rel="noreferrer" href={"https://www.legis.ga.gov/legislation/"+row.id}>Official record</a>
          </div>
          {row.id===open&&<Preview sessionId={sessionId} row={row} phrase={phrase}/>}
        </li>;
      })}
    </ol>
    {!expanded&&data.rows.length>3?<button type="button" className={link+" py-3"} onClick={()=>setExpanded(true)}>Show more text matches</button>:(page>0||data.more)&&<div className="flex flex-wrap justify-between gap-3 border-t border-teal-100 py-3">
      <button type="button" className={link+" disabled:invisible"} disabled={!page} onClick={()=>move(page-1)}>Previous</button>
      <span>Page {page+1}</span>
      <button type="button" className={link+" disabled:invisible"} disabled={!data.more} onClick={()=>move(page+1)}>Next</button>
    </div>}
  </section>;
}

export default function FullTextResults({query,choose=undefined,immediate=false}) {
  const {state,selectedSessionId}=useLegislativeSession();
  const phrase=textPhrase(query);
  if(state!=="GA"||!selectedSessionId||!phrase||billInQuestion(phrase))return null;
  return <Results key={selectedSessionId+"-"+phrase} sessionId={selectedSessionId} phrase={phrase} choose={choose} immediate={immediate}/>;
}
