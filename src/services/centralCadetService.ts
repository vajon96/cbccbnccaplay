import {
  auth,
  db,
  doc,
  setDoc,
  updateDoc,
} from "../firebase";
import { apiFetch } from "../lib/api";
import {
  getServerAuthHeaders,
  getSession,
  setServerAuthToken,
  syncServerSession,
} from "../lib/auth";
import {
  CadetClaimRequest,
  CadetImportConflict,
  CadetImportLog,
  CadetPhotoHistoryEntry,
  CadetProfileLink,
  CadetRecordHistoryEntry,
  CentralCadetOverviewStats,
  CentralCadetRecord,
  ClaimAccountSnapshot,
  ClaimVerificationDetails,
  MaskedCadetSearchResult,
} from "../types/centralCadet";

function hasLiveFirebaseUser(): boolean {
  return Boolean(auth.currentUser && !auth.currentUser.isAnonymous);
}

function sanitizeDocKey(input: string): string {
  return String(input || "")
    .trim()
    .toUpperCase()
    .replace(/[^A-Z0-9_.:-]/g, "-");
}

async function tryRecoverServerSession(): Promise<boolean> {
  try {
    if (auth.currentUser) {
      const idToken = await auth.currentUser.getIdToken(true).catch(() => null);
      if (idToken) {
        const localSess = getSession();
        if (localSess && localSess.uid === auth.currentUser.uid) {
          const synced = await syncServerSession(localSess, idToken);
          if (synced) return true;
        }
        const fbRes = await apiFetch("/api/auth/firebase", {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          credentials: "include",
          body: JSON.stringify({ idToken }),
        }).catch(() => null);
        if (fbRes?.ok) {
          const fbData = await fbRes.json().catch(() => null);
          if (fbData?.token) {
            setServerAuthToken(fbData.token);
            return true;
          }
        }
      }
    } else {
      const sessRes = await apiFetch("/api/auth/session", { credentials: "include" }).catch(() => null);
      if (sessRes?.ok) {
        const sessData = await sessRes.json().catch(() => null);
        if (sessData?.authenticated && sessData?.token) {
          setServerAuthToken(sessData.token);
          return true;
        }
      }
    }
  } catch {
    // Recovery failed
  }
  return false;
}

async function centralApiFetchWithRecovery(
  path: string,
  init: RequestInit = {},
  extraHeaders?: Record<string, string>
): Promise<Response> {
  let headers = await getServerAuthHeaders(extraHeaders);
  let res = await apiFetch(path, {
    ...init,
    headers,
    credentials: "include",
  });

  if (res.status === 401 || res.status === 403) {
    const recovered = await tryRecoverServerSession();
    if (recovered) {
      headers = await getServerAuthHeaders(extraHeaders);
      res = await apiFetch(path, {
        ...init,
        headers,
        credentials: "include",
      });
    }
  }

  return res;
}

export class CentralCadetApiError extends Error {
  status: number;
  code?: string;
  constructor(message: string, status: number, code?: string) {
    super(message);
    this.name = "CentralCadetApiError";
    this.status = status;
    this.code = code;
  }
}

async function parseCentralResponseJson(res: Response, fallbackMessage: string): Promise<any> {
  const data = await res.json().catch(() => ({}));
  if (!res.ok) {
    const msg =
      res.status === 401
        ? "Admin server session expired or unverified. Please re-verify your admin password or log in again."
        : res.status === 403
        ? data?.error || "Insufficient admin permissions for Central Cadet Database."
        : data?.error || fallbackMessage;
    throw new CentralCadetApiError(msg, res.status, data?.code);
  }
  return data;
}

