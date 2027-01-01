import { Link } from "react-router-dom"
import { ArrowUpRight } from "lucide-react"
import { useWorkspace } from "@/lib/WorkspaceContext"
import { useWorkflows } from "@/lib/workflows"
import { rankAttention, rankingRelease } from "@/lib/workflowsRanking"

export default function AttentionFeed({ compact = false }) {
  const { selected, principal } = useWorkspace()
  const { data, isLoading, error, refresh } = useWorkflows()
  const version = rankingRelease(import.meta.env.VITE_PULSE_RANKING, principal, import.meta.env.VITE_PULSE_RANKING_APPROVAL)
  const rows = data ? rankAttention(data, selected.profile, version) : []
  const suggestions = data?.rules.filter(rule => rule.status === "suggested").length
  return <section className="rounded-xl border border-slate-200 bg-white p-5 text-slate-900">
    <div className="mb-3 flex flex-wrap items-center justify-between gap-2">
      <h2 className="text-base font-semibold">Needs your attention</h2>
      <Link className="text-sm font-medium text-teal-700 hover:underline" to="/Workspace">View workspace</Link>
    </div>
    {error ? <p role="alert" className="text-sm">Attention items unavailable. <button onClick={() => refresh()} className="underline">Retry</button></p> :
    isLoading ? <p role="status" className="text-sm text-slate-600">Checking your queue…</p> :
      rows.length ? <ul className="divide-y divide-slate-100">
        {rows.slice(0, compact ? 2 : 5).map(item =>
          <li key={item.id}>
            <Link className="flex items-center gap-4 py-3 text-sm hover:text-teal-700" to={item.url}>
              <span className="min-w-0 flex-1">
                <span className="block break-words font-medium">{item.title}</span>
                <span className="mt-1 block text-xs text-slate-600">{item.reason}</span>
              </span>
              {item.when && <time dateTime={item.when} className={item.urgent ? "text-xs text-amber-800" : "text-xs text-slate-600"}>
                {new Date(item.when).toLocaleString(undefined, { month:"short", day:"numeric", hour:"numeric", minute:"2-digit" })}
              </time>}
              <ArrowUpRight size={16} aria-hidden />
            </Link>
          </li>)}
      </ul> : <p className="text-sm text-slate-600">You have no open tasks or drafts to review.</p>}
    <div className="mt-3 flex flex-wrap gap-4 text-sm text-teal-700">
      <Link className="hover:underline" to="/Automations">{suggestions ? "Review suggested rules (" + suggestions + ")" : "Manage automations"}</Link>
      <Link className="hover:underline" to="/Preferences">Adjust priorities</Link>
    </div>
  </section>
}
