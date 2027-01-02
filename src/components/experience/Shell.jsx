import { lazy, Suspense, useEffect, useState } from "react";
import { Link, useLocation } from "react-router-dom";
import {
  ArrowUpRight, Bell, BookOpen, Building2, CalendarDays, ChevronDown,
  House, Landmark, LogOut, Menu, PanelLeft, Settings2, Sparkles, UsersRound, Workflow, X,
} from "lucide-react";
import { useAuth } from "@/lib/AuthContext";
import { useWorkspace, WorkspaceControls } from "@/lib/WorkspaceContext";
import { useLegislativeSession } from "@/lib/LegislativeSessionContext";
import { sourceLabel } from "@/services/legiscan";
import SessionSelector from "@/components/legislative/SessionSelector";
import { Sidebar, useSidebar } from "@/components/ui/sidebar";
import { Popover, PopoverTrigger, PopoverContent } from "@/components/ui/popover";
import { Sheet, SheetTrigger, SheetContent, SheetTitle, SheetDescription } from "@/components/ui/sheet";
import NotificationCenter from "@/components/notifications/NotificationCenter";
import { ViewBoundary } from "./ViewBoundary";
import { civicEnabled } from "./flags";
import { legivoIntent } from "./legivoIntent";
import { legivoContext } from "./priorities";
import "./experience.css";

const LegivoPanel = lazy(() => import("@/components/legivo/LegivoPanel"));
const sections = [
  { title: "Home", icon: House, path: "Home" },
  { title: "Legivo", icon: Sparkles, path: "Legivo" },
  { title: "Intelligence", icon: Landmark, path: "Dashboard", children: [
    ["Dashboard","Bills & resolutions"], ["TrackedBills","Tracked bills"],
    ["Comparison","Compare versions"], ["Committees","Committees"], ["XFeed","X feed"],
  ] },
  { title: "Meetings", icon: CalendarDays, path: "Calendar", children: [
    ["Calendar","Calendar"], ["MeetingIntelligence","Meeting intelligence"],
  ] },
  { title: "Workspace", icon: UsersRound, path: "Workspace", children: [
    ["Workspace","Tasks & review"], ["Team","Team"], ["EmailLists","Email lists"],
  ] },
  { title:"Knowledge", icon: BookOpen, path: "Knowledge" },
  { title:"Automations", icon: Workflow, path: "Automations" },
  ...(civicEnabled ? [{title:"City pilot", icon: Building2, path:"Civic"}] : []),
  { title:"Settings", icon: Settings2, path: "Settings", children:[
    ["Settings","Account & alerts"], ["Preferences","Preferences"],
  ] },
];

function Count({ value }) {
  return value > 0 ? <span className="lp-count">{value > 99 ? "99+" : value}</span> : null;
}

function Navigation({ page, user, badges }) {
  const { logout } = useAuth();
  const { team } = useWorkspace();
  const { isMobile, setOpenMobile, open:railOpen } = useSidebar();
  const close = () => { if (isMobile) setOpenMobile(false); };
  const active = { TwitterFeed:"XFeed", MeetingWorkspace:"Calendar", BillForm:"Dashboard" }[page] || page;
  const [expanded, setExpanded] = useState({});
  const { selectedSession } = useLegislativeSession();

  if (!railOpen && !isMobile) return <Sidebar />;
  return <Sidebar>
    <div className="lp-rail">
      {isMobile && <>
        <SheetTitle className="sr-only">LegisPulse navigation</SheetTitle>
        <SheetDescription className="sr-only">Select a workspace tool or page.</SheetDescription>
      </>}
      <header className="lp-brand">
        <Link to="/" onClick={close}>
          <svg viewBox="0 0 36 36" width="34" height="34" fill="none" aria-hidden="true">
            <rect width="36" height="36" rx="10" fill="#7be6d1" />
            <g stroke="#102d36" strokeWidth="2.2" strokeLinecap="round" strokeLinejoin="round">
              <path d="M7 13 18 7l11 6H7ZM9 28h18M10 17v7m16-7v7" />
              <path d="M14 21h1l2-4 2 7 2-5 1 2" />
            </g>
          </svg>
          LegisPulse
        </Link>
        {isMobile && <button onClick={close} aria-label="Close navigation menu"><X size={19} /></button>}
      </header>
      <nav className="lp-nav" aria-label="Primary">
        {sections.map(({title, path, icon: Icon, children: items}) => {
          const selected = active === path || items?.some(([key]) => active === key);
          const open = expanded[path] ?? (selected || path === "Dashboard");
          const groupCount = items?.reduce((n,[key]) => n + (badges[key] || 0),0) || 0;
          return <div key={path}>
            <div className={"lp-nav-row" + (selected ? " is-active" : "")}>
              <Link {...(path === "Legivo" ? legivoIntent : {})} onClick={close} to={path === "Home" ? "/" : "/" + path}
                aria-current={active === path && !(items && open) ? "page" : undefined}>
                <Icon size={18} strokeWidth={1.75} aria-hidden="true" />
                {title}
                {!open && <Count value={groupCount} />}
              </Link>
              {items && <button type="button" aria-label={(open ? "Collapse " : "Expand ") + title}
                aria-expanded={open} aria-controls={"nav-"+path}
                onClick={() => setExpanded({...expanded,[path]:!open})}>
                <ChevronDown size={15} className={open ? "" : "-rotate-90"} />
              </button>}
            </div>
            {items && <div id={"nav-"+path} className="lp-subnav" hidden={!open}>
              {items.map(([key, label]) => <Link key={key} to={"/"+key} onClick={close}
                aria-current={active === key ? "page" : undefined}>
                {label}<Count value={badges[key]} />
              </Link>)}
            </div>}
          </div>;
        })}
      </nav>
      <div className="lp-rail-meta">
        <span>{team ? team.access + " access" : "Personal workspace"}</span>
        <span>{selectedSession?.bill_count != null ? Number(selectedSession.bill_count).toLocaleString("en-US") + " archived bills" : "Archive count unavailable"}</span>
      </div>
      <footer className="lp-account">
        <Link to="/Settings" title="Account settings" onClick={close}>
          <span className="lp-avatar">{user.avatarUrl
            ? <img alt="" src={user.avatarUrl} referrerPolicy="no-referrer" /> : user.avatarFallback}</span>
          <span className="min-w-0">
            <span className="block truncate font-semibold">{user.displayName}</span>
            <span className="block truncate text-xs text-slate-400">{user.displayEmail}</span>
          </span>
        </Link>
        <button onClick={logout} title="Sign out" aria-label="Sign out"><LogOut size={16} /></button>
      </footer>
    </div>
  </Sidebar>;
}

