import { webhookCallback } from "grammy";
import { getBot } from "@/server/bot/bot";
import { getEnv } from "@/server/env";

export const dynamic = "force-dynamic";

let handler: ((req: Request) => Promise<Response>) | null = null;

/** Telegram → app. Telegram sends the secret in X-Telegram-Bot-Api-Secret-Token; grammY rejects anything else with 401. */
export async function POST(req: Request) {
  const env = getEnv();
  if (!env.BOT_TOKEN || !env.WEBHOOK_SECRET) return new Response("bot is not configured", { status: 503 });
  if (!handler) handler = webhookCallback(getBot(), "std/http", { secretToken: env.WEBHOOK_SECRET });
  return handler(req);
}
