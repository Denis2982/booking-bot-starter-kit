"use client";

import { getWebApp } from "./telegram";

export class ApiError extends Error {
  constructor(
    public code: string,
    message: string,
    public status: number,
    public details?: unknown,
  ) {
    super(message);
  }
}

let devMode = false;
export function setDevMode(v: boolean) {
  devMode = v;
}
export function isDevMode() {
  return devMode;
}

const DEV_IDS: Record<string, number> = { client: 9000001, master: 9000002, admin: 9000003 };

/** Authorization header. Real identity = signed Telegram initData. `dev` is accepted by the server only when DEV_AUTH/DEMO_MODE is on (never in production). */
export function authHeader(): string | null {
  const tg = getWebApp();
  if (tg?.initData) return `tma ${tg.initData}`;
  if (devMode && typeof window !== "undefined") {
    const p = new URLSearchParams(window.location.search);
    const as = p.get("as");
    if (as && DEV_IDS[as]) sessionStorage.setItem("devId", String(DEV_IDS[as]));
    else if (p.get("dev")) sessionStorage.setItem("devId", String(Number(p.get("dev"))));
    const id = sessionStorage.getItem("devId") ?? String(DEV_IDS.client);
    return `dev ${id}`;
  }
  return null;
}

export async function api<T>(path: string, opts: { method?: string; body?: unknown } = {}): Promise<T> {
  const auth = authHeader();
  const res = await fetch(`/api/${path}`, {
    method: opts.method ?? "GET",
    headers: { "Content-Type": "application/json", ...(auth ? { Authorization: auth } : {}) },
    body: opts.body === undefined ? undefined : JSON.stringify(opts.body),
    cache: "no-store",
  });
  const json = (await res.json().catch(() => null)) as { ok: boolean; data?: T; error?: { code: string; message: string; details?: unknown } } | null;
  if (!res.ok || !json?.ok) {
    throw new ApiError(json?.error?.code ?? "INTERNAL", json?.error?.message ?? res.statusText, res.status, json?.error?.details);
  }
  return json.data as T;
}

export const qs = (o: Record<string, string | number | null | undefined>) => {
  const p = new URLSearchParams();
  for (const [k, v] of Object.entries(o)) if (v !== undefined && v !== null && v !== "") p.set(k, String(v));
  const s = p.toString();
  return s ? `?${s}` : "";
};
