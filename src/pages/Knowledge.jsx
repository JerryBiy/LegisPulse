import { sessionCaption } from "@/components/experience/priorities";
import { useLegislativeSession } from "@/lib/LegislativeSessionContext";
import { useEffect, useState } from "react";
import { useQuery } from "@tanstack/react-query";
import { Link, useSearchParams } from "react-router-dom";
import { ArrowRight, FilePlus2, RefreshCw, Search, Trash2 } from "lucide-react";
import { supabase } from "@/lib/supabase";
import { useWorkspace } from "@/lib/WorkspaceContext";
import { actionClass, dateText, fieldClass, linkClass, locationFields, retrieve, useRevalidate } from "@/lib/legivo";
import { isStale, normalizeBill } from "@/lib/legivoEvidence";
import FullTextResults from "@/components/legivo/FullTextResults";
import Sources, { Filters } from "@/components/legivo/Sources";

const card="rounded-xl border border-slate-200 bg-white p-4";
const empty={scope:"official",bill:"",version:"",meeting:"",query:""};

function Health({health}) {
  const {data,isLoading,isError,refetch,isFetching}=health;
  return <section className={card}>
    <div className="flex items-center justify-between gap-3">
      <h2 className="font-semibold">Source coverage</h2>
      <button aria-label="Refresh coverage" className={linkClass} onClick={()=>refetch()} disabled={isFetching}><RefreshCw size={16} className={isFetching?"animate-spin":""}/>Refresh</button>
    </div>
    {isLoading?<p role="status">Checking archive…</p>:isError?<p role="alert">Could not check coverage. Refresh to retry.</p>:<>
      <dl className="my-4 grid grid-cols-2 gap-2 sm:grid-cols-4">
        {[["Bills",data.bills],["Saved versions",data.versions],["Meetings",data.meetings],["Workspace files",data.documents]].map(([name,count])=>
          <div key={name} className="rounded-lg bg-slate-50 p-3"><dt className="text-xs text-slate-600">{name}</dt><dd className="mt-1 text-xl font-semibold tabular-nums">{count.toLocaleString()}</dd></div>)}
      </dl>
      <p className="text-xs leading-5 text-slate-600">Bill sync {dateText(data.updated)} · Version import {dateText(data.lastImport)}</p>
      <p className="text-xs leading-5 text-slate-600">{data.duplicates} duplicate content groups · {data.review} files with missing dates or OCR warnings</p>
      {(isStale(data.updated)||!data.versions||data.failures?.length>0)&&<div className="mt-3 space-y-1 rounded-lg bg-amber-50 p-3 text-sm text-amber-950">
        {isStale(data.updated)&&<p>Archive freshness is unconfirmed. Verify current actions with the publisher.</p>}
        {!data.versions&&<p>No versions are saved locally for this session. Search public bill text directly through Georgia.</p>}
        {data.failures.map(item=><p key={item.bill_number}>{item.bill_number} · {item.outcome} · {dateText(item.attempted_at)}</p>)}
        {!!data.failures.length&&<p>Ask the archive operator to review the listed bills and retry the import.</p>}
      </div>}
    </>}
  </section>;
}

