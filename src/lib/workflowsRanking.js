// This ordering runs *after* authorization and only uses the supplied local snapshot.
// A preference never grants access, becomes evidence or pushes aside a deadline.
const focus = {
  staff:["task", "hearing", "followup"],
  representative:["hearing", "bill"],
  senator:["hearing", "bill"],
  analyst:["bill"]
}

export const benchmark = "ga-attention-1"
export function rankingRelease(flag, principal = "", approved = "") {
  if (approved !== benchmark + "/priority-v2") return "priority-v1"
  const sample = Number.parseInt(principal.slice(-2), 16)
  return flag === "priority-v2" || (flag === "canary-v2" && sample < 13)
    ? "priority-v2" : "priority-v1"
}

export function rankAttention(view, profile, version = "priority-v1", now = Date.now()) {
  const priorities = view.enabled ? view.preferences.filter(p => p.kind === "priority")
    .map(p => p.value.toLowerCase().trim()).filter(Boolean) : []
  const tasks = view.tasks.filter(t => t.state === "open").map(t => ({
    id:t.id, kind:"task", title:t.title, when:t.due_at, priority:1, created_at:t.created_at,
    reason:t.shared ? "Shared office task" : "Your task"
  }))
  const drafts = view.reviews.filter(r => r.status === "pending" && r.kind !== "deadline")
    .map(r => ({ ...r, when:r.evidence.when }))
  const reminders = view.reviews.filter(r => r.status === "pending" && r.kind === "deadline")
  return [...tasks, ...drafts].map(item => {
    const reminder = item.kind === "task" && reminders.find(r => r.evidence.task === item.id)
    const due = item.when ? Date.parse(item.when) : Infinity
    const urgent = due < now + 86400000
    const matches = priorities.some(word => item.title.toLowerCase().includes(word))
    const role = Boolean(focus[profile]?.includes(item.kind))
    const reason = [
      due < now ? "Past due" : urgent ? "Within 24 hours" : "",
      reminder ? reminder.reason : item.reason,
      matches ? "Matches a saved priority" : role ? "Relevant to your role" : ""
    ].filter(Boolean).join(" · ")
    const weight = item.priority + (role ? 2 : 0) + (matches ? (version === "priority-v2" ? 6 : 4) : 0)
    return { ...item, due, urgent, weight, reason, url:reminder ? "/Workspace?review=" + reminder.id :
      item.kind === "task" ? "/Workspace?task=" + item.id : "/Workspace?review=" + item.id }
  }).sort((a, b) => Number(b.urgent) - Number(a.urgent) ||
    (a.urgent ? a.due - b.due : 0) || b.weight - a.weight || a.due - b.due ||
    Date.parse(b.created_at) - Date.parse(a.created_at) || a.id.localeCompare(b.id))
}
