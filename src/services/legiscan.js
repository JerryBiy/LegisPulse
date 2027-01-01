// Georgia legislative records. Retain this module path for existing consumers.
import { providerRequest } from "@/lib/provider";
import { currentScope } from "@/lib/supabase";
import { extractLCNumber, extractSponsorNames, extractPrimaryParty, determineChamber,
  determineBillType, mapLegiScanStatus } from "./legiscanMapping.js";
export {extractLCNumber, extractCommitteeFromLastAction} from "./legiscanMapping.js";

const isLikelyPdfUrl = (url) => {
  if (!url) return false;
  const normalized = String(url).toLowerCase();
  return normalized.includes(".pdf");
};

const isPdfMime = (mime) => {
  if (!mime) return false;
  return String(mime).toLowerCase().includes("pdf");
};

const stripHtml = (value) =>
  String(value || "")
    .replace(/<script[\s\S]*?<\/script>/gi, " ")
    .replace(/<style[\s\S]*?<\/style>/gi, " ")
    .replace(/<[^>]+>/g, " ")
    .replace(/&nbsp;/gi, " ")
    .replace(/&amp;/gi, "&")
    .replace(/&lt;/gi, "<")
    .replace(/&gt;/gi, ">")
    .replace(/\s+/g, " ")
    .trim();

const normalizeWhitespace = (value) =>
  String(value || "")
    .replace(/\r\n/g, "\n")
    .replace(/\t/g, " ")
    .replace(/\u00a0/g, " ")
    .replace(/[ ]{2,}/g, " ")
    .replace(/\n{3,}/g, "\n\n")
    .trim();

const buildBillTextCandidates = (textPayload) => {
  const candidates = [];

  if (typeof textPayload === "string") {
    candidates.push(textPayload);
  }

  if (typeof textPayload === "object" && textPayload) {
    candidates.push(
      textPayload.text,
      textPayload.content,
      textPayload.doc,
      textPayload.document,
      textPayload.bill_text,
      textPayload.body,
      textPayload.full_text,
    );
  }

  return candidates;
};

const decodeBase64ToBinary = (value) => {
  const raw = String(value || "").trim();
  if (!raw || typeof atob !== "function") return "";

  const base64Like = /^[A-Za-z0-9+/=\r\n]+$/.test(raw) && raw.length % 4 === 0;
  if (!base64Like) return "";

  try {
    return atob(raw);
  } catch {
    return "";
  }
};

const binaryToBytes = (binary) =>
  Uint8Array.from(binary, (char) => char.charCodeAt(0));

const looksLikeReadableText = (text) => {
  const normalized = normalizeWhitespace(text);
  if (!normalized) return false;

  const words = normalized.split(/\s+/).filter(Boolean);
  if (words.length < 40) return false;

  // Must look like natural language text.
  const hasSentencePunctuation = /[\.!?;:]/.test(normalized);
  const hasNaturalSpacing = /\s/.test(normalized);
  const hasReasonableLength = normalized.length >= 300;

  return hasSentencePunctuation && hasNaturalSpacing && hasReasonableLength;
};

const decodeBase64IfLikely = (value) => {
  const raw = String(value || "").trim();
  if (!raw) return "";

  const binary = decodeBase64ToBinary(raw);
  if (!binary) {
    return raw;
  }

  try {
    // Detect PDF binary signature and reject as plain text source.
    if (binary.startsWith("%PDF-")) {
      return "";
    }

    const bytes = binaryToBytes(binary);
    let decoded = "";

    try {
      decoded = new TextDecoder("utf-8", { fatal: false }).decode(bytes);
    } catch {
      decoded = binary;
    }

    const normalized = normalizeWhitespace(decoded);

    // Prefer UTF-8 decoded text, but if it looks partially corrupted,
    // try the raw decoded binary string as a fallback.
    const replacementCharRatio = normalized.length
      ? (normalized.match(/�/g)?.length || 0) / normalized.length
      : 0;
    if (replacementCharRatio > 0.05) {
      const binaryFallback = normalizeWhitespace(binary);
      return binaryFallback;
    }

    return normalized;
  } catch {
    return raw;
  }
};

