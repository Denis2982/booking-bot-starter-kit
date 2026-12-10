"use client";

import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { useEffect, useState } from "react";
import { api, ApiError } from "@/lib/api";
import { errText, fmtDateTime, fmtMoney, pick, pickDescription, useT } from "@/lib/i18n";
import { useBookingStore } from "@/lib/store";
import { haptic } from "@/lib/telegram";
import type { Catalog } from "@/lib/types";
import type { MeData } from "../Providers";
import { BackButton, Button, Card, cx, ErrorBox, Field, Input, MainButton, Textarea, useToast } from "../ui";
import { CalendarOptions } from "./CalendarOptions";
import { DateSlotPicker } from "./DateSlotPicker";

const phoneOk = (v: string) => {
  const d = v.replace(/\D/g, "");
  return d.length >= 7 && d.length <= 15;
};

export function BookingFlow({ catalog, me, onDoneNavigate }: { catalog: Catalog; me?: MeData; onDoneNavigate: () => void }) {
  const { t, lang } = useT();
  const qc = useQueryClient();
  const toast = useToast((s) => s.show);
  const s = useBookingStore();
  const setStep = useBookingStore((state) => state.setStep);
  const [calendarBookingId, setCalendarBookingId] = useState<number | null>(null);
  const { currency, timezone } = catalog.settings;

  // prefill contact data once
  useEffect(() => {
    if (!me) return;
    const st = useBookingStore.getState();
    if (!st.name) st.setField("name", [me.profile.firstName, me.profile.lastName].filter(Boolean).join(" "));
    if (!st.phone && me.profile.phone) st.setField("phone", me.profile.phone);
  }, [me]);

  const selected = catalog.services.filter((x) => s.serviceIds.includes(x.id));
  const totalMin = selected.reduce((a, x) => a + x.durationMin, 0);
  const totalPrice = selected.reduce((a, x) => a + x.price, 0);
  const eligible = s.serviceIds.length ? catalog.masters.filter((m) => s.serviceIds.every((id) => m.serviceIds.includes(id))) : [];
  const masterName = s.masterId ? (catalog.masters.find((m) => m.id === s.masterId)?.name ?? "") : t("book.any");

  const submit = useMutation({
    mutationFn: () =>
      api<{ id: number; status: string }>("client/bookings", {
        method: "POST",
        body: { serviceIds: s.serviceIds, masterId: s.masterId, startAt: s.slot!.start, name: s.name.trim(), phone: s.phone.trim(), comment: s.comment.trim() || undefined },
      }),
    onSuccess: (r) => {
      haptic("success");
      qc.invalidateQueries({ queryKey: ["bookings"] });
      qc.invalidateQueries({ queryKey: ["me"] });
      s.finish(r.id, r.status);
    },
    onError: (e) => {
      haptic("error");
      toast(errText(e, t), "err");
      if (e instanceof ApiError && e.code === "SLOT_TAKEN") {
        qc.invalidateQueries({ queryKey: ["slots"] });
        qc.invalidateQueries({ queryKey: ["days"] });
        s.setSlot(null);
        s.setStep(3);
      }
    },
  });

  const flowStep = s.step === 4 && (!s.date || !s.slot) ? 3 : s.step;
  const stepTitle = { 1: t("step.services"), 2: t("step.master"), 3: t("step.datetime"), 4: t("step.details"), 5: t("book.doneTitle") }[flowStep];
  const nameErr = s.name.trim().length === 0;
  const phoneErr = !phoneOk(s.phone);

  useEffect(() => {
    if (s.step === 4 && (!s.date || !s.slot)) setStep(3);
  }, [s.date, s.slot, s.step, setStep]);

  /* ───── step 5: done ───── */
  if (flowStep === 5) {
    return (
      <div className="space-y-4 text-center">
        <div className="mt-6 text-5xl">{s.doneStatus === "pending" ? "⏳" : "✅"}</div>
        <h2 className="text-xl font-semibold">{t("book.doneTitle")}</h2>
        <p className="text-hint">{s.doneStatus === "pending" ? t("book.donePending") : t("book.doneConfirmed")}</p>
        <Button variant="secondary" className="w-full" onClick={() => s.doneId && setCalendarBookingId(s.doneId)} disabled={!s.doneId}>
          📅 {t("my.calendar")}
        </Button>
        {calendarBookingId !== null && <CalendarOptions bookingId={calendarBookingId} onClose={() => setCalendarBookingId(null)} />}
        <Button variant="ghost" className="w-full" onClick={onDoneNavigate}>
          {t("tabs.my")}
        </Button>
        <MainButton text={t("book.another")} onClick={() => s.reset()} />
      </div>
    );
  }

  return (
    <div className="space-y-4">
      <BackButton visible={flowStep > 1} onClick={() => setStep((flowStep - 1) as 1 | 2 | 3)} />
      <div className="flex items-baseline justify-between">
        <h2 className="text-lg font-semibold">{stepTitle}</h2>
        <span className="whitespace-nowrap text-xs text-hint">{t("book.stepCounter", { step: flowStep })}</span>
      </div>

      {/* ───── step 1: services ───── */}
      {flowStep === 1 && (
        <>
          {catalog.services.length === 0 && <p className="text-hint">{t("book.noServices")}</p>}
          {[...catalog.categories, { id: 0, name: "", nameEn: null, sortOrder: 0 }].map((cat) => {
            const list = catalog.services.filter((x) => (x.categoryId ?? 0) === cat.id);
            if (!list.length) return null;
            return (
              <div key={cat.id} className="space-y-2">
                {cat.id !== 0 && <div className="pt-1 text-sm font-medium text-hint">{pick(cat, lang)}</div>}
                {list.map((x) => {
                  const on = s.serviceIds.includes(x.id);
                  const description = pickDescription(x, lang);
                  return (
                    <Card key={x.id} onClick={() => s.toggleService(x.id)} className={cx("flex items-center gap-3", on && "border-accent ring-1 ring-accent")}>
                      <div className="min-w-0 flex-1">
                        <div className="font-medium">{pick(x, lang)}</div>
                        {description.trim() && <div className="whitespace-pre-line text-sm text-hint">{description}</div>}
                        <div className="text-sm text-hint">
                          {t("app.min", { n: x.durationMin })} · {fmtMoney(x.price, currency, lang)}
                        </div>
                      </div>
                      <div className={cx("grid h-6 w-6 shrink-0 place-items-center rounded-full border text-sm", on ? "border-accent bg-accent text-accent-fg" : "border-line")}>{on && "✓"}</div>
                    </Card>
                  );
                })}
              </div>
            );
          })}
          {selected.length > 0 && (
            <div className="rounded-xl bg-card p-3 text-sm">
              {t("book.selected", { n: selected.length })} · {t("app.min", { n: totalMin })} · <b>{fmtMoney(totalPrice, currency, lang)}</b>
            </div>
          )}
          <MainButton text={t("book.continue")} disabled={selected.length === 0} onClick={() => {
            if (selected.length > 0) setStep(2);
          }} />
        </>
      )}

      {/* ───── step 2: master ───── */}
      {flowStep === 2 && (
        <>
          <Card onClick={() => s.setMaster(null)} className={cx(s.masterId === null && "border-accent ring-1 ring-accent")}>
            <div className="font-medium">{t("book.any")}</div>
            <div className="text-sm text-hint">{t("book.anyHint")}</div>
          </Card>
          {eligible.map((m) => (
            <Card key={m.id} onClick={() => s.setMaster(m.id)} className={cx(s.masterId === m.id && "border-accent ring-1 ring-accent")}>
              <div className="font-medium">{m.name}</div>
              {m.bio && <div className="text-sm text-hint">{m.bio}</div>}
            </Card>
          ))}
          {eligible.length === 0 && <ErrorBox message={t("err.SERVICE_UNAVAILABLE")} />}
          <MainButton text={t("book.continue")} disabled={eligible.length === 0} onClick={() => {
            if (s.serviceIds.length > 0 && eligible.length > 0) setStep(3);
          }} />
        </>
      )}

      {/* ───── step 3: date & time ───── */}
      {flowStep === 3 && (
        <>
          <DateSlotPicker
            serviceIds={s.serviceIds}
            masterId={s.masterId}
            tz={timezone}
            maxAdvanceDays={catalog.settings.maxAdvanceDays}
            date={s.date}
            onDate={s.setDate}
            slot={s.slot?.start ?? null}
            onSlot={s.setSlot}
          />
          <MainButton text={t("book.continue")} disabled={!s.date || !s.slot} onClick={() => {
            if (s.date && s.slot) setStep(4);
          }} />
        </>
      )}

      {/* ───── step 4: details ───── */}
      {flowStep === 4 && s.date && s.slot && (
        <>
          <Card className="space-y-1 text-sm">
            <div>
              <span className="text-hint">{t("book.services")}: </span>
              {selected.map((x) => pick(x, lang)).join(", ")}
            </div>
            <div>
              <span className="text-hint">{t("book.master")}: </span>
              {masterName}
            </div>
            <div>
              <span className="text-hint">{t("book.when")}: </span>
              {fmtDateTime(s.slot.start, timezone, lang)}
            </div>
            {catalog.settings.businessAddress && (
              <div>
                <span className="text-hint">{t("book.address")}: </span>
                {catalog.settings.businessAddress}
              </div>
            )}
            <div className="pt-1 text-base">
              {t("book.total")}: <b>{fmtMoney(totalPrice, currency, lang)}</b> · {t("app.min", { n: totalMin })}
            </div>
          </Card>
          <Field label={t("book.name")} hint={s.name && nameErr ? t("book.nameRequired") : undefined}>
            <Input value={s.name} onChange={(e) => s.setField("name", e.target.value)} autoComplete="name" maxLength={100} />
          </Field>
          <Field label={t("book.phone")} hint={s.phone && phoneErr ? t("book.phoneInvalid") : undefined}>
            <Input value={s.phone} onChange={(e) => s.setField("phone", e.target.value)} inputMode="tel" autoComplete="tel" placeholder="+7 900 000-00-00" maxLength={30} />
          </Field>
          <Field label={t("book.comment")}>
            <Textarea value={s.comment} onChange={(e) => s.setField("comment", e.target.value)} maxLength={500} />
          </Field>
          <MainButton text={submit.isPending ? t("book.sending") : t("book.submit")} loading={submit.isPending} disabled={nameErr || phoneErr} onClick={() => submit.mutate()} />
        </>
      )}
    </div>
  );
}
