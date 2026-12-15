import {
  EmailAuthProvider,
  OperationType,
  Timestamp,
  addDoc,
  auth,
  collection,
  db,
  doc,
  getDoc,
  getDocs,
  limit,
  query,
  reauthenticateWithCredential,
  reportFirestoreListenerError,
  setDoc,
  updateDoc,
  updatePassword,
  where,
} from "../firebase";
import { apiFetch, isJsonResponse } from "../lib/api";
import { getServerAuthHeaders, recoverServerAuthHeaders } from "../lib/auth";
import type {
  PasswordChangeAuthorizationProof,
  PasswordChangeRequestEnriched,
  PasswordChangeRequestRecord,
  PasswordSecurityNotification,
  PasswordStrengthResult,
} from "../types/passwordChange";

export interface AccountSecuritySnapshot {
  userUid: string;
  userId: string;
  cadetNumber: string;
  displayName: string;
  photoUrl: string;
  maskedEmail: string;
  accountType: string;
  registrationDate: string;
}

export interface MyPasswordChangeStateResponse {
  identitySnapshot: AccountSecuritySnapshot | null;
  requests: PasswordChangeRequestRecord[];
  activeRequest: PasswordChangeRequestRecord | null;
  notifications: PasswordSecurityNotification[];
}

export interface AdminPasswordChangeListResponse {
  requests: PasswordChangeRequestEnriched[];
  counts: {
    total: number;
    pending: number;
    approved: number;
    rejected: number;
    completed: number;
    expired: number;
  };
}

const ALLOWED_FIRESTORE_KEYS = new Set([
  "requestId",
  "userUid",
  "userId",
  "cadetNumber",
  "displayName",
  "photoUrl",
  "maskedEmail",
  "accountType",
  "registrationDate",
  "requestReason",
  "status",
  "submittedAt",
  "reviewedAt",
  "reviewedBy",
  "reviewedByName",
  "rejectionReason",
  "authorizationExpiresAt",
  "completedAt",
  "updatedAt",
]);

const COMMON_WEAK_PASSWORDS = new Set([
  "password",
  "password123",
  "12345678",
  "123456789",
  "1234567890",
  "qwerty123",
  "qwertyui",
  "admin123",
  "bncc1234",
  "welcome1",
  "letmein1",
]);

export function maskEmail(email?: string | null): string {
  const clean = String(email || "").trim();
  if (!clean || !clean.includes("@")) return "Registered Account Email";
  const [local, domain] = clean.split("@");
  if (!local || !domain) return "Registered Account Email";
  if (local.length <= 2) return `${local[0] || "*"}***@${domain}`;
  if (local.length <= 4) return `${local.slice(0, 1)}***${local.slice(-1)}@${domain}`;
  return `${local.slice(0, 2)}***${local.slice(-2)}@${domain}`;
}

export function validatePasswordStrength(password: string): PasswordStrengthResult {
  const raw = String(password || "");
  const minLength = raw.length >= 8;
  const hasUpper = /[A-Z]/.test(raw);
  const hasLower = /[a-z]/.test(raw);
  const hasNumber = /\d/.test(raw);
  const hasSpecial = /[^A-Za-z0-9\s]/.test(raw);
  const isCommonWeak = COMMON_WEAK_PASSWORDS.has(raw.trim().toLowerCase());

  const checks = { minLength, hasUpper, hasLower, hasNumber, hasSpecial };
  const passedCount = Object.values(checks).filter(Boolean).length;

  const errors: string[] = [];
  if (!minLength) errors.push("At least 8 characters required");
  if (!hasUpper) errors.push("Include at least 1 uppercase letter (A-Z)");
  if (!hasLower) errors.push("Include at least 1 lowercase letter (a-z)");
  if (!hasNumber) errors.push("Include at least 1 number (0-9)");
  if (!hasSpecial) errors.push("Include at least 1 special symbol (e.g. @, #, !, $)");
  if (isCommonWeak) errors.push("Choose a stronger, non-common password");

  const valid =
    minLength && hasUpper && hasLower && hasNumber && hasSpecial && !isCommonWeak;
  const score = isCommonWeak ? 1 : passedCount;

  let label: PasswordStrengthResult["label"] = "Very Weak";
  if (score <= 1) label = "Very Weak";
  else if (score === 2) label = "Weak";
  else if (score === 3) label = "Fair";
  else if (score === 4) label = "Strong";
  else label = "Very Strong";

  return { score, valid, label, checks, errors };
}

