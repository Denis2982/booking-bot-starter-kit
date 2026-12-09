import { buildIcs, formatUtcDateTime } from "@/server/lib/ics";
import { t, type Lang } from "@/locales";
import { loadBookingView, serviceNames } from "./notifications.service";
import { db } from "@/db";
import { AppError } from "@/server/errors";
import { getSettings } from "./settings.service";

interface GoogleCalendarEvent {
  start: Date;
  end: Date;
  summary: string;
  details: string;
  location?: string;
}

export function buildGoogleCalendarUrl(event: GoogleCalendarEvent): string {
  const params = new URLSearchParams({
    action: "TEMPLATE",
    text: event.summary,
    dates: `${formatUtcDateTime(event.start)}/${formatUtcDateTime(event.end)}`,
    details: event.details,
  });
  if (event.location) params.set("location", event.location);
  return `https://calendar.google.com/calendar/render?${params.toString()}`;
}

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

export async function buildBookingGoogleCalendarUrl(bookingId: number, lang: Lang): Promise<string> {
  const v = await loadBookingView(db, bookingId);
  if (!v) throw new AppError("NOT_FOUND", 404);
  const s = await getSettings();
  return buildGoogleCalendarUrl({
    start: v.b.startAt,
    end: v.b.endAt,
    summary: t(lang, "ics.summary", { business: s.businessName, services: serviceNames(v.items, lang) }),
    details: t(lang, "ics.description", { master: v.master.name }),
    location: s.businessAddress || undefined,
  });
}
