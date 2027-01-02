// Georgia Commons is a secondary index. Keep official legislative fields only.
// See https://georgiacommons.org/api and https://api.georgiacommons.org/openapi.json
import { Buffer } from "node:buffer"
import {
  determineBillType, determineChamber, extractCommitteeFromLastAction,
  extractPrimaryParty, extractSponsorNames, mapLegiScanStatus
} from "../src/services/legiscanMapping.js"

const origin = "https://api.georgiacommons.org/api/"
const slugPattern = /^20\d\d-(?:20\d\d|special)$/
const documentPattern = /^bill:20\d\d-(?:20\d\d|special)\/(?:hb|hr|sb|sr)[1-9]\d{0,5}[a-z]{0,5}(?:@[1-9]\d{0,9})?$/
export const recordingPattern = /^meeting:20\d\d-\d\d-\d\d\/[a-z0-9][a-z0-9-]{1,176}$/
const maxResponse = 8 * 1024 * 1024
const maxCache = 40 * 1024 * 1024
const pageSize = 200
const checked = new WeakMap()
const validId = n => (typeof n === "string" || typeof n === "number") && /^[1-9]\d{0,11}$/.test(String(n))
function check(ok, message = "Unsupported Georgia Commons request", status = 502) {
  if (!ok) throw Object.assign(new Error(message), { status })
}

export function commonsSlug(session) {
  const start = Number(session?.year_start), end = Number(session?.year_end)
  const special = [true,1,"1"].includes(session?.is_special)
  // 2268 is "2026 1st Special Session" in the archive and "2026 Special
  // Session" in the GA 1034 index. No ordinal alias is assumed for other years.
  const name = String(session?.session_name || "").trim().replace(
    /\b(first|1st)\s+(?=special\b)/i, match => special && start === 2026 ? "" : match)
  const years = name.match(/\b20\d\d\b/g) || []
  const flag = session?.is_special
  check((!session?.state || session.state === "GA") &&
    Number.isInteger(start) && start >= 2000 && start <= 2098 &&
    (special || [false,0,"0"].includes(flag)) &&
    (special ? end === start && (!name || /^(?:20\d\d\s+)?special(?:\s+session)?$/i.test(name)) :
      start % 2 === 1 && end === start+1 && !/\b(special|extraordinary|called)\b/i.test(name)) &&
    years.every(year => [start,end].includes(Number(year))) &&
    (!session.ga_library || String(session.ga_library) === String(start)+(special ? "EX" : end)),
  "Ambiguous Georgia session")
  return String(start) + "-" + (special ? "special" : end)
}

export const atlantaMeetingsPath = "meetings?place_fips=1304000&level=municipal&include_overlapping=false&limit=40"
export const atlantaUpcomingPath = atlantaMeetingsPath + "&upcoming=true"
export const atlantaOrdinancesPath = "search?doc_type=ordinance&body=atlanta-city-council&place_fips=1304000&items=true&passages=0&facets=false&limit=200"

