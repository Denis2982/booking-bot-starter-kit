import { afterEach, describe, expect, it } from "vitest";
import { getEnv, resetEnvCache } from "@/server/env";
import { buildIcs, fold } from "@/server/lib/ics";
import { signInitData, verifyInitData } from "@/server/lib/telegram-auth";

const TOKEN = "123456:ABC-DEF";
const NOW = new Date("2030-01-01T12:00:00Z");
const sec = (d: Date) => String(Math.floor(d.getTime() / 1000));
const user = JSON.stringify({ id: 42, first_name: "Ivan", language_code: "ru" });

describe("Telegram initData verification", () => {
  it("accepts a correctly signed payload", () => {
    const init = signInitData({ auth_date: sec(NOW), user, query_id: "q" }, TOKEN);
    expect(verifyInitData(init, TOKEN, NOW).user.id).toBe(42);
  });
  it("rejects wrong token / tampered fields / missing hash", () => {
    const init = signInitData({ auth_date: sec(NOW), user }, TOKEN);
    expect(() => verifyInitData(init, "999:OTHER", NOW)).toThrow();
    const tampered = init.replace("%22id%22%3A42", "%22id%22%3A1");
    expect(() => verifyInitData(tampered, TOKEN, NOW)).toThrow();
    expect(() => verifyInitData("auth_date=1&user=%7B%7D", TOKEN, NOW)).toThrow();
    expect(() => verifyInitData("", TOKEN, NOW)).toThrow();
  });
  it("rejects auth_date older than 24h and from the future", () => {
    const old = signInitData({ auth_date: sec(new Date(NOW.getTime() - 25 * 3600_000)), user }, TOKEN);
    expect(() => verifyInitData(old, TOKEN, NOW)).toThrow(/expired/);
    const edge = signInitData({ auth_date: sec(new Date(NOW.getTime() - 23 * 3600_000)), user }, TOKEN);
    expect(verifyInitData(edge, TOKEN, NOW).user.id).toBe(42);
    const future = signInitData({ auth_date: sec(new Date(NOW.getTime() + 3600_000)), user }, TOKEN);
    expect(() => verifyInitData(future, TOKEN, NOW)).toThrow(/future/);
  });
});

describe("production safety", () => {
  const saved = { ...process.env };
  afterEach(() => {
    process.env = { ...saved };
    resetEnvCache();
  });
  it("refuses DEV_AUTH and DEMO_MODE in production", () => {
    process.env = { ...saved, DATABASE_URL: "postgres://x", NODE_ENV: "production", DEV_AUTH: "true" };
    resetEnvCache();
    expect(() => getEnv()).toThrow(/DEV_AUTH/);
    process.env = { ...saved, DATABASE_URL: "postgres://x", NODE_ENV: "production", DEV_AUTH: "false", DEMO_MODE: "true" };
    resetEnvCache();
    expect(() => getEnv()).toThrow(/DEMO_MODE/);
    process.env = { ...saved, DATABASE_URL: "postgres://x", NODE_ENV: "production", DEV_AUTH: "false", DEMO_MODE: "false" };
    resetEnvCache();
    expect(getEnv().isProd).toBe(true);
  });
});

describe("ics", () => {
  it("produces a valid RFC 5545 event with CRLF, escaping and folding", () => {
    const ics = buildIcs(
      { uid: "booking-1@bot", start: new Date("2030-06-10T09:00:00Z"), end: new Date("2030-06-10T10:00:00Z"), summary: "Салон, стрижка; борода", description: "Мастер: Анна\nВторая строка", location: "ул. Ленина, 1" },
      NOW,
    );
    expect(ics.startsWith("BEGIN:VCALENDAR\r\n")).toBe(true);
    expect(ics.endsWith("END:VCALENDAR\r\n")).toBe(true);
    expect(ics).toContain("DTSTART:20300610T090000Z");
    expect(ics).toContain("DTEND:20300610T100000Z");
    expect(ics).toContain("DTSTAMP:20300101T120000Z");
    expect(ics).toContain("\\,");
    expect(ics).toContain("\\;");
    expect(ics).toContain("\\n");
    for (const line of ics.split("\r\n")) expect(Buffer.byteLength(line)).toBeLessThanOrEqual(75);
  });
  it("fold never splits multi-byte characters", () => {
    const folded = fold("DESCRIPTION:" + "я".repeat(100));
    expect(folded.split("\r\n").every((l) => Buffer.byteLength(l) <= 75)).toBe(true);
    expect(folded.replace(/\r\n /g, "")).toBe("DESCRIPTION:" + "я".repeat(100));
  });
});

describe("signed download links", () => {
  const saved = { ...process.env };
  afterEach(() => {
    process.env = { ...saved };
    resetEnvCache();
  });
  it("accepts valid, rejects tampered / garbage-suffixed / expired links", async () => {
    process.env = { ...saved, DATABASE_URL: "postgres://x", APP_SECRET: "s3cret", APP_URL: "https://x.test" };
    resetEnvCache();
    const { signDownloadUrl, verifyDownloadUrl } = await import("@/server/lib/signed-url");
    const url = new URL(signDownloadUrl("ics", { id: "5", lang: "ru" }, 600, NOW));
    expect(verifyDownloadUrl("ics", url.searchParams, NOW).id).toBe("5");
    const bad = new URL(url);
    bad.searchParams.set("id", "6");
    expect(() => verifyDownloadUrl("ics", bad.searchParams, NOW)).toThrow();
    const junk = new URL(url);
    junk.searchParams.set("sig", url.searchParams.get("sig") + "zz");
    expect(() => verifyDownloadUrl("ics", junk.searchParams, NOW)).toThrow();
    expect(() => verifyDownloadUrl("clients", url.searchParams, NOW)).toThrow(); // bound to the kind
    expect(() => verifyDownloadUrl("ics", url.searchParams, new Date(NOW.getTime() + 700_000))).toThrow(/expired/);
  });
});
