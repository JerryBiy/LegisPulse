import { useEffect, useRef } from "react";
import { captureNotes, savedRecording } from "./legivoRecordings";
import { currentScope, supabase } from "./supabase";
import { budgetNotice } from "./aiAllowance";
import { assembleDraft, normalizeEvidence, queryArgs, rankSources, reviewDraft, scopeMatches, PROMPT_VERSION } from "./legivoEvidence";

export const locationFields = ({team_id,state,session_id}) => ({team_id:team_id||null,state,session_id});
export const dateText = date => date?new Date(date).toLocaleString():"Unknown";
export const fieldClass="mt-1.5 block w-full rounded-lg border border-slate-300 bg-white px-3 py-2 text-sm font-normal text-slate-900 focus:border-teal-700 focus:ring-1 focus:ring-teal-700";
export const actionClass="inline-flex items-center justify-center gap-2 rounded-lg bg-teal-700 px-4 py-2 text-sm font-semibold text-white hover:bg-teal-800 disabled:opacity-50";
export const linkClass="inline-flex items-center gap-1.5 text-sm font-semibold text-teal-700 hover:underline disabled:opacity-50";

export async function retrieve(selected,filters) {
  const {data,error}=await supabase.rpc("pulse_research",queryArgs(filters));
  if(error || !scopeMatches(data?.selected,selected) || !Array.isArray(data?.sources))
    throw Error("The search could not verify your workspace or session. Check your connection and retry.");
  return data.sources.map(normalizeEvidence);
}

// Do not retain a detached copy of revocable evidence across a source change.
export function useRevalidate(record,invalidate) {
  const latest=useRef(invalidate);
  latest.current=invalidate;
  useEffect(()=>{
    if(!record)return;
    let disposed=false;
    async function check(){
      try{
        if(record.saved){
          const {error,data}=await supabase.from("research_artifacts").select("id").eq("id",record.saved).limit(1);
          if(error||data?.[0]?.id!==record.saved)throw Error();
        }
        if(record.recording?.capture){
          const snapshot=await savedRecording(record.recording.capture,record.selected);
          if(snapshot.updated!==record.recording.updated||JSON.stringify(snapshot.turns)!==JSON.stringify(record.recording.turns))throw Error();
        }
        if(record.filters&&record.sources?.length&&(!record.recording||record.backing)){
          // Live PDFs are bound to the visible archive bill. Verify that
          // original access record, instead of comparing it to a PDF excerpt.
          const rows=await retrieve(record.selected,record.backing?.filters||record.filters);
          const byId=new Map(rows.map(row=>[row.ref,row]));
          for(const source of record.backing?[record.backing.source]:record.sources){
            const fresh=byId.get(source.ref);
            if(!fresh||fresh.indexed!==source.indexed||fresh.excerpt!==source.excerpt||
               fresh.url!==source.url||fresh.visibility!==source.visibility)throw Error();
          }
        }
      }catch{if(!disposed)latest.current()}
    }
    const timer=setInterval(check,15000);
    window.addEventListener("focus",check);
    return ()=>{disposed=true;clearInterval(timer);window.removeEventListener("focus",check)};
  },[record]);
}

async function requestAnalysis(selected,filters,intent,question,allowAI) {
  const key=currentScope();
  const {data}=await supabase.auth.getSession();
  if(!key || !data?.session || currentScope()!==key)throw Error("Access changed.");
  const response=await fetch("/api/legivo",{
    method:"POST",cache:"no-store",redirect:"error",signal:AbortSignal.timeout(90000),
    headers:{Authorization:"Bearer "+data.session.access_token,"Content-Type":"application/json"},
    body:JSON.stringify({selected,filters,intent,question:allowAI?question:"",allowPublicAI:allowAI})
  });
  if(currentScope()!==key||[401,403].includes(response.status))throw Error("Access changed.");
  if(!response.ok){
    const failure=await response.json().catch(()=>null);
    if(response.status===402&&failure?.error==="monthly_ai_limit")
      return {outcome:"unavailable",issue:"budget"};
    const reason=failure?.reason;
    return {outcome:response.status===422?"rejected":"unavailable",reason:response.status===429?"limited":reason};
  }
  const result=await response.json();
  if(!scopeMatches(result?.selected,selected)||!result?.entries?.length||!result.sources?.length)throw Error("Access changed.");
  const outcome=!allowAI?"extract":result.entries.some(e=>!e.extract)?"verified":
    result.review?.issue==="rejected"?"rejected":"unavailable";
  return {...result,outcome};
}

