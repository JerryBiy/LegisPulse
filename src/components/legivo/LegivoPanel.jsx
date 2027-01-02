import { useState } from "react";
import { useQuery } from "@tanstack/react-query";
import { ArrowUp, BookOpen, Check, History, Loader2, Pencil, Save, SlidersHorizontal, ThumbsDown, ThumbsUp, Trash2 } from "lucide-react";
import { useWorkspace } from "@/lib/WorkspaceContext";
import { useWorkflows } from "@/lib/workflows";
import { supabase } from "@/lib/supabase";
import { actionClass, dateText, fieldClass, linkClass, locationFields, prepareDraft, useRevalidate } from "@/lib/legivo";
import { billLabel, billsInQuestion, intents, normalizeBill, questionTerms, specialist } from "@/lib/legivoEvidence";
import BillReview from "./BillReview";
import Sources, { Filters } from "./Sources";

const initialTask=(intent,meeting)=>Object.hasOwn(intents,intent)?intent:meeting?"meeting":"research";
const card="rounded-xl border border-slate-200 bg-white p-4";

function useHistory(){
  return useQuery({
    queryKey:["legivo","history"],
    queryFn:async()=>{
      const {data,error}=await supabase.from("research_artifacts").select("id,title,revision,series,created_at").order("created_at",{ascending:false}).limit(50);
      if(error)throw Error("Draft history is unavailable.");
      return data;
    },
    retry:false,refetchOnWindowFocus:"always",refetchInterval:15000,gcTime:0
  });
}

function reviewLabel(record) {
  if(record.saved)return "Private draft · revision "+(record.opened||record.revision);
  if(record.audit?.outcome==="verified")return "AI draft · quotations checked";
  return "Draft from source excerpts";
}

