/**
 * @license
 * SPDX-License-Identifier: Apache-2.0
 */

import { auth, collection, db, getDocs } from "../firebase";
import { apiFetch, assetUrl, safeJson } from "../lib/api";
import { getServerAuthHeaders, recoverServerAuthHeaders } from "../lib/auth";
import {
  type BirthdayHtmlSnapshotMeta,
  extractBirthdayDataFromHtml,
  extractEligibleBirthdayCadetsFromCollections,
  generateBirthdayCardHtml,
} from "../lib/birthdayHtmlGenerator";
import {
  type AdminBirthdayRemindersResponse,
  type PublicBirthdaysResponse,
  getDhakaDateParts,
  isBirthdayOnDhakaDate,
} from "../lib/cadetBirthday";
import { checkFirestoreConnection } from "./cadetSyncService";

const BIRTHDAY_HTML_STORAGE_KEY = "cbcc_birthday_card_html_v1";
const BIRTHDAY_HTML_UPDATED_EVENT = "bncc:birthday-html-updated";

let lastFirebaseHtmlSyncAtMs = 0;

async function adminBirthdayFetch(
  input: string,
  init: RequestInit = {}
): Promise<Response> {
  const baseHeaders = Object.fromEntries(new Headers(init.headers || {}).entries());
  const headers = await getServerAuthHeaders(baseHeaders);
  let res = await apiFetch(input, { ...init, headers, credentials: "include" });
  if (res.status === 401 || res.status === 403) {
    const recovered = await recoverServerAuthHeaders(baseHeaders);
    if (recovered) {
      res = await apiFetch(input, {
        ...init,
        headers: recovered,
        credentials: "include",
      });
    }
  }
  return res;
}

function readCachedBirthdayHtml(): string {
  if (typeof window === "undefined") return "";
  try {
    return window.localStorage.getItem(BIRTHDAY_HTML_STORAGE_KEY) || "";
  } catch {
    return "";
  }
}

export function cacheGeneratedBirthdayHtml(html: string): void {
  if (typeof window === "undefined" || !html || !html.includes("bncc-birthday-data")) return;
  try {
    window.localStorage.setItem(BIRTHDAY_HTML_STORAGE_KEY, html);
  } catch {
    // Ignore storage quota restrictions
  }
}

export function notifyBirthdayHtmlUpdated(): void {
  if (typeof window === "undefined") return;
  window.dispatchEvent(new CustomEvent(BIRTHDAY_HTML_UPDATED_EVENT));
}

export const BIRTHDAY_HTML_EVENT_NAME = BIRTHDAY_HTML_UPDATED_EVENT;

/**
 * Loads today's BNCC Birthday Wishes directly from the pre-converted HTML file (`/birthday-card.html`).
 * Requires ZERO Firebase reads and ZERO runtime database queries.
 */
export async function fetchPublicTodayBirthdays(): Promise<PublicBirthdaysResponse> {
  const clientDhaka = getDhakaDateParts();
  let htmlText = "";

  try {
    const htmlUrl = assetUrl("/birthday-card.html");
    const res = await fetch(htmlUrl, {
      method: "GET",
      cache: "no-store",
    });
    if (res.ok) {
      const contentType = String(res.headers.get("content-type") || "").toLowerCase();
      const body = await res.text();
      if (
        (contentType.includes("text/html") || body.trim().toLowerCase().startsWith("<!doctype html")) &&
        body.includes("bncc-birthday-data")
      ) {
        htmlText = body;
        cacheGeneratedBirthdayHtml(body);
      }
    }
  } catch {
    // Network / offline fallback handled via cached HTML below
  }

  if (!htmlText) {
    htmlText = readCachedBirthdayHtml();
  }

  if (!htmlText) {
    return {
      dhakaDate: clientDhaka.isoDate,
      count: 0,
      birthdays: [],
    };
  }

  const extracted = extractBirthdayDataFromHtml(htmlText);
  if (!extracted || !Array.isArray(extracted.cadets)) {
    return {
      dhakaDate: clientDhaka.isoDate,
      count: 0,
      birthdays: [],
    };
  }

  // Strict Asia/Dhaka date filter directly against the HTML-embedded roster
  const verifiedBirthdays = extracted.cadets.filter((c) =>
    isBirthdayOnDhakaDate(Number(c.birthMonth), Number(c.birthDay), clientDhaka)
  );

  return {
    dhakaDate: clientDhaka.isoDate,
    count: verifiedBirthdays.length,
    birthdays: verifiedBirthdays,
  };
}

/**
 * Whenever Firebase Cloud Firestore is connected & authenticated in Admin,
 * automatically converts the database birthday records into `/birthday-card.html`.
 */
