import { eq } from "drizzle-orm";
import { db } from "@/db";
import { admins, users } from "@/db/schema";
import { getEnv } from "@/server/env";
import { AppError } from "@/server/errors";

/** Super-admins from ADMIN_IDS (read-only) plus admins appointed from the panel. */
export async function listAdmins() {
  const rows = await db.select().from(admins);
  const names = await db.select({ telegramId: users.telegramId, firstName: users.firstName, username: users.username }).from(users);
  const nameOf = (id: number) => {
    const u = names.find((n) => n.telegramId === id);
    return u ? [u.firstName, u.username ? `@${u.username}` : ""].filter(Boolean).join(" ") : "";
  };
  const env = getEnv().ADMIN_IDS.map((id) => ({ telegramId: id, name: nameOf(id), fromEnv: true }));
  const stored = rows.filter((r) => !env.some((e) => e.telegramId === r.telegramId)).map((r) => ({ telegramId: r.telegramId, name: nameOf(r.telegramId), fromEnv: false }));
  return [...env, ...stored];
}

export async function addAdmin(telegramId: number, addedBy: number) {
  if (!Number.isSafeInteger(telegramId) || telegramId <= 0) throw new AppError("VALIDATION", 400, "bad telegram id");
  await db.insert(admins).values({ telegramId, addedBy }).onConflictDoNothing();
}

export async function removeAdmin(telegramId: number, actorTelegramId: number) {
  if (getEnv().ADMIN_IDS.includes(telegramId)) throw new AppError("FORBIDDEN", 403, "super-admin from ADMIN_IDS cannot be removed here");
  if (telegramId === actorTelegramId) throw new AppError("FORBIDDEN", 403, "cannot remove yourself");
  await db.delete(admins).where(eq(admins.telegramId, telegramId));
}
