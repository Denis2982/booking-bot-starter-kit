"use client";

import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { useEffect, useState } from "react";
import { api, qs } from "@/lib/api";
import { errText, fmtMoney, pick, useT } from "@/lib/i18n";
import { openExternal } from "@/lib/telegram";
import type { BookingDto } from "@/lib/types";
import { Button, Card, Check, ErrorBox, Field, Input, Modal, Spinner, StatusChip, Textarea, useToast } from "../ui";
import { useSettings } from "./Bookings";
import { fmtDateTime } from "@/lib/i18n";

interface ClientRow {
  id: number;
  telegramId: number | null;
  firstName: string;
  lastName: string;
  username: string | null;
  phone: string | null;
  notes: string;
  tags: string[];
  blacklisted: boolean;
  botBlocked: boolean;
  visits: number;
  noShows: number;
  total: number;
  spent: number;
  lastVisit: string | null;
}

export function Clients() {
  const { t, lang } = useT();
  const toast = useToast((s) => s.show);
  const settings = useSettings();
  const [q, setQ] = useState("");
  const [tag, setTag] = useState("");
  const [bl, setBl] = useState("");
  const [open, setOpen] = useState<number | null>(null);
  const tz = settings.data?.timezone ?? "UTC";
  const currency = String(settings.data?.currency ?? "");

  const list = useQuery({ queryKey: ["admin-clients", q, tag, bl], queryFn: () => api<ClientRow[]>(`admin/clients${qs({ q, tag, blacklisted: bl, limit: 200 })}`) });
  const tags = useQuery({ queryKey: ["admin-tags"], queryFn: () => api<string[]>("admin/clients/tags") });
  const exp = useMutation({
    mutationFn: () => api<{ url: string }>("admin/export/link", { method: "POST", body: { kind: "clients" } }),
    onSuccess: (r) => openExternal(r.url),
    onError: (e) => toast(errText(e, t), "err"),
  });

  return (
    <div className="space-y-3">
      <Card className="grid grid-cols-2 gap-2 md:grid-cols-4">
        <div className="col-span-2"><Field label={t("app.search")}><Input value={q} onChange={(e) => setQ(e.target.value)} placeholder={t("adm.cl.search")} /></Field></div>
        <Field label={t("adm.cl.tag")}>
          <select className="w-full rounded-xl border border-line bg-card px-3 py-2.5" value={tag} onChange={(e) => setTag(e.target.value)}>
            <option value="">{t("app.all")}</option>
            {tags.data?.map((x) => <option key={x}>{x}</option>)}
          </select>
        </Field>
        <Field label={t("adm.cl.blacklist")}>
          <select className="w-full rounded-xl border border-line bg-card px-3 py-2.5" value={bl} onChange={(e) => setBl(e.target.value)}>
            <option value="">{t("app.all")}</option>
            <option value="1">{t("app.yes")}</option>
            <option value="0">{t("app.no")}</option>
          </select>
        </Field>
      </Card>
      <Button variant="secondary" onClick={() => exp.mutate()}>⬇ Excel</Button>
      {list.isLoading && <Spinner />}
      {list.error && <ErrorBox message={errText(list.error, t)} />}
      <div className="grid gap-2 md:grid-cols-2">
        {list.data?.map((c) => (
          <Card key={c.id} onClick={() => setOpen(c.id)} className="space-y-1">
            <div className="flex items-center justify-between gap-2">
              <b className="truncate">{`${c.firstName} ${c.lastName}`.trim() || c.phone || `#${c.id}`}</b>
              {c.blacklisted && <span className="rounded-full bg-danger/15 px-2 py-0.5 text-xs text-danger">⛔ {t("adm.cl.blacklisted")}</span>}
            </div>
            <div className="text-xs text-hint">
              {c.phone ?? "—"} {c.username && `· @${c.username}`} {!c.telegramId && `· ${t("adm.cl.walkin")}`}
            </div>
            <div className="text-xs">
              {t("adm.cl.visits")}: {c.visits} · {t("adm.cl.noShows")}: {c.noShows} · {t("adm.cl.spent")}: {fmtMoney(c.spent, currency, lang)}
              {c.lastVisit && ` · ${fmtDateTime(c.lastVisit, tz, lang)}`}
            </div>
            {c.tags.length > 0 && <div className="flex flex-wrap gap-1">{c.tags.map((x) => <span key={x} className="rounded-full bg-accent/15 px-2 py-0.5 text-xs text-accent">{x}</span>)}</div>}
          </Card>
        ))}
      </div>
      {open && <ClientModal id={open} tz={tz} currency={currency} onClose={() => setOpen(null)} />}
    </div>
  );
}

