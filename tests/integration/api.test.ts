import { DateTime } from "luxon";
import ExcelJS from "exceljs";
import { Readable } from "node:stream";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { signInitData } from "@/server/lib/telegram-auth";
import { seedFixture, setupTestDb } from "../helpers/test-db";

let env: Awaited<ReturnType<typeof setupTestDb>>;
let fx: Awaited<ReturnType<typeof seedFixture>>;
const BOT = "123456:TEST_TOKEN";

type Handler = (req: Request, ctx: { params: Promise<{ path: string[] }> }) => Promise<Response>;
let client: Record<string, Handler>;
let master: Record<string, Handler>;
let admin: Record<string, Handler>;
let tickRoute: { POST: (r: Request) => Promise<Response> };

beforeAll(async () => {
  env = await setupTestDb();
  process.env.ADMIN_IDS = "900";
  process.env.DEV_AUTH = "false";
  fx = await seedFixture();
  client = (await import("@/app/api/client/[...path]/route")) as unknown as Record<string, Handler>;
  master = (await import("@/app/api/master/[...path]/route")) as unknown as Record<string, Handler>;
  admin = (await import("@/app/api/admin/[...path]/route")) as unknown as Record<string, Handler>;
  tickRoute = (await import("@/app/api/cron/tick/route")) as unknown as typeof tickRoute;
});
afterAll(async () => {
  await env.teardown();
});

function init(id: number, authDate = Math.floor(Date.now() / 1000)) {
  return signInitData({ auth_date: String(authDate), user: JSON.stringify({ id, first_name: `U${id}`, language_code: "en" }) }, BOT);
}

async function call(h: Record<string, Handler>, method: string, path: string, auth: string | null, body?: unknown) {
  const [p, query] = path.split("?");
  const req = new Request(`http://localhost/api/x/${p}${query ? `?${query}` : ""}`, {
    method,
    headers: { "content-type": "application/json", ...(auth ? { authorization: auth } : {}) },
    body: body === undefined ? undefined : JSON.stringify(body),
  });
  const res = await h[method](req, { params: Promise.resolve({ path: p.split("/") }) });
  return { status: res.status, json: (await res.json()) as { ok: boolean; data?: any; error?: { code: string } } };
}

const slotStart = () =>
  DateTime.now().setZone("Europe/Moscow").plus({ days: 3 }).set({ hour: 12, minute: 0, second: 0, millisecond: 0 }).toUTC().toISO()!;

describe("authentication", () => {
  it("rejects missing, forged, expired and dev credentials", async () => {
    expect((await call(client, "GET", "catalog", null)).status).toBe(401);
    expect((await call(client, "GET", "catalog", "tma garbage")).status).toBe(401);
    const forged = init(1).replace(/hash=[0-9a-f]+/, "hash=" + "0".repeat(64));
    expect((await call(client, "GET", "catalog", `tma ${forged}`)).status).toBe(401);
    const old = init(1, Math.floor(Date.now() / 1000) - 25 * 3600);
    expect((await call(client, "GET", "catalog", `tma ${old}`)).status).toBe(401);
    expect((await call(client, "GET", "catalog", "dev 900")).status).toBe(401); // DEV_AUTH is off
  });
  it("accepts a valid signature", async () => {
    const r = await call(client, "GET", "catalog", `tma ${init(555)}`);
    expect(r.status).toBe(200);
    expect(r.json.data.services.length).toBe(2);
    expect((await call(client, "GET", "me", `tma ${init(555)}`)).json.data.profile.language).toBe("en"); // language from Telegram
  });
});

