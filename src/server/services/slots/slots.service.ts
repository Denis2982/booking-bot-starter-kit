import { DateTime } from "luxon";
import { and, eq, gt, inArray, lt, ne, sql } from "drizzle-orm";
import { db } from "@/db";
import { bookings, masters, masterServices, scheduleDaysOff, scheduleRules, scheduleTimeOff, services } from "@/db/schema";
import { AppError } from "@/server/errors";
import { seq } from "@/server/lib/seq";
import { getSettings, type Executor, type SettingsRow } from "@/server/services/settings.service";
import { computeAvailableDates, computeSlots, type SlotMaster, type SlotsData } from "./compute-slots";

export interface SlotsContextOptions {
  serviceIds: number[];
  /** specific master; null/undefined = any */
  masterId?: number | null;
  fromDate: string;
  toDate: string;
  excludeBookingId?: number;
  /** reschedule: keep original duration and tolerate deactivated services */
  lenient?: { durationMin: number };
}

export interface SlotsContext {
  settings: SettingsRow;
  data: Omit<SlotsData, "date">;
  durationMin: number;
  price: number;
  serviceRows: (typeof services.$inferSelect)[];
  masterIds: number[];
}

/** Reads everything computeSlots needs from the database. No time logic here. */
export async function loadSlotsContext(ex: Executor, opts: SlotsContextOptions): Promise<SlotsContext> {
  const settings = await getSettings(ex);
  const serviceIds = [...new Set(opts.serviceIds)];

  let serviceRows: (typeof services.$inferSelect)[] = [];
  if (serviceIds.length > 0) {
    serviceRows = await ex.select().from(services).where(inArray(services.id, serviceIds));
    const usable = opts.lenient ? serviceRows : serviceRows.filter((s) => s.active);
    if (usable.length !== serviceIds.length && !opts.lenient) throw new AppError("SERVICE_UNAVAILABLE", 409);
  } else if (!opts.lenient) {
    throw new AppError("VALIDATION", 400, "serviceIds required");
  }
  const durationMin = opts.lenient ? opts.lenient.durationMin : serviceRows.reduce((a, s) => a + s.durationMin, 0);
  const price = serviceRows.reduce((a, s) => a + s.price, 0);

  // masters who perform every selected service
  let eligible: number[];
  if (serviceRows.length > 0) {
    const links = await ex
      .select({ masterId: masterServices.masterId, serviceId: masterServices.serviceId })
      .from(masterServices)
      .where(inArray(masterServices.serviceId, serviceRows.map((s) => s.id)));
    const count = new Map<number, number>();
    for (const l of links) count.set(l.masterId, (count.get(l.masterId) ?? 0) + 1);
    eligible = [...count.entries()].filter(([, n]) => n === serviceRows.length).map(([id]) => id);
  } else {
    eligible = (await ex.select({ id: masters.id }).from(masters)).map((m) => m.id);
  }
  if (opts.masterId) eligible = eligible.filter((id) => id === opts.masterId);

  let masterRows: { id: number }[] = [];
  if (eligible.length > 0) {
    masterRows = await ex
      .select({ id: masters.id })
      .from(masters)
      .where(and(inArray(masters.id, eligible), eq(masters.active, true)))
      .orderBy(masters.sortOrder, masters.id);
  }
  const masterIds = masterRows.map((m) => m.id);

  const empty: SlotMaster[] = [];
  if (masterIds.length === 0) {
    return {
      settings,
      durationMin,
      price,
      serviceRows,
      masterIds,
      data: baseData(settings, durationMin, empty),
    };
  }

  const zone = settings.timezone;
  const rangeStart = DateTime.fromISO(opts.fromDate, { zone }).startOf("day").minus({ days: 1 });
  const rangeEnd = DateTime.fromISO(opts.toDate, { zone }).startOf("day").plus({ days: 2 });

  const [rules, daysOff, timeOff, busyRows] = await seq([
    ex.select().from(scheduleRules).where(inArray(scheduleRules.masterId, masterIds)),
    ex
      .select()
      .from(scheduleDaysOff)
      .where(inArray(scheduleDaysOff.masterId, masterIds)),
    ex
      .select()
      .from(scheduleTimeOff)
      .where(inArray(scheduleTimeOff.masterId, masterIds)),
    ex
      .select({ masterId: bookings.masterId, startAt: bookings.startAt, blockedUntil: bookings.blockedUntil })
      .from(bookings)
      .where(
        and(
          inArray(bookings.masterId, masterIds),
          sql`${bookings.status} in ('pending', 'confirmed')`,
          lt(bookings.startAt, rangeEnd.toJSDate()),
          gt(bookings.blockedUntil, rangeStart.toJSDate()),
          opts.excludeBookingId ? ne(bookings.id, opts.excludeBookingId) : undefined,
        ),
      ),
  ]);

  const slotMasters: SlotMaster[] = masterIds.map((id) => ({
    id,
    rules: rules
      .filter((r) => r.masterId === id)
      .map((r) => ({ weekday: r.weekday, kind: r.kind as "work" | "break", start: r.startTime, end: r.endTime })),
    daysOff: daysOff.filter((d) => d.masterId === id).map((d) => d.date),
    timeOff: timeOff.filter((d) => d.masterId === id).map((d) => ({ from: d.dateFrom, to: d.dateTo })),
    busy: busyRows
      .filter((b) => b.masterId === id)
      .map((b) => ({ start: b.startAt.getTime(), until: b.blockedUntil.getTime() })),
  }));

  return { settings, durationMin, price, serviceRows, masterIds, data: baseData(settings, durationMin, slotMasters) };
}

function baseData(s: SettingsRow, durationMin: number, ms: SlotMaster[]): Omit<SlotsData, "date"> {
  return {
    timezone: s.timezone,
    durationMin,
    stepMin: s.slotStepMin,
    bufferMin: s.bufferMin,
    minNoticeMin: s.minNoticeMin,
    maxAdvanceDays: s.maxAdvanceDays,
    masters: ms,
  };
}

export async function getSlots(
  input: { serviceIds: number[]; masterId?: number | null; date: string; excludeBookingId?: number; lenient?: { durationMin: number } },
  now: Date = new Date(),
) {
  const ctx = await loadSlotsContext(db, { ...input, fromDate: input.date, toDate: input.date });
  const slots = computeSlots({ ...ctx.data, date: input.date }, now);
  return {
    durationMin: ctx.durationMin,
    price: ctx.price,
    timezone: ctx.settings.timezone,
    slots: slots.map((s) => ({ start: s.start, masterIds: s.masterIds })),
  };
}

/** Which dates of a month (YYYY-MM) have at least one free slot. */
export async function getAvailableDates(
  input: { serviceIds: number[]; masterId?: number | null; month: string; excludeBookingId?: number; lenient?: { durationMin: number } },
  now: Date = new Date(),
) {
  const settings = await getSettings(db);
  const first = DateTime.fromISO(`${input.month}-01`, { zone: settings.timezone });
  if (!first.isValid) throw new AppError("VALIDATION", 400, "bad month");
  const dates: string[] = [];
  for (let d = first; d.month === first.month; d = d.plus({ days: 1 })) dates.push(d.toISODate()!);
  const ctx = await loadSlotsContext(db, { ...input, fromDate: dates[0], toDate: dates[dates.length - 1] });
  return { timezone: settings.timezone, dates: computeAvailableDates(ctx.data, dates, now) };
}
