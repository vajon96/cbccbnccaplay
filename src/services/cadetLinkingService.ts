import {
  auth,
  db,
  doc,
  setDoc,
  updateDoc,
  writeBatch,
  Timestamp,
} from "../firebase";
import { apiFetch, isJsonResponse } from "../lib/api";
import { getServerAuthHeaders } from "../lib/auth";
import type { CentralCadetRecord } from "../types/centralCadet";
import type {
  AccountLinkingStatus,
  ProfileAuditLogEntry,
  ProfileCorrectionDocument,
  ProfileCorrectionRequest,
  ProfileCorrectionRequestStatus,
} from "../types/cadetProfile";

export interface EditableProfileFieldDef {
  key: string;
  label: string;
  isSensitive: boolean;
  inputType?: "text" | "date" | "select";
  options?: string[];
  placeholder?: string;
}

export const EDITABLE_PROFILE_FIELDS: EditableProfileFieldDef[] = [
  { key: "cadetNumber", label: "Cadet Number", isSensitive: true, placeholder: "Enter requested Cadet Number" },
  { key: "fullName", label: "Full Name (English)", isSensitive: true, placeholder: "Enter full legal name in English" },
  { key: "banglaName", label: "Full Name (Bangla)", isSensitive: true, placeholder: "বাংলায় পূর্ণ নাম লিখুন" },
  { key: "fatherName", label: "Father's Name", isSensitive: true, placeholder: "Enter Father's full name" },
  { key: "motherName", label: "Mother's Name", isSensitive: true, placeholder: "Enter Mother's full name" },
  { key: "dateOfBirth", label: "Date of Birth", isSensitive: true, inputType: "date" },
  {
    key: "gender",
    label: "Gender",
    isSensitive: false,
    inputType: "select",
    options: ["Male", "Female", "Other"],
  },
  {
    key: "bloodGroup",
    label: "Blood Group",
    isSensitive: false,
    inputType: "select",
    options: ["A+", "A-", "B+", "B-", "AB+", "AB-", "O+", "O-"],
  },
  { key: "mobileNumber", label: "Mobile Number", isSensitive: false, placeholder: "e.g., 01XXXXXXXXX" },
  { key: "emailAddress", label: "Email Address", isSensitive: false, placeholder: "Enter verified email address" },
  { key: "institution", label: "Educational Institution", isSensitive: false, placeholder: "e.g., Cox's Bazar City College" },
  { key: "departmentOrGroup", label: "Department / Group", isSensitive: false, placeholder: "e.g., Science / Humanities / BBA" },
  { key: "educationalQualification", label: "Educational Qualification", isSensitive: false, placeholder: "e.g., HSC / Honours" },
  { key: "presentAddress", label: "Present Address", isSensitive: false, placeholder: "Village / Road / Area, Upazila, District" },
  { key: "permanentAddress", label: "Permanent Address", isSensitive: false, placeholder: "Permanent home address" },
  { key: "batch", label: "BNCC Batch", isSensitive: true, placeholder: "e.g., 2024" },
  {
    key: "wing",
    label: "BNCC Wing",
    isSensitive: true,
    inputType: "select",
    options: ["Army", "Navy", "Air"],
  },
  { key: "rank", label: "BNCC Rank", isSensitive: true, placeholder: "e.g., Cadet / Lance Corporal / Corporal" },
  { key: "platoonResponsibility", label: "Platoon / Appointment", isSensitive: false, placeholder: "e.g., Section Commander / General Cadet" },
  { key: "servicePeriod", label: "Service Period", isSensitive: true, placeholder: "e.g., 2023 - 2025" },
  { key: "emergencyContactName", label: "Emergency Contact Name", isSensitive: false, placeholder: "Guardian full name" },
  { key: "emergencyContactPhone", label: "Emergency Contact Phone", isSensitive: false, placeholder: "01XXXXXXXXX" },
];

