import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { makeClients, seedFixture, setupTestDb } from "../helpers/test-db";

const NOW = new Date("2030-06-01T00:00:00Z");
// Monday 2030-06-10, 12:00 Moscow = 09:00Z
const T12 = "2030-06-10T09:00:00.000Z";
const T13 = "2030-06-10T10:00:00.000Z";
const T15 = "2030-06-10T12:00:00.000Z";

let env: Awaited<ReturnType<typeof setupTestDb>>;
let fx: Awaited<ReturnType<typeof seedFixture>>;

beforeAll(async () => {
  env = await setupTestDb();
  fx = await seedFixture();
});
afterAll(async () => {
  await env.teardown();
});

const base = (clientId: number, over: Record<string, unknown> = {}) => ({
  clientId,
  serviceIds: [fx.services[0].id],
  masterId: fx.masters[0].id as number | null,
  startAt: T12,
  name: "Test",
  phone: "+79990000000",
  source: "client" as const,
  ...over,
});

describe("booking: concurrency", () => {
  it("20 parallel requests for the same slot: exactly one succeeds, the rest get SLOT_TAKEN", async () => {
    const { createBooking } = await import("@/server/services/booking.service");
    const clients = await makeClients(20, 5000);
    const results = await Promise.allSettled(clients.map((c) => createBooking(base(c.id, { startAt: "2030-06-11T09:00:00.000Z" }), NOW)));
    const ok = results.filter((r) => r.status === "fulfilled");
    const failed = results.filter((r): r is PromiseRejectedResult => r.status === "rejected");
    expect(ok).toHaveLength(1);
    expect(failed).toHaveLength(19);
    for (const f of failed) expect(f.reason).toMatchObject({ code: "SLOT_TAKEN" });

    const { db } = await import("@/db");
    const { bookings } = await import("@/db/schema");
    const { and, eq } = await import("drizzle-orm");
    const rows = await db.select().from(bookings).where(and(eq(bookings.masterId, fx.masters[0].id), eq(bookings.startAt, new Date("2030-06-11T09:00:00.000Z"))));
    expect(rows).toHaveLength(1);
  });

  it("'any master': two masters absorb two requests, the third gets SLOT_TAKEN", async () => {
    const { createBooking } = await import("@/server/services/booking.service");
    const clients = await makeClients(5, 6000);
    const results = await Promise.allSettled(clients.map((c) => createBooking(base(c.id, { masterId: null, startAt: "2030-06-12T09:00:00.000Z" }), NOW)));
    const ok = results.filter((r) => r.status === "fulfilled") as PromiseFulfilledResult<{ masterId: number }>[];
    expect(ok).toHaveLength(2);
    expect(new Set(ok.map((r) => r.value.masterId)).size).toBe(2);
    for (const r of results.filter((x): x is PromiseRejectedResult => x.status === "rejected")) expect(r.reason).toMatchObject({ code: "SLOT_TAKEN" });
  });

  it("the database itself rejects overlaps (exclusion constraint), including the buffer", async () => {
    const { db } = await import("@/db");
    const { bookings } = await import("@/db/schema");
    const [c] = await makeClients(1, 7000);
    const row = (startAt: string, endAt: string, blockedUntil: string, status = "confirmed") => ({
      masterId: fx.masters[1].id,
      clientId: c.id,
      startAt: new Date(startAt),
      endAt: new Date(endAt),
      blockedUntil: new Date(blockedUntil),
      status,
      clientName: "x",
      totalDurationMin: 60,
    });
    await db.insert(bookings).values(row("2030-06-20T07:00:00Z", "2030-06-20T08:00:00Z", "2030-06-20T08:15:00Z"));
    // overlaps the 15 min buffer
    await expect(db.insert(bookings).values(row("2030-06-20T08:10:00Z", "2030-06-20T09:00:00Z", "2030-06-20T09:00:00Z"))).rejects.toSatisfy(
      (e: { code?: string; cause?: { code?: string } }) => (e.code ?? e.cause?.code) === "23P01",
    );
    // touching the end of the buffer is fine
    await db.insert(bookings).values(row("2030-06-20T08:15:00Z", "2030-06-20T09:00:00Z", "2030-06-20T09:00:00Z"));
    // cancelled bookings do not block
    await db.insert(bookings).values(row("2030-06-20T07:00:00Z", "2030-06-20T08:00:00Z", "2030-06-20T08:00:00Z", "cancelled"));
  });
});

describe("booking: rules", () => {
  it("sums duration and price of several services", async () => {
    const { createBooking } = await import("@/server/services/booking.service");
    const [c] = await makeClients(1, 8000);
    const b = await createBooking(base(c.id, { serviceIds: fx.services.map((s) => s.id), startAt: "2030-06-13T09:00:00.000Z" }), NOW);
    expect(b.totalDurationMin).toBe(90);
    expect(b.totalPrice).toBe(1500);
    expect(b.endAt.toISOString()).toBe("2030-06-13T10:30:00.000Z");
  });

  it("rejects times outside the schedule", async () => {
    const { createBooking } = await import("@/server/services/booking.service");
    const [c] = await makeClients(1, 8100);
    await expect(createBooking(base(c.id, { startAt: "2030-06-14T03:00:00.000Z" }), NOW)).rejects.toMatchObject({ code: "SLOT_TAKEN" });
  });

  it("enforces active booking limit and blacklist", async () => {
    const { createBooking } = await import("@/server/services/booking.service");
    const { updateSettings } = await import("@/server/services/settings.service");
    const { db } = await import("@/db");
    const { users } = await import("@/db/schema");
    const { eq } = await import("drizzle-orm");
    const [c] = await makeClients(1, 8200);
    await updateSettings({ maxActiveBookings: 1 });
    await createBooking(base(c.id, { startAt: "2030-06-15T09:00:00.000Z" }), NOW);
    await expect(createBooking(base(c.id, { startAt: "2030-06-15T11:00:00.000Z" }), NOW)).rejects.toMatchObject({ code: "LIMIT_REACHED" });
    await updateSettings({ maxActiveBookings: 50 });
    await db.update(users).set({ blacklisted: true }).where(eq(users.id, c.id));
    await expect(createBooking(base(c.id, { startAt: "2030-06-15T11:00:00.000Z" }), NOW)).rejects.toMatchObject({ code: "BLACKLISTED" });
  });

  it("manual confirmation mode creates pending bookings", async () => {
    const { createBooking } = await import("@/server/services/booking.service");
    const { updateSettings } = await import("@/server/services/settings.service");
    const [c] = await makeClients(1, 8300);
    await updateSettings({ confirmationMode: "manual" });
    const b = await createBooking(base(c.id, { startAt: "2030-06-16T09:00:00.000Z" }), NOW);
    expect(b.status).toBe("pending");
    await updateSettings({ confirmationMode: "auto" });
  });
});

