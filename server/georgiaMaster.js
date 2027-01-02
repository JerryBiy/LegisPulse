// The archive uses stable application IDs. Georgia's directory and document IDs
// are separate, and a printed measure number is only unique inside its session.
import { createHash } from "node:crypto";
import { setTimeout as pause } from "node:timers/promises";
import { normalizeProviderSession } from "../src/services/legisGa.js";
import { determineBillType, determineChamber, mapLegiScanStatus } from "../src/services/legiscanMapping.js";
import { commonsSlug } from "./georgiaCommons.js";

const validNumber = /^(?:HB|SB|HR|SR)[1-9]\d*[A-Z]*$/;
const positive = n => /^[1-9]\d*$/.test(String(n)) && Number.isSafeInteger(Number(n));
const requireMatch = (ok, msg) => { if (!ok) throw Error(msg); };
const clean = value => typeof value === "string" ? value.trim().replace(/\s+/g, " ") : "";
const hash = value => createHash("sha256").update(JSON.stringify(value)).digest("hex");

export function matchGeorgiaSession(session, directory) {
  requireMatch(session.state === "GA" && positive(session.session_id) && directory?.sessions?.length,
    "Invalid Georgia directory");
  const candidates = directory.sessions.map(normalizeProviderSession).filter(s =>
    s && s.start === Number(session.year_start) && s.end === Number(session.year_end) &&
    s.special === session.is_special);
  if (!candidates.length) return null;
  const ordinal = /\b(\d+)(?:st|nd|rd|th)\s+special\b/i.exec(session.session_name)?.[1];
  const matches = ordinal ? candidates.filter(s => Number(s.library.match(/EX(\d*)$/i)?.[1] || 1) === Number(ordinal)) : candidates;
  requireMatch(matches.length === 1, "Ambiguous Georgia session");
  const match = matches[0];
  const library = match.special ? /^20\d{2}EX\d*$/ : /^20\d{2}20\d{2}$/;
  requireMatch(library.test(match.library) && match.library.startsWith(String(match.start)) &&
    (match.special || match.library.endsWith(String(match.end))), "Invalid Georgia library");
  return match;
}

function actionDate(value) {
  const parts = clean(value).match(/^(\d{1,2})\/(\d{1,2})\/(\d{4})$/);
  const iso = parts ? [parts[3],parts[1].padStart(2,"0"),parts[2].padStart(2,"0")].join("-") : clean(value).slice(0,10);
  if (!iso) return null;
  requireMatch(/^\d{4}-\d\d-\d\d$/.test(iso) && Number.isFinite(Date.parse(iso)) &&
    new Date(iso).toISOString().slice(0,10) === iso, "Invalid Georgia action date");
  return iso;
}

export function georgiaStatus(action, billNumber) {
  const text = clean(action);
  if (/vetoed/i.test(text)) return "vetoed";
  if (/signed by governor|became law/i.test(text)) return "signed";
  if (/prefiled/i.test(text)) return "prefiled";
  if (/lost|failed/i.test(text)) return "dead";
  if (/withdrawn bill/i.test(text)) return "withdrawn";
  if (/tabled/i.test(text)) return "tabled";
  if (/postponed/i.test(text)) return "postponed";
  if (/reconsider/i.test(text)) return "reconsideration";
  if (/disagreed|agreed .* as amended/i.test(text)) return "awaiting_concurrence";
  if (billNumber[1] === "R" && /read and adopted|passed\/adopted/i.test(text)) return "adopted";
  if (/recommitted|referred|assigned to|committee(?! report adopted)/i.test(text)) return "in_committee";
  if (/transmitted (?:to )?(?:house|senate)/i.test(text)) return "sent_to_other_chamber";
  if (/passed\/adopted|read and adopted/i.test(text)) {
    // A second chamber substitute may still need concurrence.
    const origin = billNumber[0] === "H" ? "House" : "Senate";
    if (text.startsWith(origin)) return "passed_chamber";
    return /amend|substitute/i.test(text) ? "awaiting_concurrence" : "passed_both_chambers";
  }
  return mapLegiScanStatus(1, text);
}

async function readParties(session, commons) {
  const parties = new Map();
  if (!commons) return parties;
  try {
    const slug = commonsSlug(session);
    const result = await commons("members?session=" + slug);
    for (const m of result.members || []) {
      if (m.session === slug && positive(m.member_id) && /^[DRI]$/.test(m.party))
        parties.set(Number(m.member_id), m.party);
    }
  } catch { /* Party is optional. A missing directory must not block official updates. */ }
  return parties;
}

