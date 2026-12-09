import { desc, sql, type SQL } from "drizzle-orm";
import { z } from "zod";
import { db } from "@/db";
import { broadcasts, users } from "@/db/schema";
import { AppError } from "@/server/errors";
import { enqueue, esc } from "./notifications.service";

export const segmentSchema = z.discriminatedUnion("type", [
  z.object({ type: z.literal("all") }),
  z.object({ type: z.literal("with_bookings") }),
  z.object({ type: z.literal("no_bookings") }),
  z.object({ type: z.literal("inactive"), days: z.number().int().min(1).max(3650) }),
  z.object({ type: z.literal("tag"), tag: z.string().trim().min(1).max(30) }),
  z.object({ type: z.literal("master"), masterId: z.number().int() }),
]);
export type Segment = z.infer<typeof segmentSchema>;

export const broadcastSchema = z.object({
  text: z.string().trim().min(1).max(3500),
  segment: segmentSchema,
});

const EXPAND_CHUNK = 1000;

/** Recipients: reachable (has Telegram, not blocked the bot), not blacklisted, matching the segment. */
export function segmentCondition(seg: Segment, now: Date): SQL {
  const base = sql`${users.telegramId} is not null and ${users.blacklisted} = false and ${users.botBlocked} = false`;
  const has = (extra: SQL = sql``) =>
    sql`exists (select 1 from bookings b where b.client_id = ${users.id} and b.status in ('confirmed','completed') ${extra})`;
  switch (seg.type) {
    case "all":
      return base;
    case "with_bookings":
      return sql`${base} and ${has()}`;
    case "no_bookings":
      return sql`${base} and not exists (select 1 from bookings b where b.client_id = ${users.id} and b.status in ('pending','confirmed','completed'))`;
    case "inactive": {
      const since = new Date(now.getTime() - seg.days * 86_400_000);
      return sql`${base} and ${has()} and not ${has(sql`and b.start_at > ${since}`)}`;
    }
    case "tag":
      return sql`${base} and ${seg.tag} = any(${users.tags})`;
    case "master":
      return sql`${base} and exists (select 1 from bookings b where b.client_id = ${users.id} and b.master_id = ${seg.masterId} and b.status in ('confirmed','completed'))`;
  }
}

export async function countAudience(segment: unknown, now: Date = new Date()): Promise<number> {
  const seg = segmentSchema.parse(segment);
  const r = await db.select({ n: sql<number>`count(*)::int` }).from(users).where(segmentCondition(seg, now));
  return r[0].n;
}

export async function createBroadcast(input: unknown, createdBy: number | null, now: Date = new Date()) {
  const data = broadcastSchema.parse(input);
  const total = await countAudience(data.segment, now);
  if (total === 0) throw new AppError("VALIDATION", 400, "audience is empty");
  const [row] = await db.insert(broadcasts).values({ text: data.text, segment: data.segment, createdBy }).returning();
  return { ...row, audience: total };
}

export async function listBroadcasts() {
  const rows = await db.select().from(broadcasts).orderBy(desc(broadcasts.id)).limit(30);
  const stats = await db.execute<{ broadcast_id: number; status: string; n: number }>(
    sql`select broadcast_id, status, count(*)::int as n from outbox where broadcast_id is not null group by 1, 2`,
  );
  return rows.map((r) => {
    const s = stats.rows.filter((x) => x.broadcast_id === r.id);
    const get = (st: string[]) => s.filter((x) => st.includes(x.status)).reduce((a, x) => a + x.n, 0);
    return { ...r, sent: get(["sent"]), failed: get(["failed"]), queued: get(["pending", "processing"]) };
  });
}

/**
 * Materialises recipients into the outbox in chunks of 1000 users (keyset pagination by user id), so no single
 * query ever touches the whole audience. The broadcast row is claimed with FOR UPDATE SKIP LOCKED and
 * outbox.dedupe_key = bc:<id>:<userId> makes a repeated chunk harmless.
 */
export async function expandBroadcasts(now: Date = new Date(), maxChunks = 5): Promise<number> {
  let queued = 0;
  for (let i = 0; i < maxChunks; i++) {
    const n = await db.transaction(async (tx) => {
      const claimed = await tx.execute<{ id: number; text: string; segment: unknown; cursor_user_id: number; total_count: number }>(
        sql`select id, text, segment, cursor_user_id, total_count from broadcasts where status = 'expanding' order by id limit 1 for update skip locked`,
      );
      const b = claimed.rows[0];
      if (!b) return -1;
      const seg = segmentSchema.parse(b.segment);
      const chunk = await tx
        .select({ id: users.id, chatId: users.telegramId })
        .from(users)
        .where(sql`${users.id} > ${b.cursor_user_id} and ${segmentCondition(seg, now)}`)
        .orderBy(users.id)
        .limit(EXPAND_CHUNK);
      let added = 0;
      for (const u of chunk) {
        const ok = await enqueue(tx, {
          kind: "broadcast",
          chatId: u.chatId!,
          userId: u.id,
          text: esc(b.text),
          dedupeKey: `bc:${b.id}:${u.id}`,
          priority: 1,
          broadcastId: b.id,
        });
        if (ok) added++;
      }
      const last = chunk.length ? chunk[chunk.length - 1].id : b.cursor_user_id;
      const done = chunk.length < EXPAND_CHUNK;
      await tx.execute(
        sql`update broadcasts set cursor_user_id = ${last}, total_count = total_count + ${added}, status = ${done ? "sending" : "expanding"} where id = ${b.id}`,
      );
      return added;
    });
    if (n < 0) break;
    queued += n;
  }
  return queued;
}

export async function finishBroadcasts(): Promise<number> {
  const r = await db.execute(
    sql`update broadcasts set status = 'done' where status = 'sending' and not exists (select 1 from outbox o where o.broadcast_id = broadcasts.id and o.status in ('pending','processing'))`,
  );
  return r.rowCount ?? 0;
}
