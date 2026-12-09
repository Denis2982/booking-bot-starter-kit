import { errorResponse } from "@/server/http/handler";
import { AppError } from "@/server/errors";
import { verifyDownloadUrl } from "@/server/lib/signed-url";
import { buildBookingIcs } from "@/server/services/calendar.service";
import { bookingsWorkbook, clientsWorkbook } from "@/server/services/export.service";
import { isLang, type Lang } from "@/locales";

export const dynamic = "force-dynamic";

const XLSX = "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet";

/** Signed, short-lived download links (.ics for clients, .xlsx for admins). The signature replaces headers, so a WebView can open it. */
export async function GET(req: Request, ctx: { params: Promise<{ kind: string }> }) {
  try {
    const { kind } = await ctx.params;
    const p = verifyDownloadUrl(kind, new URL(req.url).searchParams);
    const lang: Lang = isLang(p.lang) ? p.lang : "ru";
    const stamp = new Date().toISOString().slice(0, 10);

    if (kind === "ics") {
      const body = await buildBookingIcs(Number(p.id), lang);
      return new Response(body, {
        headers: { "Content-Type": "text/calendar; charset=utf-8", "Content-Disposition": `attachment; filename="booking-${Number(p.id)}.ics"` },
      });
    }
    if (kind === "bookings") {
      const buf = await bookingsWorkbook({ from: p.from, to: p.to, status: p.status, masterId: p.masterId ? Number(p.masterId) : undefined }, lang);
      return new Response(new Uint8Array(buf), { headers: { "Content-Type": XLSX, "Content-Disposition": `attachment; filename="bookings-${stamp}.xlsx"` } });
    }
    if (kind === "clients") {
      const buf = await clientsWorkbook(lang);
      return new Response(new Uint8Array(buf), { headers: { "Content-Type": XLSX, "Content-Disposition": `attachment; filename="clients-${stamp}.xlsx"` } });
    }
    throw new AppError("NOT_FOUND", 404);
  } catch (e) {
    return errorResponse(e);
  }
}
