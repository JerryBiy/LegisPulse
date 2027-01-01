// LegiScan API integration for Georgia bills
// API docs: https://legiscan.com/legiscan

import { providerRequest } from "@/lib/provider";


const isLikelyPdfUrl = (url) => {
  if (!url) return false;
  const normalized = String(url).toLowerCase();
  return normalized.includes(".pdf");
};

const isPdfMime = (mime) => {
  if (!mime) return false;
  return String(mime).toLowerCase().includes("pdf");
};

import { extractSponsorNames, extractPrimaryParty, PARTY_ID_MAP, extractCommitteeFromLastAction,
  determineChamber, determineBillType, mapLegiScanStatus, normalizeMasterList } from "./legiscanMapping.js";

const extractBillNumberValue = (billNumber) => {
  const number = parseInt(
    String(billNumber || "").replace(/\D/g, "") || "0",
    10,
  );
  return Number.isNaN(number) ? 0 : number;
};

const hasSponsorData = (bill) => {
  if (!bill) return false;
  if (Array.isArray(bill.sponsors) && bill.sponsors.length > 0) return true;
  const sponsor = String(bill.sponsor || "").trim();
  return sponsor.length > 0 && sponsor.toLowerCase() !== "unknown";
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

/**
 * Fetch a direct PDF/text link for a bill.
 * Uses getBill to enumerate text versions, then getBillText for the newest
 * text first so we can prefer a direct PDF link when available.
 */
export async function fetchBillPDFLink(legiscanBillId) {
  if (!legiscanBillId) {
    return { pdfLink: null, sponsorNames: [] };
  }

  const data = await legiscanRequest("getBill", { id: legiscanBillId });
  const bill = data.bill || {};
  const sponsorNames = extractSponsorNames(bill.sponsors);
  const texts = Array.isArray(bill.texts) ? [...bill.texts] : [];

  // Prefer most recent text documents first.
  texts.sort((a, b) => {
    const dateA = new Date(a?.date || 0).getTime() || 0;
    const dateB = new Date(b?.date || 0).getTime() || 0;
    return dateB - dateA;
  });

  let fallbackTextLink = null;

  for (const textItem of texts) {
    const docId = textItem?.doc_id || textItem?.text_id || textItem?.id;

    if (!docId) {
      const direct = textItem?.state_link || textItem?.url || null;
      if (direct && !fallbackTextLink) fallbackTextLink = direct;
      if (isLikelyPdfUrl(direct) || isPdfMime(textItem?.mime)) {
        return { pdfLink: direct, sponsorNames };
      }
      continue;
    }

    try {
      const textResponse = await legiscanRequest("getBillText", { id: docId });
      const text = textResponse.text || {};
      const direct =
        text.state_link ||
        text.url ||
        textItem?.state_link ||
        textItem?.url ||
        null;

      if (direct && !fallbackTextLink) fallbackTextLink = direct;

      if (isLikelyPdfUrl(direct) || isPdfMime(text.mime || textItem?.mime)) {
        return { pdfLink: direct, sponsorNames };
      }
    } catch (error) {
      // Continue trying older text records.
      console.warn(`getBillText failed for doc ${docId}:`, error);
    }
  }

  return {
    pdfLink: fallbackTextLink || bill.state_link || bill.url || null,
    sponsorNames,
  };
}

/**
 * Fetch bill text content (for AI summarization context).
 * Uses getBill -> getBillText and returns the newest useful text body.
 */
export async function fetchBillTextForAI(legiscanBillId) {
  if (!legiscanBillId) return "";

  const data = await legiscanRequest("getBill", { id: legiscanBillId });
  const bill = data.bill || {};
  const texts = Array.isArray(bill.texts) ? [...bill.texts] : [];

  texts.sort((a, b) => {
    const dateA = new Date(a?.date || 0).getTime() || 0;
    const dateB = new Date(b?.date || 0).getTime() || 0;
    return dateB - dateA;
  });

  // Limit how many text versions we attempt (avoid processing many large docs).
  const MAX_TEXT_ATTEMPTS = 3;
  let bestExtractedText = "";
  let attempts = 0;

  for (const textItem of texts) {
    if (attempts >= MAX_TEXT_ATTEMPTS) break;
    const docId = textItem?.doc_id || textItem?.text_id || textItem?.id;
    if (!docId) continue;
    attempts += 1;

    let textResponse = null;
    try {
      textResponse = await legiscanRequest("getBillText", { id: docId });
      const extracted = extractTextFromBillTextPayload(textResponse?.text);
      if (extracted && extracted.length > bestExtractedText.length) {
        bestExtractedText = extracted;

        // Early return once we have a strong candidate to reduce extra API calls.
        if (bestExtractedText.length >= 12000) {
          return bestExtractedText.slice(0, 30000);
        }
      }

      if (bestExtractedText.length < 300) {
        const pdfBytes = extractPdfBytesFromBillTextPayload(textResponse?.text);
        // Release the raw API response before parsing the PDF to free memory.
        textResponse = null;

        if (pdfBytes?.length) {
          const pdfText = await extractTextFromPdfBytes(pdfBytes);
          if (pdfText && pdfText.length > bestExtractedText.length) {
            bestExtractedText = pdfText;

            if (bestExtractedText.length >= 12000) {
              return bestExtractedText.slice(0, 30000);
            }
          }
        }
      } else {
        // Release the raw response if we're not doing PDF extraction.
        textResponse = null;
      }
    } catch (error) {
      textResponse = null;
      console.warn(`getBillText failed for AI context doc ${docId}:`, error);
    }
  }

  if (bestExtractedText.length < 300) {
    try {
      const { pdfLink } = await fetchBillPDFLink(legiscanBillId);
      if (isLikelyPdfUrl(pdfLink)) {
        const pdfText = await extractTextFromPdfUrl(pdfLink);
        if (pdfText && pdfText.length > bestExtractedText.length) {
          bestExtractedText = pdfText;
        }
      }
    } catch (error) {
      console.warn("PDF fallback failed for AI context", error);
    }
  }

  // Require sufficient text to avoid very short or metadata-only summaries.
  if (bestExtractedText.length < 300) {
    return "";
  }

  return bestExtractedText.slice(0, 30000);
}

/**
 * Parse a committee name from a LegiScan action string.
 * Handles patterns like "Assigned to Finance Committee" or
 * "Referred to Health & Human Services Committee".
 * Exported so Committees.jsx can use it when scanning bill history.
 */
export {extractCommitteeFromLastAction};

/**
 * Fetch text for the most recent N bill versions (for AI version-diff).
 * Returns an array sorted newest-first:
 *   [{ doc_id, date, type, type_id, text }]
 * Each `text` is extracted (html→text or pdf→text) and trimmed to maxLen.
 * Versions that cannot yield usable text are skipped.
 */
export async function fetchBillTextVersionsForAI(
  legiscanBillId,
  count = 2,
  maxLen = 18000,
) {
  if (!legiscanBillId) return [];

  const data = await legiscanRequest("getBill", { id: legiscanBillId });
  const bill = data.bill || {};
  const texts = Array.isArray(bill.texts) ? [...bill.texts] : [];

  texts.sort((a, b) => {
    const dateA = new Date(a?.date || 0).getTime() || 0;
    const dateB = new Date(b?.date || 0).getTime() || 0;
    return dateB - dateA;
  });

  const results = [];
  // Try up to count*2 versions so we still find `count` usable ones if some fail.
  const maxAttempts = Math.max(count * 2, count + 2);
  let attempts = 0;

  for (const textItem of texts) {
    if (results.length >= count || attempts >= maxAttempts) break;
    const docId = textItem?.doc_id || textItem?.text_id || textItem?.id;
    if (!docId) continue;
    attempts += 1;

    let extracted = "";
    let textResponse = null;
    try {
      textResponse = await legiscanRequest("getBillText", { id: docId });
      extracted = extractTextFromBillTextPayload(textResponse?.text) || "";

      if (extracted.length < 300) {
        const pdfBytes = extractPdfBytesFromBillTextPayload(textResponse?.text);
        textResponse = null;
        if (pdfBytes?.length) {
          const pdfText = await extractTextFromPdfBytes(pdfBytes);
          if (pdfText && pdfText.length > extracted.length) {
            extracted = pdfText;
          }
        }
      } else {
        textResponse = null;
      }
    } catch (error) {
      textResponse = null;
      console.warn(`getBillText failed for version doc ${docId}:`, error);
      continue;
    }

    if (!extracted || extracted.length < 300) continue;

    results.push({
      doc_id: docId,
      lc: extractLCNumber(extracted.slice(0, 800)),
      date: textItem?.date || null,
      type: textItem?.type || null,
      type_id: textItem?.type_id || null,
      text: extracted.slice(0, maxLen),
    });
  }

  return results;
}

/**
 * Make a request to LegiScan API
 */
async function legiscanRequest(operation, params = {}) {
  const response = await providerRequest("legiscan",{operation,params});
  const data = await response.json();

  if (data.status === "ERROR") {
    throw new Error(data.alert?.message || "LegiScan API error");
  }

  return data;
}

/**
 * Get the current/recent session ID for Georgia
 */
export async function getGASessionId() {
  const sessions = await getGASessions();
  return sessions[0]?.session_id ?? null;
}

/**
 * Fetch all bills for a Georgia session
 */
export async function fetchGABills(
  sessionId,
  {
    sponsorEnrichmentLimit = 200,
    enrichCommittees = true,
    enrichParties = true,
  } = {},
) {
  if (!Number.isSafeInteger(Number(sessionId)) || Number(sessionId) <= 0) {
    throw new Error("A valid LegiScan session_id is required.");
  }
  sessionId = Number(sessionId);

  const data = await legiscanRequest("getMasterList", {
    state: "GA",
    id: sessionId,
  });
  const bills = normalizeMasterList(data,sessionId);

  // ── Committee name enrichment via pending_committee_id ────────────────────
  // getMasterList returns pending_committee_id (an integer) but not the name.
  // Collect unique IDs, fetch names in parallel, then apply them to bills.
  if (enrichCommittees) try {
    const uniqueCommitteeIds = [
      ...new Set(
        bills
          .map((b) => b._pendingCommitteeId)
          .filter((id) => id && id !== 0),
      ),
    ];

    if (uniqueCommitteeIds.length > 0) {
      console.log(
        `[LegiScan] Resolving ${uniqueCommitteeIds.length} committee names…`,
      );
      const committeeNameMap = {};
      await Promise.allSettled(
        uniqueCommitteeIds.map(async (id) => {
          try {
            const res = await legiscanRequest("getCommittee", { id });
            const name =
              res.committee?.committee_name || res.committee?.name || null;
            if (name) committeeNameMap[id] = name;
          } catch (err) {
            console.warn(`[LegiScan] getCommittee(${id}) failed:`, err);
          }
        }),
      );

      for (const b of bills) {
        if (b._pendingCommitteeId && committeeNameMap[b._pendingCommitteeId]) {
          b.current_committee = committeeNameMap[b._pendingCommitteeId];
        }
      }

      console.log(
        `[LegiScan] Committee names resolved for ${
          bills.filter((b) => b.current_committee).length
        } bills`,
      );
    }
  } catch (err) {
    console.warn("[LegiScan] Committee enrichment failed:", err);
  }

  // Clean up temporary field
  for (const b of bills) delete b._pendingCommitteeId;

  // ── Party enrichment: one getSessionPeople call instead of one getBill per bill ──
  // getSessionPeople returns all legislators for the session with their party data.
  // We build a lookup map and apply party to every bill instantly.
  if (enrichParties) try {
    const peopleData = await legiscanRequest("getSessionPeople", {
      id: sessionId,
    });
    const peopleList =
      peopleData?.sessionpeople?.people || peopleData?.people || [];

    // Build two lookup maps: by people_id (fast) and by normalized name (fallback)
    const partyById = {};
    const partyByName = {};
    for (const person of peopleList) {
      const party =
        (typeof person.party === "string" &&
          person.party.trim().toUpperCase()) ||
        PARTY_ID_MAP[Number(person.party_id)] ||
        null;
      if (!party) continue;
      if (person.people_id != null) partyById[String(person.people_id)] = party;
      if (person.name) partyByName[person.name.trim().toLowerCase()] = party;
    }

    console.log(
      `[LegiScan] Session people loaded: ${peopleList.length} legislators, applying party to ${bills.length} bills`,
    );

    for (const billRecord of bills) {
      if (billRecord.sponsor_party) continue; // already set from master list

      // Try people_id from the raw master list sponsor objects (stored in _primarySponsorPeopleId)
      const pid = billRecord._primarySponsorPeopleId;
      if (pid && partyById[String(pid)]) {
        billRecord.sponsor_party = partyById[String(pid)];
        continue;
      }

      // Fallback: match by sponsor name
      const name = (billRecord.sponsor || "").trim().toLowerCase();
      if (name && partyByName[name]) {
        billRecord.sponsor_party = partyByName[name];
      }
    }
  } catch (err) {
    console.warn(
      "[LegiScan] getSessionPeople failed, skipping party lookup:",
      err,
    );
  }

  // Clean up temporary field
  for (const b of bills) delete b._primarySponsorPeopleId;

  // ── Sponsor-name enrichment: only for bills still missing a sponsor name ──
  const MAX_SPONSOR_ENRICHMENT = Math.max(
    0,
    Number(sponsorEnrichmentLimit) || 0,
  );
  const ENRICHMENT_CONCURRENCY = 8;

  const billsNeedingSponsors = bills
    .filter((bill) => bill.legiscan_id && !hasSponsorData(bill))
    .sort(
      (a, b) =>
        extractBillNumberValue(b.bill_number) -
        extractBillNumberValue(a.bill_number),
    )
    .slice(0, MAX_SPONSOR_ENRICHMENT);

  if (billsNeedingSponsors.length > 0) {
    console.log(
      `[LegiScan] Fetching sponsor names for ${billsNeedingSponsors.length} bills…`,
    );
    for (
      let i = 0;
      i < billsNeedingSponsors.length;
      i += ENRICHMENT_CONCURRENCY
    ) {
      const chunk = billsNeedingSponsors.slice(i, i + ENRICHMENT_CONCURRENCY);
      await Promise.allSettled(
        chunk.map(async (billRecord) => {
          try {
            const detailData = await legiscanRequest("getBill", {
              id: billRecord.legiscan_id,
            });
            const rawSponsors = detailData.bill?.sponsors;
            const sponsorNames = extractSponsorNames(rawSponsors);
            if (sponsorNames.length > 0) {
              billRecord.sponsor = sponsorNames[0];
              billRecord.sponsor_party =
                billRecord.sponsor_party || extractPrimaryParty(rawSponsors);
              billRecord.sponsors = sponsorNames;
              billRecord.co_sponsors = sponsorNames.slice(1);
            }
          } catch (error) {
            console.warn(
              `Failed sponsor enrichment for bill ${billRecord.legiscan_id}:`,
              error,
            );
          }
        }),
      );
    }
  }

  return bills;
}

// ─── Comparison helpers ──────────────────────────────────────
// Lightweight, cached lookups used by the Comparison page so users
// can search/select bills, pick versions and compare across years.

/**
 * List Georgia sessions (newest first) for the year picker.
 * Returns [{ session_id, session_name, year_start, year_end }].
 */
let cachedGASessions = null;
let cachedGASessionsAt = 0;
export async function getGASessions() {
  if (
    cachedGASessions &&
    Date.now() - cachedGASessionsAt < 30 * 60 * 1000
  ) {
    return cachedGASessions;
  }
  const data = await legiscanRequest("getSessionList", { state: "GA" });
  const sessions = (data.sessions || [])
    .map((s) => ({
      session_id: Number(s.session_id),
      session_name: s.session_name || s.name || `Session ${s.session_id}`,
      session_title:
        s.session_title ||
        s.session_name ||
        s.name ||
        `Session ${s.session_id}`,
      session_tag:
        s.session_tag ||
        (Number(s.special) === 1 ? "Special Session" : "Regular Session"),
      year_start: s.year_start,
      year_end: s.year_end,
      special: Number(s.special) === 1,
      prior: Number(s.prior) === 1,
      sine_die: Number(s.sine_die) === 1,
      prefile: Number(s.prefile) === 1,
      dataset_hash: s.dataset_hash || null,
    }))
    .filter(
      (session) =>
        Number.isSafeInteger(session.session_id) && session.session_id > 0,
    );
  // Newest first. session_id is the final tie-breaker for multiple sessions
  // in the same year (for example a regular and a later special session).
  sessions.sort(
    (a, b) =>
      (b.year_start || 0) - (a.year_start || 0) ||
      b.session_id - a.session_id ||
      (b.year_end || 0) - (a.year_end || 0),
  );
  cachedGASessions = sessions;
  cachedGASessionsAt = Date.now();
  return sessions;
}

/**
 * Lean master-list fetch (no party enrichment) for fast bill search.
 * Cached per session for the lifetime of the page.
 * Returns [{ legiscan_id, bill_number, title, last_action, status_date }].
 */
const cachedSessionBills = new Map();
export async function fetchGABillsLite(sessionId) {
  if (!Number.isSafeInteger(Number(sessionId)) || Number(sessionId) <= 0) {
    throw new Error("A valid LegiScan session_id is required.");
  }
  sessionId = Number(sessionId);
  if (cachedSessionBills.has(sessionId))
    return cachedSessionBills.get(sessionId);

  const data = await legiscanRequest("getMasterList", {
    state: "GA",
    id: sessionId,
  });
  const masterList = data.masterlist || {};
  const bills = [];
  for (const [key, item] of Object.entries(masterList)) {
    if (key === "session") continue;
    const bill = item.bill || item;
    const billNumber = String(bill.bill_number || bill.number || "")
      .replace(/\s+/g, "")
      .toUpperCase();
    if (!bill.bill_id || !billNumber) continue;
    bills.push({
      state: "GA",
      session_id: Number(sessionId),
      legiscan_id: bill.bill_id,
      bill_number: String(billNumber).toUpperCase(),
      title: bill.title || bill.description || "",
      last_action: bill.last_action || "",
      status_date: bill.status_date || bill.last_action_date || "",
    });
  }
  bills.sort((a, b) => a.bill_number.localeCompare(b.bill_number));
  cachedSessionBills.set(sessionId, bills);
  return bills;
}

/**
 * Search Georgia bills by bill number or title keyword within a session.
 * @param {string} query free text (e.g. "HB 1020" or "education")
 * @param {number} sessionId required LegiScan session_id
 * @param {number} [limit=25]
 */
export async function searchGABills(query, sessionId, limit = 25) {
  const q = String(query || "")
    .trim()
    .toLowerCase();
  if (!q) return [];
  const bills = await fetchGABillsLite(sessionId);
  // Normalise the query for bill-number matching ("hb 1020" → "hb1020").
  const compact = q.replace(/\s+/g, "");
  const scored = [];
  for (const b of bills) {
    const num = b.bill_number.toLowerCase();
    const title = b.title.toLowerCase();
    let score = 0;
    if (num === compact) score = 100;
    else if (num.startsWith(compact)) score = 80;
    else if (num.includes(compact)) score = 60;
    if (title.includes(q)) score = Math.max(score, 40);
    if (score > 0) scored.push({ ...b, _score: score });
  }
  scored.sort(
    (a, b) => b._score - a._score || a.bill_number.localeCompare(b.bill_number),
  );
  return scored.slice(0, limit).map(({ _score, ...rest }) => rest);
}

/**
 * Find a specific bill number within a session (for cross-year compare).
 * Returns { legiscan_id, bill_number, title } or null.
 */
export async function findBillInSession(billNumber, sessionId) {
  const target = String(billNumber || "")
    .replace(/\s+/g, "")
    .toUpperCase();
  if (!target || !sessionId) return null;
  const bills = await fetchGABillsLite(sessionId);
  return bills.find((b) => b.bill_number === target) || null;
}

/**
 * Fetch the newest usable bill text body (extracted) for a bill.
 * Returns { date, type, text } or null.
 */
export async function fetchNewestBillText(legiscanBillId) {
  const versions = await fetchBillTextVersionsForAI(legiscanBillId, 1);
  if (!versions || versions.length === 0) return null;
  const v = versions[0];
  return { date: v.date, type: v.type, text: v.text };
}

/**
 * Fetch just the sponsor info for a bill (single getBill call, no text loop).
 * Returns { sponsors, primarySponsor, coSponsors, party } — empty when none.
 */
export async function fetchBillSponsors(legiscanBillId) {
  if (!legiscanBillId) {
    return { sponsors: [], primarySponsor: null, coSponsors: [], party: null };
  }
  const data = await legiscanRequest("getBill", { id: legiscanBillId });
  const rawSponsors = data.bill?.sponsors;
  const sponsors = extractSponsorNames(rawSponsors);
  return {
    sponsors,
    primarySponsor: sponsors[0] || null,
    coSponsors: sponsors.slice(1),
    party: extractPrimaryParty(rawSponsors),
  };
}

/**
 * Enrich a list of bills with committee + history data via individual getBill calls.
 *
 * getMasterList does not include committee names or bill history — only the individual
 * getBill endpoint has both `bill.committee.name` (current assignment) and `bill.history`
 * (every past action, which is the only way to know which committee a bill passed through
 * after it has left committee).
 *
 * Runs CONCURRENCY requests in parallel. Calls onProgress(completed, total) after each
 * batch so the caller can show a progress bar. Returns only successful results; failures
 * are logged and skipped so a partial failure never aborts the whole sync.
 *
 * @param {Array<{legiscan_id: number|string, bill_number: string}>} bills
 * @param {function(number, number): void} [onProgress]
 * @returns {Promise<Array<{legiscan_id, bill_number, current_committee, history}>>}
 */
export async function enrichBillsWithDetails(bills, onProgress) {
  const CONCURRENCY = 6;
  const candidates = bills.filter((b) => b.legiscan_id);
  const results = [];
  let completed = 0;

  for (let i = 0; i < candidates.length; i += CONCURRENCY) {
    const chunk = candidates.slice(i, i + CONCURRENCY);
    const settled = await Promise.allSettled(
      chunk.map(async (bill) => {
        const data = await legiscanRequest("getBill", { id: bill.legiscan_id });
        const b = data.bill || {};
        return {
          legiscan_id: bill.legiscan_id,
          bill_number: bill.bill_number,
          current_committee: b.committee?.name || null,
          history: Array.isArray(b.history) ? b.history : [],
        };
      }),
    );

    for (const r of settled) {
      completed++;
      if (r.status === "fulfilled") {
        results.push(r.value);
      } else {
        console.warn(
          "[LegiScan] getBill enrichment failed:",
          r.reason?.message || r.reason,
        );
      }
    }

    if (onProgress) onProgress(completed, candidates.length);
  }

  return results;
}

/**
 * Get detailed bill information
 */
export async function fetchBillDetails(billId) {
  const data = await legiscanRequest("getBill", { id: billId });
  const bill = data.bill;

  // LegiScan API returns 'number' field, not 'bill_number'
  const billNumber = bill.bill_number || bill.number;

  return {
    legiscan_id: bill.bill_id,
    bill_number: billNumber,
    title: bill.title,
    description: bill.description,
    chamber: bill.chamber || bill.body || determineChamber(billNumber),
    bill_type: determineBillType(billNumber),
    sponsor: bill.sponsors?.[0]?.name || "Unknown",
    sponsor_party: extractPrimaryParty(bill.sponsors),
    sponsors: extractSponsorNames(bill.sponsors),
    co_sponsors: bill.sponsors?.slice(1).map((s) => s.name) || [],
    session_year: bill.session?.year_start || null,
    status: mapLegiScanStatus(bill.status, bill.status_desc),
    current_committee: bill.committee?.name,
    last_action: bill.history?.[0]?.action || bill.status_desc,
    last_action_date: bill.history?.[0]?.date || bill.status_date,
    url: bill.state_link || bill.url,
    texts: bill.texts || [],
    votes: bill.votes || [],
    history: bill.history || [],
  };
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

/**
 * Fetch the LC number for a bill by examining its text content.
 * Tries the newest text version first (HTML/text), then falls back to PDF parsing.
 * @param {string|number} legiscanBillId - The LegiScan bill ID
 * @returns {Promise<string|null>} The LC number or null
 */
export async function fetchBillLCNumber(legiscanBillId) {
  if (!legiscanBillId) return null;

  try {
    const data = await legiscanRequest("getBill", { id: legiscanBillId });
    const bill = data.bill || {};
    const texts = Array.isArray(bill.texts) ? [...bill.texts] : [];

    // Prefer newest text versions first
    texts.sort((a, b) => {
      const dateA = new Date(a?.date || 0).getTime() || 0;
      const dateB = new Date(b?.date || 0).getTime() || 0;
      return dateB - dateA;
    });

    // Try up to 2 text versions
    const MAX_ATTEMPTS = 2;
    let attempts = 0;

    for (const textItem of texts) {
      if (attempts >= MAX_ATTEMPTS) break;
      const docId = textItem?.doc_id || textItem?.text_id || textItem?.id;
      if (!docId) continue;
      attempts += 1;

      try {
        const textResponse = await legiscanRequest("getBillText", {
          id: docId,
        });
        const textPayload = textResponse?.text;

        // Try extracting from decoded text/HTML content first (fast)
        const textContent = extractTextFromBillTextPayload(textPayload);
        if (textContent) {
          const lc = extractLCNumber(textContent);
          if (lc) return lc;
        }

        // Try parsing embedded PDF binary (slower)
        const pdfBytes = extractPdfBytesFromBillTextPayload(textPayload);
        if (pdfBytes?.length) {
          const pdfText = await extractTextFromPdfBytes(pdfBytes);
          if (pdfText) {
            const lc = extractLCNumber(pdfText);
            if (lc) return lc;
          }
        }
      } catch (err) {
        console.warn(`[LC] getBillText failed for doc ${docId}:`, err);
      }
    }

    // Last resort: download PDF from URL and parse
    try {
      const { pdfLink } = await fetchBillPDFLink(legiscanBillId);
      if (pdfLink && isLikelyPdfUrl(pdfLink)) {
        const pdfText = await extractTextFromPdfUrl(pdfLink);
        if (pdfText) {
          const lc = extractLCNumber(pdfText);
          if (lc) return lc;
        }
      }
    } catch (err) {
      console.warn("[LC] PDF fallback failed:", err);
    }
  } catch (err) {
    console.warn(`[LC] Failed to fetch LC for bill ${legiscanBillId}:`, err);
  }

  return null;
}

/**
 * Fetch LC numbers for multiple bills in parallel with concurrency limit.
 * @param {Array<{bill_number: string, legiscan_id: string}>} bills
 * @param {function} onProgress - callback(current, total)
 * @returns {Promise<Record<string, string|null>>} map of bill_number → LC number
 */
export async function fetchLCNumbersForBills(bills, onProgress) {
  const CONCURRENCY = 4;
  /** @type {Record<string, string|null>} */
  const results = {};
  let completed = 0;

  for (let i = 0; i < bills.length; i += CONCURRENCY) {
    const chunk = bills.slice(i, i + CONCURRENCY);
    const chunkResults = await Promise.allSettled(
      chunk.map(async (bill) => {
        const lc = await fetchBillLCNumber(bill.legiscan_id);
        return { bill_number: bill.bill_number, lc };
      }),
    );

    for (const result of chunkResults) {
      completed += 1;
      if (result.status === "fulfilled") {
        results[result.value.bill_number] = result.value.lc;
      }
    }

    if (onProgress) onProgress(completed, bills.length);
  }

  return results;
}

/**
 * Check if API key is configured
 */
export function isLegiScanConfigured() {
  return import.meta.env.VITE_LEGISCAN_ENABLED !== "false";
}