describe("localized catalog data", () => {
  it("saves localized service and category fields and returns them in the client catalog", async () => {
    const category = await call(admin, "POST", "categories", `tma ${init(900)}`, {
      name: "Основная категория",
      nameRu: "Категорія RU",
      nameEn: "Category EN",
      nameUk: "Категорія UK",
    });
    expect(category.status).toBe(200);

    const created = await call(admin, "POST", "services", `tma ${init(900)}`, {
      categoryId: category.json.data.id,
      name: "Localized service",
      nameRu: "Назва RU",
      nameEn: "Localized service",
      nameUk: "Назва UK",
      description: "Основное описание",
      descriptionRu: "Опис RU",
      descriptionEn: "English description",
      descriptionUk: "Український опис",
      durationMin: 30,
      price: 500,
      active: true,
    });
    expect(created.status).toBe(200);

    const catalog = await call(client, "GET", "catalog", `tma ${init(901)}`);
    const service = catalog.json.data.services.find((item: { id: number }) => item.id === created.json.data.id);
    const listedCategory = catalog.json.data.categories.find((item: { id: number }) => item.id === category.json.data.id);
    expect(listedCategory).toMatchObject({ nameRu: "Категорія RU", nameEn: "Category EN", nameUk: "Категорія UK" });
    expect(service).toMatchObject({
      nameRu: "Назва RU",
      nameEn: "Localized service",
      nameUk: "Назва UK",
      description: "Основное описание",
      descriptionRu: "Опис RU",
      descriptionEn: "English description",
      descriptionUk: "Український опис",
    });
  });
});