export interface CadetLinkingAccountSummary {
  uid: string;
  permanentUserId: string;
  displayName: string;
  email: string;
  phone: string;
  fatherName: string;
  motherName: string;
  dob: string;
  institution: string;
  photoURL: string;
  centralPhotoUrl?: string;
  userProfilePhotoUrl?: string;
  requestedCadetNumber?: string | null;
  registrationDate: string;
  accountStatus: string;
  verificationStatus?: string;
  accountType: "Cadet";
  linkingStatus: AccountLinkingStatus;
  linkingRemarks: string;
  additionalInfoResponse: string;
  linkedHistoricalCadetId: string | null;
  linkedCadetNumber: string | null;
  linkedBy: string | null;
  linkedByName: string | null;
  linkedAt: string | null;
  cadetStatus: string;
  cadetProfileSummary: {
    cadetNumber: string;
    wing: string;
    rank: string;
    batch: string;
    cadetStatus: string;
  } | null;
  historicalRecordSummary: {
    internalRecordId: string;
    cadetNumber: string;
    fullName: string;
    banglaName?: string;
    batch?: string;
    wing: string;
    regiment?: string;
    battalion?: string;
    company?: string;
    institution?: string;
    documentsCount?: number;
    rank?: string;
    isFormerCadet: boolean;
    profilePhotoUrl?: string;
  } | null;
}

export interface CadetLinkingCounts {
  total: number;
  unlinked: number;
  underReview: number;
  additionalInfo: number;
  linked: number;
  rejected: number;
}

export interface CadetLinkingHistoryEntry {
  id: string;
  action: string;
  userId?: string;
  cadetRecordId?: string;
  cadetNumber?: string;
  actorName: string;
  details: string;
  notes?: string;
  status?: string;
  timestamp: string;
}

export interface CadetLinkingCompareResult {
  account: {
    uid: string;
    permanentUserId: string;
    displayName: string;
    email: string;
    phone: string;
    fatherName: string;
    motherName: string;
    dob: string;
    institution: string;
    registrationDate: string;
    requestedCadetNumber?: string | null;
    userProfilePhotoUrl?: string;
    linkingStatus: AccountLinkingStatus;
    additionalInfoResponse: string;
    linkingRemarks: string;
  };
  historicalRecord: CentralCadetRecord;
  conflicts: {
    recordLinkedToOtherUser: boolean;
    existingOwnerUserId: string | null;
    existingOwnerName: string | null;
    userLinkedToOtherRecord: boolean;
    userExistingCadetNumber: string | null;
  };
}

export interface CorrectionRequestCounts {
  total: number;
  pending: number;
  additionalInfo: number;
  approved: number;
  rejected: number;
}

function hasLiveFirebaseUser(): boolean {
  return Boolean(auth.currentUser && !auth.currentUser.isAnonymous);
}

function cleanFirestoreData<T extends Record<string, any>>(input: T): Record<string, any> {
  const out: Record<string, any> = {};
  for (const [k, v] of Object.entries(input || {})) {
    if (v === undefined) continue;
    if (Array.isArray(v)) {
      out[k] = v.map((item) =>
        item && typeof item === "object" && !(item instanceof Date) ? cleanFirestoreData(item) : item
      );
    } else if (v !== null && typeof v === "object" && !(v instanceof Date) && typeof (v as any).toMillis !== "function") {
      out[k] = cleanFirestoreData(v);
    } else {
      out[k] = v;
    }
  }
  return out;
}

function sanitizeDocKey(input: string): string {
  return String(input || "")
    .trim()
    .toUpperCase()
    .replace(/[^A-Z0-9_.:-]/g, "-");
}

function makeId(prefix: string): string {
  return `${prefix}_${Date.now()}_${Math.random().toString(36).slice(2, 8)}`;
}

async function parseApiJson<T>(res: Response, fallbackError: string): Promise<T> {
  if (isJsonResponse(res)) {
    const data = await res.json().catch(() => null);
    if (!res.ok) {
      throw new Error(data?.error || fallbackError);
    }
    return data as T;
  }
  if (!res.ok) {
    throw new Error(fallbackError);
  }
  throw new Error("Unexpected non-JSON server response.");
}

// =========================================================================
// ADMIN CADET ACCOUNT LINKING API + FIRESTORE MIRROR
// =========================================================================

