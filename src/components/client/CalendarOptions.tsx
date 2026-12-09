"use client";

import { useQuery } from "@tanstack/react-query";
import { api } from "@/lib/api";
import { errText, useT } from "@/lib/i18n";
import { openExternal } from "@/lib/telegram";
import { Button, ErrorBox, Modal, Spinner } from "../ui";

interface CalendarLinks {
  googleUrl: string;
  icsUrl: string;
}

export function CalendarOptions({ bookingId, onClose }: { bookingId: number; onClose: () => void }) {
  const { t, lang } = useT();
  const links = useQuery({
    queryKey: ["calendar-links", bookingId, lang],
    queryFn: () => api<CalendarLinks>(`client/bookings/${bookingId}/calendar-links`),
  });

  return (
    <Modal title={t("calendar.choose")} onClose={onClose}>
      <div className="space-y-3">
        {links.isLoading && <Spinner />}
        {links.error && <ErrorBox message={errText(links.error, t)} onRetry={() => links.refetch()} />}
        {links.data && (
          <>
            <Button className="w-full" onClick={() => { openExternal(links.data.googleUrl); onClose(); }}>
              {t("calendar.google")}
            </Button>
            <p className="text-xs text-hint">{t("calendar.googleHint")}</p>
            <Button variant="secondary" className="w-full" onClick={() => { openExternal(links.data.icsUrl); onClose(); }}>
              {t("calendar.ics")}
            </Button>
            <p className="text-xs text-hint">{t("calendar.icsHint")}</p>
          </>
        )}
      </div>
    </Modal>
  );
}
