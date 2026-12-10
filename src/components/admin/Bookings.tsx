"use client";

import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { DateTime } from "luxon";
import { useState } from "react";
import { api, qs } from "@/lib/api";
import { errText, fmtDate, fmtMoney, fmtTime, pick, todayIn, useT } from "@/lib/i18n";
import { confirmDialog, haptic, openExternal } from "@/lib/telegram";
import type { BookingDto, Catalog } from "@/lib/types";
import type { Lang } from "@/locales";
import { Button, Card, Check, ErrorBox, Field, Input, Modal, Select, Spinner, StatusChip, Textarea, useToast } from "../ui";

type Action = "confirm" | "decline" | "cancel" | "complete" | "no_show";

interface AdminCatalog {
  services: Catalog["services"];
  masters: { id: number; name: string; active: boolean; serviceIds: number[] }[];
}
export const useAdminCatalog = () => useQuery({ queryKey: ["admin-catalog"], queryFn: () => api<AdminCatalog & { categories: Catalog["categories"] }>("admin/catalog") });
export const useSettings = () => useQuery({ queryKey: ["admin-settings"], queryFn: () => api<{ timezone: string; currency: string; businessName: string; defaultLanguage: Lang; activeLanguages: Lang[] }>("admin/settings") });

/** One booking with the actions allowed for the role. Used by the admin list and the master panel. */
export function BookingCard({ b, base, tz, currency }: { b: BookingDto; base: "admin" | "master"; tz: string; currency: string }) {
  const { t, lang } = useT();
  const qc = useQueryClient();
  const toast = useToast((s) => s.show);
  const act = useMutation({
    mutationFn: (action: Action) => api(`${base}/bookings/${b.id}/status`, { method: "POST", body: { action } }),
    onSuccess: () => {
      haptic("success");
      qc.invalidateQueries({ queryKey: [base, "bookings"] });
      qc.invalidateQueries({ queryKey: ["dashboard"] });
    },
    onError: (e) => toast(errText(e, t), "err"),
  });
  const [now] = useState(() => Date.now());
  const started = new Date(b.startAt).getTime() <= now;
  const btn = (action: Action, label: string, variant: "primary" | "secondary" | "danger" = "secondary") => (
    <Button key={action} size="sm" variant={variant} disabled={act.isPending} onClick={async () => {
      if (action === "cancel" && !(await confirmDialog(t("adm.bk.cancelConfirm")))) return;
      act.mutate(action);
    }}>
      {label}
    </Button>
  );
  return (
    <Card className="space-y-1.5">
      <div className="flex items-start justify-between gap-2">
        <div className="font-medium">
          {fmtDate(b.startAt, tz, lang)} · {fmtTime(b.startAt, tz)}–{fmtTime(b.endAt, tz)}
        </div>
        <StatusChip status={b.status} />
      </div>
      <div className="text-sm">
        <b>{b.clientName}</b> {b.clientPhone && <a className="text-accent" href={`tel:${b.clientPhone}`}>{b.clientPhone}</a>}
      </div>
      <div className="text-sm">{b.items.map((i) => pick(i, lang)).join(", ")}</div>
      <div className="text-xs text-hint">
        #{b.id} · {b.masterName} · {fmtMoney(b.totalPrice, currency, lang)} · {b.source === "admin" ? "✍️" : "📱"}
      </div>
      {b.comment && <div className="rounded-lg bg-bg px-2 py-1 text-sm text-hint">💬 {b.comment}</div>}
      <div className="flex flex-wrap gap-2 pt-1">
        {b.status === "pending" && [btn("confirm", t("adm.bk.confirm"), "primary"), btn("decline", t("adm.bk.decline"))]}
        {["confirmed", "completed", "no_show"].includes(b.status) && started && (
          <>
            {b.status !== "completed" && btn("complete", t("adm.bk.complete"), b.status === "confirmed" ? "primary" : "secondary")}
            {b.status !== "no_show" && btn("no_show", t("adm.bk.noShow"))}
          </>
        )}
        {base === "admin" && ["pending", "confirmed"].includes(b.status) && btn("cancel", t("adm.bk.cancel"), "danger")}
      </div>
    </Card>
  );
}

