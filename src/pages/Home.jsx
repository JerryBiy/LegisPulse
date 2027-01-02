import { Link } from "react-router-dom";
import {
  ArrowRight, BookOpen, CalendarDays, FileText, GitCompare, Landmark,
  MessagesSquare, Newspaper, ScrollText, Sparkles, UsersRound,
} from "lucide-react";
import { Button } from "@/components/ui/button";
import { useWorkspace, profiles } from "@/lib/WorkspaceContext";
import { useLegislativeSession } from "@/lib/LegislativeSessionContext";
import { ViewBoundary } from "@/components/experience/ViewBoundary";
import { legivoIntent } from "@/components/experience/legivoIntent";
import { pastSession, professionalViews, sessionCaption } from "@/components/experience/priorities";
import WorkspaceSetup from "@/components/experience/WorkspaceSetup";
import PriorityList from "@/components/experience/PriorityList";
import BriefingAgenda from "@/components/experience/BriefingAgenda";
import AttentionFeed from "@/components/workflows/AttentionFeed";

const dateLabel = new Intl.DateTimeFormat("en-US", {
  timeZone: "America/New_York", weekday: "long", month: "long", day: "numeric", year: "numeric",
});

const shortcuts = {
  staff: [
    [FileText, "Assignments & approvals", "/Workspace"],
    [MessagesSquare, "Team chat, notes & files", "/Team"],
    [CalendarDays, "Meeting preparation", "/MeetingIntelligence"],
  ],
  representative: [
    [Landmark, "Committee assignments", "/Committees"],
    [ScrollText, "Tracked bills & changes", "/TrackedBills"],
    [CalendarDays, "Hearings & agendas", "/Calendar"],
  ],
  senator: [
    [CalendarDays, "Hearings & agendas", "/Calendar"],
    [UsersRound, "Committee assignments", "/Committees"],
    [GitCompare, "Compare versions", "/Comparison"],
  ],
  analyst: [
    [BookOpen, "Research sources", "/Knowledge"],
    [GitCompare, "Compare bill versions", "/Comparison"],
    [Newspaper, "Tracked updates", "/TrackedBills"],
  ],
};

function Shortcuts({profile}) {
  return <section className="lp-panel">
    <header className="lp-panel-head"><h2>{profile === "staff" ? "Office work" :
      profile === "analyst" ? "Research tools" : "Member resources"}</h2></header>
    <ul className="divide-y divide-slate-100">
      {shortcuts[profile].map(([Icon,title,url]) =>
        <li key={url}>
          <Link className="lp-schedule-link flex items-center gap-3 px-5 py-3.5 text-sm font-medium text-slate-800" to={url}>
            <Icon className="shrink-0 text-teal-700" size={17} aria-hidden="true" />
            {title}
            <ArrowRight size={14} className="ml-auto shrink-0 text-slate-400" aria-hidden="true"/>
          </Link>
        </li>)}
    </ul>
  </section>;
}

export default function Home() {
  const {selected,team} = useWorkspace();
  const {selectedSession} = useLegislativeSession();
  const profile = selected.profile;
  const view = professionalViews[profile];
  const assistant = new URLSearchParams({
    from:"Home",intent:view.intent,state:selected.state,sessionId:String(selected.session_id),
  });
  return <div className="lp-home">
    <header className="mb-6 flex flex-wrap items-end justify-between gap-x-6 gap-y-4">
      <div>
        <p className="mb-2 text-xs font-semibold uppercase tracking-wider text-teal-700">
          {pastSession(selectedSession) ? "Past session · "+sessionCaption(selectedSession) : dateLabel.format(new Date())}
        </p>
        <h1>{view.title}</h1>
        <p className="mt-2 text-sm text-slate-600">
          {profiles[profile]} · {team ? team.name+" · "+team.access+" access" : "Personal workspace"}
        </p>
      </div>
      <div className="flex flex-wrap items-center gap-2">
        <WorkspaceSetup />
        <Button asChild className="rounded-lg bg-slate-900 shadow-none hover:bg-slate-700">
          <Link {...legivoIntent} to={"/Legivo?"+assistant}><Sparkles size={16}/>{view.action}</Link>
        </Button>
      </div>
    </header>
    <div className="lp-home-grid">
      <div>
        {profile === "staff" && <ViewBoundary><AttentionFeed /></ViewBoundary>}
        <ViewBoundary><PriorityList /></ViewBoundary>
        {profile !== "staff" && <ViewBoundary><AttentionFeed /></ViewBoundary>}
      </div>
      <aside aria-label="Schedule and tools">
        {profile === "analyst" && <Shortcuts profile={profile} />}
        <ViewBoundary><BriefingAgenda /></ViewBoundary>
        {profile !== "analyst" && <Shortcuts profile={profile} />}
      </aside>
    </div>
  </div>;
}
