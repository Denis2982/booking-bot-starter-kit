"use client";

import { useQuery } from "@tanstack/react-query";
import Link from "next/link";
import { useState } from "react";
import { api, qs } from "@/lib/api";
import { errText, fmtDate, todayIn, useT } from "@/lib/i18n";
import type { BookingDto } from "@/lib/types";
import { BookingCard } from "../admin/Bookings";
import { ScheduleEditor } from "../admin/ScheduleEditor";
import { cx, ErrorBox, Spinner } from "../ui";
import { DateTime } from "luxon";

interface MasterMe {
  master: { id: number; name: string };
  timezone: string;
  currency: string;
}

/** Master panel: only own bookings and own schedule (enforced by the API from the verified Telegram identity). */
export function MasterApp() {
  const { t, lang } = useT();
  const [tab, setTab] = useState<"bookings" | "history" | "schedule">("bookings");
  const me = useQuery({ queryKey: ["master-me"], queryFn: () => api<MasterMe>("master/me") });
  const tz = me.data?.timezone ?? "UTC";
  const today = me.data ? todayIn(tz) : "";
  const yesterday = today ? DateTime.fromISO(today).minus({ days: 1 }).toISODate()! : "";

  const upcoming = useQuery({
    queryKey: ["master", "bookings", "up", today],
    queryFn: () => api<{ rows: BookingDto[] }>(`master/bookings${qs({ from: today, limit: 300 })}`),
    enabled: !!me.data && tab === "bookings",
    refetchInterval: 30_000,
  });
  const history = useQuery({
    queryKey: ["master", "bookings", "hist", today],
    queryFn: () => api<{ rows: BookingDto[] }>(`master/bookings${qs({ to: yesterday, order: "desc", limit: 100 })}`),
    enabled: !!me.data && tab === "history",
  });

  if (me.isLoading) return <Spinner />;
  if (me.error || !me.data) return <div className="grid min-h-screen place-items-center p-6 text-center text-hint">{t("mp.notMaster")}</div>;

  const rows = (tab === "history" ? history.data?.rows : upcoming.data?.rows) ?? [];
  const byDay = new Map<string, BookingDto[]>();
  for (const b of rows) {
    const d = DateTime.fromISO(b.startAt, { zone: tz }).toISODate()!;
    byDay.set(d, [...(byDay.get(d) ?? []), b]);
  }
  const q = tab === "history" ? history : upcoming;

  return (
    <div className="mx-auto min-h-screen max-w-2xl px-3 pb-10 pt-3">
      <header className="mb-3 flex items-center justify-between">
        <h1 className="text-lg font-semibold">🧰 {me.data.master.name}</h1>
        <Link href="/" className="text-sm text-accent">{t("app.home")}</Link>
      </header>
      <nav className="mb-4 grid grid-cols-3 gap-1 rounded-xl bg-line/60 p-1 text-sm font-medium">
        {(["bookings", "history", "schedule"] as const).map((k) => (
          <button key={k} onClick={() => setTab(k)} className={cx("rounded-lg py-2", tab === k ? "bg-card shadow-sm" : "text-hint")}>
            {t(k === "bookings" ? "mp.upcoming" : k === "history" ? "mp.history" : "mp.schedule")}
          </button>
        ))}
      </nav>

      {tab === "schedule" ? (
        <ScheduleEditor path="master/schedule" tz={tz} />
      ) : (
        <div className="space-y-4">
          {q.isLoading && <Spinner />}
          {q.error && <ErrorBox message={errText(q.error, t)} />}
          {q.data && rows.length === 0 && <p className="py-10 text-center text-hint">{t("mp.empty")}</p>}
          {[...byDay.entries()].map(([day, list]) => (
            <section key={day} className="space-y-2">
              <div className="text-sm font-medium text-hint">
                {day === today ? `${t("mp.today")} · ` : ""}
                {fmtDate(`${day}T12:00:00`, tz, lang)}
              </div>
              {list.map((b) => <BookingCard key={b.id} b={b} base="master" tz={tz} currency={me.data.currency} />)}
            </section>
          ))}
        </div>
      )}
    </div>
  );
}
