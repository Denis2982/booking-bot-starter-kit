import { randomBytes } from "node:crypto";
import { and, asc, eq, gt, inArray, sql } from "drizzle-orm";
import { z } from "zod";
import { db } from "@/db";
import { bookingItems, bookings, categories, masterServices, masters, services } from "@/db/schema";
import { getEnv } from "@/server/env";
import { AppError, isUniqueViolation } from "@/server/errors";

export const categorySchema = z.object({
  name: z.string().trim().min(1).max(100),
  nameRu: z.string().trim().max(100).nullish().transform((v) => v || null),
  nameEn: z.string().trim().max(100).nullish().transform((v) => v || null),
  nameUk: z.string().trim().max(100).nullish().transform((v) => v || null),
  sortOrder: z.number().int().default(0),
});

export const serviceSchema = z.object({
  categoryId: z.number().int().nullish().transform((v) => v ?? null),
  name: z.string().trim().min(1).max(120),
  nameRu: z.string().trim().max(120).nullish().transform((v) => v || null),
  nameEn: z.string().trim().max(120).nullish().transform((v) => v || null),
  nameUk: z.string().trim().max(120).nullish().transform((v) => v || null),
  description: z.string().trim().max(1000).default(""),
  descriptionRu: z.string().trim().max(1000).default(""),
  descriptionEn: z.string().trim().max(1000).default(""),
  descriptionUk: z.string().trim().max(1000).default(""),
  durationMin: z.number().int().min(5).max(24 * 60),
  price: z.number().int().min(0).max(100_000_000),
  active: z.boolean().default(true),
  sortOrder: z.number().int().default(0),
});

export const masterSchema = z.object({
  name: z.string().trim().min(1).max(100),
  bio: z.string().trim().max(500).default(""),
  active: z.boolean().default(true),
  sortOrder: z.number().int().default(0),
  telegramId: z.number().int().positive().nullish().transform((v) => v ?? null),
  serviceIds: z.array(z.number().int()).default([]),
});

/** What clients see: active categories/services and masters with the services they perform. */
export async function getPublicCatalog() {
  const [cats, svcs, ms, links] = await Promise.all([
    db.select().from(categories).orderBy(asc(categories.sortOrder), asc(categories.id)),
    db.select().from(services).where(eq(services.active, true)).orderBy(asc(services.sortOrder), asc(services.id)),
    db.select().from(masters).where(eq(masters.active, true)).orderBy(asc(masters.sortOrder), asc(masters.id)),
    db.select().from(masterServices),
  ]);
  return {
    categories: cats,
    services: svcs,
    masters: ms.map((m) => ({
      id: m.id,
      name: m.name,
      bio: m.bio,
      serviceIds: links.filter((l) => l.masterId === m.id).map((l) => l.serviceId),
    })),
  };
}

export async function getAdminCatalog() {
  const [cats, svcs, ms, links] = await Promise.all([
    db.select().from(categories).orderBy(asc(categories.sortOrder), asc(categories.id)),
    db.select().from(services).orderBy(asc(services.sortOrder), asc(services.id)),
    db.select().from(masters).orderBy(asc(masters.sortOrder), asc(masters.id)),
    db.select().from(masterServices),
  ]);
  const bot = getEnv().BOT_USERNAME;
  return {
    categories: cats,
    services: svcs,
    masters: ms.map((m) => ({
      ...m,
      serviceIds: links.filter((l) => l.masterId === m.id).map((l) => l.serviceId),
      inviteLink: m.inviteToken && bot ? `https://t.me/${bot}?start=master_${m.inviteToken}` : null,
    })),
  };
}

export async function saveCategory(id: number | null, input: unknown) {
  const data = categorySchema.parse(input);
  if (id) {
    const [row] = await db.update(categories).set(data).where(eq(categories.id, id)).returning();
    if (!row) throw new AppError("NOT_FOUND", 404);
    return row;
  }
  const [row] = await db.insert(categories).values(data).returning();
  return row;
}

export async function deleteCategory(id: number) {
  await db.delete(categories).where(eq(categories.id, id)); // services keep living (category_id -> null)
}

