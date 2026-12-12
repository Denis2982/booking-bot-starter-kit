"use client";

import { useMutation, useQueryClient } from "@tanstack/react-query";
import { useState } from "react";
import { api } from "@/lib/api";
import { errText, fmtMoney, pick, useT } from "@/lib/i18n";
import { confirmDialog } from "@/lib/telegram";
import type { CatalogCategory, CatalogService } from "@/lib/types";
import { translationLanguages, type Lang, type TKey } from "@/locales";
import { Button, Card, Check, ErrorBox, Field, Input, Modal, NumberInput, Select, Spinner, Textarea, useToast } from "../ui";
import { useAdminCatalog, useSettings } from "./Bookings";

type ServiceForm = Omit<Partial<CatalogService>, "price"> & { price?: string };
const nameFieldByLang = { ru: "nameRu", en: "nameEn", uk: "nameUk" } as const;
const descriptionFieldByLang = { ru: "descriptionRu", en: "descriptionEn", uk: "descriptionUk" } as const;
const nameLabelByLang: Record<Lang, TKey> = { ru: "adm.svc.nameRu", en: "adm.svc.nameEn", uk: "adm.svc.nameUk" };
const descriptionLabelByLang: Record<Lang, TKey> = { ru: "adm.svc.descriptionRu", en: "adm.svc.descriptionEn", uk: "adm.svc.descriptionUk" };