const extractPdfBytesFromBillTextPayload = (textPayload) => {
  const candidates = buildBillTextCandidates(textPayload);

  for (const candidate of candidates) {
    if (typeof candidate !== "string" || !candidate.trim()) continue;
    // Skip base64 blobs that would decode to more than MAX_PDF_BYTES.
    // Base64 encodes 3 bytes per 4 chars; estimate decoded size.
    const estimatedBytes = Math.ceil((candidate.trim().length * 3) / 4);
    if (estimatedBytes > MAX_PDF_BYTES) {
      console.warn(
        `Skipping oversized base64 PDF payload (~${(estimatedBytes / 1024 / 1024).toFixed(1)} MB).`,
      );
      continue;
    }
    const binary = decodeBase64ToBinary(candidate);
    if (!binary) continue;
    if (!binary.startsWith("%PDF-")) continue;
    return binaryToBytes(binary);
  }

  return null;
};

const extractTextFromBillTextPayload = (textPayload) => {
  if (!textPayload) return "";

  const candidates = buildBillTextCandidates(textPayload);

  let bestText = "";

  for (const candidate of candidates) {
    if (typeof candidate !== "string" || !candidate.trim()) continue;
    const decoded = decodeBase64IfLikely(candidate);
    if (!decoded) continue;

    const normalized =
      decoded.includes("<") && decoded.includes(">")
        ? normalizeWhitespace(stripHtml(decoded))
        : normalizeWhitespace(decoded);

    if (!normalized) continue;

    if (
      normalized.length > bestText.length &&
      looksLikeReadableText(normalized)
    ) {
      bestText = normalized;
    }
  }

  // Secondary fallback: if no strong candidate matched the heuristic,
  // accept the longest non-empty normalized candidate.
  if (!bestText) {
    for (const candidate of candidates) {
      if (typeof candidate !== "string" || !candidate.trim()) continue;
      const decoded = decodeBase64IfLikely(candidate);
      if (!decoded) continue;

      const normalized =
        decoded.includes("<") && decoded.includes(">")
          ? normalizeWhitespace(stripHtml(decoded))
          : normalizeWhitespace(decoded);

      if (normalized.length > bestText.length) {
        bestText = normalized;
      }
    }
  }

  return bestText;
};

// Maximum PDF binary size we'll attempt to parse (10 MB).
const MAX_PDF_BYTES = 10 * 1024 * 1024;

const extractTextFromPdfBytes = async (pdfData) => {
  if (!pdfData?.length) return "";

  // Reject oversized PDFs early to avoid OOM.
  if (pdfData.length > MAX_PDF_BYTES) {
    console.warn(
      `PDF too large for in-browser parsing (${(pdfData.length / 1024 / 1024).toFixed(1)} MB). Skipping.`,
    );
    return "";
  }

  let pdfDocument = null;
  let loadingTask = null;

  try {
    const pdfjs = await import("pdfjs-dist/legacy/build/pdf.mjs");
    const pdfWorker = await import("pdfjs-dist/build/pdf.worker.min.mjs?url");

    if (pdfjs.GlobalWorkerOptions?.workerSrc !== pdfWorker.default) {
      pdfjs.GlobalWorkerOptions.workerSrc = pdfWorker.default;
    }

    loadingTask = pdfjs.getDocument({
      data: pdfData,
      isEvalSupported: false,
    });

    pdfDocument = await loadingTask.promise;
    const numPages = pdfDocument.numPages || 0;
    if (numPages === 0) return "";
    const maxPages = Math.min(numPages, 60);
    const pageTexts = [];

    for (let pageNumber = 1; pageNumber <= maxPages; pageNumber += 1) {
      let page;
      try {
        page = await pdfDocument.getPage(pageNumber);
      } catch {
        // Skip pages that can't be loaded (malformed PDF, invalid page ref)
        continue;
      }
      try {
        const content = await page.getTextContent();
        const text = content.items
          .map((item) =>
            "str" in item && typeof item.str === "string" ? item.str : "",
          )
          .filter(Boolean)
          .join(" ");

        if (text) pageTexts.push(text);
      } finally {
        // Release per-page resources immediately.
        page.cleanup();
      }
    }

    const extracted = normalizeWhitespace(pageTexts.join("\n"));
    return extracted;
  } catch (error) {
    console.warn("Unable to extract PDF text for AI context", error);
    return "";
  } finally {
    // *** Critical: release the entire PDF document to free memory. ***
    if (pdfDocument) {
      try {
        pdfDocument.destroy();
      } catch {
        /* ignore */
      }
    }
    if (loadingTask) {
      try {
        loadingTask.destroy();
      } catch {
        /* ignore */
      }
    }
  }
};

