import { and, desc, eq, ilike, or, sql, type SQL } from "drizzle-orm";
import { z } from "zod";
import { db } from "@/db";
import { users } from "@/db/schema";
import { AppError } from "@/server/errors";
import { isActiveLang } from "@/locales";
import { getEnv } from "@/server/env";
import { listBookings, normalizePhone } from "./booking.service";

export const clientPatchSchema = z
  .object({
    firstName: z.string().trim().max(100),
    lastName: z.string().trim().max(100),
    phone: z.string().trim().max(30).nullable(),
    notes: z.string().max(2000),
    tags: z.array(z.string().trim().min(1).max(30)).max(20),
    blacklisted: z.boolean(),
  })
  .partial()
  .strict();

const stat = <T>(expr: SQL<T>) => expr;

export async function listClients(f: { q?: string; tag?: string; blacklisted?: boolean; limit?: number; offset?: number }) {
  const where = and(
    f.q
      ? or(
          ilike(users.firstName, `%${f.q}%`),
          ilike(users.lastName, `%${f.q}%`),
          ilike(users.phone, `%${f.q}%`),
          ilike(users.username, `%${f.q.replace(/^@/, "")}%`),
        )
      : undefined,
    f.tag ? sql`${f.tag} = any(${users.tags})` : undefined,
    f.blacklisted !== undefined ? eq(users.blacklisted, f.blacklisted) : undefined,
  );
  const userId = sql.raw('"users"."id"');
  const rows = await db
    .select({
      id: users.id,
      telegramId: users.telegramId,
      firstName: users.firstName,
      lastName: users.lastName,
      username: users.username,
      phone: users.phone,
      notes: users.notes,
      tags: users.tags,
      blacklisted: users.blacklisted,
      botBlocked: users.botBlocked,
      language: users.language,
      createdAt: users.createdAt,
      visits: stat(sql<number>`(select count(*)::int from bookings b where b.client_id = ${userId} and b.status = 'completed')`),
      noShows: stat(sql<number>`(select count(*)::int from bookings b where b.client_id = ${userId} and b.status = 'no_show')`),
      total: stat(sql<number>`(select count(*)::int from bookings b where b.client_id = ${userId})`),
      spent: stat(sql<number>`(select coalesce(sum(b.total_price), 0)::int from bookings b where b.client_id = ${userId} and b.status = 'completed')`),
      lastVisit: stat(
        sql<string | null>`(
          select to_char(max(b.start_at) at time zone 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS.MS"Z"')
          from bookings b
          where b.client_id = ${userId} and b.status in ('completed','confirmed')
        )`,
      ),
    })
    .from(users)
    .where(where)
    .orderBy(desc(users.lastSeenAt), desc(users.id))
    .limit(Math.min(f.limit ?? 50, 1000))
    .offset(f.offset ?? 0);
  return rows;
}

export async function getClient(id: number) {
  const [u] = await db.select().from(users).where(eq(users.id, id));
  if (!u) throw new AppError("NOT_FOUND", 404);
  const history = await listBookings({ clientId: id, order: "desc", limit: 200 });
  return { client: u, bookings: history.rows };
}

export async function updateClient(id: number, input: unknown) {
  const parsed = clientPatchSchema.parse(input);
  const patch = { ...parsed, phone: parsed.phone === undefined ? undefined : parsed.phone ? normalizePhone(parsed.phone) : null };
  if (Object.values(patch).every((v) => v === undefined)) return getClient(id);
  const [row] = await db.update(users).set(patch).where(eq(users.id, id)).returning();
  if (!row) throw new AppError("NOT_FOUND", 404);
  return getClient(id);
}

export async function allTags(): Promise<string[]> {
  const r = await db.execute<{ tag: string }>(sql`select distinct unnest(tags) as tag from users order by 1`);
  return r.rows.map((x) => x.tag);
}

export async function updateOwnProfile(userId: number, input: { language?: unknown; phone?: unknown }) {
  const patch: Partial<typeof users.$inferInsert> = {};
  if (input.language !== undefined) {
    if (!isActiveLang(input.language, getEnv().ACTIVE_LANGUAGES)) throw new AppError("VALIDATION", 400, "language is not enabled");
    patch.language = input.language;
  }
  if (typeof input.phone === "string" && input.phone.trim()) patch.phone = normalizePhone(input.phone);
  if (Object.keys(patch).length) await db.update(users).set(patch).where(eq(users.id, userId));
}

export async function getOwnProfile(userId: number) {
  const [u] = await db.select().from(users).where(eq(users.id, userId));
  if (!u) throw new AppError("NOT_FOUND", 404);
  return { id: u.id, firstName: u.firstName, lastName: u.lastName, phone: u.phone, language: u.language };
}
