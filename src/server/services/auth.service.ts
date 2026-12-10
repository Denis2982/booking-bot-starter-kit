import { eq } from "drizzle-orm";
import { db } from "@/db";
import { admins, masters, users } from "@/db/schema";
import { getEnv } from "@/server/env";
import { AppError } from "@/server/errors";
import { verifyInitData, type TgUser } from "@/server/lib/telegram-auth";
import { isActiveLang, langFromTelegram, type Lang } from "@/locales";
import { getSettings, type Executor } from "./settings.service";

export type UserRow = typeof users.$inferSelect;

export interface Actor {
  userId: number;
  telegramId: number;
  language: Lang;
  firstName: string;
  isAdmin: boolean;
  /** master profile linked to this Telegram account */
  masterId: number | null;
}

export const DEMO_IDS = { client: 9000001, master: 9000002, admin: 9000003 } as const;

export async function isAdminTelegramId(telegramId: number, ex: Executor = db): Promise<boolean> {
  if (getEnv().ADMIN_IDS.includes(telegramId)) return true;
  const [row] = await ex.select().from(admins).where(eq(admins.telegramId, telegramId));
  return !!row;
}

export async function listAdminTelegramIds(ex: Executor = db): Promise<number[]> {
  const rows = await ex.select({ id: admins.telegramId }).from(admins);
  return [...new Set([...getEnv().ADMIN_IDS, ...rows.map((r) => r.id)])];
}

export async function upsertTelegramUser(tg: TgUser, ex: Executor = db): Promise<UserRow> {
  const settings = await getSettings(ex);
  const activeLanguages = getEnv().ACTIVE_LANGUAGES;
  const initialLanguage = langFromTelegram(tg.language_code, settings.defaultLanguage as Lang, activeLanguages);
  const [row] = await ex
    .insert(users)
    .values({
      telegramId: tg.id,
      firstName: tg.first_name ?? "",
      lastName: tg.last_name ?? "",
      username: tg.username ?? null,
      language: initialLanguage,
    })
    .onConflictDoUpdate({
      target: users.telegramId,
      set: { firstName: tg.first_name ?? "", lastName: tg.last_name ?? "", username: tg.username ?? null, lastSeenAt: new Date() },
    })
    .returning();
  if (!isActiveLang(row.language, activeLanguages)) {
    const [updated] = await ex.update(users).set({ language: initialLanguage }).where(eq(users.id, row.id)).returning();
    if (!updated) throw new AppError("NOT_FOUND", 404);
    return updated;
  }
  return row;
}

export async function buildActor(user: UserRow, ex: Executor = db): Promise<Actor> {
  const telegramId = user.telegramId!;
  const [m] = await ex.select({ id: masters.id }).from(masters).where(eq(masters.telegramId, telegramId));
  let isAdmin = await isAdminTelegramId(telegramId, ex);
  if (!isAdmin && getEnv().DEMO_MODE && telegramId === DEMO_IDS.admin) isAdmin = true;
  return {
    userId: user.id,
    telegramId,
    language: user.language as Lang,
    firstName: user.firstName,
    isAdmin,
    masterId: m?.id ?? null,
  };
}

/**
 * The ONLY way to learn who is calling. Identity comes exclusively from a signed Telegram initData
 * (header `Authorization: tma <initData>`). A user id in a request body/query is never trusted.
 * `Authorization: dev <telegramId>` works only when DEV_AUTH (any id) or DEMO_MODE (demo ids) is on —
 * and both flags make the app refuse to boot in production (see env.ts).
 */
export async function authenticate(authorization: string | null, now: Date = new Date()): Promise<Actor> {
  const env = getEnv();
  if (!authorization) throw new AppError("UNAUTHORIZED", 401, "missing Authorization header");
  const space = authorization.indexOf(" ");
  const scheme = space === -1 ? authorization : authorization.slice(0, space);
  const value = space === -1 ? "" : authorization.slice(space + 1).trim();

  let tg: TgUser;
  if (scheme === "tma") {
    tg = verifyInitData(value, env.BOT_TOKEN, now).user;
  } else if (scheme === "dev") {
    if (env.isProd || !(env.DEV_AUTH || env.DEMO_MODE)) throw new AppError("UNAUTHORIZED", 401, "dev auth disabled");
    const [idStr, ...nameParts] = value.split(":");
    const id = Number(idStr);
    if (!Number.isSafeInteger(id) || id <= 0) throw new AppError("UNAUTHORIZED", 401, "bad dev id");
    const demoOnly = !env.DEV_AUTH;
    if (demoOnly && !(Object.values(DEMO_IDS) as number[]).includes(id)) throw new AppError("UNAUTHORIZED", 401, "demo ids only");
    tg = { id, first_name: nameParts.join(":") || `Dev ${id}`, language_code: "ru" };
  } else {
    throw new AppError("UNAUTHORIZED", 401, "unknown auth scheme");
  }
  const user = await upsertTelegramUser(tg);
  return buildActor(user);
}

export async function setUserLanguage(userId: number, language: Lang) {
  await db.update(users).set({ language }).where(eq(users.id, userId));
}
