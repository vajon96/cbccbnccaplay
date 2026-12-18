/**
 * @license
 * SPDX-License-Identifier: Apache-2.0
 */

import crypto from "crypto";
import type express from "express";
import type { BnccEmailService } from "./emailService";
import { parseEmailRecipientList, sanitizeEmailAddress, escapeHtml } from "./emailService";

export interface RegisterEmailRoutesParams {
  app: express.Express;
  emailService: BnccEmailService;
  requireAuth: (allowedRoles?: string[]) => express.RequestHandler;
  rateLimit: (windowMs: number, maxRequests: number) => express.RequestHandler;
  verifySameOriginMutation: (req: express.Request) => boolean;
  safeCleanText: (input: unknown, maxLen?: number) => string;
  fullAdminRoles: string[];
  parseCookies: (req: express.Request) => Record<string, string>;
  isHttpsRequest: (req?: express.Request) => boolean;
  readCadetSystemStore: () => any;
  readStoredApplicants: () => any[];
  readCentralStore?: () => any;
  appendSecurityAudit?: (entry: {
    event: string;
    actorId?: string;
    targetId?: string;
    details: string;
  }) => void;
}

interface PendingGoogleOAuthState {
  nonceHash: string;
  redirectUri: string;
  actorUid: string;
  frontendOrigin: string;
  expiresAt: number;
}

