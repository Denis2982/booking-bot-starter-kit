import { DateTime } from "luxon";
import { and, asc, count, desc, eq, gte, ilike, inArray, lt, or, sql } from "drizzle-orm";
import { db, type Tx } from "@/db";
import { bookingItems, bookings, masters, users } from "@/db/schema";
import { AppError, isDeadlockDetected, isExclusionViolation } from "@/server/errors";
import { normalizePhone } from "@/lib/phone";
import { notifyBooking } from "./notifications.service";
import { getSettings, type Executor } from "./settings.service";
import { computeSlots } from "./slots/compute-slots";
import { loadSlotsContext } from "./slots/slots.service";

export type BookingRow = typeof bookings.$inferSelect;
const ACTIVE = ["pending", "confirmed"] as const;
const MAX_DEADLOCK_RETRIES = 5;

export interface BookingDto {
  id: number;
  status: string;
  startAt: string;
  endAt: string;
  masterId: number;
  masterName: string;
  clientId: number;
  clientName: string;
  clientPhone: string;
  comment: string;
  totalPrice: number;
  totalDurationMin: number;
  source: string;
  cancelledBy: string | null;
  items: { serviceId: number | null; name: string; nameRu: string | null; nameEn: string | null; nameUk: string | null; durationMin: number; price: number }[];
  /** last moment a client may cancel/reschedule (ISO) */
  cancelDeadline: string;
}

export { isValidPhone, normalizePhone } from "@/lib/phone";

/* ───────────── create ───────────── */

export interface CreateBookingInput {
  clientId: number;
  serviceIds: number[];
  /** null = any master */
  masterId: number | null;
  startAt: string;
  name: string;
  phone: string;
  comment?: string;
  /** 'client' enforces all rules; 'admin' is a manual booking (only overlap protection applies) */
  source: "client" | "admin";
}

async function createBookingAttempt(
  input: CreateBookingInput,
  serviceIds: number[],
  startMs: number,
  now: Date,
): Promise<BookingRow> {
  return db.transaction(async (tx) => {
    // Serialises concurrent requests of the same client (limit check) without blocking other clients.
    const [client] = await tx.select().from(users).where(eq(users.id, input.clientId)).for("update");
    if (!client) throw new AppError("NOT_FOUND", 404, "client");
    const settings = await getSettings(tx);
    const isClient = input.source === "client";

    if (isClient) {
      if (client.blacklisted) throw new AppError("BLACKLISTED", 403);
      const [{ n }] = await tx
        .select({ n: count() })
        .from(bookings)
        .where(and(eq(bookings.clientId, client.id), inArray(bookings.status, [...ACTIVE]), sql`${bookings.startAt} > ${now}`));
      if (n >= settings.maxActiveBookings) throw new AppError("LIMIT_REACHED", 409, undefined, { n: settings.maxActiveBookings });
    }

    const localDate = DateTime.fromMillis(startMs, { zone: settings.timezone }).toISODate()!;
    const ctx = await loadSlotsContext(tx, { serviceIds, masterId: input.masterId, fromDate: localDate, toDate: localDate });

    let candidates: number[];
    if (isClient) {
      const slot = computeSlots({ ...ctx.data, date: localDate }, now).find((s) => s.startMs === startMs);
      if (!slot) throw new AppError("SLOT_TAKEN", 409);
      candidates = slot.masterIds;
    } else {
      if (!input.masterId || !ctx.masterIds.includes(input.masterId)) throw new AppError("SERVICE_UNAVAILABLE", 409);
      candidates = [input.masterId];
    }

    const endMs = startMs + ctx.durationMin * 60_000;
    const blockedMs = endMs + settings.bufferMin * 60_000;
    const status = isClient && settings.confirmationMode === "manual" ? "pending" : "confirmed";

    for (const masterId of candidates) {
      try {
        // savepoint: a failed INSERT must not poison the outer transaction
        const row = await tx.transaction(async (sp) => {
          const [b] = await sp
            .insert(bookings)
            .values({
              masterId,
              clientId: client.id,
              startAt: new Date(startMs),
              endAt: new Date(endMs),
              blockedUntil: new Date(blockedMs),
              status,
              confirmedAt: status === "confirmed" ? now : null,
              clientName: input.name.trim(),
              clientPhone: normalizePhone(input.phone),
              comment: (input.comment ?? "").trim(),
              totalPrice: ctx.price,
              totalDurationMin: ctx.durationMin,
              source: input.source,
              bookedAt: now,
              updatedAt: now,
            })
            .returning();
          await sp.insert(bookingItems).values(
            ctx.serviceRows.map((s) => ({
              bookingId: b.id,
              serviceId: s.id,
              name: s.name,
              nameRu: s.nameRu,
              nameEn: s.nameEn,
              nameUk: s.nameUk,
              durationMin: s.durationMin,
              price: s.price,
            })),
          );
          return b;
        });
        if (input.phone) await tx.update(users).set({ phone: normalizePhone(input.phone) }).where(eq(users.id, client.id));
        await notifyBooking(tx, row.id, "created");
        return row;
      } catch (e) {
        if (isExclusionViolation(e)) continue; // lost the race for this master, try the next one
        throw e;
      }
    }
    throw new AppError("SLOT_TAKEN", 409);
  });
}

