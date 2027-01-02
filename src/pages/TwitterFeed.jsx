import { useMemo, useState } from "react";
import { useQuery } from "@tanstack/react-query";
import PriorityList from "@/components/experience/PriorityList";
import { xAvailability } from "@/components/experience/priorities";
import { api } from "@/api/apiClient";
import {
  getSessionDisplayName,
  useLegislativeSession,
} from "@/lib/LegislativeSessionContext";
import GeorgiaPress from "@/components/twitter/GeorgiaPress";
import { usePublicFeed } from "@/lib/usePublicFeed";
import saved from "@/data/georgiaPress.json";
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
  const feed = usePublicFeed("/api/updates/georgia",saved);
  const paid = feed.data?.xEnabled === true;
  const status = useQuery({
    queryKey:["x-status",state],queryFn:()=>api.entities.XPost.getSyncStatus(state),
    enabled:isReady,staleTime:60000,refetchInterval:paid?300000:false,retry:1
  });
  const syncStatus = status.data;
  const availability = xAvailability(syncStatus);
  const unavailable = !paid || status.isLoading || status.isError || availability.unavailable;
  const [section,setSection] = useState("news");
  const [postsView,setPostsView] = useState("all");
  const showAllPosts = postsView === "all";
  const showPosts = section === "x";
  const sessionLabel = getSessionDisplayName(selectedSession);
  const enabled = isReady;
  const personal = useQuery({
    queryKey:["trackedBills",state,selectedSessionId], enabled,
    queryFn:()=>api.entities.TrackedBill.getNumbers(selectedSessionId,state),
  });
  const teams = useQuery({
    queryKey:["x-team-bills",state,selectedSessionId], enabled,
    queryFn:()=>api.entities.Team.getAllTeamBillNumbers(selectedSessionId,state),
  });
  const {data:user} = useQuery({queryKey:["x-preference"],enabled:enabled && showPosts && paid,queryFn:()=>api.auth.me()});

  const monitoredBillNumbers = useMemo(
    () => [...new Set([...(personal.data || []), ...(teams.data || [])])],
    [personal.data, teams.data],
  );
  const officialHandles =
    syncStatus?.monitored_handles?.length > 0
      ? syncStatus.monitored_handles
      : DEFAULT_OFFICIAL_HANDLES;
  const handles=officialHandles.filter(h=>/^@?[a-z0-9_]{1,15}$/i.test(h));
  const latestQuery=handles.map(h=>"from:"+h.replace(/^@/,"")).join(" OR ");

  return (
    <div className="min-h-screen bg-slate-50">
      <div className="mx-auto max-w-4xl space-y-4 p-4 sm:p-6">
        <div className="flex flex-col items-start justify-between gap-4 md:flex-row md:items-center">
          <div className="flex items-center gap-4">
            <div className="rounded-lg bg-slate-950 p-3">
              <XIcon className="h-6 w-6 text-white" />
            </div>
            <div className="min-w-0">
              <h1 className="text-3xl font-bold text-slate-900">X Feed</h1>
              <p className="mt-1 text-slate-600">
                <span className="flex flex-wrap gap-x-4 text-sm">
                  {handles.map(handle=>
                    <a key={handle} className="font-medium text-teal-800 hover:underline" target="_blank" rel="noopener noreferrer"
                      href={"https://x.com/"+handle.replace(/^@/,"")}>{handle} ↗</a>)}
                </span>
              </p>
            </div>
          </div>
          {!showPosts && latestQuery && <a className="text-sm font-semibold text-teal-800 hover:underline" target="_blank" rel="noopener noreferrer"
            href={"https://x.com/search?"+new URLSearchParams({q:latestQuery,f:"live"})}>Latest on X ↗ <span className="font-normal text-slate-600">(sign-in may be required)</span></a>}
          {showPosts && paid && <Button asChild variant="outline" className="gap-2">
            <Link to={createPageUrl("Settings")}>
              <Settings className="h-4 w-4" />
              Notification Settings
            </Link>
          </Button>}
        </div>

        <div className="flex flex-wrap gap-2" role="group" aria-label="Georgia updates">
          {[["news","Press releases"],["activity","Bill activity"],["x",unavailable?"Saved X posts":"X posts"]].map(([key,label])=>
            <Button key={key} type="button" aria-pressed={section===key} variant={section===key?"default":"outline"}
              className={section===key?"bg-teal-800 hover:bg-teal-900":""} onClick={()=>setSection(key)}>{label}</Button>)}
        </div>
        {section==="news" && <GeorgiaPress feed={feed} session={selectedSession} numbers={monitoredBillNumbers}
          trackingReady={!!personal.data && !!teams.data && !personal.isError && !teams.isError}/>}
        {section==="activity" && <PriorityList activity/>}
        {showPosts && <section className="space-y-3">
          <h2 className="text-lg font-semibold text-slate-900">{sessionLabel}</h2>
          <p className="text-sm text-slate-600" role="status">
            {feed.isError?"Showing saved posts. Open the accounts above for new posts.":
            feed.isLoading?"Checking update sources…":!paid?"Automatic X collection and X alerts are off. Open the accounts above for new posts.":
            status.isLoading?"Checking X updates…":unavailable?
            (availability.credits?"X reported a credit or payment issue. ":"Live X updates are unavailable. ")+"Showing saved posts.":
            "Last X update "+formatDistanceToNow(new Date(availability.updated),{addSuffix:true})}
          </p>
          {personal.isError || teams.isError ? <p role="alert" className="text-sm text-amber-800">Some bill tracking information could not load.</p> :
          personal.data && teams.data && <p className="text-sm text-slate-600">
            {personal.data.length} personal · {teams.data.length} team · {monitoredBillNumbers.length} {monitoredBillNumbers.length===1?"distinct bill":"distinct bills"}
            {paid&&user&&" · Alert preference "+(user.twitter_notifications_enabled===false?"off":"on")}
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
        {showPosts && paid && <details className="rounded-xl border border-slate-200 bg-white p-4">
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
        </details>}
      </div>
    </div>
  );
}
