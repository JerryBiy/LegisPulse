import VersionReview from "@/components/bills/VersionReview"
import {billSourceLink} from "@/services/legiscan";
import { useWorkspace } from "@/lib/WorkspaceContext";
import React, { useState, useCallback, useMemo, useEffect } from "react";
import { useQuery, useMutation, useQueryClient } from "@tanstack/react-query";
import { api } from "@/api/apiClient";
import { useAuth } from "@/lib/AuthContext";
import {
  Users,
  UserPlus,
  Trash2,
  Star,
  Mail,
  LogOut,
  ChevronDown,
  LayoutGrid,
  List,
  ExternalLink,
  AlertTriangle,
  Shield,
  Sparkles,
  ArrowUpDown,
  ArrowUp,
  ArrowDown,
  Maximize2,
  Minimize2,
  X,
  Pencil,
  Check,
  CheckCircle,
  XCircle,
  Shield as ShieldIcon,
  LayoutDashboard,
  NotebookPen,
  MessageSquare,
} from "lucide-react";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Textarea } from "@/components/ui/textarea";
import { Badge } from "@/components/ui/badge";
import { Card, CardContent, CardHeader } from "@/components/ui/card";
import {
  Collapsible,
  CollapsibleTrigger,
  CollapsibleContent,
} from "@/components/ui/collapsible";
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select";
import {
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
} from "@/components/ui/table";
import {
  Tooltip,
  TooltipContent,
  TooltipProvider,
  TooltipTrigger,
} from "@/components/ui/tooltip";
import BillCard from "@/components/bills/BillCard";
import BillDetailsModal from "@/components/bills/BillDetailsModal";
import TeamChat from "@/components/TeamChat";
import TeamNotes from "@/components/TeamNotes";
import { useResizableHeight, ResizeHandle } from "@/hooks/use-resizable-height";
import { supabase } from "@/lib/supabase";
import { useLegislativeSession } from "@/lib/LegislativeSessionContext";

// ── Constants ────────────────────────────────────────────────────────────────
const TEAM_COLORS = [
  { bg: "bg-indigo-100", fg: "text-indigo-600" },
  { bg: "bg-rose-100", fg: "text-rose-600" },
  { bg: "bg-amber-100", fg: "text-amber-600" },
  { bg: "bg-teal-100", fg: "text-teal-600" },
  { bg: "bg-violet-100", fg: "text-violet-600" },
  { bg: "bg-cyan-100", fg: "text-cyan-600" },
  { bg: "bg-pink-100", fg: "text-pink-600" },
  { bg: "bg-emerald-100", fg: "text-emerald-600" },
  { bg: "bg-orange-100", fg: "text-orange-600" },
  { bg: "bg-sky-100", fg: "text-sky-600" },
];
function teamColor(id) {
  let hash = 0;
  for (let i = 0; i < id.length; i++) {
    hash = (hash * 31 + id.charCodeAt(i)) | 0;
  }
  return TEAM_COLORS[Math.abs(hash) % TEAM_COLORS.length];
}

const PARTY_COLORS = {
  D: "bg-indigo-500 text-white",
  R: "bg-rose-500 text-white",
  I: "bg-slate-400 text-white",
  G: "bg-green-500 text-white",
  L: "bg-yellow-500 text-white",
};
const FLAG_ORDER = { high: 0, low: 1 };
const PARTY_ORDER = { D: 0, R: 1, I: 2, G: 3, L: 4 };

const extractBillNum = (bn) => {
  const m = String(bn || "").match(/^([A-Za-z]+)\s*(\d+)/);
  return m
    ? { prefix: m[1].toUpperCase(), num: parseInt(m[2], 10) }
    : { prefix: "", num: 0 };
};

/**
 * Renders one team: header, chat, bills, members.
 * Props:
 *   team       - team object { id, name, created_by, team_code, _role }
 *   onLeave    - callback after leaving
 *   defaultOpen - whether the team section starts open
 */
