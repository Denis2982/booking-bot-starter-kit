// Registers the Telegram webhook, bot commands and the Mini App menu button.
// Usage: npm run webhook:set        (docker: docker compose run --rm app node scripts/set-webhook.mjs)
const { BOT_TOKEN, WEBHOOK_SECRET, APP_URL } = process.env;
if (!BOT_TOKEN || !WEBHOOK_SECRET || !APP_URL) {
  console.error("BOT_TOKEN, WEBHOOK_SECRET and APP_URL must be set in .env");
  process.exit(1);
}
if (!APP_URL.startsWith("https://")) {
  console.error("APP_URL must be a public https:// URL (Telegram requirement)");
  process.exit(1);
}
const base = APP_URL.replace(/\/$/, "");
const call = async (method, body) => {
  const r = await fetch(`https://api.telegram.org/bot${BOT_TOKEN}/${method}`, {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify(body),
  });
  const j = await r.json();
  console.log(method, j.ok ? "OK" : j);
  if (!j.ok) process.exitCode = 1;
};

await call("setWebhook", {
  url: `${base}/api/telegram/webhook`,
  secret_token: WEBHOOK_SECRET,
  allowed_updates: ["message", "callback_query", "my_chat_member"],
  drop_pending_updates: false,
});
await call("setMyCommands", {
  commands: [
    { command: "start", description: "Записаться / Book" },
    { command: "my", description: "Мои записи / My bookings" },
    { command: "lang", description: "Язык / Language" },
  ],
});
await call("setChatMenuButton", { menu_button: { type: "web_app", text: "Записаться", web_app: { url: base } } });
