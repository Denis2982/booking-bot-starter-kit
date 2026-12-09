import { adminEn, adminRu } from "./admin";
import { en } from "./en";
import { ru, type LocaleKey as BaseKey } from "./ru";

export type Lang = "ru" | "en";
export const LANGS: Lang[] = ["ru", "en"];

const baseRu: Record<string, string> = { ...ru, ...adminRu };
const baseEn: Record<string, string> = { ...en, ...adminEn };
const dicts: Record<Lang, Record<string, string>> = { ru: baseRu, en: baseEn };

export type TKey = BaseKey | keyof typeof adminRu;
export type Params = Record<string, string | number | null | undefined>;

export function isLang(v: unknown): v is Lang {
  return v === "ru" || v === "en";
}

/** Map Telegram language_code to a supported language. */
export function langFromTelegram(code: string | undefined | null, fallback: Lang = "ru"): Lang {
  if (!code) return fallback;
  const c = code.toLowerCase();
  if (c.startsWith("ru") || c.startsWith("uk") || c.startsWith("be") || c.startsWith("kk")) return "ru";
  return "en";
}

export function t(lang: Lang, key: TKey, params?: Params): string {
  const raw = dicts[lang][key] ?? dicts.ru[key] ?? key;
  if (!params) return raw;
  return raw.replace(/\{(\w+)\}/g, (_, k: string) => String(params[k] ?? ""));
}

export function makeT(lang: Lang) {
  return (key: TKey, params?: Params) => t(lang, key, params);
}
