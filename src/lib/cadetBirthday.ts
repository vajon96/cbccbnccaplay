/**
 * @license
 * SPDX-License-Identifier: Apache-2.0
 */

export const DHAKA_TIME_ZONE = "Asia/Dhaka";

export const BIRTHDAY_REMINDER_MILESTONES = [7, 3, 1, 0] as const;
export type BirthdayReminderMilestone = (typeof BIRTHDAY_REMINDER_MILESTONES)[number];

export const OFFICIAL_BIRTHDAY_WISH_PARAGRAPHS = [
  "🎂 Happy Birthday!",
  "Wishing you a wonderful birthday filled with happiness, success, good health, and new achievements.",
  "Best Wishes from Cox's Bazar City College BNCC Platoon. ❤️",
] as const;

export interface DhakaDateParts {
  year: number;
  month: number; // 1-12
  day: number; // 1-31
  isoDate: string; // YYYY-MM-DD
}

export interface DhakaClockParts extends DhakaDateParts {
  hour: number;
  minute: number;
  second: number;
  msUntilMidnight: number;
}

export interface ParsedBirthMonthDay {
  birthMonth: number; // 1-12
  birthDay: number; // 1-31
  isLeapDay: boolean;
}

export interface PublicBirthdayCadet {
  id: string;
  fullName: string;
  banglaName?: string;
  cadetNumber: string;
  showCadetNumber?: boolean;
  batch?: string;
  wing: string;
  platoon: string;
  designation: string;
  rank: string;
  institution: string;
  isFormerCadet: boolean;
  photoUrl: string;
  birthMonth: number;
  birthDay: number;
}

export function buildPermanentBirthdayCardUrl(
  baseUrl: string,
  cadet: Pick<PublicBirthdayCadet, "id" | "cadetNumber">
): string {
  const cleanBase = String(baseUrl || "").trim().replace(/\/+$/, "");
  const token = String(cadet.id || cadet.cadetNumber || "").trim();
  if (!cleanBase) {
    return token ? `/birthday-card.html?cadet=${encodeURIComponent(token)}` : "/birthday-card.html";
  }
  return token
    ? `${cleanBase}/birthday-card.html?cadet=${encodeURIComponent(token)}`
    : `${cleanBase}/birthday-card.html`;
}

export function maskEmailAddress(email: string): string {
  const clean = String(email || "").trim();
  const atIndex = clean.indexOf("@");
  if (atIndex <= 0) return clean ? "***" : "";
  const local = clean.slice(0, atIndex);
  const domain = clean.slice(atIndex + 1);
  if (local.length <= 2) {
    return `${local[0] || "*"}***@${domain}`;
  }
  if (local.length <= 4) {
    return `${local[0]}***${local[local.length - 1]}@${domain}`;
  }
  return `${local.slice(0, 2)}***${local.slice(-2)}@${domain}`;
}

export interface PublicBirthdaysResponse {
  dhakaDate: string;
  count: number;
  birthdays: PublicBirthdayCadet[];
}

export interface AdminBirthdayReminder {
  id: string;
  dedupKey: string;
  cadetRecordId: string;
  cadetNumber: string;
  cadetName: string;
  banglaName?: string;
  wing: string;
  platoon: string;
  rank: string;
  isFormerCadet: boolean;
  birthdayDateIso: string;
  birthdayDateFormatted: string; // DD Month YYYY
  milestoneDays: BirthdayReminderMilestone;
  remainingDays: number;
  photoUrl: string;
  title: string;
  message: string;
  isRead: boolean;
  createdAt: string;
  dhakaDateTriggered: string;
}

export interface UpcomingBirthdayPreview {
  cadetRecordId: string;
  cadetNumber: string;
  cadetName: string;
  banglaName?: string;
  wing: string;
  platoon: string;
  rank: string;
  isFormerCadet: boolean;
  birthdayDateIso: string;
  birthdayDateFormatted: string;
  remainingDays: number;
  photoUrl: string;
}