export async function createBooking(input: CreateBookingInput, now: Date = new Date()): Promise<BookingRow> {
  const startMs = Date.parse(input.startAt);
  if (!Number.isFinite(startMs)) throw new AppError("VALIDATION", 400, "bad startAt");
  const serviceIds = [...new Set(input.serviceIds)];

  for (let attempt = 0; ; attempt++) {
    try {
      return await createBookingAttempt(input, serviceIds, startMs, now);
    } catch (e) {
      if (!isDeadlockDetected(e) || attempt >= MAX_DEADLOCK_RETRIES) throw e;
      const delayMs = 25 * 2 ** attempt;
      const jitterMs = Math.floor(Math.random() * delayMs);
      await new Promise((resolve) => setTimeout(resolve, delayMs + jitterMs));
    }
  }
}

/** Manual booking from the admin panel; creates a walk-in client when needed. */
export async function createManualBooking(
  input: Omit<CreateBookingInput, "source" | "clientId"> & { clientId?: number | null },
  now: Date = new Date(),
): Promise<BookingRow> {
  let clientId = input.clientId ?? null;
  if (!clientId) {
    const phone = normalizePhone(input.phone);
    const [existing] = phone ? await db.select().from(users).where(eq(users.phone, phone)).limit(1) : [];
    if (existing) clientId = existing.id;
    else {
      const [created] = await db.insert(users).values({ firstName: input.name.trim(), phone: phone || null }).returning();
      clientId = created.id;
    }
  }
  return createBooking({ ...input, clientId, source: "admin" }, now);
}

/* ───────────── client: cancel / reschedule ───────────── */

async function lockOwnBooking(tx: Tx, clientId: number, bookingId: number): Promise<BookingRow> {
  const [b] = await tx.select().from(bookings).where(eq(bookings.id, bookingId)).for("update");
  if (!b || b.clientId !== clientId) throw new AppError("NOT_FOUND", 404);
  if (!ACTIVE.includes(b.status as (typeof ACTIVE)[number])) throw new AppError("BAD_STATE", 409);
  return b;
}

function assertCancelWindow(b: BookingRow, cancelBeforeHours: number, now: Date) {
  const deadline = b.startAt.getTime() - cancelBeforeHours * 3_600_000;
  if (now.getTime() > deadline) throw new AppError("CANCEL_TOO_LATE", 409, undefined, { h: cancelBeforeHours });
}

export async function cancelOwnBooking(clientId: number, bookingId: number, now: Date = new Date()) {
  await db.transaction(async (tx) => {
    const b = await lockOwnBooking(tx, clientId, bookingId);
    const settings = await getSettings(tx);
    assertCancelWindow(b, settings.cancelBeforeHours, now);
    await tx.update(bookings).set({ status: "cancelled", cancelledBy: "client", updatedAt: now }).where(eq(bookings.id, bookingId));
    await notifyBooking(tx, bookingId, "cancelled_by_client");
  });
}

