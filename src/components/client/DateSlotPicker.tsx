"use client";

import { useQuery } from "@tanstack/react-query";
import { DateTime } from "luxon";
import { useState } from "react";
import { api, qs } from "@/lib/api";
import { errText, fmtTime, todayIn, useT } from "@/lib/i18n";
import type { SlotsResponse } from "@/lib/types";
import type { TKey } from "@/locales";
import { cx, ErrorBox, Spinner } from "../ui";

interface Props {
  serviceIds: number[];
  masterId: number | null;
  excludeBookingId?: number;
  tz: string;
  maxAdvanceDays: number;
  date: string | null;
  onDate: (d: string) => void;
  slot: string | null;
  onSlot: (s: { start: string; masterIds: number[] }) => void;
}

export function DateSlotPicker({ serviceIds, masterId, excludeBookingId, tz, maxAdvanceDays, date, onDate, slot, onSlot }: Props) {
  const { t, lang } = useT();
  const today = todayIn(tz);
  const [month, setMonth] = useState((date ?? today).slice(0, 7));
  const [showCalendar, setShowCalendar] = useState(!date);
  const base = { serviceIds: serviceIds.join(","), masterId, excludeBookingId };

  const days = useQuery({
    queryKey: ["days", base, month],
    queryFn: () => api<{ dates: string[] }>(`client/slots${qs({ ...base, month })}`),
  });
  const slots = useQuery({
    queryKey: ["slots", base, date],
    queryFn: () => api<SlotsResponse>(`client/slots${qs({ ...base, date })}`),
    enabled: !!date,
  });

  const first = DateTime.fromISO(`${month}-01`, { zone: tz });
  const lastMonth = DateTime.fromISO(today, { zone: tz }).plus({ days: maxAdvanceDays }).toFormat("yyyy-MM");
  const available = new Set(days.data?.dates ?? []);

  return (
    <div className="space-y-4">
      {date && !showCalendar && (
        <div className="flex items-center justify-between gap-3 rounded-xl bg-card px-3 py-2">
          <span className="text-sm font-medium">
            {DateTime.fromISO(date, { zone: tz }).setLocale(lang).toFormat("d LLLL yyyy")}
          </span>
          <button className="shrink-0 text-sm text-accent" onClick={() => setShowCalendar(true)}>
            {t("book.changeDate")}
          </button>
        </div>
      )}

      {(!date || showCalendar) && <div>
        <div className="mb-2 flex items-center justify-between">
          <button
            className="h-9 w-9 rounded-xl border border-line bg-card disabled:opacity-30"
            disabled={month <= today.slice(0, 7)}
            onClick={() => setMonth(first.minus({ months: 1 }).toFormat("yyyy-MM"))}
            aria-label="prev"
          >
            ‹
          </button>
          <div className="font-medium capitalize">{first.setLocale(lang).toFormat("LLLL yyyy")}</div>
          <button
            className="h-9 w-9 rounded-xl border border-line bg-card disabled:opacity-30"
            disabled={month >= lastMonth}
            onClick={() => setMonth(first.plus({ months: 1 }).toFormat("yyyy-MM"))}
            aria-label="next"
          >
            ›
          </button>
        </div>
        <div className="grid grid-cols-7 gap-1 text-center text-xs text-hint">
          {[1, 2, 3, 4, 5, 6, 7].map((d) => (
            <div key={d}>{t(`wd.${d}` as TKey)}</div>
          ))}
        </div>
        <div className="mt-1 grid grid-cols-7 gap-1">
          {Array.from({ length: first.weekday - 1 }).map((_, i) => (
            <div key={`b${i}`} />
          ))}
          {Array.from({ length: first.daysInMonth ?? 30 }).map((_, i) => {
            const iso = first.plus({ days: i }).toISODate()!;
            const ok = available.has(iso);
            return (
              <button
                key={iso}
                disabled={!ok}
                onClick={() => {
                  onDate(iso);
                  setShowCalendar(false);
                }}
                className={cx(
                  "aspect-square rounded-xl text-sm transition",
                  iso === date ? "bg-accent text-accent-fg" : ok ? "bg-card border border-line font-medium" : "text-hint/40",
                )}
              >
                {i + 1}
              </button>
            );
          })}
        </div>
        {days.isLoading && <Spinner />}
        {days.error && <ErrorBox message={errText(days.error, t)} onRetry={() => days.refetch()} />}
      </div>}

      {date && (
        <div>
          <div className="mb-2 text-sm text-hint">{t("book.pickTime")}</div>
          {slots.isLoading && <Spinner />}
          {slots.error && <ErrorBox message={errText(slots.error, t)} onRetry={() => slots.refetch()} />}
          {slots.data && slots.data.slots.length === 0 && <div className="text-sm text-hint">{t("book.noSlots")}</div>}
          <div className="grid grid-cols-4 gap-2">
            {slots.data?.slots.map((s) => (
              <button
                key={s.start}
                onClick={() => onSlot(s)}
                className={cx("rounded-xl border py-2 text-sm font-medium", s.start === slot ? "border-accent bg-accent text-accent-fg" : "border-line bg-card")}
              >
                {fmtTime(s.start, tz)}
              </button>
            ))}
          </div>
        </div>
      )}
    </div>
  );
}
