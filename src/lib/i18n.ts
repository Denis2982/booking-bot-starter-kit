"use client";

import { useCallback } from "react";
import { DateTime } from "luxon";
import { t as translate, type Lang, type Params, type TKey } from "@/locales";
import { ApiError } from "./api";
import { useAppStore } from "./store";

export type TFn = (key: TKey, params?: Params) => string;

export function useT(): { t: TFn; lang: Lang } {
  const lang = useAppStore((s) => s.lang);
  const t = useCallback<TFn>((key, params) => translate(lang, key, params), [lang]);
  return { t, lang };
}

/** Human message for an API/network error, via locale keys only. */
export function errText(e: unknown, t: TFn): string {
  if (e instanceof ApiError) {
    const key = `err.${e.code}` as TKey;
    const d = (e.details ?? {}) as { n?: number; h?: number };
    return translate(useAppStore.getState().lang, key, { n: d.n, h: d.h }) === key ? t("app.error") : t(key, { n: d.n, h: d.h });
  }
  return t("app.error");
}

export const fmtDateTime = (iso: string, tz: string, lang: Lang) => DateTime.fromISO(iso, { zone: tz }).setLocale(lang).toFormat("ccc, d LLL, HH:mm");
export const fmtDate = (iso: string, tz: string, lang: Lang) => DateTime.fromISO(iso, { zone: tz }).setLocale(lang).toFormat("ccc, d LLLL");
export const fmtTime = (iso: string, tz: string) => DateTime.fromISO(iso, { zone: tz }).toFormat("HH:mm");
export const fmtMoney = (n: number, currency: string, lang: Lang) => `${n.toLocaleString(lang)} ${currency}`;
export const todayIn = (tz: string) => DateTime.now().setZone(tz).toISODate()!;
export const pick = (o: { name: string; nameRu?: string | null; nameEn?: string | null; nameUk?: string | null }, lang: Lang) => {
  const localized = lang === "ru" ? o.nameRu : lang === "en" ? o.nameEn : o.nameUk;
  return localized?.trim() || o.name;
};
export const pickDescription = (o: { description: string; descriptionRu?: string | null; descriptionEn?: string | null; descriptionUk?: string | null }, lang: Lang) => {
  const localized = lang === "ru" ? o.descriptionRu : lang === "en" ? o.descriptionEn : o.descriptionUk;
  return localized?.trim() || o.description;
};