export interface AdminBirthdayRemindersResponse {
  dhakaDate: string;
  unreadCount: number;
  reminders: AdminBirthdayReminder[];
  upcomingWeek: UpcomingBirthdayPreview[];
}

const ENGLISH_MONTHS = [
  "January",
  "February",
  "March",
  "April",
  "May",
  "June",
  "July",
  "August",
  "September",
  "October",
  "November",
  "December",
] as const;

const MONTH_NAME_MAP: Record<string, number> = {
  jan: 1,
  january: 1,
  feb: 2,
  february: 2,
  mar: 3,
  march: 3,
  apr: 4,
  april: 4,
  may: 5,
  jun: 6,
  june: 6,
  jul: 7,
  july: 7,
  aug: 8,
  august: 8,
  sep: 9,
  sept: 9,
  september: 9,
  oct: 10,
  october: 10,
  nov: 11,
  november: 11,
  dec: 12,
  december: 12,
};

const BENGALI_DIGITS: Record<string, string> = {
  "০": "0",
  "১": "1",
  "২": "2",
  "৩": "3",
  "৪": "4",
  "৫": "5",
  "৬": "6",
  "৭": "7",
  "৮": "8",
  "৯": "9",
};

function normalizeDigits(input: string): string {
  return input.replace(/[০-৯]/g, (ch) => BENGALI_DIGITS[ch] ?? ch);
}

export function isLeapYear(year: number): boolean {
  return (year % 4 === 0 && year % 100 !== 0) || year % 400 === 0;
}

function maxDaysInCalendarMonth(month: number): number {
  if (month === 2) return 29;
  if (month === 4 || month === 6 || month === 9 || month === 11) return 30;
  return 31;
}

function isValidMonthDay(month: number, day: number): boolean {
  if (!Number.isInteger(month) || !Number.isInteger(day)) return false;
  if (month < 1 || month > 12) return false;
  if (day < 1 || day > maxDaysInCalendarMonth(month)) return false;
  return true;
}

/**
 * Returns the current calendar date in Bangladesh Standard Time (Asia/Dhaka).
 */
export function getDhakaDateParts(date: Date = new Date()): DhakaDateParts {
  const formatter = new Intl.DateTimeFormat("en-CA", {
    timeZone: DHAKA_TIME_ZONE,
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
  });
  const parts = formatter.formatToParts(date);
  const year = Number(parts.find((p) => p.type === "year")?.value || "0");
  const month = Number(parts.find((p) => p.type === "month")?.value || "0");
  const day = Number(parts.find((p) => p.type === "day")?.value || "0");
  const isoDate = `${String(year).padStart(4, "0")}-${String(month).padStart(2, "0")}-${String(day).padStart(2, "0")}`;
  return { year, month, day, isoDate };
}

/**
 * Returns full Asia/Dhaka date + clock parts including milliseconds until next Dhaka midnight.
 */
export function getDhakaClockParts(date: Date = new Date()): DhakaClockParts {
  const formatter = new Intl.DateTimeFormat("en-CA", {
    timeZone: DHAKA_TIME_ZONE,
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
    hour: "2-digit",
    minute: "2-digit",
    second: "2-digit",
    hour12: false,
  });
  const parts = formatter.formatToParts(date);
  const year = Number(parts.find((p) => p.type === "year")?.value || "0");
  const month = Number(parts.find((p) => p.type === "month")?.value || "0");
  const day = Number(parts.find((p) => p.type === "day")?.value || "0");
  let hour = Number(parts.find((p) => p.type === "hour")?.value || "0");
  if (hour === 24) hour = 0;
  const minute = Number(parts.find((p) => p.type === "minute")?.value || "0");
  const second = Number(parts.find((p) => p.type === "second")?.value || "0");
  const isoDate = `${String(year).padStart(4, "0")}-${String(month).padStart(2, "0")}-${String(day).padStart(2, "0")}`;
  const elapsedTodayMs = ((hour * 60 + minute) * 60 + second) * 1000 + date.getMilliseconds();
  const msUntilMidnight = Math.max(1000, 86400000 - elapsedTodayMs);
  return { year, month, day, hour, minute, second, isoDate, msUntilMidnight };
}

