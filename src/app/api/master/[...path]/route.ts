import { eq } from "drizzle-orm";
import { z } from "zod";
import { db } from "@/db";
import { masters } from "@/db/schema";
import { AppError } from "@/server/errors";
import { createApi, num, requireId, type RouteDef } from "@/server/http/handler";
import { listBookings, setBookingStatus } from "@/server/services/booking.service";
import { getSchedule, saveSchedule } from "@/server/services/schedule.service";
import { getSettings } from "@/server/services/settings.service";

export const dynamic = "force-dynamic";

const statusSchema = z.object({ action: z.enum(["confirm", "decline", "complete", "no_show"]) });

/** Master panel: every query is scoped to actor.masterId, which comes from the verified Telegram identity. */
const routes: RouteDef[] = [
  [
    "GET",
    "me",
    async ({ actor }) => {
      const [m] = await db.select().from(masters).where(eq(masters.id, actor.masterId!));
      const s = await getSettings();
      return { master: { id: m.id, name: m.name }, timezone: s.timezone, currency: s.currency };
    },
  ],
  [
    "GET",
    "bookings",
    async ({ actor, query }) =>
      listBookings({
        masterId: actor.masterId!,
        from: query.get("from") || undefined,
        to: query.get("to") || undefined,
        status: query.get("status") || undefined,
        order: query.get("order") === "desc" ? "desc" : "asc",
        limit: num(query.get("limit")) ?? 200,
        offset: num(query.get("offset")) ?? 0,
      }),
  ],
  [
    "POST",
    "bookings/:id/status",
    async ({ actor, params, body }) => {
      const { action } = statusSchema.parse(await body());
      const b = await setBookingStatus({ isAdmin: false, masterId: actor.masterId }, requireId(params.id), action);
      return { id: b.id, status: b.status };
    },
  ],
  ["GET", "schedule", async ({ actor }) => getSchedule(actor.masterId!)],
  ["PUT", "schedule", async ({ actor, body }) => saveSchedule(actor.masterId!, await body())],
];

export const { GET, POST, PUT, PATCH, DELETE } = createApi(routes, (actor) => {
  if (actor.masterId === null) throw new AppError("FORBIDDEN", 403, "not a master");
});