export function Catalog() {
  const { t, lang } = useT();
  const qc = useQueryClient();
  const toast = useToast((s) => s.show);
  const cat = useAdminCatalog();
  const settings = useSettings();
  const [svc, setSvc] = useState<ServiceForm | null>(null);
  const [cg, setCg] = useState<Partial<CatalogCategory> | null>(null);
  const [checkingServiceImpact, setCheckingServiceImpact] = useState(false);
  const refresh = () => qc.invalidateQueries({ queryKey: ["admin-catalog"] });
  const onError = (e: unknown) => toast(errText(e, t), "err");
  const currency = String(settings.data?.currency ?? "");
  const primaryLanguage = settings.data?.defaultLanguage ?? "ru";
  const activeLanguages = settings.data?.activeLanguages ?? ["ru", "en"];
  const enabledTranslationLanguages = translationLanguages(activeLanguages, primaryLanguage);
  const primaryLanguageHint = t("adm.svc.primaryLanguage", { language: t(`lang.${primaryLanguage}`) });

  const saveSvc = useMutation({
    mutationFn: (s: ServiceForm) =>
      api(s.id ? `admin/services/${s.id}` : "admin/services", {
        method: s.id ? "PUT" : "POST",
        body: {
          categoryId: s.categoryId ?? null,
          name: s.name,
          nameRu: primaryLanguage === "ru" ? s.name || null : s.nameRu || null,
          nameEn: primaryLanguage === "en" ? s.name || null : s.nameEn || null,
          nameUk: primaryLanguage === "uk" ? s.name || null : s.nameUk || null,
          description: s.description ?? "",
          descriptionRu: primaryLanguage === "ru" ? s.description ?? "" : s.descriptionRu ?? "",
          descriptionEn: primaryLanguage === "en" ? s.description ?? "" : s.descriptionEn ?? "",
          descriptionUk: primaryLanguage === "uk" ? s.description ?? "" : s.descriptionUk ?? "",
          durationMin: Number(s.durationMin),
          price: Number(s.price ?? 0),
          active: s.active ?? true,
          sortOrder: s.sortOrder ?? 0,
        },
      }),
    onSuccess: () => { setSvc(null); refresh(); },
    onError,
  });
  const delSvc = useMutation({
    mutationFn: (id: number) => api<{ result: string }>(`admin/services/${id}`, { method: "DELETE" }),
    onSuccess: (r) => { if (r.result === "deactivated") toast(t("adm.svc.deactivated")); refresh(); },
    onError,
  });
  const saveService = async (service: ServiceForm) => {
    const current = service.id ? cat.data?.services.find((item) => item.id === service.id) : undefined;
    if (current?.active && service.active === false) {
      setCheckingServiceImpact(true);
      try {
        const { upcomingBookings } = await api<{ upcomingBookings: number }>(`admin/services/${service.id}/deactivation-impact`);
        if (upcomingBookings > 0 && !(await confirmDialog(t("adm.svc.deactivateUpcomingConfirm", { n: upcomingBookings })))) return;
      } catch (e) {
        onError(e);
        return;
      } finally {
        setCheckingServiceImpact(false);
      }
    }
    saveSvc.mutate(service);
  };
  const removeService = async (serviceId: number) => {
    setCheckingServiceImpact(true);
    try {
      const { upcomingBookings } = await api<{ upcomingBookings: number }>(`admin/services/${serviceId}/deactivation-impact`);
      const confirmText = upcomingBookings > 0
        ? t("adm.svc.deactivateUpcomingConfirm", { n: upcomingBookings })
        : t("adm.svc.deleteConfirm");
      if (await confirmDialog(confirmText)) delSvc.mutate(serviceId);
    } catch (e) {
      onError(e);
    } finally {
      setCheckingServiceImpact(false);
    }
  };
  const restoreSvc = useMutation({
    mutationFn: (service: CatalogService) =>
      api(`admin/services/${service.id}`, {
        method: "PUT",
        body: {
          categoryId: service.categoryId,
          name: service.name,
          nameRu: service.nameRu,
          nameEn: service.nameEn,
          nameUk: service.nameUk,
          description: service.description,
          descriptionRu: service.descriptionRu,
          descriptionEn: service.descriptionEn,
          descriptionUk: service.descriptionUk,
          durationMin: service.durationMin,
          price: service.price,
          active: true,
          sortOrder: service.sortOrder,
        },
      }),
    onSuccess: () => { toast(t("adm.svc.restored")); refresh(); },
    onError,
  });
  const saveCg = useMutation({
    mutationFn: (c: Partial<CatalogCategory>) => api(c.id ? `admin/categories/${c.id}` : "admin/categories", {
      method: c.id ? "PUT" : "POST",
      body: {
        name: c.name,
        nameRu: primaryLanguage === "ru" ? c.name || null : c.nameRu || null,
        nameEn: primaryLanguage === "en" ? c.name || null : c.nameEn || null,
        nameUk: primaryLanguage === "uk" ? c.name || null : c.nameUk || null,
        sortOrder: c.sortOrder ?? 0,
      },
    }),
    onSuccess: () => { setCg(null); refresh(); },
    onError,
  });
  const delCg = useMutation({ mutationFn: (id: number) => api(`admin/categories/${id}`, { method: "DELETE" }), onSuccess: refresh, onError });

  if (cat.isLoading) return <Spinner />;
  if (cat.error || !cat.data) return <ErrorBox message={errText(cat.error, t)} />;
  const { services, categories } = cat.data;
  const validPrice =
    svc?.price !== undefined &&
    svc.price.trim() !== "" &&
    Number.isInteger(Number(svc.price)) &&
    Number(svc.price) >= 0 &&
    Number(svc.price) <= 100_000_000;

  return (
    <div className="space-y-4">
      <div className="flex flex-wrap gap-2">
        <Button onClick={() => setSvc({ active: true, durationMin: 60, price: "" })}>＋ {t("adm.svc.new")}</Button>
        <Button variant="secondary" onClick={() => setCg({})}>＋ {t("adm.svc.newCategory")}</Button>
      </div>

      <div className="flex flex-wrap gap-2">
        {categories.map((c) => (
          <span key={c.id} className="rounded-full bg-card px-3 py-1 text-sm border border-line">
            <button onClick={() => setCg(c)}>{pick(c, lang)}</button>
            <button className="ml-2 text-danger" onClick={async () => (await confirmDialog(t("adm.svc.deleteConfirm"))) && delCg.mutate(c.id)}>✕</button>
          </span>
        ))}
      </div>

      <div className="grid gap-3 md:grid-cols-2">
        {services.map((s) => (
          <Card key={s.id} className={`space-y-1 ${s.active ? "" : "border-dashed border-hint/50"}`}>
            <div className="flex items-start justify-between gap-2">
              <div className="flex min-w-0 items-center gap-2">
                <b className="truncate">{pick(s, lang)}</b>
                {!s.active && <span className="shrink-0 rounded-full bg-line px-2 py-0.5 text-xs text-hint">{t("adm.svc.archived")}</span>}
              </div>
              <span className="whitespace-nowrap text-sm">{fmtMoney(s.price, currency, lang)}</span>
            </div>
            <div className="text-xs text-hint">
              {t("app.min", { n: s.durationMin })} · {pick(categories.find((c) => c.id === s.categoryId) ?? { name: t("adm.svc.noCategory") }, lang)}
            </div>
            <div className="flex gap-2 pt-1">
              <Button size="sm" variant="secondary" onClick={() => setSvc({ ...s, price: String(s.price) })}>{t("app.edit")}</Button>
              {s.active ? (
                <Button size="sm" variant="ghost" className="text-danger!" disabled={delSvc.isPending || checkingServiceImpact} onClick={() => removeService(s.id)}>{t("app.delete")}</Button>
              ) : (
                <Button size="sm" variant="secondary" disabled={restoreSvc.isPending} onClick={() => restoreSvc.mutate(s)}>{t("adm.svc.restore")}</Button>
              )}
            </div>
          </Card>
        ))}
      </div>

      {svc && (
        <Modal title={svc.id ? t("app.edit") : t("adm.svc.new")} onClose={() => setSvc(null)}>
          <div className="space-y-3">
            <Field label={t("adm.svc.name")} hint={primaryLanguageHint}><Input value={svc.name ?? ""} onChange={(e) => setSvc({ ...svc, name: e.target.value })} /></Field>
            {enabledTranslationLanguages.map((language) => {
              const field = nameFieldByLang[language];
              return <Field key={language} label={t(nameLabelByLang[language])}><Input value={svc[field] ?? ""} onChange={(e) => setSvc({ ...svc, [field]: e.target.value })} /></Field>;
            })}
            <Field label={t("adm.svc.category")}>
              <Select value={svc.categoryId ?? ""} onChange={(e) => setSvc({ ...svc, categoryId: e.target.value ? Number(e.target.value) : null })}>
                <option value="">{t("adm.svc.noCategory")}</option>
                {categories.map((c) => <option key={c.id} value={c.id}>{pick(c, lang)}</option>)}
              </Select>
            </Field>
            <div className="grid grid-cols-2 gap-2">
              <Field label={t("adm.svc.duration")}><NumberInput min={5} step={5} value={svc.durationMin ?? ""} onChange={(e) => setSvc({ ...svc, durationMin: Number(e.target.value) })} /></Field>
              <Field label={`${t("adm.svc.price")}, ${currency}`}><NumberInput min={0} step={1} placeholder="0" value={svc.price ?? ""} onChange={(e) => setSvc({ ...svc, price: e.target.value })} /></Field>
            </div>
            <Field label={t("adm.svc.description")} hint={primaryLanguageHint}><Textarea maxLength={1000} value={svc.description ?? ""} onChange={(e) => setSvc({ ...svc, description: e.target.value })} /></Field>
            {enabledTranslationLanguages.map((language) => {
              const field = descriptionFieldByLang[language];
              return <Field key={language} label={t(descriptionLabelByLang[language])}><Textarea maxLength={1000} value={svc[field] ?? ""} onChange={(e) => setSvc({ ...svc, [field]: e.target.value })} /></Field>;
            })}
            <Check label={t("adm.svc.active")} checked={svc.active ?? true} onChange={(v) => setSvc({ ...svc, active: v })} />
            <Button className="w-full" disabled={!svc.name?.trim() || !svc.durationMin || !validPrice || saveSvc.isPending || checkingServiceImpact} onClick={() => saveService(svc)}>{t("app.save")}</Button>
          </div>
        </Modal>
      )}

      {cg && (
        <Modal title={cg.id ? t("app.edit") : t("adm.svc.newCategory")} onClose={() => setCg(null)}>
          <div className="space-y-3">
            <Field label={t("adm.svc.name")} hint={primaryLanguageHint}><Input value={cg.name ?? ""} onChange={(e) => setCg({ ...cg, name: e.target.value })} /></Field>
            {enabledTranslationLanguages.map((language) => {
              const field = nameFieldByLang[language];
              return <Field key={language} label={t(nameLabelByLang[language])}><Input value={cg[field] ?? ""} onChange={(e) => setCg({ ...cg, [field]: e.target.value })} /></Field>;
            })}
            <Field label={t("adm.svc.sortOrder")}><NumberInput value={cg.sortOrder ?? 0} onChange={(e) => setCg({ ...cg, sortOrder: Number(e.target.value) })} /></Field>
            <Button className="w-full" disabled={!cg.name?.trim() || saveCg.isPending} onClick={() => saveCg.mutate(cg)}>{t("app.save")}</Button>
          </div>
        </Modal>
      )}
    </div>
  );
}
