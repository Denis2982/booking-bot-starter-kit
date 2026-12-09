import { DateTime } from "luxon";
import { and, eq, gt, isNull, lte } from "drizzle-orm";
import { db } from "@/db";
import { bookings, masters } from "@/db/schema";
import { getEnv } from "@/server/env";
import { expandBroadcasts, finishBroadcasts } from "./broadcast.service";
import { enqueueDigest, enqueueReminder, notifyBooking, processOutbox } from "./notifications.service";
import { getSettings } from "./settings.service";
import { sql } from "drizzle-orm";

const H = 3_600_000;
const BATCH = 25; // Telegram allows ~30 msg/s to different chats

/** Pending bookings nobody confirmed in time (or whose start has passed) → cancelled + client notified. */
export async function autoCancelPending(now: Date): Promise<number> {
  const s = await getSettings();
  if (s.pendingAutocancelMin <= 0) return 0;
  const cutoff = new Date(now.getTime() - s.pendingAutocancelMin * 60_000);
  return db.transaction(async (tx) => {
    const r = await tx.execute<{ id: number }>(sql`
      UPDATE bookings SET status = 'cancelled', cancelled_by = 'system', cancel_reason = 'unconfirmed', updated_at = ${now}
      WHERE id IN (
        SELECT id FROM bookings
        WHERE status = 'pending' AND (booked_at < ${cutoff} OR start_at <= ${now})
        ORDER BY id LIMIT 200 FOR UPDATE SKIP LOCKED)
      RETURNING id`);
    for (const row of r.rows) await notifyBooking(tx, row.id, "autocancelled");
    return r.rows.length;
  });
}

/**
 * Reminders: rows are locked with FOR UPDATE SKIP LOCKED, the outbox rows are inserted and the
 * `reminder_*_queued_at` marker is set in the same transaction → a booking is queued exactly once even with
 * parallel ticks or a restart in the middle. A reminder is skipped if the booking was made later than the reminder moment.
 */
export async function enqueueReminders(now: Date): Promise<{ r24: number; r2: number }> {
  const s = await getSettings();
  const out = { r24: 0, r2: 0 };
  for (const kind of ["24", "2"] as const) {
    if (kind === "24" ? !s.reminder24hEnabled : !s.reminder2hEnabled) continue;
    const hours = kind === "24" ? 24 : 2;
    const col = kind === "24" ? bookings.reminder24QueuedAt : bookings.reminder2QueuedAt;
    await db.transaction(async (tx) => {
      const due = await tx
        .select()
        .from(bookings)
        .where(and(eq(bookings.status, "confirmed"), isNull(col), lte(bookings.startAt, new Date(now.getTime() + hours * H)), gt(bookings.startAt, now)))
        .orderBy(bookings.startAt)
        .limit(200)
        .for("update", { skipLocked: true });
      for (const b of due) {
        if (b.startAt.getTime() - b.bookedAt.getTime() > hours * H) {
          await enqueueReminder(tx, b.id, kind);
          out[kind === "24" ? "r24" : "r2"]++;
        }
        await tx
          .update(bookings)
          .set(kind === "24" ? { reminder24QueuedAt: now } : { reminder2QueuedAt: now })
          .where(eq(bookings.id, b.id));
      }
    });
  }
  return out;
}

/** Morning digest to masters (once per master per local date; dedupe_key digest:<master>:<date>). */
export async function enqueueDigests(now: Date): Promise<number> {
  const s = await getSettings();
  const local = DateTime.fromJSDate(now, { zone: s.timezone });
  if (local.hour < s.digestHour) return 0;
  const date = local.toISODate()!;
  const ms = await db.select({ id: masters.id }).from(masters).where(and(eq(masters.active, true), sql`${masters.telegramId} is not null`));
  let n = 0;
  for (const m of ms) if (await enqueueDigest(db, m.id, date)) n++;
  return n;
}

export interface TickResult {
  autoCancelled: number;
  reminders: { r24: number; r2: number };
  digests: number;
  broadcastQueued: number;
  outbox: { claimed: number; sent: number; failed: number; retried: number };
  broadcastsFinished: number;
  errors: string[];
  ms: number;
}

/**
 * Entry point of the cron sidecar (POST /api/cron/tick). There is no long-lived process: every minute this runs
 * short, idempotent steps. Each step is isolated so one failure doesn't block the others.
 */
export async function tick(now: Date = new Date(), opts: { budgetMs?: number; paceMs?: number } = {}): Promise<TickResult> {
  const started = Date.now();
  const budget = opts.budgetMs ?? 40_000;
  const res: TickResult = {
    autoCancelled: 0,
    reminders: { r24: 0, r2: 0 },
    digests: 0,
    broadcastQueued: 0,
    outbox: { claimed: 0, sent: 0, failed: 0, retried: 0 },
    broadcastsFinished: 0,
    errors: [],
    ms: 0,
  };
  const step = async (name: string, fn: () => Promise<void>) => {
    try {
      await fn();
    } catch (e) {
      console.error(`[tick] ${name} failed`, e);
      res.errors.push(`${name}: ${e instanceof Error ? e.message : String(e)}`);
    }
  };

  await step("autocancel", async () => void (res.autoCancelled = await autoCancelPending(now)));
  await step("reminders", async () => void (res.reminders = await enqueueReminders(now)));
  await step("digests", async () => void (res.digests = await enqueueDigests(now)));
  await step("broadcast-expand", async () => void (res.broadcastQueued = await expandBroadcasts(now)));
  await step("outbox", async () => {
    const limit = getEnv().OUTBOX_PER_TICK;
    while (res.outbox.claimed < limit && Date.now() - started < budget) {
      const t0 = Date.now();
      const st = await processOutbox({ limit: Math.min(BATCH, limit - res.outbox.claimed) });
      for (const k of Object.keys(st) as (keyof typeof st)[]) res.outbox[k] += st[k];
      if (st.claimed === 0) break;
      const wait = (opts.paceMs ?? 1000) - (Date.now() - t0);
      if (st.claimed >= BATCH && wait > 0) await new Promise((r) => setTimeout(r, wait));
    }
  });
  await step("broadcast-finish", async () => void (res.broadcastsFinished = await finishBroadcasts()));
  res.ms = Date.now() - started;
  return res;
}
