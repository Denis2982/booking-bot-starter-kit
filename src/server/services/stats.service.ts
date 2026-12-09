import { DateTime } from "luxon";
import { sql } from "drizzle-orm";
import { db } from "@/db";
import { getSettings } from "./settings.service";

export async function getDashboard(now: Date = new Date()) {
  const s = await getSettings();
  const zone = s.timezone;
  const local = DateTime.fromJSDate(now, { zone });
  const dayStart = local.startOf("day");
  const tomorrow = dayStart.plus({ days: 1 }).startOf("day");
  const week = dayStart.plus({ days: 7 }).startOf("day");
  const back30 = dayStart.minus({ days: 30 });
  const back14 = dayStart.minus({ days: 13 });
  const fwd7 = dayStart.plus({ days: 8 }).startOf("day");
  const d = (x: DateTime) => x.toJSDate();

  const one = async <T extends Record<string, unknown>>(q: ReturnType<typeof sql>) => (await db.execute<T>(q)).rows[0];

  const [today, upcoming, pending, month, newClients, top, byMaster, daily] = await Promise.all([
    one<{ n: number }>(sql`select count(*)::int n from bookings where status in ('pending','confirmed','completed','no_show') and start_at >= ${d(dayStart)} and start_at < ${d(tomorrow)}`),
    one<{ n: number }>(sql`select count(*)::int n from bookings where status in ('pending','confirmed') and start_at >= ${now} and start_at < ${d(week)}`),
    one<{ n: number }>(sql`select count(*)::int n from bookings where status = 'pending' and start_at > ${now}`),
    one<{ total: number; completed: number; no_show: number; cancelled: number; revenue: number }>(sql`
      select count(*)::int total,
        count(*) filter (where status = 'completed')::int completed,
        count(*) filter (where status = 'no_show')::int no_show,
        count(*) filter (where status in ('cancelled','declined'))::int cancelled,
        coalesce(sum(total_price) filter (where status = 'completed'), 0)::int revenue
      from bookings where start_at >= ${d(back30)} and start_at < ${d(tomorrow)}`),
    one<{ n: number }>(sql`select count(*)::int n from users where created_at >= ${d(back30)} and telegram_id is not null`),
    db.execute<{ name: string; n: number; revenue: number }>(sql`
      select i.name, count(*)::int n, coalesce(sum(i.price),0)::int revenue
      from booking_items i join bookings b on b.id = i.booking_id
      where b.status in ('confirmed','completed') and b.start_at >= ${d(back30)} group by i.name order by n desc limit 5`),
    db.execute<{ name: string; n: number; revenue: number }>(sql`
      select m.name, count(*)::int n, coalesce(sum(b.total_price) filter (where b.status = 'completed'),0)::int revenue
      from bookings b join masters m on m.id = b.master_id
      where b.status in ('confirmed','completed') and b.start_at >= ${d(back30)} group by m.name order by n desc`),
    db.execute<{ day: string; n: number }>(sql`
      select to_char(start_at at time zone ${zone}, 'YYYY-MM-DD') as day, count(*)::int n
      from bookings where status in ('pending','confirmed','completed') and start_at >= ${d(back14)} and start_at < ${d(fwd7)}
      group by 1 order by 1`),
  ]);

  const dailyMap = new Map(daily.rows.map((r) => [r.day, r.n]));
  const series: { day: string; n: number }[] = [];
  for (let x = back14; x < fwd7; x = x.plus({ days: 1 })) series.push({ day: x.toISODate()!, n: dailyMap.get(x.toISODate()!) ?? 0 });

  const attended = month.completed + month.no_show;
  return {
    today: today.n,
    upcoming7d: upcoming.n,
    pending: pending.n,
    last30: {
      bookings: month.total,
      completed: month.completed,
      noShow: month.no_show,
      cancelled: month.cancelled,
      revenue: month.revenue,
      noShowRate: attended ? Math.round((month.no_show / attended) * 100) : 0,
      newClients: newClients.n,
    },
    currency: s.currency,
    topServices: top.rows,
    byMaster: byMaster.rows,
    series,
  };
}
