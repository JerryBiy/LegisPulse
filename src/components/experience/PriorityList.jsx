import { useMemo, useState } from "react";
import { Link } from "react-router-dom";
import { useQuery } from "@tanstack/react-query";
import { ArrowRight, Search } from "lucide-react";
import { api } from "@/api/apiClient";
import { useWorkspace } from "@/lib/WorkspaceContext";
import { useLegislativeSession } from "@/lib/LegislativeSessionContext";
import { useWorkflows } from "@/lib/workflows";
import SessionChoices from "@/components/legislative/SessionChoices";
import { billSearch } from "@/lib/billSearch";
import { priorityBills, professionalViews } from "./priorities";


const empty = [];
const noVersions = {};

function ArchiveDate() {
  const {state, selectedSessionId} = useLegislativeSession();
  const source = useQuery({
    queryKey:["session-directory",state],
    queryFn:()=>api.entities.BillSessionSyncState.list(state),
    staleTime:60000, refetchInterval:300000,
  });
  const snapshot = source.data?.find(row=>Number(row.session_id) === selectedSessionId);
  const updated = Date.parse(snapshot?.last_synced_at || "");
  return <p className="border-t border-slate-100 px-5 py-3 text-xs leading-relaxed text-slate-600">
    {source.isLoading ? "Checking archive date…" : !updated ? "Shared archive date unavailable." :
      "Shared archive updated "+new Date(updated).toLocaleString()+"."}
    {source.isError && <button type="button" className="ml-1 underline" onClick={()=>source.refetch()}>Retry archive check</button>}
    {updated && Date.now()-updated > 86400000 ? " Verify recent actions in the bill record." : null}
  </p>;
}

