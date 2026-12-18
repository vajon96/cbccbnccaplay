import type express from "express";
import fs from "fs";
import path from "path";
import crypto from "crypto";
import type {
  PasswordChangeAuthorizationProof,
  PasswordChangeRequestEnriched,
  PasswordChangeRequestRecord,
  PasswordSecurityNotification,
  PasswordSecurityNotificationEvent,
} from "../types/passwordChange";
import type { BnccEmailService } from "./emailService";

const AUTHORIZATION_TTL_MS = 30 * 60 * 1000; // 30 minutes short-lived authorization window
const FORBIDDEN_KEYS = new Set(["__proto__", "constructor", "prototype"]);
const PASSWORD_KEY_NAMES = new Set([
  "password",
  "newpassword",
  "currentpassword",
  "confirmpassword",
  "passwordhash",
  "plainpassword",
  "oldpassword",
]);

interface StoredServerAuthorization {
  tokenId: string;
  tokenHash: string;
  requestId: string;
  userUid: string;
  issuedBy: string;
  issuedByName: string;
  issuedAt: string;
  expiresAt: string;
  expiresAtMs: number;
  usedAt: string | null;
  revokedAt?: string | null;
  expiredAt?: string | null;
}

export interface RegisterPasswordChangeRoutesParams {
  app: express.Express;
  dataRootDir: string;
  sessionSecret: string;
  requireAuth: (allowedRoles?: string[]) => express.RequestHandler;
  rateLimit: (windowMs: number, maxRequests: number) => express.RequestHandler;
  verifySameOriginMutation: (req: express.Request) => boolean;
  safeCleanText: (input: unknown, maxLen?: number) => string;
  fullAdminRoles: string[];
  readCadetSystemStore: () => any;
  writeCadetSystemStore: (store: any) => void;
  readStoredApplicants: () => any[];
  readCentralStore: () => any;
  makeCadetSystemAuditEntry: (params: any) => any;
  appendSecurityAudit: (entry: { event: string; actor?: string; targetId?: string; details: string }) => void;
  emailService?: BnccEmailService;
}

function hasUnsafeKeys(obj: unknown, depth = 0): boolean {
  if (!obj || typeof obj !== "object" || depth > 10) return false;
  if (Array.isArray(obj)) return obj.some((item) => hasUnsafeKeys(item, depth + 1));
  for (const key of Object.keys(obj as Record<string, unknown>)) {
    if (FORBIDDEN_KEYS.has(key)) return true;
    const val = (obj as Record<string, unknown>)[key];
    if (val && typeof val === "object" && hasUnsafeKeys(val, depth + 1)) return true;
  }
  return false;
}

function hasPasswordPayloadKeys(obj: unknown, depth = 0): boolean {
  if (!obj || typeof obj !== "object" || depth > 10) return false;
  if (Array.isArray(obj)) return obj.some((item) => hasPasswordPayloadKeys(item, depth + 1));
  for (const key of Object.keys(obj as Record<string, unknown>)) {
    if (PASSWORD_KEY_NAMES.has(key.toLowerCase())) return true;
    const val = (obj as Record<string, unknown>)[key];
    if (val && typeof val === "object" && hasPasswordPayloadKeys(val, depth + 1)) return true;
  }
  return false;
}

function isValidRequestId(id: string): boolean {
  return Boolean(id) && id.length <= 128 && /^[a-zA-Z0-9_.:-]+$/.test(id);
}

export function maskEmailAddress(email?: string | null): string {
  const clean = String(email || "").trim();
  if (!clean || !clean.includes("@")) return "Registered Account Email";
  const [local, domain] = clean.split("@");
  if (!local || !domain) return "Registered Account Email";
  if (local.length <= 2) return `${local[0] || "*"}***@${domain}`;
  if (local.length <= 4) return `${local.slice(0, 1)}***${local.slice(-1)}@${domain}`;
  return `${local.slice(0, 2)}***${local.slice(-2)}@${domain}`;
}

function atomicWriteJson(filePath: string, data: unknown): void {
  const dir = path.dirname(filePath);
  fs.mkdirSync(dir, { recursive: true });
  const tempPath = `${filePath}.tmp-${process.pid}-${Date.now()}-${crypto
    .randomBytes(3)
    .toString("hex")}`;
  fs.writeFileSync(tempPath, JSON.stringify(data, null, 2), "utf8");
  fs.renameSync(tempPath, filePath);
}

function readJsonArraySafe<T>(filePath: string): T[] {
  try {
    if (!fs.existsSync(filePath)) return [];
    const parsed = JSON.parse(fs.readFileSync(filePath, "utf8"));
    return Array.isArray(parsed) ? parsed : [];
  } catch {
    return [];
  }
}

