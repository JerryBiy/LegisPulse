import { useMemo, useState } from "react";
import { useQuery } from "@tanstack/react-query";
import PriorityList from "@/components/experience/PriorityList";
import { xAvailability } from "@/components/experience/priorities";
import { api } from "@/api/apiClient";
import {
  getSessionDisplayName,
  useLegislativeSession,
} from "@/lib/LegislativeSessionContext";
import { Card, CardContent } from "@/components/ui/card";
import { Button } from "@/components/ui/button";
import XIcon from "@/components/icons/XIcon";
import { Settings } from "lucide-react";
import XFeed from "../components/twitter/TwitterFeed";
import { Link } from "react-router-dom";
import { createPageUrl } from "@/utils";
import { formatDistanceToNow } from "date-fns";

const DEFAULT_OFFICIAL_HANDLES = ["@GAHouseHub", "@GASenatePress"];

export default function XFeedPage() {
  const { state, selectedSession, selectedSessionId, isReady } =
    useLegislativeSession();
  const status = useQuery({
    queryKey:["x-status",state],queryFn:()=>api.entities.XPost.getSyncStatus(state),
    enabled:isReady,staleTime:60000,refetchInterval:300000,retry:1
  });
  const syncStatus = status.data;
  const availability = xAvailability(syncStatus);
  const unavailable = !status.isLoading && (status.isError || availability.unavailable);
  const [postsView, setPostsView] = useState(null);
  const showAllPosts = postsView === "all";
  const showPosts = !status.isLoading && (!unavailable || postsView !== null);

  const sessionLabel = getSessionDisplayName(selectedSession);
  const enabled = showPosts && isReady;
  const personal = useQuery({
    queryKey:["trackedBills",state,selectedSessionId], enabled,
    queryFn:()=>api.entities.TrackedBill.getNumbers(selectedSessionId,state),
  });
  const teams = useQuery({
    queryKey:["x-team-bills",state,selectedSessionId], enabled,
    queryFn:()=>api.entities.Team.getAllTeamBillNumbers(selectedSessionId,state),
  });
  const {data:user} = useQuery({queryKey:["x-preference"],enabled,queryFn:()=>api.auth.me()});

  const monitoredBillNumbers = useMemo(
    () => [...new Set([...(personal.data || []), ...(teams.data || [])])],
    [personal.data, teams.data],
  );
  const officialHandles =
    syncStatus?.monitored_handles?.length > 0
      ? syncStatus.monitored_handles
      : DEFAULT_OFFICIAL_HANDLES;

  return (
    <div className="min-h-screen bg-slate-50">
      <div className="mx-auto max-w-5xl space-y-6 p-6">
        <div className="flex flex-col items-start justify-between gap-4 md:flex-row md:items-center">
          <div className="flex items-center gap-4">
            <div className="rounded-lg bg-slate-950 p-3">
              <XIcon className="h-6 w-6 text-white" />
            </div>
            <div>
              <h1 className="text-3xl font-bold text-slate-900">X Feed</h1>
              <p className="mt-1 text-slate-600">
                Georgia legislative accounts · {sessionLabel}
              </p>
            </div>
          </div>
          {showPosts && <Button asChild variant="outline" className="gap-2">
            <Link to={createPageUrl("Settings")}>
              <Settings className="h-4 w-4" />
              Notification Settings
            </Link>
          </Button>}
        </div>

        <Card className={unavailable?"border-amber-200 bg-amber-50":"border-slate-200"}>
          <CardContent className="space-y-2 p-4 text-sm text-slate-700">
            <p role="status" className="font-semibold text-slate-900">
              {status.isLoading?"Checking X updates…":unavailable?"Live X updates are unavailable":
                "Last X update "+formatDistanceToNow(new Date(availability.updated),{addSuffix:true})}
            </p>
            {unavailable&&<p>
              {availability.credits ? "X reported a credit or payment issue. " : ""}
              {Number.isFinite(availability.updated) && "Last successful check "+formatDistanceToNow(new Date(availability.updated),{addSuffix:true})+". "}
              Use Georgia bill records below or open the accounts directly.
            </p>}
            <div className="flex flex-wrap gap-x-4 gap-y-1">
              {officialHandles.filter(h=>/^@?[a-z0-9_]{1,15}$/i.test(h)).map(handle=>
                <a key={handle} className="font-medium text-teal-800 hover:underline" target="_blank" rel="noopener noreferrer"
                  href={"https://x.com/"+handle.replace(/^@/,"")}>{handle} ↗</a>)}
              {unavailable&&<Link className="font-medium text-teal-800 hover:underline" to="/TrackedBills">Tracked bills &amp; changes</Link>}
              {unavailable&&!availability.credits&&<button className="underline" onClick={()=>status.refetch()} disabled={status.isFetching}>Recheck status</button>}
            </div>
          </CardContent>
        </Card>
        {unavailable&&<PriorityList activity/>}
        {unavailable && !showPosts && <div className="flex flex-wrap items-center justify-between gap-2 rounded-xl border border-slate-200 bg-white p-4">
          <h2 className="font-semibold text-slate-900">Saved X posts</h2>
          <Button variant="outline" onClick={()=>setPostsView("all")}>All Official X Posts</Button>
        </div>}
        {showPosts && <section className="space-y-3">
          <h2 className="text-lg font-semibold text-slate-900">{unavailable?"Saved X posts":"X posts"}</h2>
          {personal.isError || teams.isError ? <p role="alert" className="text-sm text-amber-800">Some bill tracking information could not load.</p> :
          personal.data && teams.data && <p className="text-sm text-slate-600">
            {personal.data.length} personal · {teams.data.length} team · {monitoredBillNumbers.length} {monitoredBillNumbers.length===1?"distinct bill":"distinct bills"}
            {user&&" · Alert preference "+(user.twitter_notifications_enabled===false?"off":"on")}
          </p>}
        <div className="flex flex-wrap gap-2">
          <Button
            variant={!showAllPosts ? "default" : "outline"}
            onClick={() => setPostsView("mine")}
            className={!showAllPosts ? "bg-slate-950 hover:bg-slate-800" : ""}
          >
            My Bills (Personal + Team)
          </Button>
          <Button
            variant={showAllPosts ? "default" : "outline"}
            onClick={() => setPostsView("all")}
            className={showAllPosts ? "bg-slate-950 hover:bg-slate-800" : ""}
          >
            All Official X Posts
          </Button>
        </div>

        {(!showAllPosts && (personal.isLoading || teams.isLoading)) ? <p role="status">Checking tracked bills…</p> : <XFeed
          key={`${state}:${selectedSessionId || "loading"}`}
          state={state}
          sessionId={selectedSessionId}
          trackedBillNumbers={monitoredBillNumbers}
          showAllPosts={showAllPosts}
          savedOnly={unavailable}
        />}

        </section>}
        <details className="rounded-xl border border-slate-200 bg-white p-4">
            <summary className="cursor-pointer text-sm font-semibold text-slate-900">How X alerts work</summary>
            <ul className="list-disc space-y-2 pl-5 text-sm text-slate-700">
              <li>When connected, the feed checks House and Senate posts automatically.</li>
              <li>
                Bill references are classified by session, bill type, and bill
                number. Ambiguous posts are left out.
              </li>
              <li>
                Meaningful movements create one notification for each personal
                tracker and active member of a team containing that bill.
              </li>
              <li>
                The next refresh checks the bill against Georgia’s official records.
              </li>
            </ul>
        </details>
      </div>
    </div>
  );
}