function sanitizeForFirestore(record: PasswordChangeRequestRecord): Record<string, string> {
  const out: Record<string, string> = {};
  for (const [k, v] of Object.entries(record)) {
    if (!ALLOWED_FIRESTORE_KEYS.has(k)) continue;
    if (typeof v === "string" && v.length > 0) {
      out[k] = v;
    } else if (k === "cadetNumber") {
      out[k] = String(v || "");
    }
  }
  return out;
}

async function authApiFetch(input: string, init: RequestInit = {}): Promise<Response> {
  const headers = await getServerAuthHeaders(
    (init.headers as Record<string, string>) || {}
  );
  let res = await apiFetch(input, { ...init, headers, credentials: "include" });
  if (res.status === 401) {
    const recoveredHeaders = await recoverServerAuthHeaders(
      (init.headers as Record<string, string>) || {}
    );
    res = await apiFetch(input, {
      ...init,
      headers: recoveredHeaders,
      credentials: "include",
    });
  }
  return res;
}

async function parseErrorMessage(res: Response, fallback: string): Promise<string> {
  if (isJsonResponse(res)) {
    try {
      const data = await res.json();
      if (data?.error) return String(data.error);
      if (data?.message) return String(data.message);
    } catch {
      // ignore parse issue
    }
  }
  return fallback;
}

const STATUS_AUTHORITY_RANK: Record<string, number> = {
  Pending: 1,
  Approved: 2,
  Expired: 3,
  Rejected: 4,
  Completed: 5,
};

function mergeRequestLists(
  serverList: PasswordChangeRequestRecord[],
  firestoreList: PasswordChangeRequestRecord[]
): PasswordChangeRequestRecord[] {
  const map = new Map<string, PasswordChangeRequestRecord>();
  for (const item of firestoreList) {
    if (item?.requestId) map.set(item.requestId, item);
  }
  for (const srv of serverList) {
    if (!srv?.requestId) continue;
    const existing = map.get(srv.requestId);
    if (!existing) {
      map.set(srv.requestId, srv);
      continue;
    }
    const srvRank = STATUS_AUTHORITY_RANK[srv.status] || 0;
    const fsRank = STATUS_AUTHORITY_RANK[existing.status] || 0;
    const srvUpdated = Date.parse(srv.updatedAt || srv.submittedAt || "") || 0;
    const fsUpdated = Date.parse(existing.updatedAt || existing.submittedAt || "") || 0;
    map.set(srv.requestId, srvRank >= fsRank || srvUpdated >= fsUpdated ? srv : existing);
  }
  return Array.from(map.values()).sort(
    (a, b) => Date.parse(b.submittedAt || "") - Date.parse(a.submittedAt || "")
  );
}

export async function fetchMyPasswordChangeState(
  uidHint?: string
): Promise<MyPasswordChangeStateResponse> {
  let serverData: MyPasswordChangeStateResponse = {
    identitySnapshot: null,
    requests: [],
    activeRequest: null,
    notifications: [],
  };

  const res = await authApiFetch("/api/account-security/password-change-requests/my");
  if (!res.ok || !isJsonResponse(res)) {
    throw new Error(
      await parseErrorMessage(res, "Failed to load account security status.")
    );
  }
  const parsed = await res.json();
  serverData = {
    identitySnapshot: parsed?.identitySnapshot || null,
    requests: Array.isArray(parsed?.requests) ? parsed.requests : [],
    activeRequest: parsed?.activeRequest || null,
    notifications: Array.isArray(parsed?.notifications) ? parsed.notifications : [],
  };

  const targetUid = uidHint || auth.currentUser?.uid || serverData.identitySnapshot?.userUid;
  let firestoreRequests: PasswordChangeRequestRecord[] = [];
  if (targetUid && auth.currentUser?.uid === targetUid) {
    try {
      const q = query(
        collection(db, "passwordChangeRequests"),
        where("userUid", "==", targetUid),
        limit(50)
      );
      const snap = await getDocs(q);
      firestoreRequests = snap.docs.map((d) => d.data() as PasswordChangeRequestRecord);
    } catch (err) {
      reportFirestoreListenerError(err, OperationType.LIST, "passwordChangeRequests");
    }
  }

  const mergedRequests = mergeRequestLists(serverData.requests, firestoreRequests);
  const activeRequest =
    mergedRequests.find((r) => r.status === "Pending" || r.status === "Approved") ||
    serverData.activeRequest ||
    null;

  return {
    identitySnapshot: serverData.identitySnapshot,
    requests: mergedRequests,
    activeRequest,
    notifications: serverData.notifications,
  };
}