function ClientModal({ id, tz, currency, onClose }: { id: number; tz: string; currency: string; onClose: () => void }) {
  const { t, lang } = useT();
  const qc = useQueryClient();
  const toast = useToast((s) => s.show);
  const q = useQuery({ queryKey: ["admin-client", id], queryFn: () => api<{ client: ClientRow; bookings: BookingDto[] }>(`admin/clients/${id}`) });
  const [f, setF] = useState<{ firstName: string; lastName: string; phone: string; notes: string; tags: string; blacklisted: boolean } | null>(null);
  useEffect(() => {
    if (q.data) {
      const c = q.data.client;
      // Query data is external state; mirror it once so the modal fields remain editable.
      // eslint-disable-next-line react-hooks/set-state-in-effect
      setF({ firstName: c.firstName, lastName: c.lastName, phone: c.phone ?? "", notes: c.notes, tags: c.tags.join(", "), blacklisted: c.blacklisted });
    }
  }, [q.data]);
  const save = useMutation({
    mutationFn: () => api(`admin/clients/${id}`, { method: "PUT", body: { firstName: f!.firstName, lastName: f!.lastName, phone: f!.phone || null, notes: f!.notes, blacklisted: f!.blacklisted, tags: f!.tags.split(",").map((x) => x.trim()).filter(Boolean) } }),
    onSuccess: () => {
      toast(t("app.saved"));
      qc.invalidateQueries({ queryKey: ["admin-clients"] });
      qc.invalidateQueries({ queryKey: ["admin-tags"] });
      onClose();
    },
    onError: (e) => toast(errText(e, t), "err"),
  });
  return (
    <Modal title={t("adm.cl.title")} onClose={onClose}>
      {!f || !q.data ? (
        <Spinner />
      ) : (
        <div className="space-y-3">
          <div className="grid grid-cols-2 gap-2">
            <Field label={t("adm.cl.firstName")}><Input value={f.firstName} onChange={(e) => setF({ ...f, firstName: e.target.value })} /></Field>
            <Field label={t("adm.cl.lastName")}><Input value={f.lastName} onChange={(e) => setF({ ...f, lastName: e.target.value })} /></Field>
          </div>
          <Field label={t("adm.cl.phone")}><Input value={f.phone} onChange={(e) => setF({ ...f, phone: e.target.value })} inputMode="tel" /></Field>
          <Field label={t("adm.cl.tags")}><Input value={f.tags} onChange={(e) => setF({ ...f, tags: e.target.value })} /></Field>
          <Field label={t("adm.cl.notes")}><Textarea value={f.notes} onChange={(e) => setF({ ...f, notes: e.target.value })} /></Field>
          <Check label={`⛔ ${t("adm.cl.blacklisted")}`} checked={f.blacklisted} onChange={(v) => setF({ ...f, blacklisted: v })} />
          {q.data.client.botBlocked && <div className="text-xs text-warn">{t("adm.cl.botBlocked")}</div>}
          <Button className="w-full" disabled={save.isPending} onClick={() => save.mutate()}>{t("app.save")}</Button>
          <div className="pt-2 text-sm font-medium text-hint">{t("adm.cl.history")}</div>
          <div className="space-y-2">
            {q.data.bookings.length === 0 && <div className="text-sm text-hint">{t("app.noData")}</div>}
            {q.data.bookings.map((b) => (
              <div key={b.id} className="flex items-center justify-between gap-2 rounded-xl bg-card p-2.5 text-sm">
                <div className="min-w-0">
                  <div>{fmtDateTime(b.startAt, tz, lang)}</div>
                  <div className="truncate text-xs text-hint">{b.items.map((i) => pick(i, lang)).join(", ")} · {b.masterName} · {fmtMoney(b.totalPrice, currency, lang)}</div>
                </div>
                <StatusChip status={b.status} />
              </div>
            ))}
          </div>
        </div>
      )}
    </Modal>
  );
}