describe("booking via API", () => {
  it("returns calendar links only to the booking owner", async () => {
    const owner = `tma ${init(590)}`;
    const start = DateTime.fromISO(slotStart()).plus({ hours: 4 }).toISO()!;
    const booking = await call(client, "POST", "bookings", owner, {
      serviceIds: [fx.services[0].id],
      masterId: fx.masters[0].id,
      startAt: start,
      name: "Calendar test",
      phone: "+79991112233",
    });
    expect(booking.status).toBe(200);
    expect(booking.json.data.status).toBe("confirmed");

    const { db } = await import("@/db");
    const { sql } = await import("drizzle-orm");
    await db.execute(sql`update bookings set status = 'completed' where id = ${booking.json.data.id}`);
    const clients = await call(admin, "GET", "clients?q=U590", `tma ${init(900)}`);
    expect(clients.status).toBe(200);
    const listedClient = clients.json.data.find((row: { telegramId: number }) => row.telegramId === 590);
    expect(listedClient).toMatchObject({ visits: 1, total: 1, spent: 1000, lastVisit: new Date(start).toISOString() });

    const links = await call(client, "GET", `bookings/${booking.json.data.id}/calendar-links`, owner);
    expect(links.status).toBe(200);
    const google = new URL(links.json.data.googleUrl);
    expect(google.hostname).toBe("calendar.google.com");
    expect(google.searchParams.get("action")).toBe("TEMPLATE");
    expect(google.searchParams.get("dates")).toContain("Z/");
    expect(links.json.data.icsUrl).toContain("/api/dl/ics?");

    const anotherClient = await call(client, "GET", `bookings/${booking.json.data.id}/calendar-links`, `tma ${init(591)}`);
    expect(anotherClient.status).toBe(404);
  });

  it("generates Ukrainian ICS text and an Excel export with Ukrainian headers", async () => {
    const owner = `tma ${init(592)}`;
    const start = DateTime.fromISO(slotStart()).plus({ hours: 3 }).toISO()!;
    const booking = await call(client, "POST", "bookings", owner, {
      serviceIds: [fx.services[0].id],
      masterId: fx.masters[1].id,
      startAt: start,
      name: "Localization test",
      phone: "+79991112233",
    });
    expect(booking.status).toBe(200);

    const { buildBookingIcs } = await import("@/server/services/calendar.service");
    const ics = await buildBookingIcs(booking.json.data.id, "uk");
    expect(ics).toContain("DTSTART:");
    expect(ics).toContain("DESCRIPTION:Майстер:");

    const { bookingsWorkbook } = await import("@/server/services/export.service");
    const workbook = new ExcelJS.Workbook();
    await workbook.xlsx.read(Readable.from([await bookingsWorkbook({}, "uk")]));
    const sheet = workbook.getWorksheet("Записи");
    expect(sheet).toBeDefined();
    expect(sheet!.getRow(1).getCell(2).value).toBe("Дата");
    expect(sheet!.getRow(1).getCell(10).value).toBe("Сума");
    const bookingRow = sheet!.getRows(2, sheet!.rowCount - 1)?.find((row) => row.getCell(1).value === booking.json.data.id);
    expect(bookingRow?.getCell(2).value).toMatch(/^\d{4}-\d{2}-\d{2}$/);
    expect(typeof bookingRow?.getCell(10).value).toBe("number");
  });

  it("uses Telegram Ukrainian only when enabled and validates the business default", async () => {
    const previousLanguages = process.env.ACTIVE_LANGUAGES;
    const { resetEnvCache } = await import("@/server/env");
    const { upsertTelegramUser } = await import("@/server/services/auth.service");
    try {
      process.env.ACTIVE_LANGUAGES = "uk,en";
      resetEnvCache();
      const { updateSettings } = await import("@/server/services/settings.service");
      await updateSettings({ defaultLanguage: "en" });

      const enabledUser = await upsertTelegramUser({ id: 920001, first_name: "Ukrainian", language_code: "uk" });
      expect(enabledUser.language).toBe("uk");

      process.env.ACTIVE_LANGUAGES = "en";
      resetEnvCache();
      const fallbackUser = await upsertTelegramUser({ id: 920002, first_name: "Fallback", language_code: "uk" });
      expect(fallbackUser.language).toBe("en");
      const normalizedExistingUser = await upsertTelegramUser({ id: 920001, first_name: "Ukrainian", language_code: "uk" });
      expect(normalizedExistingUser.language).toBe("en");

      const invalidDefault = await call(admin, "PUT", "settings", `tma ${init(900)}`, { defaultLanguage: "uk" });
      expect(invalidDefault.status).toBe(400);
    } finally {
      if (previousLanguages === undefined) delete process.env.ACTIVE_LANGUAGES;
      else process.env.ACTIVE_LANGUAGES = previousLanguages;
      resetEnvCache();
    }
  });

  it("ignores user ids sent in the body — the booking belongs to the signed-in user", async () => {
    const start = DateTime.fromISO(slotStart()).plus({ hours: 2 }).toISO()!;
    const r = await call(client, "POST", "bookings", `tma ${init(601)}`, {
      serviceIds: [fx.services[0].id], masterId: fx.masters[0].id, startAt: start, name: "Me", phone: "+79991112233",
      userId: 602, clientId: 1, telegramId: 602,
    });
    expect(r.status).toBe(200);
    const { db } = await import("@/db");
    const { bookings, users } = await import("@/db/schema");
    const { eq } = await import("drizzle-orm");
    const [b] = await db.select().from(bookings).where(eq(bookings.id, r.json.data.id));
    const [u] = await db.select().from(users).where(eq(users.id, b.clientId));
    expect(u.telegramId).toBe(601);
  });

  it("20 parallel HTTP requests for one slot: one 200, nineteen SLOT_TAKEN", async () => {
    const start = DateTime.fromISO(slotStart()).plus({ days: 1 }).toISO()!;
    const results = await Promise.all(
      Array.from({ length: 20 }, (_, i) =>
        call(client, "POST", "bookings", `tma ${init(700 + i)}`, { serviceIds: [fx.services[0].id], masterId: fx.masters[1].id, startAt: start, name: `N${i}`, phone: "+79990000000" }),
      ),
    );
    expect(results.filter((r) => r.status === 200)).toHaveLength(1);
    const lost = results.filter((r) => r.status !== 200);
    expect(lost).toHaveLength(19);
    for (const l of lost) expect(l.json.error?.code).toBe("SLOT_TAKEN");
  });

  it("validates input", async () => {
    const r = await call(client, "POST", "bookings", `tma ${init(801)}`, { serviceIds: [], masterId: null, startAt: "nope", name: "", phone: "1" });
    expect(r.status).toBe(400);
    expect(r.json.error?.code).toBe("VALIDATION");
  });
});