export async function searchCentralCadetsMasked(params: {
  query: string;
  searchBy?: "auto" | "cadet_number" | "ex_cadet_number" | "full_name";
  batch?: string;
  accountType?: "existing_cadet" | "ex_cadet";
  verification?: ClaimVerificationDetails;
}): Promise<{
  results: MaskedCadetSearchResult[];
  totalMatches: number;
  ambiguousMultiple: boolean;
}> {
  const res = await apiFetch("/api/central-cadets/search", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    credentials: "include",
    body: JSON.stringify(params),
  });
  const data = await res.json().catch(() => ({}));
  if (!res.ok) {
    throw new Error(data?.error || "Search failed. Please try again.");
  }
  return {
    results: Array.isArray(data.results) ? data.results : [],
    totalMatches: Number(data.totalMatches || 0),
    ambiguousMultiple: Boolean(data.ambiguousMultiple),
  };
}

export async function uploadClaimVerificationPhoto(payload: {
  fileName: string;
  mimeType: string;
  dataBase64: string;
}): Promise<{
  photoUrl: string;
  storageReference: string;
  fileName: string;
  sizeBytes: number;
  mimeType: string;
}> {
  const res = await centralApiFetchWithRecovery(
    "/api/central-cadets/claims/upload-photo",
    {
      method: "POST",
      body: JSON.stringify(payload),
    },
    { "Content-Type": "application/json" }
  );
  return parseCentralResponseJson(res, "Failed to upload claim verification photo.");
}

export async function submitCadetRecordClaim(params: {
  cadetRecordId: string;
  claimType: "existing_cadet" | "ex_cadet";
  searchMethod: "cadet_number" | "ex_cadet_number" | "full_name";
  submittedFullName: string;
  verificationDetails: ClaimVerificationDetails;
}): Promise<CadetClaimRequest> {
  const res = await centralApiFetchWithRecovery(
    "/api/central-cadets/claims",
    {
      method: "POST",
      body: JSON.stringify(params),
    },
    { "Content-Type": "application/json" }
  );
  const data = await res.json().catch(() => ({}));
  if (!res.ok || !data?.claim) {
    throw new Error(data?.error || "Failed to submit claim request.");
  }
  const claim = data.claim as CadetClaimRequest;

  if (hasLiveFirebaseUser()) {
    await setDoc(doc(db, "cadet_claim_requests", claim.id), claim, { merge: true }).catch(() => {});
  }

  return claim;
}

export async function getMyClaimStatus(): Promise<{
  claims: CadetClaimRequest[];
  claimedRecord: CentralCadetRecord | null;
}> {
  const res = await centralApiFetchWithRecovery("/api/central-cadets/my-claim");
  const data = await res.json().catch(() => ({}));
  if (!res.ok) {
    return { claims: [], claimedRecord: null };
  }
  return {
    claims: Array.isArray(data.claims) ? data.claims : [],
    claimedRecord: data.claimedRecord || null,
  };
}

export async function respondToClaimInfoRequest(
  claimId: string,
  payload: {
    additionalInfoResponse: string;
    fatherName?: string;
    motherName?: string;
    dateOfBirth?: string;
  }
): Promise<CadetClaimRequest> {
  const res = await centralApiFetchWithRecovery(
    `/api/central-cadets/my-claim/${encodeURIComponent(claimId)}/respond`,
    {
      method: "POST",
      body: JSON.stringify(payload),
    },
    { "Content-Type": "application/json" }
  );
  const data = await res.json().catch(() => ({}));
  if (!res.ok || !data?.claim) {
    throw new Error(data?.error || "Failed to submit requested verification info.");
  }
  if (hasLiveFirebaseUser()) {
    await updateDoc(doc(db, "cadet_claim_requests", claimId), {
      verificationDetails: data.claim.verificationDetails,
      status: data.claim.status,
      updatedAt: data.claim.updatedAt,
      history: data.claim.history,
    }).catch(() => {});
  }
  return data.claim as CadetClaimRequest;
}

export async function submitClaimedProfileCompletionUpdates(
  updates: Record<string, string>
): Promise<CentralCadetRecord> {
  const res = await centralApiFetchWithRecovery(
    "/api/central-cadets/my-profile/updates",
    {
      method: "POST",
      body: JSON.stringify(updates),
    },
    { "Content-Type": "application/json" }
  );
  const data = await res.json().catch(() => ({}));
  if (!res.ok || !data?.record) {
    throw new Error(data?.error || "Failed to submit profile updates.");
  }
  return data.record as CentralCadetRecord;
}

