import { isDate, localDate, sessionFor, videoId } from "../../supabase/functions/meeting-sweep/sources.js";
import { billForSession, normalizeBill } from "./legivoEvidence.js";

// The archive stores SB3 in both regular and special sessions. EX is a
// jurisdiction/session qualifier, never permission to fall back to regular SB3.
export function specialSession(sessions, day) {
  const rows = sessions.map(s => ({...s, is_special:s.special ?? s.is_special}));
  return sessionFor(rows, day, "special session");
}

export function mentionedBill(value, current, special, verified) {
  const bill = normalizeBill(value);
  if (!bill || !/^[HS][BR][1-9]\d{0,4}(?:EX)?$/.test(bill)) return null;
  if (!bill.endsWith("EX")) return {number:bill, session:current};
  if (special?.state !== "GA" || !(special.special ?? special.is_special)) return null;
  const number = billForSession(bill, special);
  const match = verified?.find(row => row.bill_number === number && Number(row.session_id) === Number(special.session_id));
  return match ? {number, session:special, title:match.title} : null;
}

export function meetingDay(meeting) {
  const start = meeting?.start_time;
  if (isDate(start)) return start;
  return Number.isFinite(Date.parse(start)) ? localDate(new Date(start)) : "";
}

const chamber = value => ({1:"House", 2:"Senate", 3:"Joint"})[value] || value;
const only = items => items.length === 1 ? items[0] : null;
const recording = meeting => String(meeting.videoUrl || "").match(
  /^https:\/\/(?:(?:www\.)?vimeo\.com\/(?:showcase\/\d+\/video\/)?|player\.vimeo\.com\/video\/)(\d+)\/?(?:[?#].*)?$/i
)?.[1];

function committee(title, day) {
  const date = new Date(day).toLocaleDateString("en-US", {timeZone:"UTC", month:"long", day:"numeric", year:"numeric"});
  return String(title || "").trim().toLowerCase()
    .replace(new RegExp("[ ,–-]+(?:" + day + "|" + date.toLowerCase() + ")$"), "")
    .replace(/^(?:house|senate)\s+/, "").replace(/\s+committee$/, "")
    .replace(/&/g, " and ").replace(/\s+/g, " ").trim();
}

// A Vimeo showcase is a room reused across hearings. Require the same Georgia
// date and session, then a recording ID or one exact committee/chamber match.
export function matchingNotes(meeting, rows, sessionId) {
  const day = meetingDay(meeting);
  if (!day || (meeting.session_id && Number(meeting.session_id) !== Number(sessionId))) return null;
  const sameDay = rows.filter(row => Number(row.session_id) === Number(sessionId) && row.meeting_date === day && videoId(row.video_id));
  const id = recording(meeting);
  if (id) return only(sameDay.filter(row => row.video_id === id));
  const name = committee(meeting.title, day);
  if (!name || /^(?:joint|committee|meeting|committee meeting|legislative event)$/.test(name)) return null;
  return only(sameDay.filter(row => committee(row.title, day) === name &&
    (row.chamber === chamber(meeting.chamber) || /^joint\s/.test(name))));
}

export function matchingAgenda(item, meetings) {
  const matches = meetings.filter(meeting => meeting.id && matchingNotes(meeting,[item],item.session_id));
  const recorded = matches.filter(meeting => recording(meeting));
  if (recorded.length) return only(recorded);
  // Joint hearings can have one calendar listing from each chamber.
  const sameChamber = matches.filter(meeting => chamber(meeting.chamber) === item.chamber);
  return only(sameChamber.length ? sameChamber : matches);
}
