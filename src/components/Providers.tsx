"use client";

import { QueryClient, QueryClientProvider, useQuery } from "@tanstack/react-query";
import { useEffect, useState, type ReactNode } from "react";
import { api, isDevMode, setDevMode } from "@/lib/api";
import { useAppStore } from "@/lib/store";
import { getWebApp, inTelegram } from "@/lib/telegram";
import { langFromTelegram, isActiveLang, type Lang } from "@/locales";
import { useT } from "@/lib/i18n";
import { Toaster } from "./ui";

export interface MeData {
  profile: { id: number; firstName: string; lastName: string; phone: string | null; language: string };
  roles: { isAdmin: boolean; isMaster: boolean };
}

function applyTheme() {
  const tg = getWebApp();
  const dark = tg?.initData ? tg.colorScheme === "dark" : window.matchMedia?.("(prefers-color-scheme: dark)").matches;
  const root = document.documentElement;
  root.classList.toggle("dark", !!dark);
  const tp = tg?.themeParams;
  if (tp?.button_color && tg?.initData) {
    root.style.setProperty("--accent", tp.button_color);
    root.style.setProperty("--accent-fg", tp.button_text_color ?? "#ffffff");
  }
}

function Boot({ children, activeLanguages }: { children: ReactNode; activeLanguages: readonly Lang[] }) {
  const setLang = useAppStore((s) => s.setLang);
  const { t, lang } = useT();
  const [ready] = useState<boolean>(() => inTelegram() || isDevMode());

  useEffect(() => {
    const tg = getWebApp();
    tg?.ready();
    tg?.expand();
    applyTheme();
    tg?.onEvent("themeChanged", applyTheme);
    const code = tg?.initDataUnsafe.user?.language_code ?? navigator.language;
    setLang(langFromTelegram(code, activeLanguages[0], activeLanguages));
    return () => tg?.offEvent("themeChanged", applyTheme);
  }, [activeLanguages, setLang]);

  useEffect(() => {
    document.documentElement.lang = lang;
  }, [lang]);

  const me = useQuery({ queryKey: ["me"], queryFn: () => api<MeData>("client/me"), enabled: ready === true });
  useEffect(() => {
    const l = me.data?.profile.language;
    if (isActiveLang(l, activeLanguages)) setLang(l);
  }, [activeLanguages, me.data, setLang]);

  if (!ready) return <div className="grid min-h-screen place-items-center p-6 text-center text-hint">{t("app.openInTelegram")}</div>;
  return <>{children}</>;
}

export function Providers({ children, devMode, activeLanguages }: { children: ReactNode; devMode: boolean; activeLanguages: readonly Lang[] }) {
  setDevMode(devMode); // must be set before children's effects fire their first request
  const [qc] = useState(() => new QueryClient({ defaultOptions: { queries: { retry: false, refetchOnWindowFocus: false, staleTime: 10_000 } } }));
  return (
    <QueryClientProvider client={qc}>
      <Boot activeLanguages={activeLanguages}>{children}</Boot>
      <Toaster />
    </QueryClientProvider>
  );
}