export default function PriorityList({activity=false}) {
  const {selected:{profile}, team} = useWorkspace();
  const {state, selectedSessionId:sid, isReady} = useLegislativeSession();
  const {data} = useWorkflows();
  const bills = useQuery({
    queryKey:["bills",state,sid],
    queryFn: () => api.entities.Bill.list(sid,undefined,state), enabled:isReady,
  });
  const personal = useQuery({
    queryKey:["trackedBills",state,sid],
    queryFn: () => api.entities.TrackedBill.getNumbers(sid,state), enabled:isReady,
  });
  const office = useQuery({
    queryKey:["teamBills",team?.id,state,sid],
    queryFn: () => api.entities.Team.getBillNumbers(team.id,sid,state), enabled:isReady && Boolean(team),
    staleTime:15000, refetchInterval:60000,
  });
  const lc = useQuery({
    queryKey:["lcTracking",state,sid],
    queryFn: () => api.LcTracking.getAll(sid,state), enabled:isReady, staleTime:30000,
  });
  const priorities = useMemo(() => priorityBills({
    profile,sessionId:sid,state,bills:bills.data ?? empty,tracked:personal.data ?? empty,
    office:team && office.data || empty,versions:lc.data ?? noVersions,preferences:data?.enabled ? data.preferences : empty,
  }), [profile,sid,state,bills.data,personal.data,team?.id,office.data,lc.data,data?.preferences,data?.enabled]);
  const rows = useMemo(()=>activity?[...priorities].sort((a,b)=>
    Number(b.follows||b.team)-Number(a.follows||a.team) ||
    String(b.bill.last_action_date||"").localeCompare(String(a.bill.last_action_date||""))):priorities,[activity,priorities]);
  const [search,setSearch] = useState("");
  const [limit,setLimit] = useState(6);
  const query = search.trim().toLowerCase();
  const lookup = billSearch(query);
  const matches = query ? rows.filter(({bill}) => lookup.score(bill,true)>0) : rows;
  const failures = [bills, personal, office, lc].filter(source => source.isError);
  const view = professionalViews[profile];
  return <section className="lp-panel" aria-label="Bill priorities">
    <header className="lp-panel-head">
      <h2>{activity?"Georgia bill activity":!team && profile === "staff" ? "Bill priorities" : view.spotlight}</h2>
      <Link className="lp-more" to="/Dashboard">All bills <ArrowRight size={14}/></Link>
    </header>
    {failures.length > 0 && <p className="bg-amber-50 px-5 py-3 text-sm text-amber-900" role="alert">
      {bills.isError ? "Bill records could not be refreshed." : "Some tracking or version information is unavailable."}{" "}
      <button className="font-semibold underline" type="button" onClick={()=>failures.forEach(source=>source.refetch())}>Retry</button>
    </p>}
    {bills.isLoading && <p className="animate-pulse p-5 text-sm text-slate-600" role="status">Loading session bills…</p>}
    {!isReady && <p className="p-5 text-sm text-slate-600">Select an available legislative session above.</p>}
    {isReady && !bills.isLoading && !bills.isError && !rows.length && <div className="space-y-3 p-4">
      <input type="search" value={search} onChange={e=>setSearch(e.target.value)} aria-label="Search session bills" placeholder="Find a bill by number across sessions" className="w-full rounded-lg border border-slate-300 p-2 text-sm"/>
      <SessionChoices number={lookup.number||""} />
      <Link className="lp-more mt-3" to="/Dashboard">Check for updates <ArrowRight size={14}/></Link>
    </div>}
    {rows.length > 0 && <>
      <div className="flex flex-wrap items-center justify-between gap-2 border-b border-slate-100 px-5 py-3">
        <label className="flex min-w-0 flex-1 items-center gap-2 text-slate-500">
          <Search size={16} aria-hidden="true"/>
          <input type="search" value={search} onChange={e=>{setSearch(e.target.value);setLimit(6);}}
            aria-label="Search session bills" placeholder="Bill number, topic or committee"
            className="min-w-0 flex-1 rounded py-1 text-sm text-slate-800 placeholder:text-slate-500"/>
        </label>
        <span className="text-xs tabular-nums text-slate-500" role="status">
          {matches.length.toLocaleString("en-US")} {query ? matches.length===1?"match":"matches" : matches.length===1?"bill":"bills"}
        </span>
      </div>
      {!matches.length && lookup.number && <div className="p-4"><SessionChoices number={lookup.number}/></div>}
      {matches.length === 0 && !lookup.number && <p className="p-5 text-sm text-slate-600">
        No matching bills.{" "}<button onClick={()=>setSearch("")} type="button" className="lp-more">Clear search</button>
      </p>}
      <ol className="divide-y divide-slate-100">
        {matches.slice(0,limit).map(({bill,reason,changed,follows,team:shared}) => {
          const params = new URLSearchParams({bill:bill.bill_number,state,session:String(sid)});
          return <li className="relative" key={bill.id || bill.bill_number}>
            <Link className="lp-bill-link" to={"/Dashboard?"+params}>
              <span className="text-sm font-semibold tabular-nums text-teal-800">
                {bill.bill_number.replace(/^([HS][BR])(\d)/,"$1 $2")}
              </span>
              <span className="lp-bill-details min-w-0">
                <span className="line-clamp-2 break-words text-sm font-medium leading-snug text-slate-900">
                  {bill.title || "Title unavailable"}
                </span>
                <span className="mt-1 block truncate text-xs text-slate-600">
                  {bill.last_action_date && String(bill.last_action_date).slice(0,10)+" · "}
                  {bill.last_action || "Action unavailable"}
                </span>
                {(follows || shared || changed) && <span className="mt-1 block text-xs font-medium text-teal-700">
                  {[follows && "Personal", shared && "Office", changed && "LC number changed"].filter(Boolean).join(" · ")}
                </span>}
              </span>
              <span className={"lp-bill-reason rounded px-2 py-1 text-xs font-medium " +
                (changed ? "bg-amber-50 text-amber-900" : "bg-slate-100 text-slate-600")}>{reason}</span>
            </Link>
            <Link className="lp-bill-summary lp-more" aria-label={"Summarize "+bill.bill_number} to={"/Legivo?intent=research&"+params}>Summarize</Link>
          </li>;
        })}
      </ol>
      {matches.length > limit && <footer className="flex flex-wrap items-center justify-between gap-3 border-t border-slate-200 px-5 py-3">
        <button type="button" className="lp-more" onClick={()=>setLimit(limit+6)}>Show more</button>
        <Link className="lp-more" to="/TrackedBills">Tracked bills <ArrowRight size={14}/></Link>
      </footer>}
      <ArchiveDate />
    </>}
  </section>;
}
