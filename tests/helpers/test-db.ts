import { randomBytes } from "node:crypto";
import { drizzle } from "drizzle-orm/node-postgres";
import { migrate } from "drizzle-orm/node-postgres/migrator";
import pg from "pg";

/**
 * Creates a throw-away database, applies the REAL migrations (including the btree_gist exclusion constraint)
 * and points DATABASE_URL at it. Call before importing anything that touches `@/db`.
 */
export async function setupTestDb() {
  const base = new URL(process.env.TEST_DATABASE_URL ?? process.env.DATABASE_URL ?? "postgresql://postgres:postgres@127.0.0.1:5432/app_db");
  const name = `bookingbot_test_${Date.now()}_${randomBytes(3).toString("hex")}`;
  const adminUrl = new URL(base);
  adminUrl.pathname = "/postgres";
  const admin = new pg.Client({ connectionString: adminUrl.toString() });
  await admin.connect();
  await admin.query(`CREATE DATABASE ${name}`);

  const testUrl = new URL(base);
  testUrl.pathname = `/${name}`;
  const pool = new pg.Pool({ connectionString: testUrl.toString(), max: 1 });
  await migrate(drizzle(pool), { migrationsFolder: "./drizzle" });
  await pool.end();

  process.env.DATABASE_URL = testUrl.toString();
  (process.env as Record<string, string | undefined>).NODE_ENV = "test";
  process.env.BOT_TOKEN = "123456:TEST_TOKEN";
  process.env.APP_SECRET = "test-app-secret";
  process.env.CRON_SECRET = "test-cron-secret-0123456789";
  process.env.DB_POOL_MAX = "30";

  return {
    url: testUrl.toString(),
    async teardown() {
      const { pool: appPool } = await import("@/db");
      await appPool.end();
      await admin.query(`DROP DATABASE IF EXISTS ${name} WITH (FORCE)`);
      await admin.end();
    },
  };
}

/** Standard fixture: one business, two masters (Mon–Sun 10:00–18:00), two services. */
export async function seedFixture() {
  const { db } = await import("@/db");
  const s = await import("@/db/schema");
  const { updateSettings } = await import("@/server/services/settings.service");
  await updateSettings({ timezone: "Europe/Moscow", slotStepMin: 30, bufferMin: 0, minNoticeMin: 0, maxAdvanceDays: 365, cancelBeforeHours: 24, confirmationMode: "auto", maxActiveBookings: 50 });
  const ms = await db.insert(s.masters).values([{ name: "Anna", telegramId: 111 }, { name: "Boris" }]).returning();
  const svcs = await db
    .insert(s.services)
    .values([
      { name: "Стрижка", nameEn: "Haircut", durationMin: 60, price: 1000 },
      { name: "Борода", nameEn: "Beard", durationMin: 30, price: 500 },
    ])
    .returning();
  for (const m of ms) {
    await db.insert(s.masterServices).values(svcs.map((x) => ({ masterId: m.id, serviceId: x.id })));
    await db.insert(s.scheduleRules).values([1, 2, 3, 4, 5, 6, 7].map((weekday) => ({ masterId: m.id, weekday, kind: "work", startTime: "10:00", endTime: "18:00" })));
  }
  return { masters: ms, services: svcs };
}

export async function makeClients(n: number, base = 1000) {
  const { db } = await import("@/db");
  const { users } = await import("@/db/schema");
  return db
    .insert(users)
    .values(Array.from({ length: n }, (_, i) => ({ telegramId: base + i, firstName: `Client${i}` })))
    .returning();
}
