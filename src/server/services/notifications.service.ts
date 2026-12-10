import { Api, GrammyError } from "grammy";
import type { InlineKeyboardButton } from "grammy/types";
import { DateTime } from "luxon";
import { eq, inArray, sql } from "drizzle-orm";
import { db } from "@/db";
import { bookingItems, bookings, masters, outbox, users } from "@/db/schema";
import { getEnv } from "@/server/env";
import { seq } from "@/server/lib/seq";
import { t, type Lang } from "@/locales";
import { listAdminTelegramIds } from "./auth.service";
import { getSettings, type Executor } from "./settings.service";

/* ───────────── transport (swappable in tests) ───────────── */

export type Button = InlineKeyboardButton;
export interface OutgoingMessage {
  chatId: number;
  text: string;
  buttons?: Button[][] | null;
}
export type Transport = (msg: OutgoingMessage) => Promise<void>;

export class TransportError extends Error {
  constructor(
    message: string,
    public readonly kind: "blocked" | "rate" | "other",
    public readonly retryAfterSec?: number,
  ) {
    super(message);
  }
}

let customTransport: Transport | null = null;
export function setTransport(tr: Transport | null) {
  customTransport = tr;
}

let api: Api | null = null;
export function getApi(): Api {
  if (!api) api = new Api(getEnv().BOT_TOKEN);
  return api;
}

const defaultTransport: Transport = async ({ chatId, text, buttons }) => {
  if (!getEnv().BOT_TOKEN) {
    console.log(`[outbox] BOT_TOKEN not set, message to ${chatId} skipped:\n${text}`);
    return;
  }
  try {
    await getApi().sendMessage(chatId, text, {
      parse_mode: "HTML",
      link_preview_options: { is_disabled: true },
      reply_markup: buttons && buttons.length ? { inline_keyboard: buttons } : undefined,
    });
  } catch (e) {
    if (e instanceof GrammyError) {
      if (e.error_code === 403) throw new TransportError(e.description, "blocked");
      if (e.error_code === 429) throw new TransportError(e.description, "rate", e.parameters?.retry_after ?? 5);
      if (e.error_code === 400 && /chat not found/i.test(e.description)) throw new TransportError(e.description, "blocked");
    }
    throw new TransportError(e instanceof Error ? e.message : String(e), "other");
  }
};

/* ───────────── outbox ───────────── */

export interface EnqueueInput {
  kind: string;
  chatId: number;
  userId?: number | null;
  text: string;
  buttons?: Button[][] | null;
  dedupeKey: string;
  priority?: number;
  broadcastId?: number | null;
  runAt?: Date;
}

/** Idempotent: the same dedupeKey is stored only once, even with parallel callers. */
export async function enqueue(ex: Executor, m: EnqueueInput): Promise<boolean> {
  const rows = await ex
    .insert(outbox)
    .values({
      kind: m.kind,
      chatId: m.chatId,
      userId: m.userId ?? null,
      text: m.text,
      buttons: m.buttons ?? null,
      dedupeKey: m.dedupeKey,
      priority: m.priority ?? 0,
      broadcastId: m.broadcastId ?? null,
      runAt: m.runAt ?? new Date(),
    })
    .onConflictDoNothing({ target: outbox.dedupeKey })
    .returning({ id: outbox.id });
  return rows.length > 0;
}

type ClaimedRow = {
  id: number;
  chat_id: string;
  user_id: number | null;
  text: string;
  buttons: Button[][] | null;
  attempts: number;
};

const MAX_ATTEMPTS = 5;

/**
 * Claims up to `limit` due messages with FOR UPDATE SKIP LOCKED (so parallel workers never take the same row),
 * sends them and records the result. Rows stuck in `processing` after a crash are re-claimed once their lock expires.
 */