// =========================================================================
// ADMIN CENTRAL CADET DATABASE SERVICE FUNCTIONS
// =========================================================================

export async function adminFetchCentralOverview(): Promise<{
  stats: CentralCadetOverviewStats;
  importLogs: CadetImportLog[];
  backups: Array<{ id: string; createdAt: string; createdBy: string; reason: string; recordCount: number }>;
}> {
  const res = await centralApiFetchWithRecovery("/api/admin/central-cadets/overview");
  return parseCentralResponseJson(res, "Failed to load Central Cadet Database overview.");
}

export async function adminFetchCentralCadets(filters?: {
  q?: string;
  batch?: string;
  wing?: string;
  rank?: string;
  status?: string;
  claimStatus?: string;
  missingOnly?: boolean;
  duplicatesOnly?: boolean;
}): Promise<{ records: CentralCadetRecord[]; stats: CentralCadetOverviewStats }> {
  const params = new URLSearchParams();
  if (filters?.q) params.set("q", filters.q);
  if (filters?.batch) params.set("batch", filters.batch);
  if (filters?.wing) params.set("wing", filters.wing);
  if (filters?.rank) params.set("rank", filters.rank);
  if (filters?.status) params.set("status", filters.status);
  if (filters?.claimStatus) params.set("claimStatus", filters.claimStatus);
  if (filters?.missingOnly) params.set("missingOnly", "true");
  if (filters?.duplicatesOnly) params.set("duplicatesOnly", "true");

  const res = await centralApiFetchWithRecovery(`/api/admin/central-cadets?${params.toString()}`);
  return parseCentralResponseJson(res, "Failed to load Central Cadet records.");
}

export async function adminFetchCentralCadetDetail(recordId: string): Promise<{
  record: CentralCadetRecord;
  claims: CadetClaimRequest[];
  history: CadetRecordHistoryEntry[];
  profileLink?: CadetProfileLink | null;
  photoHistory?: CadetPhotoHistoryEntry[];
  linkedUser?: any;
  linkedUserProfile?: any;
  linkedCadetProfile?: any;
}> {
  const res = await centralApiFetchWithRecovery(
    `/api/admin/central-cadets/${encodeURIComponent(recordId)}`
  );
  return parseCentralResponseJson(res, "Failed to load cadet detail.");
}

export async function adminCreateCentralCadet(
  payload: Partial<CentralCadetRecord>
): Promise<CentralCadetRecord> {
  const res = await centralApiFetchWithRecovery(
    "/api/admin/central-cadets",
    {
      method: "POST",
      body: JSON.stringify(payload),
    },
    { "Content-Type": "application/json" }
  );
  const data = await parseCentralResponseJson(res, "Failed to add Central Cadet record.");
  if (!data?.record) {
    throw new Error("Failed to add Central Cadet record.");
  }
  const rec = data.record as CentralCadetRecord;
  if (hasLiveFirebaseUser()) {
    await setDoc(doc(db, "central_cadet_records", rec.internalRecordId), rec, { merge: true }).catch(
      () => {}
    );
  }
  return rec;
}

export async function adminUpdateCentralCadet(
  recordId: string,
  updates: Partial<CentralCadetRecord> & { editReason?: string }
): Promise<CentralCadetRecord> {
  const res = await centralApiFetchWithRecovery(
    `/api/admin/central-cadets/${encodeURIComponent(recordId)}`,
    {
      method: "PATCH",
      body: JSON.stringify(updates),
    },
    { "Content-Type": "application/json" }
  );
  const data = await parseCentralResponseJson(res, "Failed to update Central Cadet record.");
  if (!data?.record) {
    throw new Error("Failed to update Central Cadet record.");
  }
  const rec = data.record as CentralCadetRecord;
  if (hasLiveFirebaseUser()) {
    await setDoc(doc(db, "central_cadet_records", rec.internalRecordId), rec, { merge: true }).catch(
      () => {}
    );
  }
  return rec;
}