export async function saveService(id: number | null, input: unknown) {
  const data = serviceSchema.parse(input);
  if (id) {
    const [row] = await db.update(services).set(data).where(eq(services.id, id)).returning();
    if (!row) throw new AppError("NOT_FOUND", 404);
    return row;
  }
  const [row] = await db.insert(services).values(data).returning();
  return row;
}

export async function getServiceDeactivationImpact(serviceId: number, now: Date = new Date()) {
  const [row] = await db
    .select({ upcomingBookings: sql<number>`count(distinct ${bookings.id})::int` })
    .from(bookings)
    .innerJoin(bookingItems, eq(bookingItems.bookingId, bookings.id))
    .where(
      and(
        eq(bookingItems.serviceId, serviceId),
        inArray(bookings.status, ["pending", "confirmed"]),
        gt(bookings.startAt, now),
      ),
    );
  return { upcomingBookings: row?.upcomingBookings ?? 0 };
}

/** Services referenced by past bookings are deactivated instead of deleted, so history stays intact. */
export async function deleteService(id: number): Promise<"deleted" | "deactivated"> {
  const [used] = await db.select({ id: bookingItems.id }).from(bookingItems).where(eq(bookingItems.serviceId, id)).limit(1);
  if (used) {
    await db.update(services).set({ active: false }).where(eq(services.id, id));
    return "deactivated";
  }
  await db.delete(services).where(eq(services.id, id));
  return "deleted";
}

export async function saveMaster(id: number | null, input: unknown) {
  const { serviceIds, ...data } = masterSchema.parse(input);
  try {
    return await db.transaction(async (tx) => {
      let master: typeof masters.$inferSelect;
      if (id) {
        const [row] = await tx.update(masters).set(data).where(eq(masters.id, id)).returning();
        if (!row) throw new AppError("NOT_FOUND", 404);
        master = row;
      } else {
        [master] = await tx.insert(masters).values(data).returning();
      }
      await tx.delete(masterServices).where(eq(masterServices.masterId, master.id));
      if (serviceIds.length) {
        const valid = await tx.select({ id: services.id }).from(services).where(inArray(services.id, serviceIds));
        if (valid.length) await tx.insert(masterServices).values(valid.map((s) => ({ masterId: master.id, serviceId: s.id })));
      }
      return master;
    });
  } catch (e) {
    if (isUniqueViolation(e)) throw new AppError("VALIDATION", 409, "This Telegram ID is already linked to another master");
    throw e;
  }
}

export async function deleteMaster(id: number): Promise<"deleted" | "deactivated"> {
  const [used] = await db.select({ id: bookings.id }).from(bookings).where(eq(bookings.masterId, id)).limit(1);
  if (used) {
    await db.update(masters).set({ active: false, inviteToken: null }).where(eq(masters.id, id));
    return "deactivated";
  }
  await db.delete(masters).where(eq(masters.id, id));
  return "deleted";
}

/** One-time link: https://t.me/<bot>?start=master_<token>. Regenerating invalidates the previous token. */
export async function createMasterInvite(id: number) {
  const token = randomBytes(18).toString("base64url");
  const [row] = await db.update(masters).set({ inviteToken: token }).where(eq(masters.id, id)).returning();
  if (!row) throw new AppError("NOT_FOUND", 404);
  const bot = getEnv().BOT_USERNAME;
  return { token, link: bot ? `https://t.me/${bot}?start=master_${token}` : `master_${token}` };
}

export async function unlinkMaster(id: number) {
  await db.update(masters).set({ telegramId: null, inviteToken: null }).where(eq(masters.id, id));
}

/** Consumes the one-time token atomically (UPDATE ... WHERE invite_token = $1). Returns the master or null. */
export async function bindMasterByToken(token: string, telegramId: number) {
  if (!/^[A-Za-z0-9_-]{8,64}$/.test(token)) return null;
  try {
    const [row] = await db
      .update(masters)
      .set({ telegramId, inviteToken: null })
      .where(sql`${masters.inviteToken} = ${token} and ${masters.active} = true`)
      .returning();
    return row ?? null;
  } catch (e) {
    if (isUniqueViolation(e)) return null; // this Telegram account is already a master
    throw e;
  }
}
