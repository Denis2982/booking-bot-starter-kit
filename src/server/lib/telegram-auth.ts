import { createHmac, timingSafeEqual } from "node:crypto";
import { AppError } from "@/server/errors";

export interface TgUser {
  id: number;
  first_name: string;
  last_name?: string;
  username?: string;
  language_code?: string;
}

export const INIT_DATA_MAX_AGE_SEC = 24 * 60 * 60;

function hmac(key: string | Buffer, data: string): Buffer {
  return createHmac("sha256", key).update(data).digest();
}

/**
 * Verifies Telegram Mini App initData (HMAC-SHA256 with key HMAC("WebAppData", bot_token)).
 * `now` is injected for testability. Throws UNAUTHORIZED when invalid or older than 24h.
 */
export function verifyInitData(
  initData: string,
  botToken: string,
  now: Date,
  maxAgeSec: number = INIT_DATA_MAX_AGE_SEC,
): { user: TgUser; authDate: number } {
  const fail = (m: string) => new AppError("UNAUTHORIZED", 401, m);
  if (!botToken) throw fail("bot token is not configured");
  if (!initData || initData.length > 8192) throw fail("empty initData");

  const params = new URLSearchParams(initData);
  const hash = params.get("hash");
  if (!hash || !/^[0-9a-f]{64}$/i.test(hash)) throw fail("missing hash");
  params.delete("hash");

  const dataCheckString = [...params.entries()]
    .sort(([a], [b]) => (a < b ? -1 : a > b ? 1 : 0))
    .map(([k, v]) => `${k}=${v}`)
    .join("\n");

  const secret = hmac("WebAppData", botToken);
  const expected = hmac(secret, dataCheckString);
  const given = Buffer.from(hash, "hex");
  if (given.length !== expected.length || !timingSafeEqual(given, expected)) throw fail("bad signature");

  const authDate = Number(params.get("auth_date"));
  if (!Number.isFinite(authDate) || authDate <= 0) throw fail("bad auth_date");
  const nowSec = Math.floor(now.getTime() / 1000);
  if (nowSec - authDate > maxAgeSec) throw fail("initData expired");
  if (authDate - nowSec > 300) throw fail("auth_date is in the future");

  let user: TgUser;
  try {
    user = JSON.parse(params.get("user") ?? "") as TgUser;
  } catch {
    throw fail("bad user");
  }
  if (!user || !Number.isSafeInteger(user.id) || user.id <= 0) throw fail("bad user id");
  return { user, authDate };
}

/** Builds a correctly signed initData string. Used by tests and the dev tooling only. */
export function signInitData(fields: Record<string, string>, botToken: string): string {
  const dcs = Object.entries(fields)
    .sort(([a], [b]) => (a < b ? -1 : 1))
    .map(([k, v]) => `${k}=${v}`)
    .join("\n");
  const hash = hmac(hmac("WebAppData", botToken), dcs).toString("hex");
  return new URLSearchParams({ ...fields, hash }).toString();
}
