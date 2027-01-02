import { useState } from "react"
import { Link, useLocation, useSearchParams } from "react-router-dom"
import { ClipboardList, ListChecks } from "lucide-react"
import { billInQuestion, billLabel, normalizeBill, safeSource } from "@/lib/legivoEvidence"
import { taskSource, taskLimit } from "@/lib/legivoFollowup"
import { currentScope } from "@/lib/supabase"
import VersionReview from "@/components/bills/VersionReview"
import { date, field, labels, link, panel, primary, secondary, WorkflowPage } from "@/components/workflows/Common"

function TaskSource({title}) {
  const source = taskSource(title)
  return source && <a className={link+" ml-2"} href={source.href} target="_blank" rel="noopener noreferrer">Read p. {source.page}</a>
}

function Tasks({ data, save, selectedTask, draft, bill, selected, followUp }) {
  const [all, setAll] = useState(false)
  const [title, setTitle] = useState(followUp?.title || (bill ? "Follow up on " + billLabel(bill) : ""))
  const [time, setTime] = useState("")
  const [shared, setShared] = useState(false)
  const TitleField = followUp ? "textarea" : "input"
  const tasks = data.tasks.filter(t => all || t.state === "open" || t.id === selectedTask)
  async function add(event) {
    event.preventDefault()
    if (await save("task", { title:title.trim(), shared, due_at:time ? new Date(time).toISOString() : null }, "Task added.")) {
      setTime("")
      setTitle("")
      setShared(false)
    }
  }
  return <section className={panel + " min-w-0 space-y-4"}>
    <div className="flex items-center gap-2">
      <ListChecks size={18} className="text-teal-700" aria-hidden />
      <h2 className="mr-auto text-base font-semibold text-slate-900">Tasks</h2>
      <button className={link} onClick={() => setAll(!all)}>{all ? "Show open" : "Show all"}</button>
    </div>
    <form className="space-y-3" onSubmit={add}>
      <label className="block">New task
        <TitleField rows={followUp ? 4 : undefined} id="new-workspace-task" className={field} value={title} required maxLength={taskLimit} placeholder="Prepare a hearing checklist" onChange={e => setTitle(e.target.value)} />
      </label>
      {followUp?.original && title === followUp.title && <details className="text-xs leading-5 text-slate-600">
        <summary className="cursor-pointer">Shortened to fit {taskLimit} characters · Show original</summary>
        <p className="break-words">{followUp.original}</p>
      </details>}
      <TaskSource title={title}/>
      {draft && <button type="button" className={link} onClick={() => {setTitle(("Follow up · " + draft.title).slice(0,taskLimit));document.getElementById("new-workspace-task")?.focus()}}>Use draft title</button>}
      <label className="block">Due date and time <span className="text-xs">(local, optional)</span>
        <input className={field + " min-w-0"} type="datetime-local" value={time} onChange={e => setTime(e.target.value)} />
      </label>
      <div className="flex flex-wrap items-center justify-between gap-3">
        {data.collaborate ? <label className="flex items-center gap-2">
          <input type="checkbox" checked={shared} onChange={e => setShared(e.target.checked)} /> Share task with office
        </label> : <span className="text-xs text-slate-600">Visible only to you</span>}
        <button disabled={!title.trim()} className={primary}>Add task</button>
      </div>
    </form>
    {selectedTask && !tasks.some(t => t.id === selectedTask) && <p role="status">That task is unavailable in this workspace.</p>}
    {tasks.length ? <ul className="divide-y divide-slate-100">
      {tasks.map(task => {
        const number=billInQuestion(task.title)
        return <li key={task.id} className={"space-y-2 py-3 " + (task.id === selectedTask ? "rounded-md bg-teal-50 px-2" : "")}>
        <p className="break-words font-medium text-slate-900">{task.title}</p>
        <p className="text-xs text-slate-600">
          {task.shared ? "Shared" : "Private"} · {task.state}
          {number&&<Link className={link+" ml-2"} to={"/Dashboard?bill="+number+"&session="+selected.session_id}>Open {billLabel(number)}</Link>}
          <TaskSource title={task.title}/>
          {task.due_at && <span className={task.state === "open" && Date.parse(task.due_at) < Date.now() ? "font-medium text-red-800" : ""}> · Due {date(task.due_at)}</span>}
        </p>
        {((task.mine && (!task.shared || data.collaborate)) || (task.shared && data.admin)) &&
          <div className="flex flex-wrap gap-3">
            {(task.state === "open" ? ["done","cancelled"] : ["open"]).map(status =>
              <button key={status} className={link} onClick={() => save("task_state", { id:task.id, status }, "Task updated.")}>
                {{done:"Mark done", cancelled:"Cancel task", open:"Reopen"}[status]}
              </button>)}
          </div>}
      </li>})}
    </ul> : <p className="text-slate-600">No {all ? "" : "open "}tasks in this workspace.</p>}
  </section>
}