// Maximum bytes to download for a remote PDF (10 MB).
const MAX_PDF_DOWNLOAD_BYTES = 10 * 1024 * 1024;

export const extractTextFromPdfUrl = async (pdfUrl) => {
  if (!pdfUrl) return "";

  let controller;
  try {
    controller = new AbortController();
    // Impose a 30-second timeout so a slow download doesn't hang forever.
    const timeoutId = setTimeout(() => controller.abort(), 30_000);

    const response = await fetch(pdfUrl, { signal: controller.signal });
    clearTimeout(timeoutId);

    if (!response.ok) return "";

    // Check Content-Length header to skip oversized PDFs before downloading.
    const contentLength = Number(response.headers.get("content-length") || 0);
    if (contentLength > MAX_PDF_DOWNLOAD_BYTES) {
      console.warn(
        `Remote PDF too large (${(contentLength / 1024 / 1024).toFixed(1)} MB). Skipping download.`,
      );
      return "";
    }

    // Stream into a limited buffer to guard against missing/wrong Content-Length.
    const reader = response.body?.getReader();
    if (!reader) {
      // Fallback for environments without ReadableStream.
      const buf = await response.arrayBuffer();
      if (buf.byteLength > MAX_PDF_DOWNLOAD_BYTES) return "";
      return await extractTextFromPdfBytes(new Uint8Array(buf));
    }

    const chunks = [];
    let totalBytes = 0;

    while (true) {
      const { done, value } = await reader.read();
      if (done) break;
      totalBytes += value.byteLength;
      if (totalBytes > MAX_PDF_DOWNLOAD_BYTES) {
        console.warn("PDF download exceeded size limit. Aborting.");
        reader.cancel();
        return "";
      }
      chunks.push(value);
    }

    // Merge chunks into a single Uint8Array.
    const pdfData = new Uint8Array(totalBytes);
    let offset = 0;
    for (const chunk of chunks) {
      pdfData.set(chunk, offset);
      offset += chunk.byteLength;
    }
    // Release chunk references immediately.
    chunks.length = 0;

    return await extractTextFromPdfBytes(pdfData);
  } catch (error) {
    if (error?.name === "AbortError") {
      console.warn("PDF download timed out or was aborted.");
    } else {
      console.warn("Unable to fetch PDF URL for AI context", error);
    }
    return "";
  }
};


const normalizeNumber = number => String(number || "").toUpperCase().replace(/\s+/g, "");

function sessionKey(value) {
  const id = Number(value);
  if (!Number.isSafeInteger(id) || id <= 0) throw Error("A Georgia legislative session is required.");
  return id;
}

function assertScope(scope) {
  if (!scope || scope !== currentScope()) throw Error("Workspace changed. Refresh this view.");
}

async function georgiaRequest(operation, params, scope = currentScope()) {
  assertScope(scope);
  const response = await providerRequest("georgia", {operation, params});
  const data = await response.json();
  assertScope(scope);
  if (!data || data.status === "ERROR") throw Error(data?.alert?.message || "Georgia records are unavailable.");
  return data;
}

function reference(bill, sessionId = null, billNumber = null) {
  const row = bill && typeof bill === "object" ? bill : null;
  const id = row ? row.legiscan_id ?? row.bill_id : bill;
  const number = normalizeNumber(row?.bill_number || billNumber);
  if (!id && !number) throw Error("Select a bill first.");
  if (row?.state && row.state !== "GA") throw Error("This bill belongs to another state.");
  if (sessionId && row?.session_id && Number(sessionId)!==Number(row.session_id)) {
    throw Error("This bill belongs to another Georgia session.");
  }
  return {
    ...(id ? {id} : {}),
    sessionId:sessionKey(sessionId ?? row?.session_id),
    ...(number ? {billNumber:number} : {}),
  };
}

