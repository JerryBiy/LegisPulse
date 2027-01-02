// Pure view logic. Database roles and membership are never derived from profile labels.
export const agendaDays = 14;
export const professionalViews = {
  staff: { title: "Staff briefing", spotlight: "Office watchlist", description: "Prepare hearings, follow assignments and brief your member.", action: "Prepare a briefing", intent: "brief" },
  representative: { title: "House briefing", spotlight: "House priorities", description: "Review House actions, tracked measures and the next hearings.", action: "Prepare a briefing", intent: "brief" },
  senator: { title: "Senate briefing", spotlight: "Senate priorities", description: "Review Senate actions, tracked measures and the next hearings.", action: "Prepare a briefing", intent: "brief" },
  analyst: { title: "Research desk", spotlight: "Find a bill", description: "Compare versions and check the sources behind recent actions.", action: "Summarize a bill", intent: "research" }
};

export function sessionCaption(session) {
  const label = session?.session_title || session?.session_name || session?.year_start || "Select a session";
  return String(label).replace(/^(\d{2}\d{2})\s*[-–]\s*\d{2}(\d{2}) /, "$1–$2 ")
    .replace(/ (Regular|Special) Session$/i, " $1");
}

export function sessionOptions(sessions, selected) {
  const rows = sessions.filter(s => s.state === selected.state && s.session_id !== selected.session_id && s.bill_count > 0)
    .sort((a,b) => Number(b.year_start) - Number(a.year_start) || Number(b.session_id) - Number(a.session_id));
  // Offer the latest regular session first while keeping recent special sessions in reach.
  const regular = rows.findIndex(row => !(row.special ?? row.is_special));
  if (regular > 0) rows.unshift(...rows.splice(regular, 1));
  return rows;
}

export function differentLC(row) {
  return !!(row?.previous_lc && row.current_lc && row.current_lc !== row.previous_lc);
}

export function priorityBills({ profile, sessionId, state, bills, tracked, office, versions, preferences = [] }) {
  const personal = new Set(tracked);
  const shared = new Set(office);
  const terms = preferences.filter(pref => pref.kind === "priority" && typeof pref.value === "string")
    .map(pref => pref.value.trim().toLowerCase()).filter(Boolean);
  const chamber = profile === "senator" ? "senate" : profile === "representative" ? "house" : "";
  const pattern = chamber === "senate" ? /\b(senate|s)\b/i : /\b(house|h)\b/i;
  const rows = [];
  const compareNumbers = new Intl.Collator("en", {numeric:true});
  for (const bill of bills) {
    if (Number(bill.session_id) !== sessionId || bill.state !== state || !bill.bill_number) continue;
    const number = bill.bill_number;
    const follows = personal.has(number);
    const team = shared.has(number);
    const changed = differentLC(versions[number]);
    const chamberVote = chamber && pattern.test(bill.last_action) && /\b(passed|failed|vote[ds]?|agreed|adopted|defeated)\b/i.test(bill.last_action);
    const inChamber = chamber && (pattern.test(bill.last_action) || String(bill.chamber).toLowerCase() === chamber);
    const sourceGap = !bill.url && !bill.last_action;
    let rank = Number(follows) * 2 + Number(team) * 2 + Number(changed) * 3;
    let reason = follows ? "Tracked" : team ? "Office" : bill.last_action ? "Recorded action" : "Session bill";
    if (changed) reason = "LC update";
    if (profile === "staff" && team) { rank += 8; reason = "Office"; }
    if (chamberVote) { rank += 8; reason = chamber === "house" ? "House action" : "Senate action"; }
    else if (inChamber) { rank += 2; if (!team && !follows && !changed) reason = "Chamber"; }
    if (profile === "analyst" && changed) { rank += 8; reason = "Check versions"; }
    if (profile === "analyst" && sourceGap && (follows || team)) { rank += 4; reason = "Evidence gap"; }
    if (terms.some(term => [bill.title, bill.current_committee, number].join(" ").toLowerCase().includes(term))) {
      rank += 3;
      if (!team && !follows && !changed && !chamberVote) reason = "Topic match";
    }
    rows.push({bill, rank, reason, changed, follows, team});
  }
  return rows.sort((a,b) => b.rank - a.rank ||
    String(b.bill.last_action_date || "").localeCompare(String(a.bill.last_action_date || "")) ||
    compareNumbers.compare(a.bill.bill_number,b.bill.bill_number));
}

export function legivoContext(page, search, selected) {
  const params = new URLSearchParams(search);
  const result = {from:page};
  const sessions = [...params.getAll("sessionId"),...params.getAll("session")];
  if (sessions.some(id=>Number(id)!==selected.session_id) || params.getAll("state").some(state=>state!==selected.state)) return result;
  const bill = params.get("bill")?.replace(/\s/g,"").toUpperCase() || "";
  if (/^(HB|SB|HR|SR)\d{1,6}[A-Z]*$/.test(bill)) {
    result.bill = bill;
    const version = params.get("version") || "";
    if (/^[a-zA-Z0-9 /.\-_]{1,60}$/.test(version)) result.version = version;
  }
  const meeting = params.get("meetingId") || params.get("meeting") || "";
  if (/^[\w:.\-]{1,200}$/.test(meeting) || /^legis-[\w+/=-]{1,194}$/.test(meeting)) result.meeting = meeting;
  return result;
}
