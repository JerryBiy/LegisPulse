import { useEffect, useState } from "react";
import { useNavigate } from "react-router-dom";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { ArrowRight } from "lucide-react";
import { useWorkspace } from "@/lib/WorkspaceContext";
import { useLegislativeSession } from "@/lib/LegislativeSessionContext";
import { supabase } from "@/lib/supabase";
import { sessionCaption, sessionOptions } from "@/components/experience/priorities";
import { billLabel } from "@/lib/legivoEvidence";

export function GeorgiaAvailability({error,section}) {
  const {selected,sessions}=useWorkspace();
  const {selectedSession,setSelectedSessionId}=useLegislativeSession();
  const queryClient=useQueryClient();
  const latest=sessionOptions(sessions,selected)[0];
  const missing=error?.message?.includes("No exact legis.ga.gov session");
  return <div role="status" className="flex flex-wrap items-center gap-2">
    <span>{missing?"Georgia’s directory has no match for "+sessionCaption(selectedSession)+" yet.":section+" could not be loaded for "+sessionCaption(selectedSession)+"."}</span>
    {missing && latest?<button type="button" className="font-semibold underline" onClick={()=>setSelectedSessionId(latest.session_id)}>
      Switch to {sessionCaption(latest)}
    </button>:<button className="font-semibold underline" type="button"
      onClick={()=>queryClient.invalidateQueries({queryKey:["legisGaSessionMapping",selected.state,selected.session_id]})}>Retry</button>}
  </div>;
}

// Bill numbers repeat. Only offer an explicit switch, never mix sessions in a result.
export default function SessionChoices({number = "", intent = ""}) {
  const {selected, sessions} = useWorkspace();
  const {selectedSession, setSelectedSessionId} = useLegislativeSession();
  const navigate = useNavigate();
  const specialOnly=/\dEX$/.test(number);
  const storedNumber=specialOnly ? number.slice(0,-2) : number;
  const [lookup, setLookup] = useState("");
  useEffect(() => {
    const timer = setTimeout(() => setLookup(number), 300);
    return () => clearTimeout(timer);
  }, [number]);
  const matches = useQuery({
    queryKey: ["billSessions", selected.state, number],
    enabled: !!number && lookup === number,
    queryFn: async ({signal}) => {
      const {data,error} = await supabase.from("legislative_bill_cache")
        .select("session_id,payload->>title").eq("state",selected.state).eq("bill_number",storedNumber)
        .limit(60).abortSignal(signal);
      if (error) throw error;
      return data;
    }, staleTime: 300000, retry: false
  });
  const results = new Map(matches.data?.map(row => [Number(row.session_id), row.title]));
  const options = sessionOptions(sessions, selected).filter(row=>(!specialOnly || (row.special ?? row.is_special)) && (!number || results.has(Number(row.session_id)))).slice(0,3);
  function open(session) {
    const params = new URLSearchParams({sessionId:String(session.session_id),state:selected.state});
    if (number) params.set("bill",storedNumber);
    if (intent) params.set("intent",intent);
    if (intent || number) navigate((intent ? "/Legivo?" : "/Dashboard?") + params);
    setSelectedSessionId(session.session_id);
  }
  return <div className="rounded-xl bg-slate-50 p-4 text-sm text-slate-700">
    <p className="font-medium text-slate-900" role="status">
      {number ? billLabel(number)+" isn’t listed in "+sessionCaption(selectedSession)+"." :
        "No bills loaded for "+sessionCaption(selectedSession)+" yet."}
    </p>
    {number && matches.isFetching && <p className="mt-1 text-xs">Looking in other Georgia sessions…</p>}
    {number && matches.isSuccess && !options.length && <p className="mt-1 text-xs">No matching number in other available sessions. Check the number or try a topic.</p>}
    {number && matches.isError && <button type="button" className="mt-1 underline" onClick={()=>matches.refetch()}>Retry session lookup</button>}
    {options.length > 0 && <>
      <p className="mt-1 text-xs">{number ? "This number appears in other sessions. Choose by title to switch." : "Switch to a session with bills"}</p>
      <div className="mt-2 divide-y divide-slate-200 rounded-lg border border-slate-200 bg-white">
        {options.map(s => <button type="button" key={s.session_id} onClick={()=>open(s)}
          className="flex w-full items-center gap-3 rounded-lg px-3 py-2 text-left hover:bg-teal-50">
          <span className="min-w-0 flex-1">
            <span className="font-semibold text-teal-800">{sessionCaption(s)}</span>
            {number && <span className="mt-0.5 line-clamp-2 text-xs">{results.get(Number(s.session_id)) || billLabel(number)}</span>}
          </span>
          {!number && <span className="text-xs">{s.bill_count.toLocaleString("en-US")} bills</span>}
          <ArrowRight size={15} aria-hidden="true" className="shrink-0 text-teal-700"/>
        </button>)}
      </div>
    </>}
  </div>;
}