async function getBill(ref, scope = currentScope()) {
  const data = await georgiaRequest("getBill", ref, scope);
  const bill = data.bill;
  const sid = bill?.session_id ?? bill?.session?.session_id;
  const number = normalizeNumber(bill?.bill_number || bill?.number);
  if (!bill || (sid != null && Number(sid) !== ref.sessionId) ||
    (bill.state && bill.state !== "GA") || (number && ref.billNumber && number !== ref.billNumber)) {
    throw Error("The requested Georgia bill and session could not be verified.");
  }
  return bill;
}

// Request one verified session at a time. Only in-flight calls are shared.
// Do not retain a user's hydrated bill set in a service-level lifetime cache.
const pendingMasters = new Map();
export function fetchGAMaster(sessionId, ifHash = null) {
  const id = sessionKey(sessionId);
  const scope = currentScope();
  const key = JSON.stringify([scope,id,ifHash]);
  if (pendingMasters.has(key)) return pendingMasters.get(key);
  const request = georgiaRequest("getMasterList",ifHash ? {id,ifHash} : {id},scope).then(data => {
    if (ifHash && data.unchanged === true && data.session?.dataset_hash === ifHash &&
        Number(data.session.session_id)===id && data.session.state==="GA" && !data.stale &&
        Number.isFinite(Date.parse(data.checkedAt))) return data;
    if (Number(data.session?.session_id) !== id || (data.session.state && data.session.state !== "GA") ||
        !Array.isArray(data.records) || (!data.stale && Number(data.session.bill_count) > data.records.length)) {
      throw Error("Georgia returned an unverified session. Stored records are unchanged.");
    }
    const seen = new Set();
    const records = data.records.map(row => {
      const number = normalizeNumber(row?.bill_number);
      if (!number || seen.has(number) || !row?.legiscan_id ||
          (row.state && row.state !== "GA") || (row.session_id != null && Number(row.session_id) !== id)) {
        throw Error("Georgia returned an incomplete or mixed session. Stored records are unchanged.");
      }
      seen.add(number);
      return {...row, state:"GA", session_id:id, bill_number:number};
    });
    return {...data,records};
  }).finally(()=>pendingMasters.delete(key));
  pendingMasters.set(key,request);
  return request;
}

export async function fetchGABills(sessionId, _options = {}) {
  const snapshot = await fetchGAMaster(sessionId);
  if (snapshot.stale && !snapshot.records.length) {
    throw Error(snapshot.reason === "unpublished"
      ? "Georgia has not published this session yet."
      : "Georgia did not return bill records for this session.");
  }
  return snapshot.records;
}

export async function getGASessions() {
  const {sessions} = await georgiaRequest("getSessionList",{state:"GA"});
  if (!Array.isArray(sessions)) throw Error("The Georgia session directory could not be loaded.");
  return sessions.map(s=>({
    ...s,
    session_id:sessionKey(s.session_id),
    session_name:s.session_name || s.name || "Session "+s.session_id,
    session_title:s.session_title || s.session_name || s.name || "Session "+s.session_id,
    session_tag:s.session_tag || (Number(s.special) === 1 ? "Special Session" : "Regular Session"),
    special:Number(s.special)===1,
    prior:Number(s.prior)===1,
    sine_die:Number(s.sine_die)===1,
    prefile:Number(s.prefile)===1,
  })).sort((a,b)=>b.year_start-a.year_start || b.session_id-a.session_id);
}

export async function getGASessionId() {
  const sessions = await getGASessions();
  return sessions.find(session=>!session.prior)?.session_id ?? sessions[0]?.session_id ?? null;
}

export async function fetchGABillsLite(sessionId) {
  const bills = await fetchGABills(sessionId);
  return bills.map(bill=>({
    state:"GA", session_id:bill.session_id, legiscan_id:bill.legiscan_id,
    bill_number:bill.bill_number, title:bill.title || "", last_action:bill.last_action || "",
    status_date:bill.status_date || bill.last_action_date || "",
  }));
}

