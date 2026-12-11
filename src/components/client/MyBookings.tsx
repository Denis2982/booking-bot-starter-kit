"use client";

import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { useEffect, useState } from "react";
import { api } from "@/lib/api";
import { errText, fmtDateTime, fmtMoney, pick, useT } from "@/lib/i18n";
import { confirmDialog, haptic } from "@/lib/telegram";
import type { BookingDto, Catalog } from "@/lib/types";
import { Button, Card, ErrorBox, Modal, Spinner, StatusChip, useToast } from "../ui";
import { CalendarOptions } from "./CalendarOptions";
import { DateSlotPicker } from "./DateSlotPicker";

export function MyBookings({ catalog }: { catalog: Catalog }) {
  const { t, lang } = useT();
  const qc = useQueryClient();
  const toast = useToast((s) => s.show);
  const { timezone, currency } = catalog.settings;
  const [moving, setMoving] = useState<BookingDto | null>(null);
  const [calendarBookingId, setCalendarBookingId] = useState<number | null>(null);
  const [pickDate, setPickDate] = useState<string | null>(null);
  const [pickSlot, setPickSlot] = useState<{ start: string; masterIds: number[] } | null>(null);
  const [now, setNow] = useState(() => Date.now());

  useEffect(() => {
    const timer = window.setInterval(() => setNow(Date.now()), 30_000);
    return () => window.clearInterval(timer);
  }, []);

  const list = useQuery({ queryKey: ["bookings"], queryFn: () => api<BookingDto[]>("client/bookings") });

  const done = (msg: string) => {
    haptic("success");
    toast(msg);
    qc.invalidateQueries({ queryKey: ["bookings"] });
    qc.invalidateQueries({ queryKey: ["slots"] });
    qc.invalidateQueries({ queryKey: ["days"] });
  };
  const fail = (e: unknown) => {
    haptic("error");
    toast(errText(e, t), "err");
  };

  const cancel = useMutation({
    mutationFn: (id: number) => api(`client/bookings/${id}/cancel`, { method: "POST" }),
    onSuccess: () => done(t("my.cancelled")),
    onError: fail,
  });
  const move = useMutation({
    mutationFn: (v: { id: number; start: string; masterId: number | null }) =>
      api(`client/bookings/${v.id}/reschedule`, { method: "POST", body: { startAt: v.start, masterId: v.masterId } }),
    onSuccess: () => {
      setMoving(null);
      setPickSlot(null);
      setPickDate(null);
      done(t("my.rescheduled"));
    },
    onError: fail,
  });
  if (list.isLoading) return <Spinner />;
  if (list.error) return <ErrorBox message={errText(list.error, t)} onRetry={() => list.refetch()} />;
  const all = list.data ?? [];
  if (all.length === 0) return <p className="py-10 text-center text-hint">{t("my.empty")}</p>;

  const upcoming = all.filter((b) => ["pending", "confirmed"].includes(b.status) && new Date(b.endAt).getTime() > now).sort((a, b) => a.startAt.localeCompare(b.startAt));
  const past = all.filter((b) => !upcoming.includes(b));

  const card = (b: BookingDto, active: boolean) => {
    const canChange = active && new Date(b.cancelDeadline).getTime() >= now;
    return (
      <Card key={b.id} className="space-y-2">
        <div className="flex items-start justify-between gap-2">
          <div className="font-medium">{fmtDateTime(b.startAt, timezone, lang)}</div>
          <StatusChip status={b.status} />
        </div>
        <div className="text-sm">{b.items.map((i) => pick(i, lang)).join(", ")}</div>
        <div className="text-sm text-hint">
          {b.masterName} · {t("app.min", { n: b.totalDurationMin })} · {fmtMoney(b.totalPrice, currency, lang)}
        </div>
        {active && (
          <>
            <div className="flex flex-wrap gap-2 pt-1">
              <Button size="sm" variant="secondary" onClick={() => setCalendarBookingId(b.id)}>
                📅 {t("my.calendar")}
              </Button>
              <Button size="sm" variant="secondary" disabled={!canChange} onClick={() => setMoving(b)}>
                {t("my.reschedule")}
              </Button>
              <Button
                size="sm"
                variant="ghost"
                className="text-danger!"
                disabled={!canChange || cancel.isPending}
                onClick={async () => (await confirmDialog(t("my.cancelConfirm"))) && cancel.mutate(b.id)}
              >
                {t("my.cancel")}
              </Button>
            </div>
            <div className="text-xs text-hint">
              {canChange ? t("my.cancelDeadline", { when: fmtDateTime(b.cancelDeadline, timezone, lang) }) : t("err.CANCEL_TOO_LATE", { h: catalog.settings.cancelBeforeHours })}
            </div>
          </>
        )}
      </Card>
    );
  };

  return (
    <div className="space-y-3">
      {upcoming.length > 0 && <div className="text-sm font-medium text-hint">{t("my.upcoming")}</div>}
      {upcoming.map((b) => card(b, true))}
      {past.length > 0 && <div className="pt-2 text-sm font-medium text-hint">{t("my.past")}</div>}
      {past.map((b) => card(b, false))}

      {moving && (
        <Modal title={t("my.pickNew")} onClose={() => setMoving(null)}>
          <div className="space-y-4 pb-16">
            <DateSlotPicker
              serviceIds={moving.items.map((i) => i.serviceId).filter((x): x is number => x !== null)}
              masterId={moving.masterId}
              excludeBookingId={moving.id}
              tz={timezone}
              maxAdvanceDays={catalog.settings.maxAdvanceDays}
              date={pickDate}
              onDate={(d) => {
                setPickDate(d);
                setPickSlot(null);
              }}
              slot={pickSlot?.start ?? null}
              onSlot={setPickSlot}
            />
            <Button className="w-full" disabled={!pickSlot || move.isPending} onClick={() => move.mutate({ id: moving.id, start: pickSlot!.start, masterId: moving.masterId })}>
              {t("my.confirmMove")}
            </Button>
          </div>
        </Modal>
      )}
      {calendarBookingId !== null && <CalendarOptions bookingId={calendarBookingId} onClose={() => setCalendarBookingId(null)} />}
    </div>
  );
}
