import { WorkspaceControls, useWorkspace } from "@/lib/WorkspaceContext";
import { pulseEnabled } from "@/components/experience/flags";
import Shell from "@/components/experience/Shell";
import { sourceLabel } from "@/services/legiscan";
import React, { useMemo } from "react";
import { Link, useLocation, useNavigate } from "react-router-dom";
import { createPageUrl } from "@/utils";
import { useAuth } from "@/lib/AuthContext";
import { useQuery } from "@tanstack/react-query";
import { api } from "@/api/apiClient";
import {
  LayoutDashboard,
  Mail,
  Building2,
  Bell,
  Settings,
  LogOut,
  Users,
  CalendarDays,
  Landmark,
  GitCompare,
  Radio,
  Menu,
  RefreshCw,
} from "lucide-react";
import {
  Sidebar,
  SidebarContent,
  SidebarGroup,
  SidebarGroupContent,
  SidebarGroupLabel,
  SidebarMenu,
  SidebarMenuButton,
  SidebarMenuItem,
  SidebarHeader,
  SidebarFooter,
  SidebarProvider,
  useSidebar,
} from "@/components/ui/sidebar";
import { Badge } from "@/components/ui/badge";
import {
  Popover,
  PopoverContent,
  PopoverTrigger,
} from "@/components/ui/popover";
import XIcon from "@/components/icons/XIcon";
import NotificationCenter from "@/components/notifications/NotificationCenter";
import SessionSelector from "@/components/legislative/SessionSelector";
import {
  getSessionDisplayName,
  useLegislativeSession,
} from "@/lib/LegislativeSessionContext";

const navigationItems = [
  {
    title: "Dashboard",
    url: createPageUrl("Dashboard"),
    icon: LayoutDashboard,
    description: "All Bills from legis.ga.gov",
  },
  {
    title: "Tracked Bills",
    url: createPageUrl("TrackedBills"),
    icon: Bell,
    description: "Your Monitored Legislation",
  },
  {
    title: "Team",
    url: createPageUrl("Team"),
    icon: Users,
    description: "Shared Bills with Your Team",
  },
  {
    title: "Calendar",
    url: createPageUrl("Calendar"),
    icon: CalendarDays,
    description: "Events & Schedule",
  },
  {
    title: "Meeting Intelligence",
    url: createPageUrl("MeetingIntelligence"),
    icon: Radio,
    description: "Live Transcripts & Meeting Alerts",
  },
  {
    title: "Committees",
    url: createPageUrl("Committees"),
    icon: Landmark,
    description: "GA House & Senate Committees",
  },
  {
    title: "Comparison",
    url: createPageUrl("Comparison"),
    icon: GitCompare,
    description: "Compare Bill Versions & Substitutes",
  },
  {
    title: "X Feed",
    url: createPageUrl("XFeed"),
    icon: XIcon,
    description: "Official Bill Movement Alerts",
  },
  {
    title: "Email Lists",
    url: createPageUrl("EmailLists"),
    icon: Mail,
    description: "Manage Client Groups",
  },
  {
    title: "Settings",
    url: createPageUrl("Settings"),
    icon: Settings,
    description: "Notification Preferences",
  },
];

export default function Layout({ children, currentPageName }) {
  return (
    <SidebarProvider>
      <AppLayout currentPageName={currentPageName}>{children}</AppLayout>
    </SidebarProvider>
  );
}

