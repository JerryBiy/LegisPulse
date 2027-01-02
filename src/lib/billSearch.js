import { billForSession, billInQuestion, normalizeBill, questionTerms } from "./legivoEvidence.js";

export function billSearch(value,session=null) {
  const text = String(value || "").trim().toLowerCase();
  const number = billForSession(normalizeBill(text) || billInQuestion(text),session);
  const topic = questionTerms(text).replace(/\b(a|an|are|and|can|find|related|relating|relates|that|with|you)\b/g," ").trim() || text;
  const terms = topic.split(/[^a-z0-9]+/).filter(Boolean);
  const compact = text.replace(/\s+/g,"");
  return { number, terms, score(bill, includeActions = false) {
    const id = String(bill.bill_number || "").toUpperCase().replace(/\s+/g,"");
    if (number) return number === id ? 100 : 0;
    if (!terms.length) return 0;
    if (id.toLowerCase().startsWith(compact)) return 80;
    if (id.toLowerCase().includes(compact)) return 60;
    const title = String(bill.title || "").toLowerCase();
    if (title.includes(topic)) return 40;
    if (terms.every(term => title.includes(term))) return 30;
    if (includeActions) {
      const detail = [title, bill.current_committee, bill.last_action].join(" ").toLowerCase();
      if (terms.every(term => detail.includes(term))) return 20;
    }
    return 0;
  }};
}

const billOrder = new Intl.Collator("en",{numeric:true});
export function searchBillRows(bills, query, limit = 25) {
  const search = billSearch(query);
  const scored = [];
  for (const bill of bills) {
    const score = search.score(bill);
    if (score > 0) scored.push({bill,score});
  }
  scored.sort((a,b)=>b.score-a.score || billOrder.compare(a.bill.bill_number,b.bill.bill_number));
  return scored.slice(0,limit).map(row=>row.bill);
}

// Keep public phrase searches separate from private notes and AI questions.
export function textPhrase(input) {
  if (typeof input!=="string" || input.length>184) return "";
  const phrase=input.trim().replace(/^["“](.+)["”]$/,"$1").replace(/\s+/g," ").trim();
  return phrase.length>=2 && phrase.length<=180 && /[\p{L}\d]/u.test(phrase) &&
    /^[\p{L}\d .,'’&()§/-]+$/u.test(phrase) ? phrase : "";
}
