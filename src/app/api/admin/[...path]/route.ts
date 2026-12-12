import { z } from "zod";
import { AppError } from "@/server/errors";
import { createApi, num, requireId, type RouteDef } from "@/server/http/handler";
import { signDownloadUrl } from "@/server/lib/signed-url";
import { addAdmin, listAdmins, removeAdmin } from "@/server/services/admins.service";
import { createManualBooking, isValidPhone, listBookings, setBookingStatus } from "@/server/services/booking.service";
import { broadcastSchema, countAudience, createBroadcast, listBroadcasts, segmentSchema } from "@/server/services/broadcast.service";
import {
  createMasterInvite,
  deleteCategory,
  deleteMaster,
  deleteService,
  getServiceDeactivationImpact,
  getAdminCatalog,
  saveCategory,
  saveMaster,
  saveService,
  unlinkMaster,
} from "@/server/services/catalog.service";
import { allTags, getClient, listClients, updateClient } from "@/server/services/clients.service";
import { getSchedule, saveSchedule } from "@/server/services/schedule.service";
import { getSettings, updateSettings } from "@/server/services/settings.service";
import { getEnv } from "@/server/env";
import { getDashboard } from "@/server/services/stats.service";

export const dynamic = "force-dynamic";

const manualSchema = z.object({
  clientId: z.number().int().positive().nullish(),
  name: z.string().trim().min(1).max(100),
  phone: z.string().refine((v) => v === "" || isValidPhone(v), "bad phone"),
  masterId: z.number().int().positive(),
  serviceIds: z.array(z.number().int().positive()).min(1).max(10),
  startAt: z.string().datetime({ offset: true }),
  comment: z.string().max(500).optional(),
});
const statusSchema = z.object({ action: z.enum(["confirm", "decline", "cancel", "complete", "no_show"]) });
const exportSchema = z.object({
  kind: z.enum(["bookings", "clients"]),
  from: z.string().optional(),
  to: z.string().optional(),
  status: z.string().optional(),
  masterId: z.number().int().optional(),
});

const routes: RouteDef[] = [
  ["GET", "dashboard", async () => getDashboard()],
  ["GET", "settings", async () => ({ ...await getSettings(), activeLanguages: getEnv().ACTIVE_LANGUAGES })],
  ["PUT", "settings", async ({ body }) => updateSettings(await body())],

  ["GET", "catalog", async () => getAdminCatalog()],
  ["POST", "categories", async ({ body }) => saveCategory(null, await body())],
  ["PUT", "categories/:id", async ({ params, body }) => saveCategory(requireId(params.id), await body())],
  ["DELETE", "categories/:id", async ({ params }) => deleteCategory(requireId(params.id))],
  ["POST", "services", async ({ body }) => saveService(null, await body())],
  ["GET", "services/:id/deactivation-impact", async ({ params }) => getServiceDeactivationImpact(requireId(params.id))],
  ["PUT", "services/:id", async ({ params, body }) => saveService(requireId(params.id), await body())],
  ["DELETE", "services/:id", async ({ params }) => ({ result: await deleteService(requireId(params.id)) })],
  ["POST", "masters", async ({ body }) => saveMaster(null, await body())],
  ["PUT", "masters/:id", async ({ params, body }) => saveMaster(requireId(params.id), await body())],
  ["DELETE", "masters/:id", async ({ params }) => ({ result: await deleteMaster(requireId(params.id)) })],
  ["POST", "masters/:id/invite", async ({ params }) => createMasterInvite(requireId(params.id))],
  ["POST", "masters/:id/unlink", async ({ params }) => unlinkMaster(requireId(params.id))],
  ["GET", "masters/:id/schedule", async ({ params }) => getSchedule(requireId(params.id))],
  ["PUT", "masters/:id/schedule", async ({ params, body }) => saveSchedule(requireId(params.id), await body())],

  ["GET", "admins", async () => listAdmins()],
  [
    "POST",
    "admins",
    async ({ actor, body }) => {
      const { telegramId } = z.object({ telegramId: z.number().int().positive() }).parse(await body());
      await addAdmin(telegramId, actor.telegramId);
      return listAdmins();
    },
  ],
  [
    "DELETE",
    "admins/:id",
    async ({ actor, params }) => {
      await removeAdmin(requireId(params.id), actor.telegramId);
      return listAdmins();
    },
  ],

  [
    "GET",
    "bookings",
    async ({ query }) =>
      listBookings({
        from: query.get("from") || undefined,
        to: query.get("to") || undefined,
        masterId: num(query.get("masterId")),
        status: query.get("status") || undefined,
        q: query.get("q") || undefined,
        clientId: num(query.get("clientId")),
        order: query.get("order") === "desc" ? "desc" : "asc",
        limit: num(query.get("limit")) ?? 100,
        offset: num(query.get("offset")) ?? 0,
      }),
  ],
  [
    "POST",
    "bookings",
    async ({ body }) => {
      const b = await createManualBooking(manualSchema.parse(await body()));
      return { id: b.id, status: b.status };
    },
  ],
  [
    "POST",
    "bookings/:id/status",
    async ({ actor, params, body }) => {
      const { action } = statusSchema.parse(await body());
      const b = await setBookingStatus({ isAdmin: true, masterId: actor.masterId }, requireId(params.id), action);
      return { id: b.id, status: b.status };
    },
  ],

  [
    "GET",
    "clients",
    async ({ query }) =>
      listClients({
        q: query.get("q") || undefined,
        tag: query.get("tag") || undefined,
        blacklisted: query.get("blacklisted") ? query.get("blacklisted") === "1" : undefined,
        limit: num(query.get("limit")) ?? 100,
        offset: num(query.get("offset")) ?? 0,
      }),
  ],
  ["GET", "clients/tags", async () => allTags()],
  ["GET", "clients/:id", async ({ params }) => getClient(requireId(params.id))],
  ["PUT", "clients/:id", async ({ params, body }) => updateClient(requireId(params.id), await body())],

  ["GET", "broadcasts", async () => listBroadcasts()],
  [
    "POST",
    "broadcasts/preview",
    async ({ body }) => ({ audience: await countAudience(z.object({ segment: segmentSchema }).parse(await body()).segment) }),
  ],
  ["POST", "broadcasts", async ({ actor, body }) => createBroadcast(broadcastSchema.parse(await body()), actor.telegramId)],

  [
    "POST",
    "export/link",
    async ({ actor, body }) => {
      const input = exportSchema.parse(await body());
      const params: Record<string, string> = { lang: actor.language };
      for (const k of ["from", "to", "status"] as const) if (input[k]) params[k] = input[k]!;
      if (input.masterId) params.masterId = String(input.masterId);
      return { url: signDownloadUrl(input.kind, params, 600) };
    },
  ],
];

export const { GET, POST, PUT, PATCH, DELETE } = createApi(routes, (actor) => {
  if (!actor.isAdmin) throw new AppError("FORBIDDEN", 403, "admin only");
});
