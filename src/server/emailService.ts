/**
 * @license
 * SPDX-License-Identifier: Apache-2.0
 */

import crypto from "crypto";
import fs from "fs";
import path from "path";
import { google } from "googleapis";
import nodemailer, { type Transporter } from "nodemailer";
import { extractBirthdayDataFromHtml } from "../lib/birthdayHtmlGenerator";
import {
  formatBirthdayDateDDMonthYYYY,
  getDhakaClockParts,
  isBirthdayOnDhakaDate,
  type PublicBirthdayCadet,
} from "../lib/cadetBirthday";
import { readExistingBirthdayCardHtml } from "./birthdayHtmlStore";

export const OFFICIAL_BNCC_GMAIL = "cbccbnccplatoon@gmail.com";
export const GMAIL_OAUTH_SCOPES = [
  "https://www.googleapis.com/auth/gmail.send",
  "https://www.googleapis.com/auth/userinfo.email",
] as const;

export type EmailTransportMode = "auto" | "oauth" | "smtp";
export type OAuthConnectionStatus = "connected" | "needs_reconnect" | "disconnected";
export type EmailCategory =
  | "test_email"
  | "birthday_digest"
  | "birthday_greeting"
  | "application_received"
  | "application_approved"
  | "application_rejected"
  | "certificate_applied"
  | "certificate_approved"
  | "certificate_rejected"
  | "notice_published"
  | "password_change_security"
  | "admin_system_alert"
  | "admin_compose"
  | "admin_bulk";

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

interface EncryptedSecretEnvelope {
  alg: "aes-256-gcm";
  iv: string;
  tag: string;
  ciphertext: string;
}

export interface StoredOAuthAccount {
  status: OAuthConnectionStatus;
  connectedEmail: string;
  connectedAt?: string;
  lastRefreshedAt?: string;
  lastError?: string;
  scopes: string[];
  encryptedRefreshToken?: EncryptedSecretEnvelope;
  encryptedAccessToken?: EncryptedSecretEnvelope;
  expiryDateMs?: number;
}

export interface EmailDeliveryLogEntry {
  id: string;
  recipient: string;
  subject: string;
  category: EmailCategory;
  transportUsed: "oauth" | "smtp" | "none";
  status: "sent" | "failed";
  messageId?: string;
  error?: string;
  actorName?: string;
  timestamp: string;
  retriedFromId?: string;
  retryPayload?: {
    to: string;
    subject: string;
    html: string;
    text: string;
    replyTo?: string;
    category: EmailCategory;
  };
}

interface PersistedEmailStore {
  schemaVersion: "bncc-email-store-v1";
  oauth: StoredOAuthAccount;
  settings: EmailSettingsState;
  lastBirthdayDigestDhakaDate: string;
  lastBirthdayDigestAt?: string;
  lastBirthdayDigestCount?: number;
  logs: EmailDeliveryLogEntry[];
}

export interface EmailServiceInitOptions {
  dataRootDir: string;
  getPortalPublicUrl?: () => string;
  readCadetEmailsForBirthdays?: () => Array<{ name?: string; cadetNumber?: string; email?: string }>;
}

const EPHEMERAL_ENC_FALLBACK = crypto.randomBytes(32);

function getEncryptionKeyBuffer(): { key: Buffer; configured: boolean } {
  const raw = (process.env.TOKEN_ENCRYPTION_KEY || "").trim();
  if (raw) {
    return {
      key: crypto.createHash("sha256").update(raw, "utf8").digest(),
      configured: true,
    };
  }
  const sessionSecret = (process.env.SESSION_SECRET || "").trim();
  if (sessionSecret) {
    return {
      key: crypto.createHash("sha256").update(`${sessionSecret}:bncc-oauth-tokens`, "utf8").digest(),
      configured: false,
    };
  }
  return {
    key: EPHEMERAL_ENC_FALLBACK,
    configured: false,
  };
}

function encryptSecret(plaintext: string): EncryptedSecretEnvelope {
  const { key } = getEncryptionKeyBuffer();
  const iv = crypto.randomBytes(12);
  const cipher = crypto.createCipheriv("aes-256-gcm", key, iv);
  const encrypted = Buffer.concat([cipher.update(plaintext, "utf8"), cipher.final()]);
  const tag = cipher.getAuthTag();
  return {
    alg: "aes-256-gcm",
    iv: iv.toString("base64"),
    tag: tag.toString("base64"),
    ciphertext: encrypted.toString("base64"),
  };
}

function decryptSecret(env?: EncryptedSecretEnvelope | null): string | null {
  if (!env || env.alg !== "aes-256-gcm" || !env.iv || !env.tag || !env.ciphertext) {
    return null;
  }
  try {
    const { key } = getEncryptionKeyBuffer();
    const decipher = crypto.createDecipheriv(
      "aes-256-gcm",
      key,
      Buffer.from(env.iv, "base64")
    );
    decipher.setAuthTag(Buffer.from(env.tag, "base64"));
    const decrypted = Buffer.concat([
      decipher.update(Buffer.from(env.ciphertext, "base64")),
      decipher.final(),
    ]);
    return decrypted.toString("utf8");
  } catch {
    return null;
  }
}