/**
 * Parses primary DOB string cleanly into { birthMonth, birthDay, isLeapDay }.
 * Supports:
 * - YYYY-MM-DD / YYYY/MM/DD / YYYY.MM.DD (or ISO timestamp prefix)
 * - DD/MM/YYYY, D/M/YYYY, DD-MM-YYYY, DD.MM.YYYY (standard Bangladesh format)
 * - D Month YYYY / DD MMM YYYY / Month D, YYYY
 * Strips birth year completely so public projections never leak birth years.
 */
export function parseBirthMonthDay(
  rawDob?: string | null,
  fallbackDobs?: string[] | null
): ParsedBirthMonthDay | null {
  const candidates: string[] = [];
  if (typeof rawDob === "string" && rawDob.trim()) {
    candidates.push(rawDob.trim());
  }
  if (Array.isArray(fallbackDobs)) {
    for (const item of fallbackDobs) {
      if (typeof item === "string" && item.trim()) {
        candidates.push(item.trim());
      }
    }
  }

  for (const candidateRaw of candidates) {
    // Handle multi-date strings separated by ; or |
    const segments = candidateRaw.split(/[;|]/).map((s) => s.trim()).filter(Boolean);
    for (const seg of segments) {
      const normalized = normalizeDigits(seg).trim();
      if (!normalized || /^(n\/a|na|none|null|-+|unknown)$/i.test(normalized)) {
        continue;
      }

      // 1. ISO prefix YYYY-MM-DD or YYYY/MM/DD or YYYY.MM.DD (with optional T...)
      const isoMatch = normalized.match(/^(\d{4})[-/.](\d{1,2})[-/.](\d{1,2})(?:[T\s].*)?$/);
      if (isoMatch) {
        const year = Number(isoMatch[1]);
        const month = Number(isoMatch[2]);
        const day = Number(isoMatch[3]);
        if (year >= 1950 && year <= 2030 && isValidMonthDay(month, day)) {
          return {
            birthMonth: month,
            birthDay: day,
            isLeapDay: month === 2 && day === 29,
          };
        }
      }

      // 2. DD/MM/YYYY or D/M/YYYY or DD-MM-YYYY or DD.MM.YYYY
      const dmyMatch = normalized.match(/^(\d{1,2})[-/.](\d{1,2})[-/.](\d{2,4})$/);
      if (dmyMatch) {
        let p1 = Number(dmyMatch[1]);
        let p2 = Number(dmyMatch[2]);
        let year = Number(dmyMatch[3]);
        if (dmyMatch[3].length === 2) {
          year = year <= 30 ? 2000 + year : 1900 + year;
        }
        // Standard BD order is DD/MM/YYYY; if month > 12 and day <= 12, tolerate MM/DD/YYYY safely
        let day = p1;
        let month = p2;
        if (month > 12 && day >= 1 && day <= 12) {
          month = p1;
          day = p2;
        }
        if (year >= 1950 && year <= 2030 && isValidMonthDay(month, day)) {
          return {
            birthMonth: month,
            birthDay: day,
            isLeapDay: month === 2 && day === 29,
          };
        }
      }

      // 3. "15 June 2006" / "15 Jun, 2006"
      const dMonYMatch = normalized.match(/^(\d{1,2})[\s,-]+([a-zA-Z]+)[,\s-]+(\d{4})$/);
      if (dMonYMatch) {
        const day = Number(dMonYMatch[1]);
        const month = MONTH_NAME_MAP[dMonYMatch[2].toLowerCase()] || 0;
        const year = Number(dMonYMatch[3]);
        if (year >= 1950 && year <= 2030 && isValidMonthDay(month, day)) {
          return {
            birthMonth: month,
            birthDay: day,
            isLeapDay: month === 2 && day === 29,
          };
        }
      }

      // 4. "June 15, 2006" / "Jun 15 2006"
      const monDYMatch = normalized.match(/^([a-zA-Z]+)[\s-]+(\d{1,2})[,\s-]+(\d{4})$/);
      if (monDYMatch) {
        const month = MONTH_NAME_MAP[monDYMatch[1].toLowerCase()] || 0;
        const day = Number(monDYMatch[2]);
        const year = Number(monDYMatch[3]);
        if (year >= 1950 && year <= 2030 && isValidMonthDay(month, day)) {
          return {
            birthMonth: month,
            birthDay: day,
            isLeapDay: month === 2 && day === 29,
          };
        }
      }
    }
  }

  return null;
}

