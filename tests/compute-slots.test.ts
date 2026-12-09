import { DateTime } from "luxon";
import { describe, expect, it } from "vitest";
import { computeAvailableDates, computeSlots, type SlotMaster, type SlotsData } from "@/server/services/slots/compute-slots";

const weekdays = [1, 2, 3, 4, 5, 6, 7];
const work = (start: string, end: string, days = weekdays) =>
  days.map((weekday) => ({ weekday, kind: "work" as const, start, end }));

function master(over: Partial<SlotMaster> = {}): SlotMaster {
  return { id: 1, rules: work("10:00", "18:00"), daysOff: [], timeOff: [], busy: [], ...over };
}
function data(over: Partial<SlotsData> = {}): SlotsData {
  return {
    timezone: "Europe/Moscow",
    date: "2030-06-10",
    durationMin: 60,
    stepMin: 30,
    bufferMin: 0,
    minNoticeMin: 0,
    maxAdvanceDays: 365,
    masters: [master()],
    ...over,
  };
}
const NOW = new Date("2030-06-01T00:00:00Z");
const local = (iso: string, zone: string) => DateTime.fromISO(iso, { zone: "utc" }).setZone(zone).toFormat("HH:mm");
const times = (d: SlotsData, now: Date | number = NOW) => computeSlots(d, now).map((s) => local(s.start, d.timezone));