function Evidence({ draft, selected }) {
  const e = draft.evidence
  const href = safeSource(e.url)
  const meeting = new URLSearchParams({ meetingId:e.meeting, state:selected.state, sessionId:String(selected.session_id) })
  const query = new URLSearchParams({ from:"Automations", intent:e.bill?"brief":"meeting", sessionId:String(selected.session_id), state:selected.state })
  if (e.video) query.set("video",e.video)
  if (e.bill) query.set("bill", e.bill)
  if (!e.bill&&e.meeting) query.set("meeting", e.meeting)
  return <div className="space-y-1 rounded-lg bg-slate-50 p-3 text-sm">
    <h3 className="font-medium text-slate-900">Why this appeared</h3>
    <p>{draft.reason}</p>
    {e.observed && <p>Source observed {date(e.observed)}</p>}
    {e.stale && <p className="font-semibold text-amber-900">Verify this saved agenda before relying on it.</p>}
    {e.bill && <p>{billLabel(e.bill)} · {e.previous}{e.type === "document" ? " / " : " → "}{e.current}</p>}
    {e.when && e.meeting && <p>Scheduled for {date(e.when)}</p>}
    {e.video && <p>Georgia broadcast · {e.date}</p>}
    <div className="flex flex-wrap gap-3">
      {href && <a href={href} target="_blank" rel="noopener noreferrer" className={link}>Open source</a>}
      {e.bill && <Link className={link} to={"/Dashboard?bill=" + encodeURIComponent(e.bill) + "&session=" + selected.session_id}>Bill record</Link>}
      {e.documents?.map((id, index) => <Link className={link} key={id} to={"/Knowledge?bill=" + encodeURIComponent(e.bill) + "&version=" + id}>Source {index + 1}</Link>)}
      {e.meeting && <Link className={link} to={"/MeetingWorkspace?" + meeting}>Meeting details</Link>}
      {e.transcript && <Link className={link} to="/MeetingIntelligence">Transcripts</Link>}
      {e.video && <Link className={link} to={"/Legivo?" + query}>Open meeting notes</Link>}
      {(e.bill || e.meeting) && <Link className={link} to={"/Legivo?" + query}>Research in Legivo</Link>}
      {e.task && <Link className={link} to={"/Workspace?task=" + e.task}>Open task</Link>}
    </div>
  </div>
}

function Review({ draft, selected, save }) {
  const [text, setText] = useState(draft.body)
  const [verified, setVerified] = useState(false)
  const changed = text !== draft.body
  const open = draft.status === "pending"
  const email = draft.kind === "email"
  const version = { id:draft.id, version:draft.version }
  const decide = status => save("decide", {
    ...version, status, title:draft.title, body:draft.body, recipients:draft.recipients || []
  }, status === "approved" ? (email ? "Approval recorded. Delivery is disabled." : "Draft approved.") : "Review closed.")
  return <article className={panel + " min-w-0 space-y-4 break-words"}>
    <div>
      <p className="text-xs font-medium text-teal-800">{labels[draft.kind]} · {draft.status} · v{draft.version}</p>
      <h2 className="mt-1 text-lg font-semibold text-slate-900">{draft.title}</h2>
      <p className="mt-1 text-xs text-slate-600">Private · Created {date(draft.created_at)}</p>
    </div>
    <Evidence draft={draft} selected={selected} />
    {draft.kind === "bill" && <details>
      <summary className="cursor-pointer font-medium text-teal-700">Compare the latest available texts</summary>
      <VersionReview bills={[{ bill_number:draft.evidence.bill }]} />
    </details>}
    {email && <div>
      <h3 className="font-medium text-slate-900">{draft.evidence.group} · {draft.recipients.length} recipients</h3>
      <ul className="mt-2 max-h-44 overflow-y-auto rounded-lg border border-slate-200 p-3">
        {draft.recipients.map(address => <li key={address}>{address}</li>)}
      </ul>
    </div>}
    {open ? <>
      <label className="block font-medium text-slate-900">Draft for review
        <textarea rows={10} className={field + " font-normal leading-6"} value={text} maxLength={40000} onChange={e => {
          setText(e.target.value)
          setVerified(false)
        }} />
      </label>
      {changed ? <div className="flex flex-wrap gap-2">
        <button className={primary} disabled={!text.trim()} onClick={() => save("edit_review", { ...version, body:text }, "Changes saved for a new review.")}>Save changes</button>
        <button className={secondary} onClick={() => setText(draft.body)}>Discard changes</button>
      </div> : <>
        {email && <label className="flex items-start gap-2 rounded-md bg-amber-50 p-3 text-amber-950">
          <input type="checkbox" className="mt-1" checked={verified} onChange={e => setVerified(e.target.checked)} />
          I verified every recipient, the subject and this exact draft. Approval keeps an unsent copy.
        </label>}
        <div className="flex flex-wrap gap-2">
          <button className={primary} disabled={email && !verified} onClick={() => decide("approved")}>
            {email ? "Approve unsent copy" : "Approve draft"}
          </button>
          <button className={secondary} onClick={() => decide("declined")}>Decline</button>
          <button className={secondary} onClick={() => decide("dismissed")}>Dismiss</button>
        </div>
      </>}
    </> : <>
      <p className="whitespace-pre-wrap break-words leading-6">{draft.body}</p>
      <p className="font-medium text-teal-800">{draft.approval ? "Approved outbox copy · Unsent" : draft.status} · {date(draft.decided_at)}</p>
    </>}
  </article>
}