// Only identifier lookups and fixed listing filters. No arbitrary search text,
// target URLs, caller-provided headers, redirects, or additional collections.
function resolvePath(path) {
  check(typeof path === "string" && path.length <= 2500 && !/[#\\\s\x00-\x1f]|\/\//.test(path))
  if (path === atlantaMeetingsPath || path === atlantaUpcomingPath) return origin + path
  if (path.startsWith(atlantaOrdinancesPath)) {
    const suffix = path.slice(atlantaOrdinancesPath.length)
    check(!suffix || /^&cursor=[a-zA-Z0-9_.=-]{1,1200}$/.test(suffix))
    return origin + path
  }
  if (/^documents\/ordinance:city:atlanta\/\d{2}-o-\d{4}$/.test(path)) return origin + path
  const [raw, query, extra] = path.replace(/^\//, "").split("?")
  check(extra === undefined)
  const route = decodeURIComponent(raw)
  const params = new URLSearchParams(query)
  const keys = [...params.keys()]
  check(new Set(keys).size === keys.length)
  if(/^documents\/(?:agenda|minutes):20\d\d-\d\d-\d\d\/atlanta-[a-z0-9-]{1,120}$/.test(route)){
    check(!query)
    return origin+route
  }
  if(route.startsWith("documents/meeting:")){
    const parts=route.endsWith("/parts/transcript")
    const id=route.slice(10,parts?-"/parts/transcript".length:undefined)
    check(recordingPattern.test(id))
    check(parts?keys.length===2 && params.get("limit")==="500" && /^(?:0|[1-9]\d{0,3})$/.test(params.get("start")):!query)
    return origin+route+(parts?"?"+params:"")
  }
  if(route==="search"&&params.get("collection")==="legislative_meetings"){
    check(keys.every(k=>["collection","doc_type","items","facets","session","limit","cursor","passages"].includes(k))&&
      params.get("doc_type")==="meeting_transcript"&&params.get("items")==="false"&&params.get("facets")==="false"&&
      params.get("passages")==="0"&&params.get("limit")==="200"&&slugPattern.test(params.get("session"))&&
      (!params.has("cursor")||/^[A-Za-z\d_.=-]{1,1200}$/.test(params.get("cursor"))))
    return origin+route+"?"+params
  }
  if (route.startsWith("documents/")) {
    check(!query && documentPattern.test(route.slice(10)))
    return origin + route
  }
  if (route === "documents") {
    const ids = (params.get("ids") || "").split(",")
    check(keys.length === 1 && ids.length <= 20 && ids.every(id => documentPattern.test(id)))
  } else if (route === "search" || route === "members") {
    const search = route === "search"
    const allowed = search ? ["collection","doc_type","session","items","limit","facets","cursor"] : ["session","limit","offset"]
    check(keys.every(k => allowed.includes(k)) && slugPattern.test(params.get("session")))
    if (params.has("limit")) check(validId(params.get("limit")) && Number(params.get("limit")) <= (search ? pageSize : 500))
    if (params.has("offset")) check(/^\d{1,5}$/.test(params.get("offset")))
    if (params.has("cursor")) check(/^[A-Za-z\d_.=-]{1,1200}$/.test(params.get("cursor")))
    if (search) check(params.get("collection") === "bills" && params.get("doc_type") === "bill" &&
      params.get("items") === "true" && params.get("facets") === "false")
  } else check(route === "coverage" && !query)
  return origin + route + (keys.length ? "?" + params : "")
}

async function readJSON(response) {
  const length = Number(response.headers.get("content-length"))
  if (length > maxResponse) {
    await response.body?.cancel()
    check(false, "Georgia Commons record too large")
  }
  check(response.body, "Missing Georgia Commons response")
  let bytes = 0
  const parts = []
  // Limit decompressed bytes even for a chunked upstream response.
  for await (const part of response.body) {
    bytes += part.byteLength
    check(bytes <= maxResponse, "Georgia Commons record too large")
    parts.push(part)
  }
  const data = JSON.parse(Buffer.concat(parts).toString("utf8"))
  check(data && typeof data === "object" && !Array.isArray(data) && !data.error, "Invalid Georgia Commons response")
  return { data, bytes }
}

function waitFor(headers) {
  const raw = headers.get("retry-after") || headers.get("x-ratelimit-reset")
  if (raw && /^\d+$/.test(raw)) return Math.max(Number(raw), 1)*1000
  const delay = Date.parse(raw) - Date.now()
  return Number.isFinite(delay) && delay > 0 ? delay : 60000
}

// Create once per server process. The documented ceiling is 120/min and 2,000/h
// shared per IP. Reserve headroom, coalesce equal requests and never retry a 429.
export function createCommons({ send = fetch } = {}) {
  const cache = new Map(), pending = new Map()
  let history = [], bytes = 0, retryAt = 0
  async function load(url, previous) {
    const now = Date.now()
    history = history.filter(stamp => stamp > now - 3600000)
    check(now >= retryAt && history.length < 1200 && history.filter(stamp => stamp > now - 60000).length < 80 &&
      pending.size < 8, "Georgia Commons temporarily limited", 429)
    history.push(now)
    const headers = { Accept:"application/json" }
    if (previous?.etag) headers["If-None-Match"] = previous.etag
    const response = await send(url, { method:"GET", headers, redirect:"error", credentials:"omit", signal:AbortSignal.timeout(15000) })
    if (response.status === 429 || response.headers.get("x-ratelimit-remaining") === "0") {
      retryAt = Math.max(retryAt, Date.now() + waitFor(response.headers))
    }
    let record
    if (response.status === 304 && previous) {
      record = { ...previous, at:now }
    } else {
      if (!response.ok || response.redirected) {
        await response.body?.cancel()
        check(false, "Georgia Commons unavailable", response.status === 429 ? 429 : 502)
      }
      const etag = response.headers.get("etag")
      record = { ...await readJSON(response), at:now, etag:etag && etag.length < 200 ? etag : null }
    }
    if (cache.delete(url)) bytes -= previous.bytes
    cache.set(url, record)
    bytes += record.bytes
    while (bytes > maxCache || cache.size > 100) {
      const first = cache.keys().next().value
      bytes -= cache.get(first).bytes
      cache.delete(first)
    }
    return record
  }
  return async function commons(path) {
    const url = resolvePath(path)
    const prior = cache.get(url)
    let record = prior
    if (!prior || Date.now() - prior.at >= 15*60000) {
      if (!pending.has(url)) pending.set(url, load(url, prior).finally(() => pending.delete(url)))
      record = await pending.get(url)
    }
    // Downstream normalization cannot poison later reads of a cached response.
    const result = structuredClone(record.data)
    checked.set(result, record.at)
    return result
  }
}

const clean = value => typeof value === "string" && value.trim() ? value.trim() : null
function sourceDate(value) {
  if (!value) return null
  check(/^\d{4}-\d{2}-\d{2}$/.test(value) && Number.isFinite(Date.parse(value)) &&
    new Date(value).toISOString().slice(0,10) === value, "Invalid Georgia action date")
  return value
}

function statusOf(status, action, type) {
  if (!status && !action) return null
  // Commons' numeric codes differ from LegiScan. An assignment is not a signature,
  // and a single-chamber resolution may be adopted without a second chamber.
  if (/\bveto(?:ed)?\b/i.test(status)) return "vetoed"
  if (/\b(failed|dead)\b/i.test(status)) return "dead"
  if (/\b(signed|approved by governor|governor approved)\b/i.test(action)) return "signed"
  if (/\b(governor vetoed|vetoed by governor)\b/i.test(action)) return "vetoed"
  if (/\b(sent|transmitted|delivered) to governor\b/i.test(action)) return "sent_to_governor"
  if (/\b(assigned|referred|recommitted|committee)\b/i.test(action)) return "in_committee"
  if (type === "resolution" && /\badopted\b/i.test(action)) return "adopted"
  if (/^passed$/i.test(status)) return type === "resolution" ? "passed" : "passed_both_chambers"
  if (/^engrossed$/i.test(status)) return "sent_to_other_chamber"
  return mapLegiScanStatus(1, action || status)
}

// Accepts the typed bill record in search.results[].item or in /documents.
// Never copy generated summaries, policy classifications, quotation suggestions
// or model-derived headlines into a legislative record.
export function normalizeCommonsBill(item, session) {
  const slug = commonsSlug(session)
  const number = item?.bill_number
  const title = clean(item?.title)
  check(typeof number === "string" && /^(?:HB|HR|SB|SR)[1-9]\d{0,5}[A-Z]{0,5}$/.test(number) &&
    title && validId(item.bill_id) && validId(item.session_id), "Incomplete Georgia bill identity")
  const publicId = slug + "/" + number.toLowerCase()
  const special = slug.endsWith("-special")
  const billNumber = special ? number.replace(/(\d)EX$/, "$1") : number
  const expected = session.ga_session_id ?? session.gaSessionId
  const url = "https://www.legis.ga.gov/legislation/" + item.bill_id
  check(item.session_slug === slug && item.public_id === publicId &&
    item.number_slug === number.toLowerCase() &&
    (!item.id || item.id === "bill:" + publicId) &&
    (!expected || Number(expected) === Number(item.session_id)) &&
    item.chamber === number[0] && item.bill_type === number[1] &&
    (!item.state_url || item.state_url === url) &&
    (!item.session_name || commonsSlug({ ...session,session_name:item.session_name }) === slug),
  "Conflicting Georgia bill scope")
  const people = Array.isArray(item.sponsors_json) ? item.sponsors_json.filter(s => clean(s?.name))
    .sort((a,b) => (a.sponsor_order ?? Infinity) - (b.sponsor_order ?? Infinity)) : []
  const sponsors = extractSponsorNames(people).map(name => name.trim())
  const action = clean(item.last_action), status = clean(item.status_text)
  const type = determineBillType(number)
  return {
    state:"GA", ga_session_id:Number(item.session_id), ga_legislation_id:Number(item.bill_id),
    ga_bill_number:special && /\d$/.test(number) ? number + "EX" : number,
    bill_number:billNumber, title, description:clean(item.description),
    session_year:Number(session.year_start), chamber:determineChamber(number), bill_type:type,
    sponsors, co_sponsors:sponsors.slice(1), sponsor:sponsors[0] || null, sponsor_party:extractPrimaryParty(people),
    status:statusOf(status, action, type), status_text:status,
    current_committee:clean(item.committee?.name) || clean(item.committee) || extractCommitteeFromLastAction(action),
    last_action:action, last_action_date:sourceDate(item.last_action_date || item.status_date), url,
    commons_id:"bill:" + publicId,
    commons_url:"https://georgiacommons.org/state/legislative/bills/" + publicId
  }
}

export async function commonsMaster(session, commons) {
  const slug = commonsSlug(session)
  const params = new URLSearchParams({
    collection:"bills", doc_type:"bill", session:slug, items:"true", limit:String(pageSize), facets:"false"
  })
  const ids = new Set(), numbers = new Set(), cursors = new Set(), rows = []
  let total, gaSessionId, earliest = Date.now()
  for (let page = 0; page < 50; page++) {
    const result = await commons("search?" + params)
    const scope = result?.interpretation?.applied_filters
    earliest = Math.min(earliest, checked.get(result) ?? earliest)
    check(scope?.session === slug && scope.collections?.length === 1 && scope.collections[0] === "bills" &&
      scope.doc_types?.length === 1 && scope.doc_types[0] === "bill", "Unconfirmed Georgia session filter")
    total ??= result.total
    check(Number.isSafeInteger(total) && total > 0 && total <= pageSize * 50 &&
      result.total_kind === "matched" && result.total === total && result.documents_found === total &&
      Array.isArray(result.results) && result.results.length > 0 && result.results.length <= pageSize &&
      rows.length + result.results.length <= total, "Missing or inconsistent Georgia bill totals")
    for (const card of result.results) {
      check(card?.collection === "bills" && card.doc_type === "bill" && card.item, "Unexpected Georgia document")
      const row = normalizeCommonsBill(card.item, session)
      gaSessionId ??= row.ga_session_id
      check(gaSessionId === row.ga_session_id && row.commons_id === card.id &&
        !ids.has(row.ga_legislation_id) && !numbers.has(row.bill_number), "Duplicate or conflicting Georgia record")
      rows.push(row)
      numbers.add(row.bill_number)
      ids.add(row.ga_legislation_id)
    }
    if (!result.next_cursor) {
      check(rows.length === total && result.next_cursor === null, "Incomplete Georgia session")
      return { rows, gaSessionId, checkedAt:new Date(earliest).toISOString() }
    }
    check(rows.length < total && typeof result.next_cursor === "string" &&
      !cursors.has(result.next_cursor), "Inconsistent Georgia pagination")
    cursors.add(result.next_cursor)
    params.set("cursor",result.next_cursor)
  }
  throw Error("Georgia session page limit exceeded")
}