function Assistant({ page }) {
  const location = useLocation();
  const { selected } = useWorkspace();
  const [open,setOpen] = useState(false);
  useEffect(() => setOpen(false), [location.key]);
  const context = legivoContext(page, location.search, selected);
  const full = "/Legivo?" + new URLSearchParams({...context, state:selected.state, sessionId:String(selected.session_id)});
  return <Sheet open={open} onOpenChange={setOpen}>
    <SheetTrigger asChild>
      <button {...legivoIntent} type="button" className="lp-ask" aria-label="Ask Legivo">
        <Sparkles size={16} aria-hidden="true" /><span>Ask Legivo</span>
      </button>
    </SheetTrigger>
    <SheetContent className="flex w-full flex-col gap-0 overflow-hidden p-0 sm:max-w-[440px]">
      <div className="border-b border-slate-200 px-5 py-4">
        <div className="mr-7 flex items-center justify-between">
          <SheetTitle className="flex items-center gap-2 text-base text-slate-900"><Sparkles className="text-teal-700" size={17} />Legivo</SheetTitle>
          <Link className="flex items-center gap-1 text-sm font-semibold text-teal-700" to={full}>Full view <ArrowUpRight size={15} /></Link>
        </div>
        <SheetDescription className="sr-only">Ask about this page in the selected workspace and session.</SheetDescription>
      </div>
      <div className="min-h-0 flex-1 overflow-auto p-5">
        <ViewBoundary><Suspense fallback={<p role="status">Opening Legivo…</p>}><LegivoPanel {...context} /></Suspense></ViewBoundary>
      </div>
    </SheetContent>
  </Sheet>;
}

function SyncStatus() {
  const {isSyncingAllSessions,billSource,billSyncPaused,allSessionSyncError} = useLegislativeSession();
  if (isSyncingAllSessions) return <div role="status" className="lp-status">Checking the selected Georgia session…</div>;
  if (billSyncPaused) return <div role="status" className="lp-status is-error">Offline · Showing stored bills</div>;
  const checked = billSource?.checkedAt ? new Date(billSource.checkedAt).toLocaleString() : null;
  if (allSessionSyncError || billSource?.stale) return <div role="status" className="lp-status is-error">
    {billSource?.reason === "unpublished" && !allSessionSyncError
      ? "Georgia has not published this session yet."
      : "Georgia refresh unavailable. Stored bills may be out of date."}
    {checked && !allSessionSyncError && billSource?.reason !== "unpublished" && " Source checked "+checked+"."}
    {" "}<Link to="/Dashboard">Review bills</Link>
  </div>;
  return checked ? <div className="lp-status">
    {sourceLabel(billSource.source)} checked · {checked}
    {billSource.archiveOnly > 0 && " · "+billSource.archiveOnly.toLocaleString()+" from the archive only"}
  </div> : null;
}

export default function Shell({children, page, user, badges, unread, onNotificationChange}) {
  const {toggleSidebar,isMobile,open,openMobile} = useSidebar();
  return <div className="lp-shell">
    <a className="lp-skip" href="#lp-main">Skip to content</a>
    <Navigation key={page} page={page} user={user} badges={badges} />
    <div className="lp-canvas">
      <header aria-label="Global legislative session" className="lp-context">
        <button type="button" className="lp-rail-toggle" aria-expanded={isMobile ? openMobile : open} aria-label={isMobile ? "Open navigation menu" : "Toggle navigation"} onClick={toggleSidebar}>
          {isMobile ? <Menu size={20}/> : <PanelLeft size={18}/>}
        </button>
        <WorkspaceControls compact />
        <SessionSelector compact integrated className="lp-control lp-session" />
        <div className="lp-utilities">
          <Popover>
            <PopoverTrigger asChild>
              <button type="button" className="lp-bell" aria-label={"Open notifications" + (unread ? ", " + unread + " unread" : "")}>
                <Bell size={18} /><Count value={unread} />
              </button>
            </PopoverTrigger>
            <PopoverContent align="end" className="w-[min(94vw,42rem)] border-0 p-0 shadow-xl">
              <NotificationCenter userId={user.id} onChange={onNotificationChange} />
            </PopoverContent>
          </Popover>
          {page !== "Legivo" && <Assistant page={page} />}
        </div>
      </header>
      <SyncStatus />
      <main id="lp-main" tabIndex={-1} className="min-h-0 min-w-0 flex-1 overflow-auto">{children}</main>
    </div>
  </div>;
}
