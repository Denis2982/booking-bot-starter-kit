import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { makeClients, seedFixture, setupTestDb } from "../helpers/test-db";

const NOW = new Date("2030-06-01T00:00:00Z");

let env: Awaited<ReturnType<typeof setupTestDb>>;
let fx: Awaited<ReturnType<typeof seedFixture>>;

beforeAll(async () => {
  env = await setupTestDb();
  fx = await seedFixture();
});
afterAll(async () => {
  await env.teardown();
});

describe("service deactivation impact", () => {
  it("counts only upcoming pending and confirmed bookings for the service", async () => {
    const { db } = await import("@/db");
    const { bookingItems, bookings } = await import("@/db/schema");
    const { getServiceDeactivationImpact } = await import("@/server/services/catalog.service");
    const [client] = await makeClients(1, 9000);
    const entries = [
      { serviceId: fx.services[0].id, status: "pending", startAt: "2030-06-02T09:00:00Z" },
      { serviceId: fx.services[0].id, status: "confirmed", startAt: "2030-06-03T09:00:00Z" },
      { serviceId: fx.services[0].id, status: "cancelled", startAt: "2030-06-04T09:00:00Z" },
      { serviceId: fx.services[0].id, status: "confirmed", startAt: "2030-05-31T09:00:00Z" },
      { serviceId: fx.services[1].id, status: "confirmed", startAt: "2030-06-05T09:00:00Z" },
    ];

    for (const entry of entries) {
      const startAt = new Date(entry.startAt);
      const [booking] = await db
        .insert(bookings)
        .values({
          masterId: fx.masters[0].id,
          clientId: client.id,
          startAt,
          endAt: new Date(startAt.getTime() + 60 * 60_000),
          blockedUntil: new Date(startAt.getTime() + 60 * 60_000),
          status: entry.status,
          clientName: "Test client",
          totalDurationMin: 60,
        })
        .returning();
      await db.insert(bookingItems).values({
        bookingId: booking.id,
        serviceId: entry.serviceId,
        name: "Test service",
        durationMin: 60,
        price: 100,
      });
    }

    await expect(getServiceDeactivationImpact(fx.services[0].id, NOW)).resolves.toEqual({ upcomingBookings: 2 });
  });
});