function AppLayout({ children, currentPageName: _currentPageName }) {
  const location = useLocation();
  const navigate = useNavigate();
  const { user, logout } = useAuth();
  const { visitKey } = useWorkspace();
  const { isMobile, setOpenMobile, toggleSidebar } = useSidebar();
  const {
    state,
    selectedSession,
    selectedSessionId,
    isReady,
    isSyncingAllSessions,
    allSessionSyncProgress,
    allSessionSyncFailures,
    lastAllSessionsSyncAt,
    billSource,
    allSessionSyncError,
  } = useLegislativeSession();

  // Close the mobile drawer after navigating to a tab.
  const closeMobileSidebar = React.useCallback(() => {
    if (isMobile) setOpenMobile(false);
  }, [isMobile, setOpenMobile]);

  const { data: bills = [] } = useQuery({
    queryKey: ["bills", state, selectedSessionId],
    queryFn: () => api.entities.Bill.list(selectedSessionId, undefined, state),
    // The new shell displays archive counts. Only bill views load working copies.
    enabled: isReady && !pulseEnabled,
  });

  const { data: trackedBillIds = [] } = useQuery({
    queryKey: ["trackedBills", state, selectedSessionId],
    queryFn: () => api.entities.TrackedBill.getNumbers(selectedSessionId, state),
    enabled: isReady && !!user,
  });

  const { data: userData } = useQuery({
    queryKey: ["profile"],
    queryFn: () => api.auth.me().catch(() => null),
  });

  const totalBills = bills.length;
  const trackedCount = trackedBillIds.length;
  const displayName =
    userData?.username?.trim() || userData?.name || user?.name || "User";
  const displayEmail = userData?.email || user?.email || "";
  const avatarUrl = userData?.avatar_url || "";
  const avatarFallback = displayName.slice(0, 2).toUpperCase();

  // ── LC number change notification badges ────────────────────────────────────
  const { data: lcTrackingMap = {} } = useQuery({
    queryKey: ["lcTracking", state, selectedSessionId],
    queryFn: () => api.LcTracking.getAll(selectedSessionId, state),
    enabled: isReady && !!user,
    refetchInterval: 60000,
    staleTime: 30000,
  });

  const { data: allTeamBillNumbers = [] } = useQuery({
    queryKey: ["allTeamBillNumbers", state, selectedSessionId],
    queryFn: () =>
      api.entities.Team.getAllTeamBillNumbers(selectedSessionId, state),
    enabled: isReady && !!user,
    staleTime: 60000,
    refetchInterval: 15000,
    refetchOnWindowFocus: true,
  });

  const {
    data: unreadNotificationCount = 0,
    refetch: refetchNotificationCount,
  } = useQuery({
    queryKey: ["notificationUnreadCount", state, selectedSessionId],
    queryFn: () =>
      api.entities.Notification.getUnreadCount(selectedSessionId, state),
    enabled: isReady && !!user,
    refetchInterval: 15000,
    staleTime: 5000,
    refetchOnWindowFocus: true,
  });

  const { data: unreadXAlertCount = 0, refetch: refetchXAlertCount } = useQuery({
    queryKey: ["xAlertUnreadCount", state, selectedSessionId],
    queryFn: () =>
      api.entities.Notification.getUnreadCount(
        selectedSessionId,
        state,
        "x_early_alert",
      ),
    enabled: isReady && !!user,
    refetchInterval: 15000,
    staleTime: 5000,
    refetchOnWindowFocus: true,
  });

  // Compute personal vs team unseen LC counts
  const { lcUnseenPersonalCount, lcUnseenTeamCount } = useMemo(() => {
    const personalBills = new Set(trackedBillIds);
    const teamBills = new Set(allTeamBillNumbers);

    let personal = 0;
    let team = 0;
    for (const [bn, t] of Object.entries(lcTrackingMap)) {
      if (t.previous_lc && t.previous_lc !== t.current_lc && !t.change_seen) {
        if (personalBills.has(bn)) personal++;
        if (teamBills.has(bn)) team++;
      }
    }
    return { lcUnseenPersonalCount: personal, lcUnseenTeamCount: team };
  }, [lcTrackingMap, trackedBillIds, allTeamBillNumbers]);

  // ── Team notification badge ────────────────────────────────────────────────
  const { data: teamNotifications } = useQuery({
    queryKey: ["teamNotifications"],
    queryFn: () => {
      const lastVisit = localStorage.getItem(visitKey);
      return api.entities.Team.getTeamNotifications(lastVisit);
    },
    enabled: !!user,
    refetchInterval: 30000, // poll every 30s
    staleTime: 10000,
  });

  const teamBadgeCount = useMemo(() => {
    if (!teamNotifications) return lcUnseenTeamCount;
    return (
      (teamNotifications.pendingInvites ?? 0) +
      (teamNotifications.joinRequests ?? 0) +
      (teamNotifications.unreadChats ?? 0) +
      lcUnseenTeamCount
    );
  }, [teamNotifications, lcUnseenTeamCount]);

  // ── Meeting Intelligence unseen-alert badge ────────────────────────────────
  const { data: meetingAlertCount = 0 } = useQuery({
    queryKey: ["miAlertCount", state, selectedSessionId],
    queryFn: () =>
      api.meetingIntel.alerts.getUnseenCount(selectedSessionId, state),
    enabled: isReady && !!user,
    refetchInterval: 30000,
    staleTime: 10000,
  });

  if (pulseEnabled) {
    return <Shell page={_currentPageName}
      user={{ id:user?.id, displayName, displayEmail, avatarUrl, avatarFallback }}
      badges={{ TrackedBills:lcUnseenPersonalCount, Team:teamBadgeCount,
        MeetingIntelligence:meetingAlertCount, XFeed:unreadXAlertCount }}
      unread={unreadNotificationCount}
      onNotificationChange={() => { refetchNotificationCount(); refetchXAlertCount(); }}>
      {children}
    </Shell>;
  }
  return (
    <div className="h-screen flex w-full bg-slate-50 overflow-hidden">
      <Sidebar className="border-r border-slate-200 bg-white">
        <SidebarHeader className="border-b border-slate-200 p-3">
          <div className="flex items-center gap-2.5">
            <div className="w-9 h-9 bg-gradient-to-br from-blue-600 to-blue-700 rounded-lg flex items-center justify-center shadow-sm shrink-0">
              <Building2 className="w-5 h-5 text-white" />
            </div>
            <div className="min-w-0">
              <h2 className="font-bold text-slate-900 text-base leading-tight">
                LegisPulse
              </h2>
              <p className="text-[11px] text-slate-500 font-medium leading-tight">
                Georgia Legislature
              </p>
            </div>
          </div>
        </SidebarHeader>

        <SidebarContent className="px-3 py-2 overflow-hidden">
          <SidebarGroup className="p-0">
            <SidebarGroupLabel className="text-[11px] font-semibold text-slate-500 uppercase tracking-wider px-2 py-1">
              Navigation
            </SidebarGroupLabel>
            <SidebarGroupContent>
              <SidebarMenu className="space-y-0.5">
                {navigationItems.map((item) => (
                  <SidebarMenuItem key={item.title}>
                    <SidebarMenuButton
                      asChild
                      className={`hover:bg-blue-50 hover:text-blue-700 transition-all duration-200 rounded-lg group ${
                        location.pathname === item.url
                          ? "bg-blue-50 text-blue-700 border-l-3 border-blue-600"
                          : "text-slate-700"
                      }`}
                    >
                      <Link
                        to={item.url}
                        onClick={closeMobileSidebar}
                        className="flex items-center gap-3 px-3 py-1.5"
                      >
                        <item.icon className="w-[18px] h-[18px]" />
                        <span className="font-semibold text-sm flex-1">
                          {item.title}
                        </span>
                        {item.title === "Team" && teamBadgeCount > 0 && (
                          <span className="min-w-[20px] h-5 px-1.5 flex items-center justify-center bg-red-500 text-white text-[11px] font-bold rounded-full leading-none">
                            {teamBadgeCount > 99 ? "99+" : teamBadgeCount}
                          </span>
                        )}
                        {item.title === "Tracked Bills" &&
                          lcUnseenPersonalCount > 0 && (
                            <span className="min-w-[20px] h-5 px-1.5 flex items-center justify-center bg-red-500 text-white text-[11px] font-bold rounded-full leading-none">
                              {lcUnseenPersonalCount > 99
                                ? "99+"
                                : lcUnseenPersonalCount}
                            </span>
                          )}
                        {item.title === "Meeting Intelligence" &&
                          meetingAlertCount > 0 && (
                            <span className="min-w-[20px] h-5 px-1.5 flex items-center justify-center bg-red-500 text-white text-[11px] font-bold rounded-full leading-none">
                              {meetingAlertCount > 99 ? "99+" : meetingAlertCount}
                            </span>
                          )}
                        {item.title === "X Feed" &&
                          unreadXAlertCount > 0 && (
                            <span className="min-w-[20px] h-5 px-1.5 flex items-center justify-center bg-red-500 text-white text-[11px] font-bold rounded-full leading-none">
                              {unreadXAlertCount > 99
                                ? "99+"
                                : unreadXAlertCount}
                            </span>
                          )}
                      </Link>
                    </SidebarMenuButton>
                  </SidebarMenuItem>
                ))}
              </SidebarMenu>
            </SidebarGroupContent>
          </SidebarGroup>

          <SidebarGroup className="mt-3 p-0">
            <SidebarGroupLabel className="text-[11px] font-semibold text-slate-500 uppercase tracking-wider px-2 py-1">
              Quick Stats
            </SidebarGroupLabel>
            <SidebarGroupContent>
              <div className="px-3 space-y-1.5">

                <div className="flex items-center justify-between text-sm">
                  <span
                    className="max-w-[150px] truncate text-slate-600 font-medium"
                    title={getSessionDisplayName(selectedSession)}
                  >
                    {getSessionDisplayName(selectedSession)}
                  </span>
                  <Badge variant="outline" className="text-[10px] px-1.5 py-0">
                    Active
                  </Badge>
                </div>
                <div className="flex items-center justify-between text-sm">
                  <span className="text-slate-600">Total Bills</span>
                  <span className="font-bold text-slate-900">{totalBills}</span>
                </div>
                <div className="flex items-center justify-between text-sm">
                  <span className="text-slate-600">Tracked</span>
                  <span className="font-bold text-blue-600">
                    {trackedCount}
                  </span>
                </div>
              </div>
            </SidebarGroupContent>
          </SidebarGroup>
        </SidebarContent>

        <SidebarFooter className="border-t border-slate-200 p-3">
          <div className="flex items-center gap-2">
            <button
              onClick={() => {
                closeMobileSidebar();
                navigate(createPageUrl("Settings"));
              }}
              className="flex items-center gap-3 flex-1 min-w-0 rounded-lg px-2 py-1.5 text-left hover:bg-slate-100 transition-colors"
              title="Open account settings"
            >
              <div className="w-9 h-9 rounded-full border border-slate-200 bg-slate-100 overflow-hidden shrink-0 flex items-center justify-center text-xs font-semibold text-slate-700">
                {avatarUrl ? (
                  <img
                    src={avatarUrl}
                    alt={displayName}
                    className="w-full h-full object-cover"
                  />
                ) : (
                  avatarFallback
                )}
              </div>
              <div className="flex-1 min-w-0">
                <p className="font-semibold text-slate-900 text-sm truncate">
                  {displayName}
                </p>
                <p className="text-xs text-slate-500 truncate">
                  {displayEmail}
                </p>
              </div>
            </button>
            <button
              onClick={logout}
              title="Sign out"
              className="p-1.5 rounded-lg text-slate-400 hover:text-red-600 hover:bg-red-50 transition-colors"
            >
              <LogOut className="w-4 h-4" />
            </button>
          </div>
        </SidebarFooter>
      </Sidebar>

      <main className="flex-1 flex flex-col min-h-0 min-w-0">
        <header className="bg-white border-b border-slate-200 px-4 py-3 md:hidden">
          <div className="flex items-center gap-3">
            <button
              type="button"
              onClick={toggleSidebar}
              aria-label="Open navigation menu"
              className="inline-flex h-10 w-10 items-center justify-center rounded-lg text-slate-600 hover:bg-slate-100 active:bg-slate-200 transition-colors"
            >
              <Menu className="w-5 h-5" />
            </button>
            <div className="flex items-center gap-2">
              <Building2 className="w-5 h-5 text-blue-600" />
              <h1 className="text-lg font-bold text-slate-900">LegisPulse</h1>
            </div>
          </div>
        </header>

        <section className="border-b border-blue-200 bg-blue-50/90 px-4 py-3" aria-label="Global legislative session">
          <div className="mx-auto flex max-w-7xl flex-col gap-2 lg:flex-row lg:items-center lg:justify-between">
            <div className="min-w-0">
              <WorkspaceControls />
              <div className="flex flex-wrap items-center gap-2">
                {isSyncingAllSessions && (
                  <span className="inline-flex items-center gap-1.5 text-xs font-medium text-blue-700">
                    <RefreshCw className="h-3.5 w-3.5 animate-spin" />
                    Syncing selected session {allSessionSyncProgress.completed ?? 0}/
                    {allSessionSyncProgress.total ?? 0}
                  </span>
                )}
                {!isSyncingAllSessions && lastAllSessionsSyncAt && (
                  <span className="text-xs text-slate-500">
                    {sourceLabel(billSource.source)} checked {new Date(lastAllSessionsSyncAt).toLocaleString()}
                  </span>
                )}
                {!isSyncingAllSessions && allSessionSyncFailures.length > 0 && (
                  <span className="text-xs font-medium text-red-700">
                    {allSessionSyncFailures.length} session sync
                    {allSessionSyncFailures.length === 1 ? "" : "s"} failed
                  </span>
                )}
                {!isSyncingAllSessions && allSessionSyncError && (
                  <span className="text-xs font-medium text-red-700">
                    Sync failed: {allSessionSyncError.message}
                  </span>
                )}
              </div>
              {selectedSession?.bill_count === 0 && <p className="mt-1 text-xs text-amber-800">No bills cached in this session.</p>}
            </div>
            <div className="flex w-full shrink-0 items-center gap-2 lg:w-auto">
              <Popover>
                <PopoverTrigger asChild>
                  <button
                    type="button"
                    aria-label={`Open notifications${
                      unreadNotificationCount > 0
                        ? `, ${unreadNotificationCount} unread`
                        : ""
                    }`}
                    className="relative inline-flex h-10 w-10 shrink-0 items-center justify-center rounded-lg border border-blue-200 bg-white text-slate-700 shadow-sm transition-colors hover:bg-blue-50"
                  >
                    <Bell className="h-5 w-5" />
                    {unreadNotificationCount > 0 && (
                      <span className="absolute -right-1.5 -top-1.5 flex h-5 min-w-5 items-center justify-center rounded-full bg-red-500 px-1 text-[10px] font-bold text-white">
                        {unreadNotificationCount > 99
                          ? "99+"
                          : unreadNotificationCount}
                      </span>
                    )}
                  </button>
                </PopoverTrigger>
                <PopoverContent
                  align="end"
                  className="w-[min(94vw,42rem)] border-0 p-0 shadow-xl"
                >
                  <NotificationCenter
                    userId={user?.id}
                    onChange={() => {
                      refetchNotificationCount();
                      refetchXAlertCount();
                    }}
                  />
                </PopoverContent>
              </Popover>
              <SessionSelector compact className="w-full lg:w-[300px]" />
            </div>
          </div>
        </section>

        <div className="flex-1 overflow-auto min-h-0">{children}</div>
      </main>
    </div>
  );
}
