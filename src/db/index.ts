import { drizzle } from "drizzle-orm/node-postgres";
import { Pool } from "pg";
import * as schema from "./schema";

// The pool connects lazily, so importing this module during `next build`
// does not require a database. A missing DATABASE_URL fails on the first query.
const databaseUrl = process.env.DATABASE_URL ?? "postgresql://missing:missing@127.0.0.1:5432/missing";

const globalForDb = globalThis as typeof globalThis & {
  __bookingBotPool?: Pool;
};

export const pool =
  globalForDb.__bookingBotPool ??
  new Pool({
    connectionString: databaseUrl,
    max: Number(process.env.DB_POOL_MAX ?? 20),
  });

// An idle client dropped by the server (restart, failover) must not crash the process.
pool.on("error", (e) => console.error("pg pool error:", e.message));

if (process.env.NODE_ENV !== "production") {
  globalForDb.__bookingBotPool = pool;
}

export const db = drizzle(pool, { schema });
export type Db = typeof db;
export type Tx = Parameters<Parameters<Db["transaction"]>[0]>[0];
export { schema };
