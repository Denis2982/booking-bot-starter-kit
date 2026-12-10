"use client";

import { QueryClient, QueryClientProvider, useQuery } from "@tanstack/react-query";
import { useEffect, useLayoutEffect, useState, type ReactNode } from "react";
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
  root.classList.toggle("light", !dark);
  const tp = tg?.themeParams;
  if (tp?.button_color && tg?.initData) {
    root.style.setProperty("--accent", tp.button_color);
    root.style.setProperty("--accent-fg", tp.button_text_color ?? "#ffffff");
  }
}

function Boot({ children, activeLanguages }: { children: ReactNode; activeLanguages: readonly Lang[] }) {
  const setLang = useAppStore((s) => s.setLang);
  const { t, lang } = useT();
  const [access, setAccess] = useState<"checking" | "ready" | "unsupported">("checking");

  useLayoutEffect(() => {
    const tg = getWebApp();
    tg?.ready();
    tg?.expand();
    applyTheme();
    tg?.onEvent("themeChanged", applyTheme);
    const code = tg?.initDataUnsafe.user?.language_code ?? navigator.language;
    setLang(langFromTelegram(code, activeLanguages[0], activeLanguages));
    // Keep the server-rendered app shell in place while checking Telegram access to avoid a second loading screen.
    // eslint-disable-next-line react-hooks/set-state-in-effect
    setAccess(inTelegram() || isDevMode() ? "ready" : "unsupported");
    return () => tg?.offEvent("themeChanged", applyTheme);
  }, [activeLanguages, setLang]);

  useEffect(() => {
    document.documentElement.lang = lang;
  }, [lang]);

  const me = useQuery({ queryKey: ["me"], queryFn: () => api<MeData>("client/me"), enabled: access === "ready" });
  useEffect(() => {
    const l = me.data?.profile.language;
    if (isActiveLang(l, activeLanguages)) setLang(l);
  }, [activeLanguages, me.data, setLang]);

  if (access === "unsupported") return <div className="grid min-h-screen place-items-center p-6 text-center text-hint">{t("app.openInTelegram")}</div>;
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