describe("computeSlots", () => {
  it("builds a grid inside working hours, last slot ends at closing time", () => {
    const t = times(data());
    expect(t[0]).toBe("10:00");
    expect(t.at(-1)).toBe("17:00");
    expect(t).toHaveLength(15);
  });

  it("returns UTC instants (Moscow = UTC+3)", () => {
    expect(computeSlots(data(), NOW)[0].start).toBe("2030-06-10T07:00:00.000Z");
  });

  it("is deterministic and does not read the system clock", () => {
    const a = computeSlots(data(), NOW);
    const b = computeSlots(data(), NOW);
    expect(a).toEqual(b);
    // Far-future 'now' (past the date) -> nothing
    expect(computeSlots(data(), new Date("2031-01-01T00:00:00Z"))).toEqual([]);
  });

  it("supports several intervals and breaks", () => {
    const rules = [
      ...work("09:00", "13:00"),
      ...work("14:00", "18:00"),
      ...weekdays.map((weekday) => ({ weekday, kind: "break" as const, start: "11:00", end: "11:30" })),
    ];
    const t = times(data({ masters: [master({ rules })], durationMin: 60 }));
    expect(t).not.toContain("10:30"); // 10:30-11:30 overlaps the break
    expect(t).not.toContain("11:00");
    expect(t).not.toContain("12:30"); // would end 13:30 > 13:00
    expect(t).toContain("14:00");
    expect(t).not.toContain("13:00");
    expect(t).toContain("11:30");
  });

  it("respects existing bookings and the buffer (range [start, end+buffer))", () => {
    const busyStart = DateTime.fromISO("2030-06-10T12:00", { zone: "Europe/Moscow" }).toMillis();
    const busy = [{ start: busyStart, until: busyStart + 60 * 60_000 + 15 * 60_000 }]; // booking 12-13 + 15 buffer
    const t0 = times(data({ masters: [master({ busy })], bufferMin: 15 }));
    expect(t0).not.toContain("11:30"); // 11:30-12:30 overlaps
    expect(t0).not.toContain("11:00"); // 11:00-12:00 + 15 buffer = 12:15 overlaps the booking at 12:00
    expect(t0).toContain("10:30"); // 10:30-11:30 + 15 = 11:45, fine
    expect(t0).not.toContain("13:00"); // booking 12-13 holds the master until 13:15
    expect(t0).toContain("13:30");
  });

  it("new booking's own buffer blocks slot just before an existing booking", () => {
    const busyStart = DateTime.fromISO("2030-06-10T12:00", { zone: "Europe/Moscow" }).toMillis();
    const busy = [{ start: busyStart, until: busyStart + 3600_000 }];
    const t = times(data({ masters: [master({ busy })], bufferMin: 30 }));
    expect(t).not.toContain("11:00"); // ends 12:00 + 30 buffer overlaps booking
    expect(t).toContain("10:30"); // ends 11:30 + 30 = 12:00, touching is fine
    expect(t).toContain("13:00"); // existing booking ends exactly at 13:00 (touching is fine)
    expect(t).not.toContain("12:00");
  });

  it("applies min_notice relative to the injected now", () => {
    const now = DateTime.fromISO("2030-06-10T09:00", { zone: "Europe/Moscow" }).toMillis();
    const t = times(data({ minNoticeMin: 120 }), now);
    expect(t[0]).toBe("11:00");
  });

  it("applies max_advance_days using the local calendar day", () => {
    // NOW = Jun 1 03:00 Moscow -> Jun 11 is 10 days ahead
    expect(computeSlots(data({ date: "2030-06-11", maxAdvanceDays: 10 }), NOW)).not.toHaveLength(0);
    expect(computeSlots(data({ date: "2030-06-12", maxAdvanceDays: 10 }), NOW)).toHaveLength(0);
    // 22:00Z is already Jun 2 in Moscow -> Jun 12 is 10 days ahead
    const late = new Date("2030-06-01T22:00:00Z");
    expect(computeSlots(data({ date: "2030-06-12", maxAdvanceDays: 10 }), late)).not.toHaveLength(0);
    expect(computeSlots(data({ date: "2030-06-13", maxAdvanceDays: 10 }), late)).toHaveLength(0);
  });

  it("skips days off and vacations, and weekdays without rules", () => {
    expect(computeSlots(data({ masters: [master({ daysOff: ["2030-06-10"] })] }), NOW)).toEqual([]);
    expect(computeSlots(data({ masters: [master({ timeOff: [{ from: "2030-06-08", to: "2030-06-10" }] })] }), NOW)).toEqual([]);
    expect(computeSlots(data({ masters: [master({ rules: work("10:00", "18:00", [1, 2]) })], date: "2030-06-12" }), NOW)).toEqual([]);
  });

  it("any-master: merges masters and orders by load", () => {
    const dayStart = DateTime.fromISO("2030-06-10T10:00", { zone: "Europe/Moscow" }).toMillis();
    const m1 = master({ id: 1, busy: [{ start: dayStart, until: dayStart + 3600_000 }] });
    const m2 = master({ id: 2 });
    const slots = computeSlots(data({ masters: [m1, m2] }), NOW);
    expect(slots[0].masterIds).toEqual([2]); // 10:00 only m2 free
    expect(slots[2].masterIds).toEqual([2, 1]); // m2 has fewer bookings -> first
  });

  it("handles DST spring-forward (nonexistent local hour is skipped)", () => {
    // Europe/Berlin 2030-03-31: 02:00 -> 03:00
    const d = data({
      timezone: "Europe/Berlin",
      date: "2030-03-31",
      stepMin: 60,
      durationMin: 60,
      masters: [master({ rules: work("01:00", "05:00") })],
    });
    const t = times(d, new Date("2030-03-01T00:00:00Z"));
    // only 3 real hours exist between 01:00 and 05:00 local
    expect(t).toEqual(["01:00", "03:00", "04:00"]);
  });

  it("handles DST fall-back (repeated local hour yields distinct instants)", () => {
    // Europe/Berlin 2030-10-27: 03:00 -> 02:00
    const d = data({
      timezone: "Europe/Berlin",
      date: "2030-10-27",
      stepMin: 60,
      durationMin: 60,
      masters: [master({ rules: work("00:00", "06:00") })],
    });
    const slots = computeSlots(d, new Date("2030-10-01T00:00:00Z"));
    expect(slots).toHaveLength(7); // 7 real hours
    expect(new Set(slots.map((s) => s.start)).size).toBe(7);
  });

  it("computeAvailableDates lists only bookable dates", () => {
    const { date: _d, ...rest } = data({ masters: [master({ daysOff: ["2030-06-11"] })] });
    void _d;
    expect(computeAvailableDates(rest, ["2030-06-10", "2030-06-11", "2030-06-12"], NOW)).toEqual(["2030-06-10", "2030-06-12"]);
  });

  it("invalid date -> empty", () => {
    expect(computeSlots(data({ date: "nope" }), NOW)).toEqual([]);
  });
});
