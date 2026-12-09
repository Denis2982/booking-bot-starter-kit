"use client";

import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { useEffect, useState } from "react";
import { api } from "@/lib/api";
import { errText, useT } from "@/lib/i18n";
import type { TKey } from "@/locales";
import { Button, Card, ErrorBox, Field, Input, Spinner, useToast } from "../ui";

interface Rule {
  weekday: number;
  kind: "work" | "break";
  start: string;
  end: string;
}
interface Schedule {
  rules: Rule[];
  daysOff: string[];
  timeOff: { dateFrom: string; dateTo: string; note: string }[];
}

/** Weekly schedule (several intervals + breaks per day), days off and vacations. Times are in the business timezone. */
export function ScheduleEditor({ path, tz }: { path: string; tz: string }) {
  const { t } = useT();
  const qc = useQueryClient();
  const toast = useToast((s) => s.show);
  const q = useQuery({ queryKey: ["schedule", path], queryFn: () => api<Schedule>(path) });
  const [s, setS] = useState<Schedule | null>(null);
  const [newDay, setNewDay] = useState("");
  const [vac, setVac] = useState({ dateFrom: "", dateTo: "", note: "" });
  useEffect(() => {
    // eslint-disable-next-line react-hooks/set-state-in-effect
    if (q.data) setS(q.data);
  }, [q.data]);

  const save = useMutation({
    mutationFn: () => api<Schedule>(path, { method: "PUT", body: s }),
    onSuccess: (d) => {
      qc.setQueryData(["schedule", path], d);
      toast(t("app.saved"));
    },
    onError: (e) => toast(errText(e, t), "err"),
  });

  if (q.isLoading || !s) return <Spinner />;
  if (q.error) return <ErrorBox message={errText(q.error, t)} onRetry={() => q.refetch()} />;

  const update = (idx: number, patch: Partial<Rule>) => setS({ ...s, rules: s.rules.map((r, i) => (i === idx ? { ...r, ...patch } : r)) });
  const add = (weekday: number, kind: Rule["kind"]) =>
    setS({ ...s, rules: [...s.rules, kind === "work" ? { weekday, kind, start: "10:00", end: "19:00" } : { weekday, kind, start: "13:00", end: "14:00" }] });
  const remove = (idx: number) => setS({ ...s, rules: s.rules.filter((_, i) => i !== idx) });
  const copyMon = () => {
    const mon = s.rules.filter((r) => r.weekday === 1);
    setS({ ...s, rules: [...s.rules.filter((r) => r.weekday === 1 || r.weekday > 5), ...[2, 3, 4, 5].flatMap((wd) => mon.map((r) => ({ ...r, weekday: wd })))] });
  };

  return (
    <div className="space-y-3">
      <p className="text-xs text-hint">{t("adm.sch.timezoneHint", { tz })}</p>
      <Button size="sm" variant="secondary" onClick={copyMon}>{t("adm.sch.copyMon")}</Button>
      {[1, 2, 3, 4, 5, 6, 7].map((wd) => {
        const rows = s.rules.map((r, i) => ({ r, i })).filter((x) => x.r.weekday === wd);
        const works = rows.filter((x) => x.r.kind === "work");
        return (
          <Card key={wd} className="space-y-2">
            <div className="flex items-center justify-between">
              <b>{t(`wd.${wd}` as TKey)}</b>
              {works.length === 0 && <span className="text-xs text-hint">{t("adm.sch.dayOffNone")}</span>}
            </div>
            {rows.map(({ r, i }) => (
              <div key={i} className="flex items-center gap-2">
                <span className="w-6 text-center text-sm">{r.kind === "work" ? "🕒" : "☕"}</span>
                <Input type="time" value={r.start} onChange={(e) => update(i, { start: e.target.value })} />
                <span>–</span>
                <Input type="time" value={r.end} onChange={(e) => update(i, { end: e.target.value })} />
                <button className="px-2 text-danger" onClick={() => remove(i)} aria-label="remove">✕</button>
              </div>
            ))}
            <div className="flex gap-2">
              <Button size="sm" variant="secondary" onClick={() => add(wd, "work")}>{t("adm.sch.addWork")}</Button>
              {works.length > 0 && <Button size="sm" variant="secondary" onClick={() => add(wd, "break")}>{t("adm.sch.addBreak")}</Button>}
            </div>
          </Card>
        );
      })}

      <Card className="space-y-2">
        <b>{t("adm.sch.daysOff")}</b>
        <div className="flex flex-wrap gap-2">
          {s.daysOff.map((d) => (
            <span key={d} className="rounded-full bg-line px-3 py-1 text-sm">
              {d} <button className="ml-1 text-danger" onClick={() => setS({ ...s, daysOff: s.daysOff.filter((x) => x !== d) })}>✕</button>
            </span>
          ))}
        </div>
        <div className="flex gap-2">
          <Input type="date" value={newDay} onChange={(e) => setNewDay(e.target.value)} />
          <Button variant="secondary" disabled={!newDay} onClick={() => { setS({ ...s, daysOff: [...new Set([...s.daysOff, newDay])].sort() }); setNewDay(""); }}>{t("adm.sch.addDate")}</Button>
        </div>
      </Card>

      <Card className="space-y-2">
        <b>{t("adm.sch.vacation")}</b>
        {s.timeOff.map((v, i) => (
          <div key={i} className="flex items-center justify-between rounded-lg bg-bg px-3 py-1.5 text-sm">
            <span>{v.dateFrom} → {v.dateTo} {v.note && `· ${v.note}`}</span>
            <button className="text-danger" onClick={() => setS({ ...s, timeOff: s.timeOff.filter((_, j) => j !== i) })}>✕</button>
          </div>
        ))}
        <div className="grid grid-cols-2 gap-2">
          <Field label={t("adm.sch.from")}><Input type="date" value={vac.dateFrom} onChange={(e) => setVac({ ...vac, dateFrom: e.target.value })} /></Field>
          <Field label={t("adm.sch.to")}><Input type="date" value={vac.dateTo} onChange={(e) => setVac({ ...vac, dateTo: e.target.value })} /></Field>
        </div>
        <Field label={t("adm.sch.note")}><Input value={vac.note} onChange={(e) => setVac({ ...vac, note: e.target.value })} /></Field>
        <Button variant="secondary" disabled={!vac.dateFrom || !vac.dateTo || vac.dateTo < vac.dateFrom} onClick={() => { setS({ ...s, timeOff: [...s.timeOff, vac] }); setVac({ dateFrom: "", dateTo: "", note: "" }); }}>{t("adm.sch.addVacation")}</Button>
      </Card>

      <Button className="w-full" disabled={save.isPending} onClick={() => save.mutate()}>{t("app.save")}</Button>
    </div>
  );
}
