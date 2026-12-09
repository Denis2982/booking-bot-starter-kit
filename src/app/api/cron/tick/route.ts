import { timingSafeEqual } from "node:crypto";
import { getEnv } from "@/server/env";
import { errorResponse } from "@/server/http/handler";
import { AppError } from "@/server/errors";
import { tick } from "@/server/services/cron.service";

export const dynamic = "force-dynamic";
export const maxDuration = 60;

function authorized(req: Request): boolean {
  const secret = getEnv().CRON_SECRET;
  if (secret.length < 16) return false; // refuse to run with a weak/missing secret
  const given = req.headers.get("x-cron-secret") ?? req.headers.get("authorization")?.replace(/^Bearer\s+/i, "") ?? "";
  const a = Buffer.from(given);
  const b = Buffer.from(secret);
  return a.length === b.length && timingSafeEqual(a, b);
}

export async function POST(req: Request) {
  try {
    if (!authorized(req)) throw new AppError("UNAUTHORIZED", 401, "bad cron secret");
    const result = await tick(new Date());
    return Response.json({ ok: true, data: result });
  } catch (e) {
    return errorResponse(e);
  }
}
