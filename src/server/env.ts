import { z } from "zod";
import { parseActiveLanguages } from "@/locales";

const bool = z
  .enum(["true", "false", "1", "0", ""])
  .optional()
  .transform((v) => v === "true" || v === "1");

const schema = z.object({
  NODE_ENV: z.string().default("development"),
  DATABASE_URL: z.string().min(1),
  APP_URL: z.string().default("http://localhost:3000"),
  BOT_TOKEN: z.string().default(""),
  BOT_USERNAME: z.string().default(""),
  WEBHOOK_SECRET: z.string().default(""),
  CRON_SECRET: z.string().default(""),
  APP_SECRET: z.string().default(""),
  ADMIN_IDS: z.string().default(""),
  ACTIVE_LANGUAGES: z.string().default("ru,en").transform((value, ctx) => {
    try {
      return parseActiveLanguages(value);
    } catch (error) {
      ctx.addIssue({ code: "custom", message: error instanceof Error ? error.message : "Invalid ACTIVE_LANGUAGES" });
      return z.NEVER;
    }
  }),
  DEV_AUTH: bool,
  DEMO_MODE: bool,
  OUTBOX_PER_TICK: z.coerce.number().int().min(1).max(5000).default(500),
});

export type Env = Omit<z.infer<typeof schema>, "ADMIN_IDS"> & { ADMIN_IDS: number[]; isProd: boolean };

let cached: Env | null = null;

/** Parse and validate environment lazily (never at import time, so `next build` works without secrets). */
export function getEnv(): Env {
  if (cached) return cached;
  const parsed = schema.parse(process.env);
  const adminIds = parsed.ADMIN_IDS.split(",")
    .map((s) => s.trim())
    .filter(Boolean)
    .map((s) => Number(s))
    .filter((n) => Number.isSafeInteger(n) && n > 0);
  const isProd = parsed.NODE_ENV === "production";
  if (isProd) {
    const problems: string[] = [];
    if (parsed.DEV_AUTH) problems.push("DEV_AUTH must be false in production");
    if (parsed.DEMO_MODE) problems.push("DEMO_MODE must be false in production");
    if (problems.length) throw new Error(`Unsafe production config: ${problems.join("; ")}`);
  }
  cached = { ...parsed, ADMIN_IDS: adminIds, isProd };
  return cached;
}

/** For tests only. */
export function resetEnvCache() {
  cached = null;
}

/** Secret for signing download links (ics, xlsx). Falls back to a BOT_TOKEN derivative. */
export function appSecret(): string {
  const e = getEnv();
  const s = e.APP_SECRET || e.BOT_TOKEN;
  if (!s) throw new Error("APP_SECRET (or BOT_TOKEN) must be set");
  return s;
}
