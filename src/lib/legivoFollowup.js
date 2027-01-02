import { billLabel, normalizeBill } from "./legivoEvidence.js";

const prefix = "https://www.legis.ga.gov/api/legislation/document/";
const documentPath = /^\d{4}(?:\d{4}|(?:EX|SP)[A-Z0-9]{0,4})\/[1-9]\d{0,11}$/;
export const taskLimit = 800;

// The task schema stores one editable title. Keep its bill, page and official
// document together so the citation can still be opened on a later visit.
export function followUp(source, entry) {
  const bill = normalizeBill(source.bill);
  const text = entry.analysis?.replace(/\s+/g," ").trim();
  if (!bill || !text || source.visibility !== "archive" || source.state !== "GA") return null;
  const page = Number.isSafeInteger(entry.page) && entry.page > 0 ? entry.page : null;
  const path = source.url?.startsWith(prefix) && source.url.slice(prefix.length);
  const citation = page ? " · p. " + page + (path && documentPath.test(path) ? " (" + path + ")" : "") : "";
  const action = entry.label === "Question" ? "Ask a witness" :
    ["For","Against"].includes(entry.label) ? "Check argument" : "Review";
  const full = billLabel(bill) + citation + " · " + action + " — " + text;
  const shortened = full.length > taskLimit;
  const title = shortened ? full.slice(0,taskLimit-1).replace(/\s+\S*$/u,"") + "…" : full;
  return {bill, title, original:shortened ? text : ""};
}

export function taskSource(title) {
  const match = title.match(/^[HS][BR] \d+[A-Z]* · p\. ([1-9]\d{0,4}) \(([^)]+)\)/);
  if (!match || !documentPath.test(match[2])) return null;
  return {page:match[1], href:prefix + match[2] + "#page=" + match[1]};
}