export function BookingsAdmin() {
  const { t } = useT();
  const settings = useSettings();
  const catalog = useAdminCatalog();
  const toast = useToast((s) => s.show);
  const tz = settings.data?.timezone ?? "UTC";
  const [f, setF] = useState({ from: "", to: "", masterId: "", status: "", q: "" });
  const [creating, setCreating] = useState(false);
  const from = f.from || (settings.data ? todayIn(tz) : "");

  const list = useQuery({
    queryKey: ["admin", "bookings", { ...f, from }],
    queryFn: () => api<{ rows: BookingDto[]; total: number }>(`admin/bookings${qs({ from, to: f.to, masterId: f.masterId, status: f.status, q: f.q, limit: 200 })}`),
    enabled: !!settings.data,
  });

  const exportXlsx = useMutation({
    mutationFn: () => api<{ url: string }>("admin/export/link", { method: "POST", body: { kind: "bookings", from: from || undefined, to: f.to || undefined, status: f.status || undefined, masterId: f.masterId ? Number(f.masterId) : undefined } }),
    onSuccess: (r) => openExternal(r.url),
    onError: (e) => toast(errText(e, t), "err"),
  });

  return (
    <div className="space-y-3">
      <div className="flex flex-wrap items-end gap-2">
        <Button onClick={() => setCreating(true)}>＋ {t("adm.bk.new")}</Button>
        <Button variant="secondary" onClick={() => exportXlsx.mutate()}>⬇ Excel</Button>
      </div>
      <Card className="grid grid-cols-2 gap-2 md:grid-cols-5">
        <Field label={t("adm.bk.from")}><Input type="date" value={from} onChange={(e) => setF({ ...f, from: e.target.value })} /></Field>
        <Field label={t("adm.bk.to")}><Input type="date" value={f.to} onChange={(e) => setF({ ...f, to: e.target.value })} /></Field>
        <Field label={t("adm.bk.master")}>
          <Select value={f.masterId} onChange={(e) => setF({ ...f, masterId: e.target.value })}>
            <option value="">{t("app.all")}</option>
            {catalog.data?.masters.map((m) => <option key={m.id} value={m.id}>{m.name}</option>)}
          </Select>
        </Field>
        <Field label={t("adm.bk.status")}>
          <Select value={f.status} onChange={(e) => setF({ ...f, status: e.target.value })}>
            <option value="">{t("adm.bk.all")}</option>
            {["pending", "confirmed", "completed", "no_show", "cancelled", "declined"].map((s) => <option key={s} value={s}>{t(`status.${s}` as "status.pending")}</option>)}
          </Select>
        </Field>
        <Field label={t("adm.bk.search")}><Input value={f.q} onChange={(e) => setF({ ...f, q: e.target.value })} /></Field>
      </Card>
      {list.isLoading && <Spinner />}
      {list.error && <ErrorBox message={errText(list.error, t)} onRetry={() => list.refetch()} />}
      {list.data && <div className="text-xs text-hint">{t("adm.bk.total", { n: list.data.total })}</div>}
      {list.data?.rows.length === 0 && <p className="py-8 text-center text-hint">{t("adm.bk.empty")}</p>}
      <div className="grid gap-3 md:grid-cols-2">
        {list.data?.rows.map((b) => <BookingCard key={b.id} b={b} base="admin" tz={tz} currency={String(settings.data?.currency ?? "")} />)}
      </div>
      {creating && catalog.data && <ManualBooking tz={tz} catalog={catalog.data} onClose={() => setCreating(false)} />}
    </div>
  );
}

function ManualBooking({ tz, catalog, onClose }: { tz: string; catalog: AdminCatalog; onClose: () => void }) {
  const { t, lang } = useT();
  const qc = useQueryClient();
  const toast = useToast((s) => s.show);
  const [masterId, setMasterId] = useState<number>(catalog.masters.find((m) => m.active)?.id ?? 0);
  const [serviceIds, setServiceIds] = useState<number[]>([]);
  const [dt, setDt] = useState(DateTime.now().setZone(tz).plus({ hours: 1 }).startOf("hour").toFormat("yyyy-MM-dd'T'HH:mm"));
  const [name, setName] = useState("");
  const [phone, setPhone] = useState("");
  const [comment, setComment] = useState("");
  const master = catalog.masters.find((m) => m.id === masterId);
  const svc = catalog.services.filter((s) => s.active && master?.serviceIds.includes(s.id));

  const create = useMutation({
    mutationFn: () => api("admin/bookings", { method: "POST", body: { masterId, serviceIds, startAt: DateTime.fromISO(dt, { zone: tz }).toUTC().toISO(), name, phone, comment: comment || undefined } }),
    onSuccess: () => {
      qc.invalidateQueries({ queryKey: ["admin", "bookings"] });
      onClose();
    },
    onError: (e) => toast(errText(e, t), "err"),
  });
  return (
    <Modal title={t("adm.bk.new")} onClose={onClose}>
      <div className="space-y-3">
        <p className="text-xs text-hint">{t("adm.bk.manualHint")}</p>
        <Field label={t("adm.bk.master")}>
          <Select value={masterId} onChange={(e) => { setMasterId(Number(e.target.value)); setServiceIds([]); }}>
            {catalog.masters.filter((m) => m.active).map((m) => <option key={m.id} value={m.id}>{m.name}</option>)}
          </Select>
        </Field>
        <Field label={t("adm.bk.services")}>
          <div>{svc.map((s) => <Check key={s.id} label={`${pick(s, lang)} · ${t("app.min", { n: s.durationMin })}`} checked={serviceIds.includes(s.id)} onChange={(v) => setServiceIds(v ? [...serviceIds, s.id] : serviceIds.filter((x) => x !== s.id))} />)}</div>
        </Field>
        <Field label={t("adm.bk.datetime")} hint={tz}><Input type="datetime-local" value={dt} onChange={(e) => setDt(e.target.value)} /></Field>
        <Field label={t("adm.bk.client")}><Input value={name} onChange={(e) => setName(e.target.value)} /></Field>
        <Field label={t("adm.bk.phone")}><Input value={phone} onChange={(e) => setPhone(e.target.value)} inputMode="tel" /></Field>
        <Field label={t("adm.bk.comment")}><Textarea value={comment} onChange={(e) => setComment(e.target.value)} /></Field>
        <Button className="w-full" disabled={!name.trim() || serviceIds.length === 0 || create.isPending} onClick={() => create.mutate()}>{t("adm.bk.create")}</Button>
      </div>
    </Modal>
  );
}