function Queue({ data, save, selected }) {
  const [params, setParams] = useSearchParams()
  const {state} = useLocation()
  const [filter, setFilter] = useState("pending")
  const [search, setSearch] = useState("")
  const reviews = data.reviews.filter(r => (filter === "all" || r.status === filter || (filter === "outbox" && r.approval))
    && (r.title + " " + labels[r.kind]).toLowerCase().includes(search.toLowerCase().trim()))
  const bill = params.get("sessionId")===String(selected.session_id) && params.get("state")===selected.state
    ? normalizeBill(params.get("bill")) : null
  const followUp = bill && state?.scope === currentScope() && state.legivoTask?.bill === bill ? state.legivoTask : null
  const active = params.get("review")
  const draft = active ? data.reviews.find(r => r.id === active) : null
  return <>
    <nav className="flex flex-wrap gap-4" aria-label="Workspace tools">
      <Link className={link} to="/Team">Team collaboration</Link>
      <Link className={link} to="/EmailLists">Draft a bill update</Link>
      <Link className={link} to="/Knowledge">Knowledge</Link>
    </nav>
    <div className="grid min-w-0 items-start gap-5 lg:grid-cols-[minmax(0,1.6fr)_minmax(280px,1fr)]">
      <div className={"min-w-0 space-y-4 " + ((bill||params.has("task"))?"order-last lg:order-first":"")}>
        {active && <button className={link} onClick={() => setParams({})}>← Back to review queue</button>}
        {active ? (draft ? <Review key={draft.id + draft.version + draft.status} draft={draft} save={save} selected={selected} /> :
          <p className={panel} role="status">This draft is unavailable. Its source, recipient list or access may have changed.</p>) :
          <section className={panel}>
            <div className="flex items-center gap-2">
              <ClipboardList size={18} className="text-teal-700" aria-hidden />
              <h2 className="text-base font-semibold text-slate-900">Review queue · {reviews.length}</h2>
            </div>
            <p className="mt-2 text-sm text-slate-600">Review reminders and drafts from your rules. Approving a draft keeps a private copy.</p>
            <div className="my-3 flex flex-wrap gap-2">
              <input className={field + " min-w-36 flex-1"} aria-label="Search draft titles" placeholder="Search draft titles" value={search} onChange={e => setSearch(e.target.value)} />
              <select className={field + " w-auto"} aria-label="Review status" value={filter} onChange={e => setFilter(e.target.value)}>
                <option value="pending">Pending</option>
                <option value="outbox">Unsent outbox</option>
                <option value="approved">Approved</option>
                <option value="declined">Declined</option>
                <option value="dismissed">Dismissed</option>
                <option value="all">All recent</option>
              </select>
            </div>
            {reviews.length ? <ul className="divide-y divide-slate-100">
              {reviews.map(item => <li key={item.id}>
                <button type="button" onClick={() => setParams({ review:item.id })} className="block w-full break-words rounded-md px-1 py-3 text-left hover:bg-slate-50">
                  <span className="block text-xs text-slate-600">{labels[item.kind]} · {item.status} · {date(item.created_at)}</span>
                  <span className="my-1 block font-medium text-teal-800">{item.title}</span>
                  <span className="block">{item.reason}</span>
                </button>
              </li>)}
            </ul> : <p className="my-5 text-slate-600">{search||filter!=="pending"?"No matching drafts.":"Nothing waiting for review."} <Link to="/Automations" className={link}>Manage automations</Link></p>}
            <p className="mt-4 text-xs text-slate-600">Up to 150 drafts from the last 90 days, with pending reviews first. Nothing is sent externally.</p>
          </section>}
      </div>
      <Tasks key={followUp?.title||bill||"tasks"} followUp={followUp} bill={bill} selected={selected} data={data} save={save} selectedTask={params.get("task")} draft={draft} />
    </div>
  </>
}

export default function Workspace() {
  return <WorkflowPage title="Tasks & review" description="Add a task for work you plan to do. Review suggested follow-ups before acting on them.">
    {props => <Queue {...props} />}
  </WorkflowPage>
}