export async function submitPasswordChangeRequest(
  requestReason?: string
): Promise<PasswordChangeRequestRecord> {
  const clientRequestId = `pwdchg_${Date.now()}_${Math.random().toString(36).slice(2, 10)}`;
  const res = await authApiFetch("/api/account-security/password-change-requests", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({
      requestId: clientRequestId,
      requestReason: String(requestReason || "").trim().slice(0, 1000),
    }),
  });

  if (!res.ok || !isJsonResponse(res)) {
    throw new Error(
      await parseErrorMessage(res, "Failed to submit password change request.")
    );
  }

  const data = await res.json();
  const created = data?.request as PasswordChangeRequestRecord;
  if (!created?.requestId) {
    throw new Error("Server did not return a valid password change request record.");
  }

  // Mirror non-sensitive Pending request to Firestore (strictly excludes any passwords/tokens)
  if (auth.currentUser?.uid && created.userUid === auth.currentUser.uid) {
    const cleanDoc = sanitizeForFirestore({
      ...created,
      status: "Pending",
    });
    delete cleanDoc.reviewedAt;
    delete cleanDoc.reviewedBy;
    delete cleanDoc.reviewedByName;
    delete cleanDoc.rejectionReason;
    delete cleanDoc.authorizationExpiresAt;
    delete cleanDoc.completedAt;

    try {
      await setDoc(doc(db, "passwordChangeRequests", created.requestId), cleanDoc);
      await addDoc(collection(db, "activity_logs"), {
        type: "PASSWORD_CHANGE_REQUEST_SUBMITTED",
        ownerUid: auth.currentUser.uid,
        actorId: auth.currentUser.uid,
        targetId: created.requestId,
        details: `Submitted password change verification request (${created.requestId})`,
        createdAtIso: created.submittedAt,
        timestamp: Timestamp.now(),
      }).catch(() => {});
    } catch (err) {
      reportFirestoreListenerError(
        err,
        OperationType.WRITE,
        `passwordChangeRequests/${created.requestId}`
      );
    }
  }

  return created;
}

export async function claimPasswordChangeAuthorization(
  requestId: string
): Promise<PasswordChangeAuthorizationProof> {
  const res = await authApiFetch(
    `/api/account-security/password-change-requests/${encodeURIComponent(
      requestId
    )}/claim-authorization`,
    {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({}),
    }
  );
  if (!res.ok || !isJsonResponse(res)) {
    throw new Error(
      await parseErrorMessage(res, "Password-change authorization could not be verified.")
    );
  }
  const data = await res.json();
  if (!data?.authorization?.authorizationToken) {
    throw new Error("No valid server-issued authorization token received.");
  }
  return data.authorization as PasswordChangeAuthorizationProof;
}

export async function markSecurityNotificationRead(
  notificationId?: string
): Promise<void> {
  await authApiFetch("/api/account-security/notifications/mark-read", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(notificationId ? { notificationId } : {}),
  }).catch(() => {});
}

export interface ExecutePasswordUpdateParams {
  requestId: string;
  currentPassword: string;
  newPassword: string;
}

export interface ExecutePasswordUpdateResult {
  success: boolean;
  requiresReLogin?: boolean;
  error?: string;
  request?: PasswordChangeRequestRecord;
}

function mapFirebasePasswordError(err: any): { message: string; requiresReLogin?: boolean } {
  const code = String(err?.code || "");
  if (
    code === "auth/wrong-password" ||
    code === "auth/invalid-credential" ||
    code === "auth/invalid-login-credentials"
  ) {
    return {
      message: "Current password is incorrect. Please verify your current Firebase account password.",
    };
  }
  if (code === "auth/requires-recent-login" || code === "auth/user-token-expired") {
    return {
      message:
        "For your security, Firebase requires a fresh sign-in before changing your password. Please sign in again and return to Account Security.",
      requiresReLogin: true,
    };
  }
  if (code === "auth/weak-password") {
    return {
      message: "The new password does not meet Firebase security strength requirements.",
    };
  }
  if (code === "auth/too-many-requests") {
    return {
      message: "Too many authentication attempts. Please wait a few minutes and try again.",
    };
  }
  return {
    message: err?.message || "Failed to update password via Firebase Authentication.",
  };
}

