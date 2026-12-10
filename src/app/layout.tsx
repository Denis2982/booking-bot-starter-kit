import type { Metadata, Viewport } from "next";
import Script from "next/script";
import type { ReactNode } from "react";
import { Providers } from "@/components/Providers";
import { parseActiveLanguages } from "@/locales";
import { getEnv } from "@/server/env";
import "./globals.css";

export const dynamic = "force-dynamic";

export const metadata: Metadata = {
  title: "BookingBot",
  description: "Online booking in Telegram",
};

export const viewport: Viewport = {
  width: "device-width",
  initialScale: 1,
  maximumScale: 1,
  viewportFit: "cover",
};

function devModeEnabled(): boolean {
  try {
    const e = getEnv();
    return !e.isProd && (e.DEV_AUTH || e.DEMO_MODE);
  } catch {
    return false;
  }
}

export default function RootLayout({ children }: { children: ReactNode }) {
  const activeLanguages = parseActiveLanguages(process.env.ACTIVE_LANGUAGES ?? "ru,en");
  return (
    <html lang="ru" suppressHydrationWarning>
      <head>
        <Script src="https://telegram.org/js/telegram-web-app.js" strategy="beforeInteractive" />
        <Script
          id="bookingbot-theme-bootstrap"
          strategy="beforeInteractive"
          dangerouslySetInnerHTML={{
            __html: `(() => {
              const tg = window.Telegram && window.Telegram.WebApp;
              const dark = tg ? tg.colorScheme === "dark" : window.matchMedia("(prefers-color-scheme: dark)").matches;
              const root = document.documentElement;
              root.classList.toggle("dark", dark);
              root.classList.toggle("light", !dark);
              const params = tg && tg.themeParams;
              if (tg && tg.initData && params && params.button_color) {
                root.style.setProperty("--accent", params.button_color);
                root.style.setProperty("--accent-fg", params.button_text_color || "#ffffff");
              }
            })();`,
          }}
        />
      </head>
      <body className="antialiased">
        <Providers activeLanguages={activeLanguages} devMode={devModeEnabled()}>{children}</Providers>
      </body>
    </html>
  );
}