export function sanitizeEmailAddress(raw: unknown): string {
  const clean = String(raw || "")
    .replace(/[\r\n<>"]/g, "")
    .trim()
    .toLowerCase();
  if (!clean || clean.length > 180) return "";
  if (!/^[a-z0-9.!#$%&'*+/=?^_`{|}~-]+@[a-z0-9-]+(?:\.[a-z0-9-]+)+$/i.test(clean)) {
    return "";
  }
  return clean;
}

export function parseEmailRecipientList(input: unknown, maxCount = 200): string[] {
  const rawItems = Array.isArray(input)
    ? input
    : String(input || "")
        .split(/[\s,;]+/)
        .filter(Boolean);
  const out: string[] = [];
  const seen = new Set<string>();
  for (const item of rawItems) {
    const email = sanitizeEmailAddress(item);
    if (email && !seen.has(email)) {
      seen.add(email);
      out.push(email);
      if (out.length >= maxCount) break;
    }
  }
  return out;
}

function sanitizeHeaderText(input: unknown, maxLen = 220): string {
  return String(input || "")
    .replace(/[\r\n\t]+/g, " ")
    .replace(/\s+/g, " ")
    .trim()
    .slice(0, maxLen);
}

export function escapeHtml(input: unknown): string {
  return String(input ?? "")
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;")
    .replace(/'/g, "&#39;");
}

export function sanitizeSafeHttpUrl(rawUrl: unknown, fallback = ""): string {
  const trimmed = String(rawUrl || "").trim();
  if (!trimmed) return fallback;
  try {
    const parsed = new URL(trimmed);
    if (parsed.protocol === "https:" || parsed.protocol === "http:") {
      return parsed.toString();
    }
  } catch {
    // Reject non-http/https or malformed URLs
  }
  return fallback;
}

export function sanitizeAdminEmailHtml(rawHtml: unknown): string {
  let html = String(rawHtml || "").slice(0, 40_000);
  html = html
    .replace(/<\s*(script|style|iframe|object|embed|form|input|button|meta|link|base)[^>]*>[\s\S]*?<\s*\/\s*\1\s*>/gi, "")
    .replace(/<\s*(script|style|iframe|object|embed|form|input|button|meta|link|base)[^>]*\/?>/gi, "")
    .replace(/\son[a-z]+\s*=\s*(?:"[^"]*"|'[^']*'|[^\s>]+)/gi, "")
    .replace(/(href|src)\s*=\s*(['"]?)\s*(?:javascript:|vbscript:|data:text\/html)[^'"\s>]*/gi, '$1=$2#')
    .trim();
  return html;
}

export function stripHtmlToPlainText(html: string): string {
  return String(html || "")
    .replace(/<\s*br\s*\/?>/gi, "\n")
    .replace(/<\/\s*(p|div|li|h[1-6]|tr)\s*>/gi, "\n")
    .replace(/<[^>]+>/g, " ")
    .replace(/&nbsp;/gi, " ")
    .replace(/&amp;/gi, "&")
    .replace(/&lt;/gi, "<")
    .replace(/&gt;/gi, ">")
    .replace(/&quot;/gi, '"')
    .replace(/&#39;/gi, "'")
    .replace(/[ \t]+\n/g, "\n")
    .replace(/\n{3,}/g, "\n\n")
    .trim();
}

function encodeMimeHeaderUtf8(value: string): string {
  const clean = sanitizeHeaderText(value, 240);
  if (/^[\x20-\x7E]*$/.test(clean)) return clean;
  return `=?UTF-8?B?${Buffer.from(clean, "utf8").toString("base64")}?=`;
}

function buildRawBase64UrlMime(params: {
  from: string;
  to: string;
  subject: string;
  html: string;
  text: string;
  replyTo?: string;
}): string {
  const boundary = `bncc_boundary_${crypto.randomBytes(12).toString("hex")}`;
  const headers: string[] = [
    `From: ${params.from}`,
    `To: ${sanitizeEmailAddress(params.to)}`,
    ...(params.replyTo && sanitizeEmailAddress(params.replyTo)
      ? [`Reply-To: ${sanitizeEmailAddress(params.replyTo)}`]
      : []),
    `Subject: ${encodeMimeHeaderUtf8(params.subject)}`,
    "MIME-Version: 1.0",
    `Content-Type: multipart/alternative; boundary="${boundary}"`,
  ];

  const textPart = [
    `--${boundary}`,
    'Content-Type: text/plain; charset="UTF-8"',
    "Content-Transfer-Encoding: base64",
    "",
    Buffer.from(params.text || stripHtmlToPlainText(params.html), "utf8").toString("base64"),
  ].join("\r\n");

  const htmlPart = [
    `--${boundary}`,
    'Content-Type: text/html; charset="UTF-8"',
    "Content-Transfer-Encoding: base64",
    "",
    Buffer.from(params.html, "utf8").toString("base64"),
  ].join("\r\n");

  const fullMessage = `${headers.join("\r\n")}\r\n\r\n${textPart}\r\n${htmlPart}\r\n--${boundary}--\r\n`;
  return Buffer.from(fullMessage, "utf8").toString("base64url");
}

export function buildBnccBrandedEmail(params: {
  title: string;
  categoryLabel: string;
  greeting?: string;
  bodyHtml: string;
  bodyText?: string;
  metaRows?: Array<{ label: string; value: string }>;
  ctaLabel?: string;
  ctaUrl?: string;
  footerNote?: string;
}): { html: string; text: string } {
  const safeCtaUrl = sanitizeSafeHttpUrl(params.ctaUrl);
  const safeTitle = escapeHtml(params.title);
  const safeCategory = escapeHtml(params.categoryLabel);
  const safeGreeting = params.greeting ? escapeHtml(params.greeting) : "";
  const safeFooter = escapeHtml(
    params.footerNote ||
      "This is an official automated communication from the Cox's Bazar City College BNCC Platoon Portal (Army Wing, 15 BNCC Battalion, Karnaphuli Regiment)."
  );

  const metaHtml =
    Array.isArray(params.metaRows) && params.metaRows.length > 0
      ? `<table role="presentation" width="100%" cellpadding="0" cellspacing="0" style="margin:20px 0;background:#F8FAFC;border:1px solid #E2E8F0;border-radius:10px;overflow:hidden;">
          ${params.metaRows
            .map(
              (row) => `<tr>
                <td style="padding:10px 14px;border-bottom:1px solid #E2E8F0;font-size:12px;font-weight:700;color:#475569;width:36%;text-transform:uppercase;letter-spacing:0.04em;">${escapeHtml(
                  row.label
                )}</td>
                <td style="padding:10px 14px;border-bottom:1px solid #E2E8F0;font-size:13px;font-weight:600;color:#0F172A;">${escapeHtml(
                  row.value
                )}</td>
              </tr>`
            )
            .join("")}
        </table>`
      : "";

  const ctaHtml =
    safeCtaUrl && params.ctaLabel
      ? `<div style="margin:24px 0 8px;">
          <a href="${escapeHtml(
            safeCtaUrl
          )}" target="_blank" rel="noopener noreferrer" style="display:inline-block;padding:12px 24px;background-color:#002147;color:#FFFFFF;border:2px solid #C5A059;border-radius:10px;text-decoration:none;font-size:13px;font-weight:800;letter-spacing:0.05em;text-transform:uppercase;">
            ${escapeHtml(params.ctaLabel)}
          </a>
        </div>`
      : "";

  const html = `<!doctype html>
<html lang="en">
  <head>
    <meta charset="utf-8" />
    <meta name="viewport" content="width=device-width,initial-scale=1.0" />
    <title>${safeTitle}</title>
  </head>
  <body style="margin:0;padding:0;background-color:#F1F5F9;font-family:'Segoe UI',Roboto,Helvetica,Arial,sans-serif;color:#0F172A;">
    <table role="presentation" width="100%" cellpadding="0" cellspacing="0" style="background-color:#F1F5F9;padding:28px 12px;">
      <tr>
        <td align="center">
          <table role="presentation" width="100%" cellpadding="0" cellspacing="0" style="max-width:620px;background-color:#FFFFFF;border-radius:16px;overflow:hidden;border:1px solid #CBD5E1;box-shadow:0 8px 24px rgba(0,33,71,0.08);">
            <tr>
              <td style="background:linear-gradient(135deg,#00152E 0%,#002147 100%);padding:26px 28px;border-bottom:4px solid #C5A059;">
                <p style="margin:0 0 6px;font-size:11px;font-weight:800;letter-spacing:0.18em;text-transform:uppercase;color:#C5A059;">
                  COX'S BAZAR CITY COLLEGE BNCC PLATOON · ${safeCategory}
                </p>
                <h1 style="margin:0;font-size:21px;line-height:1.3;font-weight:800;color:#FFFFFF;">
                  ${safeTitle}
                </h1>
              </td>
            </tr>
            <tr>
              <td style="padding:28px;">
                ${
                  safeGreeting
                    ? `<p style="margin:0 0 14px;font-size:15px;font-weight:700;color:#002147;">${safeGreeting}</p>`
                    : ""
                }
                <div style="font-size:14px;line-height:1.68;color:#334155;">
                  ${params.bodyHtml}
                </div>
                ${metaHtml}
                ${ctaHtml}
              </td>
            </tr>
            <tr>
              <td style="background-color:#F8FAFC;padding:18px 28px;border-top:1px solid #E2E8F0;">
                <p style="margin:0 0 6px;font-size:11px;font-weight:700;color:#002147;letter-spacing:0.06em;text-transform:uppercase;">
                  Knowledge · Discipline · Voluntary Service
                </p>
                <p style="margin:0;font-size:11px;line-height:1.5;color:#64748B;">
                  ${safeFooter}
                </p>
              </td>
            </tr>
          </table>
        </td>
      </tr>
    </table>
  </body>
</html>`;

  const metaText =
    Array.isArray(params.metaRows) && params.metaRows.length > 0
      ? `\n\n${params.metaRows.map((r) => `${r.label}: ${r.value}`).join("\n")}`
      : "";
  const ctaText = safeCtaUrl && params.ctaLabel ? `\n\n${params.ctaLabel}: ${safeCtaUrl}` : "";
  const text = `${params.title}\n${"=".repeat(Math.min(48, params.title.length))}\n${
    params.greeting ? `\n${params.greeting}\n` : ""
  }\n${params.bodyText || stripHtmlToPlainText(params.bodyHtml)}${metaText}${ctaText}\n\n--\nCox's Bazar City College BNCC Platoon Portal`;

  return { html, text };
}

function defaultEmailStore(): PersistedEmailStore {
  return {
    schemaVersion: "bncc-email-store-v1",
    oauth: {
      status: "disconnected",
      connectedEmail: "",
      scopes: [],
    },
    settings: {
      transportMode: "auto",
      digestRecipients: [OFFICIAL_BNCC_GMAIL],
      adminAlertRecipients: [OFFICIAL_BNCC_GMAIL],
      replyToEmail: OFFICIAL_BNCC_GMAIL,
      toggles: {
        birthdayDigest: true,
        birthdayCadetGreeting: true,
        applicationUpdates: true,
        certificateUpdates: true,
        noticeBroadcasts: false,
        passwordSecurityAlerts: true,
        systemAlerts: true,
      },
    },
    lastBirthdayDigestDhakaDate: "",
    logs: [],
  };
}

function isInvalidGrantError(err: any): boolean {
  const msg = String(err?.message || err?.response?.data?.error || "").toLowerCase();
  const desc = String(err?.response?.data?.error_description || "").toLowerCase();
  return (
    msg.includes("invalid_grant") ||
    desc.includes("invalid_grant") ||
    msg.includes("token has been expired or revoked")
  );
}

export function createBnccEmailService(options: EmailServiceInitOptions) {
  const { dataRootDir } = options;
  const STORE_FILE = path.join(dataRootDir, "email-service-store.json");
  let cachedTransporter: Transporter | null = null;
  let cachedAppPass = "";

  function resolvePortalUrl(): string {
    const raw =
      options.getPortalPublicUrl?.() ||
      process.env.FRONTEND_URL ||
      process.env.APP_URL ||
      "https://cbccbncc.netlify.app";
    return sanitizeSafeHttpUrl(raw, "https://cbccbncc.netlify.app").replace(/\/+$/, "");
  }

  function readStore(): PersistedEmailStore {
    const base = defaultEmailStore();
    try {
      if (!fs.existsSync(STORE_FILE)) return base;
      const parsed = JSON.parse(fs.readFileSync(STORE_FILE, "utf8"));
      if (!parsed || typeof parsed !== "object") return base;
      return {
        ...base,
        ...parsed,
        oauth: {
          ...base.oauth,
          ...(parsed.oauth || {}),
          scopes: Array.isArray(parsed?.oauth?.scopes) ? parsed.oauth.scopes : [],
        },
        settings: {
          ...base.settings,
          ...(parsed.settings || {}),
          digestRecipients: parseEmailRecipientList(
            parsed?.settings?.digestRecipients ?? base.settings.digestRecipients,
            50
          ),
          adminAlertRecipients: parseEmailRecipientList(
            parsed?.settings?.adminAlertRecipients ?? base.settings.adminAlertRecipients,
            50
          ),
          replyToEmail:
            sanitizeEmailAddress(parsed?.settings?.replyToEmail) || OFFICIAL_BNCC_GMAIL,
          toggles: {
            ...base.settings.toggles,
            ...(parsed?.settings?.toggles || {}),
          },
        },
        logs: Array.isArray(parsed.logs) ? parsed.logs.slice(0, 500) : [],
      };
    } catch {
      return base;
    }
  }

  function writeStore(store: PersistedEmailStore): void {
    fs.mkdirSync(dataRootDir, { recursive: true });
    const temp = `${STORE_FILE}.tmp-${process.pid}-${Date.now()}-${crypto
      .randomBytes(3)
      .toString("hex")}`;
    fs.writeFileSync(temp, JSON.stringify(store, null, 2), "utf8");
    fs.renameSync(temp, STORE_FILE);
  }

  function getOAuthCredentials() {
    const clientId = (process.env.GOOGLE_CLIENT_ID || "").trim();
    const clientSecret = (process.env.GOOGLE_CLIENT_SECRET || "").trim();
    return {
      clientId,
      clientSecret,
      configured: Boolean(clientId && clientSecret),
    };
  }

  function buildOAuth2Client(redirectUri?: string) {
    const { clientId, clientSecret, configured } = getOAuthCredentials();
    if (!configured) {
      throw new Error("GOOGLE_OAUTH_NOT_CONFIGURED");
    }
    const effectiveRedirect =
      (redirectUri || "").trim() || (process.env.GOOGLE_REDIRECT_URI || "").trim();
    return new google.auth.OAuth2(clientId, clientSecret, effectiveRedirect || undefined);
  }

  function readSmtpEnvConfig(): {
    host: "smtp.gmail.com";
    port: 465;
    secure: true;
    user: string;
    pass: string;
    userConfigured: boolean;
    passwordConfigured: boolean;
    configured: boolean;
    issues: string[];
  } {
    const rawUser = String(process.env.BNCC_EMAIL_USER || "")
      .replace(/^["']|["']$/g, "")
      .trim();
    const user = sanitizeEmailAddress(rawUser);

    // Google App Passwords are often copied as 4 groups of 4 chars with spaces ("abcd efgh ijkl mnop").
    // Strip surrounding quotes and all whitespace cleanly without ever logging or returning the secret.
    const rawPass = String(process.env.BNCC_EMAIL_APP_PASSWORD || "")
      .replace(/^["']|["']$/g, "")
      .replace(/[\s\u00A0]+/g, "");

    const issues: string[] = [];
    if (!rawUser) {
      issues.push("Missing BNCC_EMAIL_USER environment variable on backend server.");
    } else if (!user) {
      issues.push("BNCC_EMAIL_USER is not a valid email address.");
    }

    if (!rawPass) {
      issues.push("Missing BNCC_EMAIL_APP_PASSWORD environment variable on backend server.");
    } else if (rawPass.length !== 16) {
      issues.push(
        "BNCC_EMAIL_APP_PASSWORD does not match standard 16-character Google App Password format (ensure you generated an App Password with 2-Step Verification enabled rather than using the normal Gmail password)."
      );
    }

    const userConfigured = Boolean(user);
    const passwordConfigured = Boolean(rawPass);

    return {
      host: "smtp.gmail.com",
      port: 465,
      secure: true,
      user,
      pass: rawPass,
      userConfigured,
      passwordConfigured,
      configured: userConfigured && passwordConfigured,
      issues,
    };
  }

  function isSmtpConfigured(): boolean {
    return readSmtpEnvConfig().configured;
  }

  function formatSafeSmtpError(err: any): { code: string; message: string } {
    const rawMessage = String(err?.message || "");
    const rawResponse = String(err?.response || "");
    const errCode = String(err?.code || "").toUpperCase();
    const combined = `${rawMessage} ${rawResponse}`.toLowerCase();

    if (
      combined.includes("535-5.7.8") ||
      combined.includes("535 5.7.8") ||
      combined.includes("badcredentials") ||
      combined.includes("username and password not accepted") ||
      errCode === "EAUTH"
    ) {
      return {
        code: "SMTP_BAD_CREDENTIALS",
        message:
          "Gmail SMTP authentication rejected (535-5.7.8). Ensure 2-Step Verification is enabled on the sender Gmail account, generate a 16-character Google App Password (do not use your regular Gmail password), and verify BNCC_EMAIL_USER and BNCC_EMAIL_APP_PASSWORD in backend environment variables without extra spaces.",
      };
    }

    if (combined.includes("534-5.7.9") || combined.includes("application-specific password required")) {
      return {
        code: "SMTP_APP_PASSWORD_REQUIRED",
        message:
          "Google requires a dedicated 16-character App Password for SMTP access (534-5.7.9). Generate an App Password in Google Account Security and set BNCC_EMAIL_APP_PASSWORD.",
      };
    }

    if (!isSmtpConfigured()) {
      const cfg = readSmtpEnvConfig();
      return {
        code: "SMTP_ENV_INCOMPLETE",
        message:
          cfg.issues[0] ||
          "BNCC_EMAIL_USER and BNCC_EMAIL_APP_PASSWORD must both be configured on the backend server.",
      };
    }

    if (
      errCode === "ETIMEDOUT" ||
      errCode === "ECONNREFUSED" ||
      errCode === "ECONNRESET" ||
      errCode === "ESOCKET" ||
      combined.includes("timeout")
    ) {
      return {
        code: "SMTP_CONNECTION_ERROR",
        message:
          "Unable to reach smtp.gmail.com on port 465 (SSL). Check outbound network/firewall connectivity on the hosting server.",
      };
    }

    return {
      code: errCode || "SMTP_ERROR",
      message:
        "Gmail SMTP connection or authentication failed. Verify backend SMTP environment variables and App Password status.",
    };
  }

  function getSmtpTransporter(): Transporter {
    const cfg = readSmtpEnvConfig();
    if (!cfg.userConfigured) {
      throw new Error("BNCC_EMAIL_USER is missing or invalid in backend environment variables.");
    }
    if (!cfg.passwordConfigured) {
      throw new Error("BNCC_EMAIL_APP_PASSWORD is missing in backend environment variables.");
    }
    const cacheKey = crypto
      .createHash("sha256")
      .update(`${cfg.user}:${cfg.pass}`, "utf8")
      .digest("hex");
    if (!cachedTransporter || cachedAppPass !== cacheKey) {
      cachedAppPass = cacheKey;
      cachedTransporter = nodemailer.createTransport({
        host: "smtp.gmail.com",
        port: 465,
        secure: true,
        auth: {
          user: cfg.user,
          pass: cfg.pass,
        },
        connectionTimeout: 12000,
        greetingTimeout: 12000,
        socketTimeout: 20000,
      });
    }
    return cachedTransporter;
  }

  function appendDeliveryLog(entry: Omit<EmailDeliveryLogEntry, "id" | "timestamp">) {
    const store = readStore();
    const fullEntry: EmailDeliveryLogEntry = {
      ...entry,
      id: `eml_${Date.now()}_${crypto.randomBytes(3).toString("hex")}`,
      timestamp: new Date().toISOString(),
    };
    store.logs.unshift(fullEntry);
    store.logs = store.logs.slice(0, 500);
    writeStore(store);
    return fullEntry;
  }

  async function sendViaOAuthInternal(params: {
    to: string;
    subject: string;
    html: string;
    text: string;
    replyTo?: string;
  }): Promise<{ messageId: string }> {
    const store = readStore();
    if (store.oauth.status !== "connected") {
      throw new Error(
        store.oauth.status === "needs_reconnect"
          ? "Gmail OAuth token expired or revoked. Please reconnect in Admin > Email Management."
          : "No Gmail account is connected via OAuth 2.0."
      );
    }

    const refreshToken = decryptSecret(store.oauth.encryptedRefreshToken);
    const accessToken = decryptSecret(store.oauth.encryptedAccessToken);
    if (!refreshToken) {
      store.oauth.status = "needs_reconnect";
      store.oauth.lastError =
        "Stored OAuth refresh token could not be decrypted. Reconnect Gmail in Email Settings.";
      writeStore(store);
      throw new Error(store.oauth.lastError);
    }

    const client = buildOAuth2Client();
    client.setCredentials({
      refresh_token: refreshToken,
      access_token: accessToken || undefined,
      expiry_date: store.oauth.expiryDateMs,
    });

    try {
      const tokenRes = await client.getAccessToken();
      if (!tokenRes?.token) {
        throw new Error("Unable to acquire Gmail OAuth access token.");
      }

      const freshStore = readStore();
      if (client.credentials.access_token && client.credentials.access_token !== accessToken) {
        freshStore.oauth.encryptedAccessToken = encryptSecret(client.credentials.access_token);
        freshStore.oauth.lastRefreshedAt = new Date().toISOString();
      }
      if (client.credentials.refresh_token) {
        freshStore.oauth.encryptedRefreshToken = encryptSecret(client.credentials.refresh_token);
      }
      if (client.credentials.expiry_date) {
        freshStore.oauth.expiryDateMs = client.credentials.expiry_date;
      }
      writeStore(freshStore);

      const senderAddress = freshStore.oauth.connectedEmail || OFFICIAL_BNCC_GMAIL;
      const raw = buildRawBase64UrlMime({
        from: `CBCC BNCC Platoon <${senderAddress}>`,
        to: params.to,
        subject: params.subject,
        html: params.html,
        text: params.text,
        replyTo: params.replyTo || freshStore.settings.replyToEmail,
      });

      const gmail = google.gmail({ version: "v1", auth: client });
      const sent = await gmail.users.messages.send({
        userId: "me",
        requestBody: { raw },
      });

      return {
        messageId: String(sent.data.id || `gmail_${Date.now()}`),
      };
    } catch (err: any) {
      if (isInvalidGrantError(err)) {
        const brokenStore = readStore();
        brokenStore.oauth.status = "needs_reconnect";
        brokenStore.oauth.lastError =
          "Google OAuth authorization expired or was revoked (invalid_grant). Reconnect Gmail in Email Settings.";
        delete brokenStore.oauth.encryptedAccessToken;
        delete brokenStore.oauth.encryptedRefreshToken;
        writeStore(brokenStore);
      }
      throw new Error(err?.response?.data?.error_description || err?.message || "Gmail API send failed");
    }
  }

  async function sendViaSmtpInternal(params: {
    to: string;
    subject: string;
    html: string;
    text: string;
    replyTo?: string;
  }): Promise<{ messageId: string }> {
    const cfg = readSmtpEnvConfig();
    const transporter = getSmtpTransporter();
    const store = readStore();
    const senderUser = cfg.user;
    try {
      const info = await transporter.sendMail({
        from: `"Cox's Bazar City College BNCC Platoon" <${senderUser}>`,
        to: sanitizeEmailAddress(params.to),
        replyTo: sanitizeEmailAddress(params.replyTo || store.settings.replyToEmail) || senderUser,
        subject: sanitizeHeaderText(params.subject, 220),
        text: params.text || stripHtmlToPlainText(params.html),
        html: params.html,
      });
      return {
        messageId: String(info.messageId || `smtp_${Date.now()}`),
      };
    } catch (err: any) {
      const safe = formatSafeSmtpError(err);
      throw new Error(safe.message);
    }
  }

  async function sendEmail(params: {
    to: string;
    subject: string;
    html: string;
    text?: string;
    replyTo?: string;
    category: EmailCategory;
    actorName?: string;
    retriedFromId?: string;
    preferredTransport?: EmailTransportMode;
  }): Promise<{
    success: boolean;
    messageId?: string;
    transportUsed: "oauth" | "smtp" | "none";
    error?: string;
    log: EmailDeliveryLogEntry;
  }> {
    const cleanTo = sanitizeEmailAddress(params.to);
    const cleanSubject = sanitizeHeaderText(params.subject, 220);
    const textBody = params.text || stripHtmlToPlainText(params.html);

    if (!cleanTo) {
      const log = appendDeliveryLog({
        recipient: String(params.to || "(invalid)"),
        subject: cleanSubject || "(no subject)",
        category: params.category,
        transportUsed: "none",
        status: "failed",
        error: "Invalid recipient email address.",
        actorName: params.actorName,
        retriedFromId: params.retriedFromId,
      });
      return { success: false, transportUsed: "none", error: log.error, log };
    }

    if (!cleanSubject) {
      const log = appendDeliveryLog({
        recipient: cleanTo,
        subject: "(empty subject)",
        category: params.category,
        transportUsed: "none",
        status: "failed",
        error: "Email subject is required.",
        actorName: params.actorName,
        retriedFromId: params.retriedFromId,
      });
      return { success: false, transportUsed: "none", error: log.error, log };
    }

    const store = readStore();
    const mode = params.preferredTransport || store.settings.transportMode || "auto";
    const oauthReady = store.oauth.status === "connected" && getOAuthCredentials().configured;
    const smtpReady = isSmtpConfigured();

    let order: Array<"oauth" | "smtp"> = [];
    if (mode === "oauth") {
      order = ["oauth"];
    } else if (mode === "smtp") {
      order = ["smtp"];
    } else {
      if (oauthReady) order.push("oauth");
      if (smtpReady) order.push("smtp");
    }

    if (order.length === 0) {
      const log = appendDeliveryLog({
        recipient: cleanTo,
        subject: cleanSubject,
        category: params.category,
        transportUsed: "none",
        status: "failed",
        error:
          "No active email transport configured. Connect Gmail OAuth 2.0 or set BNCC_EMAIL_USER and BNCC_EMAIL_APP_PASSWORD.",
        actorName: params.actorName,
        retriedFromId: params.retriedFromId,
        retryPayload: {
          to: cleanTo,
          subject: cleanSubject,
          html: params.html,
          text: textBody,
          replyTo: params.replyTo,
          category: params.category,
        },
      });
      return { success: false, transportUsed: "none", error: log.error, log };
    }

    let lastError = "";
    let lastTransport: "oauth" | "smtp" = order[0];
    for (const transport of order) {
      lastTransport = transport;
      try {
        const result =
          transport === "oauth"
            ? await sendViaOAuthInternal({
                to: cleanTo,
                subject: cleanSubject,
                html: params.html,
                text: textBody,
                replyTo: params.replyTo,
              })
            : await sendViaSmtpInternal({
                to: cleanTo,
                subject: cleanSubject,
                html: params.html,
                text: textBody,
                replyTo: params.replyTo,
              });

        const log = appendDeliveryLog({
          recipient: cleanTo,
          subject: cleanSubject,
          category: params.category,
          transportUsed: transport,
          status: "sent",
          messageId: result.messageId,
          actorName: params.actorName,
          retriedFromId: params.retriedFromId,
        });
        return {
          success: true,
          messageId: result.messageId,
          transportUsed: transport,
          log,
        };
      } catch (err: any) {
        lastError = err?.message || `Delivery via ${transport} failed`;
      }
    }

    const failedLog = appendDeliveryLog({
      recipient: cleanTo,
      subject: cleanSubject,
      category: params.category,
      transportUsed: lastTransport,
      status: "failed",
      error: lastError || "Email delivery failed",
      actorName: params.actorName,
      retriedFromId: params.retriedFromId,
      retryPayload: {
        to: cleanTo,
        subject: cleanSubject,
        html: params.html,
        text: textBody,
        replyTo: params.replyTo,
        category: params.category,
      },
    });
    return {
      success: false,
      transportUsed: lastTransport,
      error: lastError,
      log: failedLog,
    };
  }

  function createOAuthConsentUrl(redirectUri: string): { url: string; redirectUri: string } {
    const client = buildOAuth2Client(redirectUri);
    const url = client.generateAuthUrl({
      access_type: "offline",
      prompt: "consent",
      scope: [...GMAIL_OAUTH_SCOPES],
      include_granted_scopes: true,
    });
    return { url, redirectUri };
  }

  async function completeOAuthCallback(code: string, redirectUri: string): Promise<{
    connectedEmail: string;
    scopes: string[];
  }> {
    const client = buildOAuth2Client(redirectUri);
    const { tokens } = await client.getToken(code);
    client.setCredentials(tokens);

    const oauth2 = google.oauth2({ version: "v2", auth: client });
    const userInfo = await oauth2.userinfo.get();
    const email = sanitizeEmailAddress(userInfo.data.email);
    if (!email) {
      throw new Error("Google did not return a verified email address.");
    }

    const store = readStore();
    const existingRefresh = decryptSecret(store.oauth.encryptedRefreshToken);
    const refreshToStore = tokens.refresh_token || existingRefresh || "";
    if (!refreshToStore) {
      throw new Error(
        "Google did not return a refresh token. Revoke previous app consent or try again with prompt=consent."
      );
    }

    store.oauth = {
      status: "connected",
      connectedEmail: email,
      connectedAt: new Date().toISOString(),
      lastRefreshedAt: new Date().toISOString(),
      scopes: tokens.scope ? String(tokens.scope).split(/\s+/).filter(Boolean) : [...GMAIL_OAUTH_SCOPES],
      encryptedRefreshToken: encryptSecret(refreshToStore),
      encryptedAccessToken: tokens.access_token ? encryptSecret(tokens.access_token) : undefined,
      expiryDateMs: tokens.expiry_date || undefined,
      lastError: undefined,
    };
    writeStore(store);

    return {
      connectedEmail: email,
      scopes: store.oauth.scopes,
    };
  }

  async function disconnectOAuth(): Promise<{ revoked: boolean }> {
    const store = readStore();
    const tokenToRevoke =
      decryptSecret(store.oauth.encryptedRefreshToken) ||
      decryptSecret(store.oauth.encryptedAccessToken);
    let revoked = false;
    if (tokenToRevoke) {
      try {
        await fetch(
          `https://oauth2.googleapis.com/revoke?token=${encodeURIComponent(tokenToRevoke)}`,
          { method: "POST" }
        );
        revoked = true;
      } catch {
        // Proceed with local token deletion even if upstream revoke times out
      }
    }
    store.oauth = {
      status: "disconnected",
      connectedEmail: "",
      scopes: [],
    };
    writeStore(store);
    return { revoked };
  }

  function getStatusSummary() {
    const store = readStore();
    const oauthCreds = getOAuthCredentials();
    const encInfo = getEncryptionKeyBuffer();
    return {
      oauth: {
        configured: oauthCreds.configured,
        status: store.oauth.status,
        connectedEmail: store.oauth.connectedEmail || null,
        connectedAt: store.oauth.connectedAt || null,
        lastRefreshedAt: store.oauth.lastRefreshedAt || null,
        lastError: store.oauth.lastError || null,
        scopes: store.oauth.scopes,
      },
      smtp: (() => {
        const cfg = readSmtpEnvConfig();
        return {
          configured: cfg.configured,
          userConfigured: cfg.userConfigured,
          passwordConfigured: cfg.passwordConfigured,
          host: cfg.host,
          port: cfg.port,
          secure: cfg.secure,
          senderEmail: cfg.user || null,
          configIssues: cfg.issues,
        };
      })(),
      security: {
        tokenEncryptionKeyConfigured: encInfo.configured,
        cronSecretConfigured: Boolean((process.env.CRON_SECRET || "").trim()),
      },
      settings: store.settings,
      birthdayDigest: {
        lastSentDhakaDate: store.lastBirthdayDigestDhakaDate || null,
        lastSentAt: store.lastBirthdayDigestAt || null,
        lastSentCount: store.lastBirthdayDigestCount ?? 0,
      },
      stats: {
        totalLogs: store.logs.length,
        sentCount: store.logs.filter((l) => l.status === "sent").length,
        failedCount: store.logs.filter((l) => l.status === "failed").length,
      },
    };
  }

  function updateSettings(patch: Partial<EmailSettingsState>): EmailSettingsState {
    const store = readStore();
    if (patch.transportMode && ["auto", "oauth", "smtp"].includes(patch.transportMode)) {
      store.settings.transportMode = patch.transportMode;
    }
    if (patch.digestRecipients !== undefined) {
      store.settings.digestRecipients = parseEmailRecipientList(patch.digestRecipients, 50);
    }
    if (patch.adminAlertRecipients !== undefined) {
      store.settings.adminAlertRecipients = parseEmailRecipientList(patch.adminAlertRecipients, 50);
    }
    if (patch.replyToEmail !== undefined) {
      const clean = sanitizeEmailAddress(patch.replyToEmail);
      if (clean) store.settings.replyToEmail = clean;
    }
    if (patch.toggles && typeof patch.toggles === "object") {
      for (const k of Object.keys(store.settings.toggles) as Array<keyof EmailNotificationToggles>) {
        if (typeof patch.toggles[k] === "boolean") {
          store.settings.toggles[k] = patch.toggles[k] as boolean;
        }
      }
    }
    writeStore(store);
    return store.settings;
  }

  function getLogs(params?: { page?: number; limit?: number; status?: string; search?: string }) {
    const store = readStore();
    const statusFilter = String(params?.status || "all").toLowerCase();
    const search = String(params?.search || "").trim().toLowerCase();
    const filtered = store.logs.filter((log) => {
      if (statusFilter !== "all" && log.status !== statusFilter) return false;
      if (search) {
        const haystack = `${log.recipient} ${log.subject} ${log.category} ${log.error || ""}`.toLowerCase();
        if (!haystack.includes(search)) return false;
      }
      return true;
    });
    const limit = Math.min(100, Math.max(5, Number(params?.limit) || 20));
    const total = filtered.length;
    const totalPages = Math.max(1, Math.ceil(total / limit));
    const page = Math.min(totalPages, Math.max(1, Number(params?.page) || 1));
    const start = (page - 1) * limit;
    return {
      logs: filtered.slice(start, start + limit).map(({ retryPayload, ...publicEntry }) => ({
        ...publicEntry,
        canRetry: Boolean(retryPayload),
      })),
      total,
      page,
      limit,
      totalPages,
    };
  }

  async function retryLogDelivery(logId: string, actorName?: string) {
    const store = readStore();
    const target = store.logs.find((l) => l.id === logId);
    if (!target) {
      throw new Error("Delivery log entry not found.");
    }
    if (!target.retryPayload) {
      throw new Error("This delivery record does not contain a retryable message payload.");
    }
    return sendEmail({
      ...target.retryPayload,
      actorName: actorName || target.actorName || "Admin Retry",
      retriedFromId: target.id,
    });
  }

  async function verifySmtpConnection(): Promise<{
    ok: boolean;
    host: "smtp.gmail.com";
    port: 465;
    secure: true;
    userConfigured: boolean;
    passwordConfigured: boolean;
    senderEmail: string | null;
    errorCode?: string;
    error?: string;
    configIssues?: string[];
  }> {
    const cfg = readSmtpEnvConfig();
    if (!cfg.configured) {
      return {
        ok: false,
        host: cfg.host,
        port: cfg.port,
        secure: cfg.secure,
        userConfigured: cfg.userConfigured,
        passwordConfigured: cfg.passwordConfigured,
        senderEmail: cfg.user || null,
        errorCode: "SMTP_ENV_INCOMPLETE",
        error: cfg.issues[0] || "BNCC_EMAIL_USER and BNCC_EMAIL_APP_PASSWORD must be configured.",
        configIssues: cfg.issues,
      };
    }

    try {
      const transporter = getSmtpTransporter();
      await transporter.verify();
      return {
        ok: true,
        host: cfg.host,
        port: cfg.port,
        secure: cfg.secure,
        userConfigured: cfg.userConfigured,
        passwordConfigured: cfg.passwordConfigured,
        senderEmail: cfg.user,
      };
    } catch (err: any) {
      const safe = formatSafeSmtpError(err);
      return {
        ok: false,
        host: cfg.host,
        port: cfg.port,
        secure: cfg.secure,
        userConfigured: cfg.userConfigured,
        passwordConfigured: cfg.passwordConfigured,
        senderEmail: cfg.user,
        errorCode: safe.code,
        error: safe.message,
        configIssues: cfg.issues,
      };
    }
  }

  async function sendTestEmail(to: string, actorName?: string) {
    const portalUrl = resolvePortalUrl();
    const { html, text } = buildBnccBrandedEmail({
      title: "BNCC Email System Verification",
      categoryLabel: "System Diagnostic",
      greeting: "Assalamu Alaikum / Greetings,",
      bodyHtml: `<p style="margin:0 0 12px;">This test email confirms that your <strong>Cox's Bazar City College BNCC Platoon</strong> email pipeline is properly authenticated and ready to send automated notifications.</p>
        <p style="margin:0;">Dispatched securely via the backend Express service without storing plaintext credentials.</p>`,
      metaRows: [
        { label: "Verified By", value: actorName || "BNCC Administrator" },
        { label: "Timestamp (UTC)", value: new Date().toISOString() },
      ],
      ctaLabel: "Open BNCC Admin Portal",
      ctaUrl: `${portalUrl}/admin`,
    });
    return sendEmail({
      to,
      subject: "CBCC BNCC Portal — Email Integration Test",
      html,
      text,
      category: "test_email",
      actorName,
    });
  }

  async function sendAdminComposedEmail(params: {
    recipients: string[];
    subject: string;
    htmlBody: string;
    actorName: string;
  }) {
    const cleanRecipients = parseEmailRecipientList(params.recipients, 150);
    const cleanBodyHtml = sanitizeAdminEmailHtml(params.htmlBody);
    const cleanSubject = sanitizeHeaderText(params.subject, 220);
    const portalUrl = resolvePortalUrl();
    const category: EmailCategory = cleanRecipients.length > 1 ? "admin_bulk" : "admin_compose";

    const { html, text } = buildBnccBrandedEmail({
      title: cleanSubject,
      categoryLabel: cleanRecipients.length > 1 ? "Official Platoon Circular" : "Official Communication",
      bodyHtml: cleanBodyHtml || `<p>${escapeHtml(stripHtmlToPlainText(params.htmlBody))}</p>`,
      ctaLabel: "Visit BNCC Portal",
      ctaUrl: portalUrl,
    });

    const results: Array<{
      recipient: string;
      success: boolean;
      messageId?: string;
      transportUsed: string;
      error?: string;
    }> = [];

    for (const recipient of cleanRecipients) {
      const res = await sendEmail({
        to: recipient,
        subject: cleanSubject,
        html,
        text,
        category,
        actorName: params.actorName,
      });
      results.push({
        recipient,
        success: res.success,
        messageId: res.messageId,
        transportUsed: res.transportUsed,
        error: res.error,
      });
    }

    return {
      total: cleanRecipients.length,
      sent: results.filter((r) => r.success).length,
      failed: results.filter((r) => !r.success).length,
      results,
    };
  }

  /**
   * 08:00 AM Asia/Dhaka Automated Birthday Digest
   * Reads exclusively from Static HTML Birthday Card Archive (`birthday-card.html`), zero Firebase queries.
   */
  async function runDailyBirthdayDigest(opts?: {
    force?: boolean;
    source?: "cron" | "scheduler" | "manual";
    actorName?: string;
    frontendBaseUrl?: string;
  }): Promise<{
    executed: boolean;
    skippedReason?: string;
    dhakaDate: string;
    matchedCount: number;
    digestSent: number;
    cadetGreetingsSent: number;
    cadets: Array<{ fullName: string; cadetNumber?: string; batch?: string }>;
  }> {
    const dhaka = getDhakaClockParts();
    const store = readStore();

    if (!opts?.force && !store.settings.toggles.birthdayDigest && opts?.source !== "manual") {
      return {
        executed: false,
        skippedReason: "Birthday digest toggle is disabled in Email Settings.",
        dhakaDate: dhaka.isoDate,
        matchedCount: 0,
        digestSent: 0,
        cadetGreetingsSent: 0,
        cadets: [],
      };
    }

    if (!opts?.force && store.lastBirthdayDigestDhakaDate === dhaka.isoDate) {
      return {
        executed: false,
        skippedReason: `Birthday digest already delivered for ${dhaka.isoDate} (Asia/Dhaka).`,
        dhakaDate: dhaka.isoDate,
        matchedCount: 0,
        digestSent: 0,
        cadetGreetingsSent: 0,
        cadets: [],
      };
    }

    const htmlArchive = readExistingBirthdayCardHtml(dataRootDir);
    if (!htmlArchive) {
      return {
        executed: false,
        skippedReason: "Static HTML birthday card archive (birthday-card.html) is not generated yet.",
        dhakaDate: dhaka.isoDate,
        matchedCount: 0,
        digestSent: 0,
        cadetGreetingsSent: 0,
        cadets: [],
      };
    }

    const extracted = extractBirthdayDataFromHtml(htmlArchive);
    const allCadets: PublicBirthdayCadet[] = Array.isArray(extracted?.cadets) ? extracted.cadets : [];
    const todaysCadets = allCadets.filter((c) =>
      isBirthdayOnDhakaDate(c.birthMonth, c.birthDay, dhaka)
    );

    if (todaysCadets.length === 0) {
      return {
        executed: true,
        skippedReason: "No cadet birthdays match today's Asia/Dhaka date.",
        dhakaDate: dhaka.isoDate,
        matchedCount: 0,
        digestSent: 0,
        cadetGreetingsSent: 0,
        cadets: [],
      };
    }

    const baseUrl = sanitizeSafeHttpUrl(opts?.frontendBaseUrl) || resolvePortalUrl();
    const birthdayArchiveUrl = `${baseUrl.replace(/\/+$/, "")}/birthday-card.html`;
    const dateLabel = formatBirthdayDateDDMonthYYYY(dhaka.year, dhaka.month, dhaka.day);

    const rowsHtml = todaysCadets
      .map(
        (c) => `<tr>
          <td style="padding:10px 12px;border-bottom:1px solid #E2E8F0;font-weight:700;color:#002147;">${escapeHtml(
            c.fullName
          )}</td>
          <td style="padding:10px 12px;border-bottom:1px solid #E2E8F0;color:#334155;">${escapeHtml(
            c.designation || c.platoon
          )}</td>
          <td style="padding:10px 12px;border-bottom:1px solid #E2E8F0;font-family:monospace;color:#0F172A;">${escapeHtml(
            c.cadetNumber || "—"
          )}</td>
        </tr>`
      )
      .join("");

    const digestBodyHtml = `
      <p style="margin:0 0 14px;">Today (<strong>${escapeHtml(
        dateLabel
      )}</strong>, Asia/Dhaka), <strong>${todaysCadets.length}</strong> member(s) of Cox's Bazar City College BNCC Platoon are celebrating their birthday.</p>
      <table role="presentation" width="100%" cellpadding="0" cellspacing="0" style="border:1px solid #E2E8F0;border-radius:10px;overflow:hidden;margin:16px 0;font-size:13px;">
        <thead>
          <tr style="background:#002147;color:#C5A059;text-align:left;">
            <th style="padding:10px 12px;">Cadet Name</th>
            <th style="padding:10px 12px;">Wing / Unit</th>
            <th style="padding:10px 12px;">Cadet No</th>
          </tr>
        </thead>
        <tbody>${rowsHtml}</tbody>
      </table>
      <p style="margin:14px 0 0;font-size:13px;color:#475569;">Permanent Birthday Card Archive: <a href="${escapeHtml(
        birthdayArchiveUrl
      )}" style="color:#002147;font-weight:700;">${escapeHtml(birthdayArchiveUrl)}</a></p>
    `;

    const { html: digestHtml, text: digestText } = buildBnccBrandedEmail({
      title: `BNCC Birthday Digest — ${dateLabel}`,
      categoryLabel: "Daily Birthday Digest",
      greeting: "Assalamu Alaikum / Greetings Platoon Command,",
      bodyHtml: digestBodyHtml,
      bodyText: `Cadets celebrating today (${dateLabel}):\n${todaysCadets
        .map((c) => `- ${c.fullName} (${c.cadetNumber || "N/A"}) — ${c.designation || c.platoon}`)
        .join("\n")}\n\nBirthday Card Archive: ${birthdayArchiveUrl}`,
      ctaLabel: "Open Official Birthday Card",
      ctaUrl: birthdayArchiveUrl,
    });

    const digestRecipients =
      store.settings.digestRecipients.length > 0
        ? store.settings.digestRecipients
        : store.settings.adminAlertRecipients;

    let digestSent = 0;
    for (const recipient of digestRecipients) {
      const res = await sendEmail({
        to: recipient,
        subject: `🎂 BNCC Birthday Digest (${dateLabel}) — ${todaysCadets.length} Celebration(s)`,
        html: digestHtml,
        text: digestText,
        category: "birthday_digest",
        actorName: opts?.actorName || `Birthday ${opts?.source || "cron"}`,
      });
      if (res.success) digestSent++;
    }

    let cadetGreetingsSent = 0;
    if (store.settings.toggles.birthdayCadetGreeting && options.readCadetEmailsForBirthdays) {
      const emailLookup = options.readCadetEmailsForBirthdays();
      for (const cadet of todaysCadets) {
        const match = emailLookup.find(
          (entry) =>
            (cadet.cadetNumber &&
              entry.cadetNumber &&
              entry.cadetNumber.toUpperCase() === cadet.cadetNumber.toUpperCase()) ||
            (entry.name && entry.name.trim().toLowerCase() === cadet.fullName.trim().toLowerCase())
        );
        const targetEmail = sanitizeEmailAddress(match?.email);
        if (!targetEmail) continue;

        const { html: wishHtml, text: wishText } = buildBnccBrandedEmail({
          title: `Happy Birthday, ${cadet.fullName}!`,
          categoryLabel: "Cadet Birthday Greeting",
          greeting: `Dear ${cadet.fullName},`,
          bodyHtml: `<p style="margin:0 0 12px;">Wishing you a joyful birthday filled with happiness, good health, discipline, and continued success in every endeavor.</p>
            <p style="margin:0 0 12px;">Your official digital birthday card from <strong>Cox's Bazar City College BNCC Platoon</strong> is live today!</p>`,
          ctaLabel: "View Your Birthday Card",
          ctaUrl: birthdayArchiveUrl,
        });
        const wishRes = await sendEmail({
          to: targetEmail,
          subject: `🎂 Happy Birthday ${cadet.fullName} — CBCC BNCC Platoon`,
          html: wishHtml,
          text: wishText,
          category: "birthday_greeting",
          actorName: `Birthday ${opts?.source || "cron"}`,
        });
        if (wishRes.success) cadetGreetingsSent++;
      }
    }

    if (digestSent > 0 || cadetGreetingsSent > 0) {
      const updated = readStore();
      updated.lastBirthdayDigestDhakaDate = dhaka.isoDate;
      updated.lastBirthdayDigestAt = new Date().toISOString();
      updated.lastBirthdayDigestCount = todaysCadets.length;
      writeStore(updated);
    }

    return {
      executed: true,
      dhakaDate: dhaka.isoDate,
      matchedCount: todaysCadets.length,
      digestSent,
      cadetGreetingsSent,
      cadets: todaysCadets.map((c) => ({
        fullName: c.fullName,
        cadetNumber: c.cadetNumber,
        batch: c.platoon,
      })),
    };
  }

  async function notifyApplicationSubmitted(app: {
    id: string;
    fullNameEnglish: string;
    studentEmail?: string;
    studentPhone?: string;
    registrationNumber?: string;
  }) {
    const store = readStore();
    if (!store.settings.toggles.applicationUpdates) return;
    const portalUrl = resolvePortalUrl();

    const candidateEmail = sanitizeEmailAddress(app.studentEmail);
    if (candidateEmail) {
      const { html, text } = buildBnccBrandedEmail({
        title: "BNCC Enrollment Application Received",
        categoryLabel: "Admission Portal",
        greeting: `Dear ${app.fullNameEnglish},`,
        bodyHtml: `<p style="margin:0 0 12px;">Your online enrollment application for <strong>Cox's Bazar City College BNCC Platoon</strong> has been recorded and is awaiting verification.</p>`,
        metaRows: [
          { label: "Application ID", value: app.registrationNumber || app.id },
          { label: "Applicant Name", value: app.fullNameEnglish },
          { label: "Status", value: "Pending Verification" },
        ],
        ctaLabel: "Open Student Portal",
        ctaUrl: `${portalUrl}/login`,
      });
      await sendEmail({
        to: candidateEmail,
        subject: `BNCC Enrollment Received (${app.registrationNumber || app.id})`,
        html,
        text,
        category: "application_received",
      });
    }

    if (store.settings.toggles.systemAlerts && store.settings.adminAlertRecipients.length > 0) {
      const { html, text } = buildBnccBrandedEmail({
        title: "New BNCC Enrollment Submission",
        categoryLabel: "Admin Alert",
        bodyHtml: `<p style="margin:0 0 12px;">A new cadet recruitment application was submitted on the portal.</p>`,
        metaRows: [
          { label: "Applicant", value: app.fullNameEnglish },
          { label: "Application ID", value: app.registrationNumber || app.id },
          { label: "Contact Mobile", value: app.studentPhone || "N/A" },
        ],
        ctaLabel: "Review in Admin Panel",
        ctaUrl: `${portalUrl}/admin?module=suite-admission`,
      });
      for (const adminEmail of store.settings.adminAlertRecipients) {
        await sendEmail({
          to: adminEmail,
          subject: `New BNCC Application: ${app.fullNameEnglish}`,
          html,
          text,
          category: "admin_system_alert",
        });
      }
    }
  }

  async function notifyApplicationDecision(app: {
    id: string;
    fullNameEnglish: string;
    studentEmail?: string;
    registrationNumber?: string;
    status: string;
  }) {
    const store = readStore();
    if (!store.settings.toggles.applicationUpdates) return;
    const candidateEmail = sanitizeEmailAddress(app.studentEmail);
    if (!candidateEmail) return;

    const isApproved = app.status.toLowerCase() === "approved";
    const portalUrl = resolvePortalUrl();
    const { html, text } = buildBnccBrandedEmail({
      title: isApproved ? "BNCC Application Approved" : "BNCC Application Status Update",
      categoryLabel: "Admission Decision",
      greeting: `Dear ${app.fullNameEnglish},`,
      bodyHtml: isApproved
        ? `<p style="margin:0 0 12px;">Congratulations! Your enrollment application for <strong>Cox's Bazar City College BNCC Platoon</strong> has been <strong>Approved</strong>. You can now access your Cadet Dashboard and Admit/QR Card.</p>`
        : `<p style="margin:0 0 12px;">Your BNCC enrollment application status has been updated to <strong>${escapeHtml(
            app.status
          )}</strong>. Please contact the Platoon Office if further verification is needed.</p>`,
      metaRows: [
        { label: "Application ID", value: app.registrationNumber || app.id },
        { label: "Decision", value: app.status },
      ],
      ctaLabel: "Access Cadet Portal",
      ctaUrl: `${portalUrl}/login`,
    });

    await sendEmail({
      to: candidateEmail,
      subject: isApproved
        ? `Approved: Welcome to CBCC BNCC Platoon (${app.registrationNumber || app.id})`
        : `BNCC Application Update (${app.status})`,
      html,
      text,
      category: isApproved ? "application_approved" : "application_rejected",
    });
  }

  async function notifyCertificateEvent(params: {
    event: "applied" | "approved" | "rejected";
    recipientEmail?: string;
    cadetName: string;
    cadetNumber?: string;
    certificateType: string;
    serialNumber?: string;
    certificateId?: string;
    reason?: string;
  }) {
    const store = readStore();
    if (!store.settings.toggles.certificateUpdates) return;
    const to = sanitizeEmailAddress(params.recipientEmail);
    if (!to) return;

    const portalUrl = resolvePortalUrl();
    const category: EmailCategory =
      params.event === "approved"
        ? "certificate_approved"
        : params.event === "rejected"
        ? "certificate_rejected"
        : "certificate_applied";

    const title =
      params.event === "approved"
        ? "Official BNCC Certificate Issued"
        : params.event === "rejected"
        ? "Certificate Request Requires Attention"
        : "Certificate Application Received";

    const bodyHtml =
      params.event === "approved"
        ? `<p style="margin:0 0 12px;">Your official <strong>${escapeHtml(
            params.certificateType
          )}</strong> has been approved and issued by Cox's Bazar City College BNCC Administration. You can download your verified PDF directly from your dashboard.</p>`
        : params.event === "rejected"
        ? `<p style="margin:0 0 12px;">Your certificate application status was updated. ${
            params.reason ? `Notes: <strong>${escapeHtml(params.reason)}</strong>` : ""
          }</p>`
        : `<p style="margin:0 0 12px;">Your application for <strong>${escapeHtml(
            params.certificateType
          )}</strong> has been submitted for administrative review.</p>`;

    const verifyUrl = params.certificateId
      ? `${portalUrl}/verify-certificate/${encodeURIComponent(params.certificateId)}`
      : `${portalUrl}/apply-certificate`;

    const { html, text } = buildBnccBrandedEmail({
      title,
      categoryLabel: "Certificate System",
      greeting: `Dear ${params.cadetName},`,
      bodyHtml,
      metaRows: [
        { label: "Certificate Type", value: params.certificateType },
        ...(params.cadetNumber ? [{ label: "Cadet Number", value: params.cadetNumber }] : []),
        ...(params.serialNumber ? [{ label: "Serial Number", value: params.serialNumber }] : []),
      ],
      ctaLabel: params.event === "approved" ? "Verify / View Certificate" : "Track Application",
      ctaUrl: verifyUrl,
    });

    await sendEmail({
      to,
      subject: `${title} — CBCC BNCC`,
      html,
      text,
      category,
    });
  }

  async function notifyPasswordChangeEvent(params: {
    event: "submitted" | "approved" | "rejected" | "completed";
    recipientEmail?: string;
    displayName: string;
    userId: string;
    requestId: string;
    reason?: string;
    expiresAt?: string;
  }) {
    const store = readStore();
    if (!store.settings.toggles.passwordSecurityAlerts) return;
    const portalUrl = resolvePortalUrl();

    const to = sanitizeEmailAddress(params.recipientEmail);
    if (to) {
      const titles: Record<typeof params.event, string> = {
        submitted: "Password Change Request Received",
        approved: "Password Change Request Approved",
        rejected: "Password Change Request Rejected",
        completed: "Account Password Successfully Updated",
      };
      const bodies: Record<typeof params.event, string> = {
        submitted:
          "<p style='margin:0 0 12px;'>We received your password change verification request. An administrator will verify your identity before granting change authorization.</p>",
        approved: `<p style='margin:0 0 12px;'>Your password change request has been <strong>Approved</strong>. Open <strong>Account Security</strong> in your profile to complete the update${
          params.expiresAt ? ` before ${escapeHtml(new Date(params.expiresAt).toLocaleString())}` : ""
        }.</p>`,
        rejected: `<p style='margin:0 0 12px;'>Your password change request was rejected.${
          params.reason ? ` Reason: <strong>${escapeHtml(params.reason)}</strong>` : ""
        }</p>`,
        completed:
          "<p style='margin:0 0 12px;'>Your BNCC Portal account password was updated successfully. If you did not perform this change, notify Platoon Command immediately.</p>",
      };
      const { html, text } = buildBnccBrandedEmail({
        title: titles[params.event],
        categoryLabel: "Account Security",
        greeting: `Dear ${params.displayName},`,
        bodyHtml: bodies[params.event],
        metaRows: [
          { label: "Request ID", value: params.requestId },
          { label: "Account ID", value: params.userId },
        ],
        ctaLabel: "Open Account Security",
        ctaUrl: `${portalUrl}/dashboard`,
      });
      await sendEmail({
        to,
        subject: `${titles[params.event]} (${params.requestId})`,
        html,
        text,
        category: "password_change_security",
      });
    }

    if (params.event === "submitted" && store.settings.adminAlertRecipients.length > 0) {
      const { html, text } = buildBnccBrandedEmail({
        title: "New Password Change Verification Request",
        categoryLabel: "Admin Security Alert",
        bodyHtml: `<p style="margin:0 0 12px;">A registered user submitted a password change authorization request requiring identity review.</p>`,
        metaRows: [
          { label: "User", value: params.displayName },
          { label: "Account ID", value: params.userId },
          { label: "Request ID", value: params.requestId },
        ],
        ctaLabel: "Review in Admin Panel",
        ctaUrl: `${portalUrl}/admin?module=password-change-requests`,
      });
      for (const adminEmail of store.settings.adminAlertRecipients) {
        await sendEmail({
          to: adminEmail,
          subject: `Security Review Needed: Password Change Request (${params.requestId})`,
          html,
          text,
          category: "password_change_security",
        });
      }
    }
  }

  async function notifyNoticePublished(params: {
    noticeId: string;
    title: string;
    memoNumber?: string;
    summary?: string;
    recipientEmails: string[];
  }) {
    const store = readStore();
    if (!store.settings.toggles.noticeBroadcasts) return;
    const cleanRecipients = parseEmailRecipientList(params.recipientEmails, 150);
    if (cleanRecipients.length === 0) return;

    const portalUrl = resolvePortalUrl();
    const noticeUrl = `${portalUrl}/notices/${encodeURIComponent(params.noticeId)}`;
    const { html, text } = buildBnccBrandedEmail({
      title: params.title,
      categoryLabel: "Official BNCC Notice",
      bodyHtml: `<p style="margin:0 0 12px;">A new official notice has been published on the <strong>Cox's Bazar City College BNCC Notice Board</strong>.</p>${
        params.summary ? `<p style="margin:0 0 12px;">${escapeHtml(params.summary)}</p>` : ""
      }`,
      metaRows: [
        ...(params.memoNumber ? [{ label: "Memo / Ref", value: params.memoNumber }] : []),
        { label: "Notice ID", value: params.noticeId },
      ],
      ctaLabel: "Read Official Notice",
      ctaUrl: noticeUrl,
    });

    for (const email of cleanRecipients) {
      await sendEmail({
        to: email,
        subject: `📢 Official BNCC Notice: ${params.title}`,
        html,
        text,
        category: "notice_published",
      });
    }
  }

  let schedulerLastCheckedDate = "";
  const schedulerInterval = setInterval(() => {
    try {
      const clock = getDhakaClockParts();
      if (clock.hour < 8) return;
      if (schedulerLastCheckedDate === clock.isoDate) return;
      const store = readStore();
      if (!store.settings.toggles.birthdayDigest) return;
      if (store.lastBirthdayDigestDhakaDate === clock.isoDate) {
        schedulerLastCheckedDate = clock.isoDate;
        return;
      }
      schedulerLastCheckedDate = clock.isoDate;
      void runDailyBirthdayDigest({ source: "scheduler" }).catch(() => {});
    } catch {
      // Non-fatal background tick
    }
  }, 60_000);
  schedulerInterval.unref();

  return {
    createOAuthConsentUrl,
    completeOAuthCallback,
    disconnectOAuth,
    getStatusSummary,
    updateSettings,
    getLogs,
    sendEmail,
    retryLogDelivery,
    verifySmtpConnection,
    sendTestEmail,
    sendAdminComposedEmail,
    runDailyBirthdayDigest,
    notifyApplicationSubmitted,
    notifyApplicationDecision,
    notifyCertificateEvent,
    notifyPasswordChangeEvent,
    notifyNoticePublished,
    resolvePortalUrl,
  };
}

export type BnccEmailService = ReturnType<typeof createBnccEmailService>;