export async function executeAuthorizedFirebasePasswordUpdate(
  params: ExecutePasswordUpdateParams
): Promise<ExecutePasswordUpdateResult> {
  const fbUser = auth.currentUser;
  if (!fbUser) {
    return {
      success: false,
      requiresReLogin: true,
      error:
        "No active Firebase Authentication session found. Please sign in again to complete your authorized password update.",
    };
  }

  const strength = validatePasswordStrength(params.newPassword);
  if (!strength.valid) {
    return {
      success: false,
      error: strength.errors[0] || "Password does not meet security policy requirements.",
    };
  }

  const hasPasswordProvider = fbUser.providerData.some(
    (p) => p?.providerId === "password"
  );
  if (hasPasswordProvider && !params.currentPassword) {
    return {
      success: false,
      error: "Please enter your current account password to verify identity.",
    };
  }
  if (hasPasswordProvider && params.currentPassword === params.newPassword) {
    return {
      success: false,
      error: "New password must be different from your current password.",
    };
  }

  // 1. Verify server-side approved authorization BEFORE touching Firebase password
  let proof: PasswordChangeAuthorizationProof;
  try {
    proof = await claimPasswordChangeAuthorization(params.requestId);
  } catch (err: any) {
    return {
      success: false,
      error: err?.message || "Admin authorization is missing or has expired.",
    };
  }

  // 2. Reauthenticate via Firebase Auth and update password purely client-side via Firebase Auth SDK
  try {
    if (hasPasswordProvider && fbUser.email) {
      const credential = EmailAuthProvider.credential(
        fbUser.email,
        params.currentPassword
      );
      await reauthenticateWithCredential(fbUser, credential);
    }
    await updatePassword(fbUser, params.newPassword);
  } catch (err: any) {
    const mapped = mapFirebasePasswordError(err);
    return {
      success: false,
      requiresReLogin: mapped.requiresReLogin,
      error: mapped.message,
    };
  }

  // 3. Notify server completion using ONLY the single-use authorizationToken (NEVER passwords)
  try {
    const completeRes = await authApiFetch(
      `/api/account-security/password-change-requests/${encodeURIComponent(
        params.requestId
      )}/complete`,
      {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          authorizationToken: proof.authorizationToken,
        }),
      }
    );
    if (!completeRes.ok || !isJsonResponse(completeRes)) {
      return {
        success: true,
        error:
          "Password updated in Firebase Authentication, but finalizing server status failed. Please refresh.",
      };
    }
    const completedData = await completeRes.json();
    const completedReq = completedData?.request as PasswordChangeRequestRecord;

    if (fbUser.uid) {
      await addDoc(collection(db, "activity_logs"), {
        type: "PASSWORD_CHANGE_COMPLETED",
        ownerUid: fbUser.uid,
        actorId: fbUser.uid,
        targetId: params.requestId,
        details: `Completed authorized Firebase password update (${params.requestId})`,
        createdAtIso: completedReq?.completedAt || new Date().toISOString(),
        timestamp: Timestamp.now(),
      }).catch(() => {});
    }

    return {
      success: true,
      request: completedReq,
    };
  } catch {
    return {
      success: true,
    };
  }
}

// ============================================================================
// ADMIN PANEL: PASSWORD CHANGE REQUEST MANAGEMENT
// ============================================================================

async function syncAdminUpdateToFirestore(
  updated: PasswordChangeRequestRecord,
  notification?: { title: string; message: string; type: "Alert" | "Announcement" | "Message" | "Security" | "Success" }
): Promise<void> {
  try {
    const docRef = doc(db, "passwordChangeRequests", updated.requestId);
    const snap = await getDoc(docRef);
    if (snap.exists()) {
      const allowedPatch: Record<string, string> = {
        status: updated.status,
        updatedAt: updated.updatedAt || new Date().toISOString(),
      };
      if (updated.reviewedAt) allowedPatch.reviewedAt = updated.reviewedAt;
      if (updated.reviewedBy) allowedPatch.reviewedBy = updated.reviewedBy;
      if (updated.reviewedByName) allowedPatch.reviewedByName = updated.reviewedByName;
      if (updated.rejectionReason) allowedPatch.rejectionReason = updated.rejectionReason;
      if (updated.authorizationExpiresAt) {
        allowedPatch.authorizationExpiresAt = updated.authorizationExpiresAt;
      }
      if (updated.completedAt) allowedPatch.completedAt = updated.completedAt;
      await updateDoc(docRef, allowedPatch);
    }

    if (notification && auth.currentUser?.uid) {
      await addDoc(collection(db, "notifications"), {
        title: notification.title,
        message: notification.message,
        type: notification.type === "Alert" ? "Alert" : "Announcement",
        ownerUid: updated.userUid,
        targetId: updated.userUid,
        isRead: false,
        timestamp: Timestamp.now(),
      }).catch(() => {});
    }
  } catch (err) {
    reportFirestoreListenerError(
      err,
      OperationType.UPDATE,
      `passwordChangeRequests/${updated.requestId}`
    );
  }
}

