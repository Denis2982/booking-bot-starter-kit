// Applies SQL migrations from ./drizzle. Used by the `migrate` docker service and `npm run db:migrate`.
import { drizzle } from "drizzle-orm/node-postgres";
import { migrate } from "drizzle-orm/node-postgres/migrator";
import pg from "pg";

const url = process.env.DATABASE_URL;
if (!url) {
  console.error("DATABASE_URL is required");
  process.exit(1);
}

const pool = new pg.Pool({ connectionString: url, max: 1 });
try {
  // Serialize concurrent migrators with an advisory lock.
  await pool.query("select pg_advisory_lock(727274)");
  await migrate(drizzle(pool), { migrationsFolder: "./drizzle" });
  await pool.query("select pg_advisory_unlock(727274)");
  console.log("Migrations applied");
} catch (e) {
  console.error("Migration failed:", e);
  process.exitCode = 1;
} finally {
  await pool.end();
}
