import { createContext, useCallback, useContext, useEffect, useRef, useState } from "react";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { supabase, bindScope } from "@/lib/supabase";
import { useAuth } from "@/lib/AuthContext";
import { queryClientInstance } from "@/lib/query-client";

const Scope = createContext(null);
export const useWorkspace = () => useContext(Scope);
export const profiles = { staff: "Legislative staff", representative: "Representative", analyst: "Policy analyst", senator: "Senator" };
export const defaults = { staff: "Prepare hearings and member briefs", representative: "Review votes and hearings", senator: "Review Senate priorities", analyst: "Compare legislation and evidence" };

function ScopedQueries({children}) {
  // A late response from the previous workspace cannot populate this client.
  const [client] = useState(() => new QueryClient({defaultOptions:queryClientInstance.getDefaultOptions()}));
  useEffect(() => () => { client.cancelQueries(); client.clear(); }, [client]);
  return <QueryClientProvider client={client}>{children}</QueryClientProvider>;
}

export function WorkspaceBoundary({ children }) {
  const { user, logout } = useAuth();
  const [snapshot, setSnapshot] = useState(null);
  const [problem, setProblem] = useState("");
  const revision = useRef(0);
  const switching = useRef(false);
  const refresh = useCallback(async (choice = null) => {
    if (switching.current) return;
    const id = ++revision.current;
    if (choice) {
      switching.current = true;
      bindScope(null);
      setSnapshot(null);
    }
    try {
      let answer = choice ? await supabase.rpc("set_pulse_context", choice) : await supabase.rpc("pulse_context");
      if (id !== revision.current) return;
      if (answer.error || answer.data?.principal !== user.id) throw Error("Access could not be verified.");
      if (!answer.data.selected) {
        const latest = answer.data.sessions.find(s => s.state === "GA");
        if (!latest) throw Error("No approved Georgia session is registered.");
        // Multi-office accounts start personal. Never pick the first office arbitrarily.
        answer = await supabase.rpc("set_pulse_context", {
          p_team: answer.data.workspaces.length === 1 ? answer.data.workspaces[0].id : null,
          p_session: latest.session_id, p_profile: "staff", p_state: "GA"
        });
      }
      if (id !== revision.current) return;
      if (answer.error || !answer.data?.selected || answer.data.principal !== user.id) throw Error("Workspace unavailable.");
      const result = answer.data;
      const team = result.workspaces.find(t => t.id === result.selected.team_id);
      if (result.selected.team_id && !team) throw Error("Your membership changed.");
      bindScope(result);
      setSnapshot(result);
      setProblem("");
    } catch (error) {
      if (id === revision.current) {
        bindScope(null);
        setSnapshot(null);
        setProblem(error.message || "Access check unavailable.");
      }
    } finally {
      if (choice) switching.current = false;
    }
  }, [user.id]);
  useEffect(() => {
    const check = () => refresh();
    check();
    const timer = setInterval(check, 15000);
    window.addEventListener("focus", check);
    window.addEventListener("pageshow", check);
    return () => {
      bindScope(null);
      ++revision.current;
      clearInterval(timer);
      window.removeEventListener("focus", check);
      window.removeEventListener("pageshow", check);
    };
  }, [refresh]);
  if (!snapshot || snapshot.principal !== user.id) return <div role="status" className="m-auto max-w-lg p-8 text-slate-800">
    {problem || "Checking workspace access…"}
    {problem && <button className="mx-3 underline" onClick={() => refresh()}>Retry</button>}
    <button className="mx-3 underline" onClick={logout}>Sign out</button>
  </div>;
  const {selected, workspaces} = snapshot;
  const sessions = snapshot.sessions.filter(s => s.state === selected.state);
  const team = workspaces.find(t => t.id === selected.team_id);
  const change = (patch) => refresh({
    p_team:selected.team_id, p_state:selected.state, p_session:selected.session_id,
    p_profile:selected.profile, ...patch
  });
  const key = JSON.stringify([user.id, selected, team?.access, team?.abilities]);
  return <Scope.Provider value={{ principal:user.id, selected, workspaces, sessions, team, change, refresh, visitKey: "team-page-last-visit-"+user.id+"-"+(team?.id || "personal") }}>
    <ScopedQueries key={key}>{children}</ScopedQueries>
  </Scope.Provider>;
}

export function WorkspaceControls({ compact = false }) {
  const { selected, team, workspaces, change } = useWorkspace();
  const fieldClass = compact ? "lp-context-select" : "block h-9 w-full rounded-md border border-slate-300 bg-white px-2 text-sm font-medium text-slate-900";
  return <div className={compact ? "contents" : "flex flex-wrap items-end gap-3"}>
    <label className={compact ? "lp-control lp-office" : "min-w-40 flex-1 text-xs text-slate-600"}>
      <span>{compact ? "Workspace" : "Office / workspace"}</span>
      <select className={fieldClass} aria-label="Office / workspace" value={selected.team_id || ""} onChange={e=> change({p_team:e.target.value || null})}>
        <option value="">Personal</option>
        {workspaces.map(w=><option key={w.id} value={w.id}>{!w.office || w.office===w.name?w.name:w.office+" / "+w.name}</option>)}
      </select>
    </label>
    <label className={compact ? "lp-control lp-profile" : "min-w-36 flex-1 text-xs text-slate-600"}>
      <span>Work profile</span>
      <select className={fieldClass} aria-label="Work profile" aria-describedby="lp-profile-purpose" title={defaults[selected.profile]} value={selected.profile} onChange={e=>change({p_profile:e.target.value})}>
        {Object.entries(profiles).map(([id,name])=><option key={id} value={id}>{name}</option>)}
      </select>
    </label>
    <div id="lp-profile-purpose" className={compact ? "sr-only" : "text-xs text-slate-600"}>
      <strong className="block text-sm capitalize text-slate-900">Georgia · {team?.access || "personal"}</strong>
      {defaults[selected.profile]}
    </div>
  </div>;
}
