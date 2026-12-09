"use client";

import { useQuery } from "@tanstack/react-query";
import Link from "next/link";
import { useState } from "react";
import { api } from "@/lib/api";
import { useT } from "@/lib/i18n";
import type { TKey } from "@/locales";
import type { MeData } from "../Providers";
import { cx, Spinner } from "../ui";
import { BookingsAdmin } from "./Bookings";
import { Broadcast } from "./Broadcast";
import { Catalog } from "./Catalog";
import { Clients } from "./Clients";
import { Dashboard } from "./Dashboard";
import { Masters } from "./Masters";
import { Settings } from "./Settings";

const TABS = [
  ["dashboard", "adm.nav.dashboard", Dashboard],
  ["bookings", "adm.nav.bookings", BookingsAdmin],
  ["services", "adm.nav.services", Catalog],
  ["masters", "adm.nav.masters", Masters],
  ["clients", "adm.nav.clients", Clients],
  ["broadcast", "adm.nav.broadcast", Broadcast],
  ["settings", "adm.nav.settings", Settings],
] as const;

export function AdminApp() {
  const { t } = useT();
  const [tab, setTab] = useState<(typeof TABS)[number][0]>("dashboard");
  const me = useQuery({ queryKey: ["me"], queryFn: () => api<MeData>("client/me") });
  if (me.isLoading) return <Spinner />;
  if (!me.data?.roles.isAdmin) return <div className="grid min-h-screen place-items-center p-6 text-center text-hint">{t("adm.forbidden")}</div>;
  const Active = TABS.find((x) => x[0] === tab)![2];

  return (
    <div className="mx-auto min-h-screen max-w-5xl px-3 pb-10 pt-3">
      <header className="mb-3 flex items-center justify-between">
        <h1 className="text-lg font-semibold">⚙️ {t("adm.title")}</h1>
        <Link href="/" className="text-sm text-accent">{t("app.home")}</Link>
      </header>
      <nav className="sticky top-0 z-30 -mx-3 mb-4 flex flex-wrap justify-center gap-2 bg-bg/95 px-3 py-2 backdrop-blur">
        {TABS.map(([k, label]) => (
          <button key={k} onClick={() => setTab(k)} className={cx("shrink-0 rounded-full px-3.5 py-1.5 text-sm font-medium", tab === k ? "bg-accent text-accent-fg" : "bg-card border border-line")}>
            {t(label as TKey)}
          </button>
        ))}
      </nav>
      <Active />
    </div>
  );
}
