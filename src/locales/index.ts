import { adminEn, adminRu } from "./admin";
import { en } from "./en";
import { ru, type LocaleKey as BaseKey } from "./ru";
import { uk, ukAdmin } from "./uk";

export const LANGS = ["ru", "en", "uk"] as const;
export type Lang = (typeof LANGS)[number];

const baseRu: Record<string, string> = { ...ru, ...adminRu };
const baseEn: Record<string, string> = { ...en, ...adminEn };
const baseUk: Record<string, string> = { ...uk, ...ukAdmin };
const dicts: Record<Lang, Record<string, string>> = { ru: baseRu, en: baseEn, uk: baseUk };

export type TKey = BaseKey | keyof typeof adminRu;
export type Params = Record<string, string | number | null | undefined>;

export function isLang(v: unknown): v is Lang {
  return typeof v === "string" && (LANGS as readonly string[]).includes(v);
}

export function isActiveLang(v: unknown, activeLanguages: readonly Lang[]): v is Lang {
  return isLang(v) && activeLanguages.includes(v);
}

export function translationLanguages(activeLanguages: readonly Lang[], primaryLanguage: Lang): Lang[] {
  return activeLanguages.filter((language) => language !== primaryLanguage);
}

export function parseActiveLanguages(value: string): Lang[] {
  const parsed = value.split(",").map((language) => language.trim());
  if (
    parsed.length === 0 ||
    parsed.some((language) => !isLang(language)) ||
    new Set(parsed).size !== parsed.length
  ) {
    throw new Error('ACTIVE_LANGUAGES must be a comma-separated list of unique values from "ru,en,uk"');
  }
  return parsed.filter(isLang);
}

export function activeDefaultLanguage(value: unknown, activeLanguages: readonly Lang[]): Lang {
  return isActiveLang(value, activeLanguages) ? value : activeLanguages[0] ?? "ru";
}

/** Map Telegram language_code to a supported language. */
export function langFromTelegram(
  code: string | undefined | null,
  fallback: Lang = "ru",
  activeLanguages: readonly Lang[] = LANGS,
): Lang {
  const defaultLanguage = activeDefaultLanguage(fallback, activeLanguages);
  if (!code) return defaultLanguage;
  const c = code.toLowerCase();
  const detected: Lang | undefined = c.startsWith("ru") ? "ru" : c.startsWith("en") ? "en" : c.startsWith("uk") ? "uk" : undefined;
  return isActiveLang(detected, activeLanguages) ? detected : defaultLanguage;
}

export function t(lang: Lang, key: TKey, params?: Params): string {
  const raw = dicts[lang][key] ?? dicts.ru[key] ?? key;
  if (!params) return raw;
  return raw.replace(/\{(\w+)\}/g, (_, k: string) => String(params[k] ?? ""));
}

export function makeT(lang: Lang) {
  return (key: TKey, params?: Params) => t(lang, key, params);
}
