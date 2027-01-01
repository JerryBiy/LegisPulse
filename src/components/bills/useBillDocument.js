import { useMemo } from "react";
import { useQueries, useQuery } from "@tanstack/react-query";
import { useLegislativeSession } from "@/lib/LegislativeSessionContext";
import { billSourceLink, fetchBillPDFLink, officialBillLink, selectBillPreviews, withBillDetails } from "@/services/legiscan";

export function billDocumentQuery(bill,state,sid) {
  return {
    queryKey:["georgiaBillDocument",state,sid,bill?.bill_number,bill?.legiscan_id],
    queryFn:()=>fetchBillPDFLink(bill,sid),
    staleTime:5*60000,
    retry:false,
  };
}

function combineDocuments(results) {
  return {
    details:results.flatMap(q=>q.data?.detail ? [q.data.detail] : []),
    loading:results.some(q=>q.isLoading),
    failed:results.some(q=>q.isError || q.isPaused),
  };
}

export function useBillPreviews(rows, numbers, selectedNumber = "") {
  const {state,selectedSessionId:sid,isReady} = useLegislativeSession();
  const targets = isReady && (numbers.length || selectedNumber)
    ? selectBillPreviews(rows,numbers,selectedNumber,sid) : [];
  const {details,loading,failed} = useQueries({
    queries:targets.map(bill=>billDocumentQuery(bill,state,sid)),
    combine:combineDocuments,
  });
  const records = useMemo(()=>{
    if (!details.length) return rows;
    const byId = new Map(details.map(detail=>[String(detail.legiscan_id),detail]));
    return rows.map(row=>withBillDetails(row,byId.get(String(row.legiscan_id))));
  },[rows,details]);
  return {records,loading,failed};
}

// An old cached PDF can belong to a superseded version. Recheck the
// document list on open without writing provisional links into user data.
export function useBillDocument(bill, open = true) {
  const {state,selectedSessionId:sid} = useLegislativeSession();
  const matches = bill && (!bill.state || bill.state===state) &&
    (!bill.session_id || Number(bill.session_id)===sid);
  const source = useQuery({
    ...billDocumentQuery(bill,state,sid),
    enabled:Boolean(matches && open && sid && (bill.legiscan_id || (bill.bill_number && !bill.pdf_url))),
  });
  const detail = matches && source.data?.detail;
  const record = useMemo(()=>withBillDetails(bill,detail),[bill,detail]);
  const page = officialBillLink(record?.url || record?.state_link);
  const link = source.data?.pdfLink || billSourceLink(bill);
  const label = source.isLoading ? "Checking document…" :
    !link ? "Document unavailable" :
    source.data?.isPdf ? "View PDF" :
    link===page ? "Official record" : "Saved document";
  return {
    record,
    provenance:detail?.source,
    link:matches ? link : null, label, loading:source.isLoading,
    failed:source.isError || source.isPaused, retry:source.refetch,
  };
}
