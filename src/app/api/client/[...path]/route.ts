import { z } from "zod";
import { AppError } from "@/server/errors";
import { createApi, num, requireId, type RouteDef } from "@/server/http/handler";
import { signDownloadUrl } from "@/server/lib/signed-url";
import { buildBookingGoogleCalendarUrl } from "@/server/services/calendar.service";
import {
  cancelOwnBooking,
  createBooking,
  getBookingRow,
  isValidPhone,
  listClientBookings,
  rescheduleOwnBooking,
} from "@/server/services/booking.service";
import { getPublicCatalog } from "@/server/services/catalog.service";
import { getOwnProfile, updateOwnProfile } from "@/server/services/clients.service";
import { getSettings, publicSettings } from "@/server/services/settings.service";
import { getAvailableDates, getSlots } from "@/server/services/slots/slots.service";

export const dynamic = "force-dynamic";

const createSchema = z.object({
  serviceIds: z.array(z.number().int().positive()).min(1).max(10),
  masterId: z.number().int().positive().nullable(),
  startAt: z.string().datetime({ offset: true }),
  name: z.string().trim().min(1).max(100),
  phone: z.string().refine(isValidPhone, "bad phone"),
  comment: z.string().max(500).optional(),
});
const rescheduleSchema = z.object({ startAt: z.string().datetime({ offset: true }), masterId: z.number().int().positive().nullable().optional() });

function ids(q: URLSearchParams) {
  const list = (q.get("serviceIds") ?? "").split(",").map(Number).filter((n) => Number.isInteger(n) && n > 0);
  if (list.length === 0 && !q.get("excludeBookingId")) throw new AppError("VALIDATION", 400, "serviceIds required");
  return list;
}

/** For reschedule the slot search must keep the booking's original duration, even if services changed. */
async function lenientFor(q: URLSearchParams, clientId: number) {
  const excludeBookingId = num(q.get("excludeBookingId"));
  if (!excludeBookingId) return {};
  const b = await getBookingRow(excludeBookingId);
  if (!b || b.clientId !== clientId) throw new AppError("NOT_FOUND", 404);
  return { excludeBookingId, lenient: { durationMin: b.totalDurationMin } };
}

const routes: RouteDef[] = [
  [
    "GET",
    "catalog",
    async () => ({ settings: publicSettings(await getSettings()), ...(await getPublicCatalog()) }),
  ],
  [
    "GET",
    "me",
    async ({ actor }) => ({
      profile: await getOwnProfile(actor.userId),
      roles: { isAdmin: actor.isAdmin, isMaster: actor.masterId !== null },
    }),
  ],
  [
    "PATCH",
    "me",
    async ({ actor, body }) => {
      await updateOwnProfile(actor.userId, (await body()) as { language?: unknown; phone?: unknown });
      return getOwnProfile(actor.userId);
    },
  ],
  [
    "GET",
    "slots",
    async ({ actor, query }) => {
      const masterId = num(query.get("masterId")) ?? null;
      const extra = await lenientFor(query, actor.userId);
      const month = query.get("month");
      if (month) {
        if (!/^\d{4}-\d{2}$/.test(month)) throw new AppError("VALIDATION", 400, "bad month");
        return getAvailableDates({ serviceIds: ids(query), masterId, month, ...extra });
      }
      const date = query.get("date") ?? "";
      if (!/^\d{4}-\d{2}-\d{2}$/.test(date)) throw new AppError("VALIDATION", 400, "bad date");
      return getSlots({ serviceIds: ids(query), masterId, date, ...extra });
    },
  ],
  ["GET", "bookings", async ({ actor }) => listClientBookings(actor.userId)],
  [
    "POST",
    "bookings",
    async ({ actor, body }) => {
      const input = createSchema.parse(await body()); // any userId/clientId in the body is stripped; identity = signed initData
      const b = await createBooking({ ...input, clientId: actor.userId, source: "client" });
      return { id: b.id, status: b.status, startAt: b.startAt.toISOString(), masterId: b.masterId };
    },
  ],
  [
    "POST",
    "bookings/:id/cancel",
    async ({ actor, params }) => {
      await cancelOwnBooking(actor.userId, requireId(params.id));
      return { ok: true };
    },
  ],
  [
    "POST",
    "bookings/:id/reschedule",
    async ({ actor, params, body }) => {
      const input = rescheduleSchema.parse(await body());
      const b = await rescheduleOwnBooking(actor.userId, requireId(params.id), input);
      return { id: b.id, status: b.status, startAt: b.startAt.toISOString(), masterId: b.masterId };
    },
  ],
  [
    "GET",
    "bookings/:id/calendar-links",
    async ({ actor, params }) => {
      const id = requireId(params.id);
      const b = await getBookingRow(id);
      if (!b || b.clientId !== actor.userId) throw new AppError("NOT_FOUND", 404);
      return {
        googleUrl: await buildBookingGoogleCalendarUrl(id, actor.language),
        icsUrl: signDownloadUrl("ics", { id: String(id), lang: actor.language }, 600),
      };
    },
  ],
  [
    "POST",
    "bookings/:id/ics-link",
    async ({ actor, params }) => {
      const id = requireId(params.id);
      const b = await getBookingRow(id);
      if (!b || b.clientId !== actor.userId) throw new AppError("NOT_FOUND", 404);
      return { url: signDownloadUrl("ics", { id: String(id), lang: actor.language }, 600) };
    },
  ],
];

export const { GET, POST, PUT, PATCH, DELETE } = createApi(routes, () => {});
