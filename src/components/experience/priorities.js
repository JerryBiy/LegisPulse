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

const gaYear = new Intl.DateTimeFormat("en-US", { timeZone:"America/New_York", year:"numeric" });
export function pastSession(session, now = new Date()) {
  const end = Number(session?.year_end || (session?.special && session.year_start));
  return Boolean(session?.prior || session?.is_prior || end > 0 && end < Number(gaYear.format(now)));
}

export function xAvailability(sync, now = Date.now()) {
  const updated = Date.parse(sync?.last_success_at || "");
  const stale = Number.isFinite(updated) && now - updated > 3600000;
  const credits = /credit|quota|payment|402|insufficient|balance/i.test(sync?.last_error || "");
  return {updated,stale,credits,unavailable:!Number.isFinite(updated) || stale || Boolean(sync?.last_error)};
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

const week = 7 * 86400000;
const compareNumbers = new Intl.Collator("en", {numeric:true});
export function priorityBills({ profile, sessionId, state, bills, tracked, office, versions,
  preferences = [], archived = false, activity = false, now = Date.now() }) {
  const personal = new Set(tracked);
  const shared = new Set(office);
  const terms = preferences.filter(pref => pref.kind === "priority" && typeof pref.value === "string")
    .map(pref => pref.value.trim().toLowerCase()).filter(Boolean);
  const chamber = profile === "senator" ? "senate" : profile === "representative" ? "house" : "";
  const pattern = chamber === "senate" ? /\b(senate|s)\b/i : /\b(house|h)\b/i;
  const rows = [];
  let latest = 0;
  for (const bill of bills) {
    if (Number(bill.session_id) !== sessionId || bill.state !== state || !bill.bill_number) continue;
    const number = bill.bill_number;
    const follows = personal.has(number);
    const team = shared.has(number);
    const version = versions[number];
    const changed = differentLC(version) && !version.change_seen;
    const action = Date.parse(bill.last_action_date || "");
    // LC timestamps record detection, not the date of an official action.
    const detected = changed && !archived && !activity ? Date.parse(version.lc_changed_at) : 0;
    const date = Math.max(action <= now ? action : 0, detected <= now ? detected : 0);
    const ceremonial = /^[HS]R/i.test(number) && (bill.status === "adopted" ||
      /\b(?:read and adopted|passed\/adopted|(?:house|senate) adopted)\b/i.test(bill.last_action)) &&
      /\b(?:commend(?:ing)?|recogniz(?:e|ing)|honor(?:ing)?|congratulat(?:e|ing)|memorializ(?:e|ing)|condolences)\b/i.test(bill.title);
    if (!ceremonial) latest = Math.max(latest, date);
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
    const subject = terms.length ? [bill.title, bill.current_committee, number].join(" ").toLowerCase() : "";
    if (terms.some(term => subject.includes(term))) {
      rank += 3;
      if (!team && !follows && !changed && !chamberVote) reason = "Topic match";
    }
    if (ceremonial) reason = "Adopted resolution";
    rows.push({bill, rank, reason, changed, follows, team, date, ceremonial});
  }
  // Personalize within a week of comparable activity. A longstanding watch
  // cannot outrank a new action by months. The activity feed is chronological.
  const group = row => activity ? 0 : Math.floor((latest - row.date) / week);
  return rows.sort((a,b) => Number(a.ceremonial)-Number(b.ceremonial) ||
    group(a) - group(b) || (!activity && b.rank - a.rank) || b.date - a.date ||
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