export async function fetchCadetLinkingAccounts(
  statusFilter: string = "ALL",
  q: string = ""
): Promise<{ accounts: CadetLinkingAccountSummary[]; counts: CadetLinkingCounts }> {
  const headers = await getServerAuthHeaders();
  const params = new URLSearchParams();
  if (statusFilter) params.set("status", statusFilter);
  if (q.trim()) params.set("q", q.trim());

  const res = await apiFetch(`/api/admin/cadet-linking/accounts?${params.toString()}`, {
    headers,
    credentials: "include",
  });
  return parseApiJson<{ accounts: CadetLinkingAccountSummary[]; counts: CadetLinkingCounts }>(
    res,
    "Failed to fetch Cadet accounts for linking."
  );
}

export async function searchHistoricalCadetsForLinking(
  q: string,
  claimStatus: string = "ALL"
): Promise<{ records: CentralCadetRecord[]; totalMatched: number }> {
  const headers = await getServerAuthHeaders();
  const params = new URLSearchParams();
  if (q.trim()) params.set("q", q.trim());
  if (claimStatus) params.set("claimStatus", claimStatus);

  const res = await apiFetch(`/api/admin/cadet-linking/search-historical?${params.toString()}`, {
    headers,
    credentials: "include",
  });
  return parseApiJson<{ records: CentralCadetRecord[]; totalMatched: number }>(
    res,
    "Failed to search historical cadet database."
  );
}

export async function compareCadetAccountWithHistorical(
  userId: string,
  recordId: string
): Promise<CadetLinkingCompareResult> {
  const headers = await getServerAuthHeaders();
  const res = await apiFetch(
    `/api/admin/cadet-linking/compare/${encodeURIComponent(userId)}/${encodeURIComponent(recordId)}`,
    { headers, credentials: "include" }
  );
  return parseApiJson<CadetLinkingCompareResult>(
    res,
    "Failed to compare Cadet account and historical record."
  );
}

export async function linkCadetAccountToHistoricalRecord(params: {
  userId: string;
  recordId: string;
  adminRemarks?: string;
  allowReassign?: boolean;
}) {
  const headers = await getServerAuthHeaders({ "Content-Type": "application/json" });
  const res = await apiFetch("/api/admin/cadet-linking/link", {
    method: "POST",
    headers,
    credentials: "include",
    body: JSON.stringify(params),
  });
  const data = await parseApiJson<{
    success: boolean;
    user: any;
    userProfile: any;
    cadetProfile: any;
    historicalRecord: CentralCadetRecord;
    publicVerification: any;
    profileLink: any;
  }>(res, "Failed to link historical cadet record.");

  if (hasLiveFirebaseUser()) {
    try {
      const batch = writeBatch(db);
      if (data.user?.uid) {
        batch.set(doc(db, "users", data.user.uid), cleanFirestoreData(data.user), { merge: true });
      }
      if (data.userProfile?.uid) {
        batch.set(doc(db, "user_profiles", data.userProfile.uid), cleanFirestoreData(data.userProfile), { merge: true });
      }
      if (data.cadetProfile?.userId) {
        batch.set(doc(db, "cadet_profiles", data.cadetProfile.userId), cleanFirestoreData(data.cadetProfile), { merge: true });
      }
      if (data.historicalRecord?.internalRecordId) {
        batch.set(
          doc(db, "central_cadet_records", data.historicalRecord.internalRecordId),
          cleanFirestoreData(data.historicalRecord),
          { merge: true }
        );
      }
      if (data.profileLink?.id) {
        batch.set(
          doc(db, "cadet_profile_links", data.profileLink.id),
          cleanFirestoreData(data.profileLink),
          { merge: true }
        );
      }
      if (data.publicVerification?.cadetNumber) {
        batch.set(
          doc(db, "public_cadet_verifications", sanitizeDocKey(data.publicVerification.cadetNumber)),
          cleanFirestoreData(data.publicVerification),
          { merge: true }
        );
      }
      const notifId = makeId("ntf");
      batch.set(doc(db, "notifications", notifId), {
        id: notifId,
        ownerUid: params.userId,
        targetId: params.userId,
        title: "Cadet Account Linked & Verified",
        message: `Your account has been officially verified and linked to Cadet Number ${data.historicalRecord.cadetNumber}.`,
        type: "Announcement",
        timestamp: Timestamp.now(),
      });
      await batch.commit();
    } catch {
      // Server store already persisted cleanly; Firestore mirror can be non-blocking if permissions differ
    }
  }

  return data;
}

