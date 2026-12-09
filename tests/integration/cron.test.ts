import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";
import { makeClients, seedFixture, setupTestDb } from "../helpers/test-db";

let env: Awaited<ReturnType<typeof setupTestDb>>;
let fx: Awaited<ReturnType<typeof seedFixture>>;
const sent: { chatId: number; text: string }[] = [];

beforeAll(async () => {
  env = await setupTestDb();
  process.env.OUTBOX_PER_TICK = "60";
  fx = await seedFixture();
  const { setTransport } = await import("@/server/services/notifications.service");
  setTransport(async (m) => {
    sent.push({ chatId: m.chatId, text: m.text });
  });
});
afterAll(async () => {
  await env.teardown();
});
beforeEach(() => {
  sent.length = 0;
});

const NOW = new Date("2030-06-10T06:00:00Z"); // Monday 09:00 Moscow
const opts = { paceMs: 0 };

async function outboxCount(where: string) {
  const { db } = await import("@/db");
  const { sql } = await import("drizzle-orm");
  const r = await db.execute<{ n: number }>(sql.raw(`select count(*)::int n from outbox where ${where}`));
  return r.rows[0].n;
}

describe("cron tick", () => {
  it("two parallel ticks queue and send each reminder exactly once; works again after a 'restart'", async () => {
    const { createManualBooking } = await import("@/server/services/booking.service");
    const { tick } = await import("@/server/services/cron.service");
    const [c] = await makeClients(1, 20_000);
    // starts 10h after NOW, booked long ago
    await createManualBooking(
      { clientId: c.id, name: "R", phone: "+79990001122", masterId: fx.masters[1].id, serviceIds: [fx.services[0].id], startAt: "2030-06-10T16:00:00.000Z" },
      new Date("2030-06-01T00:00:00Z"),
    );
    await Promise.all([tick(NOW, opts), tick(NOW, opts)]);
    expect(await outboxCount("kind = 'reminder_24'")).toBe(1);
    expect(sent.filter((m) => m.chatId === c.telegramId && m.text.includes("завтра")).length).toBe(1);

    // "restart": a fresh pair of ticks later → the 24h reminder is not repeated, the 2h one is sent once
    await Promise.all([tick(new Date("2030-06-10T14:30:00Z"), opts), tick(new Date("2030-06-10T14:30:00Z"), opts)]);
    expect(await outboxCount("kind = 'reminder_24'")).toBe(1);
    expect(await outboxCount("kind = 'reminder_2'")).toBe(1);
    const toClient = sent.filter((m) => m.chatId === c.telegramId && m.text.includes("⏰"));
    expect(toClient).toHaveLength(2);
    expect(new Set(toClient.map((m) => m.text)).size).toBe(2);
  });

  it("does not send a reminder for a booking made inside the reminder window", async () => {
    const { createManualBooking } = await import("@/server/services/booking.service");
    const { tick } = await import("@/server/services/cron.service");
    const [c] = await makeClients(1, 20_100);
    await createManualBooking(
      { clientId: c.id, name: "Late", phone: "", masterId: fx.masters[1].id, serviceIds: [fx.services[1].id], startAt: "2030-06-10T10:00:00.000Z" },
      new Date("2030-06-10T05:00:00Z"), // booked 5h before start
    );
    await tick(NOW, opts);
    expect(sent.filter((m) => m.chatId === c.telegramId && m.text.includes("⏰"))).toHaveLength(0);
  });

  it("sends the morning digest to the master once per day", async () => {
    const { tick } = await import("@/server/services/cron.service");
    await Promise.all([tick(NOW, opts), tick(NOW, opts)]);
    await tick(NOW, opts);
    expect(await outboxCount("kind = 'digest'")).toBeLessThanOrEqual(1);
    const { createManualBooking } = await import("@/server/services/booking.service");
    const [c] = await makeClients(1, 20_200);
    await createManualBooking({ clientId: c.id, name: "D", phone: "", masterId: fx.masters[0].id, serviceIds: [fx.services[1].id], startAt: "2030-06-11T08:00:00.000Z" }, new Date("2030-06-01T00:00:00Z"));
    const next = new Date("2030-06-11T06:00:00Z");
    await Promise.all([tick(next, opts), tick(next, opts)]);
    expect(await outboxCount("dedupe_key = 'digest:" + fx.masters[0].id + ":2030-06-11'")).toBe(1);
    expect(sent.filter((m) => m.chatId === 111 && m.text.includes("🗓")).length).toBeGreaterThanOrEqual(1);
  });

  it("auto-cancels unconfirmed bookings once and notifies the client", async () => {
    const { createBooking } = await import("@/server/services/booking.service");
    const { updateSettings } = await import("@/server/services/settings.service");
    const { tick } = await import("@/server/services/cron.service");
    const { db } = await import("@/db");
    const { bookings } = await import("@/db/schema");
    const { eq } = await import("drizzle-orm");
    const [c] = await makeClients(1, 20_300);
    await updateSettings({ confirmationMode: "manual", pendingAutocancelMin: 60 });
    const b = await createBooking(
      { clientId: c.id, serviceIds: [fx.services[0].id], masterId: fx.masters[1].id, startAt: "2030-06-14T09:00:00.000Z", name: "P", phone: "+79990002233", source: "client" },
      new Date("2030-06-10T05:00:00Z"),
    );
    expect(b.status).toBe("pending");
    await Promise.all([tick(new Date("2030-06-10T05:30:00Z"), opts), tick(new Date("2030-06-10T05:30:00Z"), opts)]);
    expect((await db.select().from(bookings).where(eq(bookings.id, b.id)))[0].status).toBe("pending"); // too early
    const late = new Date("2030-06-10T07:00:00Z");
    const [r1, r2] = await Promise.all([tick(late, opts), tick(late, opts)]);
    expect(r1.autoCancelled + r2.autoCancelled).toBe(1);
    expect((await db.select().from(bookings).where(eq(bookings.id, b.id)))[0].status).toBe("cancelled");
    expect(await outboxCount("kind = 'bk_autocancelled'")).toBe(1);
    await updateSettings({ confirmationMode: "auto" });
  });

  it("recovers messages stuck in 'processing' after a crash (lock expired) without duplicating", async () => {
    const { db } = await import("@/db");
    const { outbox } = await import("@/db/schema");
    const { processOutbox } = await import("@/server/services/notifications.service");
    await db.insert(outbox).values({ kind: "x", chatId: 777, text: "stuck", dedupeKey: "stuck-1", status: "processing", lockedUntil: new Date(Date.now() - 60_000) });
    await db.insert(outbox).values({ kind: "x", chatId: 778, text: "locked", dedupeKey: "locked-1", status: "processing", lockedUntil: new Date(Date.now() + 60_000) });
    await Promise.all([processOutbox({ limit: 25 }), processOutbox({ limit: 25 })]);
    expect(sent.filter((m) => m.text === "stuck")).toHaveLength(1);
    expect(sent.filter((m) => m.text === "locked")).toHaveLength(0); // still held by a live worker
  });
});

