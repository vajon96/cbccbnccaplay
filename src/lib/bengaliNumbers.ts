const BENGALI_DIGITS = ["০", "১", "২", "৩", "৪", "৫", "৬", "৭", "৮", "৯"];

export function toBengaliDigits(input: string | number): string {
  return String(input).replace(/\d/g, (d) => BENGALI_DIGITS[Number(d)] ?? d);
}

export function formatPadDate(date: Date = new Date(), useBengali = true): string {
  const dd = String(date.getDate()).padStart(2, "0");
  const mm = String(date.getMonth() + 1).padStart(2, "0");
  const yyyy = String(date.getFullYear());
  const raw = `${dd}/${mm}/${yyyy}`;
  return useBengali ? toBengaliDigits(raw) : raw;
}

export function formatSerialNumber(
  indexOneBased: number,
  useBengali = true,
  padZero = true
): string {
  const numStr = padZero ? String(indexOneBased).padStart(2, "0") : String(indexOneBased);
  return useBengali ? toBengaliDigits(numStr) : numStr;
}

export function formatIsoDateShort(isoOrDate?: string): string {
  if (!isoOrDate) return "—";
  const parsed = new Date(isoOrDate);
  if (Number.isNaN(parsed.getTime())) return isoOrDate;
  return parsed.toLocaleDateString("en-GB", {
    day: "2-digit",
    month: "short",
    year: "numeric",
  });
}