describe("roles", () => {
  it("clients cannot use admin or master APIs", async () => {
    expect((await call(admin, "GET", "dashboard", `tma ${init(555)}`)).status).toBe(403);
    expect((await call(master, "GET", "bookings", `tma ${init(555)}`)).status).toBe(403);
  });

  it("admin (ADMIN_IDS) can read everything and appoint another admin", async () => {
    const a = `tma ${init(900)}`;
    expect((await call(admin, "GET", "dashboard", a)).status).toBe(200);
    expect((await call(admin, "GET", "bookings?limit=100", a)).json.data.total).toBeGreaterThan(1);
    expect((await call(admin, "POST", "admins", a, { telegramId: 901 })).status).toBe(200);
    expect((await call(admin, "GET", "dashboard", `tma ${init(901)}`)).status).toBe(200);
    expect((await call(admin, "DELETE", "admins/900", `tma ${init(901)}`)).status).toBe(403); // ADMIN_IDS are not removable
    expect((await call(admin, "DELETE", "admins/901", a)).status).toBe(200);
    expect((await call(admin, "GET", "dashboard", `tma ${init(901)}`)).status).toBe(403);
  });

  it("master sees only own bookings and cannot touch a colleague's", async () => {
    const m = `tma ${init(111)}`; // Anna (masters[0]) is linked to Telegram 111 in the fixture
    const mine = await call(master, "GET", "bookings", m);
    expect(mine.status).toBe(200);
    expect(mine.json.data.rows.length).toBeGreaterThan(0);
    for (const b of mine.json.data.rows) expect(b.masterId).toBe(fx.masters[0].id);

    const all = await call(admin, "GET", "bookings?limit=100", `tma ${init(900)}`);
    const colleague = all.json.data.rows.find((b: { masterId: number }) => b.masterId === fx.masters[1].id);
    const r = await call(master, "POST", `bookings/${colleague.id}/status`, m, { action: "confirm" });
    expect(r.status).toBe(403);
    // master has no 'cancel' action at all
    expect((await call(master, "POST", `bookings/${mine.json.data.rows[0].id}/status`, m, { action: "cancel" })).status).toBe(400);
    // master cannot edit a colleague's schedule: the endpoint only ever uses his own id
    const sch = await call(master, "GET", "schedule", m);
    expect(sch.status).toBe(200);
    expect(sch.json.data.rules.length).toBe(7);
  });
});

describe("cron endpoint", () => {
  const post = (headers: Record<string, string>) => tickRoute.POST(new Request("http://localhost/api/cron/tick", { method: "POST", headers }));
  it("requires the secret", async () => {
    expect((await post({})).status).toBe(401);
    expect((await post({ "x-cron-secret": "wrong-secret-0123456789" })).status).toBe(401);
    expect((await post({ "x-cron-secret": "test-cron-secret-0123456789" })).status).toBe(200);
  });
});

describe("archived services", () => {
  it("keeps used services archived and allows restoring them", async () => {
    const adminAuth = `tma ${init(900)}`;
    const service = fx.services[0];
    const archived = await call(admin, "DELETE", `services/${service.id}`, adminAuth);
    expect(archived.status).toBe(200);
    expect(archived.json.data.result).toBe("deactivated");

    const catalog = await call(admin, "GET", "catalog", adminAuth);
    expect(catalog.json.data.services.find((item: { id: number }) => item.id === service.id).active).toBe(false);

    const restored = await call(admin, "PUT", `services/${service.id}`, adminAuth, {
      categoryId: service.categoryId,
      name: service.name,
      nameEn: service.nameEn,
      description: service.description,
      durationMin: service.durationMin,
      price: service.price,
      active: true,
      sortOrder: service.sortOrder,
    });
    expect(restored.status).toBe(200);
    const restoredCatalog = await call(admin, "GET", "catalog", adminAuth);
    expect(restoredCatalog.json.data.services.find((item: { id: number }) => item.id === service.id).active).toBe(true);
  });
});
