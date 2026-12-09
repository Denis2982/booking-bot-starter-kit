import { createHmac, timingSafeEqual } from "node:crypto";
import { appSecret, getEnv } from "@/server/env";
import { AppError } from "@/server/errors";

function canonical(kind: string, params: Record<string, string>, exp: number): string {
  const rest = Object.keys(params)
    .filter((k) => k !== "sig" && k !== "exp")
    .sort()
    .map((k) => `${k}=${params[k]}`)
    .join("&");
  return `${kind}\n${exp}\n${rest}`;
}

function sign(payload: string): string {
  return createHmac("sha256", appSecret()).update(payload).digest("hex");
}

/** Short-lived signed download link (used for .ics and .xlsx so the WebView can just open it). */
export function signDownloadUrl(kind: string, params: Record<string, string>, ttlSec = 600, now = new Date()): string {
  const exp = Math.floor(now.getTime() / 1000) + ttlSec;
  const q = new URLSearchParams({ ...params, exp: String(exp), sig: sign(canonical(kind, params, exp)) });
  return `${getEnv().APP_URL.replace(/\/$/, "")}/api/dl/${kind}?${q.toString()}`;
}

export function verifyDownloadUrl(kind: string, search: URLSearchParams, now = new Date()): Record<string, string> {
  const params: Record<string, string> = {};
  search.forEach((v, k) => {
    params[k] = v;
  });
  const exp = Number(params.exp);
  const sig = params.sig ?? "";
  if (!Number.isFinite(exp) || Math.floor(now.getTime() / 1000) > exp) throw new AppError("UNAUTHORIZED", 401, "link expired");
  if (!/^[0-9a-f]{64}$/.test(sig)) throw new AppError("UNAUTHORIZED", 401, "bad signature");
  const expected = Buffer.from(sign(canonical(kind, params, exp)), "hex");
  const given = Buffer.from(sig, "hex");
  if (given.length !== expected.length || !timingSafeEqual(given, expected)) throw new AppError("UNAUTHORIZED", 401, "bad signature");
  return params;
}
