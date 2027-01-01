import { useState } from "react"
import { Link } from "react-router-dom"
import { date, field, link, panel, primary, secondary, WorkflowPage } from "@/components/workflows/Common"

const types = {
  priority:["Priority keyword", "Enter one phrase to prioritize matching titles in Home and Legivo."],
  format:["Draft format", "Describe how to structure a brief, such as a one-page memo with open questions."],
  template:["Reusable template", "Save an outline for future drafts. Keep private case details out of templates."]
}

function NewMemory({ data, save }) {
  const [kind, setKind] = useState("priority")
  const [scope, setScope] = useState("personal")
  const [days, setDays] = useState("90")
  const [value, setValue] = useState("")
  async function create(e) {
    e.preventDefault()
    if (await save("memory", { kind, scope, value:value.trim(), days:Number(days) }, "Preference saved.")) {
      setScope("personal")
      setValue("")
    }
  }
  return <form className={panel + " space-y-3"} onSubmit={create}>
    <h2 className="text-base font-semibold text-slate-900">Add a preference</h2>
    <label className="block">Use
      <select className={field} value={kind} onChange={e => setKind(e.target.value)}>
        {Object.entries(types).map(([key, [name]]) => <option key={key} value={key}>{name}</option>)}
      </select>
    </label>
    <label className="block">{types[kind][1]}
      <textarea required maxLength={2000} value={value} className={field} rows={kind === "priority" ? 2 : 5} onChange={e => setValue(e.target.value)} />
    </label>
    <div className="flex flex-wrap gap-3">
      <label className="flex-1">Visibility
        <select className={field} value={scope} onChange={e => setScope(e.target.value)}>
          <option value="personal">Only me</option>
          {data.admin && <option value="organization">Entire office</option>}
        </select>
      </label>
      <label className="w-32">Days to keep
        <input className={field} type="number" required min="1" max="365" value={days} onChange={e => setDays(e.target.value)} />
      </label>
    </div>
    {scope === "organization" && <p className="rounded-lg bg-amber-50 p-3 text-amber-900">Members of this office can use this preference. Office administrators can edit or delete it.</p>}
    <button className={primary} disabled={!value.trim()}>{scope === "organization" ? "Approve & share with office" : "Save personal preference"}</button>
  </form>
}

function Memory({ item, data, save }) {
  const [value, setValue] = useState(item.value)
  const [editing, setEditing] = useState(false)
  const [confirm, setConfirm] = useState(false)
  const change = update => save("memory", { id:item.id, version:item.version, ...update }, update.status === "delete" ? "Preference deleted." : "Preference updated.")
  const enabled = item.status === "approved"
  return <li className="space-y-2 py-4">
    <p className="text-xs font-medium text-teal-800">{types[item.kind][0]} · {item.scope} · {item.status} · v{item.version}</p>
    {editing ? <>
      <textarea className={field} aria-label="Correct preference" value={value} rows={4} maxLength={2000} onChange={e => setValue(e.target.value)} />
      <div className="flex gap-2">
        <button className={primary} disabled={!value.trim()} onClick={() => change({ value:value.trim() })}>Save correction</button>
        <button className={secondary} onClick={() => { setValue(item.value); setEditing(false) }}>Cancel</button>
      </div>
    </> : <p className="whitespace-pre-wrap break-words text-slate-900">{item.value}</p>}
    <p className="text-xs leading-5 text-slate-600">{item.purpose} · Entered by {item.mine ? "you" : "an office administrator"} on {date(item.created_at)}<br />
      Updated {date(item.updated_at)} · Expires {date(item.expires_at)}</p>
    {!editing && (item.scope === "personal" || data.admin) &&
      (confirm ? <div className="flex flex-wrap items-center gap-3">
        <span>Delete this {item.scope} preference?</span>
        <button className="font-medium text-red-800" onClick={() => change({ status:"delete" })}>Delete permanently</button>
        <button className={link} onClick={() => setConfirm(false)}>Keep</button>
      </div> : <div className="flex flex-wrap gap-4">
        <button className={link} onClick={() => setEditing(true)}>Edit</button>
        <button className={link} onClick={() => change({ status:enabled ? "disabled" : "approved" })}>{enabled ? "Disable" : "Approve"}</button>
        {item.status !== "rejected" && <button className={link} onClick={() => change({ status:"rejected" })}>Reject</button>}
        <button className="font-medium text-red-800 hover:underline" onClick={() => setConfirm(true)}>Delete</button>
      </div>)}
  </li>
}