function Documents({onChange}) {
  const {selected,team}=useWorkspace();
  const [title,setTitle]=useState("");
  const [body,setBody]=useState("");
  const [bill,setBill]=useState("");
  const [confirmed,setConfirmed]=useState(false);
  const [message,setMessage]=useState("");
  const [busy,setBusy]=useState(false);
  const docs=useQuery({queryKey:["legivo","documents"],queryFn:async()=>{
    const {data,error}=await supabase.from("research_documents").select("id,title,bill_number,created_at").order("created_at",{ascending:false}).limit(50);
    if(error)throw Error();
    return data;
  },refetchInterval:15000,refetchOnWindowFocus:"always",retry:false,gcTime:0});
  async function loadFile(event) {
    const file=event.target.files?.[0];
    event.target.value="";
    if(!file)return;
    setMessage("");
    try{
      if(file.size>320000||!/\.(txt|md)$/i.test(file.name))throw Error();
      const text=await file.text();
      if(text.includes("\0")||text.length>80000||!text.trim())throw Error();
      setTitle(file.name.slice(0,180));setBody(text);setConfirmed(false);
    }catch{setMessage("Choose a UTF-8 .txt or .md file of up to 80,000 characters.")}
  }
  async function submit(event){
    event.preventDefault();
    const number=normalizeBill(bill);
    if(bill.trim()&&!number){setMessage("Enter a bill number such as SB 12.");return}
    if(selected.team_id&&!confirmed)return;
    setBusy(true);setMessage("");
    try{
      const {error}=await supabase.from("research_documents").insert({...locationFields(selected),title:title.trim(),body:body.trim(),bill_number:number});
      if(error)throw Error();
      setBody("");setBill("");setTitle("");setConfirmed(false);setMessage("Document added. Search your workspace to retrieve it.");
      await docs.refetch();onChange();
    }catch{setMessage("Could not add the document. Verify the bill exists in this session and check upload access.")}
    finally{setBusy(false)}
  }
  async function remove(row){
    if(!window.confirm("Delete this document? Drafts citing it will become unavailable."))return;
    setBusy(true);
    try{
      const {data,error}=await supabase.from("research_documents").delete().eq("id",row.id).select("id");
      if(error||!data?.length)throw Error();
      setMessage("Document deleted.");onChange();await docs.refetch();
    }catch{setMessage("Deletion denied or unavailable. Only the owner or office manager may remove this document.")}
    finally{setBusy(false)}
  }
  return <details className={card}>
    <summary className="cursor-pointer text-sm font-semibold"><FilePlus2 size={16} className="mr-2 inline text-teal-700"/>Workspace documents</summary>
    <form onSubmit={submit} className="mt-4 space-y-3 text-xs font-medium">
      <p className="text-sm font-normal leading-5 text-slate-600">{team?"Documents will be visible to authorized members of "+team.name+". Switch to Personal for private material.":"Only you can read documents you add in Personal."} These files stay separate from public records.</p>
      <label className="block">Plain text or Markdown<input className="mt-2 block w-full" type="file" accept=".txt,.md" onChange={loadFile}/></label>
      <label className="block">Document title<input className={fieldClass} required value={title} maxLength={180} onChange={e=>setTitle(e.target.value)}/></label>
      <label className="block">Related bill (optional)<input className={fieldClass} value={bill} maxLength={24} onChange={e=>setBill(e.target.value)}/></label>
      <label className="block">Review text before adding<textarea className={fieldClass} placeholder="Paste text here" rows={5} maxLength={80000} required value={body} onChange={e=>setBody(e.target.value)}/></label>
      {team&&<label className="flex items-center gap-2"><input type="checkbox" checked={confirmed} onChange={e=>setConfirmed(e.target.checked)} required/>Share this document with {team.name}</label>}
      <button className={actionClass} disabled={busy||!body.trim()||!title.trim()||!!team&&!confirmed}>Add document</button>
    </form>
    {message&&<p className="mt-3 text-sm" role="status">{message}</p>}
    <h3 className="my-3 text-sm font-semibold">Recent documents</h3>
    {docs.isError?<button className={linkClass} onClick={()=>docs.refetch()}>Documents unavailable · Retry</button>:
      !docs.data?.length?<p className="text-sm text-slate-600">No recent documents.</p>:
        <ul className="divide-y divide-slate-200">{docs.data.map(row=><li key={row.id} className="flex items-center justify-between gap-3 py-2 text-sm">
          <div className="min-w-0"><p className="truncate">{row.title}</p><p className="text-xs text-slate-600">{row.bill_number} · {dateText(row.created_at)}</p></div>
          <button className="p-2 text-slate-600 hover:text-rose-700" aria-label={"Delete "+row.title} disabled={busy} onClick={()=>remove(row)}><Trash2 size={15}/></button>
        </li>)}</ul>}
  </details>;
}

