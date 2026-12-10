"use client";

import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import Link from "next/link";
import { useState } from "react";
import { api, isDevMode } from "@/lib/api";
import { errText, useT } from "@/lib/i18n";
import { useAppStore } from "@/lib/store";
import { inTelegram } from "@/lib/telegram";
import type { Catalog } from "@/lib/types";
import type { Lang } from "@/locales";
import type { MeData } from "../Providers";
import { cx, ErrorBox, Spinner } from "../ui";
import { BookingFlow } from "./BookingFlow";
import { MyBookings } from "./MyBookings";

export function ClientApp() {
  const { t, lang } = useT();
  const qc = useQueryClient();
  const setLang = useAppStore((s) => s.setLang);
  const [insideTelegram] = useState(() => inTelegram());
  const [tab, setTab] = useState<"book" | "my">("book");

  const catalog = useQuery({ queryKey: ["catalog"], queryFn: () => api<Catalog>("client/catalog") });
  const me = useQuery({ queryKey: ["me"], queryFn: () => api<MeData>("client/me") });

  const changeLang = useMutation({
    mutationFn: (l: Lang) => api("client/me", { method: "PATCH", body: { language: l } }),
    onSuccess: () => qc.invalidateQueries({ queryKey: ["me"] }),
  });

  if (catalog.isLoading) return <Spinner />;
  if (catalog.error || !catalog.data) return <div className="p-4"><ErrorBox message={errText(catalog.error, t)} onRetry={() => catalog.refetch()} /></div>;
  const c = catalog.data;

  return (
    <div className={cx("mx-auto min-h-screen max-w-xl px-3 pt-3", insideTelegram ? "pb-[calc(6rem+env(safe-area-inset-bottom))]" : "pb-[calc(12rem+env(safe-area-inset-bottom))]")}>
      {isDevMode() && <div className="mb-2 rounded-lg bg-warn/15 px-3 py-1 text-center text-xs text-warn">{t("app.demoBanner")}</div>}
      <header className="mb-3 flex items-center justify-between gap-2">
        <div className="min-w-0">
          <div className="truncate text-lg font-semibold">{c.settings.businessName}</div>
          {c.settings.businessAddress && <div className="truncate text-xs text-hint">{c.settings.businessAddress}</div>}
        </div>
        <div className="flex shrink-0 overflow-hidden rounded-lg border border-line text-xs">
          {c.settings.activeLanguages.length > 1 && c.settings.activeLanguages.map((l) => (
            <button
              key={l}
              onClick={() => {
                setLang(l, true);
                changeLang.mutate(l);
              }}
              className={cx("px-2.5 py-1.5 uppercase", lang === l ? "bg-accent text-accent-fg" : "bg-card")}
            >
              {l}
            </button>
          ))}
        </div>
      </header>

      <nav className="mb-4 grid grid-cols-2 gap-1 rounded-xl bg-line/60 p-1 text-sm font-medium">
        {(["book", "my"] as const).map((k) => (
          <button key={k} onClick={() => setTab(k)} className={cx("rounded-lg py-2", tab === k ? "bg-card shadow-sm" : "text-hint")}>
            {t(k === "book" ? "tabs.book" : "tabs.my")}
          </button>
        ))}
      </nav>

      {tab === "book" ? <BookingFlow catalog={c} me={me.data} onDoneNavigate={() => setTab("my")} /> : <MyBookings catalog={c} />}

      {(me.data?.roles.isAdmin || me.data?.roles.isMaster) && (
        <footer className={cx("fixed inset-x-0 z-30 border-t border-line bg-bg/95 px-3 py-2 backdrop-blur", insideTelegram ? "bottom-[env(safe-area-inset-bottom)]" : "bottom-[calc(5rem+env(safe-area-inset-bottom))]")}>
          <div className="mx-auto flex max-w-xl gap-2">
            {me.data.roles.isMaster && (
              <Link href="/master" className="flex min-h-11 flex-1 items-center justify-center rounded-xl border border-line bg-card px-2 text-center text-xs font-medium shadow-sm sm:text-sm">
                {t("app.panelMaster")}
              </Link>
            )}
            {me.data.roles.isAdmin && (
              <Link href="/admin" className="flex min-h-11 flex-1 items-center justify-center rounded-xl bg-accent px-2 text-center text-xs font-semibold text-accent-fg shadow-sm sm:text-sm">
                {t("app.panelAdmin")}
              </Link>
            )}
          </div>
        </footer>
      )}
    </div>
  );
}
