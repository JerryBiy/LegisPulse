import { useState } from "react"
import { Link } from "react-router-dom"
import { CalendarClock, FileStack, ListChecks, Mic } from "lucide-react"
import { date, field, labels, link, panel, primary, secondary, WorkflowPage } from "@/components/workflows/Common"

const recipes = {
  bill: {
    icon:FileStack,
    source:"Tracked bills in this workspace. Looks for a new LC number or a changed legislative status after activation.",
    draft:"A before-and-after summary with the session and source record. Review the bill documents for legal effects.",
    path:"/TrackedBills", action:"Manage tracked bills"
  },
  hearing: {
    icon:CalendarClock,
    source:"Your saved meeting agendas in this session. The lead time is measured from each scheduled meeting.",
    draft:"A private brief with the hearing time, agenda, matching bill titles and warnings about stale sources.",
    path:"/Calendar", action:"Open calendar"
  },
  followup: {
    icon:Mic,
    source:"Newly completed transcripts you can access in this workspace, including public meetings.",
    draft:"A follow-up checklist with timestamped excerpts. Check each proposed action and speaker against the recording.",
    path:"/MeetingIntelligence", action:"Review transcripts"
  },
  deadline: {
    icon:ListChecks,
    source:"Your open tasks and tasks explicitly shared with the office. Includes deadlines missed within the past day.",
    draft:"One reminder for each open task that enters the window. Completing the task clears its reminder.",
    path:"/Workspace", action:"Manage tasks"
  }
}
const zones = Intl.supportedValuesOf?.("timeZone") ?? ["America/New_York", "America/Chicago", "America/Denver", "America/Los_Angeles"]

function Recipe({ kind, rule, save }) {
  const { icon:Icon, source, draft, path, action } = recipes[kind]
  const [zone, setZone] = useState(rule?.zone || "America/New_York")
  const [lead, setLead] = useState(rule?.lead_hours ?? 24)
  const [limit, setLimit] = useState(rule?.daily_limit ?? 10)
  const active = rule?.status === "active"
  const suggested = rule?.status === "suggested"
  const manage = (status, message) => save("rule", {
    kind, id:rule?.id, version:rule?.version, status,
    lead_hours:status === "active" ? Number(lead) : rule.lead_hours,
    daily_limit:status === "active" ? Number(limit) : rule.daily_limit,
    zone:status === "active" ? zone : rule.zone
  }, message)
  return <section className={panel + " min-w-0 space-y-3"}>
    <div className="flex flex-wrap items-center gap-2">
      <Icon size={19} className="text-teal-700" aria-hidden />
      <h2 className="mr-auto text-base font-semibold text-slate-900">{labels[kind]}</h2>
      <span className={"rounded-md px-2 py-1 text-xs font-medium capitalize " +
        (active ? "bg-teal-50 text-teal-800" : "bg-slate-100")}>{rule?.status ?? "Off"}{rule && " · v" + rule.version}</span>
    </div>
    <p>{source}</p>
    <div className="rounded-lg bg-slate-50 p-3">
      <h3 className="mb-1 font-medium text-slate-900">What appears in your queue</h3>
      {draft}
    </div>
    {suggested && <p className="rounded-lg bg-amber-50 p-3 text-amber-900">{rule.reason}</p>}
    <div className="flex flex-wrap justify-between gap-2">
      <Link to={path} className={link}>{action}</Link>
      {active && <button className={link} onClick={() => save("run", { id:rule.id })}>
        {rule.attempts ? "Retry check" : "Check now"}</button>}
    </div>
    {active && <p className={"text-xs " + (rule.attempts ? "text-red-800" : "text-slate-600")}>
      {rule.attempts > 0 && "Check failed (" + rule.attempts + "). "}
      {rule.next_at ? "Next eligible check · " + date(rule.next_at) : "Automatic retries stopped. Retry when the source is available."}
    </p>}
    <details open={suggested || undefined}>
      <summary className="cursor-pointer font-medium text-slate-900">{active ? "Edit schedule or stop" : "Review schedule & enable"}</summary>
      <form className="mt-3 space-y-3" onSubmit={e => {
        e.preventDefault()
        manage("active", active ? "Schedule updated." : "Rule enabled for this workspace.")
      }}>
        <label className="block">Time zone for the daily limit
          <select className={field} value={zone} onChange={e => setZone(e.target.value)}>
            {Array.from(new Set([...zones, "UTC", zone])).map(value => <option key={value}>{value}</option>)}
          </select>
        </label>
        <div className="flex gap-3">
          <label className="flex-1">Drafts per day
            <input className={field} required type="number" min="1" max="50" value={limit} onChange={e => setLimit(e.target.value)} />
          </label>
          {["hearing","deadline"].includes(kind) && <label className="flex-1">Hours ahead
            <input className={field} required type="number" min="1" max="168" value={lead} onChange={e => setLead(e.target.value)} />
          </label>}
        </div>
        <p className="text-xs text-slate-600">Daily limits reset at local midnight. Pausing or cancelling stops new checks. Existing drafts stay in review.</p>
        <div className="flex flex-wrap gap-2">
          <button className={primary}>{active ? "Save changes" : "Enable rule"}</button>
          {active && <button type="button" className={secondary} onClick={() => manage("paused","Rule paused.")}>Pause</button>}
          {(active || rule?.status === "paused") && <button type="button" className={secondary} onClick={() => manage("cancelled","Rule cancelled.")}>Cancel rule</button>}
          {suggested && <button type="button" className={secondary} onClick={() => manage("rejected","Suggestion rejected.")}>Reject suggestion</button>}
        </div>
      </form>
    </details>
  </section>
}

