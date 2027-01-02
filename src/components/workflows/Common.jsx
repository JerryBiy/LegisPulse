import { sessionCaption } from "@/components/experience/priorities"
import { useLegislativeSession } from "@/lib/LegislativeSessionContext"
import { useState } from "react"
import { Link } from "react-router-dom"
import { useWorkflows } from "@/lib/workflows"
import { useWorkspace } from "@/lib/WorkspaceContext"

export const panel = "rounded-xl border border-slate-200 bg-white p-5"
export const field = "mt-1 w-full rounded-md border border-slate-300 bg-white px-3 py-2 text-sm text-slate-900"
export const primary = "rounded-lg bg-teal-700 px-3 py-2 text-sm font-medium text-white hover:bg-teal-800 disabled:opacity-50"
export const secondary = "rounded-lg border border-slate-300 bg-white px-3 py-2 text-sm font-medium text-slate-800 hover:bg-slate-50 disabled:opacity-50"
export const link = "font-medium text-teal-700 hover:underline"
export const date = stamp => stamp ? new Date(stamp).toLocaleString(undefined, {
  month:"short", day:"numeric", year:"numeric", hour:"numeric", minute:"2-digit", timeZoneName:"short"
}) : "—"

export const labels = {
  bill:"Tracked bills", hearing:"Hearing prep", followup:"Meeting follow-up",
  deadline:"Task reminders", email:"Email draft"
}

export function WorkflowPage({ title, description, children }) {
  const { selectedSession } = useLegislativeSession()
  const { selected, team } = useWorkspace()
  const { data, refresh, error, pending, act } = useWorkflows(true)
  const [notice, setNotice] = useState(null)
  async function save(action, body, success = "Saved.") {
    if (pending) return false
    setNotice(null)
    try {
      const answer = await act(action, body)
      const message = action === "run" ? "New drafts this check · " + answer.made + ". See history for details." : success
      setNotice({ message, failed:false })
      return true
    } catch (err) {
      setNotice({ message:err.message, failed:true })
      return false
    }
  }
  const pages = { Workspace:"Tasks & review", Automations:"Automations", Preferences:"Preferences" }
  return <div className="mx-auto max-w-6xl space-y-5 p-4 text-sm text-slate-700 sm:p-6">
    <div className="flex flex-wrap items-start justify-between gap-4">
      <div>
        <div className="text-xs font-medium text-teal-800">{team?.name || "Personal"} · {sessionCaption(selectedSession)}</div>
        <h1 className="mt-1 text-2xl font-semibold tracking-tight text-slate-900">{title}</h1>
        <p className="mt-2 max-w-2xl">{description}</p>
      </div>
      <nav aria-label="Related pages" className="flex flex-wrap gap-3">
        {Object.entries(pages).filter(([, name]) => name !== title).map(([path, name]) =>
          <Link key={path} to={"/" + path} className={link}>{name}</Link>)}
      </nav>
    </div>
    {notice && <div className={"sticky top-1 z-10 flex items-center justify-between gap-2 rounded-lg border p-3 " +
      (notice.failed ? "border-red-200 bg-red-50 text-red-900" : "border-teal-200 bg-teal-50 text-teal-900")}
      role={notice.failed ? "alert" : "status"}>
      {notice.message}
      <button type="button" className="underline" onClick={() => setNotice(null)}>Close</button>
    </div>}
    {error ? <div role="alert" className={panel}>{error.message} <button className={link} onClick={() => refresh()}>Retry</button></div> :
      !data ? <div role="status" className={panel}>Checking access…</div> :
      <fieldset className="min-w-0 space-y-5" disabled={pending} aria-busy={pending}>
        {children({ data, save, selected, team })}
      </fieldset>}
  </div>
}
