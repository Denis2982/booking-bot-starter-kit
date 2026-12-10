import { IANAZone } from "luxon";
import { z } from "zod";
import { db, type Tx } from "@/db";
import { activeDefaultLanguage, LANGS } from "@/locales";
import { settings } from "@/db/schema";
import { AppError } from "@/server/errors";
import { getEnv } from "@/server/env";

export type Executor = Pick<typeof db, "select" | "insert" | "update" | "delete" | "execute">;
export type SettingsRow = typeof settings.$inferSelect;

function withActiveDefaultLanguage(row: SettingsRow): SettingsRow {
  return {
    ...row,
    defaultLanguage: activeDefaultLanguage(row.defaultLanguage, getEnv().ACTIVE_LANGUAGES),
  };
}

export async function getSettings(ex: Executor | Tx = db): Promise<SettingsRow> {
  const [row] = await ex.select().from(settings).limit(1);
  if (row) return withActiveDefaultLanguage(row);
  const [created] = await ex.insert(settings).values({ id: 1 }).onConflictDoNothing().returning();
  if (created) return withActiveDefaultLanguage(created);
  const [again] = await ex.select().from(settings).limit(1);
  return withActiveDefaultLanguage(again);
}

export const settingsPatchSchema = z
  .object({
    businessName: z.string().trim().min(1).max(120),
    businessAddress: z.string().trim().max(300),
    businessPhone: z.string().trim().max(40),
    timezone: z.string().refine((z) => IANAZone.isValidZone(z), "Invalid IANA timezone"),
    slotStepMin: z.union([z.literal(15), z.literal(30), z.literal(60)]),
    bufferMin: z.number().int().min(0).max(240),
    minNoticeMin: z.number().int().min(0).max(60 * 24 * 14),
    maxAdvanceDays: z.number().int().min(1).max(365),
    cancelBeforeHours: z.number().int().min(0).max(24 * 14),
    confirmationMode: z.enum(["auto", "manual"]),
    reminder24hEnabled: z.boolean(),
    reminder2hEnabled: z.boolean(),
    maxActiveBookings: z.number().int().min(1).max(50),
    pendingAutocancelMin: z.number().int().min(0).max(60 * 24 * 7),
    digestHour: z.number().int().min(0).max(23),
    currency: z.string().trim().min(1).max(8),
    defaultLanguage: z.enum(LANGS),
  })
  .partial()
  .strict();

export async function updateSettings(patch: unknown): Promise<SettingsRow> {
  const parsed = settingsPatchSchema.safeParse(patch);
  if (!parsed.success) throw new AppError("VALIDATION", 400, parsed.error.message);
  if (parsed.data.defaultLanguage && !getEnv().ACTIVE_LANGUAGES.includes(parsed.data.defaultLanguage)) {
    throw new AppError("VALIDATION", 400, "Default language must be enabled in ACTIVE_LANGUAGES");
  }
  await getSettings();
  if (Object.keys(parsed.data).length === 0) return getSettings();
  const [row] = await db.update(settings).set(parsed.data).returning();
  return withActiveDefaultLanguage(row);
}

/** Settings visible to clients. */
export function publicSettings(s: SettingsRow) {
  return {
    businessName: s.businessName,
    businessAddress: s.businessAddress,
    businessPhone: s.businessPhone,
    timezone: s.timezone,
    slotStepMin: s.slotStepMin,
    maxAdvanceDays: s.maxAdvanceDays,
    cancelBeforeHours: s.cancelBeforeHours,
    confirmationMode: s.confirmationMode,
    maxActiveBookings: s.maxActiveBookings,
    currency: s.currency,
    defaultLanguage: s.defaultLanguage,
    activeLanguages: getEnv().ACTIVE_LANGUAGES,
  };
}
