/**
 * @license
 * SPDX-License-Identifier: Apache-2.0
 */

import { apiFetch, isJsonResponse } from "../lib/api";
import { getServerAuthHeaders, recoverServerAuthHeaders } from "../lib/auth";

export type EmailTransportMode = "auto" | "oauth" | "smtp";
export type OAuthConnectionStatus = "connected" | "needs_reconnect" | "disconnected";

export interface EmailNotificationToggles {
  birthdayDigest: boolean;
  birthdayCadetGreeting: boolean;
  applicationUpdates: boolean;
  certificateUpdates: boolean;
  noticeBroadcasts: boolean;
  passwordSecurityAlerts: boolean;
  systemAlerts: boolean;
}

export interface EmailSettingsState {
  transportMode: EmailTransportMode;
  digestRecipients: string[];
  adminAlertRecipients: string[];
  replyToEmail: string;
  toggles: EmailNotificationToggles;
}

export interface EmailStatusResponse {
  oauth: {
    configured: boolean;
    status: OAuthConnectionStatus;
    connectedEmail: string | null;
    connectedAt: string | null;
    lastRefreshedAt: string | null;
    lastError: string | null;
    scopes: string[];
  };
  smtp: {
    configured: boolean;
    userConfigured: boolean;
    passwordConfigured: boolean;
    host: string;
    port: number;
    secure: boolean;
    senderEmail: string | null;
    configIssues?: string[];
  };
  security: {
    tokenEncryptionKeyConfigured: boolean;
    cronSecretConfigured: boolean;
  };
  settings: EmailSettingsState;
  birthdayDigest: {
    lastSentDhakaDate: string | null;
    lastSentAt: string | null;
    lastSentCount: number;
  };
  stats: {
    totalLogs: number;
    sentCount: number;
    failedCount: number;
  };
}

export interface EmailDeliveryLogPublic {
  id: string;
  recipient: string;
  subject: string;
  category: string;
  transportUsed: "oauth" | "smtp" | "none";
  status: "sent" | "failed";
  messageId?: string;
  error?: string;
  actorName?: string;
  timestamp: string;
  retriedFromId?: string;
  canRetry: boolean;
}

export interface EmailLogsResponse {
  logs: EmailDeliveryLogPublic[];
  total: number;
  page: number;
  limit: number;
  totalPages: number;
}

export interface EmailAudiencesResponse {
  audiences: {
    activeCadets: string[];
    approvedApplicants: string[];
    portalUsers: string[];
  };
}

export interface AdminComposeSendResponse {
  success: boolean;
  total: number;
  sent: number;
  failed: number;
  results: Array<{
    recipient: string;
    success: boolean;
    messageId?: string;
    transportUsed: string;
    error?: string;
  }>;
}

async function adminEmailFetch<T>(
  path: string,
  init: RequestInit = {}
): Promise<T> {
  const baseHeaders = (init.headers as Record<string, string>) || {};
  let headers = await getServerAuthHeaders(baseHeaders);
  let res = await apiFetch(path, {
    ...init,
    headers,
    credentials: "include",
  });

  if (res.status === 401) {
    headers = await recoverServerAuthHeaders(baseHeaders);
    res = await apiFetch(path, {
      ...init,
      headers,
      credentials: "include",
    });
  }

  const data = isJsonResponse(res) ? await res.json().catch(() => null) : null;
  if (!res.ok) {
    throw new Error(data?.error || `Request failed (${res.status})`);
  }
  return data as T;
}

export function fetchEmailStatus(): Promise<EmailStatusResponse> {
  return adminEmailFetch<EmailStatusResponse>("/api/admin/email/status");
}

export function saveEmailSettings(
  settings: Partial<EmailSettingsState>
): Promise<{ success: boolean; settings: EmailSettingsState }> {
  return adminEmailFetch("/api/admin/email/settings", {
    method: "PUT",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(settings),
  });
}

export function startGoogleOAuth(): Promise<{ url: string; redirectUri: string }> {
  return adminEmailFetch("/api/auth/google/start");
}

export function disconnectGoogleOAuth(): Promise<{ success: boolean; revoked: boolean }> {
  return adminEmailFetch("/api/auth/google/disconnect", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({}),
  });
}

export interface VerifySmtpResponse {
  ok: boolean;
  host?: string;
  port?: number;
  secure?: boolean;
  userConfigured?: boolean;
  passwordConfigured?: boolean;
  senderEmail?: string | null;
  errorCode?: string;
  error?: string;
  configIssues?: string[];
}

export async function verifySmtpConnection(): Promise<VerifySmtpResponse> {
  const baseHeaders: Record<string, string> = { "Content-Type": "application/json" };
  let headers = await getServerAuthHeaders(baseHeaders);
  let res = await apiFetch("/api/admin/email/verify-smtp", {
    method: "POST",
    headers,
    credentials: "include",
    body: JSON.stringify({}),
  });

  if (res.status === 401) {
    headers = await recoverServerAuthHeaders(baseHeaders);
    res = await apiFetch("/api/admin/email/verify-smtp", {
      method: "POST",
      headers,
      credentials: "include",
      body: JSON.stringify({}),
    });
  }

  const data = isJsonResponse(res) ? await res.json().catch(() => null) : null;
  if (data && typeof data.ok === "boolean") {
    return data as VerifySmtpResponse;
  }
  if (!res.ok) {
    throw new Error(data?.error || `SMTP verification failed (${res.status})`);
  }
  return (data || { ok: false, error: "Empty verification response." }) as VerifySmtpResponse;
}

export function sendTestEmail(to: string): Promise<{
  success: boolean;
  messageId?: string;
  transportUsed: string;
  error?: string;
}> {
  return adminEmailFetch("/api/admin/email/test", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ to }),
  });
}

export function fetchEmailAudiences(): Promise<EmailAudiencesResponse> {
  return adminEmailFetch<EmailAudiencesResponse>("/api/admin/email/audiences");
}

export function sendAdminComposedEmail(payload: {
  recipients: string[];
  subject: string;
  htmlBody: string;
}): Promise<AdminComposeSendResponse> {
  return adminEmailFetch<AdminComposeSendResponse>("/api/admin/email/send", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(payload),
  });
}

export function fetchEmailLogs(params?: {
  page?: number;
  limit?: number;
  status?: "all" | "sent" | "failed";
  search?: string;
}): Promise<EmailLogsResponse> {
  const qs = new URLSearchParams();
  if (params?.page) qs.set("page", String(params.page));
  if (params?.limit) qs.set("limit", String(params.limit));
  if (params?.status) qs.set("status", params.status);
  if (params?.search) qs.set("search", params.search);
  const queryStr = qs.toString();
  return adminEmailFetch<EmailLogsResponse>(
    `/api/admin/email/logs${queryStr ? `?${queryStr}` : ""}`
  );
}

export function retryFailedEmail(logId: string): Promise<{
  success: boolean;
  messageId?: string;
  transportUsed: string;
  error?: string;
}> {
  return adminEmailFetch(`/api/admin/email/logs/${encodeURIComponent(logId)}/retry`, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({}),
  });
}

export function runBirthdayDigestNow(force = false): Promise<{
  success: boolean;
  executed: boolean;
  skippedReason?: string;
  dhakaDate: string;
  matchedCount: number;
  digestSent: number;
  cadetGreetingsSent: number;
  cadets: Array<{ fullName: string; cadetNumber?: string; batch?: string }>;
}> {
  return adminEmailFetch("/api/admin/email/birthday-digest/run", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ force }),
  });
}
