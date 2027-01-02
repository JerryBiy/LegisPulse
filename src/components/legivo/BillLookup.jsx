import { useMemo, useState } from "react";
import { useQuery } from "@tanstack/react-query";
import { ArrowRight } from "lucide-react";
import { api } from "@/api/apiClient";
import { billLabel } from "@/lib/legivoEvidence";
import { searchBillRows } from "@/lib/billSearch";
import { useLegislativeSession } from "@/lib/LegislativeSessionContext";
import SessionChoices from "@/components/legislative/SessionChoices";

export function useBillCatalog(active,question) {
  const {selectedSession, selectedSessionId:sid, state} = useLegislativeSession();
  return useQuery({
    queryKey:["bills",state,sid],
    queryFn:()=>api.entities.Bill.list(sid,undefined,state),
    enabled:active && !!sid && (question.trim().length >= 2 || selectedSession?.bill_count === 0),
    staleTime:300000, retry:1
  });
}

export default function BillLookup({bills, number, question, intent, choose, reset}) {
  const [limit, setLimit] = useState(5);
  const query = number || question.trim();
  const rows = useMemo(()=>query.length >= 2 && bills.data ?
    searchBillRows(bills.data, query, limit+1) : [],[query,bills.data,limit]);
  if (bills.isError) return <p className="text-sm text-slate-600">Bill suggestions unavailable. Enter a bill number or{" "}
    <button type="button" className="underline" onClick={()=>bills.refetch()}>retry</button>.</p>;
  if (bills.isLoading) return <p className="text-sm text-slate-500" role="status">Finding bills…</p>;
  if (bills.data && ((!bills.data.length && !number) || (number && !rows.length)))
    return <SessionChoices number={number} intent={intent}/>;
  if (query.length < 2) return null;
  if (!rows.length) return <p role="status" className="text-sm text-slate-600">No matching titles here. Try fewer words, a bill number or another Georgia session.</p>;
  if (number) return <div className="flex items-start gap-3 rounded-lg bg-teal-50 p-3 text-sm text-teal-950">
    <div className="min-w-0 flex-1"><strong>{billLabel(number)}</strong>
      <span className="mt-1 line-clamp-2">{rows[0].title}</span></div>
    <button type="button" className="font-medium text-teal-800 hover:underline" onClick={reset}>Change bill</button>
  </div>;
  return <div role="group" aria-label="Matching bills" className="divide-y divide-slate-100 rounded-xl border border-slate-200">
    {rows.slice(0,limit).map(bill=><button key={bill.bill_number} type="button" data-bill-choice={bill.bill_number}
      className="flex w-full items-center gap-2 px-3 py-2.5 text-left text-sm hover:bg-teal-50"
      onClick={()=>choose(bill.bill_number)}>
      <span className="min-w-0 flex-1"><strong className="text-teal-800">{billLabel(bill.bill_number)}</strong>
        <span className="ml-2 text-xs text-slate-600">{bill.last_action_date?.slice(0,10)}</span>
        <span className="line-clamp-2">{bill.title}</span></span>
      <ArrowRight size={15} className="shrink-0 text-teal-700"/>
    </button>)}
    {rows.length>limit&&<button type="button" className="w-full p-2 text-sm font-medium text-teal-800" onClick={()=>setLimit(limit+10)}>Show more bills</button>}
  </div>;
}
