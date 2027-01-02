import { useEffect, useMemo, useState } from "react";
import { useQuery } from "@tanstack/react-query";
import PriorityList from "@/components/experience/PriorityList";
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
  const [personalBillNumbers, setPersonalBillNumbers] = useState([]);
  const [teamBillNumbers, setTeamBillNumbers] = useState([]);
  const [user, setUser] = useState(null);
  const status = useQuery({
    queryKey:["x-status",state],queryFn:()=>api.entities.XPost.getSyncStatus(state),
    enabled:isReady,staleTime:60000,refetchInterval:300000,retry:1
  });
  const syncStatus = status.data;
  const lastUpdate = Date.parse(syncStatus?.last_success_at || "");
  const unavailable = !status.isLoading && (status.isError || !lastUpdate || !!syncStatus?.last_error);
  const [showAllPosts, setShowAllPosts] = useState(false);

  const sessionLabel = getSessionDisplayName(selectedSession);

  useEffect(() => {
    let active = true;
    setPersonalBillNumbers([]);
    setTeamBillNumbers([]);

    if (!isReady || !selectedSessionId) {
      return () => {
        active = false;
      };
    }

    (async () => {
      try {
        const [userData, personalNumbers, teamNumbers] =
          await Promise.all([
            api.auth.me().catch(() => null),
            api.entities.TrackedBill.getNumbers(selectedSessionId, state),
            api.entities.Team.getAllTeamBillNumbers(selectedSessionId, state),
          ]);
        if (!active) return;
        setUser(userData);
        setPersonalBillNumbers(personalNumbers ?? []);
        setTeamBillNumbers(teamNumbers ?? []);
      } catch (error) {
        if (!active) return;
        console.error("Error loading X Feed data:", error);
        setPersonalBillNumbers([]);
        setTeamBillNumbers([]);
      }
    })();

    return () => {
      active = false;
    };
  }, [isReady, selectedSessionId, state]);

  const monitoredBillNumbers = useMemo(
    () => [...new Set([...personalBillNumbers, ...teamBillNumbers])],
    [personalBillNumbers, teamBillNumbers],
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
          <Link to={createPageUrl("Settings")}>
            <Button variant="outline" className="gap-2">
              <Settings className="h-4 w-4" />
              Notification Settings
            </Button>
          </Link>
        </div>

        <Card className={unavailable?"border-amber-200 bg-amber-50":"border-slate-200"}>
          <CardContent className="space-y-2 p-4 text-sm text-slate-700">
            <p role="status" className="font-semibold text-slate-900">
              {status.isLoading?"Checking X updates…":unavailable?"Live X updates are unavailable":
                "Last X update "+formatDistanceToNow(new Date(lastUpdate),{addSuffix:true})}
            </p>
            {unavailable&&<p>
              {syncStatus?.last_error&&/credit|quota|payment|402|insufficient|balance/i.test(syncStatus.last_error)
                ?"X reported a credit or payment issue. ":""}
              Check bill actions in Georgia records below. New X alerts may be missing.
            </p>}
            <div className="flex flex-wrap gap-x-4 gap-y-1">
              {officialHandles.filter(h=>/^@?[a-z0-9_]{1,15}$/i.test(h)).map(handle=>
                <a key={handle} className="font-medium text-teal-800 hover:underline" target="_blank" rel="noopener noreferrer"
                  href={"https://x.com/"+handle.replace(/^@/,"")}>{handle} ↗</a>)}
              {unavailable&&<button className="underline" onClick={()=>status.refetch()} disabled={status.isFetching}>Recheck status</button>}
            </div>
          </CardContent>
        </Card>
        {unavailable&&<PriorityList activity/>}
        <section className="space-y-3">
          <h2 className="text-lg font-semibold text-slate-900">{unavailable?"Saved X posts":"X posts"}</h2>
          <p className="text-sm text-slate-600">
            {personalBillNumbers.length} personal · {teamBillNumbers.length} team · {monitoredBillNumbers.length} {monitoredBillNumbers.length===1?"distinct bill":"distinct bills"}
            {user&&" · Alert preference "+(user.twitter_notifications_enabled===false?"off":"on")}
          </p>
        <div className="flex flex-wrap gap-2">
          <Button
            variant={!showAllPosts ? "default" : "outline"}
            onClick={() => setShowAllPosts(false)}
            className={!showAllPosts ? "bg-slate-950 hover:bg-slate-800" : ""}
          >
            My Bills (Personal + Team)
          </Button>
          <Button
            variant={showAllPosts ? "default" : "outline"}
            onClick={() => setShowAllPosts(true)}
            className={showAllPosts ? "bg-slate-950 hover:bg-slate-800" : ""}
          >
            All Official X Posts
          </Button>
        </div>

        <XFeed
          key={`${state}:${selectedSessionId || "loading"}`}
          state={state}
          sessionId={selectedSessionId}
          trackedBillNumbers={monitoredBillNumbers}
          showAllPosts={showAllPosts}
        />

        </section>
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
