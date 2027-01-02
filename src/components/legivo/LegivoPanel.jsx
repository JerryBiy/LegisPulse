import { useRef, useState } from "react";
import { Link } from "react-router-dom";
import FullTextResults from "./FullTextResults";
import { textPhrase } from "@/lib/billSearch";
import BillLookup, { useBillCatalog } from "./BillLookup";
import { useQuery } from "@tanstack/react-query";
import { ArrowUp, BookOpen, Check, Download, History, Loader2, Pencil, Save, SlidersHorizontal, ThumbsDown, ThumbsUp, Trash2 } from "lucide-react";
import { useWorkspace } from "@/lib/WorkspaceContext";
import { AllowanceBalance, useAIAllowance } from "@/components/AIAllowance";
import { useWorkflows } from "@/lib/workflows";
import { supabase } from "@/lib/supabase";
import { actionClass, dateText, fieldClass, linkClass, locationFields, prepareDraft, useRevalidate } from "@/lib/legivo";
import { billLabel, billForSession, billsInQuestion, intents, normalizeBill, questionTerms, specialist } from "@/lib/legivoEvidence";
import { tasks } from "@/lib/legivoTasks";
import AutomaticNotes, {downloadNotes,useAutomaticMeetings} from "./AutomaticNotes";
import RecordingPicker from "./RecordingPicker";
import MeetingReview from "./MeetingReview";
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

