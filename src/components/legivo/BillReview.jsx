import { useState } from "react";
import { Link } from "react-router-dom";
import { ChevronDown, ExternalLink, FileText, ListPlus, Minus, Plus } from "lucide-react";
import { tasks, noFinding } from "@/lib/legivoTasks";
import { billLabel, safeSource } from "@/lib/legivoEvidence";
import { followUp } from "@/lib/legivoFollowup";
import { currentScope } from "@/lib/supabase";

const pageHref=(source,page)=>{
  const url=safeSource(source.url);
  return url&&page?url.split("#")[0]+"#page="+page:url;
};

function Citation({source,page}){
  const url=pageHref(source,page);
  return url?<a href={url} target="_blank" rel="noopener noreferrer" aria-label={page?"Read page "+page:"Read source"}
    className="ml-1 inline-block whitespace-nowrap text-xs font-medium text-teal-700 hover:underline">
    {page?"p. "+page:"Source"}<ExternalLink size={11} className="ml-0.5 inline align-baseline"/>
  </a>:null;
}

function TaskLink({source,entry}){
  const task=followUp(source,entry);
  if(!task)return null;
  const query=new URLSearchParams({bill:task.bill,sessionId:String(source.session),state:source.state});
  const label=entry.label==="Question"?"Create task from this question":"Create task from this highlight";
  return <Link to={"/Workspace?"+query} state={{legivoTask:task,scope:currentScope()}}
    title={label} aria-label={label} className="ml-2 inline-flex items-center gap-1 align-middle text-xs font-medium text-teal-700 hover:underline">
    <ListPlus size={15} aria-hidden/>Task
  </Link>;
}

function CodeSections({codes,source}){
  const [open,setOpen]=useState(false);
  return <section className="border-t border-slate-200 pt-5">
    <h3 className="font-semibold">Georgia Code sections {codes.length>0&&<span className="ml-1 text-sm font-normal text-slate-500">({codes.length})</span>}</h3>
    <p className="mt-1 text-xs leading-5 text-slate-600">{codes.length?
      "These sections appear in the text. Some are cross-references only.":"No numbered Georgia Code sections found in this text."}</p>
    <div className="mt-3 flex flex-wrap items-center gap-2">
      {codes.slice(0,open?codes.length:5).map(({code,page})=><a key={code} href={pageHref(source,page)}
        target="_blank" rel="noopener noreferrer" title={page?"First cited on page "+page:"Open document"}
        className="rounded-md border border-slate-200 px-2.5 py-1 text-sm font-medium text-teal-800 hover:border-teal-400 hover:bg-teal-50">
        § {code}
      </a>)}
      {codes.length>5&&<button className="inline-flex items-center gap-1 px-1 py-1.5 text-sm font-semibold text-teal-700 hover:underline"
        onClick={()=>setOpen(!open)} aria-expanded={open}>{open?"Show fewer":"Show all "+codes.length}<ChevronDown size={15} className={open?"rotate-180":""}/></button>}
    </div>
  </section>;
}

export default function BillReview({record,full}){
  const {review,entries,sources,note}=record;
  const source=sources[0];
  const url=safeSource(source.url);
  const brief=review.kind==="brief";
  const task=tasks[review.kind||"research"];
  const groups=brief?task.groups:task.groups.slice(0,1);
  const sections=review.focused?[["Answer","Your question"],...groups]:groups;
  const quotes=[...new Map(entries.map(e=>[e.quote,e])).values()];
  const mixed=entries.some(e=>e.extract)&&entries.some(e=>!e.extract);
  const findings=rows=>rows.length?<ul className="space-y-2.5 text-[15px] leading-6 text-slate-800">
    {rows.map((e,i)=><li key={i}>
      {e.analysis} <Citation source={source} page={e.page}/>
      {mixed&&e.extract&&<span className="ml-1 text-xs text-slate-500">Rule-based</span>}
      <TaskLink source={source} entry={e}/>
    </li>)}
  </ul>:<p className="text-sm leading-6 text-slate-600">No supported argument found in this text.</p>;
  return <div className="space-y-5 [overflow-wrap:anywhere]">
    <header className="flex flex-wrap items-start justify-between gap-2">
      <div>
        <h2 className="text-xl font-semibold tracking-tight">{billLabel(source.bill)} <span className="font-normal text-slate-500">· {task.name}</span></h2>
        <p className="mt-1 text-xs leading-5 text-slate-600">{[source.version,source.issued,review.pageCount&&review.pageCount+" pages"].filter(Boolean).join(" · ")}</p>
      </div>
      {url&&<a href={url} target="_blank" rel="noopener noreferrer" className="inline-flex items-center gap-1.5 py-1 text-sm font-semibold text-teal-700 hover:underline">
        <FileText size={15}/>Read bill<ExternalLink size={13}/>
      </a>}
    </header>
    {note&&<p role="status" className="rounded-lg bg-slate-100 px-3 py-2 text-sm text-slate-700">{note}</p>}
    {sections.map(([label,heading])=>{
      const rows=entries.filter(e=>e.label===label);
      return <section key={label} className={label==="Question"?"rounded-xl bg-teal-50/70 p-4":""}>
        <h3 className="mb-2 font-semibold">{heading}</h3>
        {label==="Issue"&&<p className="mb-2 text-xs text-slate-600">Suggested topics for committee review.</p>}
        {rows.length?findings(rows):<p className="text-sm text-slate-600">{noFinding(label)}</p>}
      </section>;
    })}
    {!brief&&review.requestedAI&&<section className="border-t border-slate-200 pt-5">
      <h3 className="font-semibold">Possible arguments</h3>
      <p className="mb-3 mt-1 text-xs leading-5 text-slate-600">These interpretations describe potential effects. They do not represent testimony.</p>
      <div className={"grid gap-3 "+(full?"md:grid-cols-2":"")}>
        {["For","Against"].map((label,i)=><div key={label} className={"min-w-0 rounded-xl p-4 "+(i?"bg-orange-50/70":"bg-teal-50/70")}>
          <h4 className={"mb-2 flex items-center gap-1.5 text-sm font-semibold "+(i?"text-orange-900":"text-teal-900")}>
            {i?<Minus size={16}/>:<Plus size={16}/>}Case {label.toLowerCase()}
          </h4>
          {findings(entries.filter(e=>e.label===label))}
        </div>)}
      </div>
    </section>}
    {!brief&&<CodeSections codes={review.codes} source={source}/>}
    <details className="text-sm">
      <summary className="cursor-pointer font-medium text-teal-800">Source passages ({quotes.length})</summary>
      <p className="mt-3 text-xs leading-5 text-slate-600">{review.publisher} · {review.document} · {source.anchor.split(" · ").at(-1)}</p>
      {quotes.map(({quote,page},i)=><blockquote key={i} className="mt-3 border-l-2 border-teal-300 pl-3 leading-6 text-slate-700">
        {quote} <Citation source={source} page={page}/>
      </blockquote>)}
    </details>
  </div>;
}
