import { buildIcs } from "@/server/lib/ics";
import { t, type Lang } from "@/locales";
import { loadBookingView, serviceNames } from "./notifications.service";
import { db } from "@/db";
import { AppError } from "@/server/errors";
import { getSettings } from "./settings.service";

export async function buildBookingIcs(bookingId: number, lang: Lang, now: Date = new Date()): Promise<string> {
  const v = await loadBookingView(db, bookingId);
  if (!v) throw new AppError("NOT_FOUND", 404);
  const s = await getSettings();
  return buildIcs(
    {
      uid: `booking-${v.b.id}@bookingbot`,
      start: v.b.startAt,
      end: v.b.endAt,
      summary: t(lang, "ics.summary", { business: s.businessName, services: serviceNames(v.items, lang) }),
      description: t(lang, "ics.description", { master: v.master.name }),
      location: s.businessAddress || undefined,
    },
    now,
  );
}