function officialBill(row, match, parties) {
  const chamber = {1:"H",2:"S"}[row.chamberType];
  const type = {1:"B",2:"R"}[row.documentType];
  const suffix = clean(row.suffix).toUpperCase();
  requireMatch(chamber && type && positive(row.number) && positive(row.legislationId) &&
    Number(row.session?.id) === match.id && row.session.library === match.library &&
    (!suffix || /^[A-Z]+$/.test(suffix)), "Unverified Georgia bill");
  const short = chamber + type + row.number;
  const bill_number = short + (match.special && suffix === "EX" ? "" : suffix);
  const action = clean(row.status);
  const list = (row.sponsors || []).filter(s => !s.sessionId || Number(s.sessionId) === match.id)
    .sort((a,b) => a.sequence-b.sequence);
  const names = list.map(s => clean(s.name).replace(/^([^,]+),\s*(.+)$/, "$2 $1")).filter(Boolean);
  const committee = /^Senate\b/i.test(action) ? row.senateCommittee :
    /^House\b/i.test(action) ? row.houseCommittee : null;
  return {
    ga_legislation_id:Number(row.legislationId), ga_session_id:match.id, ga_bill_number:short + suffix,
    bill_number, title:clean(row.caption), last_action:action || null, last_action_date:actionDate(row.statusDate),
    status:georgiaStatus(action,bill_number), current_committee:clean(committee?.name) || null,
    sponsors:names, sponsor_party:parties.get(Number(list[0]?.memberId)) || null,
    sponsor:names[0], co_sponsors:names.slice(1)
  };
}

// Georgia's public keyword index accepts a quoted phrase, including Code numbers.
// An unquoted multi-word query would return matches for ANY of the words.
export async function searchGeorgiaText(session, directory, official, phrase, page) {
  const match = matchGeorgiaSession(session,directory);
  if (!match && session.bill_count===0) return {unpublished:true,total:0,rows:[]};
  requireMatch(match, "Unmapped Georgia session");
  const size = 10;
  const result = await official("/Legislation/Search/"+size+"/"+page,{
    method:"POST",body:{sessionId:match.id,keywords:'"'+phrase+'"'}
  });
  // The official endpoint returns HTTP 204 for no matches. Errors must surface.
  if (result===null && page===0) return {total:0,rows:[]};
  const total = result?.resultCount;
  requireMatch(Number.isInteger(total) && total>=0 && total<=50000 && (!page || total>page*size) &&
    Array.isArray(result.results) && result.results.length===Math.min(size,total-page*size),
    "Incomplete Georgia search results");
  const seen=new Set(), parties=new Map();
  const rows=result.results.map(row=>{
    const {ga_legislation_id:id,bill_number:number,title}=officialBill(row,match,parties);
    requireMatch(validNumber.test(number) && title && !seen.has(number),"Invalid Georgia match");
    seen.add(number);
    return {number,title,id};
  });
  return {total,rows,more:(page+1)*size<total};
}

// Georgia's search is zero-indexed. Use bounded concurrency, one stable result
// count and exact page lengths. Never turn an outage into an empty publication.
export async function officialMaster(session, match, official, commons) {
  const size = 200;
  const read = async index => {
    const page=()=>official("/Legislation/Search/" + size + "/" + index, {
      method:"POST",body:{sessionId:match.id}
    });
    try { return await page(); }
    catch (error) {
      // Only retry this read-only search page. Never retry throttling, an
      // identity error, or a write. Page counts still have to agree.
      if (error?.name!=="TimeoutError" && ![502,503,504].includes(error?.sourceStatus) &&
          !["ECONNRESET","ETIMEDOUT","UND_ERR_SOCKET"].includes(error?.cause?.code)) throw error;
      await pause(400);
      return page();
    }
  };
  const first = await read(0);
  const total = first?.resultCount;
  requireMatch(Number.isInteger(total) && total >= 0 && total <= 50000, "Missing Georgia count");
  const results = [];
  function append(page) {
    requireMatch(page?.resultCount === total && Array.isArray(page.results) &&
      page.results.length === Math.min(size,total-results.length), "Incomplete Georgia page");
    results.push(...page.results);
  }
  append(first);
  const parties = readParties(session,commons);
  const pages = Math.ceil(total/size);
  for (let start=1; start<pages; start+=3) {
    const indexes = [start,start+1,start+2].filter(i => i<pages);
    const batch = await Promise.all(indexes.map(read));
    batch.forEach(append);
  }
  const roster = await parties;
  return {gaSessionId:match.id, library:match.library,
    rows:results.map(r => officialBill(r,match,roster)), checkedAt:new Date().toISOString()};
}