export default function Knowledge() {
  const {selectedSession}=useLegislativeSession();
  const {selected,team}=useWorkspace();
  const [params]=useSearchParams();
  const [filters,setFilters]=useState(empty);
  const [record,setRecord]=useState(null);
  const [problem,setProblem]=useState("");
  const [busy,setBusy]=useState(false);
  const health=useQuery({queryKey:["legivo","health"],queryFn:async()=>{
    const {data,error}=await supabase.rpc("pulse_research_health");
    if(error||!data)throw Error();
    return data;
  },retry:false,refetchOnWindowFocus:"always",gcTime:0});
  useRevalidate(record,()=>{setRecord(null);setProblem("Results changed or access expired. Run the search again.")});
  const link=params.toString();
  useEffect(()=>{
    const args=new URLSearchParams(link);
    const bill=normalizeBill(args.get("bill"));
    const version=args.get("version")?.trim().slice(0,120)||"";
    const session=args.get("sessionId")||args.get("session");
    if((session&&Number(session)!==Number(selected.session_id))||(args.has("state")&&args.get("state")!==selected.state)){
      setRecord(null);setProblem("Switch to the Georgia session for this link before opening it.");return;
    }
    if(!bill&&!version)return;
    const filters={...empty,bill:bill||"",version};
    let stopped=false;
    setFilters(filters);setRecord(null);setProblem("");setBusy(true);
    retrieve(selected,filters).then(sources=>{if(!stopped)setRecord({selected,filters,sources})})
      .catch(error=>{if(!stopped)setProblem(error.message)}).finally(()=>{if(!stopped)setBusy(false)});
    return ()=>{stopped=true};
  },[link,selected.session_id,selected.team_id,selected.state]);
  const change=(k,v)=>setFilters(prev=>({...prev,[k]:v}));
  async function run(event){
    event.preventDefault();setRecord(null);setProblem("");setBusy(true);
    try{
      const bill=normalizeBill(filters.bill);
      if(filters.bill.trim()&&!bill)throw Error("Enter a valid Georgia bill number, such as HB 10.");
      const args={...filters,bill:bill||normalizeBill(filters.query)||"",query:normalizeBill(filters.query)?"":filters.query.trim()};
      const sources=await retrieve(selected,args);
      setRecord({sources,filters:args,selected});
    }catch(error){setProblem(error.message||"Could not search. Retry in a moment.")}
    finally{setBusy(false)}
  }
  return <div className="mx-auto max-w-6xl space-y-5 px-4 py-6 text-slate-900 sm:px-6">
    <header className="flex flex-wrap items-center justify-between gap-3">
      <div><h1 className="text-2xl font-semibold tracking-tight">Knowledge library</h1>
        <p className="mt-1 text-sm text-slate-600">{team?.name||"Personal"} · {sessionCaption(selectedSession)}</p>
      </div>
      <Link to="/Legivo" className={linkClass}>Open Legivo <ArrowRight size={16}/></Link>
    </header>

    <div className="grid items-start gap-5 lg:grid-cols-[340px_minmax(0,1fr)]">
      <div className="min-w-0 space-y-4">
        <form className={card+" space-y-4"} onSubmit={run}>
          <label className="block text-sm font-semibold">Bill number or keywords
            <input className={fieldClass} maxLength={180} type="search" value={filters.query} placeholder="HB 268, committee or topic" onChange={e=>change("query",e.target.value)}/>
          </label>
          {filters.scope==="official"&&!filters.bill&&!filters.meeting&&!filters.version&&<p className="text-xs text-slate-600">Public phrases also search the Georgia General Assembly’s bill text.</p>}
          <details open={!!filters.bill||!!filters.version||undefined}>
            <summary className="mb-2 cursor-pointer text-sm font-medium text-slate-700">Source filters{filters.scope!=="official"?" · Workspace included":""}</summary>
            <Filters filters={filters} change={change}/>
          </details>
          <div className="flex items-center justify-between">
            <button type="submit" className={actionClass} disabled={busy}><Search size={16}/>{busy?"Searching…":"Search"}</button>
            <button type="button" className={linkClass} disabled={busy} onClick={()=>{setFilters(empty);setProblem("");setRecord(null)}}>Clear filters</button>
          </div>
        </form>
        <Documents onChange={()=>{setRecord(null);health.refetch()}}/>
      </div>
      <section className="min-w-0 space-y-4">
        {record?.filters.scope==="official"&&!record.filters.bill&&!record.filters.version&&!record.filters.meeting&&
          <FullTextResults query={record.filters.query} immediate/>}
        {problem?<p role="alert" className="rounded-lg bg-rose-50 p-4 text-sm text-rose-900">{problem}</p>:
          record?.sources.length?<><h2 className="mb-2 font-semibold">Saved sources · {record.sources.length}</h2><Sources sources={record.sources} ask/></>:
            <div className={card+" text-sm leading-6 text-slate-600"}>
              <h2 className="mb-2 text-base font-semibold text-slate-900">{busy?"Searching…":record?"No matches in saved sources":"Find a source"}</h2>
              {record?"Check the selected session, remove a filter or include authorized workspace material.":
                "Search bill text in the selected session or enter a bill number for saved versions. Include workspace sources to find your documents, agendas, notes and permitted transcript excerpts."}
            </div>}
      </section>
    </div>
    <details><summary className="mb-3 cursor-pointer text-sm font-medium text-slate-700">Check source coverage</summary><Health health={health}/></details>
  </div>;
}
