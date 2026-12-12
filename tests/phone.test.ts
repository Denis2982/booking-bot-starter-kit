import { describe, expect, it } from "vitest";
import { isValidPhone, normalizePhone } from "@/lib/phone";

describe("phone numbers", () => {
  it("accepts international numbers with a parenthesized area code", () => {
    const phone = "+1 (415) 555-0132";

    expect(isValidPhone(phone)).toBe(true);
    expect(normalizePhone(phone)).toBe("+14155550132");
  });

  it("rejects malformed or non-numeric phone input", () => {
    expect(isValidPhone("+44 (20 1234 5678")).toBe(false);
    expect(isValidPhone("phone 4155550132")).toBe(false);
    expect(isValidPhone("123")).toBe(false);
  });
});