export function registerEmailRoutes(params: RegisterEmailRoutesParams) {
  const {
    app,
    emailService,
    requireAuth,
    rateLimit,
    verifySameOriginMutation,
    safeCleanText,
    fullAdminRoles,
    parseCookies,
    isHttpsRequest,
    readCadetSystemStore,
    readStoredApplicants,
    readCentralStore,
    appendSecurityAudit,
  } = params;

  const pendingOAuthStates = new Map<string, PendingGoogleOAuthState>();

  function prunePendingStates() {
    const now = Date.now();
    for (const [key, entry] of pendingOAuthStates.entries()) {
      if (entry.expiresAt <= now) pendingOAuthStates.delete(key);
    }
    while (pendingOAuthStates.size > 200) {
      const oldest = pendingOAuthStates.keys().next().value;
      if (!oldest) break;
      pendingOAuthStates.delete(oldest);
    }
  }

  function resolveRedirectUri(req: express.Request): string {
    const explicit = (process.env.GOOGLE_REDIRECT_URI || "").trim();
    if (explicit) return explicit;
    const appUrl = (process.env.APP_URL || "").trim().replace(/\/+$/, "");
    if (appUrl) return `${appUrl}/api/auth/google/callback`;
    const proto = String(req.headers["x-forwarded-proto"] || "")
      .split(",")[0]
      .trim() || (isHttpsRequest(req) ? "https" : "http");
    const host = String(req.headers["x-forwarded-host"] || req.headers.host || "")
      .split(",")[0]
      .trim();
    return `${proto}://${host}/api/auth/google/callback`;
  }

  function resolveFrontendOrigin(req: express.Request): string {
    const origin = typeof req.headers.origin === "string" ? req.headers.origin.trim() : "";
    if (origin) {
      try {
        return new URL(origin).origin;
      } catch {
        // Fallback below
      }
    }
    return emailService.resolvePortalUrl();
  }

  // 1. OAuth 2.0 Start (Admin only) — returns consent URL for popup or redirect
  app.get(
    "/api/auth/google/start",
    rateLimit(10 * 60 * 1000, 30),
    requireAuth(fullAdminRoles),
    (req, res) => {
      try {
        prunePendingStates();
        const actor = (req as any).serverUser;
        const redirectUri = resolveRedirectUri(req);
        const frontendOrigin = resolveFrontendOrigin(req);

        const state = crypto.randomBytes(24).toString("hex");
        const nonce = crypto.randomBytes(24).toString("hex");
        const nonceHash = crypto.createHash("sha256").update(nonce, "utf8").digest("hex");

        pendingOAuthStates.set(state, {
          nonceHash,
          redirectUri,
          actorUid: String(actor?.uid || actor?.id || "admin"),
          frontendOrigin,
          expiresAt: Date.now() + 10 * 60 * 1000,
        });

        const { url } = emailService.createOAuthConsentUrl(redirectUri);
        const authUrl = new URL(url);
        authUrl.searchParams.set("state", state);

        const isHttps = isHttpsRequest(req);
        res.cookie("bncc_google_oauth_nonce", nonce, {
          httpOnly: true,
          sameSite: isHttps ? "none" : "lax",
          secure: isHttps,
          maxAge: 600_000,
          path: "/api/auth/google/callback",
        });

        return res.json({
          url: authUrl.toString(),
          redirectUri,
        });
      } catch (err: any) {
        const msg =
          err?.message === "GOOGLE_OAUTH_NOT_CONFIGURED"
            ? "GOOGLE_CLIENT_ID and GOOGLE_CLIENT_SECRET are not configured on the backend server."
            : err?.message || "Failed to initiate Google OAuth";
        return res.status(400).json({ error: msg, code: "OAUTH_NOT_CONFIGURED" });
      }
    }
  );

  function renderOAuthPopupHtml(paramsIn: {
    success: boolean;
    targetOrigin: string;
    email?: string;
    error?: string;
  }): string {
    const safeOrigin = JSON.stringify(paramsIn.targetOrigin || "*");
    const payload = JSON.stringify(
      paramsIn.success
        ? { type: "BNCC_GMAIL_OAUTH_SUCCESS", email: paramsIn.email || "" }
        : { type: "BNCC_GMAIL_OAUTH_ERROR", error: paramsIn.error || "OAuth failed" }
    );
    const fallbackRedirect = JSON.stringify(
      `${paramsIn.targetOrigin.replace(/\/+$/, "")}/admin?module=email-management&oauth=${
        paramsIn.success ? "connected" : "error"
      }`
    );
    const statusText = paramsIn.success
      ? `Connected ${escapeHtml(paramsIn.email || "Gmail")} successfully. You can close this window.`
      : `Gmail connection error: ${escapeHtml(paramsIn.error || "Authorization failed")}`;

    return `<!doctype html>
<html lang="en">
  <head><meta charset="utf-8" /><title>BNCC Gmail OAuth</title></head>
  <body style="font-family:system-ui,sans-serif;background:#020B18;color:#F8FAFC;display:flex;align-items:center;justify-content:center;min-height:100vh;margin:0;padding:24px;text-align:center;">
    <div style="max-width:420px;background:#061830;border:1px solid #C5A059;border-radius:16px;padding:28px;">
      <h2 style="margin:0 0 10px;color:#C5A059;font-size:18px;">CBCC BNCC Email Integration</h2>
      <p style="margin:0 0 18px;font-size:13px;line-height:1.5;color:#CBD5E1;">${statusText}</p>
      <script>
        try {
          if (window.opener) {
            window.opener.postMessage(${payload}, ${safeOrigin});
            window.close();
          } else {
            window.location.replace(${fallbackRedirect});
          }
        } catch (e) {
          window.location.replace(${fallbackRedirect});
        }
      </script>
    </div>
  </body>
</html>`;
  }

  // 2. OAuth 2.0 Callback Handler (both /callback and /callback/)
  const handleOAuthCallback: express.RequestHandler = async (req, res) => {
    const code = typeof req.query.code === "string" ? req.query.code : "";
    const state = typeof req.query.state === "string" ? req.query.state : "";
    const oauthErr = typeof req.query.error === "string" ? req.query.error : "";

    const pending = state ? pendingOAuthStates.get(state) : undefined;
    if (state) pendingOAuthStates.delete(state);

    const targetOrigin = pending?.frontendOrigin || emailService.resolvePortalUrl();
    const cookies = parseCookies(req);
    const cookieNonce = cookies["bncc_google_oauth_nonce"] || "";
    res.clearCookie("bncc_google_oauth_nonce", { path: "/api/auth/google/callback" });

    if (oauthErr) {
      return res.status(400).send(
        renderOAuthPopupHtml({
          success: false,
          targetOrigin,
          error: `Google authorization denied (${oauthErr})`,
        })
      );
    }

    if (!pending || pending.expiresAt <= Date.now()) {
      return res.status(400).send(
        renderOAuthPopupHtml({
          success: false,
          targetOrigin,
          error: "OAuth state expired or invalid. Please start Connect Gmail again.",
        })
      );
    }

    const cookieHash = cookieNonce
      ? crypto.createHash("sha256").update(cookieNonce, "utf8").digest("hex")
      : "";
    const a = Buffer.from(cookieHash, "utf8");
    const b = Buffer.from(pending.nonceHash, "utf8");
    if (!cookieHash || a.length !== b.length || !crypto.timingSafeEqual(a, b)) {
      return res.status(403).send(
        renderOAuthPopupHtml({
          success: false,
          targetOrigin,
          error: "OAuth CSRF validation failed. Ensure cookies are enabled and try again.",
        })
      );
    }

    if (!code) {
      return res.status(400).send(
        renderOAuthPopupHtml({
          success: false,
          targetOrigin,
          error: "Missing Google authorization code.",
        })
      );
    }

    try {
      const result = await emailService.completeOAuthCallback(code, pending.redirectUri);
      appendSecurityAudit?.({
        event: "GMAIL_OAUTH_CONNECTED",
        actorId: pending.actorUid,
        details: `Connected official Gmail OAuth sender: ${result.connectedEmail}`,
      });
      return res.status(200).send(
        renderOAuthPopupHtml({
          success: true,
          targetOrigin,
          email: result.connectedEmail,
        })
      );
    } catch (err: any) {
      return res.status(500).send(
        renderOAuthPopupHtml({
          success: false,
          targetOrigin,
          error: err?.message || "Failed to complete Google token exchange.",
        })
      );
    }
  };

  app.get("/api/auth/google/callback", handleOAuthCallback);
  app.get("/api/auth/google/callback/", handleOAuthCallback);

  // 3. Disconnect & Revoke OAuth Token (Admin only)
  app.post(
    "/api/auth/google/disconnect",
    rateLimit(5 * 60 * 1000, 20),
    requireAuth(fullAdminRoles),
    async (req, res) => {
      if (!verifySameOriginMutation(req)) {
        return res.status(403).json({ error: "Cross-origin request rejected" });
      }
      const actor = (req as any).serverUser;
      const result = await emailService.disconnectOAuth();
      appendSecurityAudit?.({
        event: "GMAIL_OAUTH_DISCONNECTED",
        actorId: String(actor?.uid || actor?.id || "admin"),
        details: `Disconnected Gmail OAuth sender (remoteRevoked=${result.revoked})`,
      });
      return res.json({ success: true, ...result });
    }
  );

  // 4. Admin Email Status & Settings
  app.get("/api/admin/email/status", requireAuth(fullAdminRoles), (_req, res) => {
    return res.json(emailService.getStatusSummary());
  });

  app.put("/api/admin/email/settings", requireAuth(fullAdminRoles), (req, res) => {
    if (!verifySameOriginMutation(req)) {
      return res.status(403).json({ error: "Cross-origin request rejected" });
    }
    const settings = emailService.updateSettings(req.body || {});
    return res.json({ success: true, settings });
  });

  app.get(
    "/api/admin/email/verify-smtp",
    rateLimit(5 * 60 * 1000, 30),
    requireAuth(fullAdminRoles),
    async (_req, res) => {
      const result = await emailService.verifySmtpConnection();
      return res.status(result.ok ? 200 : 400).json(result);
    }
  );

  app.post(
    "/api/admin/email/verify-smtp",
    rateLimit(5 * 60 * 1000, 30),
    requireAuth(fullAdminRoles),
    async (req, res) => {
      if (!verifySameOriginMutation(req)) {
        return res.status(403).json({ error: "Cross-origin request rejected" });
      }
      const result = await emailService.verifySmtpConnection();
      return res.status(result.ok ? 200 : 400).json(result);
    }
  );

  // 5. Send Test Email (Admin only)
  app.post(
    "/api/admin/email/test",
    rateLimit(5 * 60 * 1000, 20),
    requireAuth(fullAdminRoles),
    async (req, res) => {
      if (!verifySameOriginMutation(req)) {
        return res.status(403).json({ error: "Cross-origin request rejected" });
      }
      const actor = (req as any).serverUser;
      const to = sanitizeEmailAddress(req.body?.to);
      if (!to) {
        return res.status(400).json({ error: "Please provide a valid recipient email address." });
      }
      const result = await emailService.sendTestEmail(
        to,
        safeCleanText(actor?.name || actor?.username || "Administrator", 120)
      );
      if (!result.success) {
        return res.status(502).json({
          success: false,
          error: result.error || "Test email delivery failed",
          transportUsed: result.transportUsed,
          log: result.log,
        });
      }
      return res.json({
        success: true,
        messageId: result.messageId,
        transportUsed: result.transportUsed,
        log: result.log,
      });
    }
  );

  // 6. Audience Cohort Email List for Admin Compose / Bulk Send
  app.get("/api/admin/email/audiences", requireAuth(fullAdminRoles), (_req, res) => {
    const sysStore = readCadetSystemStore() || {};
    const apps = readStoredApplicants() || [];
    const central = readCentralStore?.()?.records || [];

    const activeCadetEmails = new Set<string>();
    const portalUserEmails = new Set<string>();
    const approvedApplicantEmails = new Set<string>();

    for (const cp of Array.isArray(sysStore.cadetProfiles) ? sysStore.cadetProfiles : []) {
      const em = sanitizeEmailAddress(cp?.emailAddress);
      if (em && (cp.cadetStatus === "Active Cadet" || cp.cadetStatus === "Ex-Cadet")) {
        activeCadetEmails.add(em);
      }
    }
    for (const rec of Array.isArray(central) ? central : []) {
      const em = sanitizeEmailAddress(rec?.emailAddress);
      if (em) activeCadetEmails.add(em);
    }
    for (const u of Array.isArray(sysStore.users) ? sysStore.users : []) {
      const em = sanitizeEmailAddress(u?.email);
      if (em) portalUserEmails.add(em);
    }
    for (const up of Array.isArray(sysStore.userProfiles) ? sysStore.userProfiles : []) {
      const em = sanitizeEmailAddress(up?.email);
      if (em) portalUserEmails.add(em);
    }
    for (const appItem of Array.isArray(apps) ? apps : []) {
      const em = sanitizeEmailAddress(appItem?.studentEmail);
      if (em && String(appItem?.status || "").toLowerCase() === "approved") {
        approvedApplicantEmails.add(em);
      }
    }

    return res.json({
      audiences: {
        activeCadets: Array.from(activeCadetEmails),
        approvedApplicants: Array.from(approvedApplicantEmails),
        portalUsers: Array.from(portalUserEmails),
      },
    });
  });

  // 7. Admin Compose Individual / Bulk Email
  app.post(
    "/api/admin/email/send",
    rateLimit(5 * 60 * 1000, 20),
    requireAuth(fullAdminRoles),
    async (req, res) => {
      if (!verifySameOriginMutation(req)) {
        return res.status(403).json({ error: "Cross-origin request rejected" });
      }
      const actor = (req as any).serverUser;
      const body = req.body || {};
      const recipients = parseEmailRecipientList(body.recipients ?? body.to, 150);
      const subject = safeCleanText(body.subject, 220);
      const htmlBody = String(body.htmlBody || body.html || "").trim();

      if (recipients.length === 0) {
        return res.status(400).json({ error: "At least one valid recipient email address is required." });
      }
      if (!subject || subject.length < 2) {
        return res.status(400).json({ error: "Email subject is required." });
      }
      if (!htmlBody || htmlBody.length < 2) {
        return res.status(400).json({ error: "Email message content is required." });
      }

      const actorName = safeCleanText(actor?.name || actor?.username || "Administrator", 120);
      const summary = await emailService.sendAdminComposedEmail({
        recipients,
        subject,
        htmlBody,
        actorName,
      });

      appendSecurityAudit?.({
        event: recipients.length > 1 ? "ADMIN_BULK_EMAIL_SENT" : "ADMIN_EMAIL_SENT",
        actorId: String(actor?.uid || actor?.id || "admin"),
        details: `Sent "${subject}" to ${summary.sent}/${summary.total} recipients`,
      });

      return res.json({
        success: summary.sent > 0,
        ...summary,
      });
    }
  );

  // 8. Email Delivery History & One-Click Retry
  app.get("/api/admin/email/logs", requireAuth(fullAdminRoles), (req, res) => {
    const page = Number(req.query.page) || 1;
    const limit = Number(req.query.limit) || 20;
    const status = typeof req.query.status === "string" ? req.query.status : "all";
    const search = typeof req.query.search === "string" ? req.query.search : "";
    return res.json(emailService.getLogs({ page, limit, status, search }));
  });

  app.post(
    "/api/admin/email/logs/:id/retry",
    rateLimit(5 * 60 * 1000, 30),
    requireAuth(fullAdminRoles),
    async (req, res) => {
      if (!verifySameOriginMutation(req)) {
        return res.status(403).json({ error: "Cross-origin request rejected" });
      }
      const actor = (req as any).serverUser;
      const id = safeCleanText(req.params.id, 128);
      try {
        const result = await emailService.retryLogDelivery(
          id,
          safeCleanText(actor?.name || actor?.username || "Administrator", 120)
        );
        return res.status(result.success ? 200 : 502).json(result);
      } catch (err: any) {
        return res.status(404).json({ error: err?.message || "Failed to retry delivery" });
      }
    }
  );

  // 9. Admin Manual Trigger for Today's Birthday Digest
  app.post(
    "/api/admin/email/birthday-digest/run",
    rateLimit(5 * 60 * 1000, 15),
    requireAuth(fullAdminRoles),
    async (req, res) => {
      if (!verifySameOriginMutation(req)) {
        return res.status(403).json({ error: "Cross-origin request rejected" });
      }
      const actor = (req as any).serverUser;
      const force = Boolean(req.body?.force);
      const frontendOrigin = resolveFrontendOrigin(req);
      const report = await emailService.runDailyBirthdayDigest({
        force,
        source: "manual",
        actorName: safeCleanText(actor?.name || actor?.username || "Administrator", 120),
        frontendBaseUrl: frontendOrigin,
      });
      return res.json({ success: true, ...report });
    }
  );

  // 10. Secret-Protected Automated Cron Webhook (08:00 AM Asia/Dhaka Birthday Digest)
  app.post("/api/cron/birthdays", rateLimit(5 * 60 * 1000, 15), async (req, res) => {
    const configuredSecret = (process.env.CRON_SECRET || "").trim();
    if (!configuredSecret) {
      return res.status(503).json({
        error: "CRON_SECRET is not configured on the backend server.",
        code: "CRON_NOT_CONFIGURED",
      });
    }

    const authHeader = String(req.headers.authorization || "");
    const bearer = authHeader.startsWith("Bearer ") ? authHeader.slice(7).trim() : "";
    const headerSecret = String(req.headers["x-cron-secret"] || "").trim();
    const provided = bearer || headerSecret;

    const a = crypto.createHash("sha256").update(provided, "utf8").digest();
    const b = crypto.createHash("sha256").update(configuredSecret, "utf8").digest();
    if (!provided || !crypto.timingSafeEqual(a, b)) {
      return res.status(401).json({ error: "Invalid cron authorization secret" });
    }

    const report = await emailService.runDailyBirthdayDigest({
      force: false,
      source: "cron",
      actorName: "Automated Birthday Cron (08:00 Asia/Dhaka)",
    });
    return res.json({ success: true, ...report });
  });
}
