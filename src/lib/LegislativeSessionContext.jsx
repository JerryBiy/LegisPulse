import { useWorkspace } from "@/lib/WorkspaceContext";
import {
  createContext,
  useCallback,
  useContext,
  useMemo,
  useState,
} from "react";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { isLegiScanConfigured } from "@/services/legiscan";

import { syncAllBillSessions } from "@/services/billSync";
import { useAuth } from "@/lib/AuthContext";

const LegislativeSessionContext = createContext(null);
const STATE = "GA";
export function LegislativeSessionProvider({ children }) {
  const queryClient = useQueryClient();
  const { user } = useAuth();
  const { selected, sessions, change } = useWorkspace();
  const selectedSessionId = selected.session_id;
  const isLoading = false;
  const error = null;
  const [allSessionSyncProgress, setAllSessionSyncProgress] = useState({
    completed: 0,
    currentSession: null,
    skipped: 0,
    total: 0,
  });

  const selectedSession = useMemo(
    () =>
      sessions.find((session) => session.session_id === selectedSessionId) ||
      null,
    [sessions, selectedSessionId],
  );

  const sessionsSignature = sessions
    .map(
      (session) =>
        `${session.session_id}:${session.dataset_hash || "none"}:${
          session.prior ? "prior" : "current"
        }`,
    )
    .join(",");
  const {
    data: allSessionSyncResult,
    error: allSessionSyncError,
    isFetching: isSyncingAllSessions,
    refetch: refetchAllSessions,
  } = useQuery({
    queryKey: ["allSessionBillSync", user?.id ?? null, STATE, sessionsSignature],
    queryFn: async () => {
      setAllSessionSyncProgress({
        completed: 0,
        currentSession: null,
        skipped: 0,
        total: 0,
      });
      return syncAllBillSessions({
        sessions,
        state: STATE,
        onPlan: ({ total, skipped }) =>
          setAllSessionSyncProgress((progress) => ({
            ...progress,
            skipped: skipped.length,
            total,
          })),
        onSessionStart: (session) =>
          setAllSessionSyncProgress((progress) => ({
            ...progress,
            currentSession: getSessionDisplayName(session),
          })),
        onSessionComplete: (_session, _result, completed, total) =>
          setAllSessionSyncProgress((progress) => ({
            ...progress,
            completed,
            total,
          })),
        onMasterSaved: (session, bills) =>
          queryClient.setQueryData(
            ["bills", STATE, session.session_id],
            bills,
          ),
      });
    },
    enabled: Boolean(user?.id) && sessions.length > 0 && isLegiScanConfigured() && import.meta.env.VITE_AUTO_SYNC === "true",
    staleTime: Infinity,
    retry: 1,
    refetchOnWindowFocus: false,
  });

  const syncAllSessions = useCallback(async () => {
    const response = await refetchAllSessions();
    if (response.error) throw response.error;
    return response.data;
  }, [refetchAllSessions]);

  const setSelectedSessionId = useCallback((id) => {
    const sid = Number(id);
    if (sid !== selectedSessionId && sessions.some(s => s.session_id === sid && s.state === STATE)) {
      change({p_session:sid});
    }
  }, [selectedSessionId, sessions, change]);

  const value = useMemo(
    () => ({
      state: STATE,
      sessions,
      selectedSession,
      selectedSessionId: selectedSession?.session_id ?? null,
      setSelectedSessionId,
      isLoading,
      isBootstrappingBills: isSyncingAllSessions,
      isSyncingAllSessions,
      allSessionSyncProgress,
      allSessionSyncFailures: allSessionSyncResult?.failures ?? [],
      allSessionSyncSkipped: allSessionSyncResult?.skipped ?? [],
      lastAllSessionsSyncAt: allSessionSyncResult?.completedAt ?? null,
      syncAllSessions,
      allSessionSyncError,
      error,
      isReady: Boolean(selectedSession),
    }),
    [
      sessions,
      selectedSession,
      setSelectedSessionId,
      isLoading,
      isSyncingAllSessions,
      allSessionSyncProgress,
      allSessionSyncResult,
      syncAllSessions,
      allSessionSyncError,
      error,
    ],
  );

  return (
    <LegislativeSessionContext.Provider value={value}>
      {children}
    </LegislativeSessionContext.Provider>
  );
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