/**
 * Consistent leap-year birthday resolution:
 * Cadets born on 29 February celebrate on Feb 29 in leap years and Feb 28 in non-leap years.
 */
export function resolveObservedBirthdayForYear(
  birthMonth: number,
  birthDay: number,
  targetYear: number
): { month: number; day: number } {
  if (birthMonth === 2 && birthDay === 29 && !isLeapYear(targetYear)) {
    return { month: 2, day: 28 };
  }
  return { month: birthMonth, day: birthDay };
}

export function isBirthdayOnDhakaDate(
  birthMonth: number,
  birthDay: number,
  dhaka: Pick<DhakaDateParts, "year" | "month" | "day">
): boolean {
  if (!isValidMonthDay(birthMonth, birthDay)) return false;
  const observed = resolveObservedBirthdayForYear(birthMonth, birthDay, dhaka.year);
  return observed.month === dhaka.month && observed.day === dhaka.day;
}

export function formatBirthdayDateDDMonthYYYY(year: number, month: number, day: number): string {
  const monthName = ENGLISH_MONTHS[month - 1] || "Unknown";
  return `${String(day).padStart(2, "0")} ${monthName} ${year}`;
}

export function computeUpcomingBirthdayInfo(
  birthMonth: number,
  birthDay: number,
  dhaka: Pick<DhakaDateParts, "year" | "month" | "day">
): {
  daysRemaining: number;
  occurrenceYear: number;
  occurrenceMonth: number;
  occurrenceDay: number;
  occurrenceIso: string;
  formattedDateDDMonthYYYY: string;
} {
  const todayUtcMs = Date.UTC(dhaka.year, dhaka.month - 1, dhaka.day);

  const thisYearObs = resolveObservedBirthdayForYear(birthMonth, birthDay, dhaka.year);
  const thisYearUtcMs = Date.UTC(dhaka.year, thisYearObs.month - 1, thisYearObs.day);

  let targetYear = dhaka.year;
  let targetObs = thisYearObs;
  let targetUtcMs = thisYearUtcMs;

  if (thisYearUtcMs < todayUtcMs) {
    targetYear = dhaka.year + 1;
    targetObs = resolveObservedBirthdayForYear(birthMonth, birthDay, targetYear);
    targetUtcMs = Date.UTC(targetYear, targetObs.month - 1, targetObs.day);
  }

  const daysRemaining = Math.round((targetUtcMs - todayUtcMs) / 86400000);
  const occurrenceIso = `${String(targetYear).padStart(4, "0")}-${String(targetObs.month).padStart(2, "0")}-${String(targetObs.day).padStart(2, "0")}`;

  return {
    daysRemaining,
    occurrenceYear: targetYear,
    occurrenceMonth: targetObs.month,
    occurrenceDay: targetObs.day,
    occurrenceIso,
    formattedDateDDMonthYYYY: formatBirthdayDateDDMonthYYYY(
      targetYear,
      targetObs.month,
      targetObs.day
    ),
  };
}

export function sanitizeBirthdayPhotoUrl(rawUrl?: string | null): string {
  const trimmed = String(rawUrl || "").trim();
  if (!trimmed) return "";
  if (trimmed.startsWith("data:") || trimmed.startsWith("blob:")) {
    return trimmed;
  }
  // Safely percent-encode spaces without double-encoding already encoded segments
  return trimmed.replace(/ /g, "%20");
}

export function formatRemainingDaysLabel(daysRemaining: number): string {
  if (daysRemaining <= 0) return "0 Days (Today)";
  if (daysRemaining === 1) return "1 Day";
  return `${daysRemaining} Days`;
}