function PreferencesView({ data, save }) {
  const suggested = data.rules.filter(r => r.status === "suggested").length
  const [clear, setClear] = useState(false)
  return <>
    <section className={panel + " grid gap-5 md:grid-cols-2"}>
      <div>
        <label className="flex items-start gap-2 font-semibold text-slate-900">
          <input type="checkbox" className="mt-1" checked={data.enabled} onChange={e => save("settings", {
            enabled:e.target.checked, metrics:e.target.checked && data.metrics
          }, "Personalization updated.")} /> Use approved preferences and suggest routines
        </label>
        <p className="ml-5 mt-1">Turning this off stops feedback collection, clears pending suggestions and pauses personalization. Existing rules, tasks and saved preferences remain.</p>
      </div>
      <div>
        <label className="flex items-start gap-2 font-semibold text-slate-900">
          <input type="checkbox" className="mt-1" disabled={!data.enabled} checked={data.enabled && data.metrics}
            onChange={e => save("settings", { enabled:true, metrics:e.target.checked }, "Sharing preference updated.")} />
          Include my outcomes in aggregate metrics
        </label>
        <p className="ml-5 mt-1">Counts only, grouped across at least five consenting accounts. Comments, recipients and office data stay private. You can opt out at any time.</p>
      </div>
    </section>
    {!!suggested && <p className={panel}>Repeated actions led to {suggested} suggested {suggested === 1 ? "rule" : "rules"}. <Link to="/Automations" className={link}>Preview or reject</Link></p>}
    <div className="grid items-start gap-5 lg:grid-cols-[minmax(300px,1fr)_minmax(0,1.5fr)]">
      <NewMemory data={data} save={save} />
      <section className={panel + " min-w-0"}>
        <h2 className="text-base font-semibold text-slate-900">Saved preferences · {data.memories.length}</h2>
        {!data.enabled && <p className="my-2 font-medium text-amber-900">Personalization is off. Saved preferences are inactive for you.</p>}
        {data.memories.length ? <ul className="divide-y divide-slate-100">
          {data.memories.map(item => <Memory key={item.id + item.version} item={item} data={data} save={save} />)}
        </ul> : <p className="mt-2">No preferences have been saved in this workspace.</p>}
      </section>
    </div>
    <section className={panel}>
      <h2 className="text-base font-semibold text-slate-900">Recent feedback & decisions</h2>
      <p className="my-2">Private to you. Up to 50 recent signals appear here. They expire after one year. Forgetting a signal also clears pending suggestions.</p>
      {!!data.feedback.length && (clear ? <div className="my-3 flex flex-wrap gap-3">
        Forget all feedback in this workspace and session, including older entries?
        <button className="text-red-800 underline" onClick={async () => {
          if (await save("clear_feedback", {}, "Feedback cleared.")) setClear(false)
        }}>Confirm deletion</button>
        <button className={link} onClick={() => setClear(false)}>Cancel</button>
      </div> : <button className={link} onClick={() => setClear(true)}>Forget all feedback</button>)}
      {data.feedback.length ? <ul className="divide-y divide-slate-100">
        {data.feedback.map(f => <li key={f.id} className="flex items-start justify-between gap-4 py-3">
          <div className="min-w-0 break-words">
            <span className="font-medium capitalize text-slate-900">{f.kind} · {f.verdict}</span>
            <span className="ml-2 text-xs text-slate-600">{date(f.created_at)}</span>
            {f.comment && <p className="mt-1 whitespace-pre-wrap">{f.comment}</p>}
          </div>
          <button className={link} onClick={() => save("forget_feedback",{ id:f.id },"Feedback forgotten.")}>Forget</button>
        </li>)}
      </ul> : <p>No feedback recorded.</p>}
    </section>
  </>
}

export default function Preferences() {
  return <WorkflowPage title="Preferences" description="Control what Home and Legivo remember for this workspace and session. Your preferences guide relevance and format. Government records remain the source for factual claims.">
    {props => <PreferencesView {...props} />}
  </WorkflowPage>
}