export function searchBillRows(bills, query, limit = 25) {
  const q = String(query || "").trim().toLowerCase();
  if (!q) return [];
  const compact = q.replace(/\s+/g, "");
  const scored = [];
  for (const b of bills) {
    const num = normalizeNumber(b.bill_number).toLowerCase();
    const title = String(b.title || "").toLowerCase();
    let score = 0;
    if (num === compact) score = 100;
    else if (num.startsWith(compact)) score = 80;
    else if (num.includes(compact)) score = 60;
    if (title.includes(q)) score = Math.max(score, 40);
    if (score > 0) scored.push({ ...b, _score: score });
  }
  scored.sort((a,b)=>b._score-a._score || a.bill_number.localeCompare(b.bill_number));
  return scored.slice(0,limit).map(({_score,...rest})=>rest);
}

export async function searchGABills(query,sessionId,limit=25) {
  if (!String(query || "").trim()) return [];
  return searchBillRows(await fetchGABillsLite(sessionId),query,limit);
}

export async function findBillInSession(billNumber,sessionId) {
  const target = normalizeNumber(billNumber);
  if (!target || !sessionId) return null;
  const bills = await fetchGABillsLite(sessionId);
  return bills.find(b=>b.bill_number===target) || null;
}

const versionNumber = item => Number(item?.versionNumber ?? item?.version_number ?? 0);
const documentId = item => item?.doc_id ?? item?.text_id ?? item?.id;
const versionDate = item => Date.parse(item?.date || "") || 0;

function documents(bill) {
  const seen = new Set();
  return [...(bill.texts || [])].sort((a,b)=>
    Number(Boolean(b.isCurrent))-Number(Boolean(a.isCurrent)) ||
    versionNumber(b)-versionNumber(a) || versionDate(b)-versionDate(a)
  ).filter(item=>{
    const id = documentId(item);
    if (!id) return Boolean(item?.state_link || item?.url);
    if (seen.has(String(id))) return false;
    seen.add(String(id));
    return true;
  });
}

// Only present browser links served by the Georgia legislature. A cached
// third-party URL does not establish that a matching document is available.
export function officialBillLink(url) {
  if (!url) return null;
  try {
    const parsed = new URL(url);
    if (!/^https?:$/.test(parsed.protocol) || !/(^|\.)legis\.ga\.gov$/i.test(parsed.hostname) ||
        parsed.username || parsed.password || parsed.port) return null;
    parsed.protocol = "https:";
    return parsed.href;
  } catch { return null; }
}

export function billSourceLink(bill) {
  const official = officialBillLink(bill?.url) || officialBillLink(bill?.state_link) || officialBillLink(bill?.pdf_url);
  if (official || bill?.legiscan_id || !bill?.pdf_url) return official;
  // A locally created bill can have a user-supplied PDF on a separate host.
  try {
    const custom = new URL(bill.pdf_url);
    return custom.protocol==="https:" && !custom.username && !custom.password &&
      !/(^|\.)(legiscan\.com|openstates\.org)$/i.test(custom.hostname) ? custom.href : null;
  } catch { return null; }
}

export function sourceLabel(source) {
  return source === "commons" ? "Georgia Commons" : source === "archive" ? "Stored archive" : "Georgia General Assembly";
}

export async function fetchBillPDFLink(bill,sessionId=null,billNumber=null) {
  if (!bill) return {pdfLink:null,sponsorNames:[]};
  // The same verified response contains history, roll calls, sponsor names
  // and version identifiers. Reading those fields needs no PDF downloads.
  const detail = await fetchBillDetails(bill,sessionId,billNumber);
  const newest = detail.texts[0];
  const direct = newest?.state_link;
  return {
    pdfLink: direct || detail.url,
    isPdf: Boolean(direct && (isLikelyPdfUrl(direct) || isPdfMime(newest?.mime))),
    sponsorNames: detail.sponsors,
    detail,
  };
}