export default function LegivoPanel({bill="",meeting="",version="",from="",intent="",q="",full=false}) {
  const {selected,sessions}=useWorkspace();
  const session=sessions.find(s=>Number(s.session_id)===Number(selected.session_id));
  const [task,setTask]=useState(initialTask(intent,meeting));
  const [question,setQuestion]=useState(q);
  const [filters,setFilters]=useState({bill,meeting,version,scope:meeting?"combined":"official",query:""});
  const [options,setOptions]=useState(false);
  const [editing,setEditing]=useState(false);
  const [record,setRecord]=useState(null);
  const [body,setBody]=useState("");
  const [title,setTitle]=useState("");
  const [busy,setBusy]=useState("");
  const [problem,setProblem]=useState("");
  const [notice,setNotice]=useState("");
  const history=useHistory();
  const workflows=useWorkflows();
  const clear=()=>{setRecord(null);setBody("");setTitle("");setNotice("");setEditing(false)};
  useRevalidate(record,()=>{
    clear();
    setProblem("Source access or content changed. Search again to refresh the evidence.");
  });
  const change=(key,value)=>{
    setFilters(prev=>({...prev,[key]:value}));
  };
  async function perform(action,work){
    if(busy)return;
    setBusy(action);setProblem("");setNotice("");
    try{await work()}
    catch(error){setProblem(error.message||"Could not complete this action. Retry in a moment.")}
    finally{setBusy("")}
  }
  function replaceAllowed(){
    return !record?.text || (body===record.text&&title===record.title) || window.confirm("Replace the unsaved edits in this draft?");
  }
  function run(event) {
    event.preventDefault();
    const allowAI=filters.scope==="official"&&event.nativeEvent.submitter?.value==="ai";
    perform("search",async()=>{
      const query=filters.query.trim();
      const mentioned=billsInQuestion(question);
      const number=normalizeBill(filters.bill)||mentioned[0];
      if(filters.bill.trim()&&!normalizeBill(filters.bill))throw Error("Enter a Georgia bill number such as HB 10.");
      if(mentioned.some(n=>n!==number))throw Error("Search one bill at a time. Change the bill under Options or update your question.");
      if(!number&&!filters.meeting.trim()&&!filters.version.trim()&&!query&&!question.trim())
        throw Error("Enter a topic, bill number, version or meeting ID to begin.");
      const lookup={
        ...filters,bill:number||"",meeting:filters.meeting.trim(),version:filters.version.trim(),
        query:query||(!number&&!filters.meeting&&!filters.version?questionTerms(question):"")
      };
      if(!lookup.query&&!lookup.bill&&!lookup.version&&!lookup.meeting)throw Error("Specify a bill or meeting ID, or add a topic such as education.");
      if(!replaceAllowed())return;
      clear();
      const result=await prepareDraft({selected,filters:lookup,intent:task,question:question.trim(),allowAI});
      const label=[billLabel(number)||lookup.meeting||lookup.query.slice(0,60),result.review?"Bill summary":intents[task]].filter(Boolean).join(" · ").slice(0,180);
      setTitle(label);setBody(result.text);
      setRecord({...result,title:label,series:crypto.randomUUID(),revision:0});
    });
  }
  function save(){
    perform("save",async()=>{
      const revision=record.revision+1;
      const {data,error}=await supabase.from("research_artifacts").insert({
        ...locationFields(selected),title:title.trim(),body,source_refs:record.refs,series:record.series,revision
      }).select("id").single();
      if(error||!data)throw Error(error?.code==="23505"?"A newer revision exists. Reopen it from draft history.":"Could not save. Check your office permissions and the source records.");
      setRecord({...record,saved:data.id,revision,opened:revision,text:body,title:title.trim(),
        review:body===record.text?record.review:null});
      setEditing(false);
      setNotice("Saved revision "+revision+" privately in this workspace.");
      await history.refetch();
    });
  }
  function restore(row){
    if(!replaceAllowed())return;
    perform("restore",async()=>{
      clear();
      const {data,error}=await supabase.from("research_artifacts").select("*").eq("id",row.id).single();
      if(error||!data)throw Error("This revision or one of its source records is no longer accessible.");
      const revision=Math.max(row.revision,...history.data.filter(r=>r.series===row.series).map(r=>r.revision));
      setTitle(data.title);setBody(data.body);
      setRecord({saved:row.id,refs:data.source_refs,series:row.series,text:data.body,title:data.title,revision,opened:row.revision,gaps:[]});
      setNotice("Opened revision "+row.revision+". Saving creates revision "+(revision+1)+".");
    });
  }
  function remove(row){
    if(!window.confirm("Permanently delete all revisions of this private draft?"))return;
    perform("delete",async()=>{
      const {data,error}=await supabase.from("research_artifacts").delete().eq("series",row.series).select("id");
      if(error||!data?.length)throw Error("Draft deletion unavailable. Refresh your workspace.");
      if(record?.series===row.series)clear();
      await history.refetch();setNotice("Private draft deleted.");
    });
  }
  function feedback(verdict){
    perform("feedback",async()=>{
      const response=await workflows.act("feedback",{
        kind:record.audit.intent,verdict,record:record.series,comment:""
      });
      setNotice(response?.adaptation===false?"Feedback is disabled in this workspace.":"Your feedback was recorded privately.");
    });
  }
  const publicOnly=filters.scope==="official";
  const context=[billLabel(filters.bill),filters.version,filters.meeting&&"Meeting "+filters.meeting,filters.query,
    !publicOnly&&(filters.scope==="workspace"?"Workspace only":"Public and workspace")].filter(Boolean);
  const example=Number(selected.session_id)===2167?"HB 268":"HB 1";
  const preview=record?.review&&body===record.text&&title===record.title;
  return <section className="space-y-4 text-slate-900">
    <form className="rounded-2xl border border-slate-200 bg-white p-4 shadow-sm focus-within:border-teal-500 sm:p-5" onSubmit={run}>
      <fieldset className="min-w-0 space-y-3" disabled={!!busy}>
        {context.length>0&&<button type="button" className="block max-w-full truncate text-left text-xs font-semibold text-teal-800 hover:underline"
          onClick={()=>setOptions(true)}>{context.join(" · ")} · Change</button>}
        <label className="block">
          <span className="sr-only">Bill number or question</span>
          <textarea className="block min-h-16 w-full resize-y border-none bg-transparent px-0 py-1 text-base leading-6 text-slate-900 outline-none placeholder:text-slate-500 focus:ring-0"
            rows={2} maxLength={1800} value={question} onChange={e=>setQuestion(e.target.value)}
            placeholder={filters.bill?"Ask about "+billLabel(filters.bill)+" or leave blank for a summary":filters.meeting?"Ask about this meeting":"Enter a bill number or ask a question…"}/>
        </label>
        {task!=="research"&&<p className="text-xs leading-5 text-slate-600">{specialist(task)}</p>}
        {options&&<div className="space-y-3 rounded-xl border border-slate-200 bg-slate-50 p-3">
          <Filters filters={filters} change={change}/>
          <label className="block text-xs font-medium text-slate-700">Narrow to passages about
            <input className={fieldClass} maxLength={180} value={filters.query} onChange={e=>change("query",e.target.value)} placeholder="Optional keywords"/>
          </label>
          <button type="button" className={linkClass} onClick={()=>setFilters({bill:"",version:"",meeting:"",scope:"official",query:""})}>Clear filters</button>
        </div>}
        <div className="flex flex-wrap items-center justify-between gap-x-3 gap-y-3 border-t border-slate-100 pt-3">
          <div className="flex min-w-0 flex-wrap items-center gap-x-3 gap-y-2 text-sm">
            <select aria-label="Research task" className="max-w-full cursor-pointer rounded-lg border border-slate-200 bg-slate-50 px-2 py-2 font-medium text-slate-800"
              value={task} onChange={e=>setTask(e.target.value)}>
              {Object.entries(intents).map(([id,name])=><option key={id} value={id}>{id==="research"?"Research & summary":name}</option>)}
            </select>
            <button type="button" className={"inline-flex items-center gap-1.5 rounded-md py-2 font-medium hover:text-teal-800 "+(options?"text-teal-800":"text-slate-600")}
              onClick={()=>setOptions(!options)} aria-expanded={options}><SlidersHorizontal size={15}/>Options</button>
          </div>
          <div className="ml-auto flex flex-wrap items-center justify-end gap-3">
            <button type="submit" value="sources" className={publicOnly?"inline-flex items-center gap-1.5 py-2 text-sm font-medium text-slate-600 hover:text-teal-800":actionClass}>
              <BookOpen size={16}/>{publicOnly?"Sources only":"Find sources"}
            </button>
            {publicOnly&&<button type="submit" value="ai" className={actionClass+" py-2.5"}>
              {busy==="search"?<Loader2 size={16} className="animate-spin"/>:<ArrowUp size={17}/>}Ask Legivo
            </button>}
          </div>
        </div>
      </fieldset>
    </form>
    <p className="px-1 text-xs leading-5 text-slate-600">{publicOnly?
      "Ask Legivo sends your question, work profile and public passages to AI. Keep private details out.":
      "Workspace sources stay private. AI is off for this search."}</p>
    {!record&&!busy&&!problem&&task==="research"&&publicOnly&&<div className="space-y-2 px-1 py-2">
      <p className="text-sm leading-6 text-slate-700">A bill number gets you a summary, the case for and against, and links to cited Code sections.</p>
      {!filters.bill&&!filters.version&&!question&&session?.bill_count>0&&<button type="button" className={linkClass}
        onClick={()=>setQuestion(example)}>Try {example}</button>}
    </div>}
    {problem&&<p role="alert" className="rounded-lg bg-rose-50 p-3 text-sm text-rose-900">{problem}</p>}
    {notice&&<p role="status" className="rounded-lg bg-teal-50 p-3 text-sm text-teal-900">{notice}</p>}
    {busy==="search"&&<p role="status" className={card+" flex items-center gap-2 text-sm"}>
      <Loader2 className="animate-spin text-teal-700" size={17}/>Checking sources in the selected Georgia session…
    </p>}
    {!!record?.gaps?.length&&<div role="status" className="space-y-1 rounded-xl border border-amber-200 bg-amber-50 p-4 text-sm leading-5 text-amber-950">
      {record.gaps.map(gap=><p key={gap}>{gap}</p>)}
    </div>}
    {record?.text&&<article className={card+" space-y-5 "+(full?"sm:p-6":"")}>
      {editing?<div className="space-y-3">
        <label className="block text-sm font-medium">Title<input maxLength={180} className={fieldClass} value={title} onChange={e=>setTitle(e.target.value)}/></label>
        <label className="block text-sm font-medium">Review and edit<textarea className={fieldClass+" leading-6"} rows={full?16:12} maxLength={50000} value={body} onChange={e=>setBody(e.target.value)}/></label>
      </div>:preview?<BillReview record={record} full={full}/>:<div className="space-y-2">
        <div className="text-xs font-medium text-teal-700">{reviewLabel(record)}</div>
        <h2 className="font-semibold">{title}</h2>
        <div className="whitespace-pre-wrap text-sm leading-6 [overflow-wrap:anywhere]">{body}</div>
      </div>}
      <footer className="flex flex-wrap items-center gap-3 border-t border-slate-200 pt-4">
        <button className={actionClass} onClick={save} disabled={!!busy||!title.trim()||!body.trim()||body.length>50000}>
          <Save size={16}/>{record.saved?"Save new revision":"Save privately"}</button>
        <button className={linkClass} disabled={!!busy} onClick={()=>setEditing(!editing)}>
          {editing?<Check size={15}/>:<Pencil size={14}/>}{editing?"Done":"Edit"}
        </button>
        {record.audit&&<div className="ml-auto flex gap-1">
          <button disabled={!!busy} aria-label="Helpful" title="Helpful" className="rounded-lg p-2 text-slate-500 hover:bg-teal-50 hover:text-teal-800" onClick={()=>feedback("helpful")}><ThumbsUp size={16}/></button>
          <button disabled={!!busy} aria-label="Dismiss" title="Dismiss" className="rounded-lg p-2 text-slate-500 hover:bg-slate-100" onClick={()=>feedback("dismissed")}><ThumbsDown size={16}/></button>
        </div>}
      </footer>
      {record.audit&&<details className="text-xs text-slate-500">
        <summary className="cursor-pointer">Draft details</summary>
        <p className="mt-2">{record.audit.model||"Source excerpts"} · {record.audit.elapsed_ms} ms{record.audit.tokens>0?" · "+record.audit.tokens+" tokens":""}{record.audit.estimate_usd!=null?" · est. $"+record.audit.estimate_usd.toFixed(5):""}{record.ranked?" · Ranked by your approved priorities":""}</p>
        {from&&<p>Opened from {from}</p>}
      </details>}
    </article>}
    {!!record?.sources?.length&&!preview&&<details open={!record.text}>
      <summary className="mb-2 cursor-pointer text-sm font-semibold">Sources ({record.sources.length})</summary>
      <Sources sources={record.sources}/>
    </details>}
    <details className={card}>
      <summary className="cursor-pointer text-sm font-semibold"><History size={16} className="mr-2 inline text-teal-700"/>Private draft history</summary>
      {history.isError?<button className={linkClass+" mt-3"} onClick={()=>history.refetch()}>History unavailable · Retry</button>:
        history.isLoading?<p className="mt-3 text-sm">Checking access…</p>:
          !history.data?.length?<p className="mt-3 text-sm text-slate-600">No saved drafts in this session.</p>:
            <ul className="mt-2 divide-y divide-slate-200">{history.data.map(row=><li key={row.id} className="flex items-center gap-3 py-3">
              <button className="min-w-0 flex-1 text-left text-sm text-teal-800" disabled={!!busy} onClick={()=>restore(row)}>
                <span className="block truncate font-semibold">{row.title}</span>
                <span className="text-xs text-slate-600">Revision {row.revision} · {dateText(row.created_at)}</span>
              </button>
              <button aria-label={"Delete all revisions of "+row.title} disabled={!!busy} onClick={()=>remove(row)} className="p-2 text-slate-500 hover:text-rose-700"><Trash2 size={16}/></button>
            </li>)}</ul>}
    </details>
  </section>;
}
