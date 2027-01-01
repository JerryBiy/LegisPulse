import { RefreshCw } from "lucide-react";
import { sourceLabel } from "@/services/legiscan";
import { useLegislativeSession } from "@/lib/LegislativeSessionContext";
import { Button } from "@/components/ui/button";

export default function BillSyncButton({onSyncComplete=()=>{},disabled=false}) {
  const {selectedSession,isSyncingAllSessions,syncAllSessions,billSyncPaused,
    billSource, allSessionSyncError} = useLegislativeSession();
  async function refresh() {
    try {
      const result = await syncAllSessions();
      if (!result?.stale) onSyncComplete();
    } catch {
      // The session query exposes retryable errors to the shell and this view.
    }
  }
  return <div className="max-w-sm space-y-2 text-sm">
    <Button onClick={refresh} disabled={disabled || isSyncingAllSessions || billSyncPaused || !selectedSession}
      className="w-full gap-2 rounded-lg bg-slate-900 hover:bg-slate-700">
      <RefreshCw size={16} className={isSyncingAllSessions ? "animate-spin" : ""}/>
      {isSyncingAllSessions ? "Checking Georgia…" : "Refresh selected session"}
    </Button>
    {billSyncPaused ? <p role="status" className="text-amber-900">Offline. Refresh will resume when connected.</p> :
      allSessionSyncError ? <p role="alert" className="text-amber-900">Refresh incomplete. Stored bills remain available. {allSessionSyncError.message}</p> :
      billSource?.stale ? <p role="status" className="text-amber-900">{billSource.reason === "unpublished"
        ? "Georgia has not published this session yet."
        : "The source is out of date. Showing stored bills."}</p> :
      billSource && <p role="status" className="text-slate-600">{sourceLabel(billSource.source)} · {billSource.total.toLocaleString()} bills · {billSource.updated.toLocaleString()} updated</p>}
    {billSource?.archiveOnly > 0 && !billSource.stale && <p className="text-xs text-amber-900">
      {billSource.archiveOnly.toLocaleString()} {billSource.archiveOnly === 1 ? "bill is" : "bills are"} available only in the stored archive.
    </p>}
  </div>;
}
