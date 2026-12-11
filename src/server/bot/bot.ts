import { Bot, InlineKeyboard } from "grammy";
import { eq } from "drizzle-orm";
import { db } from "@/db";
import { users } from "@/db/schema";
import { getEnv } from "@/server/env";
import { AppError } from "@/server/errors";
import { isActiveLang, isLang, t, type Lang, type TKey } from "@/locales";
import { buildActor, upsertTelegramUser } from "@/server/services/auth.service";
import { listClientBookings, setBookingStatus } from "@/server/services/booking.service";
import { bindMasterByToken } from "@/server/services/catalog.service";
import { esc, formatWhen, kickOutbox } from "@/server/services/notifications.service";
import { getSettings } from "@/server/services/settings.service";

/**
 * Thin Telegram adapter: parses updates and delegates to services. No business rules here.
 * Booking itself happens in the Mini App; the bot is entry point + notifications + quick master actions.
 */
let bot: Bot | null = null;

export function getBot(): Bot {
  if (bot) return bot;
  const b = new Bot(getEnv().BOT_TOKEN);

  async function ctxUser(from: { id: number; first_name: string; last_name?: string; username?: string; language_code?: string }) {
    const user = await upsertTelegramUser({ id: from.id, first_name: from.first_name, last_name: from.last_name, username: from.username, language_code: from.language_code });
    if (user.botBlocked) await db.update(users).set({ botBlocked: false }).where(eq(users.id, user.id));
    return user;
  }

  const appUrl = () => getEnv().APP_URL.replace(/\/$/, "");
  const setMenuButton = (chatId: number, lang: Lang) =>
    b.api.setChatMenuButton({
      chat_id: chatId,
      menu_button: {
        type: "web_app",
        text: t(lang, "bot.menu"),
        web_app: { url: appUrl() },
      },
    });

  b.command("start", async (ctx) => {
    if (!ctx.from) return;
    const user = await ctxUser(ctx.from);
    const lang = user.language as Lang;
    await setMenuButton(ctx.from.id, lang);
    const payload = (ctx.match ?? "").trim();

    if (payload.startsWith("master_")) {
      const master = await bindMasterByToken(payload.slice("master_".length), ctx.from.id);
      if (!master) return void (await ctx.reply(t(lang, "bot.masterLinkInvalid")));
      await ctx.reply(t(lang, "bot.masterLinked", { name: master.name }), {
        reply_markup: new InlineKeyboard().webApp(t(lang, "bot.panelMaster"), `${appUrl()}/master`),
      });
      return;
    }

    const settings = await getSettings();
    const actor = await buildActor(user);
    const kb = new InlineKeyboard().webApp(t(lang, "bot.open"), appUrl());
    if (actor.masterId) kb.row().webApp(t(lang, "bot.panelMaster"), `${appUrl()}/master`);
    if (actor.isAdmin) kb.row().webApp(t(lang, "bot.panelAdmin"), `${appUrl()}/admin`);
    await ctx.reply(t(lang, "bot.welcome", { business: esc(settings.businessName) }), { reply_markup: kb, parse_mode: "HTML" });
  });

  b.command("my", async (ctx) => {
    if (!ctx.from) return;
    const user = await ctxUser(ctx.from);
    const lang = user.language as Lang;
    const settings = await getSettings();
    const list = (await listClientBookings(user.id)).filter((x) => ["pending", "confirmed"].includes(x.status) && new Date(x.startAt) > new Date());
    if (list.length === 0) return void (await ctx.reply(t(lang, "bot.noBookings"), { reply_markup: new InlineKeyboard().webApp(t(lang, "bot.open"), appUrl()) }));
    const lines = list
      .reverse()
      .slice(0, 10)
      .map((x) => `• ${formatWhen(new Date(x.startAt), settings.timezone, lang)} — ${esc(x.items.map((i) => (lang === "ru" ? i.nameRu : lang === "en" ? i.nameEn : i.nameUk)?.trim() || i.name).join(", "))} (${esc(x.masterName)}) · ${t(lang, `status.${x.status}` as "status.pending")}`);
    await ctx.reply(`${t(lang, "bot.upcoming")}\n${lines.join("\n")}`, {
      parse_mode: "HTML",
      reply_markup: new InlineKeyboard().webApp(t(lang, "bot.my"), appUrl()),
    });
  });

  b.command("lang", async (ctx) => {
    if (!ctx.from) return;
    const user = await ctxUser(ctx.from);
    const lang = user.language as Lang;
    const keyboard = new InlineKeyboard();
    for (const language of getEnv().ACTIVE_LANGUAGES) {
      keyboard.text(t(lang, `lang.${language}` as TKey), `lang:${language}`);
    }
    await ctx.reply(t(lang, "bot.chooseLanguage"), { reply_markup: keyboard });
  });

  b.callbackQuery(/^lang:(ru|en|uk)$/, async (ctx) => {
    const user = await ctxUser(ctx.from);
    const next = ctx.match[1] as Lang;
    if (!isActiveLang(next, getEnv().ACTIVE_LANGUAGES)) {
      await ctx.answerCallbackQuery({ text: t(user.language as Lang, "bot.languageUnavailable"), show_alert: true });
      return;
    }
    await db.update(users).set({ language: next }).where(eq(users.id, user.id));
    await setMenuButton(ctx.from.id, next);
    await ctx.answerCallbackQuery({ text: t(next, "bot.langChanged") });
  });

  b.command("help", async (ctx) => {
    if (!ctx.from) return;
    const user = await ctxUser(ctx.from);
    await ctx.reply(t(user.language as Lang, "bot.help"));
  });

  // Inline buttons from booking notifications: bk:c:<id> (confirm), bk:d:<id> (decline)
  b.callbackQuery(/^bk:([cd]):(\d+)$/, async (ctx) => {
    const user = await ctxUser(ctx.from);
    const lang: Lang = isLang(user.language) ? user.language : "ru";
    const [, act, id] = ctx.match as RegExpMatchArray;
    try {
      const actor = await buildActor(user);
      if (!actor.isAdmin && !actor.masterId) throw new AppError("FORBIDDEN", 403);
      await setBookingStatus({ isAdmin: actor.isAdmin, masterId: actor.masterId }, Number(id), act === "c" ? "confirm" : "decline");
      await ctx.answerCallbackQuery({ text: t(lang, "bot.actionDone") });
      await ctx.editMessageReplyMarkup({ reply_markup: undefined }).catch(() => {});
      await kickOutbox();
    } catch (e) {
      const key = e instanceof AppError && e.code === "FORBIDDEN" ? "bot.notStaff" : "bot.actionFailed";
      await ctx.answerCallbackQuery({ text: t(lang, key), show_alert: true });
    }
  });

  // The user blocked / unblocked the bot
  b.on("my_chat_member", async (ctx) => {
    const st = ctx.myChatMember.new_chat_member.status;
    if (ctx.chat.type !== "private") return;
    await db.update(users).set({ botBlocked: st === "kicked" || st === "left" }).where(eq(users.telegramId, ctx.from.id));
  });

  b.on("message", async (ctx) => {
    if (!ctx.from) return;
    const user = await ctxUser(ctx.from);
    await ctx.reply(t(user.language as Lang, "bot.help"), { reply_markup: new InlineKeyboard().webApp(t(user.language as Lang, "bot.open"), appUrl()) });
  });

  b.catch((err) => console.error("bot error", err.error));
  bot = b;
  return b;
}
