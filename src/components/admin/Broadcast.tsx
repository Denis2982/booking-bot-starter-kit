"use client";

import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { useState } from "react";
import { api } from "@/lib/api";
import { errText, useT } from "@/lib/i18n";
import { confirmDialog } from "@/lib/telegram";
import type { TKey } from "@/locales";
import { Button, Card, Field, Input, NumberInput, Select, Textarea, useToast } from "../ui";
import { useAdminCatalog } from "./Bookings";

type SegType = "all" | "with_bookings" | "no_bookings" | "inactive" | "tag" | "master";
interface BroadcastRow {
  id: number;
  text: string;
  status: "expanding" | "sending" | "done";
  totalCount: number;
  sent: number;
  failed: number;
  queued: number;
  createdAt: string;
}

export function Broadcast() {
  const { t } = useT();
  const qc = useQueryClient();
  const toast = useToast((s) => s.show);
  const cat = useAdminCatalog();
  const tags = useQuery({ queryKey: ["admin-tags"], queryFn: () => api<string[]>("admin/clients/tags") });
  const [text, setText] = useState("");
  const [type, setType] = useState<SegType>("all");
  const [days, setDays] = useState(60);
  const [tag, setTag] = useState("");
  const [masterId, setMasterId] = useState<number>(0);

  const segment =
    type === "inactive" ? { type, days } : type === "tag" ? { type, tag } : type === "master" ? { type, masterId: masterId || cat.data?.masters[0]?.id || 0 } : { type };
  const ready = type !== "tag" || tag !== "";

  const preview = useQuery({
    queryKey: ["bc-preview", segment],
    queryFn: () => api<{ audience: number }>("admin/broadcasts/preview", { method: "POST", body: { segment } }),
    enabled: ready,
  });
  const history = useQuery({ queryKey: ["bc-history"], queryFn: () => api<BroadcastRow[]>("admin/broadcasts"), refetchInterval: 10_000 });

  const send = useMutation({
    mutationFn: () => api("admin/broadcasts", { method: "POST", body: { text, segment } }),
    onSuccess: () => {
      toast(t("adm.bc.queued"));
      setText("");
      qc.invalidateQueries({ queryKey: ["bc-history"] });
    },
    onError: (e) => toast(errText(e, t), "err"),
  });

  return (
    <div className="space-y-4">
      <Card className="space-y-3">
        <Field label={t("adm.bc.segment")}>
          <Select value={type} onChange={(e) => setType(e.target.value as SegType)}>
            {(["all", "with_bookings", "no_bookings", "inactive", "tag", "master"] as SegType[]).map((s) => <option key={s} value={s}>{t(`adm.bc.${s}` as TKey)}</option>)}
          </Select>
        </Field>
        {type === "inactive" && <Field label={t("adm.bc.days")}><NumberInput min={1} value={days} onChange={(e) => setDays(Number(e.target.value))} /></Field>}
        {type === "tag" && (
          <Field label={t("adm.cl.tag")}>
            <Select value={tag} onChange={(e) => setTag(e.target.value)}>
              <option value="">—</option>
              {tags.data?.map((x) => <option key={x}>{x}</option>)}
            </Select>
          </Field>
        )}
        {type === "master" && (
          <Field label={t("adm.bk.master")}>
            <Select value={masterId} onChange={(e) => setMasterId(Number(e.target.value))}>
              {cat.data?.masters.map((m) => <option key={m.id} value={m.id}>{m.name}</option>)}
            </Select>
          </Field>
        )}
        <Field label={t("adm.bc.text")} hint={t("adm.bc.hint")}>
          <Textarea rows={5} maxLength={3500} value={text} onChange={(e) => setText(e.target.value)} />
        </Field>
        <div className="text-sm font-medium">{t("adm.bc.audience", { n: preview.data?.audience ?? "…" })}</div>
        <Button
          className="w-full"
          disabled={!text.trim() || !ready || !preview.data?.audience || send.isPending}
          onClick={async () => (await confirmDialog(t("adm.bc.confirm", { n: preview.data?.audience ?? 0 }))) && send.mutate()}
        >
          📣 {t("adm.bc.send")}
        </Button>
      </Card>

      <div className="text-sm font-medium text-hint">{t("adm.bc.history")}</div>
      <div className="space-y-2">
        {history.data?.map((b) => (
          <Card key={b.id} className="space-y-1">
            <div className="line-clamp-2 text-sm">{b.text}</div>
            <div className="text-xs text-hint">
              {t(`adm.bc.status.${b.status}` as TKey)} · ✓ {b.sent} {t("adm.bc.sent")} · ✗ {b.failed} {t("adm.bc.failed")} · ⏳ {b.queued} {t("adm.bc.inQueue")}
            </div>
          </Card>
        ))}
      </div>
    </div>
  );
}
