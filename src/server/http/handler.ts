import { after } from "next/server";
import { ZodError } from "zod";
import { AppError } from "@/server/errors";
import { authenticate, type Actor } from "@/server/services/auth.service";
import { kickOutbox } from "@/server/services/notifications.service";

export interface Ctx {
  req: Request;
  actor: Actor;
  params: Record<string, string>;
  query: URLSearchParams;
  body(): Promise<unknown>;
}
export type RouteDef = [method: "GET" | "POST" | "PUT" | "PATCH" | "DELETE", pattern: string, fn: (c: Ctx) => Promise<unknown>];

export function errorResponse(e: unknown): Response {
  if (e instanceof AppError) {
    return Response.json({ ok: false, error: { code: e.code, message: e.message, details: e.details } }, { status: e.status });
  }
  if (e instanceof ZodError) {
    return Response.json({ ok: false, error: { code: "VALIDATION", message: "Validation failed", details: e.issues } }, { status: 400 });
  }
  console.error("Unhandled API error", e);
  return Response.json({ ok: false, error: { code: "INTERNAL", message: "Internal error" } }, { status: 500 });
}

function match(pattern: string, segments: string[]): Record<string, string> | null {
  const p = pattern.split("/").filter(Boolean);
  if (p.length !== segments.length) return null;
  const params: Record<string, string> = {};
  for (let i = 0; i < p.length; i++) {
    if (p[i].startsWith(":")) params[p[i].slice(1)] = decodeURIComponent(segments[i]);
    else if (p[i] !== segments[i]) return null;
  }
  return params;
}

/** Tiny in-memory limiter for write requests (per Telegram user). Protects against accidental floods. */
const hits = new Map<number, { n: number; reset: number }>();
function rateLimit(userId: number, limit = 60, windowMs = 60_000) {
  const now = Date.now();
  const h = hits.get(userId);
  if (!h || h.reset < now) {
    hits.set(userId, { n: 1, reset: now + windowMs });
    if (hits.size > 5000) for (const [k, v] of hits) if (v.reset < now) hits.delete(k);
    return;
  }
  if (++h.n > limit) throw new AppError("RATE_LIMITED", 429);
}

export const num = (v: string | null | undefined): number | undefined => {
  if (v === null || v === undefined || v === "") return undefined;
  const n = Number(v);
  return Number.isFinite(n) ? n : undefined;
};

/**
 * Builds Next.js route handlers for a catch-all segment. Authentication (signed Telegram initData) runs
 * first for every request; `guard` then checks the role. Business logic lives in src/server/services only.
 */
export function createApi(routes: RouteDef[], guard: (actor: Actor) => void) {
  async function handle(req: Request, ctx: { params: Promise<{ path: string[] }> }): Promise<Response> {
    try {
      const { path } = await ctx.params;
      const actor = await authenticate(req.headers.get("authorization"));
      guard(actor);
      const method = req.method.toUpperCase();
      if (method !== "GET") rateLimit(actor.telegramId);

      for (const [m, pattern, fn] of routes) {
        if (m !== method) continue;
        const params = match(pattern, path);
        if (!params) continue;
        let cached: unknown;
        const data = await fn({
          req,
          actor,
          params,
          query: new URL(req.url).searchParams,
          body: async () => {
            if (cached === undefined) cached = await req.json().catch(() => ({}));
            return cached;
          },
        });
        if (method !== "GET") {
          try {
            after(() => kickOutbox());
          } catch {
            void kickOutbox(); // outside a request scope (tests/scripts)
          }
        }
        return Response.json({ ok: true, data: data ?? null }, { headers: { "Cache-Control": "no-store" } });
      }
      throw new AppError("NOT_FOUND", 404, "unknown endpoint");
    } catch (e) {
      return errorResponse(e);
    }
  }
  return { GET: handle, POST: handle, PUT: handle, PATCH: handle, DELETE: handle };
}

export function requireId(v: string): number {
  const n = Number(v);
  if (!Number.isInteger(n) || n <= 0) throw new AppError("VALIDATION", 400, "bad id");
  return n;
}
