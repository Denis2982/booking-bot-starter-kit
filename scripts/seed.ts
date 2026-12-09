/**
 * Demo data: a barbershop with 3 masters, services, clients and ~3 weeks of bookings.
 *   npm run seed                       (local, reads .env)
 *   docker compose run --rm app npx tsx scripts/seed.ts
 * Refuses to touch a non-empty database unless --reset is passed (which WIPES all business data).
 */
import { DateTime } from "luxon";
import { sql } from "drizzle-orm";
import { db, pool } from "@/db";
import * as s from "@/db/schema";
import { DEMO_IDS } from "@/server/services/auth.service";

const reset = process.argv.includes("--reset");
const TZ = "Europe/Moscow";

async function main() {
  const [existing] = await db.select({ n: sql<number>`count(*)::int` }).from(s.masters);
  if (existing.n > 0 && !reset) {
    console.log("Database already has masters. Use --reset to wipe and re-seed (destructive!).");
    return;
  }
  if (reset) {
    await db.execute(sql`truncate table outbox, broadcasts, booking_items, bookings, schedule_days_off, schedule_time_off, schedule_rules, master_services, services, categories, masters, users, admins restart identity cascade`);
  }

  await db
    .insert(s.settings)
    .values({ id: 1, businessName: "Barbershop «Борода»", businessAddress: "ул. Тверская, 10, Москва", businessPhone: "+7 495 000-00-00", timezone: TZ, slotStepMin: 30, bufferMin: 10, minNoticeMin: 60, maxAdvanceDays: 30, cancelBeforeHours: 12, confirmationMode: "auto", maxActiveBookings: 3, currency: "₽" })
    .onConflictDoUpdate({ target: s.settings.id, set: { businessName: "Barbershop «Борода»", businessAddress: "ул. Тверская, 10, Москва", businessPhone: "+7 495 000-00-00", timezone: TZ, bufferMin: 10, cancelBeforeHours: 12 } });

  const cats = await db.insert(s.categories).values([
    { name: "Стрижки", nameEn: "Haircuts", sortOrder: 1 },
    { name: "Борода", nameEn: "Beard", sortOrder: 2 },
    { name: "Комплексы", nameEn: "Combos", sortOrder: 3 },
  ]).returning();
  const svc = await db.insert(s.services).values([
    { categoryId: cats[0].id, name: "Мужская стрижка", nameEn: "Men's haircut", durationMin: 60, price: 2000, sortOrder: 1 },
    { categoryId: cats[0].id, name: "Стрижка машинкой", nameEn: "Clipper cut", durationMin: 30, price: 1200, sortOrder: 2 },
    { categoryId: cats[0].id, name: "Детская стрижка", nameEn: "Kids haircut", durationMin: 30, price: 1300, sortOrder: 3 },
    { categoryId: cats[1].id, name: "Оформление бороды", nameEn: "Beard trim", durationMin: 30, price: 1100, sortOrder: 1 },
    { categoryId: cats[1].id, name: "Королевское бритьё", nameEn: "Royal shave", durationMin: 45, price: 1800, sortOrder: 2 },
    { categoryId: cats[2].id, name: "Стрижка + борода", nameEn: "Haircut + beard", durationMin: 90, price: 2900, sortOrder: 1 },
  ]).returning();

  const ms = await db.insert(s.masters).values([
    { name: "Артём", bio: "Топ-барбер, 8 лет опыта", sortOrder: 1, telegramId: process.env.DEMO_MODE === "true" ? DEMO_IDS.master : null },
    { name: "Игорь", bio: "Классические стрижки и бритьё", sortOrder: 2 },
    { name: "Мария", bio: "Детские и женские стрижки", sortOrder: 3 },
  ]).returning();
  for (const m of ms) {
    const offered = m.name === "Мария" ? svc.slice(0, 3) : svc;
    await db.insert(s.masterServices).values(offered.map((x) => ({ masterId: m.id, serviceId: x.id })));
    const days = m.name === "Игорь" ? [2, 3, 4, 5, 6, 7] : [1, 2, 3, 4, 5, 6];
    await db.insert(s.scheduleRules).values(
      days.flatMap((weekday) => [
        { masterId: m.id, weekday, kind: "work", startTime: "10:00", endTime: "20:00" },
        { masterId: m.id, weekday, kind: "break", startTime: "14:00", endTime: "15:00" },
      ]),
    );
  }
  // one vacation in the future for the 3rd master
  await db.insert(s.scheduleTimeOff).values({ masterId: ms[2].id, dateFrom: DateTime.now().setZone(TZ).plus({ days: 20 }).toISODate()!, dateTo: DateTime.now().setZone(TZ).plus({ days: 26 }).toISODate()!, note: "Отпуск" });

  const names = ["Алексей", "Дмитрий", "Сергей", "Иван", "Максим", "Николай", "Павел", "Андрей", "Егор", "Кирилл", "Роман", "Олег", "Виктор", "Антон", "Степан", "Михаил", "Владимир", "Георгий", "Тимур", "Руслан", "Денис", "Артур", "Борис", "Глеб", "Фёдор"];
  const clients = await db.insert(s.users).values(
    names.map((n, i) => ({ firstName: n, phone: `+7900${String(1000000 + i * 7919).slice(0, 7)}`, language: "ru", tags: i % 5 === 0 ? ["vip"] : i % 7 === 0 ? ["постоянный"] : [], notes: i % 6 === 0 ? "Предпочитает короткую стрижку" : "" })),
  ).returning();
  if (process.env.DEMO_MODE === "true") {
    await db.insert(s.users).values({ telegramId: DEMO_IDS.client, firstName: "Демо Клиент", language: "ru" }).onConflictDoNothing();
  }

  // Bookings: 21 days back, 10 days forward; slots never overlap per master
  const starts = [10, 11.5, 13, 15, 16.5, 18];
  let n = 0;
  const now = DateTime.now().setZone(TZ);
  for (let d = -21; d <= 10; d++) {
    const day = now.plus({ days: d }).startOf("day");
    for (const m of ms) {
      const works = m.name === "Игорь" ? day.weekday !== 1 : day.weekday !== 7;
      if (!works) continue;
      const offered = m.name === "Мария" ? svc.slice(0, 3) : svc;
      let busyUntil = 0; // keep seeded bookings non-overlapping (buffer included)
      for (let i = 0; i < starts.length; i++) {
        if ((d * 7 + m.id * 3 + i * 5) % 3 === 0) continue; // leave gaps
        const h = starts[i];
        const service = offered[(d + 40 + i + m.id) % offered.length];
        const start = day.plus({ hours: Math.floor(h), minutes: (h % 1) * 60 });
        const end = start.plus({ minutes: service.durationMin });
        const breakStart = day.plus({ hours: 14 });
        const breakEnd = day.plus({ hours: 15 });
        if (end > day.plus({ hours: 20 }) || (start < breakEnd && end > breakStart) || start.toMillis() < busyUntil) continue;
        busyUntil = end.plus({ minutes: 10 }).toMillis();
        const client = clients[(d + 50 + i * 3 + m.id) % clients.length];
        const past = end < now;
        const roll = (d * 13 + i * 7 + m.id) % 10;
        const status = past ? (roll === 0 ? "no_show" : roll === 1 ? "cancelled" : "completed") : roll === 0 ? "pending" : "confirmed";
        const [b] = await db.insert(s.bookings).values({
          masterId: m.id, clientId: client.id, startAt: start.toJSDate(), endAt: end.toJSDate(), blockedUntil: end.plus({ minutes: 10 }).toJSDate(),
          status, clientName: client.firstName, clientPhone: client.phone ?? "", totalPrice: service.price, totalDurationMin: service.durationMin,
          source: i % 4 === 0 ? "admin" : "client", bookedAt: start.minus({ days: 2 }).toJSDate(), confirmedAt: status === "pending" ? null : start.minus({ days: 2 }).toJSDate(),
          reminder24QueuedAt: past ? start.minus({ days: 1 }).toJSDate() : null, reminder2QueuedAt: past ? start.minus({ hours: 2 }).toJSDate() : null,
          cancelledBy: status === "cancelled" ? "client" : null,
        }).returning();
        await db.insert(s.bookingItems).values({ bookingId: b.id, serviceId: service.id, name: service.name, nameEn: service.nameEn, durationMin: service.durationMin, price: service.price });
        n++;
      }
    }
  }
  console.log(`Seeded: ${ms.length} masters, ${svc.length} services, ${clients.length} clients, ${n} bookings.`);
  if (process.env.DEMO_MODE === "true") console.log("DEMO_MODE: open the app with ?as=client | ?as=master | ?as=admin");
}

main()
  .catch((e) => {
    console.error(e);
    process.exitCode = 1;
  })
  .finally(() => pool.end());
