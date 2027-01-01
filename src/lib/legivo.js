import { useEffect, useRef } from "react";
import { currentScope, supabase } from "./supabase";
import { assembleDraft, normalizeEvidence, queryArgs, rankSources, scopeMatches, PROMPT_VERSION } from "./legivoEvidence";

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
        if(record.filters&&record.sources?.length){
          const rows=await retrieve(record.selected,record.filters);
          const byId=new Map(rows.map(row=>[row.ref,row]));
          for(const source of record.sources){
            const fresh=byId.get(source.ref);
            if(!fresh||fresh.indexed!==source.indexed||fresh.excerpt!==source.excerpt||fresh.visibility!==source.visibility)throw Error();
          }
        }
      }catch{if(!disposed)latest.current()}
    }
    const timer=setInterval(check,15000);
    window.addEventListener("focus",check);
    return ()=>{disposed=true;clearInterval(timer);window.removeEventListener("focus",check)};
  },[record]);
}

async function requestAnalysis(selected,filters,intent,question) {
  const key=currentScope();
  const {data}=await supabase.auth.getSession();
  if(!key || !data?.session || currentScope()!==key)throw Error("Access changed.");
  const response=await fetch("/api/legivo",{
    method:"POST",cache:"no-store",redirect:"error",signal:AbortSignal.timeout(35000),
    headers:{Authorization:"Bearer "+data.session.access_token,"Content-Type":"application/json"},
    body:JSON.stringify({selected,filters,intent,question,allowPublicAI:true})
  });
  if(currentScope()!==key||[401,403].includes(response.status))throw Error("Access changed.");
  if(!response.ok)return {outcome:response.status===422?"rejected":"unavailable"};
  const result=await response.json();
  if(!scopeMatches(result?.selected,selected)||!result?.entries?.length||!result.sources?.length)throw Error("Access changed.");
  return {...result,outcome:"verified"};
}

export async function prepareDraft({selected,filters,intent,question,allowAI}) {
  const start=performance.now(),key=currentScope();
  let result=null;
  if(allowAI && filters.scope==="official"){
    try{result=await requestAnalysis(selected,filters,intent,question)}
    catch(error){
      if(error.message==="Access changed.")throw error;
      result={outcome:"unavailable"};
    }
  }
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
  const draft=assembleDraft(intent,sources,result?.entries,selected.profile);
  const outcome=!sources.length?"no-evidence":result?.outcome||"extract";
  const audit={
    ...locationFields(selected),intent,outcome,tool:filters.scope,model:result?.model||null,
    prompt_version:PROMPT_VERSION,sources:sources.length,tokens:result?.tokens||0,
    elapsed_ms:Math.min(600000,Math.round(performance.now()-start)),estimate_usd:result?.estimate_usd??null
  };
  const {error}=await supabase.from("research_runs").insert(audit);
  if(error)draft.gaps.push("Run metadata could not be saved. Review access before trying again.");
  if(outcome==="unavailable")draft.gaps.push("AI is disabled, busy or unavailable. Showing retrieved passages only.");
  if(outcome==="rejected")draft.gaps.push("The response failed the evidence check. Showing retrieved passages only.");
  return {...draft,selected,sources,filters,audit,ranked,refs:sources.map(s=>s.ref)};
}
