import { useQuery, useQueryClient } from "@tanstack/react-query";
import { Link } from "react-router-dom";
import { ArrowUpRight, CalendarDays } from "lucide-react";
import { api } from "@/api/apiClient";
import { useLegislativeSession } from "@/lib/LegislativeSessionContext";
import {
  specialSessionQuery, fetchGAMeetings,
  filterMeetingsForSession, resolveLegisGaSessionMapping,
} from "@/services/legisGa";
import { meetingWorkspaceUrl } from "@/services/meetingWorkflow";
import { agendaDays, pastSession } from "./priorities";

const timeZone = "America/New_York";
const month = new Intl.DateTimeFormat("en-US",{timeZone,month:"short"});
const day = new Intl.DateTimeFormat("en-US",{timeZone,day:"numeric"});
const time = new Intl.DateTimeFormat("en-US",{timeZone,hour:"numeric",minute:"2-digit"});
const year = new Intl.DateTimeFormat("en-US",{timeZone,year:"numeric"});
const horizon = agendaDays * 86400000;
const everyFiveMinutes = 5 * 60000;

// Use Calendar's provider mapping and special-session rules before showing any
// public hearing. Personal events stay available if that provider is down.
async function upcoming(client, session, state) {
  const start = new Date();
  const end = new Date(+start + horizon);
  const first = Number(session.year_start);
  const last = Number(session.year_end || first);
  if (!first || !last) throw Error("Missing session years");
  if (pastSession(session, start) || Number(year.format(start)) > last || Number(year.format(end)) < first) return [];
  const mapping = await client.fetchQuery({
    queryKey: ["legisGaSessionMapping", state, session.session_id],
    queryFn: () => resolveLegisGaSessionMapping(session),
    staleTime: 60 * 60 * 1000,
  });
  if (!mapping?.gaSessionId) throw Error("Unverified session");
  const [windows, meetings] = await Promise.all([
    client.fetchQuery(specialSessionQuery(mapping)),
    fetchGAMeetings(start,end,null,mapping)
  ]);
  if (mapping.isSpecialSession && !windows[(mapping.specialSessionNumber || 1)-1]) throw Error("Unverified dates");
  return filterMeetingsForSession(meetings,mapping,windows);
}

export default function BriefingAgenda() {
  const { selectedSession: session, state, selectedSessionId: sid, isReady } = useLegislativeSession();
  const archived = pastSession(session);
  const client = useQueryClient();
  const shared = {enabled:isReady, refetchInterval:everyFiveMinutes, staleTime:everyFiveMinutes};
  const personal = useQuery({
    ...shared, queryKey:["calendarEvents",state,sid,"briefing"],
    queryFn: () => api.calendarEvents.list(sid, new Date().toISOString(),new Date(Date.now()+horizon).toISOString(),state),
  });
  const official = useQuery({
    ...shared, queryKey:["briefingAgenda",state,sid],
    queryFn: () => upcoming(client,session,state), retry:false,
  });
  const now = Date.now();
  const events = [
    ...(official.data || []).map(event => ({ event, privateEvent:false })),
    ...(personal.data || []).map(event => ({ event, privateEvent:true })),
  ].filter(({event}) => Date.parse(event.start_time) >= now && Date.parse(event.start_time) <= now + horizon)
    .sort((a,b) => Date.parse(a.event.start_time) - Date.parse(b.event.start_time));
  const loading = personal.isLoading || official.isLoading;
  const failed = personal.isError || official.isError;
  return <section className="lp-panel" aria-label="Upcoming meetings">
    <header className="lp-panel-head">
      <h2>{archived ? "Personal calendar" : "Next "+agendaDays+" days"}</h2>
      <Link className="lp-more" to="/Calendar">Calendar <ArrowUpRight size={14}/></Link>
    </header>
    {loading && <p className="p-5 text-sm text-slate-600" role="status">Checking calendars…</p>}
    {failed && <div className="bg-amber-50 px-5 py-3 text-sm text-amber-900" role="alert">
      {official.isError && <p>Hearing dates could not be verified.</p>}
      {personal.isError && <p>Personal calendar unavailable.</p>}
      {events.length > 0 && <p>Some times may be out of date.</p>}
      <button type="button" className="mt-1 font-semibold underline"
        onClick={() => { if (official.isError) official.refetch(); if (personal.isError) personal.refetch(); }}>Retry</button>
    </div>}
    {!loading && !failed && !events.length && <div className="px-5 py-5 text-sm leading-relaxed text-slate-600">
      <CalendarDays size={19} className="mb-2 text-teal-700" aria-hidden="true"/>
      {archived ? "No personal events in the next "+agendaDays+" days. Open Calendar for past hearings." :
        "No upcoming hearings or personal events found in this session."}
    </div>}
    {events.length > 0 && <>
      <ol className="divide-y divide-slate-100">
        {events.slice(0,5).map(({event, privateEvent}) => {
          const start = new Date(event.start_time);
          return <li key={(privateEvent ? "p" : "m")+event.id}>
            <Link className="lp-schedule-link flex items-start gap-4 px-5 py-4"
              to={privateEvent ? "/Calendar" : meetingWorkspaceUrl(event,sid,state)}
              state={privateEvent ? undefined : {meeting:event}}>
              <time className="flex w-8 shrink-0 flex-col text-center" dateTime={event.start_time}>
                <span className="text-[11px] font-semibold uppercase tracking-wide text-teal-700">{month.format(start)}</span>
                <span className="text-xl font-semibold leading-tight">{day.format(start)}</span>
              </time>
              <span className="min-w-0 text-sm">
                <span className="line-clamp-2 break-words font-semibold">{event.title || "Calendar event"}</span>
                <span className="mt-1 block text-xs leading-relaxed text-slate-600">
                  {event.all_day ? "All day" : time.format(start)+" ET"} · {privateEvent ? "Personal" : "Georgia legislature"}
                </span>
                {event.location && <span className="block truncate text-xs text-slate-500">{event.location}</span>}
              </span>
            </Link>
          </li>;
        })}
      </ol>
      {events.length > 5 && <Link className="lp-more px-5 py-3" to="/Calendar">View all {events.length} events</Link>}
    </>}
  </section>;
}