/** Reschedule in ONE transaction: row lock → availability re-check → UPDATE (exclusion constraint is the last guard). */
export async function rescheduleOwnBooking(
  clientId: number,
  bookingId: number,
  input: { startAt: string; masterId?: number | null },
  now: Date = new Date(),
): Promise<BookingRow> {
  const startMs = Date.parse(input.startAt);
  if (!Number.isFinite(startMs)) throw new AppError("VALIDATION", 400, "bad startAt");

  return db.transaction(async (tx) => {
    const b = await lockOwnBooking(tx, clientId, bookingId);
    const settings = await getSettings(tx);
    assertCancelWindow(b, settings.cancelBeforeHours, now);

    const items = await tx.select().from(bookingItems).where(eq(bookingItems.bookingId, bookingId));
    const serviceIds = items.map((i) => i.serviceId).filter((x): x is number => x !== null);
    const localDate = DateTime.fromMillis(startMs, { zone: settings.timezone }).toISODate()!;
    const ctx = await loadSlotsContext(tx, {
      serviceIds,
      masterId: input.masterId ?? null,
      fromDate: localDate,
      toDate: localDate,
      excludeBookingId: bookingId, // own interval does not block itself
      lenient: { durationMin: b.totalDurationMin },
    });
    const slot = computeSlots({ ...ctx.data, date: localDate }, now).find((s) => s.startMs === startMs);
    if (!slot) throw new AppError("SLOT_TAKEN", 409);
    // prefer the current master when no master is requested and he is free
    const candidates = input.masterId ? slot.masterIds : [...slot.masterIds].sort((a, c) => Number(c === b.masterId) - Number(a === b.masterId));

    const endMs = startMs + b.totalDurationMin * 60_000;
    const status = settings.confirmationMode === "manual" ? "pending" : b.status;
    for (const masterId of candidates) {
      try {
        const row = await tx.transaction(async (sp) => {
          const [u] = await sp
            .update(bookings)
            .set({
              masterId,
              startAt: new Date(startMs),
              endAt: new Date(endMs),
              blockedUntil: new Date(endMs + settings.bufferMin * 60_000),
              status,
              confirmedAt: status === "confirmed" ? (b.confirmedAt ?? now) : null,
              reminder24QueuedAt: null,
              reminder2QueuedAt: null,
              bookedAt: now,
              updatedAt: now,
            })
            .where(eq(bookings.id, bookingId))
            .returning();
          return u;
        });
        await notifyBooking(tx, bookingId, "rescheduled");
        return row;
      } catch (e) {
        if (isExclusionViolation(e)) continue;
        throw e;
      }
    }
    throw new AppError("SLOT_TAKEN", 409);
  });
}

/* ───────────── staff: status changes ───────────── */

export type StatusAction = "confirm" | "decline" | "cancel" | "complete" | "no_show";
export interface StaffActor {
  isAdmin: boolean;
  masterId: number | null;
}

export async function setBookingStatus(actor: StaffActor, bookingId: number, action: StatusAction, now: Date = new Date()): Promise<BookingRow> {
  return db.transaction(async (tx) => {
    const [b] = await tx.select().from(bookings).where(eq(bookings.id, bookingId)).for("update");
    if (!b) throw new AppError("NOT_FOUND", 404);
    if (!actor.isAdmin && actor.masterId !== b.masterId) throw new AppError("FORBIDDEN", 403);

    const from = b.status;
    let to: string;
    let event: Parameters<typeof notifyBooking>[2] | null = null;
    switch (action) {
      case "confirm":
        if (from !== "pending") throw new AppError("BAD_STATE", 409);
        to = "confirmed";
        event = "confirmed";
        break;
      case "decline":
        if (from !== "pending") throw new AppError("BAD_STATE", 409);
        to = "declined";
        event = "declined";
        break;
      case "cancel":
        if (!ACTIVE.includes(from as (typeof ACTIVE)[number])) throw new AppError("BAD_STATE", 409);
        to = "cancelled";
        event = "cancelled_by_staff";
        break;
      case "complete":
      case "no_show":
        if (!["confirmed", "completed", "no_show"].includes(from)) throw new AppError("BAD_STATE", 409);
        if (b.startAt.getTime() > now.getTime()) throw new AppError("BAD_STATE", 409, "appointment has not started yet");
        to = action === "complete" ? "completed" : "no_show";
        break;
    }
    try {
      const [row] = await tx.transaction((sp) =>
        sp
          .update(bookings)
          .set({
            status: to,
            updatedAt: now,
            confirmedAt: to === "confirmed" ? now : b.confirmedAt,
            cancelledBy: to === "cancelled" || to === "declined" ? (actor.isAdmin ? "admin" : "master") : b.cancelledBy,
          })
          .where(eq(bookings.id, bookingId))
          .returning(),
      );
      if (event) await notifyBooking(tx, bookingId, event);
      return row;
    } catch (e) {
      if (isExclusionViolation(e)) throw new AppError("SLOT_TAKEN", 409);
      throw e;
    }
  });
}

