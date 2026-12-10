import ExcelJS from "exceljs";
import { DateTime } from "luxon";
import { t, type Lang, type TKey } from "@/locales";
import { listBookings, type BookingFilters } from "./booking.service";
import { listClients } from "./clients.service";
import { getSettings } from "./settings.service";

function sheet(wb: ExcelJS.Workbook, name: string, headers: string[], widths: number[]) {
  const ws = wb.addWorksheet(name);
  ws.columns = headers.map((h, i) => ({ header: h, width: widths[i] ?? 16 }));
  ws.getRow(1).font = { bold: true };
  ws.views = [{ state: "frozen", ySplit: 1 }];
  return ws;
}

export async function bookingsWorkbook(filters: BookingFilters, lang: Lang): Promise<Buffer> {
  const s = await getSettings();
  const zone = s.timezone;
  const tt = (k: TKey) => t(lang, k);
  const wb = new ExcelJS.Workbook();
  const ws = sheet(
    wb,
    tt("export.bookings"),
    ["export.id", "export.date", "export.time", "export.end", "export.master", "export.client", "export.phone", "export.services", "export.duration", "export.price", "export.status", "export.source", "export.comment"].map((k) => tt(k as TKey)),
    [7, 12, 8, 8, 18, 22, 18, 36, 10, 10, 14, 10, 40],
  );
  let offset = 0;
  for (;;) {
    const { rows } = await listBookings({ ...filters, limit: 500, offset });
    for (const b of rows) {
      const st = DateTime.fromISO(b.startAt, { zone });
      const en = DateTime.fromISO(b.endAt, { zone });
      ws.addRow([
        b.id,
        st.toFormat("yyyy-MM-dd"),
        st.toFormat("HH:mm"),
        en.toFormat("HH:mm"),
        b.masterName,
        b.clientName,
        b.clientPhone,
        b.items.map((i) => (lang === "ru" ? i.nameRu : lang === "en" ? i.nameEn : i.nameUk)?.trim() || i.name).join(", "),
        b.totalDurationMin,
        b.totalPrice,
        tt(`status.${b.status}` as TKey),
        b.source,
        b.comment,
      ]);
    }
    if (rows.length < 500) break;
    offset += 500;
  }
  return Buffer.from(await wb.xlsx.writeBuffer());
}

export async function clientsWorkbook(lang: Lang): Promise<Buffer> {
  const s = await getSettings();
  const tt = (k: TKey) => t(lang, k);
  const wb = new ExcelJS.Workbook();
  const ws = sheet(
    wb,
    tt("export.clients"),
    ["export.id", "export.name", "export.username", "export.phone", "export.visits", "export.noShows", "export.spent", "export.lastVisit", "export.tags", "export.notes", "export.blacklisted"].map((k) => tt(k as TKey)),
    [7, 24, 18, 18, 8, 10, 12, 18, 24, 40, 12],
  );
  let offset = 0;
  for (;;) {
    const rows = await listClients({ limit: 500, offset });
    for (const c of rows) {
      ws.addRow([
        c.id,
        `${c.firstName} ${c.lastName}`.trim(),
        c.username ? `@${c.username}` : "",
        c.phone ?? "",
        c.visits,
        c.noShows,
        c.spent,
        c.lastVisit ? DateTime.fromJSDate(new Date(c.lastVisit), { zone: s.timezone }).toFormat("yyyy-MM-dd HH:mm") : "",
        c.tags.join(", "),
        c.notes,
        c.blacklisted ? tt("app.yes") : "",
      ]);
    }
    if (rows.length < 500) break;
    offset += 500;
  }
  return Buffer.from(await wb.xlsx.writeBuffer());
}