export async function syncCadetProfileWithCentralDatabase(params: {
  userId: string;
  recordId: string;
  confirmSync: boolean;
  allowReassign?: boolean;
  adminRemarks?: string;
}) {
  const headers = await getServerAuthHeaders({ "Content-Type": "application/json" });
  const res = await apiFetch("/api/admin/cadet-linking/sync", {
    method: "POST",
    headers,
    credentials: "include",
    body: JSON.stringify(params),
  });
  const data = await parseApiJson<{
    success: boolean;
    user: any;
    userProfile: any;
    cadetProfile: any;
    historicalRecord: CentralCadetRecord;
    publicVerification: any;
    profileLink: any;
  }>(res, "Failed to synchronize cadet profile with Central Cadet Database.");

  if (hasLiveFirebaseUser()) {
    try {
      const batch = writeBatch(db);
      if (data.user?.uid) {
        batch.set(doc(db, "users", data.user.uid), cleanFirestoreData(data.user), { merge: true });
      }
      if (data.userProfile?.uid) {
        batch.set(doc(db, "user_profiles", data.userProfile.uid), cleanFirestoreData(data.userProfile), { merge: true });
      }
      if (data.cadetProfile?.userId) {
        batch.set(doc(db, "cadet_profiles", data.cadetProfile.userId), cleanFirestoreData(data.cadetProfile), { merge: true });
      }
      if (data.historicalRecord?.internalRecordId) {
        batch.set(
          doc(db, "central_cadet_records", data.historicalRecord.internalRecordId),
          cleanFirestoreData(data.historicalRecord),
          { merge: true }
        );
      }
      if (data.profileLink?.id) {
        batch.set(
          doc(db, "cadet_profile_links", data.profileLink.id),
          cleanFirestoreData(data.profileLink),
          { merge: true }
        );
      }
      if (data.publicVerification?.cadetNumber) {
        batch.set(
          doc(db, "public_cadet_verifications", sanitizeDocKey(data.publicVerification.cadetNumber)),
          cleanFirestoreData(data.publicVerification),
          { merge: true }
        );
      }
      const notifId = makeId("ntf");
      batch.set(doc(db, "notifications", notifId), {
        id: notifId,
        ownerUid: params.userId,
        targetId: params.userId,
        title: "Cadet Profile Synchronized",
        message: `Your profile has been synchronized with Central BNCC Cadet Record ${data.historicalRecord.cadetNumber}.`,
        type: "Announcement",
        timestamp: Timestamp.now(),
      });
      await batch.commit();
    } catch {
      // Non-blocking Firestore mirror
    }
  }

  return data;
}

export async function unlinkCadetAccount(params: {
  userId: string;
  recordId?: string;
  reason: string;
}) {
  const headers = await getServerAuthHeaders({ "Content-Type": "application/json" });
  const res = await apiFetch("/api/admin/cadet-linking/unlink", {
    method: "POST",
    headers,
    credentials: "include",
    body: JSON.stringify(params),
  });
  const data = await parseApiJson<{
    success: boolean;
    user: any;
    centralRecord: CentralCadetRecord | null;
    revokedLinksCount: number;
    removedCadetNumber: string | null;
  }>(res, "Failed to unlink Cadet record.");

  if (hasLiveFirebaseUser()) {
    try {
      const batch = writeBatch(db);
      if (data.user?.uid) {
        batch.set(doc(db, "users", data.user.uid), cleanFirestoreData(data.user), { merge: true });
      }
      if (data.centralRecord?.internalRecordId) {
        batch.set(
          doc(db, "central_cadet_records", data.centralRecord.internalRecordId),
          cleanFirestoreData(data.centralRecord),
          { merge: true }
        );
      }
      const notifId = makeId("ntf");
      batch.set(doc(db, "notifications", notifId), {
        id: notifId,
        ownerUid: params.userId,
        targetId: params.userId,
        title: "Cadet Record Link Removed",
        message: `Your account has been unlinked from Cadet Number ${data.removedCadetNumber || "record"}. Reason: ${params.reason}`,
        type: "Alert",
        timestamp: Timestamp.now(),
      });
      await batch.commit();
    } catch {
      // Non-blocking Firestore mirror
    }
  }

  return data;
}