describe("booking: cancel / reschedule / status", () => {
  it("cancel is allowed before the deadline and refused after it", async () => {
    const { createBooking, cancelOwnBooking } = await import("@/server/services/booking.service");
    const [c] = await makeClients(1, 8400);
    const b = await createBooking(base(c.id, { startAt: "2030-06-17T09:00:00.000Z" }), NOW);
    await expect(cancelOwnBooking(c.id, b.id, new Date("2030-06-16T10:00:00Z"))).rejects.toMatchObject({ code: "CANCEL_TOO_LATE" });
    await cancelOwnBooking(c.id, b.id, new Date("2030-06-16T08:00:00Z"));
    // the slot is free again
    const [c2] = await makeClients(1, 8401);
    await createBooking(base(c2.id, { startAt: "2030-06-17T09:00:00.000Z" }), NOW);
  });

  it("another user cannot cancel my booking", async () => {
    const { createBooking, cancelOwnBooking } = await import("@/server/services/booking.service");
    const [a, b2] = await makeClients(2, 8500);
    const b = await createBooking(base(a.id, { startAt: "2030-06-18T09:00:00.000Z" }), NOW);
    await expect(cancelOwnBooking(b2.id, b.id, NOW)).rejects.toMatchObject({ code: "NOT_FOUND" });
  });

  it("reschedule moves the same booking atomically; taken target leaves the original untouched", async () => {
    const { createBooking, rescheduleOwnBooking, getBookingRow } = await import("@/server/services/booking.service");
    const [a, other] = await makeClients(2, 8600);
    const mine = await createBooking(base(a.id, { startAt: T12, masterId: fx.masters[0].id }), new Date("2030-06-02T00:00:00Z"));
    await createBooking(base(other.id, { startAt: T15, masterId: fx.masters[0].id }), new Date("2030-06-02T00:00:00Z"));

    await expect(rescheduleOwnBooking(a.id, mine.id, { startAt: T15, masterId: fx.masters[0].id }, NOW)).rejects.toMatchObject({ code: "SLOT_TAKEN" });
    expect((await getBookingRow(mine.id))!.startAt.toISOString()).toBe(T12);

    // overlapping its own old interval is allowed (own interval is excluded)
    const moved = await rescheduleOwnBooking(a.id, mine.id, { startAt: "2030-06-10T09:30:00.000Z", masterId: fx.masters[0].id }, NOW);
    expect(moved.id).toBe(mine.id);
    expect(moved.startAt.toISOString()).toBe("2030-06-10T09:30:00.000Z");

    const { db } = await import("@/db");
    const { bookings } = await import("@/db/schema");
    const { eq } = await import("drizzle-orm");
    expect(await db.select().from(bookings).where(eq(bookings.clientId, a.id))).toHaveLength(1);
  });

  it("master can act only on own bookings; admin on all; attendance only after start", async () => {
    const { createBooking, setBookingStatus } = await import("@/server/services/booking.service");
    const { updateSettings } = await import("@/server/services/settings.service");
    const [c] = await makeClients(1, 8700);
    await updateSettings({ confirmationMode: "manual" });
    const b = await createBooking(base(c.id, { startAt: "2030-06-19T09:00:00.000Z", masterId: fx.masters[0].id }), NOW);
    await updateSettings({ confirmationMode: "auto" });
    const stranger = { isAdmin: false, masterId: fx.masters[1].id };
    const owner = { isAdmin: false, masterId: fx.masters[0].id };
    await expect(setBookingStatus(stranger, b.id, "confirm", NOW)).rejects.toMatchObject({ code: "FORBIDDEN" });
    expect((await setBookingStatus(owner, b.id, "confirm", NOW)).status).toBe("confirmed");
    await expect(setBookingStatus(owner, b.id, "complete", NOW)).rejects.toMatchObject({ code: "BAD_STATE" });
    const after = new Date("2030-06-19T12:00:00Z");
    expect((await setBookingStatus(owner, b.id, "no_show", after)).status).toBe("no_show");
    expect((await setBookingStatus({ isAdmin: true, masterId: null }, b.id, "complete", after)).status).toBe("completed");
  });

  it("T13 slot is generated from the schedule (sanity)", async () => {
    const { getSlots } = await import("@/server/services/slots/slots.service");
    const r = await getSlots({ serviceIds: [fx.services[0].id], masterId: fx.masters[1].id, date: "2030-06-10" }, NOW);
    expect(r.slots.map((s) => s.start)).toContain(T13);
  });
});
