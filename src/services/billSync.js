import { currentScope } from "@/lib/supabase";
import { api } from "@/api/apiClient";
import { fetchGAMaster } from "@/services/legiscan";

const pendingSyncs = new Map();
const numberKey = value => String(value || "").toUpperCase().replace(/\s+/g,"");

function requireScope(key) {
  if (!key || key !== currentScope()) throw Error("Workspace changed. Start a fresh sync.");
}

// Compare the columns actually persisted by sync_session_bills. Existing
// tracking, documents and private annotations keep their original identity.
export function changedBillRows(records, stored, session) {
  const byNumber = new Map(stored.map(bill=>[numberKey(bill.bill_number),bill]));
  const changed = [];
  for (const bill of records) {
    if (bill.archiveOnly === true) continue;
    const existing = byNumber.get(numberKey(bill.bill_number));
    const title = bill.session_name || session.session_title || session.session_name || null;
    const names = bill.sponsors?.length ? bill.sponsors : existing?.sponsors || [];
    const normalized = {
      state:"GA", session_id:Number(session.session_id), session:title, session_name:title,
      session_year:Number(bill.session_year || session.year_start) || null,
      legiscan_id:String(existing?.legiscan_id || bill.legiscan_id),
      bill_number:numberKey(bill.bill_number), title:bill.title, chamber:bill.chamber, bill_type:bill.bill_type,
      sponsor:names[0] || bill.sponsor || existing?.sponsor || "Unknown",
      sponsor_party:bill.sponsor_party || (names[0] === existing?.sponsor ? existing?.sponsor_party : null) || null,
      sponsors:names, co_sponsors:bill.sponsors?.length ? bill.co_sponsors || names.slice(1) : existing?.co_sponsors || [],
      status:bill.status, last_action:bill.last_action || null, last_action_date:bill.last_action_date || null,
      current_committee:bill.current_committee || existing?.current_committee || null, url:bill.url || existing?.url || null,
    };
    if (!existing || Object.entries(normalized).some(([key,value]) =>
      Array.isArray(value) ? JSON.stringify(value)!==JSON.stringify(existing[key] || []) :
        String(value ?? "") !== String(existing[key] ?? "")
    )) changed.push(normalized);
  }
  return changed;
}

async function runSessionSync(options,scope) {
  const {sessionId,session,state="GA",onPhase,onProgress,onMasterSaved} = options;
  const sid = Number(sessionId);
  if (state !== "GA" || !Number.isSafeInteger(sid) || sid < 1 ||
      (session?.state && session.state !== state) || (session && Number(session.session_id)!==sid)) {
    throw Error("Choose a valid Georgia session before refreshing.");
  }
  requireScope(scope);
  onPhase?.("bills");
  try {
    const snapshot = await fetchGAMaster(sid,options.ifHash);
    requireScope(scope);
    const datasetHash = snapshot.session?.dataset_hash || null;
    if (snapshot.unchanged && datasetHash && options.ifHash === datasetHash) {
      return {unchanged:true,updated:0,total:snapshot.session.bill_count,source:snapshot.source,
        stale:false,checkedAt:snapshot.checkedAt,archiveOnly:snapshot.archiveOnly || 0,datasetHash};
    }
    const total = snapshot.records.length;
    const archiveOnly = Number.isSafeInteger(snapshot.archiveOnly) ? snapshot.archiveOnly :
      snapshot.records.filter(row => row.archiveOnly === true).length;
    const checkedAt = Number.isFinite(Date.parse(snapshot.checkedAt)) ? snapshot.checkedAt : null;
    const source = snapshot.source || (snapshot.stale ? "archive" : "georgia");
    const stale = snapshot.stale === true || source === "archive" || !checkedAt;
    const saved = await api.entities.Bill.list(sid,undefined,state);
    requireScope(scope);
    // No downgrade or destructive replace when Georgia is unavailable.
    const delta = stale ? [] : changedBillRows(snapshot.records,saved,session || snapshot.session);
    const bills = delta.length ? await api.entities.Bill.replaceAll(delta,sid,state) : saved;
    requireScope(scope);
    onProgress?.(total,total);
    onMasterSaved?.(bills);
    return {bills,total,updated:delta.length,checkedAt,stale,source,archiveOnly,datasetHash,reason:snapshot.reason || null};
  } finally {
    onPhase?.(null);
  }
}

export function syncBillsForSession(options) {
  const scope = currentScope();
  const key = JSON.stringify([scope,options.state || "GA",Number(options.sessionId),options.ifHash || null]);
  if (pendingSyncs.has(key)) return pendingSyncs.get(key);
  const task = runSessionSync(options,scope).finally(()=>pendingSyncs.delete(key));
  pendingSyncs.set(key,task);
  return task;
}

// Compatibility entry point. Only selected or explicitly current sessions
// participate. Archived sessions can always be refreshed individually.
export async function syncAllBillSessions({
  sessions, state = "GA", selectedSessionId = null,
  onPlan = (..._args)=>{}, onSessionStart = (..._args)=>{},
  onSessionComplete = (..._args)=>{}, onMasterSaved = (..._args)=>{},
}) {
  const scope = currentScope();
  const active = sessions.filter(s=>selectedSessionId != null ?
    Number(s.session_id) === Number(selectedSessionId) : s.prior === false);
  const skipped = sessions.filter(s=>!active.includes(s));
  onPlan({total:active.length,skipped});
  const results = [];
  for (const session of active) {
    requireScope(scope);
    onSessionStart(session);
    try {
      const result = await syncBillsForSession({session,sessionId:session.session_id,state});
      requireScope(scope);
      onMasterSaved(session,result.bills);
      results.push({session,result,error:null});
    } catch (error) {
      requireScope(scope);
      results.push({session,result:null,error});
    }
    onSessionComplete(session,results.at(-1),results.length,active.length);
  }
  return {
    results,skipped,failures:results.filter(entry=>entry.error || entry.result?.stale),
    totalBills:results.reduce((sum,entry)=>sum+(entry.result?.total || 0),0),
    checkedSessions:active.length,completedAt:new Date().toISOString(),
  };
}