export async function fetchCadetLinkingHistory(
  q: string = ""
): Promise<{ history: CadetLinkingHistoryEntry[] }> {
  const headers = await getServerAuthHeaders();
  const params = new URLSearchParams();
  if (q.trim()) params.set("q", q.trim());

  const res = await apiFetch(`/api/admin/cadet-linking/history?${params.toString()}`, {
    headers,
    credentials: "include",
  });
  return parseApiJson<{ history: CadetLinkingHistoryEntry[] }>(
    res,
    "Failed to load Cadet linking history."
  );
}

export async function updateCadetLinkingStatus(params: {
  userId: string;
  linkingStatus: "Unlinked" | "Under Review" | "Rejected" | "Additional Information Required";
  adminRemarks?: string;
}) {
  const headers = await getServerAuthHeaders({ "Content-Type": "application/json" });
  const res = await apiFetch(`/api/admin/cadet-linking/status/${encodeURIComponent(params.userId)}`, {
    method: "PATCH",
    headers,
    credentials: "include",
    body: JSON.stringify({
      linkingStatus: params.linkingStatus,
      adminRemarks: params.adminRemarks || "",
    }),
  });
  const data = await parseApiJson<{ success: boolean; user: any }>(
    res,
    "Failed to update Cadet linking status."
  );

  if (hasLiveFirebaseUser()) {
    try {
      const batch = writeBatch(db);
      batch.set(
        doc(db, "users", params.userId),
        cleanFirestoreData({
          linkingStatus: params.linkingStatus,
          linkingRemarks: params.adminRemarks || "",
          updatedAt: new Date().toISOString(),
        }),
        { merge: true }
      );
      const notifId = makeId("ntf");
      batch.set(doc(db, "notifications", notifId), {
        id: notifId,
        ownerUid: params.userId,
        targetId: params.userId,
        title: `Verification Status: ${params.linkingStatus}`,
        message: params.adminRemarks
          ? `Cadet linking status updated to ${params.linkingStatus}. Remarks: ${params.adminRemarks}`
          : `Cadet linking status updated to ${params.linkingStatus}.`,
        type: "Alert",
        timestamp: Timestamp.now(),
      });
      await batch.commit();
    } catch {
      // Non-blocking Firestore mirror
    }
  }

  return data;
}

export async function submitCadetLinkingClarification(payload: {
  additionalInfoResponse: string;
  fatherName?: string;
  motherName?: string;
  dob?: string;
  phone?: string;
  institution?: string;
}) {
  const headers = await getServerAuthHeaders({ "Content-Type": "application/json" });
  const res = await apiFetch("/api/cadet-system/my-linking/respond", {
    method: "POST",
    headers,
    credentials: "include",
    body: JSON.stringify(payload),
  });
  const data = await parseApiJson<{ success: boolean; user: any }>(
    res,
    "Failed to send verification response."
  );

  if (hasLiveFirebaseUser() && data.user?.uid) {
    try {
      await updateDoc(
        doc(db, "users", data.user.uid),
        cleanFirestoreData({
          additionalInfoResponse: data.user.additionalInfoResponse,
          fatherName: data.user.fatherName || "",
          motherName: data.user.motherName || "",
          dob: data.user.dob || "",
          phone: data.user.phone || "",
          institution: data.user.institution || "",
          linkingStatus: data.user.linkingStatus,
          updatedAt: data.user.updatedAt || new Date().toISOString(),
        })
      );
    } catch {
      // Non-blocking
    }
  }

  return data;
}

// =========================================================================
// CADET PROFILE CORRECTION REQUESTS + ADMIN REVIEW
// =========================================================================