export async function reconcileServerRequestsToFirestore(
  serverRequests: PasswordChangeRequestRecord[]
): Promise<void> {
  if (!auth.currentUser?.uid || serverRequests.length === 0) return;
  try {
    const q = query(
      collection(db, "passwordChangeRequests"),
      where("status", "in", ["Pending", "Approved"]),
      limit(100)
    );
    const snap = await getDocs(q);
    const serverById = new Map(serverRequests.map((r) => [r.requestId, r]));
    for (const d of snap.docs) {
      const fsData = d.data() as PasswordChangeRequestRecord;
      const srv = serverById.get(d.id);
      if (srv && srv.status !== fsData.status) {
        await syncAdminUpdateToFirestore(srv);
      }
    }
  } catch {
    // Non-blocking reconciliation
  }
}

export async function fetchAdminPasswordChangeRequests(): Promise<AdminPasswordChangeListResponse> {
  const res = await authApiFetch("/api/admin/password-change-requests");
  if (!res.ok || !isJsonResponse(res)) {
    throw new Error(
      await parseErrorMessage(res, "Failed to load password change requests.")
    );
  }
  const data = (await res.json()) as AdminPasswordChangeListResponse;
  const requests = Array.isArray(data?.requests) ? data.requests : [];
  void reconcileServerRequestsToFirestore(requests);
  return {
    requests,
    counts: data?.counts || {
      total: requests.length,
      pending: requests.filter((r) => r.status === "Pending").length,
      approved: requests.filter((r) => r.status === "Approved").length,
      rejected: requests.filter((r) => r.status === "Rejected").length,
      completed: requests.filter((r) => r.status === "Completed").length,
      expired: requests.filter((r) => r.status === "Expired").length,
    },
  };
}

export async function approvePasswordChangeRequest(
  requestId: string
): Promise<PasswordChangeRequestEnriched> {
  const res = await authApiFetch(
    `/api/admin/password-change-requests/${encodeURIComponent(requestId)}/approve`,
    {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ verifiedAccountOwnership: true }),
    }
  );
  if (!res.ok || !isJsonResponse(res)) {
    throw new Error(
      await parseErrorMessage(res, "Failed to approve password change request.")
    );
  }
  const data = await res.json();
  const updated = data?.request as PasswordChangeRequestEnriched;
  if (updated?.requestId) {
    await syncAdminUpdateToFirestore(updated, {
      title: "Password Change Request Approved",
      message: `Approved by ${
        updated.reviewedByName || "BNCC Administrator"
      }. Open Account Security in your profile to update your password via Firebase Authentication.`,
      type: "Announcement",
    });
  }
  return updated;
}

export async function rejectPasswordChangeRequest(
  requestId: string,
  rejectionReason: string
): Promise<PasswordChangeRequestEnriched> {
  const cleanReason = String(rejectionReason || "").trim().slice(0, 1000);
  if (cleanReason.length < 3) {
    throw new Error("Please provide a clear rejection reason.");
  }
  const res = await authApiFetch(
    `/api/admin/password-change-requests/${encodeURIComponent(requestId)}/reject`,
    {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ rejectionReason: cleanReason }),
    }
  );
  if (!res.ok || !isJsonResponse(res)) {
    throw new Error(
      await parseErrorMessage(res, "Failed to reject password change request.")
    );
  }
  const data = await res.json();
  const updated = data?.request as PasswordChangeRequestEnriched;
  if (updated?.requestId) {
    await syncAdminUpdateToFirestore(updated, {
      title: "Password Change Request Rejected",
      message: `Request rejected by ${
        updated.reviewedByName || "BNCC Administrator"
      }. Reason: ${cleanReason}`,
      type: "Alert",
    });
  }
  return updated;
}
