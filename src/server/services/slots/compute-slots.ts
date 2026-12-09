import { DateTime } from "luxon";

/**
 * PURE slot computation. No database, no system clock, no globals: everything comes from `data` and `now`.
 * Schedule is expressed in business-local wall-clock time and converted to UTC instants with Luxon
 * (so DST gaps/overlaps are handled by the IANA tz database).
 */

export interface ScheduleRuleInput {
  weekday: number; // ISO 1 (Mon) .. 7 (Sun)
  kind: "work" | "break";
  start: string; // "HH:mm" local, "24:00" allowed as end
  end: string;
}

export interface BusyInterval {
  /** epoch ms, inclusive */
  start: number;
  /** epoch ms, exclusive: booking end + buffer */
  until: number;
}

export interface SlotMaster {
  id: number;
  rules: ScheduleRuleInput[];
  /** "YYYY-MM-DD" local dates that are days off */
  daysOff: string[];
  /** inclusive local date ranges (vacation) */
  timeOff: { from: string; to: string }[];
  busy: BusyInterval[];
}

export interface SlotsData {
  timezone: string;
  /** local date "YYYY-MM-DD" to compute slots for */
  date: string;
  durationMin: number;
  stepMin: number;
  bufferMin: number;
  minNoticeMin: number;
  maxAdvanceDays: number;
  masters: SlotMaster[];
}

export interface Slot {
  /** ISO UTC instant */
  start: string;
  startMs: number;
  /** masters available at this start, least loaded that day first */
  masterIds: number[];
}

const MIN = 60_000;

function localMs(dayStart: DateTime, hhmm: string): number {
  const [h, m] = hhmm.split(":").map(Number);
  if (h * 60 + m >= 24 * 60) return dayStart.plus({ days: 1 }).startOf("day").toMillis();
  return dayStart.set({ hour: h, minute: m, second: 0, millisecond: 0 }).toMillis();
}

export function computeSlots(data: SlotsData, now: Date | number): Slot[] {
  const nowMs = typeof now === "number" ? now : now.getTime();
  const zone = data.timezone;
  const dayStart = DateTime.fromISO(data.date, { zone }).startOf("day");
  if (!dayStart.isValid) return [];

  const today = DateTime.fromMillis(nowMs, { zone }).startOf("day");
  const daysAhead = Math.round(dayStart.diff(today, "days").days);
  if (daysAhead < 0 || daysAhead > data.maxAdvanceDays) return [];

  const dayStartMs = dayStart.toMillis();
  const dayEndMs = dayStart.plus({ days: 1 }).startOf("day").toMillis();
  const weekday = dayStart.weekday;
  const durMs = data.durationMin * MIN;
  const stepMs = data.stepMin * MIN;
  const bufMs = data.bufferMin * MIN;
  const earliest = nowMs + data.minNoticeMin * MIN;
  if (durMs <= 0 || stepMs <= 0) return [];

  const byStart = new Map<number, { id: number; load: number }[]>();

  for (const master of data.masters) {
    if (master.daysOff.includes(data.date)) continue;
    if (master.timeOff.some((r) => r.from <= data.date && data.date <= r.to)) continue;

    const todays = master.rules.filter((r) => r.weekday === weekday);
    const works = todays
      .filter((r) => r.kind === "work")
      .map((r) => [localMs(dayStart, r.start), localMs(dayStart, r.end)] as const)
      .filter(([s, e]) => e > s);
    const breaks = todays
      .filter((r) => r.kind === "break")
      .map((r) => [localMs(dayStart, r.start), localMs(dayStart, r.end)] as const)
      .filter(([s, e]) => e > s);
    if (works.length === 0) continue;

    const load = master.busy.filter((b) => b.start >= dayStartMs && b.start < dayEndMs).length;
    const seen = new Set<number>();

    for (const [ws, we] of works) {
      for (let s = ws; s + durMs <= we; s += stepMs) {
        if (seen.has(s)) continue;
        const e = s + durMs;
        if (s < earliest) continue;
        if (breaks.some(([bs, be]) => s < be && e > bs)) continue;
        const blockedEnd = e + bufMs;
        if (master.busy.some((b) => s < b.until && blockedEnd > b.start)) continue;
        seen.add(s);
        const list = byStart.get(s) ?? [];
        list.push({ id: master.id, load });
        byStart.set(s, list);
      }
    }
  }

  return [...byStart.entries()]
    .sort((a, b) => a[0] - b[0])
    .map(([startMs, list]) => ({
      start: new Date(startMs).toISOString(),
      startMs,
      masterIds: list.sort((a, b) => a.load - b.load || a.id - b.id).map((x) => x.id),
    }));
}

/** Dates (local, YYYY-MM-DD) among `dates` that have at least one slot. */
export function computeAvailableDates(
  data: Omit<SlotsData, "date">,
  dates: string[],
  now: Date | number,
): string[] {
  return dates.filter((date) => computeSlots({ ...data, date }, now).length > 0);
}
