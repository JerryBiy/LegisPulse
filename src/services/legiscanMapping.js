// Shared, pure normalization for trusted ingestion and personal refreshes.
export const extractSponsorNames = (sponsors) => {
  if (!Array.isArray(sponsors)) return [];
  return sponsors
    .map((sponsor) => sponsor?.name)
    .filter((name) => typeof name === "string" && name.trim().length > 0);
};

// Maps a LegiScan party abbreviation/id to a canonical short label ("D", "R", "I", …)
export const PARTY_ID_MAP = { 1: "R", 2: "D", 3: "I", 4: "G", 5: "L", 6: "NP" };
export const extractPrimaryParty = (sponsors) => {
  if (!Array.isArray(sponsors) || sponsors.length === 0) return null;
  const s = sponsors[0];
  if (s?.party && typeof s.party === "string" && s.party.trim()) {
    return s.party.trim().toUpperCase();
  }
  if (s?.party_id != null) {
    return PARTY_ID_MAP[Number(s.party_id)] ?? null;
  }
  return null;
};

export function extractCommitteeFromLastAction(lastAction) {
  if (!lastAction) return null;
  const match = lastAction.match(
    /(?:assigned to|referred to|re-referred to|recommitted to)\s+(.+?)(?:\s*[.,;]|$)/i,
  );
  if (!match) return null;
  const name = match[1].trim();
  const lower = name.toLowerCase();
  if (lower === "senate" || lower === "house" || lower === "governor") return null;
  return name || null;
}

/**
 * Determine chamber from bill number
 */
export function determineChamber(billNumber) {
  const normalized = (billNumber || "").trim().toUpperCase();
  // LegiScan numbers typically start with SB/SR/SC/SCres for Senate, HB/HR/HC for House
  if (normalized.startsWith("S")) return "senate";
  if (normalized.startsWith("H")) return "house";
  return "house";
}

/**
 * Determine bill type from bill number prefix
 * HB/SB = bill, HR/SR = resolution
 */
export function determineBillType(billNumber) {
  if (!billNumber) return "bill";
  const normalized = billNumber.trim().toUpperCase();
  // HR and SR are resolutions
  if (normalized.startsWith("HR") || normalized.startsWith("SR")) {
    return "resolution";
  }
  return "bill";
}

/**
 * Map LegiScan status to app status
 */
export function mapLegiScanStatus(statusCode, statusDesc) {
  // LegiScan status codes: 1=Introduced, 2=In Committee, 3=Passed Chamber, 4=Crossover, 5=Passed, 6=Vetoed, 7=Failed

  // Default to introduced if no data
  if (!statusCode && !statusDesc) return "introduced";

  // Convert statusCode to number if it's a string
  const code = parseInt(statusCode, 10) || 1;

  // Normalize description to lowercase
  const desc = (statusDesc || "").toLowerCase();

  // Check descriptions for common LegiScan action text patterns

  // Signed/Enacted
  if (
    desc.includes("signed") ||
    desc.includes("enacted") ||
    desc.includes("approved")
  )
    return "signed";

  // Vetoed/Failed/Dead
  if (desc.includes("veto") || desc.includes("vetoed")) return "vetoed";
  if (
    desc.includes("fail") ||
    desc.includes("dead") ||
    desc.includes("died in")
  )
    return "dead";

  // Governor
  if (desc.includes("governor") && !desc.includes("approved by"))
    return "sent_to_governor";

  // Passed both chambers
  if (desc.includes("passed") && desc.includes("both"))
    return "passed_both_chambers";

  // Reading levels (check these early)
  if (desc.includes("third") && desc.includes("read"))
    return "passed_third_reading";
  if (desc.includes("second") && desc.includes("read"))
    return "passed_second_reading";
  if (desc.includes("first") && desc.includes("read"))
    return "passed_first_reading";

  // Crossover / Sent to other chamber
  if (desc.includes("crossover")) return "sent_to_other_chamber";
  if (desc.includes("sent to")) return "sent_to_other_chamber";
  if (
    desc.includes("referred to") &&
    (desc.includes("senate") || desc.includes("house"))
  )
    return "sent_to_other_chamber";

  // Committee actions
  if (desc.includes("assigned to") || desc.includes("referred to"))
    return "in_committee";
  if (
    (desc.includes("committee") || desc.includes("subcommittee")) &&
    !desc.includes("passed")
  )
    return "in_committee";

  // Fallback to status code
  switch (code) {
    case 6:
      return "vetoed";
    case 7:
      return "dead";
    case 5:
      return "passed_both_chambers";
    case 4:
      return "sent_to_other_chamber";
    case 3:
      return "passed_third_reading";
    case 2:
      return "in_committee";
    case 1:
    default:
      return "introduced";
  }
}