function Outcomes({ data }) {
  const ratio = (count, total) => total ? Math.round(count / total * 100) + "% (" + count + "/" + total + ")" : "No sample"
  const tasks = data.tasks.filter(t => t.state !== "cancelled")
  const drafts = data.reviews.filter(d => d.rule_id)
  const decisions = data.feedback.filter(f => ["enabled","rejected"].includes(f.verdict))
  const ratings = data.feedback.filter(f => ["helpful","corrected"].includes(f.verdict))
  const checks = data.runs.map(run => Number(run.elapsed_ms)).sort((a,b) => a-b)
  const measures = [
    ["Office and personal tasks completed", ratio(tasks.filter(t => t.state === "done").length, tasks.length)],
    ["Rule drafts with a source reference", ratio(drafts.filter(d => d.source_id && d.evidence?.observed).length, drafts.length)],
    ["Suggestions accepted", ratio(decisions.filter(d => d.verdict === "enabled").length, decisions.length)],
    ["Corrections among helpful or corrected ratings", ratio(ratings.filter(d => d.verdict === "corrected").length, ratings.length)],
    ["Check duration at the 95th percentile", checks.length ? checks[Math.ceil(checks.length * .95) - 1] + " ms" : "No sample"]
  ]
  return <details className={panel}>
    <summary className="cursor-pointer font-semibold text-slate-900">Workspace outcomes</summary>
    <p className="my-3">Based on visible tasks excluding cancellations, up to 150 recent reviews, 50 feedback signals and 40 checks.
      Source references show traceability. Verify each draft against the original. These rules use no paid model calls.</p>
    <dl className="divide-y divide-slate-100">
      {measures.map(([title,value]) => <div className="flex justify-between gap-3 py-2" key={title}>
        <dt>{title}</dt><dd className="shrink-0 font-medium tabular-nums text-slate-900">{value}</dd>
      </div>)}
    </dl>
  </details>
}

export default function Automations() {
  return <WorkflowPage title="Automations" description="Each rule creates private drafts for your review. Enable only the checks you need. No emails are sent.">
    {({ data, save }) => <>
      <div className={panel + " flex flex-wrap items-center justify-between gap-3"}>
        <p>{data.scheduled ? "Active rules check about every five minutes, within daily limits." :
          "Scheduling is unavailable. Use Check now on an active rule."}</p>
        <Link className={link} to="/Workspace">Open review queue</Link>
      </div>
      <div className="grid gap-4 lg:grid-cols-2">
        {Object.keys(recipes).map(kind => {
          const rule = data.rules.find(r => r.kind === kind)
          return <Recipe key={kind + (rule?.version || 0)} kind={kind} rule={rule} save={save} />
        })}
      </div>
      <Outcomes data={data} />
      <section className={panel}>
        <h2 className="text-base font-semibold text-slate-900">Recent checks</h2>
        {!data.runs.length ? <p className="mt-2">Results will appear after your first check.</p> :
        <div className="mt-3 overflow-x-auto">
          <table className="w-full text-left text-sm">
            <caption className="sr-only">Last 40 checks in the past 30 days</caption>
            <thead><tr>{["Checked","Rule","Result","Drafts","Duration"].map(title =>
              <th key={title} scope="col" className="p-2 font-medium">{title}</th>)}</tr></thead>
            <tbody>{data.runs.map(run => <tr key={run.id} className="border-t border-slate-100">
              <td className="p-2">{date(run.occurred_at)}</td>
              <td className="p-2">{labels[run.kind]} · v{run.version}</td>
              <td className={"p-2 capitalize " + (run.issue ? "text-red-800" : "")}>{run.outcome}{run.issue && " · " + run.issue}</td>
              <td className="p-2">{run.produced}</td>
              <td className="p-2">{run.elapsed_ms} ms</td>
            </tr>)}</tbody>
          </table>
        </div>}
      </section>
    </>}
  </WorkflowPage>
}