export async function fetchMyProfileCorrectionRequests(): Promise<{
  requests: ProfileCorrectionRequest[];
  currentFields: Record<string, string>;
}> {
  const headers = await getServerAuthHeaders();
  const res = await apiFetch("/api/cadet-system/correction-requests/my", {
    headers,
    credentials: "include",
  });
  return parseApiJson<{ requests: ProfileCorrectionRequest[]; currentFields: Record<string, string> }>(
    res,
    "Failed to load profile correction requests."
  );
}

export async function uploadCorrectionSupportingDoc(file: File): Promise<ProfileCorrectionDocument> {
  const allowed = ["application/pdf", "image/jpeg", "image/png", "image/webp"];
  if (!allowed.includes(file.type)) {
    throw new Error("Only PDF, JPG, PNG, and WEBP files are supported.");
  }
  if (file.size > 350 * 1024) {
    throw new Error("Supporting file must be 350 KB or smaller.");
  }

  const dataBase64 = await new Promise<string>((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => {
      if (typeof reader.result === "string") resolve(reader.result);
      else reject(new Error("Could not read file."));
    };
    reader.onerror = () => reject(new Error("Could not read file."));
    reader.readAsDataURL(file);
  });

  const headers = await getServerAuthHeaders({ "Content-Type": "application/json" });
  const res = await apiFetch("/api/cadet-system/correction-requests/upload-doc", {
    method: "POST",
    headers,
    credentials: "include",
    body: JSON.stringify({
      fileName: file.name,
      mimeType: file.type,
      dataBase64,
    }),
  });
  const data = await parseApiJson<{ success: boolean; document: ProfileCorrectionDocument }>(
    res,
    "Supporting document upload failed."
  );
  return data.document;
}

export async function submitProfileCorrectionRequest(payload: {
  fieldName: string;
  requestedValue: string;
  reason: string;
  supportingDocuments?: ProfileCorrectionDocument[];
}): Promise<ProfileCorrectionRequest> {
  const headers = await getServerAuthHeaders({ "Content-Type": "application/json" });
  const res = await apiFetch("/api/cadet-system/correction-requests", {
    method: "POST",
    headers,
    credentials: "include",
    body: JSON.stringify(payload),
  });
  const data = await parseApiJson<{ success: boolean; request: ProfileCorrectionRequest }>(
    res,
    "Failed to submit profile correction request."
  );

  if (hasLiveFirebaseUser() && data.request?.id) {
    try {
      await setDoc(
        doc(db, "profile_update_requests", data.request.id),
        cleanFirestoreData(data.request),
        { merge: true }
      );
    } catch {
      // Non-blocking mirror
    }
  }

  return data.request;
}

export async function respondToProfileCorrectionInfoRequest(
  requestId: string,
  cadetResponseNote: string,
  supportingDocuments?: ProfileCorrectionDocument[]
): Promise<ProfileCorrectionRequest> {
  const headers = await getServerAuthHeaders({ "Content-Type": "application/json" });
  const res = await apiFetch(
    `/api/cadet-system/correction-requests/respond/${encodeURIComponent(requestId)}`,
    {
      method: "POST",
      headers,
      credentials: "include",
      body: JSON.stringify({ cadetResponseNote, supportingDocuments }),
    }
  );
  const data = await parseApiJson<{ success: boolean; request: ProfileCorrectionRequest }>(
    res,
    "Failed to submit additional information response."
  );

  if (hasLiveFirebaseUser() && data.request?.id) {
    try {
      await setDoc(
        doc(db, "profile_update_requests", data.request.id),
        cleanFirestoreData(data.request),
        { merge: true }
      );
    } catch {
      // Non-blocking mirror
    }
  }

  return data.request;
}

