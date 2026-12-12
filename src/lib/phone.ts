const PHONE_FORMAT = /^\+?[\d\s().-]+$/;

export function normalizePhone(raw: string): string {
  const trimmed = raw.trim();
  const digits = trimmed.replace(/\D/g, "");
  return (trimmed.startsWith("+") ? "+" : "") + digits;
}

export function isValidPhone(raw: string): boolean {
  const value = raw.trim();
  if (!PHONE_FORMAT.test(value)) return false;

  let parentheses = 0;
  for (const character of value) {
    if (character === "(") parentheses++;
    if (character === ")" && --parentheses < 0) return false;
  }
  if (parentheses !== 0) return false;

  const digits = value.replace(/\D/g, "");
  return digits.length >= 7 && digits.length <= 15;
}
