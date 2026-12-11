"use client";

import { useQuery } from "@tanstack/react-query";
import { api } from "@/lib/api";
import { errText, fmtMoney, useT } from "@/lib/i18n";
import { Card, ErrorBox, Spinner } from "../ui";

interface Dash {
  today: number;
  upcoming7d: number;
  pending: number;
  last30: { bookings: number; completed: number; noShow: number; cancelled: number; revenue: number; noShowRate: number; newClients: number };
  currency: string;
  topServices: { name: string; n: number; revenue: number }[];
  byMaster: { name: string; n: number; revenue: number }[];
  series: { day: string; n: number }[];
}

const Stat = ({ label, value }: { label: string; value: string | number }) => (
  <Card>
    <div className="min-h-8 text-xs text-hint">{label}</div>
    <div className="mt-0.5 text-2xl font-semibold">{value}</div>
  </Card>
);

export function Dashboard() {
  const { t, lang } = useT();
  const q = useQuery({ queryKey: ["dashboard"], queryFn: () => api<Dash>("admin/dashboard"), refetchInterval: 60_000 });
  if (q.isLoading) return <Spinner />;
  if (q.error || !q.data) return <ErrorBox message={errText(q.error, t)} onRetry={() => q.refetch()} />;
  const d = q.data;
  const max = Math.max(1, ...d.series.map((x) => x.n));
  const todayStr = new Date().toISOString().slice(0, 10);
  return (
    <div className="space-y-4">
      <div className="grid grid-cols-3 gap-2">
        <Stat label={t("adm.dash.today")} value={d.today} />
        <Stat label={t("adm.dash.upcoming")} value={d.upcoming7d} />
        <Stat label={t("adm.dash.pending")} value={d.pending} />
      </div>
      <div className="text-sm font-medium text-hint">{t("adm.dash.last30")}</div>
      <div className="grid grid-cols-2 gap-2 md:grid-cols-4">
        <Stat label={t("adm.dash.bookings")} value={d.last30.bookings} />
        <Stat label={t("adm.dash.revenue")} value={fmtMoney(d.last30.revenue, d.currency, lang)} />
        <Stat label={t("adm.dash.noShowRate")} value={`${d.last30.noShowRate}%`} />
        <Stat label={t("adm.dash.newClients")} value={d.last30.newClients} />
        <Stat label={t("adm.dash.completed")} value={d.last30.completed} />
        <Stat label={t("adm.dash.cancelled")} value={d.last30.cancelled} />
      </div>
      <Card>
        <div className="mb-2 text-sm font-medium">{t("adm.dash.load")}</div>
        <div className="flex h-28 items-end gap-1">
          {d.series.map((x) => (
            <div key={x.day} className="flex flex-1 flex-col items-center justify-end gap-1" title={`${x.day}: ${x.n}`}>
              <div className={`w-full rounded-t ${x.day >= todayStr ? "bg-accent" : "bg-accent/40"}`} style={{ height: `${(x.n / max) * 100}%`, minHeight: x.n ? 3 : 1 }} />
            </div>
          ))}
        </div>
      </Card>
      <div className="grid gap-3 md:grid-cols-2">
        <Card>
          <div className="mb-2 text-sm font-medium">{t("adm.dash.topServices")}</div>
          {d.topServices.map((s) => (
            <div key={s.name} className="flex justify-between py-0.5 text-sm"><span>{s.name}</span><span className="text-hint">{s.n} · {fmtMoney(s.revenue, d.currency, lang)}</span></div>
          ))}
          {d.topServices.length === 0 && <div className="text-sm text-hint">{t("app.noData")}</div>}
        </Card>
        <Card>
          <div className="mb-2 text-sm font-medium">{t("adm.dash.byMaster")}</div>
          {d.byMaster.map((s) => (
            <div key={s.name} className="flex justify-between py-0.5 text-sm"><span>{s.name}</span><span className="text-hint">{s.n} · {fmtMoney(s.revenue, d.currency, lang)}</span></div>
          ))}
          {d.byMaster.length === 0 && <div className="text-sm text-hint">{t("app.noData")}</div>}
        </Card>
      </div>
    </div>
  );
}