export async function processOutbox(opts: { limit?: number; maxPriority?: number } = {}) {
  const limit = opts.limit ?? 25;
  const maxPriority = opts.maxPriority ?? 100;
  const claimed = await db.execute<ClaimedRow>(sql`
    UPDATE outbox SET status = 'processing', locked_until = now() + interval '2 minutes', attempts = attempts + 1
    WHERE id IN (
      SELECT id FROM outbox
      WHERE ((status = 'pending' AND run_at <= now()) OR (status = 'processing' AND locked_until < now()))
        AND priority <= ${maxPriority}
      ORDER BY priority, run_at, id
      LIMIT ${limit}
      FOR UPDATE SKIP LOCKED
    )
    RETURNING id, chat_id, user_id, text, buttons, attempts`);

  const transport = customTransport ?? defaultTransport;
  const stats = { claimed: claimed.rows.length, sent: 0, failed: 0, retried: 0 };

  await Promise.all(
    claimed.rows.map(async (row) => {
      try {
        await transport({ chatId: Number(row.chat_id), text: row.text, buttons: row.buttons });
        await db.update(outbox).set({ status: "sent", sentAt: new Date(), lockedUntil: null, lastError: null }).where(eq(outbox.id, row.id));
        stats.sent++;
      } catch (e) {
        const err = e instanceof TransportError ? e : new TransportError(e instanceof Error ? e.message : String(e), "other");
        if (err.kind === "blocked") {
          await db.update(outbox).set({ status: "failed", lockedUntil: null, lastError: err.message }).where(eq(outbox.id, row.id));
          if (row.user_id) await db.update(users).set({ botBlocked: true }).where(eq(users.id, row.user_id));
          stats.failed++;
        } else if (row.attempts >= MAX_ATTEMPTS && err.kind !== "rate") {
          await db.update(outbox).set({ status: "failed", lockedUntil: null, lastError: err.message }).where(eq(outbox.id, row.id));
          stats.failed++;
        } else {
          const delaySec = err.kind === "rate" ? (err.retryAfterSec ?? 5) : row.attempts * row.attempts * 30;
          await db
            .update(outbox)
            .set({
              status: "pending",
              lockedUntil: null,
              lastError: err.message,
              runAt: new Date(Date.now() + delaySec * 1000),
              attempts: err.kind === "rate" ? Math.max(0, row.attempts - 1) : row.attempts,
            })
            .where(eq(outbox.id, row.id));
          stats.retried++;
        }
      }
    }),
  );
  return stats;
}

/** Best-effort immediate delivery of transactional messages after a request (cron remains the safety net). */
export async function kickOutbox() {
  try {
    await processOutbox({ limit: 20, maxPriority: 0 });
  } catch (e) {
    console.error("kickOutbox failed", e);
  }
}

/* ───────────── rendering ───────────── */

export const esc = (s: string) => s.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;");

export function formatWhen(date: Date, tz: string, lang: Lang): string {
  return DateTime.fromJSDate(date, { zone: tz }).setLocale(lang).toFormat("ccc, d LLLL, HH:mm");
}

type ItemRow = typeof bookingItems.$inferSelect;
export const serviceNames = (items: ItemRow[], lang: Lang) =>
  items.map((i) => (lang === "ru" ? i.nameRu : lang === "en" ? i.nameEn : i.nameUk)?.trim() || i.name).join(", ");

interface BookingView {
  b: typeof bookings.$inferSelect;
  items: ItemRow[];
  master: typeof masters.$inferSelect;
  client: typeof users.$inferSelect;
  tz: string;
  currency: string;
  address: string;
  defaultLang: Lang;
}

export async function loadBookingView(ex: Executor, bookingId: number): Promise<BookingView | null> {
  const [b] = await ex.select().from(bookings).where(eq(bookings.id, bookingId));
  if (!b) return null;
  const [items, [master], [client], s] = await seq([
    ex.select().from(bookingItems).where(eq(bookingItems.bookingId, bookingId)),
    ex.select().from(masters).where(eq(masters.id, b.masterId)),
    ex.select().from(users).where(eq(users.id, b.clientId)),
    getSettings(ex),
  ]);
  return { b, items, master, client, tz: s.timezone, currency: s.currency, address: s.businessAddress, defaultLang: s.defaultLanguage as Lang };
}

async function langOf(ex: Executor, telegramId: number, fallback: Lang): Promise<Lang> {
  const [u] = await ex.select({ language: users.language }).from(users).where(eq(users.telegramId, telegramId));
  return (u?.language as Lang | undefined) ?? fallback;
}

/** Master (if linked to Telegram) — otherwise all admins. */
async function staffRecipients(ex: Executor, v: BookingView, opts: { includeAdmins: boolean }) {
  const ids = new Set<number>();
  if (v.master.telegramId) ids.add(v.master.telegramId);
  if (!v.master.telegramId && opts.includeAdmins) for (const id of await listAdminTelegramIds(ex)) ids.add(id);
  const out: { chatId: number; lang: Lang }[] = [];
  for (const chatId of ids) out.push({ chatId, lang: await langOf(ex, chatId, v.defaultLang) });
  return out;
}

export type BookingEvent =
  | "created"
  | "confirmed"
  | "declined"
  | "cancelled_by_client"
  | "cancelled_by_staff"
  | "rescheduled"
  | "autocancelled";

