import { describe, expect, it } from "vitest";
import { buildGoogleCalendarUrl } from "@/server/services/calendar.service";

describe("Google Calendar links", () => {
  it("formats event times in UTC and safely encodes event details", () => {
    const url = new URL(
      buildGoogleCalendarUrl({
        start: new Date("2030-12-10T12:30:00+03:00"),
        end: new Date("2030-12-10T13:00:00+03:00"),
        summary: "BookingBot: Маникюр & уход",
        details: "Мастер: Анна",
        location: "ул. Тестовая, 1",
      }),
    );

    expect(url.origin + url.pathname).toBe("https://calendar.google.com/calendar/render");
    expect(url.searchParams.get("action")).toBe("TEMPLATE");
    expect(url.searchParams.get("dates")).toBe("20301210T093000Z/20301210T100000Z");
    expect(url.searchParams.get("text")).toBe("BookingBot: Маникюр & уход");
    expect(url.searchParams.get("details")).toBe("Мастер: Анна");
    expect(url.searchParams.get("location")).toBe("ул. Тестовая, 1");
  });

  it("omits an empty location", () => {
    const url = new URL(
      buildGoogleCalendarUrl({
        start: new Date("2030-12-10T09:30:00Z"),
        end: new Date("2030-12-10T10:00:00Z"),
        summary: "Booking",
        details: "Master: Anna",
      }),
    );

    expect(url.searchParams.has("location")).toBe(false);
  });
});
