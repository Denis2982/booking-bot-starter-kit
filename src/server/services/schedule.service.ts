import { asc, eq } from "drizzle-orm";
import { z } from "zod";
import { db } from "@/db";
import { masters, scheduleDaysOff, scheduleRules, scheduleTimeOff } from "@/db/schema";
import { AppError } from "@/server/errors";

const time = z.string().regex(/^([01]\d|2[0-3]):[0-5]\d$|^24:00$/, "HH:mm");
const dateStr = z.string().regex(/^\d{4}-\d{2}-\d{2}$/);
const toMin = (s: string) => Number(s.slice(0, 2)) * 60 + Number(s.slice(3));

export const scheduleSchema = z.object({
  rules: z
    .array(
      z.object({
        weekday: z.number().int().min(1).max(7),
        kind: z.enum(["work", "break"]),
        start: time,
        end: time,
      }),
    )
    .max(200),
  daysOff: z.array(dateStr).max(400),
  timeOff: z.array(z.object({ dateFrom: dateStr, dateTo: dateStr, note: z.string().max(200).default("") })).max(100),
});
export type ScheduleInput = z.infer<typeof scheduleSchema>;

export async function getSchedule(masterId: number) {
  const [rules, daysOff, timeOff] = await Promise.all([
    db.select().from(scheduleRules).where(eq(scheduleRules.masterId, masterId)).orderBy(asc(scheduleRules.weekday), asc(scheduleRules.startTime)),
    db.select().from(scheduleDaysOff).where(eq(scheduleDaysOff.masterId, masterId)).orderBy(asc(scheduleDaysOff.date)),
    db.select().from(scheduleTimeOff).where(eq(scheduleTimeOff.masterId, masterId)).orderBy(asc(scheduleTimeOff.dateFrom)),
  ]);
  return {
    rules: rules.map((r) => ({ weekday: r.weekday, kind: r.kind as "work" | "break", start: r.startTime, end: r.endTime })),
    daysOff: daysOff.map((d) => d.date),
    timeOff: timeOff.map((t) => ({ dateFrom: t.dateFrom, dateTo: t.dateTo, note: t.note })),
  };
}

/** Replaces the whole schedule of a master in one transaction. Existing bookings are not touched. */
export async function saveSchedule(masterId: number, input: unknown) {
  const data = scheduleSchema.parse(input);
  for (const r of data.rules) {
    if (toMin(r.end) <= toMin(r.start)) throw new AppError("VALIDATION", 400, "end must be after start");
  }
  for (let wd = 1; wd <= 7; wd++) {
    const works = data.rules.filter((r) => r.weekday === wd && r.kind === "work").sort((a, b) => toMin(a.start) - toMin(b.start));
    for (let i = 1; i < works.length; i++) {
      if (toMin(works[i].start) < toMin(works[i - 1].end)) throw new AppError("VALIDATION", 400, "work intervals overlap");
    }
  }
  for (const t of data.timeOff) if (t.dateTo < t.dateFrom) throw new AppError("VALIDATION", 400, "bad vacation range");

  await db.transaction(async (tx) => {
    const [m] = await tx.select({ id: masters.id }).from(masters).where(eq(masters.id, masterId)).for("update");
    if (!m) throw new AppError("NOT_FOUND", 404);
    await tx.delete(scheduleRules).where(eq(scheduleRules.masterId, masterId));
    await tx.delete(scheduleDaysOff).where(eq(scheduleDaysOff.masterId, masterId));
    await tx.delete(scheduleTimeOff).where(eq(scheduleTimeOff.masterId, masterId));
    if (data.rules.length)
      await tx.insert(scheduleRules).values(data.rules.map((r) => ({ masterId, weekday: r.weekday, kind: r.kind, startTime: r.start, endTime: r.end })));
    const uniqueDays = [...new Set(data.daysOff)];
    if (uniqueDays.length) await tx.insert(scheduleDaysOff).values(uniqueDays.map((date) => ({ masterId, date })));
    if (data.timeOff.length) await tx.insert(scheduleTimeOff).values(data.timeOff.map((t) => ({ masterId, ...t })));
  });
  return getSchedule(masterId);
}