export function normalizeMasterList(data,sessionId) {
  const masterList = data.masterlist || {};
  const sessionMeta = masterList.session?.session || masterList.session || {};

  const bills = [];

  for (const [key, item] of Object.entries(masterList)) {
    if (key === "session") continue; // Skip session metadata

    const bill = item.bill || item;

    // LegiScan API returns 'number' field, not 'bill_number'
    const billNumber = String(bill.bill_number || bill.number || "")
      .replace(/\s+/g, "")
      .toUpperCase();
    if (!billNumber) continue;

    // Try to get detailed status info, use last_action as the status description
    const statusCode = bill.status || 1;
    const statusDesc = bill.last_action || "Introduced";

    bills.push({
      state: "GA",
      session_id: Number(sessionId),
      session_name:
        sessionMeta.session_title ||
        sessionMeta.session_name ||
        sessionMeta.session_tag ||
        null,
      legiscan_id: bill.bill_id,
      change_hash: bill.change_hash || null,
      bill_number: billNumber,
      title: bill.title || bill.description,
      chamber: bill.chamber || bill.body || determineChamber(billNumber),
      bill_type: determineBillType(billNumber),
      sponsor: Array.isArray(bill.sponsors)
        ? bill.sponsors[0]?.name
        : bill.sponsors?.name || "Unknown",
      sponsor_party: extractPrimaryParty(bill.sponsors),
      // Temporary: capture people_id for fast party lookup via getSessionPeople
      _primarySponsorPeopleId: Array.isArray(bill.sponsors)
        ? (bill.sponsors[0]?.people_id ?? null)
        : (bill.sponsors?.people_id ?? null),
      sponsors: extractSponsorNames(bill.sponsors),
      co_sponsors: Array.isArray(bill.sponsors)
        ? bill.sponsors
            .slice(1)
            .map((sponsor) => sponsor?.name)
            .filter(Boolean)
        : [],
      session_year:
        bill.session?.year_start || sessionMeta.year_start || null,
      status: mapLegiScanStatus(statusCode, statusDesc),
      last_action: bill.last_action || statusDesc,
      last_action_date: bill.last_action_date || bill.status_date,
      // Temporary: carry pending_committee_id so we can batch-resolve names below
      _pendingCommitteeId: bill.pending_committee_id || null,
      current_committee:
        bill.committee?.name ||
        (typeof bill.committee === "string" ? bill.committee : null) ||
        extractCommitteeFromLastAction(bill.last_action || statusDesc),
      url: bill.state_link || bill.url,
    });
  }

  return bills;
}

/**
 * Extract LC (Legislative Counsel) number from bill text.
 * Georgia LC numbers follow the pattern: LC XX YYYY with optional suffixes
 * like S (substitute), ERS (engrossed), /AP (as passed), etc.
 */
export function extractLCNumber(text) {
  if (!text) return null;
  // Keep adjacent suffixes intact. Never read a word from the next line.
  const match = String(text).match(/\bLC\s+(\d{2,3})\s+(\d{3,5})([a-z]*)(?:[ \t]*\/[ \t]*([a-z]+)\b|[ \t]+(RCS|SCS|HS|S|ERS|ER|SUB|AP|SB|CS|HL|HR|EC|AM|ENR|RH|RS|PH|PS)\b)?\b/i);
  if (!match) return null;
  const [, office, serial, suffix, slash, separate] = match;
  return ("LC " + office + " " + serial + suffix + (slash ? "/" + slash : separate || "")).toUpperCase();
}
