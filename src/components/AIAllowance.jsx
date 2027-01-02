import { useQuery } from "@tanstack/react-query";
import { Link } from "react-router-dom";
import { useWorkspace } from "@/lib/WorkspaceContext";
import { supabase } from "@/lib/supabase";
import { allowanceSummary } from "@/lib/aiAllowance";

export function useAIAllowance(){
  const {principal}=useWorkspace();
  return useQuery({
    queryKey:["ai-monthly-usage",principal],
    enabled:!!principal,
    queryFn:async()=>{
      const {data,error}=await supabase.rpc("ai_monthly_usage");
      if(error)throw error;
      return allowanceSummary(data);
    },
    retry:false,refetchOnMount:"always",refetchOnWindowFocus:"always",
    refetchInterval:query=>query.state.data?.pending?10000:60000
  });
}

export function AllowanceBalance({balance}){
  if(!balance)return null;
  return <p role="status" className={"px-1 text-xs leading-5 "+(balance.paused?"text-amber-900":"text-slate-600")}>
    <Link to="/Settings" className="font-semibold hover:underline">Monthly AI · {balance.remaining} left</Link>
    {balance.pending&&" · "+balance.pending+" pending"} · Resets {balance.renewal} UTC
    {balance.paused&&" · Paid AI is paused. Sources only and Get notes are free."}
  </p>;
}

export default function AIAllowance(){
  const {data:balance}=useAIAllowance();
  if(!balance)return null;
  return <section aria-label="Monthly AI allowance" className="space-y-3 rounded-xl border border-slate-200 bg-white p-6 text-sm text-slate-700 shadow-sm">
    <div className="flex flex-wrap items-center justify-between gap-2">
      <h2 className="text-lg font-semibold text-slate-900">Monthly AI allowance</h2>
      <span className="font-semibold text-teal-800">{balance.remaining} left</span>
    </div>
    <progress aria-label="AI allowance used or pending" className="block h-2 w-full accent-teal-700" max={1} value={balance.fraction}/>
    <p>{balance.used} used of {balance.limit}{balance.pending&&" · "+balance.pending+" pending"} · Resets {balance.renewal} UTC</p>
    <p>Paid analysis and audio transcription share this allowance across all your workspaces.
      {balance.paused?" Paid AI is paused.":" Paid AI pauses at the limit."} Sources only and Get notes stay free.</p>
  </section>;
}