export function reconcileGeorgia(session, batch, archive, source) {
  const previous = new Map(archive.map(row => [row.bill_number,row]));
  const used = new Set(), gaIds = new Set(), numbers = new Set();
  const library = batch.library || String(session.year_start) + (session.is_special ? "EX" : session.year_end);
  const historical = source === "georgia" && session.is_prior && session.year_end < new Date().getUTCFullYear();
  requireMatch(previous.size === archive.length && (historical || batch.rows.length >= previous.size) &&
    positive(batch.gaSessionId), "Incomplete Georgia session");
  const records = batch.rows.map(raw => {
    const number = raw.bill_number;
    const id = Number(raw.ga_legislation_id);
    const prior = previous.get(number);
    // Keep every established reference. New records use a reserved numeric
    // range derived solely from the official, immutable legislation ID.
    const key = String(prior?.legiscan_id ?? (8000000000 + id));
    requireMatch(validNumber.test(number) && positive(id) && positive(key) &&
      Number(raw.ga_session_id) === Number(batch.gaSessionId) && clean(raw.title) &&
      !numbers.has(number) && !used.has(key) && !gaIds.has(id) &&
      (!prior || (Number(prior.session_id) === Number(session.session_id) && prior.state === "GA" &&
       (!prior.ga_legislation_id || Number(prior.ga_legislation_id) === id) &&
       (!prior.ga_session_id || Number(prior.ga_session_id) === Number(batch.gaSessionId)))),
      "Inconsistent Georgia identity");
    numbers.add(number); gaIds.add(id); used.add(key);
    const secondary = source === "commons";
    const behind=prior?.last_action_date && (!raw.last_action_date || raw.last_action_date < prior.last_action_date);
    if (behind && !historical) throw Error("Source is behind the archive");
    if (behind) return {...prior,archiveOnly:true,source:"archive",
      ga_legislation_id:id,ga_session_id:Number(batch.gaSessionId),ga_library:library,ga_bill_number:raw.ga_bill_number,
      year_start:session.year_start,year_end:session.year_end,is_special:session.is_special,
      url:"https://www.legis.ga.gov/legislation/" + id};
    const names = raw.sponsors?.length ? raw.sponsors : prior?.sponsors || [];
    const sponsor = names[0] || raw.sponsor || prior?.sponsor || "Unknown";
    const record = {
      state:"GA", session_id:Number(session.session_id), session_name:session.session_name, session:session.session_name,
      year_start:Number(session.year_start), year_end:Number(session.year_end), is_special:session.is_special,
      session_year:Number(session.year_start), ga_session_id:Number(batch.gaSessionId), ga_library:library,
      ga_legislation_id:id, ga_bill_number:raw.ga_bill_number || number, bill_number:number, legiscan_id:key,
      title:clean(raw.title), chamber:determineChamber(number), bill_type:determineBillType(number),
      sponsor, sponsors:names, co_sponsors:names.slice(1),
      sponsor_party:raw.sponsor_party || (sponsor === prior?.sponsor ? prior.sponsor_party : null),
      current_committee:raw.current_committee || (secondary ? prior?.current_committee : null) || null,
      last_action:raw.last_action || null, last_action_date:raw.last_action_date || null,
      status:raw.status || georgiaStatus(raw.last_action,number),
      url:"https://www.legis.ga.gov/legislation/" + id, source
    };
    const change_hash = hash(record);
    return {...record, change_hash, extra:{change_hash}};
  });
  // A handful of measures disappeared from Georgia's historical index. A
  // complete, independently counted historical index may still be browsed
  // alongside those rows. Never write this mixed list to the shared archive.
  const missing = archive.filter(row => !numbers.has(row.bill_number));
  if (missing.length) {
    requireMatch(historical && missing.length <= Math.min(10, Math.ceil(archive.length * 0.01)) &&
      records.length && missing.every(r => !used.has(String(r.legiscan_id))), "Archived bill missing from source");
    for (const row of missing) records.push({...row,archiveOnly:true,source:"archive"});
  }
  const dataset_hash = hash(records.map(row => row.change_hash).sort());
  return {records,source,checkedAt:batch.checkedAt,stale:false,archiveOnly:records.filter(r=>r.archiveOnly).length,
    session:{...session,bill_count:records.length,dataset_hash}};
}