export async function adminPreviewCentralImport(records: CentralCadetRecord[]): Promise<{
  totalRows: number;
  insertableCount: number;
  conflictCount: number;
  newRecordsPreview: CentralCadetRecord[];
  conflicts: CadetImportConflict[];
}> {
  const res = await centralApiFetchWithRecovery(
    "/api/admin/central-cadets/import/preview",
    {
      method: "POST",
      body: JSON.stringify({ records }),
    },
    { "Content-Type": "application/json" }
  );
  return parseCentralResponseJson(res, "Import preview failed.");
}

export async function adminCommitCentralImport(params: {
  records: CentralCadetRecord[];
  sourceType: CentralCadetRecord["dataSource"];
  fileName: string;
}): Promise<{ importLog: CadetImportLog; stats: CentralCadetOverviewStats }> {
  const res = await centralApiFetchWithRecovery(
    "/api/admin/central-cadets/import/commit",
    {
      method: "POST",
      body: JSON.stringify(params),
    },
    { "Content-Type": "application/json" }
  );
  const data = await parseCentralResponseJson(res, "Import commit failed.");
  if (hasLiveFirebaseUser() && data?.importLog) {
    await setDoc(doc(db, "cadet_import_logs", data.importLog.id), data.importLog, {
      merge: true,
    }).catch(() => {});
  }
  return data;
}

export async function adminFetchCentralClaims(status?: string): Promise<{
  claims: Array<
    CadetClaimRequest & {
      historicalRecord: CentralCadetRecord | null;
      accountSnapshot?: ClaimAccountSnapshot;
    }
  >;
  stats: CentralCadetOverviewStats;
}> {
  const qs = status ? `?status=${encodeURIComponent(status)}` : "";
  const res = await centralApiFetchWithRecovery(`/api/admin/central-cadets/claims${qs}`);
  return parseCentralResponseJson(res, "Failed to load claim requests.");
}

export async function adminReviewClaimRequest(
  claimId: string,
  payload: {
    action: "approve" | "reject" | "request_info" | "manual_verification";
    adminNotes?: string;
    infoRequestMessage?: string;
    selectedInitialPhotoSource?: "historical" | "submitted";
  }
): Promise<{
  claim: CadetClaimRequest;
  record?: CentralCadetRecord;
  profileLink?: CadetProfileLink;
  photoHistory?: CadetPhotoHistoryEntry[];
  cadetProfile?: any;
  user?: any;
  userProfile?: any;
  publicVerification?: any;
}> {
  const res = await centralApiFetchWithRecovery(
    `/api/admin/central-cadets/claims/${encodeURIComponent(claimId)}`,
    {
      method: "PATCH",
      body: JSON.stringify(payload),
    },
    { "Content-Type": "application/json" }
  );
  const data = await parseCentralResponseJson(res, "Failed to review claim request.");

  // Mirror approved link & photo metadata into Firestore collections when Admin is signed in via Firebase
  if (hasLiveFirebaseUser()) {
    if (data.claim) {
      await setDoc(doc(db, "cadet_claim_requests", data.claim.id), data.claim, {
        merge: true,
      }).catch(() => {});
    }
    if (data.record) {
      await setDoc(
        doc(db, "central_cadet_records", data.record.internalRecordId),
        data.record,
        { merge: true }
      ).catch(() => {});
    }
    if (data.profileLink) {
      await setDoc(doc(db, "cadet_profile_links", data.profileLink.id), data.profileLink, {
        merge: true,
      }).catch(() => {});
    }
    if (Array.isArray(data.photoHistory)) {
      for (const pEntry of data.photoHistory) {
        if (pEntry?.id) {
          await setDoc(doc(db, "cadet_photo_history", pEntry.id), pEntry, { merge: true }).catch(() => {});
        }
      }
    }
    if (data.cadetProfile) {
      await setDoc(doc(db, "cadet_profiles", data.cadetProfile.userId), data.cadetProfile, {
        merge: true,
      }).catch(() => {});
      await updateDoc(doc(db, "users", data.cadetProfile.userId), {
        cadetStatus: data.cadetProfile.cadetStatus,
        cadetProfileId: data.cadetProfile.id,
        cadetNumber: data.cadetProfile.cadetNumber,
        photoURL: data.cadetProfile.photoUrl || "",
        role: data.cadetProfile.cadetStatus === "Active Cadet" ? "cadet" : "user",
        updatedAt: new Date().toISOString(),
      }).catch(() => {});
    }
    if (data.userProfile) {
      await setDoc(doc(db, "user_profiles", data.userProfile.uid), data.userProfile, {
        merge: true,
      }).catch(() => {});
    }
    if (data.publicVerification) {
      await setDoc(
        doc(db, "public_cadet_verifications", sanitizeDocKey(data.publicVerification.cadetNumber)),
        data.publicVerification,
        { merge: true }
      ).catch(() => {});
    }
  }

  return data;
}

