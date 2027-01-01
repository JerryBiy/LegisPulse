import { useState } from "react";
import { useQuery } from "@tanstack/react-query";
import { BookOpen, ChevronRight, History, Save, Search, ThumbsDown, ThumbsUp, Trash2 } from "lucide-react";
import { Link } from "react-router-dom";
import { useWorkspace, profiles } from "@/lib/WorkspaceContext";
import { useWorkflows } from "@/lib/workflows";
import { supabase } from "@/lib/supabase";
import { actionClass, dateText, fieldClass, linkClass, locationFields, prepareDraft, useRevalidate } from "@/lib/legivo";
import { billInQuestion, intents, normalizeBill, questionTerms, specialist } from "@/lib/legivoEvidence";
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
  const {selected,team}=useWorkspace();
  const [task,setTask]=useState(initialTask(intent,meeting));
  const [question,setQuestion]=useState(q);
  const [filters,setFilters]=useState({bill,meeting,version,scope:meeting?"combined":"official",query:""});
  const [allowAI,setAllowAI]=useState(false);
  const [record,setRecord]=useState(null);
  const [body,setBody]=useState("");
  const [title,setTitle]=useState("");
  const [busy,setBusy]=useState("");
  const [problem,setProblem]=useState("");
  const [notice,setNotice]=useState("");
  const history=useHistory();
  const workflows=useWorkflows();
  const clear=()=>{setRecord(null);setBody("");setTitle("");setNotice("")};
  useRevalidate(record,()=>{
    clear();
    setProblem("Source access or content changed. Search again to refresh the evidence.");
  });
  const change=(key,value)=>{
    setFilters(prev=>({...prev,[key]:value}));
    if(key==="scope")setAllowAI(false);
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
    perform("search",async()=>{
      const query=filters.query.trim();
      const number=normalizeBill(filters.bill)||billInQuestion(question);
      if(filters.bill.trim()&&!normalizeBill(filters.bill))throw Error("Enter a Georgia bill number such as HB 10.");
      const mentioned=question.match(/\b(?:HB|HR|SB|SR)\s*\d+[a-z]*\b/gi)||[];
      if(mentioned.some(n=>normalizeBill(n)!==number))throw Error("Search one bill at a time. The question and bill filter must agree.");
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
      const label=[number||lookup.meeting||lookup.query.slice(0,60),intents[task]].filter(Boolean).join(" · ").slice(0,180);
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
      setRecord({...record,saved:data.id,revision,opened:revision,text:body,title:title.trim()});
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
  return <section className="space-y-4 text-slate-900">
    <div className="flex flex-wrap items-center gap-2 text-xs font-medium text-slate-700">
      {[team?.name||"Personal","GA · "+selected.session_id,profiles[selected.profile],from&&"From "+from].filter(Boolean).map((s,i)=><span className="rounded-md bg-slate-100 px-2 py-1" key={i}>{s}</span>)}
    </div>
    <div className={full?"grid items-start gap-5 xl:grid-cols-[minmax(300px,0.9fr)_minmax(0,1.4fr)]":"space-y-4"}>
      <div className="min-w-0 space-y-4">
        <form className={card} onSubmit={run}>
          <fieldset className="min-w-0 space-y-4" disabled={!!busy}>
            <label className="block text-sm font-semibold">How can I help?
              <select className={fieldClass} value={task} onChange={e=>setTask(e.target.value)}>
                {Object.entries(intents).map(([id,name])=><option key={id} value={id}>{name}</option>)}
              </select>
            </label>
            <p className="text-xs leading-5 text-slate-600">{specialist(task)}</p>
            <label className="block text-sm font-semibold">{allowAI?"Question":"Bill number or keywords"}
              <textarea className={fieldClass} rows={3} maxLength={1800} value={question} onChange={e=>setQuestion(e.target.value)}
                placeholder={allowAI?"What changes would HB 10 make?":"HB 10 or transportation funding"}/>
            </label>
            <Filters filters={filters} change={change}/>
            <label className="block text-xs font-medium text-slate-700">Narrow to passages about
              <input className={fieldClass} maxLength={180} value={filters.query} onChange={e=>change("query",e.target.value)} placeholder="Optional keywords"/>
            </label>
            {filters.scope==="official"?<label className="flex items-start gap-2 rounded-lg bg-slate-50 p-3 text-xs leading-5 text-slate-700">
              <input type="checkbox" className="mt-1 accent-teal-700" checked={allowAI} onChange={e=>setAllowAI(e.target.checked)}/>
              <span><strong>Request AI analysis</strong><br/>Send your question, work profile and public excerpts to the configured provider. Keep private details out.</span>
            </label>:<p className="text-xs leading-5 text-slate-600">Workspace material stays in your session. You’ll get excerpts for review without AI analysis.</p>}
            <button type="submit" className={actionClass+" w-full"}><Search size={16}/>{busy==="search"?"Checking sources…":allowAI?"Prepare AI draft":"Prepare source draft"}</button>
          </fieldset>
        </form>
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
      </div>
      <div className="min-w-0 space-y-4">
        {problem&&<p role="alert" className="rounded-lg bg-rose-50 p-3 text-sm text-rose-900">{problem}</p>}
        {notice&&<p role="status" className="rounded-lg bg-teal-50 p-3 text-sm text-teal-900">{notice}</p>}
        {busy==="search"&&<p role="status" className={card}>Looking up records in the selected Georgia session…</p>}
        {full&&!record&&!busy&&<div className={card+" space-y-4 sm:p-6"}>
          <div className="flex items-center gap-2 font-semibold"><BookOpen className="text-teal-700" size={18}/>Start with a source</div>
          <p className="text-sm leading-6 text-slate-600">Enter a bill number to find its archived actions and indexed versions. For a hearing, use the meeting ID and include workspace records to find authorized notes.</p>
          <p className="text-sm leading-6 text-slate-600">Drafts are editable. Check citations and coverage before using a finding. Legivo cannot send or publish messages.</p>
          <Link className={linkClass} to="/Knowledge">Search sources and check coverage <ChevronRight size={15}/></Link>
        </div>}
        {!!record?.gaps?.length&&<div role="status" className="rounded-xl border border-amber-200 bg-amber-50 p-4 text-sm leading-5 text-amber-950">
          <h2 className="font-semibold">Evidence to check</h2>
          <ul className="mt-2 list-disc space-y-1 pl-4">{record.gaps.map(gap=><li key={gap}>{gap}</li>)}</ul>
        </div>}
        {record?.text&&<section className={card+" space-y-3"}>
          <h2 className="font-semibold">{reviewLabel(record)}</h2>
          <p className="text-xs leading-5 text-slate-600">Check interpretations against the original sources. This draft has not been sent or published.</p>
          <label className="block text-xs font-medium">Title<input maxLength={180} className={fieldClass} value={title} onChange={e=>setTitle(e.target.value)}/></label>
          <label className="block text-xs font-medium">Review and edit<textarea className={fieldClass+" leading-6"} rows={full?18:12} maxLength={50000} value={body} onChange={e=>setBody(e.target.value)}/></label>
          <div className="flex flex-wrap items-center justify-between gap-3">
            <button className={actionClass} onClick={save} disabled={!!busy||!title.trim()||!body.trim()||body.length>50000}><Save size={16}/>{record.saved?"Save new revision":"Save privately"}</button>
            {record.audit&&<div className="flex gap-3 text-sm">
              <button disabled={!!busy} className={linkClass} onClick={()=>feedback("helpful")}><ThumbsUp size={15}/>Helpful</button>
              <button disabled={!!busy} className={linkClass} onClick={()=>feedback("dismissed")}><ThumbsDown size={15}/>Dismiss</button>
            </div>}
          </div>
          {record.audit&&<p className="text-xs text-slate-600">{record.audit.model||"Source excerpts"} · {record.audit.elapsed_ms} ms{record.audit.tokens>0?" · "+record.audit.tokens+" tokens":""}{record.audit.estimate_usd!=null?" · est. $"+record.audit.estimate_usd.toFixed(5):""}{record.ranked?" · Ranked by your approved priorities":""}</p>}
        </section>}
        {!!record?.sources?.length&&<div>
          <h2 className="mb-2 font-semibold">Evidence · {record.sources.length}</h2>
          <Sources sources={record.sources}/>
        </div>}
      </div>
    </div>
  </section>;
}