export async function syncFirebaseBirthdaysToHtml(options?: {
  collections?: {
    centralRecords?: any[];
    cadetProfiles?: any[];
    userProfiles?: any[];
    users?: any[];
  };
  forceWrite?: boolean;
  minIntervalMs?: number;
}): Promise<{
  synced: boolean;
  totalEligibleCadets: number;
  metadata: BirthdayHtmlSnapshotMeta | null;
}> {
  const minInterval = options?.minIntervalMs ?? 0;
  if (!options?.forceWrite && minInterval > 0 && Date.now() - lastFirebaseHtmlSyncAtMs < minInterval) {
    return { synced: false, totalEligibleCadets: 0, metadata: null };
  }

  let cols = options?.collections;
  if (!cols) {
    if (!auth.currentUser || auth.currentUser.isAnonymous) {
      return { synced: false, totalEligibleCadets: 0, metadata: null };
    }
    const conn = await checkFirestoreConnection();
    if (!conn.connected) {
      return { synced: false, totalEligibleCadets: 0, metadata: null };
    }

    const [centralSnap, cpSnap, upSnap, usersSnap] = await Promise.all([
      getDocs(collection(db, "central_cadet_records")).catch(() => null),
      getDocs(collection(db, "cadet_profiles")).catch(() => null),
      getDocs(collection(db, "user_profiles")).catch(() => null),
      getDocs(collection(db, "users")).catch(() => null),
    ]);

    if (!centralSnap && !cpSnap && !upSnap && !usersSnap) {
      return { synced: false, totalEligibleCadets: 0, metadata: null };
    }

    cols = {
      centralRecords: centralSnap ? centralSnap.docs.map((d) => ({ ...d.data(), internalRecordId: (d.data() as any)?.internalRecordId || d.id })) : [],
      cadetProfiles: cpSnap ? cpSnap.docs.map((d) => ({ ...d.data(), userId: (d.data() as any)?.userId || d.id })) : [],
      userProfiles: upSnap ? upSnap.docs.map((d) => ({ ...d.data(), uid: (d.data() as any)?.uid || d.id })) : [],
      users: usersSnap ? usersSnap.docs.map((d) => ({ ...d.data(), uid: (d.data() as any)?.uid || d.id })) : [],
    };
  }

  // Generate client-side HTML immediately for local/static offline resilience
  const projected = extractEligibleBirthdayCadetsFromCollections(cols);
  const generatedHtml = generateBirthdayCardHtml(projected, {
    source: "firebase_direct_sync",
  });
  cacheGeneratedBirthdayHtml(generatedHtml);
  lastFirebaseHtmlSyncAtMs = Date.now();

  let serverMeta: BirthdayHtmlSnapshotMeta | null =
    extractBirthdayDataFromHtml(generatedHtml)?.metadata || null;

  // Push directly to backend so /birthday-card.html on disk updates for every visitor/device
  try {
    const res = await adminBirthdayFetch("/api/admin/birthdays/convert-html", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        source: "firebase_direct_sync",
        forceWrite: Boolean(options?.forceWrite),
        collections: cols,
      }),
    });
    const parsed = await safeJson<{
      success?: boolean;
      metadata?: BirthdayHtmlSnapshotMeta;
    }>(res);
    if (parsed.ok && parsed.data?.metadata) {
      serverMeta = parsed.data.metadata;
    }
  } catch {
    // Non-fatal in pure static deployments; local HTML cache remains updated
  }

  notifyBirthdayHtmlUpdated();

  return {
    synced: true,
    totalEligibleCadets: serverMeta?.totalEligibleCadets ?? projected.length,
    metadata: serverMeta,
  };
}

export async function convertServerDatabaseToBirthdayHtml(
  forceWrite = true
): Promise<{
  success: boolean;
  totalEligibleCadets: number;
  metadata: BirthdayHtmlSnapshotMeta | null;
}> {
  try {
    const res = await adminBirthdayFetch("/api/admin/birthdays/convert-html", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        source: "admin_manual_convert",
        forceWrite,
      }),
    });
    const parsed = await safeJson<{
      success?: boolean;
      totalEligibleCadets?: number;
      metadata?: BirthdayHtmlSnapshotMeta;
    }>(res);
    if (parsed.ok && parsed.data?.success) {
      notifyBirthdayHtmlUpdated();
      return {
        success: true,
        totalEligibleCadets: Number(parsed.data.totalEligibleCadets || 0),
        metadata: parsed.data.metadata || null,
      };
    }
  } catch {
    // Non-fatal fallback
  }
  return { success: false, totalEligibleCadets: 0, metadata: null };
}

export async function fetchAdminBirthdayHtmlStatus(): Promise<{
  dhakaDate: string;
  todayCount: number;
  metadata: BirthdayHtmlSnapshotMeta | null;
  htmlPath: string;
} | null> {
  try {
    const res = await adminBirthdayFetch("/api/admin/birthdays/html-status", {
      method: "GET",
      cache: "no-store",
    });
    const parsed = await safeJson<{
      dhakaDate: string;
      todayCount: number;
      metadata: BirthdayHtmlSnapshotMeta | null;
      htmlPath: string;
    }>(res);
    return parsed.ok && parsed.data ? parsed.data : null;
  } catch {
    return null;
  }
}

export async function fetchAdminBirthdayReminders(): Promise<AdminBirthdayRemindersResponse | null> {
  try {
    const res = await adminBirthdayFetch("/api/admin/birthdays/reminders", {
      method: "GET",
      cache: "no-store",
    });
    const parsed = await safeJson<AdminBirthdayRemindersResponse>(res);
    if (!parsed.ok || !parsed.data) return null;
    return {
      dhakaDate: parsed.data.dhakaDate || getDhakaDateParts().isoDate,
      unreadCount: Number(parsed.data.unreadCount || 0),
      reminders: Array.isArray(parsed.data.reminders) ? parsed.data.reminders : [],
      upcomingWeek: Array.isArray(parsed.data.upcomingWeek) ? parsed.data.upcomingWeek : [],
    };
  } catch {
    return null;
  }
}

export async function markAdminBirthdayReminderRead(reminderId: string): Promise<boolean> {
  try {
    const res = await adminBirthdayFetch(
      `/api/admin/birthdays/reminders/${encodeURIComponent(reminderId)}/read`,
      {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
      }
    );
    return res.ok;
  } catch {
    return false;
  }
}

export async function markAllAdminBirthdayRemindersRead(): Promise<boolean> {
  try {
    const res = await adminBirthdayFetch("/api/admin/birthdays/reminders/read-all", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
    });
    return res.ok;
  } catch {
    return false;
  }
}