export function registerPasswordChangeRoutes(params: RegisterPasswordChangeRoutesParams) {
  const {
    app,
    dataRootDir,
    sessionSecret,
    requireAuth,
    rateLimit,
    verifySameOriginMutation,
    safeCleanText,
    fullAdminRoles,
    readCadetSystemStore,
    writeCadetSystemStore,
    readStoredApplicants,
    readCentralStore,
    makeCadetSystemAuditEntry,
    appendSecurityAudit,
    emailService,
  } = params;

  function resolveUnmaskedEmail(uid: string, sessionEmail?: string): string {
    try {
      const sysStore = readCadetSystemStore();
      const userDoc = (sysStore.users || []).find((u: any) => u?.uid === uid || u?.id === uid);
      const personalProfile = (sysStore.userProfiles || []).find((p: any) => p?.uid === uid);
      const applicantRec = readStoredApplicants().find(
        (a: any) => a?.ownerUid === uid || a?.id === uid
      );
      return String(
        sessionEmail ||
          userDoc?.email ||
          personalProfile?.email ||
          applicantRec?.studentEmail ||
          ""
      ).trim();
    } catch {
      return String(sessionEmail || "").trim();
    }
  }

  const REQUESTS_FILE = path.join(dataRootDir, "password-change-requests.json");
  const AUTH_TOKENS_FILE = path.join(dataRootDir, "password-change-authorizations.json");
  const NOTIFS_FILE = path.join(dataRootDir, "password-change-notifications.json");

  function signProof(tokenId: string, requestId: string, userUid: string, expiresAtMs: number): string {
    const payload = `${tokenId}|${requestId}|${userUid}|${expiresAtMs}`;
    const sig = crypto
      .createHmac("sha256", `${sessionSecret}:pwd-change-auth`)
      .update(payload, "utf8")
      .digest("hex");
    return `${tokenId}.${expiresAtMs}.${sig}`;
  }

  function verifySignedProof(
    token: string,
    requestId: string,
    userUid: string
  ): { valid: boolean; tokenId?: string; expiresAtMs?: number } {
    const parts = String(token || "").trim().split(".");
    if (parts.length !== 3) return { valid: false };
    const [tokenId, expStr, providedSig] = parts;
    const expiresAtMs = Number(expStr);
    if (!tokenId || !Number.isFinite(expiresAtMs) || !providedSig) return { valid: false };
    const expectedPayload = `${tokenId}|${requestId}|${userUid}|${expiresAtMs}`;
    const expectedSig = crypto
      .createHmac("sha256", `${sessionSecret}:pwd-change-auth`)
      .update(expectedPayload, "utf8")
      .digest("hex");
    try {
      const a = Buffer.from(providedSig, "hex");
      const b = Buffer.from(expectedSig, "hex");
      if (a.length === 0 || a.length !== b.length) return { valid: false };
      if (!crypto.timingSafeEqual(a, b)) return { valid: false };
      return { valid: true, tokenId, expiresAtMs };
    } catch {
      return { valid: false };
    }
  }

  function pushSecurityNotification(paramsIn: {
    ownerUid: string;
    requestId: string;
    event: PasswordSecurityNotificationEvent;
    title: string;
    message: string;
    type?: PasswordSecurityNotification["type"];
  }): PasswordSecurityNotification {
    const nowIso = new Date().toISOString();
    const item: PasswordSecurityNotification = {
      id: `pwnotif_${Date.now()}_${crypto.randomBytes(3).toString("hex")}`,
      ownerUid: paramsIn.ownerUid,
      requestId: paramsIn.requestId,
      event: paramsIn.event,
      title: paramsIn.title,
      message: paramsIn.message,
      type: paramsIn.type || "Security",
      isRead: false,
      createdAtIso: nowIso,
    };

    const existingNotifs = readJsonArraySafe<PasswordSecurityNotification>(NOTIFS_FILE);
    existingNotifs.unshift(item);
    atomicWriteJson(NOTIFS_FILE, existingNotifs.slice(0, 500));

    // Also integrate into existing portal notification system (/api/cadet-system/notifications/my)
    try {
      const sysStore = readCadetSystemStore();
      sysStore.userNotifications = Array.isArray(sysStore.userNotifications)
        ? sysStore.userNotifications
        : [];
      sysStore.userNotifications.unshift({
        id: item.id,
        ownerUid: item.ownerUid,
        targetId: item.ownerUid,
        title: item.title,
        message: item.message,
        type: item.type === "Alert" ? "Alert" : "Security",
        event: item.event,
        requestId: item.requestId,
        isRead: false,
        createdAtIso: nowIso,
      });
      sysStore.userNotifications = sysStore.userNotifications.slice(0, 400);
      writeCadetSystemStore(sysStore);
    } catch {
      // Non-fatal mirror error
    }

    return item;
  }

  function expireOverdueRequests(): PasswordChangeRequestRecord[] {
    const list = readJsonArraySafe<PasswordChangeRequestRecord>(REQUESTS_FILE);
    const auths = readJsonArraySafe<StoredServerAuthorization>(AUTH_TOKENS_FILE);
    const nowMs = Date.now();
    const nowIso = new Date(nowMs).toISOString();
    let changed = false;
    let authsChanged = false;

    const updated = list.map((reqItem) => {
      if (reqItem.status === "Approved" && reqItem.authorizationExpiresAt) {
        const expMs = Date.parse(reqItem.authorizationExpiresAt);
        if (!Number.isNaN(expMs) && expMs <= nowMs) {
          changed = true;
          for (const a of auths) {
            if (a.requestId === reqItem.requestId && !a.usedAt && !a.expiredAt) {
              a.expiredAt = nowIso;
              authsChanged = true;
            }
          }
          pushSecurityNotification({
            ownerUid: reqItem.userUid,
            requestId: reqItem.requestId,
            event: "APPROVAL_EXPIRED",
            title: "Password Change Approval Expired",
            message:
              "Your temporary password-change authorization window has expired before use. You may submit a new request anytime from Account Security.",
            type: "Alert",
          });
          appendSecurityAudit({
            event: "PASSWORD_CHANGE_APPROVAL_EXPIRED",
            actor: "system_expiry_guard",
            targetId: reqItem.requestId,
            details: `Authorization expired automatically for user ${reqItem.userUid}`,
          });
          return {
            ...reqItem,
            status: "Expired" as const,
            updatedAt: nowIso,
          };
        }
      }
      return reqItem;
    });

    if (changed) atomicWriteJson(REQUESTS_FILE, updated);
    if (authsChanged) atomicWriteJson(AUTH_TOKENS_FILE, auths);
    return updated;
  }

  function resolveServerIdentitySnapshot(sessionUser: any): {
    userUid: string;
    userId: string;
    cadetNumber: string;
    displayName: string;
    photoUrl: string;
    maskedEmail: string;
    accountType: string;
    registrationDate: string;
  } {
    const uid = safeCleanText(sessionUser?.uid || sessionUser?.id, 128);
    const sysStore = readCadetSystemStore();
    const centralStore = readCentralStore();
    const applicants = readStoredApplicants();

    const userDoc = (sysStore.users || []).find((u: any) => u?.uid === uid || u?.id === uid);
    const personalProfile = (sysStore.userProfiles || []).find((p: any) => p?.uid === uid);
    const cadetProfile = (sysStore.cadetProfiles || []).find((c: any) => c?.userId === uid);
    const historicalRec = cadetProfile?.centralRecordId
      ? (centralStore?.records || []).find(
          (r: any) => r?.internalRecordId === cadetProfile.centralRecordId
        )
      : (centralStore?.records || []).find((r: any) => r?.claimedByUserId === uid);
    const applicantRec = applicants.find(
      (a: any) =>
        a?.ownerUid === uid ||
        a?.id === uid ||
        (sessionUser?.applicantId && a?.id === sessionUser.applicantId)
    );

    const userId = safeCleanText(
      userDoc?.permanentUserId ||
        personalProfile?.permanentUserId ||
        cadetProfile?.permanentUserId ||
        sessionUser?.permanentUserId ||
        uid,
      128
    );

    const cadetNumber = safeCleanText(
      cadetProfile?.currentProfileCadetNumber ||
        cadetProfile?.cadetNumber ||
        userDoc?.cadetNumber ||
        sessionUser?.linkedCadetNumber ||
        applicantRec?.registrationNumber ||
        "",
      64
    );

    const displayName = safeCleanText(
      cadetProfile?.fullNameEnglish ||
        personalProfile?.fullNameEnglish ||
        userDoc?.displayName ||
        applicantRec?.fullNameEnglish ||
        sessionUser?.name ||
        "BNCC Registered Member",
      160
    );

    const photoUrl = safeCleanText(
      cadetProfile?.personalPhotoUrl ||
        cadetProfile?.currentPhotoUrl ||
        cadetProfile?.photoUrl ||
        personalProfile?.personalPhotoUrl ||
        personalProfile?.photoURL ||
        historicalRec?.currentPhotoUrl ||
        historicalRec?.originalPhotoUrl ||
        historicalRec?.profilePhotoUrl ||
        userDoc?.photoURL ||
        applicantRec?.photo ||
        sessionUser?.photoURL ||
        "",
      500000
    );

    const rawEmail =
      sessionUser?.email ||
      userDoc?.email ||
      personalProfile?.email ||
      applicantRec?.studentEmail ||
      "";

    const accountType = cadetProfile
      ? cadetProfile.cadetStatus === "Ex-Cadet"
        ? "Ex-Cadet"
        : "Cadet"
      : applicantRec
      ? "Applicant"
      : safeCleanText(userDoc?.accountType || sessionUser?.accountType || "Standard User", 40);

    const registrationDate = safeCleanText(
      userDoc?.registrationDate || userDoc?.createdAt || applicantRec?.createdAtIso || "",
      64
    );

    return {
      userUid: uid,
      userId,
      cadetNumber,
      displayName,
      photoUrl,
      maskedEmail: maskEmailAddress(rawEmail),
      accountType,
      registrationDate,
    };
  }

  function enrichForAdmin(reqItem: PasswordChangeRequestRecord, allReqs: PasswordChangeRequestRecord[]): PasswordChangeRequestEnriched {
    const sysStore = readCadetSystemStore();
    const applicants = readStoredApplicants();
    const userDoc = (sysStore.users || []).find(
      (u: any) => u?.uid === reqItem.userUid || u?.id === reqItem.userUid
    );
    const personalProfile = (sysStore.userProfiles || []).find(
      (p: any) => p?.uid === reqItem.userUid
    );
    const cadetProfile = (sysStore.cadetProfiles || []).find(
      (c: any) => c?.userId === reqItem.userUid
    );
    const applicantRec = applicants.find(
      (a: any) => a?.ownerUid === reqItem.userUid || a?.id === reqItem.userUid
    );

    const userHistory = allReqs
      .filter((r) => r.userUid === reqItem.userUid)
      .sort((a, b) => Date.parse(b.submittedAt) - Date.parse(a.submittedAt));

    return {
      ...reqItem,
      accountSummary: {
        permanentUserId:
          userDoc?.permanentUserId || personalProfile?.permanentUserId || reqItem.userId,
        role: userDoc?.role || (cadetProfile ? "cadet" : "user"),
        accountStatus: userDoc?.accountStatus || applicantRec?.accountStatus || "Active",
        cadetStatus: cadetProfile?.cadetStatus || userDoc?.cadetStatus || "Standard User",
        linkingStatus: cadetProfile?.linkingStatus || userDoc?.linkingStatus || "Unlinked",
        institution:
          cadetProfile?.institution ||
          personalProfile?.institution ||
          userDoc?.institution ||
          applicantRec?.collegeName ||
          "Cox's Bazar City College",
        registrationNumber:
          applicantRec?.registrationNumber || userDoc?.registrationNumber || reqItem.cadetNumber || "",
        phone: personalProfile?.phone || userDoc?.phone || applicantRec?.studentPhone || "",
        createdAt: userDoc?.registrationDate || userDoc?.createdAt || reqItem.registrationDate || "",
      },
      userHistory,
    };
  }

  // =========================================================================
  // AUTHENTICATED USER ACCOUNT SECURITY ENDPOINTS
  // =========================================================================

  app.get(
    "/api/account-security/password-change-requests/my",
    rateLimit(5 * 60 * 1000, 120),
    requireAuth(),
    (req, res) => {
      res.setHeader("Cache-Control", "no-store");
      const sessionUser = (req as any).serverUser;
      const uid = safeCleanText(sessionUser?.uid || sessionUser?.id, 128);
      if (!uid) {
        return res.status(401).json({ error: "Authenticated user session required." });
      }
      const allRequests = expireOverdueRequests();
      const myRequests = allRequests
        .filter((r) => r.userUid === uid)
        .sort((a, b) => Date.parse(b.submittedAt) - Date.parse(a.submittedAt));
      const activeRequest =
        myRequests.find((r) => r.status === "Pending" || r.status === "Approved") || null;

      const notifications = readJsonArraySafe<PasswordSecurityNotification>(NOTIFS_FILE)
        .filter((n) => n.ownerUid === uid)
        .slice(0, 40);

      return res.json({
        identitySnapshot: resolveServerIdentitySnapshot(sessionUser),
        requests: myRequests,
        activeRequest,
        notifications,
      });
    }
  );

  app.post(
    "/api/account-security/notifications/mark-read",
    rateLimit(5 * 60 * 1000, 60),
    requireAuth(),
    (req, res) => {
      if (!verifySameOriginMutation(req)) {
        return res.status(403).json({ error: "Cross-origin request rejected" });
      }
      const sessionUser = (req as any).serverUser;
      const uid = safeCleanText(sessionUser?.uid || sessionUser?.id, 128);
      if (!uid) {
        return res.status(401).json({ error: "Authenticated session required." });
      }
      const body = req.body || {};
      if (typeof body !== "object" || Array.isArray(body) || hasUnsafeKeys(body)) {
        return res.status(400).json({ error: "Invalid notification payload." });
      }
      const notificationId = safeCleanText(body.notificationId || "", 128);
      const existing = readJsonArraySafe<PasswordSecurityNotification>(NOTIFS_FILE);
      let updated = false;
      const next = existing.map((n) => {
        if (n.ownerUid !== uid) return n;
        if (!notificationId || n.id === notificationId) {
          if (!n.isRead) updated = true;
          return { ...n, isRead: true };
        }
        return n;
      });
      if (updated) {
        atomicWriteJson(NOTIFS_FILE, next);
      }
      return res.json({ success: true });
    }
  );

  app.post(
    "/api/account-security/password-change-requests",
    rateLimit(10 * 60 * 1000, 20),
    requireAuth(),
    (req, res) => {
      if (!verifySameOriginMutation(req)) {
        return res.status(403).json({ error: "Cross-origin request rejected" });
      }
      const sessionUser = (req as any).serverUser;
      const uid = safeCleanText(sessionUser?.uid || sessionUser?.id, 128);
      if (!uid) {
        return res.status(401).json({ error: "Authenticated session required." });
      }

      const body = req.body || {};
      if (typeof body !== "object" || Array.isArray(body) || hasUnsafeKeys(body)) {
        return res.status(400).json({ error: "Invalid request payload." });
      }
      if (hasPasswordPayloadKeys(body)) {
        return res.status(400).json({
          error: "Passwords must never be submitted in a password-change request.",
        });
      }

      const allRequests = expireOverdueRequests();
      const existingPending = allRequests.find(
        (r) => r.userUid === uid && r.status === "Pending"
      );
      if (existingPending) {
        return res.status(409).json({
          error:
            "You already have a pending password change request under admin review. Please wait for administrator action.",
          existingRequest: existingPending,
        });
      }

      const existingApproved = allRequests.find(
        (r) => r.userUid === uid && r.status === "Approved"
      );
      if (existingApproved) {
        return res.status(409).json({
          error:
            "Your account already has an active approved password-change authorization. Complete your password update before submitting a new request.",
          existingRequest: existingApproved,
        });
      }

      const identity = resolveServerIdentitySnapshot(sessionUser);
      const clientRequestedId = safeCleanText(body.requestId || "", 128);
      const requestId =
        clientRequestedId && isValidRequestId(clientRequestedId) && clientRequestedId.startsWith("pwdchg_")
          ? clientRequestedId
          : `pwdchg_${Date.now()}_${crypto.randomBytes(4).toString("hex")}`;

      if (allRequests.some((r) => r.requestId === requestId)) {
        return res.status(409).json({ error: "Duplicate request ID detected." });
      }

      const requestReason = safeCleanText(body.requestReason || "", 1000);
      const nowIso = new Date().toISOString();

      const newRequest: PasswordChangeRequestRecord = {
        requestId,
        userUid: uid,
        userId: identity.userId,
        cadetNumber: identity.cadetNumber,
        displayName: identity.displayName,
        ...(identity.photoUrl ? { photoUrl: identity.photoUrl } : {}),
        maskedEmail: identity.maskedEmail,
        accountType: identity.accountType,
        ...(identity.registrationDate ? { registrationDate: identity.registrationDate } : {}),
        ...(requestReason ? { requestReason } : {}),
        status: "Pending",
        submittedAt: nowIso,
        updatedAt: nowIso,
      };

      allRequests.unshift(newRequest);
      atomicWriteJson(REQUESTS_FILE, allRequests);

      pushSecurityNotification({
        ownerUid: uid,
        requestId,
        event: "REQUEST_SUBMITTED",
        title: "Password Change Request Submitted",
        message: `Your password change request (${requestId}) has been received and logged for verification.`,
        type: "Notice",
      });
      pushSecurityNotification({
        ownerUid: uid,
        requestId,
        event: "REQUEST_UNDER_REVIEW",
        title: "Password Change Request Under Review",
        message:
          "BNCC administrators will verify your registered account ownership before issuing password-change authorization.",
        type: "Security",
      });

      appendSecurityAudit({
        event: "PASSWORD_CHANGE_REQUEST_SUBMITTED",
        actor: uid,
        targetId: requestId,
        details: `Password change request submitted by ${identity.displayName} (${identity.userId})`,
      });

      if (emailService) {
        void emailService
          .notifyPasswordChangeEvent({
            event: "submitted",
            recipientEmail: resolveUnmaskedEmail(uid, sessionUser?.email),
            displayName: identity.displayName,
            userId: identity.userId,
            requestId,
          })
          .catch(() => {});
      }

      return res.status(201).json({
        success: true,
        request: newRequest,
      });
    }
  );

  app.post(
    "/api/account-security/password-change-requests/:requestId/claim-authorization",
    rateLimit(5 * 60 * 1000, 30),
    requireAuth(),
    (req, res) => {
      if (!verifySameOriginMutation(req)) {
        return res.status(403).json({ error: "Cross-origin request rejected" });
      }
      res.setHeader("Cache-Control", "no-store");
      const sessionUser = (req as any).serverUser;
      const uid = safeCleanText(sessionUser?.uid || sessionUser?.id, 128);
      const requestId = safeCleanText(req.params.requestId, 128);

      if (!uid || !isValidRequestId(requestId)) {
        return res.status(400).json({ error: "Invalid request identifier." });
      }

      const allRequests = expireOverdueRequests();
      const target = allRequests.find((r) => r.requestId === requestId);
      if (!target) {
        return res.status(404).json({ error: "Password change request not found." });
      }
      if (target.userUid !== uid) {
        return res.status(403).json({
          error: "Access denied. Authorization is strictly bound to the requesting authenticated account.",
        });
      }
      if (target.status === "Expired") {
        return res.status(410).json({
          error: "This password-change approval has expired. Please submit a new request.",
        });
      }
      if (target.status !== "Approved") {
        return res.status(403).json({
          error: `Request is currently "${target.status}". Admin approval is required before changing password.`,
        });
      }

      const auths = readJsonArraySafe<StoredServerAuthorization>(AUTH_TOKENS_FILE);
      const authRecord = auths.find(
        (a) =>
          a.requestId === requestId &&
          a.userUid === uid &&
          !a.usedAt &&
          !a.revokedAt &&
          !a.expiredAt &&
          a.expiresAtMs > Date.now()
      );

      if (!authRecord) {
        return res.status(410).json({
          error: "No active server-issued authorization token found or authorization expired.",
        });
      }

      const signedToken = signProof(
        authRecord.tokenId,
        requestId,
        uid,
        authRecord.expiresAtMs
      );
      const proof: PasswordChangeAuthorizationProof = {
        requestId,
        userUid: uid,
        authorizationToken: signedToken,
        expiresAt: authRecord.expiresAt,
        expiresInSeconds: Math.max(
          1,
          Math.floor((authRecord.expiresAtMs - Date.now()) / 1000)
        ),
      };

      return res.json({ success: true, authorization: proof });
    }
  );

  app.post(
    "/api/account-security/password-change-requests/:requestId/complete",
    rateLimit(5 * 60 * 1000, 20),
    requireAuth(),
    (req, res) => {
      if (!verifySameOriginMutation(req)) {
        return res.status(403).json({ error: "Cross-origin request rejected" });
      }
      const sessionUser = (req as any).serverUser;
      const uid = safeCleanText(sessionUser?.uid || sessionUser?.id, 128);
      const requestId = safeCleanText(req.params.requestId, 128);
      const body = req.body || {};

      if (!uid || !isValidRequestId(requestId)) {
        return res.status(400).json({ error: "Invalid request identifier." });
      }
      if (typeof body !== "object" || Array.isArray(body) || hasUnsafeKeys(body)) {
        return res.status(400).json({ error: "Invalid completion payload." });
      }
      if (hasPasswordPayloadKeys(body)) {
        return res.status(400).json({
          error: "Security violation: password values must never be transmitted to completion endpoints.",
        });
      }

      const authorizationToken = safeCleanText(body.authorizationToken || "", 512);
      if (!authorizationToken) {
        return res.status(400).json({ error: "Server-issued authorization token is required." });
      }

      const verifiedProof = verifySignedProof(authorizationToken, requestId, uid);
      if (!verifiedProof.valid || !verifiedProof.tokenId || !verifiedProof.expiresAtMs) {
        return res.status(403).json({
          error: "Invalid or tampered password-change authorization token.",
        });
      }

      const allRequests = expireOverdueRequests();
      const reqIdx = allRequests.findIndex((r) => r.requestId === requestId);
      if (reqIdx < 0) {
        return res.status(404).json({ error: "Password change request not found." });
      }
      const target = allRequests[reqIdx];
      if (target.userUid !== uid) {
        return res.status(403).json({ error: "Account ownership verification failed." });
      }
      if (target.status !== "Approved") {
        return res.status(409).json({
          error: `Request status is "${target.status}" and cannot be completed.`,
        });
      }

      const auths = readJsonArraySafe<StoredServerAuthorization>(AUTH_TOKENS_FILE);
      const authIdx = auths.findIndex(
        (a) =>
          a.tokenId === verifiedProof.tokenId &&
          a.requestId === requestId &&
          a.userUid === uid
      );
      if (authIdx < 0) {
        return res.status(403).json({ error: "Authorization record not found." });
      }
      const authEntry = auths[authIdx];
      if (authEntry.usedAt || authEntry.revokedAt || authEntry.expiredAt) {
        return res.status(410).json({
          error: "This authorization token has already been used or invalidated.",
        });
      }
      if (authEntry.expiresAtMs <= Date.now()) {
        auths[authIdx] = { ...authEntry, expiredAt: new Date().toISOString() };
        atomicWriteJson(AUTH_TOKENS_FILE, auths);
        return res.status(410).json({ error: "Password-change authorization has expired." });
      }

      const nowIso = new Date().toISOString();
      // Invalidate single-use authorization token immediately
      auths[authIdx] = {
        ...authEntry,
        usedAt: nowIso,
      };
      atomicWriteJson(AUTH_TOKENS_FILE, auths);

      const completedReq: PasswordChangeRequestRecord = {
        ...target,
        status: "Completed",
        completedAt: nowIso,
        updatedAt: nowIso,
      };
      allRequests[reqIdx] = completedReq;
      atomicWriteJson(REQUESTS_FILE, allRequests);

      pushSecurityNotification({
        ownerUid: uid,
        requestId,
        event: "PASSWORD_CHANGED",
        title: "Password Successfully Changed",
        message:
          "Your BNCC account password was updated via Firebase Authentication and the temporary approval token has been permanently invalidated.",
        type: "Success",
      });

      const sysStore = readCadetSystemStore();
      sysStore.auditLogs = Array.isArray(sysStore.auditLogs) ? sysStore.auditLogs : [];
      sysStore.auditLogs.unshift(
        makeCadetSystemAuditEntry({
          actor: {
            uid,
            name: target.displayName,
            role: sessionUser?.role || "user",
          },
          action: "PASSWORD_CHANGE_COMPLETED",
          targetCadetNumber: target.cadetNumber || target.userId,
          details: `User ${target.displayName} (${target.userId}) completed authorized password change (${requestId}).`,
        })
      );
      writeCadetSystemStore(sysStore);

      appendSecurityAudit({
        event: "PASSWORD_CHANGE_COMPLETED",
        actor: uid,
        targetId: requestId,
        details: `Authorized password change completed and single-use token invalidated for ${uid}`,
      });

      if (emailService) {
        void emailService
          .notifyPasswordChangeEvent({
            event: "completed",
            recipientEmail: resolveUnmaskedEmail(uid, sessionUser?.email),
            displayName: target.displayName,
            userId: target.userId,
            requestId,
          })
          .catch(() => {});
      }

      return res.json({
        success: true,
        request: completedReq,
      });
    }
  );

  // =========================================================================
  // ADMIN PANEL: PASSWORD CHANGE REQUEST MANAGEMENT ENDPOINTS
  // =========================================================================

  app.get(
    "/api/admin/password-change-requests",
    rateLimit(5 * 60 * 1000, 90),
    requireAuth(fullAdminRoles),
    (_req, res) => {
      res.setHeader("Cache-Control", "no-store");
      const allRequests = expireOverdueRequests();
      const sorted = [...allRequests].sort(
        (a, b) => Date.parse(b.submittedAt) - Date.parse(a.submittedAt)
      );
      const enriched = sorted.map((r) => enrichForAdmin(r, sorted));
      return res.json({
        requests: enriched,
        counts: {
          total: sorted.length,
          pending: sorted.filter((r) => r.status === "Pending").length,
          approved: sorted.filter((r) => r.status === "Approved").length,
          rejected: sorted.filter((r) => r.status === "Rejected").length,
          completed: sorted.filter((r) => r.status === "Completed").length,
          expired: sorted.filter((r) => r.status === "Expired").length,
        },
      });
    }
  );

  app.post(
    "/api/admin/password-change-requests/:requestId/approve",
    rateLimit(5 * 60 * 1000, 40),
    requireAuth(fullAdminRoles),
    (req, res) => {
      if (!verifySameOriginMutation(req)) {
        return res.status(403).json({ error: "Cross-origin request rejected" });
      }
      const actor = (req as any).serverUser;
      const actorUid = safeCleanText(actor?.uid || actor?.id, 128);
      const actorName = safeCleanText(
        actor?.name || actor?.username || actor?.email || "Administrator",
        160
      );
      const canReview =
        actor?.role === "super_admin" ||
        actor?.role === "admin" ||
        Boolean(actor?.permissions?.canEdit || actor?.permissions?.canResetPW);
      if (!canReview) {
        return res.status(403).json({
          error: "Administrator permission is required to approve password change requests.",
        });
      }

      const requestId = safeCleanText(req.params.requestId, 128);
      if (!isValidRequestId(requestId)) {
        return res.status(400).json({ error: "Invalid request identifier." });
      }
      const body = req.body || {};
      if (typeof body !== "object" || hasUnsafeKeys(body)) {
        return res.status(400).json({ error: "Invalid approval payload." });
      }
      if (body.verifiedAccountOwnership !== true) {
        return res.status(400).json({
          error:
            "Administrator must confirm user account ownership and profile verification before approving.",
        });
      }

      const allRequests = expireOverdueRequests();
      const idx = allRequests.findIndex((r) => r.requestId === requestId);
      if (idx < 0) {
        return res.status(404).json({ error: "Password change request not found." });
      }
      const existing = allRequests[idx];
      if (existing.userUid === actorUid) {
        return res.status(403).json({
          error: "Users and administrators cannot approve their own password change requests.",
        });
      }
      if (existing.status !== "Pending") {
        return res.status(409).json({
          error: `Only Pending requests can be approved (current status: ${existing.status}).`,
        });
      }

      const nowMs = Date.now();
      const nowIso = new Date(nowMs).toISOString();
      const expiresAtMs = nowMs + AUTHORIZATION_TTL_MS;
      const expiresIso = new Date(expiresAtMs).toISOString();

      // Issue short-lived cryptographically random server-side authorization
      const tokenId = crypto.randomBytes(24).toString("hex");
      const tokenHash = crypto.createHash("sha256").update(tokenId, "utf8").digest("hex");

      const auths = readJsonArraySafe<StoredServerAuthorization>(AUTH_TOKENS_FILE);
      // Revoke any stale unused auth entries for this user/request
      for (const a of auths) {
        if (a.userUid === existing.userUid && !a.usedAt && !a.revokedAt) {
          a.revokedAt = nowIso;
        }
      }
      auths.unshift({
        tokenId,
        tokenHash,
        requestId,
        userUid: existing.userUid,
        issuedBy: actorUid,
        issuedByName: actorName,
        issuedAt: nowIso,
        expiresAt: expiresIso,
        expiresAtMs,
        usedAt: null,
      });
      atomicWriteJson(AUTH_TOKENS_FILE, auths.slice(0, 500));

      const updatedReq: PasswordChangeRequestRecord = {
        ...existing,
        status: "Approved",
        reviewedAt: nowIso,
        reviewedBy: actorUid,
        reviewedByName: actorName,
        authorizationExpiresAt: expiresIso,
        updatedAt: nowIso,
      };
      allRequests[idx] = updatedReq;
      atomicWriteJson(REQUESTS_FILE, allRequests);

      pushSecurityNotification({
        ownerUid: existing.userUid,
        requestId,
        event: "REQUEST_APPROVED",
        title: "Password Change Request Approved",
        message: `Approved by ${actorName}. Open Account Security in your profile to update your password via Firebase Authentication before ${new Date(
          expiresAtMs
        ).toLocaleTimeString([], { hour: "2-digit", minute: "2-digit" })}.`,
        type: "Success",
      });

      const sysStore = readCadetSystemStore();
      sysStore.auditLogs = Array.isArray(sysStore.auditLogs) ? sysStore.auditLogs : [];
      sysStore.auditLogs.unshift(
        makeCadetSystemAuditEntry({
          actor,
          action: "PASSWORD_CHANGE_REQUEST_APPROVED",
          targetCadetNumber: existing.cadetNumber || existing.userId,
          details: `Approved password change request ${requestId} for ${existing.displayName} (expires ${expiresIso}).`,
        })
      );
      writeCadetSystemStore(sysStore);

      appendSecurityAudit({
        event: "PASSWORD_CHANGE_REQUEST_APPROVED",
        actor: actorUid,
        targetId: requestId,
        details: `Approved request ${requestId} for ${existing.userUid} until ${expiresIso}`,
      });

      if (emailService) {
        void emailService
          .notifyPasswordChangeEvent({
            event: "approved",
            recipientEmail: resolveUnmaskedEmail(existing.userUid),
            displayName: existing.displayName,
            userId: existing.userId,
            requestId,
            expiresAt: expiresIso,
          })
          .catch(() => {});
      }

      return res.json({
        success: true,
        request: enrichForAdmin(updatedReq, allRequests),
      });
    }
  );

  app.post(
    "/api/admin/password-change-requests/:requestId/reject",
    rateLimit(5 * 60 * 1000, 40),
    requireAuth(fullAdminRoles),
    (req, res) => {
      if (!verifySameOriginMutation(req)) {
        return res.status(403).json({ error: "Cross-origin request rejected" });
      }
      const actor = (req as any).serverUser;
      const actorUid = safeCleanText(actor?.uid || actor?.id, 128);
      const actorName = safeCleanText(
        actor?.name || actor?.username || actor?.email || "Administrator",
        160
      );
      const requestId = safeCleanText(req.params.requestId, 128);
      if (!isValidRequestId(requestId)) {
        return res.status(400).json({ error: "Invalid request identifier." });
      }

      const body = req.body || {};
      if (typeof body !== "object" || hasUnsafeKeys(body)) {
        return res.status(400).json({ error: "Invalid rejection payload." });
      }
      const rejectionReason = safeCleanText(body.rejectionReason || "", 1000);
      if (!rejectionReason || rejectionReason.length < 3) {
        return res.status(400).json({
          error: "A clear rejection reason is required.",
        });
      }

      const allRequests = expireOverdueRequests();
      const idx = allRequests.findIndex((r) => r.requestId === requestId);
      if (idx < 0) {
        return res.status(404).json({ error: "Password change request not found." });
      }
      const existing = allRequests[idx];
      if (existing.status !== "Pending" && existing.status !== "Approved") {
        return res.status(409).json({
          error: `Request is already "${existing.status}" and cannot be rejected.`,
        });
      }

      const nowIso = new Date().toISOString();
      // Invalidate any pending authorization tokens for this request
      const auths = readJsonArraySafe<StoredServerAuthorization>(AUTH_TOKENS_FILE);
      let authsDirty = false;
      for (const a of auths) {
        if (a.requestId === requestId && !a.usedAt && !a.revokedAt) {
          a.revokedAt = nowIso;
          authsDirty = true;
        }
      }
      if (authsDirty) atomicWriteJson(AUTH_TOKENS_FILE, auths);

      const updatedReq: PasswordChangeRequestRecord = {
        ...existing,
        status: "Rejected",
        reviewedAt: nowIso,
        reviewedBy: actorUid,
        reviewedByName: actorName,
        rejectionReason,
        updatedAt: nowIso,
      };
      allRequests[idx] = updatedReq;
      atomicWriteJson(REQUESTS_FILE, allRequests);

      pushSecurityNotification({
        ownerUid: existing.userUid,
        requestId,
        event: "REQUEST_REJECTED",
        title: "Password Change Request Rejected",
        message: `Request rejected by ${actorName}. Reason: ${rejectionReason}. You may submit a new request after addressing the issue.`,
        type: "Alert",
      });

      const sysStore = readCadetSystemStore();
      sysStore.auditLogs = Array.isArray(sysStore.auditLogs) ? sysStore.auditLogs : [];
      sysStore.auditLogs.unshift(
        makeCadetSystemAuditEntry({
          actor,
          action: "PASSWORD_CHANGE_REQUEST_REJECTED",
          targetCadetNumber: existing.cadetNumber || existing.userId,
          details: `Rejected password change request ${requestId} for ${existing.displayName}. Reason: ${rejectionReason}`,
        })
      );
      writeCadetSystemStore(sysStore);

      appendSecurityAudit({
        event: "PASSWORD_CHANGE_REQUEST_REJECTED",
        actor: actorUid,
        targetId: requestId,
        details: `Rejected request ${requestId} for ${existing.userUid}: ${rejectionReason}`,
      });

      if (emailService) {
        void emailService
          .notifyPasswordChangeEvent({
            event: "rejected",
            recipientEmail: resolveUnmaskedEmail(existing.userUid),
            displayName: existing.displayName,
            userId: existing.userId,
            requestId,
            reason: rejectionReason,
          })
          .catch(() => {});
      }

      return res.json({
        success: true,
        request: enrichForAdmin(updatedReq, allRequests),
      });
    }
  );
}
