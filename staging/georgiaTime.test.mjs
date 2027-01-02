import test from "node:test";
import assert from "node:assert/strict";
import { format, parseISO } from "date-fns";
import { eventInstant, eventTime, georgiaTime, meetingTime, storedRange } from "../src/lib/georgiaTime.js";

const stamp = date => format(date, "yyyy-MM-dd HH:mm");

test("the official meeting, cached UTC instant and calendar cell all agree", () => {
  const meeting = { start_time: "2026-12-15T12:00:00-05:00", _source: "legis-ga" };
  const cached = { ...meeting, start_time: "2026-12-15T17:00:00Z" };
  assert.equal(meetingTime(meeting, "MMM d, yyyy"), "Dec 15, 2026 · 12:00 PM ET");
  assert.equal(meetingTime(cached), meetingTime(meeting));
  assert.equal(stamp(eventTime(meeting)), "2026-12-15 12:00");
  assert.equal(stamp(eventTime(cached)), stamp(eventTime(meeting)));
  assert.equal(stamp(georgiaTime("2026-07-02T02:15:00Z")), "2026-07-01 22:15");
  assert.equal(meetingTime({ ...cached, all_day: true }), "Time TBD");
});

test("Eastern event editing round-trips winter and summer, preserving personal all-day dates", () => {
  for (const [field, utc] of [
    ["2026-12-15T12:00", "2026-12-15T17:00:00.000Z"],
    ["2026-07-01T22:15", "2026-07-02T02:15:00.000Z"],
  ]) {
    const instant = eventInstant(field).toISOString();
    assert.equal(instant, utc);
    assert.equal(stamp(eventTime({ start_time: instant })), field.replace("T", " "));
  }
  const start_time = eventInstant("2026-07-03T00:00", true).toISOString();
  assert.equal(stamp(eventTime({ start_time, all_day: true })), "2026-07-03 00:00");
});

test("database ranges include the entire Eastern day at daylight saving transitions", () => {
  const day = date => ({
    start: parseISO(date + "T00:00:00").toISOString(),
    end: parseISO(date + "T23:59:59.999").toISOString(),
  });
  assert.deepEqual(storedRange(day("2026-03-08")), {
    start: "2026-03-08T05:00:00.000Z", end: "2026-03-09T03:59:59.999Z",
  });
  assert.deepEqual(storedRange(day("2026-11-01")), {
    start: "2026-11-01T04:00:00.000Z", end: "2026-11-02T04:59:59.999Z",
  });
  const range = day("2026-12-15");
  const padded = storedRange(range, true);
  assert.ok(padded.start <= range.start && padded.end >= range.end);
});