/* ───────────── queries ───────────── */

async function toDtos(ex: Executor, rows: BookingRow[], cancelBeforeHours: number): Promise<BookingDto[]> {
  if (rows.length === 0) return [];
  const ids = rows.map((r) => r.id);
  const [items, ms] = await Promise.all([
    ex.select().from(bookingItems).where(inArray(bookingItems.bookingId, ids)),
    ex.select({ id: masters.id, name: masters.name }).from(masters).where(inArray(masters.id, [...new Set(rows.map((r) => r.masterId))])),
  ]);
  const names = new Map(ms.map((m) => [m.id, m.name]));
  return rows.map((r) => ({
    id: r.id,
    status: r.status,
    startAt: r.startAt.toISOString(),
    endAt: r.endAt.toISOString(),
    masterId: r.masterId,
    masterName: names.get(r.masterId) ?? "",
    clientId: r.clientId,
    clientName: r.clientName,
    clientPhone: r.clientPhone,
    comment: r.comment,
    totalPrice: r.totalPrice,
    totalDurationMin: r.totalDurationMin,
    source: r.source,
    cancelledBy: r.cancelledBy,
    items: items
      .filter((i) => i.bookingId === r.id)
      .map((i) => ({ serviceId: i.serviceId, name: i.name, nameRu: i.nameRu, nameEn: i.nameEn, nameUk: i.nameUk, durationMin: i.durationMin, price: i.price })),
    cancelDeadline: new Date(r.startAt.getTime() - cancelBeforeHours * 3_600_000).toISOString(),
  }));
}

export async function listClientBookings(clientId: number): Promise<BookingDto[]> {
  const settings = await getSettings();
  const rows = await db.select().from(bookings).where(eq(bookings.clientId, clientId)).orderBy(desc(bookings.startAt)).limit(200);
  return toDtos(db, rows, settings.cancelBeforeHours);
}

export interface BookingFilters {
  from?: string; // local date
  to?: string; // local date, inclusive
  masterId?: number;
  status?: string;
  q?: string;
  clientId?: number;
  order?: "asc" | "desc";
  limit?: number;
  offset?: number;
}

export async function listBookings(filters: BookingFilters): Promise<{ rows: BookingDto[]; total: number }> {
  const settings = await getSettings();
  const zone = settings.timezone;
  const conds = [
    filters.from ? gte(bookings.startAt, DateTime.fromISO(filters.from, { zone }).startOf("day").toJSDate()) : undefined,
    filters.to ? lt(bookings.startAt, DateTime.fromISO(filters.to, { zone }).plus({ days: 1 }).startOf("day").toJSDate()) : undefined,
    filters.masterId ? eq(bookings.masterId, filters.masterId) : undefined,
    filters.status ? eq(bookings.status, filters.status) : undefined,
    filters.clientId ? eq(bookings.clientId, filters.clientId) : undefined,
    filters.q ? or(ilike(bookings.clientName, `%${filters.q}%`), ilike(bookings.clientPhone, `%${filters.q}%`)) : undefined,
  ];
  const where = and(...conds);
  const [rows, [{ total }]] = await Promise.all([
    db
      .select()
      .from(bookings)
      .where(where)
      .orderBy(filters.order === "desc" ? desc(bookings.startAt) : asc(bookings.startAt))
      .limit(Math.min(filters.limit ?? 50, 500))
      .offset(filters.offset ?? 0),
    db.select({ total: count() }).from(bookings).where(where),
  ]);
  return { rows: await toDtos(db, rows, settings.cancelBeforeHours), total };
}

export async function getBookingRow(id: number): Promise<BookingRow | null> {
  const [b] = await db.select().from(bookings).where(eq(bookings.id, id));
  return b ?? null;
}
