"use client";

import { useMutation, useQueryClient } from "@tanstack/react-query";
import { useState } from "react";
import { api } from "@/lib/api";
import { errText, pick, useT } from "@/lib/i18n";
import { confirmDialog } from "@/lib/telegram";
import { Button, Card, Check, ErrorBox, Field, Input, Modal, Spinner, Textarea, useToast } from "../ui";
import { useAdminCatalog, useSettings } from "./Bookings";
import { ScheduleEditor } from "./ScheduleEditor";

interface MasterRow {
  id: number;
  name: string;
  bio: string;
  active: boolean;
  telegramId: number | null;
  inviteToken: string | null;
  inviteLink: string | null;
  serviceIds: number[];
  sortOrder: number;
}

export function Masters() {
  const { t, lang } = useT();
  const qc = useQueryClient();
  const toast = useToast((s) => s.show);
  const cat = useAdminCatalog();
  const settings = useSettings();
  const [edit, setEdit] = useState<Partial<MasterRow> | null>(null);
  const [sched, setSched] = useState<MasterRow | null>(null);
  const [invite, setInvite] = useState<string | null>(null);
  const refresh = () => qc.invalidateQueries({ queryKey: ["admin-catalog"] });
  const onError = (e: unknown) => toast(errText(e, t), "err");

  const save = useMutation({
    mutationFn: (m: Partial<MasterRow>) =>
      api(m.id ? `admin/masters/${m.id}` : "admin/masters", {
        method: m.id ? "PUT" : "POST",
        body: { name: m.name, bio: m.bio ?? "", active: m.active ?? true, telegramId: m.telegramId || null, sortOrder: m.sortOrder ?? 0, serviceIds: m.serviceIds ?? [] },
      }),
    onSuccess: () => { setEdit(null); refresh(); },
    onError,
  });
  const del = useMutation({ mutationFn: (id: number) => api(`admin/masters/${id}`, { method: "DELETE" }), onSuccess: refresh, onError });
  const unlink = useMutation({ mutationFn: (id: number) => api(`admin/masters/${id}/unlink`, { method: "POST" }), onSuccess: refresh, onError });
  const inv = useMutation({
    mutationFn: (id: number) => api<{ link: string }>(`admin/masters/${id}/invite`, { method: "POST" }),
    onSuccess: (r) => { setInvite(r.link); refresh(); },
    onError,
  });

  if (cat.isLoading) return <Spinner />;
  if (cat.error || !cat.data) return <ErrorBox message={errText(cat.error, t)} />;
  const masters = cat.data.masters as unknown as MasterRow[];

  return (
    <div className="space-y-3">
      <Button onClick={() => setEdit({ active: true, serviceIds: [] })}>＋ {t("adm.m.new")}</Button>
      <div className="grid gap-3 md:grid-cols-2">
        {masters.map((m) => (
          <Card key={m.id} className="space-y-2">
            <div className="flex items-center justify-between">
              <b>{m.name}</b>
              <span className={`text-xs ${m.telegramId ? "text-ok" : "text-hint"}`}>{m.telegramId ? `✓ ${t("adm.m.linked")}` : t("adm.m.notLinked")}</span>
            </div>
            {!m.active && <div className="text-xs text-warn">⏸ {t("adm.m.active")}: {t("app.no")}</div>}
            <div className="text-xs text-hint">{cat.data.services.filter((s) => m.serviceIds.includes(s.id)).map((s) => pick(s, lang)).join(", ")}</div>
            <div className="flex flex-wrap gap-2">
              <Button size="sm" variant="secondary" onClick={() => setEdit(m)}>{t("app.edit")}</Button>
              <Button size="sm" variant="secondary" onClick={() => setSched(m)}>🗓 {t("adm.m.schedule")}</Button>
              <Button size="sm" variant="secondary" onClick={() => inv.mutate(m.id)}>🔗 {t("adm.m.invite")}</Button>
              {m.telegramId && <Button size="sm" variant="ghost" onClick={() => unlink.mutate(m.id)}>{t("adm.m.unlink")}</Button>}
              <Button size="sm" variant="ghost" className="text-danger!" onClick={async () => (await confirmDialog(t("adm.svc.deleteConfirm"))) && del.mutate(m.id)}>{t("app.delete")}</Button>
            </div>
          </Card>
        ))}
      </div>

      {invite && (
        <Modal title={t("adm.m.invite")} onClose={() => setInvite(null)}>
          <p className="mb-2 text-sm text-hint">{t("adm.m.inviteHint")}</p>
          <Input readOnly value={invite} onFocus={(e) => e.target.select()} />
          <Button className="mt-3 w-full" onClick={() => { navigator.clipboard?.writeText(invite); toast(t("adm.m.copied")); }}>{t("adm.m.copy")}</Button>
        </Modal>
      )}

      {sched && (
        <Modal title={`${t("adm.m.schedule")}: ${sched.name}`} onClose={() => setSched(null)}>
          <ScheduleEditor path={`admin/masters/${sched.id}/schedule`} tz={settings.data?.timezone ?? "UTC"} />
        </Modal>
      )}

      {edit && (
        <Modal title={edit.id ? t("app.edit") : t("adm.m.new")} onClose={() => setEdit(null)}>
          <div className="space-y-3">
            <Field label={t("adm.m.name")}><Input value={edit.name ?? ""} onChange={(e) => setEdit({ ...edit, name: e.target.value })} /></Field>
            <Field label={t("adm.m.bio")}><Textarea value={edit.bio ?? ""} onChange={(e) => setEdit({ ...edit, bio: e.target.value })} /></Field>
            <Field label={t("adm.m.telegramId")}><Input inputMode="numeric" value={edit.telegramId ?? ""} onChange={(e) => setEdit({ ...edit, telegramId: e.target.value ? Number(e.target.value.replace(/\D/g, "")) : null })} /></Field>
            <Check label={t("adm.m.active")} checked={edit.active ?? true} onChange={(v) => setEdit({ ...edit, active: v })} />
            <Field label={t("adm.m.services")}>
              <div>
                {cat.data.services.map((s) => (
                  <Check key={s.id} label={pick(s, lang)} checked={!!edit.serviceIds?.includes(s.id)} onChange={(v) => setEdit({ ...edit, serviceIds: v ? [...(edit.serviceIds ?? []), s.id] : (edit.serviceIds ?? []).filter((x) => x !== s.id) })} />
                ))}
              </div>
            </Field>
            <Button className="w-full" disabled={!edit.name?.trim() || save.isPending} onClick={() => save.mutate(edit)}>{t("app.save")}</Button>
          </div>
        </Modal>
      )}
    </div>
  );
}
