"use client";

/** Minimal typings for window.Telegram.WebApp (only what the app uses). */
export interface TgButton {
  text: string;
  isVisible: boolean;
  setText(t: string): void;
  show(): void;
  hide(): void;
  enable(): void;
  disable(): void;
  showProgress(leave?: boolean): void;
  hideProgress(): void;
  onClick(cb: () => void): void;
  offClick(cb: () => void): void;
}
export interface TgWebApp {
  initData: string;
  initDataUnsafe: { user?: { id: number; first_name: string; last_name?: string; language_code?: string } };
  colorScheme: "light" | "dark";
  themeParams: Record<string, string>;
  ready(): void;
  expand(): void;
  MainButton: TgButton;
  BackButton: { show(): void; hide(): void; onClick(cb: () => void): void; offClick(cb: () => void): void; isVisible: boolean };
  HapticFeedback?: { impactOccurred(s: string): void; notificationOccurred(s: string): void };
  openLink(url: string, opts?: { try_instant_view?: boolean }): void;
  showConfirm?(msg: string, cb: (ok: boolean) => void): void;
  onEvent(e: string, cb: () => void): void;
  offEvent(e: string, cb: () => void): void;
}

export function getWebApp(): TgWebApp | null {
  if (typeof window === "undefined") return null;
  const w = (window as unknown as { Telegram?: { WebApp?: TgWebApp } }).Telegram?.WebApp;
  return w ?? null;
}

/** True only inside real Telegram (non-empty signed initData). */
export function inTelegram(): boolean {
  return !!getWebApp()?.initData;
}

export function confirmDialog(message: string): Promise<boolean> {
  const tg = getWebApp();
  if (tg?.showConfirm && tg.initData) return new Promise((res) => tg.showConfirm!(message, res));
  return Promise.resolve(window.confirm(message));
}

export function openExternal(url: string) {
  const tg = getWebApp();
  if (tg && tg.initData) tg.openLink(url);
  else window.open(url, "_blank");
}

export function haptic(kind: "success" | "error" | "light" = "light") {
  const h = getWebApp()?.HapticFeedback;
  if (!h) return;
  if (kind === "light") h.impactOccurred("light");
  else h.notificationOccurred(kind);
}
