/**
 * @license
 * SPDX-License-Identifier: Apache-2.0
 */

import { apiFetch, safeJson } from "../lib/api";
import { getServerAuthHeaders, recoverServerAuthHeaders } from "../lib/auth";
import {
  type AdminBirthdayRemindersResponse,
  type PublicBirthdaysResponse,
  getDhakaDateParts,
  isBirthdayOnDhakaDate,
} from "../lib/cadetBirthday";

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

export async function fetchPublicTodayBirthdays(): Promise<PublicBirthdaysResponse> {
  try {
    const res = await apiFetch("/api/public/cadet-birthdays", {
      method: "GET",
      cache: "no-store",
    });
    const parsed = await safeJson<PublicBirthdaysResponse>(res);
    if (!parsed.ok || !parsed.data || !Array.isArray(parsed.data.birthdays)) {
      return {
        dhakaDate: getDhakaDateParts().isoDate,
        count: 0,
        birthdays: [],
      };
    }

    const clientDhaka = getDhakaDateParts();
    // Double-guard against stale edge cache or midnight rollover
    const verifiedBirthdays = parsed.data.birthdays.filter((c) =>
      isBirthdayOnDhakaDate(Number(c.birthMonth), Number(c.birthDay), clientDhaka)
    );

    return {
      dhakaDate: clientDhaka.isoDate,
      count: verifiedBirthdays.length,
      birthdays: verifiedBirthdays,
    };
  } catch {
    return {
      dhakaDate: getDhakaDateParts().isoDate,
      count: 0,
      birthdays: [],
    };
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
