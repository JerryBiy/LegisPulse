import { useMemo, useState } from "react";
import { Link } from "react-router-dom";
import { useQuery } from "@tanstack/react-query";
import { ArrowRight, ChevronRight, Search } from "lucide-react";
import { api } from "@/api/apiClient";
import { useWorkspace } from "@/lib/WorkspaceContext";
import { getSessionDisplayName, useLegislativeSession } from "@/lib/LegislativeSessionContext";
import { useWorkflows } from "@/lib/workflows";
import { priorityBills, professionalViews, sessionOptions } from "./priorities";

function ArchiveChoices() {
  const {selected, sessions} = useWorkspace();
  const {selectedSession, setSelectedSessionId} = useLegislativeSession();
  const options = sessionOptions(sessions, selected).slice(0, 3);
  return <div>
    <div className="p-5 text-sm text-slate-600">
      <p className="mb-1 font-semibold text-slate-900">{selectedSession?.bill_count === 0
        ? "No bills cached in this session." : "No bills loaded for this session."}</p>
      <p>Check {getSessionDisplayName(selectedSession)} for updates{options.length ? " or switch to a populated archive below." : "."}</p>
      <Link className="lp-more mt-3" to="/Dashboard">Check for bills <ArrowRight size={14}/></Link>
    </div>
    {options.length > 0 && <section className="border-t border-slate-200">
      <h3 className="px-5 pb-1 pt-4 text-xs font-semibold uppercase tracking-wider text-slate-500">Switch session</h3>
      {options.map(session => <button type="button" key={session.session_id}
        onClick={() => setSelectedSessionId(session.session_id)}
        className="lp-archive-link flex w-full items-center gap-3 px-5 py-3 text-left text-sm">
        <span className="flex-1 font-medium">{getSessionDisplayName(session)}</span>
        <span className="text-xs tabular-nums text-slate-600">{Number(session.bill_count).toLocaleString("en-US")} bills</span>
        <ChevronRight className="shrink-0 text-teal-700" size={15} />
      </button>)}
    </section>}
  </div>;
}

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

export default function PriorityList() {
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
  const rows = useMemo(() => priorityBills({
    profile,sessionId:sid,state,bills:bills.data ?? empty,tracked:personal.data ?? empty,
    office:team && office.data || empty,versions:lc.data ?? noVersions,preferences:data?.enabled ? data.preferences : empty,
  }), [profile,sid,state,bills.data,personal.data,team?.id,office.data,lc.data,data?.preferences,data?.enabled]);
  const [search,setSearch] = useState("");
  const [limit,setLimit] = useState(6);
  const query = search.trim().toLowerCase();
  const matches = query ? rows.filter(({bill}) =>
    bill.bill_number.toLowerCase().includes(query.replace(/\s/g, "")) ||
    [bill.title,bill.last_action,bill.current_committee].join(" ").toLowerCase().includes(query)
  ) : rows;
  const failures = [bills, personal, office, lc].filter(source => source.isError);
  const view = professionalViews[profile];
  return <section className="lp-panel" aria-label="Bill priorities">
    <header className="lp-panel-head">
      <h2>{!team && profile === "staff" ? "Bill priorities" : view.spotlight}</h2>
      <Link className="lp-more" to="/Dashboard">All bills <ArrowRight size={14}/></Link>
    </header>
    {failures.length > 0 && <p className="bg-amber-50 px-5 py-3 text-sm text-amber-900" role="alert">
      {bills.isError ? "Bill records could not be refreshed." : "Some tracking or version information is unavailable."}{" "}
      <button className="font-semibold underline" type="button" onClick={()=>failures.forEach(source=>source.refetch())}>Retry</button>
    </p>}
    {bills.isLoading && <p className="animate-pulse p-5 text-sm text-slate-600" role="status">Loading session bills…</p>}
    {!isReady && <p className="p-5 text-sm text-slate-600">Select an available legislative session above.</p>}
    {isReady && !bills.isLoading && !bills.isError && !rows.length && <ArchiveChoices />}
    {rows.length > 0 && <>
      <div className="flex flex-wrap items-center justify-between gap-2 border-b border-slate-100 px-5 py-3">
        <label className="flex min-w-0 flex-1 items-center gap-2 text-slate-500">
          <Search size={16} aria-hidden="true"/>
          <input type="search" value={search} onChange={e=>{setSearch(e.target.value);setLimit(6);}}
            aria-label="Search session bills" placeholder="Search bills, actions or committees"
            className="min-w-0 flex-1 rounded py-1 text-sm text-slate-800 placeholder:text-slate-500"/>
        </label>
        <span className="text-xs tabular-nums text-slate-500" role="status">
          {matches.length.toLocaleString("en-US")} {query ? "matches" : "bills"}
        </span>
      </div>
      {matches.length === 0 && <p className="p-5 text-sm text-slate-600">
        No matching bills.{" "}<button onClick={()=>setSearch("")} type="button" className="lp-more">Clear search</button>
      </p>}
      <ol className="divide-y divide-slate-100">
        {matches.slice(0,limit).map(({bill,reason,changed,follows,team:shared}) => {
          const params = new URLSearchParams({bill:bill.bill_number,state,session:String(sid)});
          return <li key={bill.id || bill.bill_number}>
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
              <span className={"rounded px-2 py-1 text-xs font-medium " +
                (changed ? "bg-amber-50 text-amber-900" : "bg-slate-100 text-slate-600")}>{reason}</span>
            </Link>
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