export default function LegivoPanel({bill="",meeting="",version="",video="",from="",intent="",q="",full=false}) {
  const {selected,sessions}=useWorkspace();
  const session=sessions.find(s=>Number(s.session_id)===Number(selected.session_id));
  const [task,setTask]=useState(initialTask(intent,meeting));
  const input=useRef(null);
  const startWithBill=["research","brief"].includes(task)&&normalizeBill(bill);
  const [question,setQuestion]=useState(()=>startWithBill&&!billsInQuestion(q).includes(startWithBill)?
    [billLabel(startWithBill),q].filter(Boolean).join(" "):q);
  const [filters,setFilters]=useState(()=>{
    const notes=initialTask(intent,meeting)==="meeting";
    return {bill:notes||startWithBill?"":bill,meeting:notes?meeting:"",version:notes?"":version,
      scope:notes&&meeting&&!meeting.startsWith("meeting:")?"workspace":"official",query:""};
  });
  const [textSearch,setTextSearch]=useState("");
  const [options,setOptions]=useState(false);
  const [browse,setBrowse]=useState(false);
  const [editing,setEditing]=useState(false);
  const [record,setRecord]=useState(null);
  const [body,setBody]=useState("");
  const [title,setTitle]=useState("");
  const [busy,setBusy]=useState("");
  const [problem,setProblem]=useState("");
  const [notice,setNotice]=useState("");
  const history=useHistory();
  const allowance=useAIAllowance();
  const workflows=useWorkflows();
  const clear=()=>{setTextSearch("");setRecord(null);setBody("");setTitle("");setNotice("");setEditing(false)};
  useRevalidate(record,()=>{
    clear();
    setProblem("Source access or content changed. Search again to refresh the evidence.");
  });
  const notes=task==="meeting";
  const chosen=tasks[task];
  function change(key,value){
    if(!replaceAllowed())return;
    clear();setProblem("");
    if(key==="scope"&&value==="official")setQuestion("");
    setFilters(prev=>({...prev,[key]:value}));
  }
  function chooseRecording(id,scope){
    if(!replaceAllowed())return false;
    clear();setProblem("");setQuestion("");
    setFilters({bill:"",meeting:id,scope,version:"",query:""});
    return true;
  }
  function setBill(value){
    if(!replaceAllowed())return;
    clear();setProblem("");
    setFilters(prev=>({...prev,bill:"",version:"",query:""}));
    const followup=value&&question.includes("?")?question.trim():"";
    setQuestion([billLabel(value),followup].filter(Boolean).join(" ").slice(0,1800));
    input.current?.focus();
  }
  function switchTask(next){
    if(task===next||!replaceAllowed())return;
    if(notes||next==="meeting"){
      setFilters({bill:"",meeting:"",scope:"official",version:"",query:""});
      setQuestion("");
    }else{
      const number=normalizeBill(filters.bill)||billsInQuestion(question)[0];
      setQuestion(number?billLabel(number):question);
      setFilters(prev=>({...prev,bill:"",meeting:"",query:""}));
    }
    clear();setProblem("");setTask(next);setOptions(false);setBrowse(false);
  }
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
  function changeQuestion(value){
    if(!replaceAllowed())return;
    clear();setProblem("");
    if(filters.version&&number&&!billsInQuestion(value).includes(number))
      setFilters(prev=>({...prev,version:""}));
    setQuestion(value);
  }
  function searchFromKeyboard(event){
    if(notes||event.key!=="Enter"||event.shiftKey||event.nativeEvent.isComposing)return;
    event.preventDefault();
    const form=event.currentTarget.form;
    if(topic){
      const choices=form.querySelectorAll("[data-bill-choice]");
      if(choices.length===1)setBill(choices[0].dataset.billChoice);
      else form.requestSubmit();
    }else if(question.trim()){
      // A keyboard search always requests the free source view.
      form.requestSubmit();
    }
  }
  function clearFilters(){
    if(!replaceAllowed())return;
    clear();setProblem("");
    if(!publicOnly)setQuestion("");
    setFilters({scope:"official",bill:"",version:"",meeting:"",query:""});
  }
  function run(event) {
    event.preventDefault();
    if(emptySession)return;
    if(topic && event.nativeEvent.submitter?.value!=="archive"){
      const phrase=textPhrase(question.includes("?")?questionTerms(question):question);
      if(!replaceAllowed())return;
      clear();
      setProblem(phrase?"":"Enter a short public phrase or a Georgia Code number, such as 20-2-1185.");
      setTextSearch(phrase);
      return;
    }
    const allowAI=filters.scope==="official"&&event.nativeEvent.submitter?.value==="ai";
    perform("search",async()=>{
      const query=filters.query.trim();
      const mentioned=notes?[]:billsInQuestion(question).map(n=>billForSession(n,session));
      const number=notes?null:billForSession(normalizeBill(filters.bill)||mentioned[0],session);
      if(number?.endsWith("EX"))throw Error("Choose the matching special session by title first.");
      if(notes&&!filters.meeting)throw Error("Select a meeting with a transcript.");
      if(task==="brief"&&filters.scope==="official"&&!number)throw Error("Enter a bill number for your committee brief, such as HB 268.");
      if(task==="research"&&filters.version&&!number)throw Error("Enter the bill number for this version.");
      if(filters.bill.trim()&&!normalizeBill(filters.bill))throw Error("Enter a Georgia bill number such as HB 10.");
      if(mentioned.some(n=>n!==number))throw Error("Enter one bill number at a time. To compare bills, open Compare versions.");
      if(!number&&!filters.meeting.trim()&&!filters.version.trim()&&!query&&!question.trim())
        throw Error("Enter a Georgia bill number or topic to begin.");
      const lookup=notes?{scope:filters.scope,bill:"",meeting:filters.meeting,version:"",query:""}:{
        ...filters,bill:number||"",meeting:filters.meeting.trim(),version:filters.version.trim(),
        query:chosen&&number&&filters.scope==="official"?"":query||(!number&&!filters.meeting&&!filters.version?questionTerms(question):"")
      };
      if(!lookup.query&&!lookup.bill&&!lookup.version&&!lookup.meeting)throw Error("Specify a bill or meeting ID, or add a topic such as education.");
      if(!replaceAllowed())return;
      clear();
      const result=await prepareDraft({selected,filters:lookup,intent:task,question:question.trim(),allowAI})
        .finally(()=>{if(allowAI)void allowance.refetch()});
      const label=[notes?result.sources[0]?.title:billLabel(number)||lookup.query.slice(0,60),intents[task]].filter(Boolean).join(" · ").slice(0,180);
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
  const context=notes?[]:[billLabel(filters.bill),filters.version,filters.meeting&&"Meeting "+filters.meeting,filters.query,
    !publicOnly&&(filters.scope==="workspace"?"Workspace only":"Public and workspace")].filter(Boolean);
  const example=Number(selected.session_id)===2167?"HB 268":"HB 1";
  const broadcasts=useAutomaticMeetings(notes&&publicOnly&&!filters.meeting?selected.session_id:null,/^[1-9][0-9]{5,14}$/.test(video)?video:"");
  const showArchive=browse||filters.meeting||!publicOnly||(!broadcasts.isLoading&&!broadcasts.data?.length);
  const hasRecording=filters.meeting.startsWith(publicOnly?"meeting:":"capture:");
  const lookup=!!chosen&&!notes&&publicOnly;
  const number=billForSession(normalizeBill(filters.bill)||billsInQuestion(question)[0],session)||"";
  const catalog=useBillCatalog(lookup,number||question);
  const emptySession=lookup&&session?.bill_count===0&&!catalog.isError&&!catalog.data?.length;
  const specialOnly=lookup&&number.endsWith("EX");
  const topic=lookup&&!number&&!!question.trim();
  const resultBill=normalizeBill(record?.filters?.bill);
  const next=resultBill?new URLSearchParams({bill:resultBill,sessionId:String(selected.session_id),state:selected.state}):null;
  const preview=record?.review&&body===record.text&&title===record.title;
  return <section className="space-y-4 text-slate-900">
    <form className="rounded-2xl border border-slate-200 bg-white p-4 shadow-sm focus-within:border-teal-500 sm:p-5" onSubmit={run}>
      <fieldset className="min-w-0 space-y-3" disabled={!!busy}>
        <div className="grid grid-cols-3 gap-1 rounded-xl bg-slate-100 p-1" role="group" aria-label="Legivo task">
          {Object.entries(tasks).map(([id,t])=><button key={id} type="button" aria-pressed={id===task}
            className={"rounded-lg px-1 py-2 text-xs font-semibold leading-4 sm:text-sm "+(id===task?
              "bg-white text-teal-800 shadow-sm ring-1 ring-slate-200":"text-slate-600 hover:bg-white/70 hover:text-slate-900")}
            onClick={()=>switchTask(id)}>{t.name}</button>)}
        </div>
        <p className="text-sm leading-5 text-slate-600">{chosen?chosen.hint:intents[task]+" · "+specialist(task)}</p>
        {notes&&(showArchive?<RecordingPicker selected={selected} filters={filters} choose={chooseRecording}/>:<button type="button" className={linkClass} onClick={()=>setBrowse(true)}>Find another recording</button>)}
        {context.length>0&&<button type="button" className="block max-w-full truncate text-left text-xs font-semibold text-teal-800 hover:underline"
          onClick={()=>setOptions(true)}>{context.join(" · ")} · Change</button>}
        {(!notes||publicOnly&&hasRecording)&&<label className="block">
          <span className="sr-only">{notes?"Question about transcript":"Bill number or question"}</span>
          <textarea ref={input} className="block w-full resize-y rounded-xl border border-slate-300 bg-white px-3 py-3 text-base leading-6 text-slate-900 outline-none placeholder:text-slate-500 focus:border-teal-600 focus:ring-2 focus:ring-teal-100"
            rows={notes?1:2} onKeyDown={searchFromKeyboard} maxLength={1800} value={question} onChange={e=>changeQuestion(e.target.value)}
            placeholder={notes?"Optional question about this meeting for AI":filters.bill?"Ask about "+billLabel(filters.bill)+" or leave blank":
              publicOnly?"Bill number, topic or question, e.g. "+example+" or school safety":"Search your workspace"}/>
        </label>}
        {lookup&&!record?.text&&!textSearch&&!busy&&<BillLookup key={question} bills={catalog} number={number} question={question} intent={task} choose={setBill} reset={()=>setBill("")}/>}
        {topic&&textSearch&&<FullTextResults query={textSearch} choose={setBill} immediate/>}
        {options&&<div className="space-y-3 rounded-xl border border-slate-200 bg-slate-50 p-3">
          <Filters filters={filters} change={change} billOnly={!!chosen}/>
          {(!chosen||!publicOnly)&&<label className="block text-xs font-medium text-slate-700">Narrow to passages about
            <input className={fieldClass} maxLength={180} value={filters.query} onChange={e=>change("query",e.target.value)} placeholder="Optional keywords"/>
          </label>}
          {topic&&task==="research"&&<button type="submit" value="archive" className={linkClass+" mr-4"}>Search saved sources</button>}
          <button type="button" className={linkClass} onClick={clearFilters}>Clear filters</button>
        </div>}
        {(!notes||hasRecording)&&<div className="flex flex-wrap items-center justify-between gap-x-3 gap-y-3 border-t border-slate-100 pt-3">
          {!notes&&<div className="flex flex-wrap items-center gap-3 text-sm">
            <button type="button" className={"inline-flex items-center gap-1.5 rounded-md py-2 font-medium hover:text-teal-800 "+(options?"text-teal-800":"text-slate-600")}
              onClick={()=>setOptions(!options)} aria-expanded={options}><SlidersHorizontal size={15}/>Options</button>
            {lookup&&!filters.bill&&!filters.version&&!question&&session?.bill_count>0&&<button type="button" className={linkClass}
              onClick={()=>{if(replaceAllowed()){clear();setQuestion(example);setProblem("")}}}>Try {example}</button>}
          </div>}
          {specialOnly?<span className="text-xs text-slate-600">Select a special session above.</span>:emptySession?<Link className={linkClass} to="/Dashboard">Check for new bills</Link>:
            topic?<button type="submit" className={actionClass} value="text"><BookOpen size={16}/>Search bill text</button>:
            <div className="ml-auto flex flex-wrap items-center justify-end gap-3">
            <button type="submit" value="sources" disabled={lookup&&!number} className={publicOnly&&!notes?
              "inline-flex items-center gap-1.5 py-2 text-sm font-medium text-slate-600 hover:text-teal-800":actionClass}>
              <BookOpen size={16}/>{notes?"Get notes":publicOnly?"Sources only":"Find sources"}
            </button>
            {publicOnly&&<button type="submit" value="ai" disabled={(lookup&&!number)||allowance.data?.paused}
              className={notes?linkClass:actionClass+" py-2.5"}>
              {busy==="search"?<Loader2 size={16} className="animate-spin"/>:<ArrowUp size={17}/>}{chosen?.action||"Ask Legivo"}
            </button>}
          </div>}
        </div>}
      </fieldset>
    </form>
    {publicOnly&&<AllowanceBalance balance={allowance.data}/>}
    {topic&&!textSearch&&!emptySession&&<p className="px-1 text-xs text-slate-600">Search sends your phrase to the Georgia General Assembly. Use public keywords only.</p>}
    {!emptySession&&!topic&&(!notes||hasRecording)&&<p className="px-1 text-xs leading-5 text-slate-600">{publicOnly?
      notes?"Get notes is free. Optional AI uses your question, profile and public excerpts. Charges may apply.":
      "Press Enter for free sources. "+(chosen?.action||"Ask Legivo")+" uses AI with your question, work profile and public excerpts. Keep private details out.":
      "Workspace sources stay private. AI is off."}</p>}
    {notes&&publicOnly&&!hasRecording&&!record&&!busy&&<AutomaticNotes sessionId={selected.session_id} video={video}/>}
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
      </div>:preview&&record.recording?<MeetingReview record={record}/>:preview?<BillReview record={record} full={full}/>:<div className="space-y-2">
        <div className="text-xs font-medium text-teal-700">{reviewLabel(record)}</div>
        <h2 className="font-semibold">{title}</h2>
        <div className="whitespace-pre-wrap text-sm leading-6 [overflow-wrap:anywhere]">{body}</div>
      </div>}
      {next&&<nav aria-label="Next steps for this bill" className="flex flex-wrap gap-x-5 gap-y-2 text-sm">
        <Link className={linkClass} to={"/Dashboard?"+next}>Open bill</Link>
        <Link className={linkClass} to={"/Comparison?"+next}>Compare versions</Link>
        <Link className={linkClass} to={"/Workspace?"+next}>Create task</Link>
      </nav>}
      <footer className="flex flex-wrap items-center gap-3 border-t border-slate-200 pt-4">
        {!!record.refs.length&&<button className={actionClass} onClick={save} disabled={!!busy||!title.trim()||!body.trim()||body.length>50000}>
          <Save size={16}/>{record.saved?"Save new revision":"Save privately"}</button>}
        {record.recording&&<button className={record.refs.length?linkClass:actionClass} disabled={!body.trim()||!!busy} onClick={()=>downloadNotes(body)}>
          <Download size={16}/>Download notes</button>}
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
      <Sources sources={record.sources} ask={!record.text}/>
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
