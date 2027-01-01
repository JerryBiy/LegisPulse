import { useWorkspace } from "@/lib/WorkspaceContext";
import {
  createContext,
  useCallback,
  useContext,
  useMemo,
} from "react";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { syncBillsForSession } from "@/services/billSync";
import { useAuth } from "@/lib/AuthContext";

const LegislativeSessionContext = createContext(null);
const STATE = "GA";
const interval = 5 * 60 * 1000;

export function LegislativeSessionProvider({ children }) {
  const queryClient = useQueryClient();
  const { user } = useAuth();
  const { selected, sessions, change } = useWorkspace();
  const selectedSessionId = selected.session_id;
  const selectedSession = sessions.find(session=>session.session_id === selectedSessionId) || null;
  const {data:check,error:allSessionSyncError,isFetching:isSyncingAllSessions,isPaused,
    refetch:refetchSession} = useQuery({
    queryKey: ["georgiaMaster",user?.id,selected.team_id,STATE,selectedSessionId],
    enabled: Boolean(user?.id && selectedSession) && import.meta.env.VITE_GEORGIA_AUTO_SYNC !== "false",
    staleTime: interval,
    refetchInterval: interval,
    refetchIntervalInBackground:false,
    refetchOnReconnect:true,
    refetchOnWindowFocus:true,
    retry:false,
    queryFn:async ({signal,queryKey:syncKey})=>{
      const queryKey = ["bills",STATE,selectedSessionId];
      const previous = /** @type {{stale:boolean,total:number,datasetHash?:string}|undefined} */ (queryClient.getQueryData(syncKey));
      const loaded = queryClient.getQueryData(queryKey);
      const ifHash = !previous?.stale && Array.isArray(loaded) && loaded.length>=previous?.total
        ? previous?.datasetHash : null;
      const {bills,...snapshot} = await syncBillsForSession({
        sessionId:selectedSessionId, session:selectedSession, state:STATE,ifHash,
      });
      if (signal.aborted) throw Error("Workspace changed during refresh.");
      if (snapshot.unchanged) {
        // A new draft can be posted without changing the public action date.
        queryClient.invalidateQueries({queryKey:["georgiaBillDocument",STATE,selectedSessionId]});
        return snapshot;
      }
      // A slower startup read must never replace a completed refresh.
      await queryClient.cancelQueries({queryKey,exact:true});
      if (signal.aborted) throw Error("Workspace changed during refresh.");
      queryClient.setQueryData(queryKey,bills);
      if (!snapshot.stale) {
        queryClient.invalidateQueries({queryKey:["comparisonCatalog",STATE,selectedSessionId]});
        queryClient.invalidateQueries({queryKey:["georgiaBillDocument",STATE,selectedSessionId]});
        queryClient.invalidateQueries({queryKey:["session-directory",STATE]});
        queryClient.invalidateQueries({queryKey:["lcGlobalMap",STATE,selectedSessionId]});
        queryClient.invalidateQueries({queryKey:["lcTracking",STATE,selectedSessionId]});
      }
      return snapshot;
    },
  });

  const syncAllSessions = useCallback(async () => {
    const response = await refetchSession({cancelRefetch:false});
    if (response.error) throw response.error;
    return response.data;
  },[refetchSession]);

  const setSelectedSessionId = useCallback((id) => {
    const sid = Number(id);
    if (sid !== selectedSessionId && sessions.some(s => s.session_id === sid && s.state === STATE)) {
      change({p_session:sid});
    }
  }, [selectedSessionId,sessions,change]);

  const value = useMemo(()=>({
    state:STATE,sessions,selectedSession,
    selectedSessionId:selectedSession?.session_id ?? null,
    setSelectedSessionId,
    isLoading:false,error:null,isReady:Boolean(selectedSession),
    isBootstrappingBills:isSyncingAllSessions && !check,
    isSyncingAllSessions, syncAllSessions, allSessionSyncError,
    allSessionSyncProgress:{completed:isSyncingAllSessions ? 0 : 1,total:1,currentSession:getSessionDisplayName(selectedSession),skipped:0},
    allSessionSyncFailures:allSessionSyncError ? [{session:selectedSession,error:allSessionSyncError}] : [],
    allSessionSyncSkipped:[],
    lastAllSessionsSyncAt:check?.checkedAt ?? null,
    billSource:check,
    billSyncPaused:isPaused,
  }),[sessions,selectedSession,setSelectedSessionId,isSyncingAllSessions,check,isPaused,syncAllSessions,allSessionSyncError]);
  return <LegislativeSessionContext.Provider value={value}>{children}</LegislativeSessionContext.Provider>;
}

export function useLegislativeSession() {
  const context = useContext(LegislativeSessionContext);
  if (!context) {
    throw new Error(
      "useLegislativeSession must be used inside LegislativeSessionProvider",
    );
  }
  return context;
}

export function getSessionDisplayName(session) {
  if (!session) return "Select a session";
  return (
    session.session_title ||
    session.session_name ||
    `${session.year_start || "Unknown"} ${session.session_tag || "Session"}`
  );
}

export function getSessionGroupLabel(session) {
  const start = Number(session?.year_start);
  const end = Number(session?.year_end);
  if (start && end && end !== start) return `${start}-${end}`;
  if (!start) return "Other sessions";
  const bienniumStart = start % 2 === 0 ? start - 1 : start;
  return `${bienniumStart}-${bienniumStart + 1}`;
}