async function readDocument(item,ref,scope) {
  const id = documentId(item);
  if (!id) throw Error("No official document identifier is available.");
  const {text} = await georgiaRequest("getBillText", {
    id, sessionId:ref.sessionId, billId:ref.id, billNumber:ref.billNumber,
  },scope);
  if (!text || (text.doc_id != null && String(text.doc_id)!==String(id))) {
    throw Error("The requested Georgia document is unavailable.");
  }
  let extracted;
  if (isPdfMime(text.mime)) {
    const bytes = extractPdfBytesFromBillTextPayload(text);
    extracted = bytes?.length ? await extractTextFromPdfBytes(bytes) : "";
  } else {
    extracted = typeof text.content === "string" ? normalizeWhitespace(text.content) : extractTextFromBillTextPayload(text);
  }
  assertScope(scope);
  if (!extracted?.trim()) throw Error("The official document has no readable text.");
  return extracted;
}

export async function fetchBillTextVersionsForAI(bill, count=2, maxLen=18000, sessionId=null, billNumber=null) {
  if (!bill) return [];
  const scope = currentScope();
  const ref = reference(bill,sessionId,billNumber);
  const data = await getBill(ref,scope);
  const results = [];
  let failure;
  // Never replace an unreadable latest version with a different document.
  for (const [index,item] of documents(data).slice(0,count).entries()) {
    assertScope(scope);
    try {
      const content = await readDocument(item,ref,scope);
      results.push({
        doc_id:documentId(item),
        lc:item.lc || extractLCNumber(item.type) || extractLCNumber(content.slice(0,800)),
        date:item.date || null, type:item.type || null, type_id:item.type_id || null,
        chamber:item.chamber || null, versionName:item.name || null,
        versionNumber:versionNumber(item) || null,
        state_link:officialBillLink(item.state_link),
        newest:index===0, text:content.slice(0,maxLen),
      });
    } catch (error) {
      assertScope(scope);
      failure = error;
    }
  }
  if (!results.length && failure) throw failure;
  return results;
}

export async function fetchBillTextForAI(bill,sessionId=null,billNumber=null) {
  const [current] = await fetchBillTextVersionsForAI(bill,1,30000,sessionId,billNumber);
  return current?.text || "";
}

export async function fetchNewestBillText(bill,sessionId=null,billNumber=null) {
  const [item] = await fetchBillTextVersionsForAI(bill,1,18000,sessionId,billNumber);
  return item || null;
}

export async function fetchBillSponsors(bill,sessionId=null,billNumber=null) {
  const raw = bill ? (await getBill(reference(bill,sessionId,billNumber))).sponsors : [];
  const sponsors = extractSponsorNames(raw);
  return {sponsors,primarySponsor:sponsors[0] || null,coSponsors:sponsors.slice(1),party:extractPrimaryParty(raw)};
}

export async function fetchBillDetails(billId,sessionId=null,billNumber=null) {
  const ref = reference(billId,sessionId,billNumber);
  const bill = await getBill(ref);
  const number = normalizeNumber(bill.bill_number || bill.number || ref.billNumber);
  const sponsors = extractSponsorNames(bill.sponsors);
  return {
    state:"GA", session_id:ref.sessionId, legiscan_id:ref.id || bill.bill_id, bill_number:number,
    title:bill.title, description:bill.description,
    chamber:bill.chamber || bill.body || determineChamber(number),
    bill_type:determineBillType(number), sponsor:sponsors[0] || "Unknown",
    sponsor_party:extractPrimaryParty(bill.sponsors), sponsors, co_sponsors:sponsors.slice(1),
    session_year:bill.session?.year_start || null,
    status:typeof bill.status === "string" && /^[a-z_]+$/.test(bill.status)
      ? bill.status : mapLegiScanStatus(bill.status,bill.status_desc),
    current_committee:bill.committee?.name,
    committees:Array.isArray(bill.committees) ? bill.committees : [],
    last_action:bill.history?.[0]?.action || bill.status_desc,
    last_action_date:bill.history?.[0]?.date || bill.status_date,
    url:officialBillLink(bill.state_link || bill.url),
    source:bill.source || null,
    texts:documents(bill).map(text=>({...text, state_link:officialBillLink(text.state_link || text.url)})),
    votes:Array.isArray(bill.votes) ? bill.votes : [],
    history:Array.isArray(bill.history) ? bill.history : [],
  };
}