export async function adminFetchPhotoHistory(filters?: {
  q?: string;
  status?: string;
  photoType?: string;
}): Promise<{
  entries: Array<
    CadetPhotoHistoryEntry & {
      cadetName: string;
      batch: string;
      permanentUserId: string;
      originalPhotoUrl: string;
      currentActivePhotoUrl: string;
    }
  >;
  summary: {
    total: number;
    originalCount: number;
    userUploadedCount: number;
    pendingCount: number;
    restoredCount: number;
  };
}> {
  const params = new URLSearchParams();
  if (filters?.q) params.set("q", filters.q);
  if (filters?.status) params.set("status", filters.status);
  if (filters?.photoType) params.set("photoType", filters.photoType);
  const res = await centralApiFetchWithRecovery(
    `/api/admin/central-cadets/photo-history?${params.toString()}`
  );
  return parseCentralResponseJson(res, "Failed to load photograph history.");
}

export async function adminReviewPhotoHistory(
  photoId: string,
  payload: { action: "approve" | "reject" | "restore"; reviewNote?: string }
): Promise<{
  entry: CadetPhotoHistoryEntry;
  record?: CentralCadetRecord | null;
}> {
  const res = await centralApiFetchWithRecovery(
    `/api/admin/central-cadets/photo-history/${encodeURIComponent(photoId)}/review`,
    {
      method: "PATCH",
      body: JSON.stringify(payload),
    },
    { "Content-Type": "application/json" }
  );
  const data = await parseCentralResponseJson(res, "Failed to update photograph status.");
  if (hasLiveFirebaseUser()) {
    if (data?.entry?.id) {
      await setDoc(doc(db, "cadet_photo_history", data.entry.id), data.entry, { merge: true }).catch(
        () => {}
      );
    }
    if (data?.record?.internalRecordId) {
      await setDoc(
        doc(db, "central_cadet_records", data.record.internalRecordId),
        data.record,
        { merge: true }
      ).catch(() => {});
      if (data.record.claimedByUserId && data.record.currentPhotoUrl !== undefined) {
        await updateDoc(doc(db, "cadet_profiles", data.record.claimedByUserId), {
          photoUrl: data.record.currentPhotoUrl || "",
          currentPhotoUrl: data.record.currentPhotoUrl || "",
          updatedAt: new Date().toISOString(),
        }).catch(() => {});
        await updateDoc(doc(db, "users", data.record.claimedByUserId), {
          photoURL: data.record.currentPhotoUrl || "",
          updatedAt: new Date().toISOString(),
        }).catch(() => {});
      }
    }
  }
  return data;
}

export async function adminReviewUserProfileCompletion(
  recordId: string,
  decision: "approve" | "reject",
  reviewNote?: string
): Promise<CentralCadetRecord> {
  const res = await centralApiFetchWithRecovery(
    `/api/admin/central-cadets/${encodeURIComponent(recordId)}/user-updates`,
    {
      method: "PATCH",
      body: JSON.stringify({ decision, reviewNote }),
    },
    { "Content-Type": "application/json" }
  );
  const data = await parseCentralResponseJson(res, "Failed to review user updates.");
  if (!data?.record) {
    throw new Error("Failed to review user updates.");
  }
  return data.record as CentralCadetRecord;
}
