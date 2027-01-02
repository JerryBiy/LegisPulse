import { format, parseISO } from "date-fns";
import { fromZonedTime, toZonedTime } from "date-fns-tz";

export const GEORGIA_ZONE = "America/New_York";

// Wall-clock values for date-fns calendar cells and datetime-local fields.
// Keep the original instants for links, ordering, elapsed time and storage.
export const georgiaTime = (instant = new Date()) => toZonedTime(instant, GEORGIA_ZONE);

export function meetingTime(meeting, datePattern = "") {
  const start = georgiaTime(meeting.start_time);
  const date = datePattern ? format(start, datePattern) + " · " : "";
  return date + (meeting.all_day ? "Time TBD" : format(start, "h:mm a") + " ET");
}

// Personal all-day events were saved as device-local dates. Never shift them.
export function eventTime(event, field = "start_time") {
  return event.all_day && !["legis-ga", "openstates"].includes(event._source)
    ? parseISO(event[field])
    : georgiaTime(event[field]);
}

export function eventInstant(value, allDay = false) {
  return allDay ? parseISO(value) : fromZonedTime(value, GEORGIA_ZONE);
}

// The public feed takes calendar dates, but Supabase filters UTC instants.
// Include the local date boundaries as well when reading personal all-day events.
export function storedRange(range, includeLocal = false) {
  const start = eventInstant(parseISO(range.start)).toISOString();
  const end = eventInstant(parseISO(range.end)).toISOString();
  return {
    start: includeLocal && range.start < start ? range.start : start,
    end: includeLocal && range.end > end ? range.end : end,
  };
}