export default function TeamSection({ team, onLeave, defaultOpen = true }) {
  const { state, selectedSessionId, isReady } = useLegislativeSession();
  const queryClient = useQueryClient();
  const { user: authUser } = useAuth();
  const teamId = team.id;
  const {team: activeWorkspace} = useWorkspace();
  const isOwner = team.created_by === authUser?.id;
  const canManage = activeWorkspace?.abilities.includes("manage");

  // ── Section collapse (whole team) ─────────────────────────────────────────
  const [teamOpen, setTeamOpen] = useState(() => {
    const saved = localStorage.getItem(`team-open-${authUser?.id}-${teamId}`);
    return saved !== null ? saved === "true" : defaultOpen;
  });
  React.useEffect(() => {
    localStorage.setItem(`team-open-${authUser?.id}-${teamId}`, String(teamOpen));
  }, [teamOpen, teamId]);

  const [activeTeamTab, setActiveTeamTab] = useState(() =>
    localStorage.getItem(`team-tab-${authUser?.id}-${teamId}`) || "overview",
  );
  useEffect(() => {
    localStorage.setItem(`team-tab-${authUser?.id}-${teamId}`, activeTeamTab);
  }, [activeTeamTab, teamId]);

  // ── Unread chat messages ─────────────────────────────────────────────────
  const chatCacheKey = ["teamChat", teamId, authUser?.id];
  const { data: cachedMessages = [] } = useQuery({
    queryKey: chatCacheKey,
    queryFn: () => api.entities.TeamChat.getMessages(teamId),
    enabled: !!teamId && !!authUser?.id,
    staleTime: Infinity, // don't refetch — TeamChat manages this
    refetchOnMount: false,
    refetchOnWindowFocus: false,
  });
  const [lastChatRead, setLastChatRead] = useState(
    () => localStorage.getItem(`team-chat-read-${authUser?.id}-${teamId}`) || null,
  );

  const unreadChatCount = useMemo(() => {
    if (!cachedMessages.length) return 0;
    if (!lastChatRead) return 0; // first mount = no unread
    return cachedMessages.filter(
      (m) =>
        m.user_id !== authUser?.id &&
        new Date(m.created_at) > new Date(lastChatRead),
    ).length;
  }, [cachedMessages, lastChatRead, authUser?.id]);

  // Mark chat as read only when the user actually opens the Chat tab.
  useEffect(() => {
    if (teamOpen && activeTeamTab === "chat" && cachedMessages.length > 0) {
      const now = new Date().toISOString();
      localStorage.setItem(`team-chat-read-${authUser?.id}-${teamId}`, now);
      setLastChatRead(now);
    }
  }, [activeTeamTab, teamOpen, cachedMessages.length, teamId]);

  // Initialize lastChatRead on first mount if not set
  useEffect(() => {
    if (
      !localStorage.getItem(`team-chat-read-${authUser?.id}-${teamId}`) &&
      cachedMessages.length > 0
    ) {
      const now = new Date().toISOString();
      localStorage.setItem(`team-chat-read-${authUser?.id}-${teamId}`, now);
      setLastChatRead(now);
    }
  }, [teamId, cachedMessages.length]);

  // ── Rename ─────────────────────────────────────────────────────────────────
  const [isRenaming, setIsRenaming] = useState(false);
  const [renameValue, setRenameValue] = useState(team.name);
  const [renameError, setRenameError] = useState("");

  const handleRename = async () => {
    const trimmed = renameValue.trim();
    if (!trimmed) {
      setRenameError("Name cannot be empty.");
      return;
    }
    if (trimmed === team.name) {
      setIsRenaming(false);
      return;
    }
    try {
      await api.entities.Team.renameTeam(teamId, trimmed);
      queryClient.invalidateQueries({ queryKey: ["allTeams"] });
      setIsRenaming(false);
      setRenameError("");
    } catch (err) {
      setRenameError(err?.message ?? "Failed to rename.");
    }
  };

  // ── Copy code ──────────────────────────────────────────────────────────────
  const [codeCopied, setCodeCopied] = useState(false);
  const handleCopyCode = () => {
    if (!team.team_code) return;
    navigator.clipboard.writeText(team.team_code);
    setCodeCopied(true);
    setTimeout(() => setCodeCopied(false), 2000);
  };

  // ── Sub-section collapse states ────────────────────────────────────────────
  const [membersOpen, setMembersOpen] = useState(() => {
    const saved = localStorage.getItem(`team-members-open-${authUser?.id}-${teamId}`);
    return saved !== null ? saved === "true" : true;
  });
  const [billsOpen, setBillsOpen] = useState(() => {
    const saved = localStorage.getItem(`team-bills-open-${authUser?.id}-${teamId}`);
    return saved !== null ? saved === "true" : true;
  });
  React.useEffect(() => {
    localStorage.setItem(`team-members-open-${authUser?.id}-${teamId}`, String(membersOpen));
  }, [membersOpen, teamId]);
  React.useEffect(() => {
    localStorage.setItem(`team-bills-open-${authUser?.id}-${teamId}`, String(billsOpen));
  }, [billsOpen, teamId]);

  // ── Bills layout & fullscreen ──────────────────────────────────────────────
  const [billsFullscreen, setBillsFullscreen] = useState(false);
  const {
    height: listHeight,
    collapsed: listCollapsed,
    onMouseDown: onListResizeDown,
    toggle: toggleListCollapse,
  } = useResizableHeight({
    storageKey: `team-bills-list-height-${teamId}`,
    defaultHeight: 480,
    minHeight: 150,
  });
  const [billsLayout, setBillsLayoutState] = useState(
    () => localStorage.getItem(`team-bills-layout-${authUser?.id}-${teamId}`) || "icon",
  );
  const setBillsLayout = (v) => {
    setBillsLayoutState(v);
    localStorage.setItem(`team-bills-layout-${authUser?.id}-${teamId}`, v);
  };

  // ── Sort ───────────────────────────────────────────────────────────────────
  const [listSort, setListSort] = useState({ key: null, dir: "asc" });
  const toggleSort = useCallback((key) => {
    setListSort((prev) =>
      prev.key === key
        ? { key, dir: prev.dir === "asc" ? "desc" : "asc" }
        : { key, dir: "asc" },
    );
  }, []);
  const SortIcon = ({ column }) => {
    if (listSort.key !== column)
      return <ArrowUpDown className="w-3.5 h-3.5 text-slate-400" />;
    return listSort.dir === "asc" ? (
      <ArrowUp className="w-3.5 h-3.5 text-blue-600" />
    ) : (
      <ArrowDown className="w-3.5 h-3.5 text-blue-600" />
    );
  };

  // ── Data queries ───────────────────────────────────────────────────────────
  const { data: members = [] } = useQuery({
    queryKey: ["teamMembers", teamId],
    queryFn: () => api.entities.Team.getMembers(teamId),
    enabled: !!teamId,
  });

  const { data: teamBillNumbers = [] } = useQuery({
    queryKey: ["teamBills", teamId, state, selectedSessionId],
    queryFn: () =>
      api.entities.Team.getBillNumbers(teamId, selectedSessionId, state),
    enabled: isReady && !!teamId,
    // staleTime: 0 ensures this always re-fetches on mount, overriding the
    // global 5-minute staleTime that would otherwise serve a stale empty
    // array cached from before any bills were added.
    staleTime: 0,
    refetchInterval: 15000,
    refetchOnWindowFocus: true,
  });

  const { data: allBills = [] } = useQuery({
    queryKey: ["bills", state, selectedSessionId],
    queryFn: () => api.entities.Bill.list(selectedSessionId, undefined, state),
    enabled: isReady,
  });

  // Fetch shared bill data from teammates via RPC so we can see
  // bill rows that belong to other team members.
  const { data: sharedBillData = [] } = useQuery({
    queryKey: [
      "sharedTeamBillData",
      teamId,
      state,
      selectedSessionId,
      teamBillNumbers,
    ],
    queryFn: () =>
      api.entities.Team.getSharedTeamBillData(
        teamBillNumbers,
        selectedSessionId,
        state,
      ),
    enabled: isReady && teamBillNumbers.length > 0,
    staleTime: 0,
  });

  const { data: trackedBillIds = [] } = useQuery({
    queryKey: ["trackedBills", state, selectedSessionId],
    queryFn: () => api.entities.TrackedBill.getNumbers(selectedSessionId, state),
    enabled: isReady,
  });

  const { data: billMeta = {} } = useQuery({
    queryKey: ["teamBillMeta", teamId, state, selectedSessionId],
    queryFn: () =>
      api.entities.Team.getBillMetadata(teamId, selectedSessionId, state),
    enabled: isReady && !!teamId,
  });

  // Keep team bill views in sync across teammates in real time.
  useEffect(() => {
    if (!teamId) return;
    const channel = supabase
      .channel(`team-bills-live-${teamId}`)
      .on(
        "postgres_changes",
        {
          event: "*",
          schema: "public",
          table: "team_bills",
          filter: `team_id=eq.${teamId}`,
        },
        () => {
          queryClient.invalidateQueries({
            queryKey: ["teamBills", teamId, state, selectedSessionId],
          });
          queryClient.invalidateQueries({
            queryKey: ["teamBillMeta", teamId, state, selectedSessionId],
          });
          queryClient.invalidateQueries({ queryKey: ["allTeamBills"] });
          queryClient.invalidateQueries({ queryKey: ["allTeamBillNumbers"] });
          queryClient.invalidateQueries({
            queryKey: ["sharedTeamBillData", teamId],
          });
        },
      )
      .subscribe();

    return () => {
      supabase.removeChannel(channel);
    };
  }, [teamId, queryClient, selectedSessionId, state]);

  // ── LC Tracking data ───────────────────────────────────────────────────────
  const { data: lcTrackingMap = {} } = useQuery({
    queryKey: ["lcTracking", state, selectedSessionId],
    queryFn: () => api.LcTracking.getAll(selectedSessionId, state),
    enabled: isReady,
  });

  // Merge local user's bills with shared teammate bill data.
  // Local copies take priority (user's own data is preferred).
  const mergedBills = useMemo(() => {
    const byNumber = new Map();
    // Shared data first (can be overwritten by local)
    for (const b of sharedBillData) byNumber.set(b.bill_number, b);
    // Local user bills overwrite shared copies
    for (const b of allBills) byNumber.set(b.bill_number, b);
    return [...byNumber.values()];
  }, [allBills, sharedBillData]);

  const teamBills = mergedBills.filter((b) =>
    teamBillNumbers.includes(b.bill_number),
  );
  const activeMembers = members.filter((m) => m.status === "active");

  // ── Sorted bills ───────────────────────────────────────────────────────────
  // Helper: is LC change active (unseen or viewed < 1 day ago)
  function isActiveLcChange(lcTracking) {
    if (!lcTracking) return false;
    if (
      lcTracking.previous_lc &&
      lcTracking.previous_lc !== lcTracking.current_lc
    ) {
      // Unseen = always active
      if (!lcTracking.change_seen) return true;
      // Seen but within 1 day = still show the mark
      if (lcTracking.change_seen_at) {
        const seenAt = new Date(lcTracking.change_seen_at).getTime();
        return Date.now() - seenAt < 24 * 60 * 60 * 1000;
      }
      // Fallback: if change_seen_at missing, use lc_changed_at within 1 day
      if (lcTracking.lc_changed_at) {
        const changedAt = new Date(lcTracking.lc_changed_at).getTime();
        return Date.now() - changedAt < 24 * 60 * 60 * 1000;
      }
      return false;
    }
    return false;
  }

  // LC change count for this team (unseen only, for badge)
  const unseenTeamBillNumbers = useMemo(
    () =>
      teamBills
        .filter((b) => {
          const track = lcTrackingMap[b.bill_number];
          return (
            track &&
            track.previous_lc &&
            track.previous_lc !== track.current_lc &&
            !track.change_seen
          );
        })
        .map((b) => b.bill_number),
    [teamBills, lcTrackingMap],
  );
  const lcUnseenTeamCount = unseenTeamBillNumbers.length;

  // Mark team LC changes as seen whenever the open section receives data for
  // the selected session, including after a session switch.
  useEffect(() => {
    if (
      !teamOpen ||
      !isReady ||
      !selectedSessionId ||
      unseenTeamBillNumbers.length === 0
    ) {
      return;
    }

    api.LcTracking.markBillsSeen(
      unseenTeamBillNumbers,
      selectedSessionId,
      state,
    )
      .then(() => {
        queryClient.invalidateQueries({
          queryKey: ["lcTracking", state, selectedSessionId],
        });
      })
      .catch(() => {
        /* non-critical */
      });
  }, [
    isReady,
    queryClient,
    selectedSessionId,
    state,
    teamOpen,
    unseenTeamBillNumbers,
  ]);

  // Sort bills: LC-changed bills (active) first, then normal sort
  const sortedTeamBills = useMemo(() => {
    const withLcChange = teamBills.filter((b) =>
      isActiveLcChange(lcTrackingMap[b.bill_number]),
    );
    const withoutLcChange = teamBills.filter(
      (b) => !isActiveLcChange(lcTrackingMap[b.bill_number]),
    );
    // Apply normal sort to each group
    const sortFn = (a, b) => {
      if (!listSort.key || billsLayout !== "list") return 0;
      const dir = listSort.dir === "asc" ? 1 : -1;
      if (listSort.key === "bill") {
        const an = extractBillNum(a.bill_number);
        const bn = extractBillNum(b.bill_number);
        if (an.prefix !== bn.prefix) return an.prefix < bn.prefix ? -dir : dir;
        return (an.num - bn.num) * dir;
      }
      if (listSort.key === "party") {
        const ap = PARTY_ORDER[a.sponsor_party] ?? 99;
        const bp = PARTY_ORDER[b.sponsor_party] ?? 99;
        return (ap - bp) * dir;
      }
      if (listSort.key === "flag") {
        const am = billMeta[a.bill_number]?.flag;
        const bm = billMeta[b.bill_number]?.flag;
        return ((FLAG_ORDER[am] ?? 99) - (FLAG_ORDER[bm] ?? 99)) * dir;
      }
      return 0;
    };
    return [...withLcChange.sort(sortFn), ...withoutLcChange.sort(sortFn)];
  }, [teamBills, listSort, billsLayout, billMeta, lcTrackingMap]);

  // ── Mutations ──────────────────────────────────────────────────────────────
  const updateMetaMutation = useMutation({
    mutationFn: (/** @type {{billNumber:string,fields:Record<string,unknown>}} */ { billNumber, fields }) =>
      api.entities.Team.updateBillMetadata(
        teamId,
        billNumber,
        fields,
        selectedSessionId,
        state,
      ),
    onMutate: async ({ billNumber, fields }) => {
      const key = ["teamBillMeta", teamId, state, selectedSessionId];
      await queryClient.cancelQueries({ queryKey: key });
      const prev = queryClient.getQueryData(key);
      queryClient.setQueryData(key, (/** @type {Record<string, Record<string,unknown>>} */ old) => ({
        ...old,
        [billNumber]: { ...(old?.[billNumber] || {}), ...fields },
      }));
      return { prev, key };
    },
    onError: (_e, _v, ctx) =>
      queryClient.setQueryData(ctx.key, ctx.prev),
    onSettled: () =>
      queryClient.invalidateQueries({
        queryKey: ["teamBillMeta", teamId, state, selectedSessionId],
      }),
  });

  const handleMetaChange = useCallback(
    (billNumber, fields) => updateMetaMutation.mutate({ billNumber, fields }),
    [updateMetaMutation],
  );

  const [inviteEmail, setInviteEmail] = useState("");
  const [inviteError, setInviteError] = useState("");

  const inviteMutation = useMutation({
    mutationFn: (/** @type {string} */ email) => api.entities.Team.inviteMember(teamId, email),
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: ["teamMembers", teamId] });
      setInviteEmail("");
      setInviteError("");
    },
    onError: (err) => setInviteError(err?.message ?? "Failed to invite."),
  });

  const roleMutation = useMutation({
    mutationFn: async (/** @type {{id: string, role: string}} */ {id, role}) => {
      const {error} = await supabase.rpc("set_workspace_role", {p_member:id, p_role:role});
      if (error) throw error;
    },
    onSuccess: () => queryClient.invalidateQueries({queryKey:["teamMembers",teamId]}),
    onError: () => alert("The role could not be changed. Check your workspace access."),
  });
  const removeMemberMutation = useMutation({
    mutationFn: (memberId) => api.entities.Team.removeMember(memberId),
    onSuccess: () =>
      queryClient.invalidateQueries({ queryKey: ["teamMembers", teamId] }),
  });

  const approveJoinMutation = useMutation({
    mutationFn: (memberId) => api.entities.Team.approveJoinRequest(memberId),
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: ["teamMembers", teamId] });
      queryClient.invalidateQueries({ queryKey: ["pendingJoinRequests"] });
      queryClient.invalidateQueries({ queryKey: ["teamNotifications"] });
    },
  });

  const declineJoinMutation = useMutation({
    mutationFn: (memberId) => api.entities.Team.declineJoinRequest(memberId),
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: ["teamMembers", teamId] });
      queryClient.invalidateQueries({ queryKey: ["pendingJoinRequests"] });
      queryClient.invalidateQueries({ queryKey: ["teamNotifications"] });
    },
  });

  const removeBillMutation = useMutation({
    mutationFn: (/** @type {string} */ billNumber) =>
      api.entities.Team.removeBill(
        teamId,
        billNumber,
        selectedSessionId,
        state,
      ),
    onMutate: async (billNumber) => {
      const key = ["teamBills", teamId, state, selectedSessionId];
      await queryClient.cancelQueries({ queryKey: key });
      const prev = queryClient.getQueryData(key);
      queryClient.setQueryData(key, (/** @type {string[]} */ old) =>
        (old ?? []).filter((n) => n !== billNumber),
      );
      return { prev, key };
    },
    onError: (_e, _b, ctx) =>
      queryClient.setQueryData(ctx.key, ctx.prev),
    onSettled: () => {
      queryClient.invalidateQueries({
        queryKey: ["teamBills", teamId, state, selectedSessionId],
      });
      queryClient.invalidateQueries({ queryKey: ["allTeamBillNumbers"] });
      queryClient.invalidateQueries({ queryKey: ["allTeamBills"] });
    },
  });

  // ── Leave team ─────────────────────────────────────────────────────────────
  const handleLeaveTeam = async () => {
    const otherActive = members.filter(
      (m) => m.status === "active" && m.user_id !== authUser?.id,
    );
    const confirmMsg = isOwner
      ? otherActive.length > 0
        ? `You are the team owner. Leaving will transfer ownership to ${otherActive[0]?.email ?? "the next member"}. Continue?`
        : "You are the only member. Leaving will permanently delete this team. Continue?"
      : "Are you sure you want to leave this team?";
    if (!window.confirm(confirmMsg)) return;
    try {
      await api.entities.Team.leaveTeam(teamId);
      queryClient.invalidateQueries({ queryKey: ["allTeams"] });
      onLeave?.();
    } catch (err) {
      alert(err?.message ?? "Failed to leave team.");
    }
  };

  // ── Selected bill (for modal) ──────────────────────────────────────────────
  const [selectedBill, setSelectedBill] = useState(null);
  useEffect(() => setSelectedBill(null), [selectedSessionId]);

  // ── Render ─────────────────────────────────────────────────────────────────
  return (
    <Collapsible open={teamOpen} onOpenChange={setTeamOpen}>
      <Card className="overflow-hidden">
        {/* Team header — always visible */}
        <CardHeader className="pb-3">
          <div className="flex items-center gap-4">
            <div className={`p-2 rounded-lg shrink-0 ${teamColor(teamId).bg}`}>
              <ShieldIcon className={`w-5 h-5 ${teamColor(teamId).fg}`} />
            </div>
            <div className="flex-1 min-w-0">
              {isRenaming && isOwner ? (
                <div className="flex items-center gap-2">
                  <Input
                    value={renameValue}
                    onChange={(e) => {
                      setRenameValue(e.target.value);
                      setRenameError("");
                    }}
                    onKeyDown={(e) => {
                      if (e.key === "Enter") handleRename();
                      if (e.key === "Escape") {
                        setIsRenaming(false);
                        setRenameValue(team.name);
                      }
                    }}
                    className="h-8 text-lg font-bold"
                    autoFocus
                  />
                  <Button size="icon" variant="ghost" onClick={handleRename}>
                    <Check className="w-4 h-4 text-green-600" />
                  </Button>
                  <Button
                    size="icon"
                    variant="ghost"
                    onClick={() => {
                      setIsRenaming(false);
                      setRenameValue(team.name);
                    }}
                  >
                    <X className="w-4 h-4 text-slate-400" />
                  </Button>
                </div>
              ) : (
                <div className="flex items-center gap-2">
                  <h2 className="text-xl font-bold text-slate-900 truncate">
                    {team.name}
                  </h2>
                  {unreadChatCount > 0 && !teamOpen && (
                    <span className="min-w-[20px] h-5 px-1.5 flex items-center justify-center bg-red-500 text-white text-[11px] font-bold rounded-full leading-none">
                      {unreadChatCount > 99 ? "99+" : unreadChatCount}
                    </span>
                  )}
                  {lcUnseenTeamCount > 0 && !teamOpen && (
                    <span
                      className="min-w-[20px] h-5 px-1.5 flex items-center justify-center bg-amber-500 text-white text-[11px] font-bold rounded-full leading-none"
                      title="LC number changes"
                    >
                      {lcUnseenTeamCount > 99 ? "99+" : lcUnseenTeamCount}
                    </span>
                  )}
                  {isOwner && teamOpen && (
                    <button
                      onClick={() => {
                        setRenameValue(team.name);
                        setIsRenaming(true);
                      }}
                      className="p-1 rounded hover:bg-slate-100 transition-colors"
                      title="Rename team"
                    >
                      <Pencil className="w-3.5 h-3.5 text-slate-400" />
                    </button>
                  )}
                </div>
              )}
              {renameError && (
                <p className="text-xs text-red-600 mt-1">{renameError}</p>
              )}
              <p className="text-xs text-slate-500 mt-0.5 flex items-center gap-2">
                <span>
                  <span className="capitalize">{activeWorkspace?.access || "member"}</span> · {activeMembers.length} member
                  {activeMembers.length !== 1 ? "s" : ""}
                </span>
                {isOwner &&
                  members.filter((m) => m.status === "pending_approval")
                    .length > 0 && (
                    <span className="inline-flex items-center gap-1 px-1.5 py-0.5 bg-amber-100 text-amber-700 border border-amber-300 rounded-full text-[10px] font-semibold">
                      <UserPlus className="w-3 h-3" />
                      {
                        members.filter((m) => m.status === "pending_approval")
                          .length
                      }{" "}
                      join request
                      {members.filter((m) => m.status === "pending_approval")
                        .length !== 1
                        ? "s"
                        : ""}
                    </span>
                  )}
              </p>
            </div>

            {/* Team code */}
            {team.team_code && (
              <button
                onClick={handleCopyCode}
                title="Click to copy team code"
                className="flex flex-col items-center gap-0.5 px-3 py-1.5 bg-slate-50 border border-slate-200 rounded-lg hover:border-slate-300 transition-colors shrink-0"
              >
                <span className="text-[10px] text-slate-400 uppercase tracking-wide">
                  Code
                </span>
                <span className="font-mono font-bold text-sm tracking-widest text-slate-800">
                  {team.team_code}
                </span>
                <span className="text-[9px] text-slate-400">
                  {codeCopied ? "✓ Copied!" : "Copy"}
                </span>
              </button>
            )}

            {/* Collapse toggle */}
            <CollapsibleTrigger asChild>
              <button className="p-1.5 rounded-md hover:bg-slate-100 transition-colors shrink-0">
                <ChevronDown
                  className={`w-5 h-5 text-slate-500 transition-transform duration-200 ${teamOpen ? "rotate-180" : ""}`}
                />
              </button>
            </CollapsibleTrigger>
          </div>
        </CardHeader>

        <CollapsibleContent>
          <CardContent className="space-y-6 pt-0">
            <div className="flex overflow-x-auto border-b border-slate-200" role="tablist" aria-label={`${team.name} sections`}>
              {[
                { id: "overview", label: "Overview", icon: LayoutDashboard },
                { id: "bills", label: "Team Bills", icon: Star },
                { id: "notes", label: "Team Notes", icon: NotebookPen },
                { id: "chat", label: "Chat", icon: MessageSquare },
                { id: "members", label: "Members", icon: Users },
              ].map(({ id, label, icon: Icon }) => (
                <button
                  key={id}
                  type="button"
                  role="tab"
                  aria-selected={activeTeamTab === id}
                  onClick={() => setActiveTeamTab(id)}
                  className={`relative flex shrink-0 items-center gap-1.5 px-4 py-3 text-sm font-medium transition-colors ${activeTeamTab === id ? "text-blue-700" : "text-slate-500 hover:text-slate-800"}`}
                >
                  <Icon className="h-4 w-4" />
                  {label}
                  {id === "chat" && unreadChatCount > 0 && (
                    <span className="rounded-full bg-red-500 px-1.5 text-[10px] font-bold text-white">{unreadChatCount > 99 ? "99+" : unreadChatCount}</span>
                  )}
                  {activeTeamTab === id && <span className="absolute inset-x-0 bottom-0 h-0.5 bg-blue-600" />}
                </button>
              ))}
            </div>

            {activeTeamTab === "overview" && (
              <div className="grid gap-4 sm:grid-cols-3">
                <button type="button" onClick={() => setActiveTeamTab("bills")} className="rounded-xl border bg-slate-50 p-5 text-left transition hover:border-blue-300 hover:bg-blue-50">
                  <Star className="mb-3 h-5 w-5 text-amber-500" />
                  <p className="text-2xl font-bold text-slate-900">{teamBills.length}</p>
                  <p className="text-sm text-slate-500">Team Bills</p>
                </button>
                <button type="button" onClick={() => setActiveTeamTab("notes")} className="rounded-xl border bg-slate-50 p-5 text-left transition hover:border-blue-300 hover:bg-blue-50">
                  <NotebookPen className="mb-3 h-5 w-5 text-blue-600" />
                  <p className="font-semibold text-slate-900">Meeting notes</p>
                  <p className="mt-1 text-sm text-slate-500">Review notes shared from committee rooms.</p>
                </button>
                <button type="button" onClick={() => setActiveTeamTab("members")} className="rounded-xl border bg-slate-50 p-5 text-left transition hover:border-blue-300 hover:bg-blue-50">
                  <Users className="mb-3 h-5 w-5 text-emerald-600" />
                  <p className="text-2xl font-bold text-slate-900">{activeMembers.length}</p>
                  <p className="text-sm text-slate-500">Active Members</p>
                </button>
              </div>
            )}

            {activeTeamTab === "notes" && <TeamNotes team={team} />}
            {/* ── Team Chat ─────────────────────────────────────── */}
            <div className={activeTeamTab === "chat" ? "" : "hidden"}>
              <TeamChat teamId={teamId} />
            </div>

            {/* ── Team Bills ────────────────────────────────────── */}
            <div className={activeTeamTab === "bills" ? "" : "hidden"}>
            {billsFullscreen && (
              <div
                className="fixed inset-0 z-50 bg-black/40"
                onClick={() => setBillsFullscreen(false)}
              />
            )}
            <div
              className={
                billsFullscreen
                  ? "fixed inset-4 z-50 bg-white rounded-xl shadow-2xl flex flex-col overflow-hidden"
                  : ""
              }
            >
              {billsFullscreen && (
                <div className="flex items-center justify-between px-6 py-3 border-b border-slate-200 shrink-0">
                  <h2 className="text-lg font-semibold text-slate-900 flex items-center gap-2">
                    <Star className="w-5 h-5 text-yellow-500" />
                    Team Bills ({teamBills.length})
                  </h2>
                  <button
                    onClick={() => setBillsFullscreen(false)}
                    className="p-1.5 rounded-md hover:bg-slate-100 transition-colors"
                    title="Exit fullscreen"
                  >
                    <X className="w-5 h-5 text-slate-500" />
                  </button>
                </div>
              )}
              <div
                className={billsFullscreen ? "flex-1 overflow-auto p-6" : ""}
              >
                {activeTeamTab==='bills' && <VersionReview bills={teamBills}/>}
                <Collapsible open={billsOpen} onOpenChange={setBillsOpen}>
                  <div className="space-y-4">
                    <div className="flex items-center justify-between">
                      <div className="flex items-center gap-3">
                        <h3 className="text-base font-semibold text-slate-900 flex items-center gap-2">
                          <Star className="w-4 h-4 text-yellow-500" />
                          Team Bills ({teamBills.length})
                        </h3>
                        {/* Layout toggle */}
                        <div className="flex items-center gap-1 bg-slate-100 rounded-lg p-1">
                          <button
                            onClick={() => {
                              setBillsLayout("icon");
                              setBillsFullscreen(false);
                            }}
                            className={`p-1.5 rounded-md transition-colors ${
                              billsLayout === "icon"
                                ? "bg-white text-slate-900 shadow-sm"
                                : "text-slate-500 hover:text-slate-700"
                            }`}
                            title="Card view"
                          >
                            <LayoutGrid className="w-4 h-4" />
                          </button>
                          <button
                            onClick={() => setBillsLayout("list")}
                            className={`p-1.5 rounded-md transition-colors ${
                              billsLayout === "list"
                                ? "bg-white text-slate-900 shadow-sm"
                                : "text-slate-500 hover:text-slate-700"
                            }`}
                            title="List view"
                          >
                            <List className="w-4 h-4" />
                          </button>
                        </div>
                      </div>

                      <div className="flex items-center gap-1">
                        {billsLayout === "list" && (
                          <button
                            onClick={() => {
                              if (!billsOpen) setBillsOpen(true);
                              setBillsFullscreen((f) => !f);
                            }}
                            className="p-1.5 rounded-md hover:bg-slate-100 transition-colors"
                            title={
                              billsFullscreen ? "Exit fullscreen" : "Fullscreen"
                            }
                          >
                            {billsFullscreen ? (
                              <Minimize2 className="w-4 h-4 text-slate-500" />
                            ) : (
                              <Maximize2 className="w-4 h-4 text-slate-500" />
                            )}
                          </button>
                        )}
                        <CollapsibleTrigger asChild>
                          <button className="p-1.5 rounded-md hover:bg-slate-100 transition-colors">
                            <ChevronDown
                              className={`w-5 h-5 text-slate-500 transition-transform duration-200 ${billsOpen ? "rotate-180" : ""}`}
                            />
                          </button>
                        </CollapsibleTrigger>
                      </div>
                    </div>

                    <CollapsibleContent>
                      {teamBills.length > 0 ? (
                        billsLayout === "icon" ? (
                          <div className="grid grid-cols-1 lg:grid-cols-2 xl:grid-cols-3 gap-6">
                            {sortedTeamBills.map((bill) => {
                              const meta = billMeta[bill.bill_number] || {};
                              const assignee = meta.policy_assistant
                                ? activeMembers.find(
                                    (m) => m.user_id === meta.policy_assistant,
                                  )
                                : null;
                              return (
                                <BillCard
                                  key={bill.id}
                                  bill={bill}
                                  onViewDetails={setSelectedBill}
                                  onToggleTracking={() => {}}
                                  isTracked={trackedBillIds.includes(
                                    bill.bill_number,
                                  )}
                                  isInTeam={true}
                                  onAddToTeam={() =>
                                    removeBillMutation.mutate(bill.bill_number)
                                  }
                                  teamButtonLabel="Remove from Team"
                                  teamMeta={{
                                    ...meta,
                                    assigneeName: assignee?.email ?? null,
                                  }}
                                  lcTracking={
                                    lcTrackingMap[bill.bill_number] || null
                                  }
                                />
                              );
                            })}
                          </div>
                        ) : (
                          /* ── List / Spreadsheet View ──────────────── */
                          <div>
                            {listCollapsed && !billsFullscreen ? (
                              <Card
                                className="cursor-pointer hover:bg-slate-50 transition-colors"
                                onClick={toggleListCollapse}
                              >
                                <div className="text-center py-3 text-sm text-slate-400">
                                  List collapsed — click or drag to expand
                                </div>
                              </Card>
                            ) : (
                              <Card>
                                <div
                                  className={`overflow-x-auto ${!billsFullscreen ? "overflow-y-auto" : ""}`}
                                  style={
                                    !billsFullscreen
                                      ? { maxHeight: `${listHeight}px` }
                                      : undefined
                                  }
                                >
                                  <Table>
                                    <TableHeader>
                                      <TableRow className="bg-slate-50">
                                        <TableHead className="w-[100px] font-semibold">
                                          <button
                                            className="flex items-center gap-1 hover:text-blue-700 transition-colors"
                                            onClick={() => toggleSort("bill")}
                                          >
                                            Bill # <SortIcon column="bill" />
                                          </button>
                                        </TableHead>
                                        <TableHead className="min-w-[200px] font-semibold">
                                          Title
                                        </TableHead>
                                        <TableHead className="min-w-[160px] font-semibold">
                                          Primary Sponsor
                                        </TableHead>
                                        <TableHead className="w-[90px] font-semibold">
                                          <button
                                            className="flex items-center gap-1 hover:text-blue-700 transition-colors"
                                            onClick={() => toggleSort("party")}
                                          >
                                            Party <SortIcon column="party" />
                                          </button>
                                        </TableHead>
                                        <TableHead className="min-w-[140px] font-semibold">
                                          Committee
                                        </TableHead>
                                        <TableHead className="w-[110px] font-semibold">
                                          <button
                                            className="flex items-center gap-1 hover:text-blue-700 transition-colors"
                                            onClick={() => toggleSort("flag")}
                                          >
                                            Flag <SortIcon column="flag" />
                                          </button>
                                        </TableHead>
                                        <TableHead className="w-[60px] font-semibold">
                                          Link
                                        </TableHead>
                                        <TableHead className="min-w-[150px] font-semibold">
                                          Policy Assistant
                                        </TableHead>
                                        <TableHead className="min-w-[200px] font-semibold">
                                          Bill Summary
                                        </TableHead>
                                        <TableHead className="min-w-[200px] font-semibold">
                                          <span className="flex items-center gap-1">
                                            <Sparkles className="w-3.5 h-3.5 text-purple-500" />
                                            AI Summary
                                          </span>
                                        </TableHead>
                                      </TableRow>
                                    </TableHeader>
                                    <TableBody>
                                      {sortedTeamBills.map((bill) => {
                                        const meta =
                                          billMeta[bill.bill_number] || {};
                                        return (
                                          <TableRow
                                            key={bill.id}
                                            className="align-top"
                                          >
                                            <TableCell className="font-mono font-semibold text-blue-700 whitespace-nowrap">
                                              <button
                                                className="hover:underline text-left"
                                                onClick={() =>
                                                  setSelectedBill(bill)
                                                }
                                              >
                                                {bill.bill_number}
                                              </button>
                                            </TableCell>
                                            <TableCell className="text-sm text-slate-700 max-w-[280px]">
                                              <span className="line-clamp-2">
                                                {bill.title}
                                              </span>
                                            </TableCell>
                                            <TableCell className="text-sm text-slate-700 whitespace-nowrap">
                                              {bill.sponsor || "Unknown"}
                                            </TableCell>
                                            <TableCell>
                                              {bill.sponsor_party ? (
                                                <span
                                                  className={`inline-flex items-center justify-center px-2 py-0.5 rounded text-xs font-semibold ${PARTY_COLORS[bill.sponsor_party] || "bg-slate-200 text-slate-700"}`}
                                                >
                                                  {bill.sponsor_party === "D"
                                                    ? "Democrat"
                                                    : bill.sponsor_party === "R"
                                                      ? "Republican"
                                                      : bill.sponsor_party}
                                                </span>
                                              ) : (
                                                <span className="text-xs text-slate-400">
                                                  —
                                                </span>
                                              )}
                                            </TableCell>
                                            <TableCell className="text-sm text-slate-700">
                                              {bill.current_committee ? (
                                                <Badge
                                                  variant="outline"
                                                  className="text-xs font-normal"
                                                >
                                                  {bill.current_committee}
                                                </Badge>
                                              ) : (
                                                <span className="text-xs text-slate-400">
                                                  —
                                                </span>
                                              )}
                                            </TableCell>
                                            <TableCell>
                                              <Select
                                                value={meta.flag || "_none"}
                                                onValueChange={(val) =>
                                                  handleMetaChange(
                                                    bill.bill_number,
                                                    {
                                                      flag:
                                                        val === "_none"
                                                          ? null
                                                          : val,
                                                    },
                                                  )
                                                }
                                              >
                                                <SelectTrigger className="h-8 text-xs w-[100px]">
                                                  <SelectValue placeholder="—" />
                                                </SelectTrigger>
                                                <SelectContent>
                                                  <SelectItem value="_none">
                                                    <span className="text-slate-400">
                                                      None
                                                    </span>
                                                  </SelectItem>
                                                  <SelectItem value="low">
                                                    <span className="flex items-center gap-1 text-green-700">
                                                      <Shield className="w-3 h-3" />{" "}
                                                      Low Risk
                                                    </span>
                                                  </SelectItem>
                                                  <SelectItem value="high">
                                                    <span className="flex items-center gap-1 text-red-700">
                                                      <AlertTriangle className="w-3 h-3" />{" "}
                                                      High Risk
                                                    </span>
                                                  </SelectItem>
                                                </SelectContent>
                                              </Select>
                                            </TableCell>
                                            <TableCell>
                                              {billSourceLink(bill) ? (
                                                <a
                                                  href={billSourceLink(bill)}
                                                  aria-label={"Open source for " + bill.bill_number}
                                                  target="_blank"
                                                  rel="noopener noreferrer"
                                                  className="text-blue-600 hover:text-blue-800"
                                                >
                                                  <ExternalLink className="w-4 h-4" />
                                                </a>
                                              ) : (
                                                <span className="text-xs text-slate-400">
                                                  —
                                                </span>
                                              )}
                                            </TableCell>
                                            <TableCell>
                                              <Select
                                                value={
                                                  meta.policy_assistant ||
                                                  "_none"
                                                }
                                                onValueChange={(val) =>
                                                  handleMetaChange(
                                                    bill.bill_number,
                                                    {
                                                      policy_assistant:
                                                        val === "_none"
                                                          ? null
                                                          : val,
                                                    },
                                                  )
                                                }
                                              >
                                                <SelectTrigger className="h-8 text-xs w-[140px]">
                                                  <SelectValue placeholder="Assign..." />
                                                </SelectTrigger>
                                                <SelectContent>
                                                  <SelectItem value="_none">
                                                    <span className="text-slate-400">
                                                      Unassigned
                                                    </span>
                                                  </SelectItem>
                                                  {activeMembers.map((m) => (
                                                    <SelectItem
                                                      key={m.user_id}
                                                      value={m.user_id}
                                                    >
                                                      {m.email}
                                                    </SelectItem>
                                                  ))}
                                                </SelectContent>
                                              </Select>
                                            </TableCell>
                                            <TableCell>
                                              <Textarea
                                                placeholder="Add notes..."
                                                className="text-xs min-h-[60px] resize-y w-full"
                                                value={
                                                  meta.bill_summary_notes || ""
                                                }
                                                onChange={(e) =>
                                                  queryClient.setQueryData(
                                                    [
                                                      "teamBillMeta",
                                                      teamId,
                                                      state,
                                                      selectedSessionId,
                                                    ],
                                                    (/** @type {Record<string, Record<string,unknown>>} */ old) => ({
                                                      ...old,
                                                      [bill.bill_number]: {
                                                        ...(old?.[
                                                          bill.bill_number
                                                        ] || {}),
                                                        bill_summary_notes:
                                                          e.target.value,
                                                      },
                                                    }),
                                                  )
                                                }
                                                onBlur={(e) =>
                                                  handleMetaChange(
                                                    bill.bill_number,
                                                    {
                                                      bill_summary_notes:
                                                        e.target.value,
                                                    },
                                                  )
                                                }
                                              />
                                            </TableCell>
                                            <TableCell className="text-xs text-slate-600 max-w-[240px]">
                                              {bill.summary ? (
                                                <TooltipProvider>
                                                  <Tooltip>
                                                    <TooltipTrigger asChild>
                                                      <p className="line-clamp-3 cursor-help">
                                                        {bill.summary}
                                                      </p>
                                                    </TooltipTrigger>
                                                    <TooltipContent
                                                      side="left"
                                                      className="max-w-sm text-xs whitespace-pre-line"
                                                    >
                                                      {bill.summary}
                                                    </TooltipContent>
                                                  </Tooltip>
                                                </TooltipProvider>
                                              ) : (
                                                <span className="text-slate-400 italic">
                                                  No AI summary
                                                </span>
                                              )}
                                            </TableCell>
                                          </TableRow>
                                        );
                                      })}
                                    </TableBody>
                                  </Table>
                                </div>
                              </Card>
                            )}
                            {!billsFullscreen && (
                              <ResizeHandle onMouseDown={onListResizeDown} />
                            )}
                          </div>
                        )
                      ) : (
                        <div className="text-center py-8 bg-slate-50 rounded-lg border border-slate-200">
                          <Star className="w-10 h-10 text-slate-300 mx-auto mb-3" />
                          <p className="text-sm text-slate-500">
                            No team bills yet. Use "Add to Team" from the
                            Dashboard.
                          </p>
                        </div>
                      )}
                    </CollapsibleContent>
                  </div>
                </Collapsible>
              </div>
            </div>

            {/* ── Members ───────────────────────────────────────── */}
            </div>
            <div className={activeTeamTab === "members" ? "" : "hidden"}>
            <Collapsible open={membersOpen} onOpenChange={setMembersOpen}>
              <div className="space-y-3">
                <CollapsibleTrigger asChild>
                  <button className="flex items-center justify-between w-full text-left">
                    <h3 className="text-base font-semibold text-slate-900 flex items-center gap-2">
                      <Users className="w-4 h-4" />
                      Members (
                      {members.filter((m) => m.status === "active").length})
                      {isOwner &&
                        members.some(
                          (m) => m.status === "pending_approval",
                        ) && (
                          <Badge className="text-xs bg-amber-100 text-amber-700 border-amber-300 hover:bg-amber-100">
                            {
                              members.filter(
                                (m) => m.status === "pending_approval",
                              ).length
                            }{" "}
                            request
                            {members.filter(
                              (m) => m.status === "pending_approval",
                            ).length > 1
                              ? "s"
                              : ""}
                          </Badge>
                        )}
                    </h3>
                    <ChevronDown
                      className={`w-5 h-5 text-slate-500 transition-transform duration-200 ${membersOpen ? "rotate-180" : ""}`}
                    />
                  </button>
                </CollapsibleTrigger>
                <CollapsibleContent>
                  <div className="space-y-2">
                    {members.map((member) => (
                      <div
                        key={member.id}
                        className={`flex items-center justify-between p-3 rounded-lg ${
                          member.status === "pending_approval"
                            ? "bg-amber-50 border border-amber-200"
                            : "bg-slate-50"
                        }`}
                      >
                        <div className="flex items-center gap-3">
                          <div
                            className={`w-8 h-8 rounded-full flex items-center justify-center ${
                              member.status === "pending_approval"
                                ? "bg-amber-100"
                                : "bg-blue-100"
                            }`}
                          >
                            <span
                              className={`text-sm font-semibold ${
                                member.status === "pending_approval"
                                  ? "text-amber-600"
                                  : "text-blue-600"
                              }`}
                            >
                              {member.email?.[0]?.toUpperCase()}
                            </span>
                          </div>
                          <div>
                            <p className="text-sm font-medium text-slate-900">
                              {member.email}
                            </p>
                            <div className="flex items-center gap-2 mt-0.5">
                              <Badge
                                variant="outline"
                                className="text-xs capitalize"
                              >
                                {member.role === "owner" ? "owner" : member.access_role || member.role}
                              </Badge>
                              {isOwner && member.role !== "owner" && member.status === "active" && (
                                <select aria-label={"Change access for " + member.email}
                                  className="rounded border bg-white px-1 py-1 text-xs"
                                  disabled={roleMutation.isPending} value={member.access_role || "member"}
                                  onChange={event => {
                                    const role = event.target.value;
                                    if (window.confirm("Change access to " + role + " and clear previous individual grants?"))
                                      roleMutation.mutate({id:member.id, role});
                                  }}>
                                  {["viewer","member","editor","manager","admin"].map(role =>
                                    <option key={role} value={role}>{role}</option>)}
                                </select>
                              )}
                              {member.status === "pending" && (
                                <Badge
                                  variant="outline"
                                  className="text-xs text-orange-600 border-orange-200"
                                >
                                  Pending Invite
                                </Badge>
                              )}
                              {member.status === "pending_approval" && (
                                <Badge
                                  variant="outline"
                                  className="text-xs text-amber-600 border-amber-200"
                                >
                                  Wants to Join
                                </Badge>
                              )}
                            </div>
                          </div>
                        </div>
                        <div className="flex items-center gap-1">
                          {isOwner && member.status === "pending_approval" && (
                            <>
                              <Button
                                variant="ghost"
                                size="icon"
                                className="text-green-600 hover:text-green-700 hover:bg-green-50"
                                onClick={() =>
                                  approveJoinMutation.mutate(member.id)
                                }
                                disabled={
                                  approveJoinMutation.isPending ||
                                  declineJoinMutation.isPending
                                }
                                title="Approve"
                              >
                                <CheckCircle className="w-4 h-4" />
                              </Button>
                              <Button
                                variant="ghost"
                                size="icon"
                                className="text-red-500 hover:text-red-700 hover:bg-red-50"
                                onClick={() =>
                                  declineJoinMutation.mutate(member.id)
                                }
                                disabled={
                                  approveJoinMutation.isPending ||
                                  declineJoinMutation.isPending
                                }
                                title="Decline"
                              >
                                <XCircle className="w-4 h-4" />
                              </Button>
                            </>
                          )}
                          {canManage && member.role !== "owner" && (isOwner || member.access_role !== "admin") &&
                            member.user_id !== authUser?.id &&
                            member.status !== "pending_approval" && (
                              <Button
                                variant="ghost"
                                size="icon"
                                className="text-red-500 hover:text-red-700 hover:bg-red-50"
                                onClick={() =>
                                  removeMemberMutation.mutate(member.id)
                                }
                                disabled={removeMemberMutation.isPending}
                              >
                                <Trash2 className="w-4 h-4" />
                              </Button>
                            )}
                        </div>
                      </div>
                    ))}
                  </div>

                  {/* Leave team */}
                  <div className="pt-3 mt-3 border-t border-slate-200">
                    <Button
                      variant="outline"
                      size="sm"
                      className="gap-2 text-red-600 border-red-200 hover:bg-red-50"
                      onClick={handleLeaveTeam}
                    >
                      <LogOut className="w-3.5 h-3.5" />
                      {isOwner ? "Leave & Transfer Ownership" : "Leave Team"}
                    </Button>
                  </div>

                  {/* Invite (owner only) */}
                  {canManage && (
                    <div className="pt-3 mt-3 border-t border-slate-200 space-y-2">
                      <div className="flex gap-2">
                        <div className="relative flex-1">
                          <Mail className="absolute left-3 top-1/2 -translate-y-1/2 w-4 h-4 text-slate-400" />
                          <Input
                            type="email"
                            placeholder="Invite by email address..."
                            value={inviteEmail}
                            onChange={(e) => {
                              setInviteEmail(e.target.value);
                              setInviteError("");
                            }}
                            onKeyDown={(e) => {
                              if (e.key === "Enter" && inviteEmail.trim())
                                inviteMutation.mutate(inviteEmail.trim());
                            }}
                            className="pl-10"
                          />
                        </div>
                        <Button
                          onClick={() =>
                            inviteMutation.mutate(inviteEmail.trim())
                          }
                          disabled={
                            !inviteEmail.trim() || inviteMutation.isPending
                          }
                          size="sm"
                          className="bg-blue-600 hover:bg-blue-700 gap-2"
                        >
                          <UserPlus className="w-4 h-4" />
                          Invite
                        </Button>
                      </div>
                      {inviteError && (
                        <p className="text-sm text-red-600">{inviteError}</p>
                      )}
                    </div>
                  )}
                </CollapsibleContent>
              </div>
            </Collapsible>
            </div>
          </CardContent>
        </CollapsibleContent>
      </Card>

      {/* Bill Details Modal */}
      <BillDetailsModal
        bill={selectedBill}
        isOpen={!!selectedBill}
        onClose={() => setSelectedBill(null)}
        isTracked={
          selectedBill
            ? trackedBillIds.includes(selectedBill.bill_number)
            : false
        }
        onToggleTracking={() => {}}
        onBillUpdate={() => {}}
        isInTeam={
          selectedBill
            ? teamBillNumbers.includes(selectedBill.bill_number)
            : false
        }
        onAddToTeam={() => {
          if (selectedBill) removeBillMutation.mutate(selectedBill.bill_number);
        }}
        teamMeta={
          selectedBill ? billMeta[selectedBill.bill_number] || {} : undefined
        }
        onTeamMetaChange={
          selectedBill
            ? (fields) => handleMetaChange(selectedBill.bill_number, fields)
            : undefined
        }
        teamMembers={activeMembers}
        personalMeta={undefined}
        onPersonalMetaChange={undefined}
        lcTracking={
          selectedBill ? lcTrackingMap[selectedBill.bill_number] || null : null
        }
      />
    </Collapsible>
  );
}