// Choose from the saved session, never the enriched result. Completing a
// lookup must not queue another batch and eventually load the whole session.
export function selectBillPreviews(rows, numbers, selectedNumber, sessionId) {
  const wanted = new Set(numbers.map(normalizeNumber));
  const selected = normalizeNumber(selectedNumber);
  const queued = new Map();
  let exact;
  for (const row of rows) {
    if (!row.legiscan_id || !row.bill_number || row.state && row.state !== "GA" ||
        row.session_id && Number(row.session_id) !== Number(sessionId)) continue;
    const number = normalizeNumber(row.bill_number);
    if (number===selected) exact=row;
    if (queued.size < 6 && wanted.has(number)) queued.set(number,row);
    if (queued.size===6 && (!selected || exact)) break;
  }
  if (exact) queued.set(selected,exact);
  return [...queued.values()];
}

// Overlay public fields in the scoped query client only. Do not persist a
// private row, replace its identity or discard saved committee annotations.
export function withBillDetails(row,detail) {
  if (!row || !detail || row.state && row.state !== detail.state ||
      row.session_id && Number(row.session_id) !== detail.session_id ||
      normalizeNumber(row.bill_number) !== detail.bill_number ||
      row.legiscan_id && String(row.legiscan_id) !== String(detail.legiscan_id)) return row;
  const saved = Array.isArray(row.history) ? row.history : [];
  const eventKey = e => JSON.stringify([e?.date || "",typeof e === "string" ? e : e?.action || e?.description || ""]);
  const byEvent = new Map(saved.map(event=>[eventKey(event),event]));
  const liveHistory = detail.history.map(event=>{
    const key=eventKey(event);
    const prior=byEvent.get(key);
    byEvent.delete(key);
    return prior && typeof prior==="object" ? {...prior,...event} : event;
  });
  const names = detail.sponsors.length ? detail.sponsors : row.sponsors;
  return {
    ...row,
    sponsor:detail.sponsors[0] || row.sponsor,
    sponsors:names,
    co_sponsors:detail.sponsors.length ? detail.co_sponsors : row.co_sponsors,
    sponsor_party:detail.sponsor_party || row.sponsor_party,
    description:row.description || detail.description,
    current_committee:detail.current_committee || row.current_committee,
    committees:detail.committees.length ? detail.committees : row.committees,
    history:liveHistory.length ? [...liveHistory,...byEvent.values()] : saved,
    votes:detail.votes.length ? detail.votes : row.votes,
    texts:detail.texts.length ? detail.texts : row.texts,
    lc_number:detail.texts[0]?.lc || row.lc_number,
    url:detail.url || row.url,
  };
}

export async function fetchBillLCNumber(bill,sessionId=null,billNumber=null) {
  if (!bill) return null;
  const [latest] = await fetchBillTextVersionsForAI(bill,1,1000,sessionId,billNumber);
  return latest?.lc || null;
}

async function collectDetails(bills,load,onProgress) {
  const scope = currentScope();
  const results = [];
  for (let i=0;i<bills.length;i+=3) {
    assertScope(scope);
    const batch = await Promise.allSettled(bills.slice(i,i+3).map(row=>load(row)));
    assertScope(scope);
    for (const item of batch) if (item.status==="fulfilled") results.push(item.value);
    onProgress?.(Math.min(i+3,bills.length),bills.length);
  }
  return results;
}

export function enrichBillsWithDetails(bills,onProgress) {
  return collectDetails(bills,bill=>fetchBillDetails(bill),onProgress);
}

export async function fetchLCNumbersForBills(bills,onProgress) {
  const results = await collectDetails(bills,async bill=>[bill.bill_number,await fetchBillLCNumber(bill)],onProgress);
  return Object.fromEntries(results);
}

// Compatibility for callers of the old capability check. No key is needed.
export function isLegiScanConfigured() { return true; }
