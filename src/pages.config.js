import { lazy } from "react";
import { civicEnabled, pulseEnabled } from "./components/experience/flags";
import BillForm from "./pages/BillForm";
import Calendar from "./pages/Calendar";
import Committees from "./pages/Committees";
import Comparison from "./pages/Comparison";
import Dashboard from "./pages/Dashboard";
import EmailLists from "./pages/EmailLists";
import MeetingIntelligence from "./pages/MeetingIntelligence";
import MeetingWorkspace from "./pages/MeetingWorkspace";
import Settings from "./pages/Settings";
import Team from "./pages/Team";
import TrackedBills from "./pages/TrackedBills";
import XFeed from "./pages/XFeed";
import __Layout from "./Layout.jsx";

export const PAGES = {
  ...(pulseEnabled ? {
    Home: lazy(() => import("./pages/Home")),
    Legivo: lazy(() => import("./pages/Legivo")),
    Knowledge: lazy(() => import("./pages/Knowledge")),
    Automations: lazy(() => import("./pages/Automations")),
    Workspace: lazy(() => import("./pages/Workspace")),
    Preferences: lazy(() => import("./pages/Preferences")),
    ...(civicEnabled ? { Civic: lazy(() => import("./pages/Civic")) } : {}),
  } : {}),
  BillForm: BillForm,
  Calendar: Calendar,
  Committees: Committees,
  Comparison: Comparison,
  Dashboard: Dashboard,
  EmailLists: EmailLists,
  MeetingIntelligence: MeetingIntelligence,
  MeetingWorkspace: MeetingWorkspace,
  Settings: Settings,
  Team: Team,
  TrackedBills: TrackedBills,
  XFeed: XFeed,
  // Preserve existing bookmarks while the visible route moves to /xfeed.
  TwitterFeed: XFeed,
};

export const pagesConfig = {
  mainPage: pulseEnabled ? "Home" : "Dashboard",
  Pages: PAGES,
  Layout: __Layout,
};
