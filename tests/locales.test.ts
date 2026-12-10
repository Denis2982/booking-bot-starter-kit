import { describe, expect, it } from "vitest";
import { fmtDateTime, fmtMoney, pick, pickDescription } from "@/lib/i18n";
import { adminRu } from "@/locales/admin";
import { ru } from "@/locales/ru";
import { activeDefaultLanguage, isLang, langFromTelegram, parseActiveLanguages, t, translationLanguages, type TKey } from "@/locales";

describe("active languages", () => {
  it("parses a unique, non-empty list of supported languages", () => {
    expect(parseActiveLanguages(" uk, en ")).toEqual(["uk", "en"]);
    expect(parseActiveLanguages("uk,en")).not.toContain("ru");
    expect(() => parseActiveLanguages("ru,ru")).toThrow("ACTIVE_LANGUAGES");
    expect(() => parseActiveLanguages("ru,fr")).toThrow("ACTIVE_LANGUAGES");
    expect(() => parseActiveLanguages("")).toThrow("ACTIVE_LANGUAGES");
  });

  it("detects Ukrainian only when enabled and otherwise uses the enabled business default", () => {
    expect(langFromTelegram("uk", "en", ["uk", "en"])).toBe("uk");
    expect(langFromTelegram("uk", "en", ["en"])).toBe("en");
    expect(langFromTelegram("be", "uk", ["uk", "en"])).toBe("uk");
    expect(langFromTelegram("fr", "ru", ["uk", "en"])).toBe("uk");
    expect(activeDefaultLanguage("ru", ["uk", "en"])).toBe("uk");
    expect(isLang("uk")).toBe(true);
    expect(isLang("be")).toBe(false);
  });

  it("only requests translations for active languages other than the business default", () => {
    expect(translationLanguages(["ru", "en"], "ru")).toEqual(["en"]);
    expect(translationLanguages(["uk", "en"], "uk")).toEqual(["en"]);
    expect(translationLanguages(["ru", "en", "uk"], "ru")).toEqual(["en", "uk"]);
  });

  it("has Ukrainian text for every base and admin translation key", () => {
    for (const key of [...Object.keys(ru), ...Object.keys(adminRu)]) {
      expect(t("uk", key as TKey)).not.toBe(key);
    }
  });
});

describe("Ukrainian formatting", () => {
  it("formats dates and numbers using the Ukrainian locale", () => {
    expect(fmtDateTime("2030-03-01T10:00:00Z", "UTC", "uk").toLowerCase()).toContain("бер");
    expect(fmtMoney(12345, "UAH", "uk")).toBe(`${(12345).toLocaleString("uk")} UAH`);
  });
});

describe("localized service descriptions", () => {
  const service = {
    name: "Primary name",
    nameRu: "Название",
    nameEn: "English name",
    nameUk: "Українська назва",
    description: "Основной текст",
    descriptionRu: "Опис російською",
    descriptionEn: "English text",
    descriptionUk: "",
  };

  it("selects names and descriptions by language, falling back to the primary value", () => {
    expect(pick(service, "ru")).toBe("Название");
    expect(pick(service, "en")).toBe("English name");
    expect(pick(service, "uk")).toBe("Українська назва");
    expect(pickDescription(service, "ru")).toBe("Опис російською");
    expect(pickDescription(service, "en")).toBe("English text");
    expect(pickDescription(service, "uk")).toBe("Основной текст");
  });
});
