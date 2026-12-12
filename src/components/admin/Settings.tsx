"use client";

import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { useEffect, useState } from "react";
import { api } from "@/lib/api";
import { errText, useT } from "@/lib/i18n";
import { openExternal } from "@/lib/telegram";
import { type Lang } from "@/locales";
import { Button, Card, Check, ErrorBox, Field, Input, NumberInput, Select, Spinner, useToast } from "../ui";

interface S {
  businessName: string;
  businessAddress: string;
  businessPhone: string;
  timezone: string;
  slotStepMin: number;
  bufferMin: number;
  minNoticeMin: number;
  maxAdvanceDays: number;
  cancelBeforeHours: number;
  confirmationMode: "auto" | "manual";
  reminder24hEnabled: boolean;
  reminder2hEnabled: boolean;
  maxActiveBookings: number;
  pendingAutocancelMin: number;
  digestHour: number;
  currency: string;
  defaultLanguage: Lang;
}
interface AdminRow {
  telegramId: number;
  name: string;
  fromEnv: boolean;
}

export function Settings() {
  const { t } = useT();
  const qc = useQueryClient();
  const toast = useToast((s) => s.show);
  const q = useQuery({ queryKey: ["admin-settings"], queryFn: () => api<S & { id: number; activeLanguages: Lang[] }>("admin/settings") });
  const admins = useQuery({ queryKey: ["admin-admins"], queryFn: () => api<AdminRow[]>("admin/admins") });
  const [s, setS] = useState<S | null>(null);
  const [activeLanguages, setActiveLanguages] = useState<Lang[]>([]);
  const [newAdmin, setNewAdmin] = useState("");
  const [period, setPeriod] = useState({ from: "", to: "" });
  useEffect(() => {
    if (q.data) {
      const { id: _id, activeLanguages: enabledLanguages, ...rest } = q.data;
      void _id;
      // eslint-disable-next-line react-hooks/set-state-in-effect
      setS(rest);
      setActiveLanguages(enabledLanguages);
    }
  }, [q.data]);

  const onError = (e: unknown) => toast(errText(e, t), "err");
  const save = useMutation({
    mutationFn: () => api("admin/settings", { method: "PUT", body: s }),
    onSuccess: () => {
      toast(t("app.saved"));
      qc.invalidateQueries({ queryKey: ["admin-settings"] });
      qc.invalidateQueries({ queryKey: ["catalog"] });
    },
    onError,
  });
  const addAdmin = useMutation({
    mutationFn: () => api("admin/admins", { method: "POST", body: { telegramId: Number(newAdmin) } }),
    onSuccess: () => { setNewAdmin(""); qc.invalidateQueries({ queryKey: ["admin-admins"] }); },
    onError,
  });
  const delAdmin = useMutation({
    mutationFn: (id: number) => api(`admin/admins/${id}`, { method: "DELETE" }),
    onSuccess: () => qc.invalidateQueries({ queryKey: ["admin-admins"] }),
    onError,
  });
  const exp = useMutation({
    mutationFn: (kind: "bookings" | "clients") => api<{ url: string }>("admin/export/link", { method: "POST", body: { kind, from: period.from || undefined, to: period.to || undefined } }),
    onSuccess: (r) => openExternal(r.url),
    onError,
  });

  if (q.error) return <ErrorBox message={errText(q.error, t)} onRetry={() => q.refetch()} />;
  if (q.isLoading || !s) return <Spinner />;
  const str = (k: keyof S) => (e: React.ChangeEvent<HTMLInputElement>) => setS({ ...s, [k]: e.target.value });

  return (
    <div className="grid gap-4 md:grid-cols-2">
      <Card className="space-y-3">
        <b>{t("adm.set.business")}</b>
        <Field label={t("adm.set.name")}><Input value={s.businessName} onChange={str("businessName")} /></Field>
        <Field label={t("adm.set.address")}><Input value={s.businessAddress} onChange={str("businessAddress")} /></Field>
        <Field label={t("adm.set.phone")}><Input value={s.businessPhone} onChange={str("businessPhone")} /></Field>
        <div className="grid grid-cols-2 gap-2">
          <Field label={t("adm.set.currency")}><Input value={s.currency} onChange={str("currency")} /></Field>
          <Field label={t("adm.set.lang")}>
            <Select value={s.defaultLanguage} onChange={(e) => setS({ ...s, defaultLanguage: e.target.value as Lang })}>
              {activeLanguages.map((language) => <option key={language} value={language}>{t(`lang.${language}`)}</option>)}
            </Select>
          </Field>
        </div>
      </Card>

      <Card className="space-y-3">
        <b>{t("adm.set.booking")}</b>
        <Field label={t("adm.set.timezone")}><Input value={s.timezone} onChange={str("timezone")} placeholder="Europe/Moscow" /></Field>
        <div className="grid grid-cols-2 gap-2">
          <Field label={t("adm.set.step")} labelClassName="min-h-10">
            <Select value={s.slotStepMin} onChange={(e) => setS({ ...s, slotStepMin: Number(e.target.value) })}>
              {[15, 30, 60].map((n) => <option key={n} value={n}>{n}</option>)}
            </Select>
          </Field>
          <Field label={t("adm.set.buffer")}><NumberInput min={0} value={s.bufferMin} onChange={(e) => setS({ ...s, bufferMin: Number(e.target.value) })} /></Field>
          <Field label={t("adm.set.minNotice")}><NumberInput min={0} value={s.minNoticeMin} onChange={(e) => setS({ ...s, minNoticeMin: Number(e.target.value) })} /></Field>
          <Field label={t("adm.set.maxAdvance")}><NumberInput min={1} value={s.maxAdvanceDays} onChange={(e) => setS({ ...s, maxAdvanceDays: Number(e.target.value) })} /></Field>
          <Field label={t("adm.set.cancelBefore")}><NumberInput min={0} value={s.cancelBeforeHours} onChange={(e) => setS({ ...s, cancelBeforeHours: Number(e.target.value) })} /></Field>
          <Field label={t("adm.set.maxActive")}><NumberInput min={1} value={s.maxActiveBookings} onChange={(e) => setS({ ...s, maxActiveBookings: Number(e.target.value) })} /></Field>
        </div>
        <Field label={t("adm.set.confirmation")}>
          <Select value={s.confirmationMode} onChange={(e) => setS({ ...s, confirmationMode: e.target.value as "auto" | "manual" })}>
            <option value="auto">{t("adm.set.auto")}</option>
            <option value="manual">{t("adm.set.manual")}</option>
          </Select>
        </Field>
        <Field label={t("adm.set.autocancel")}><NumberInput min={0} value={s.pendingAutocancelMin} onChange={(e) => setS({ ...s, pendingAutocancelMin: Number(e.target.value) })} /></Field>
      </Card>

      <Card className="space-y-2">
        <b>{t("adm.set.reminders")}</b>
        <Check label={t("adm.set.reminder24")} checked={s.reminder24hEnabled} onChange={(v) => setS({ ...s, reminder24hEnabled: v })} />
        <Check label={t("adm.set.reminder2")} checked={s.reminder2hEnabled} onChange={(v) => setS({ ...s, reminder2hEnabled: v })} />
        <Field label={t("adm.set.digestHour")}><NumberInput min={0} max={23} value={s.digestHour} onChange={(e) => setS({ ...s, digestHour: Number(e.target.value) })} /></Field>
      </Card>

      <Card className="space-y-2">
        <b>{t("adm.set.admins")}</b>
        {admins.isLoading && <Spinner />}
        {admins.error && <ErrorBox message={errText(admins.error, t)} onRetry={() => admins.refetch()} />}
        {admins.data?.map((a) => (
          <div key={a.telegramId} className="flex items-center justify-between rounded-lg bg-bg px-3 py-1.5 text-sm">
            <span>{a.telegramId} {a.name && `· ${a.name}`} {a.fromEnv && <i className="text-hint">({t("adm.set.fromEnv")})</i>}</span>
            {!a.fromEnv && <button className="text-danger" onClick={() => delAdmin.mutate(a.telegramId)}>✕</button>}
          </div>
        ))}
        <div className="flex gap-2">
          <Input inputMode="numeric" placeholder={t("adm.set.addAdmin")} value={newAdmin} onChange={(e) => setNewAdmin(e.target.value.replace(/\D/g, ""))} />
          <Button variant="secondary" disabled={!newAdmin} onClick={() => addAdmin.mutate()}>{t("app.add")}</Button>
        </div>
      </Card>

      <Card className="space-y-2 md:col-span-2">
        <b>{t("adm.set.export")}</b>
        <p className="text-xs text-hint">{t("adm.set.exportHint")}</p>
        <div className="grid grid-cols-2 gap-2">
          <Field label={t("adm.bk.from")}><Input type="date" value={period.from} onChange={(e) => setPeriod({ ...period, from: e.target.value })} /></Field>
          <Field label={t("adm.bk.to")}><Input type="date" value={period.to} onChange={(e) => setPeriod({ ...period, to: e.target.value })} /></Field>
        </div>
        <div className="flex flex-wrap gap-2">
          <Button variant="secondary" onClick={() => exp.mutate("bookings")}>⬇ {t("adm.set.exportBookings")}</Button>
          <Button variant="secondary" onClick={() => exp.mutate("clients")}>⬇ {t("adm.set.exportClients")}</Button>
        </div>
      </Card>

      <div className="md:col-span-2">
        <Button className="w-full" disabled={save.isPending} onClick={() => save.mutate()}>{t("app.save")}</Button>
      </div>
    </div>
  );
}