export async function prepareDraft({selected,filters,intent,question,allowAI}) {
  const start=performance.now(),key=currentScope();
  let result=null;
  const meeting=intent==="meeting";
  const billReview=["research","brief"].includes(intent)&&!!filters.bill&&!filters.meeting&&!filters.query.trim()&&filters.scope==="official";
  if(meeting&&filters.scope==="workspace"&&/^capture:[0-9a-f-]{36}$/i.test(filters.meeting)){
    result=await captureNotes(filters,selected);
  }else if((allowAI||billReview||meeting) && filters.scope==="official"){
    try{
      result=await requestAnalysis(selected,filters,intent,question,allowAI);
      // A direct 402 has no passages. Get the same public evidence once, with AI off.
      if(allowAI&&result.issue==="budget"&&!result.entries&&(billReview||meeting)){
        const free=await requestAnalysis(selected,filters,intent,question,false);
        result={...free,outcome:"unavailable",issue:"budget"};
      }
    }
    catch(error){
      if(error.message==="Access changed.")throw error;
      result={outcome:"unavailable",issue:result?.issue};
    }
  }
  const budget=result?.issue==="budget"||result?.review?.issue==="budget";
  if(meeting&&!result?.recording&&budget)throw Error(budgetNotice+" Try Get notes for free.");
  if(meeting&&!result?.recording)throw Error(result?.reason==="limited"?"Too many requests. Try again in a minute.":
    "I couldn’t verify this transcript in the selected session. Try another meeting or retry shortly.");
  let sources=result?.sources||await retrieve(selected,filters);
  let ranked=false;
  if(!result?.entries&&sources.length>1){
    const {data}=await supabase.rpc("workflow_center",{p_action:"preferences",p_body:{}});
    if(data?.enabled&&Array.isArray(data.preferences)){
      const sorted=rankSources(sources,data.preferences);
      ranked=sorted.some((s,i)=>s!==sources[i]);
      sources=sorted;
    }
  }
  if(currentScope()!==key)throw Error("Access changed.");
  const versions=sources.filter(s=>s.kind==="version"&&s.anchor?.startsWith("text")&&s.excerpt);
  const missing=billReview&&!result?.review&&!versions.length;
  const topic=intent==="research"&&filters.scope==="official"&&!filters.bill&&!filters.version&&sources.length;
  let draft;
  if(result?.review){
    // Account usage belongs in the interface, never in a saved or downloaded draft.
    draft=reviewDraft(budget?{...result,review:{...result.review,issue:null,requestedAI:false}}:result);
  }
  else if(missing||topic)draft={text:"",gaps:[]};
  else if(["research","brief"].includes(intent)&&filters.scope!=="official"&&sources.length){
    const rows=sources.filter(s=>s.excerpt);
    draft={text:rows.length?["Workspace search · Source excerpts",...rows.map(s=>
      [s.title,s.version,s.issued,s.anchor,s.excerpt.slice(0,1200),s.ref].filter(Boolean).join("\n"))].join("\n\n"):"",gaps:[]};
  }else if(billReview){
    // Offline mode may have several indexed excerpts. Keep versions separate
    // and do not present the newest matching fragment as the entire bill.
    const limit="Full bill text is unavailable. These are archived excerpts only.";
    draft={text:[limit,...versions.map(s=>[s.title,s.version,s.issued,s.anchor,s.excerpt,s.ref].filter(Boolean).join("\n"))].join("\n\n"),gaps:[]};
  }else draft=assembleDraft(intent,sources,result?.entries,selected.profile);
  const outcome=!sources.length?"no-evidence":!allowAI?"extract":result?.outcome||"extract";
  const audit={
    ...locationFields(selected),intent,outcome,tool:filters.scope,model:result?.model||null,
    prompt_version:PROMPT_VERSION,sources:sources.length,tokens:result?.tokens||0,
    elapsed_ms:Math.min(600000,Math.round(performance.now()-start)),estimate_usd:result?.estimate_usd??null
  };
  const {error}=await supabase.from("research_runs").insert(audit);
  if(error)draft.gaps.push("Run metadata could not be saved. Review access before trying again.");
  if(budget)draft.gaps.push(budgetNotice+(draft.text?" Showing free "+(meeting?"transcript excerpts.":"source material."):""));
  if(missing){
    draft.gaps.push(result?.reason==="limited"?"Too many requests. Try again in a minute.":filters.version?
      "I couldn't verify that version. Check its document number or clear the version filter.":
      !sources.length?"I couldn't find that bill in this Georgia session. Check the bill number or switch sessions.":
      "I found the bill listing, but couldn't read its text. Open the official record below or try again shortly.");
  }else if(!result?.review&&!billReview){
    if(outcome==="unavailable"&&!budget)draft.gaps.push("AI is unavailable. Showing source passages only.");
    if(outcome==="rejected")draft.gaps.push("The answer could not be verified. Showing source passages only.");
  }
  return {...draft,selected,sources,filters,audit,ranked,review:result?.review,backing:result?.backing,refs:meeting&&!result?.backing?[]:sources.map(s=>s.ref)};
}