export async function fetchAdminProfileCorrectionRequests(
  statusFilter: string = "ALL",
  q: string = ""
): Promise<{
  requests: ProfileCorrectionRequest[];
  counts: CorrectionRequestCounts;
  auditLogs: ProfileAuditLogEntry[];
}> {
  const headers = await getServerAuthHeaders();
  const params = new URLSearchParams();
  if (statusFilter) params.set("status", statusFilter);
  if (q.trim()) params.set("q", q.trim());

  const res = await apiFetch(`/api/admin/correction-requests?${params.toString()}`, {
    headers,
    credentials: "include",
  });
  return parseApiJson<{
    requests: ProfileCorrectionRequest[];
    counts: CorrectionRequestCounts;
    auditLogs: ProfileAuditLogEntry[];
  }>(res, "Failed to load profile update requests.");
}

export async function reviewProfileCorrectionRequest(params: {
  requestId: string;
  action: "approve" | "edit_and_approve" | "reject" | "request_info";
  editedValue?: string;
  adminRemarks?: string;
  additionalInfoMessage?: string;
  confirmSensitiveChange?: boolean;
}) {
  const headers = await getServerAuthHeaders({ "Content-Type": "application/json" });
  const res = await apiFetch(
    `/api/admin/correction-requests/${encodeURIComponent(params.requestId)}`,
    {
      method: "PATCH",
      headers,
      credentials: "include",
      body: JSON.stringify({
        action: params.action,
        editedValue: params.editedValue || "",
        adminRemarks: params.adminRemarks || "",
        additionalInfoMessage: params.additionalInfoMessage || "",
        confirmSensitiveChange: Boolean(params.confirmSensitiveChange),
      }),
    }
  );
  const data = await parseApiJson<{
    success: boolean;
    request: ProfileCorrectionRequest;
    auditEntry?: ProfileAuditLogEntry;
    synced?: {
      updatedRecord?: any;
      updatedCadetProfile?: any;
      updatedUserProfile?: any;
      updatedUser?: any;
    };
  }>(res, "Failed to process profile correction request.");

  if (hasLiveFirebaseUser()) {
    try {
      const batch = writeBatch(db);
      if (data.request?.id) {
        batch.set(
          doc(db, "profile_update_requests", data.request.id),
          cleanFirestoreData(data.request),
          { merge: true }
        );
      }
      if (data.auditEntry?.id) {
        batch.set(
          doc(db, "profile_audit_logs", data.auditEntry.id),
          cleanFirestoreData(data.auditEntry),
          { merge: true }
        );
      }
      if (data.synced?.updatedRecord?.internalRecordId) {
        batch.set(
          doc(db, "central_cadet_records", data.synced.updatedRecord.internalRecordId),
          cleanFirestoreData(data.synced.updatedRecord),
          { merge: true }
        );
      }
      if (data.synced?.updatedCadetProfile?.userId) {
        batch.set(
          doc(db, "cadet_profiles", data.synced.updatedCadetProfile.userId),
          cleanFirestoreData(data.synced.updatedCadetProfile),
          { merge: true }
        );
      }
      if (data.synced?.updatedUserProfile?.uid) {
        batch.set(
          doc(db, "user_profiles", data.synced.updatedUserProfile.uid),
          cleanFirestoreData(data.synced.updatedUserProfile),
          { merge: true }
        );
      }
      if (data.synced?.updatedUser?.uid) {
        batch.set(
          doc(db, "users", data.synced.updatedUser.uid),
          cleanFirestoreData(data.synced.updatedUser),
          { merge: true }
        );
      }
      const notifId = makeId("ntf");
      const statusLabel: ProfileCorrectionRequestStatus = data.request.status;
      batch.set(doc(db, "notifications", notifId), {
        id: notifId,
        ownerUid: data.request.userId,
        targetId: data.request.userId,
        title: `Profile Correction: ${statusLabel} (${data.request.requestId})`,
        message:
          statusLabel === "Approved"
            ? `Your correction for "${data.request.fieldLabel}" was approved and updated to "${data.request.approvedValue || data.request.requestedValue}".`
            : `Your correction request (${data.request.requestId}) for "${data.request.fieldLabel}" is now ${statusLabel}. ${data.request.adminRemarks || ""}`.trim(),
        type: statusLabel === "Approved" ? "Announcement" : "Alert",
        timestamp: Timestamp.now(),
      });
      await batch.commit();
    } catch {
      // Non-blocking Firestore mirror
    }
  }

  return data;
}