describe("broadcast", () => {
  it("expands in chunks, delivers in batches over several ticks, exactly once per recipient, skips blacklisted", async () => {
    const { db } = await import("@/db");
    const { users } = await import("@/db/schema");
    const { eq } = await import("drizzle-orm");
    const { createBroadcast } = await import("@/server/services/broadcast.service");
    const { tick } = await import("@/server/services/cron.service");

    const recipients = await makeClients(130, 100_000);
    await db.update(users).set({ blacklisted: true }).where(eq(users.id, recipients[0].id));
    await db.update(users).set({ botBlocked: true }).where(eq(users.id, recipients[1].id));
    await db.update(users).set({ tags: ["vip"] }).where(eq(users.id, recipients[2].id));

    const tagged = await createBroadcast({ text: "VIP only", segment: { type: "tag", tag: "vip" } }, 1);
    expect(tagged.audience).toBe(1);

    const all = await createBroadcast({ text: "Hello <b>all</b>", segment: { type: "all" } }, 1);
    // the first tick delivers at most OUTBOX_PER_TICK (=60) messages: not one long job
    await Promise.all([tick(NOW, opts)]);
    const afterFirst = sent.filter((m) => m.text.startsWith("Hello")).length;
    expect(afterFirst).toBeLessThanOrEqual(60);

    for (let i = 0; i < 20; i++) await Promise.all([tick(NOW, opts), tick(NOW, opts)]);

    const hello = sent.filter((m) => m.text.startsWith("Hello"));
    const chats = hello.map((m) => m.chatId);
    expect(new Set(chats).size).toBe(chats.length); // no duplicates even with parallel ticks
    expect(chats).not.toContain(recipients[0].telegramId);
    expect(chats).not.toContain(recipients[1].telegramId);
    expect(chats).toContain(recipients[2].telegramId);
    expect(hello[0].text).toContain("&lt;b&gt;"); // admin text is escaped
    expect(sent.filter((m) => m.text === "VIP only")).toHaveLength(1);

    const { broadcasts } = await import("@/db/schema");
    const [row] = await db.select().from(broadcasts).where(eq(broadcasts.id, all.id));
    expect(row.status).toBe("done");
    expect(row.totalCount).toBe(hello.length);
  });
});