export async function notifyBooking(ex: Executor, bookingId: number, event: BookingEvent): Promise<void> {
  const v = await loadBookingView(ex, bookingId);
  if (!v) return;
  const { b } = v;
  const stamp = `${event}:${b.updatedAt.getTime()}`;
  const common = (lang: Lang) => ({
    id: b.id,
    when: formatWhen(b.startAt, v.tz, lang),
    services: esc(serviceNames(v.items, lang)),
    master: esc(v.master.name),
    address: esc(v.address || "—"),
  });
  const pendingButtons = (lang: Lang): Button[][] | null =>
    b.status === "pending"
      ? [[{ text: t(lang, "btn.confirm"), callback_data: `bk:c:${b.id}` }, { text: t(lang, "btn.decline"), callback_data: `bk:d:${b.id}` }]]
      : null;

  const toClient = async (key: Parameters<typeof t>[1], extra: Record<string, string> = {}) => {
    if (!v.client.telegramId) return;
    const lang = v.client.language as Lang;
    await enqueue(ex, {
      kind: `bk_${event}`,
      chatId: v.client.telegramId,
      userId: v.client.id,
      text: t(lang, key, { ...common(lang), ...extra }),
      dedupeKey: `bk:${b.id}:${stamp}:c`,
    });
  };

  const toStaff = async (
    key: Parameters<typeof t>[1],
    opts: { includeAdmins: boolean; withButtons: boolean; extra?: (lang: Lang) => Record<string, string> },
  ) => {
    for (const r of await staffRecipients(ex, v, opts)) {
      await enqueue(ex, {
        kind: `bk_${event}_staff`,
        chatId: r.chatId,
        text: t(r.lang, key, {
          ...common(r.lang),
          client: esc(b.clientName),
          phone: b.clientPhone ? ` · ${esc(b.clientPhone)}` : "",
          price: `${b.totalPrice} ${v.currency}`,
          comment: b.comment ? `\n💬 ${esc(b.comment)}` : "",
          pending: b.status === "pending" ? t(r.lang, "notif.created.pendingTag") : "",
          ...(opts.extra?.(r.lang) ?? {}),
        }),
        buttons: opts.withButtons ? pendingButtons(r.lang) : null,
        dedupeKey: `bk:${b.id}:${stamp}:s:${r.chatId}`,
      });
    }
  };

  switch (event) {
    case "created":
      await toClient(b.status === "pending" ? "notif.created.clientPending" : "notif.created.clientConfirmed");
      await toStaff("notif.created.staff", { includeAdmins: b.source === "client", withButtons: true });
      break;
    case "confirmed":
      await toClient("notif.confirmed");
      break;
    case "declined":
      await toClient("notif.declined");
      break;
    case "cancelled_by_staff":
      await toClient("notif.cancelledByStaff");
      break;
    case "autocancelled":
      await toClient("notif.autocancelled");
      break;
    case "cancelled_by_client":
      await toStaff("notif.cancelledByClient", { includeAdmins: true, withButtons: false });
      break;
    case "rescheduled":
      await toClient("notif.rescheduledClient");
      await toStaff("notif.rescheduledStaff", { includeAdmins: true, withButtons: true });
      break;
  }
}

export async function enqueueReminder(ex: Executor, bookingId: number, kind: "24" | "2"): Promise<void> {
  const v = await loadBookingView(ex, bookingId);
  if (!v || !v.client.telegramId) return;
  const lang = v.client.language as Lang;
  await enqueue(ex, {
    kind: `reminder_${kind}`,
    chatId: v.client.telegramId,
    userId: v.client.id,
    text: t(lang, kind === "24" ? "notif.reminder24" : "notif.reminder2", {
      when: formatWhen(v.b.startAt, v.tz, lang),
      services: esc(serviceNames(v.items, lang)),
      master: esc(v.master.name),
      address: esc(v.address || "—"),
    }),
    dedupeKey: `reminder:${kind}:${bookingId}:${v.b.bookedAt.getTime()}`,
    priority: 0,
  });
}

export async function enqueueDigest(ex: Executor, masterId: number, localDate: string): Promise<boolean> {
  const [m] = await ex.select().from(masters).where(eq(masters.id, masterId));
  if (!m?.telegramId) return false;
  const s = await getSettings(ex);
  const zone = s.timezone;
  const from = DateTime.fromISO(localDate, { zone }).startOf("day");
  const rows = await ex
    .select()
    .from(bookings)
    .where(
      sql`${bookings.masterId} = ${masterId} and ${bookings.status} in ('pending','confirmed') and ${bookings.startAt} >= ${from.toJSDate()} and ${bookings.startAt} < ${from.plus({ days: 1 }).startOf("day").toJSDate()}`,
    )
    .orderBy(bookings.startAt);
  if (rows.length === 0) return false;
  const items = await ex.select().from(bookingItems).where(inArray(bookingItems.bookingId, rows.map((r) => r.id)));
  const lang = await langOf(ex, m.telegramId, s.defaultLanguage as Lang);
  const lines = rows.map((r) =>
    t(lang, "notif.digestLine", {
      time: DateTime.fromJSDate(r.startAt, { zone }).toFormat("HH:mm"),
      client: esc(r.clientName),
      services: esc(serviceNames(items.filter((i) => i.bookingId === r.id), lang)),
      pending: r.status === "pending" ? t(lang, "notif.pendingMark") : "",
    }),
  );
  return enqueue(ex, {
    kind: "digest",
    chatId: m.telegramId,
    text: `${t(lang, "notif.digestTitle", { date: from.setLocale(lang).toFormat("ccc, d LLLL") })}\n${lines.join("\n")}`,
    dedupeKey: `digest:${masterId}:${localDate}`,
  });
}
