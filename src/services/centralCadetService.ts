import {
  auth,
  db,
  doc,
  setDoc,
  updateDoc,
} from "../firebase";
import { apiFetch } from "../lib/api";
import { getServerAuthHeaders } from "../lib/auth";
import {
  CadetClaimRequest,
  CadetImportConflict,
  CadetImportLog,
  CadetRecordHistoryEntry,
  CentralCadetOverviewStats,
  CentralCadetRecord,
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

export async function submitCadetRecordClaim(params: {
  cadetRecordId: string;
  claimType: "existing_cadet" | "ex_cadet";
  searchMethod: "cadet_number" | "ex_cadet_number" | "full_name";
  submittedFullName: string;
  verificationDetails: ClaimVerificationDetails;
}): Promise<CadetClaimRequest> {
  const headers = await getServerAuthHeaders({ "Content-Type": "application/json" });
  const res = await apiFetch("/api/central-cadets/claims", {
    method: "POST",
    headers,
    credentials: "include",
    body: JSON.stringify(params),
  });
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
  const headers = await getServerAuthHeaders();
  const res = await apiFetch("/api/central-cadets/my-claim", {
    headers,
    credentials: "include",
  });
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
  const headers = await getServerAuthHeaders({ "Content-Type": "application/json" });
  const res = await apiFetch(`/api/central-cadets/my-claim/${encodeURIComponent(claimId)}/respond`, {
    method: "POST",
    headers,
    credentials: "include",
    body: JSON.stringify(payload),
  });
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
  const headers = await getServerAuthHeaders({ "Content-Type": "application/json" });
  const res = await apiFetch("/api/central-cadets/my-profile/updates", {
    method: "POST",
    headers,
    credentials: "include",
    body: JSON.stringify(updates),
  });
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
  const headers = await getServerAuthHeaders();
  const res = await apiFetch("/api/admin/central-cadets/overview", {
    headers,
    credentials: "include",
  });
  const data = await res.json().catch(() => ({}));
  if (!res.ok) throw new Error(data?.error || "Failed to load Central Cadet Database overview.");
  return data;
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

  const headers = await getServerAuthHeaders();
  const res = await apiFetch(`/api/admin/central-cadets?${params.toString()}`, {
    headers,
    credentials: "include",
  });
  const data = await res.json().catch(() => ({}));
  if (!res.ok) throw new Error(data?.error || "Failed to load Central Cadet records.");
  return data;
}

export async function adminFetchCentralCadetDetail(recordId: string): Promise<{
  record: CentralCadetRecord;
  claims: CadetClaimRequest[];
  history: CadetRecordHistoryEntry[];
}> {
  const headers = await getServerAuthHeaders();
  const res = await apiFetch(`/api/admin/central-cadets/${encodeURIComponent(recordId)}`, {
    headers,
    credentials: "include",
  });
  const data = await res.json().catch(() => ({}));
  if (!res.ok) throw new Error(data?.error || "Failed to load cadet detail.");
  return data;
}

export async function adminCreateCentralCadet(
  payload: Partial<CentralCadetRecord>
): Promise<CentralCadetRecord> {
  const headers = await getServerAuthHeaders({ "Content-Type": "application/json" });
  const res = await apiFetch("/api/admin/central-cadets", {
    method: "POST",
    headers,
    credentials: "include",
    body: JSON.stringify(payload),
  });
  const data = await res.json().catch(() => ({}));
  if (!res.ok || !data?.record) {
    throw new Error(data?.error || "Failed to add Central Cadet record.");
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
  const headers = await getServerAuthHeaders({ "Content-Type": "application/json" });
  const res = await apiFetch(`/api/admin/central-cadets/${encodeURIComponent(recordId)}`, {
    method: "PATCH",
    headers,
    credentials: "include",
    body: JSON.stringify(updates),
  });
  const data = await res.json().catch(() => ({}));
  if (!res.ok || !data?.record) {
    throw new Error(data?.error || "Failed to update Central Cadet record.");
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
  const headers = await getServerAuthHeaders({ "Content-Type": "application/json" });
  const res = await apiFetch("/api/admin/central-cadets/import/preview", {
    method: "POST",
    headers,
    credentials: "include",
    body: JSON.stringify({ records }),
  });
  const data = await res.json().catch(() => ({}));
  if (!res.ok) throw new Error(data?.error || "Import preview failed.");
  return data;
}

export async function adminCommitCentralImport(params: {
  records: CentralCadetRecord[];
  sourceType: CentralCadetRecord["dataSource"];
  fileName: string;
}): Promise<{ importLog: CadetImportLog; stats: CentralCadetOverviewStats }> {
  const headers = await getServerAuthHeaders({ "Content-Type": "application/json" });
  const res = await apiFetch("/api/admin/central-cadets/import/commit", {
    method: "POST",
    headers,
    credentials: "include",
    body: JSON.stringify(params),
  });
  const data = await res.json().catch(() => ({}));
  if (!res.ok) throw new Error(data?.error || "Import commit failed.");
  if (hasLiveFirebaseUser() && data?.importLog) {
    await setDoc(doc(db, "cadet_import_logs", data.importLog.id), data.importLog, {
      merge: true,
    }).catch(() => {});
  }
  return data;
}

export async function adminFetchCentralClaims(status?: string): Promise<{
  claims: Array<CadetClaimRequest & { historicalRecord: CentralCadetRecord | null }>;
  stats: CentralCadetOverviewStats;
}> {
  const qs = status ? `?status=${encodeURIComponent(status)}` : "";
  const headers = await getServerAuthHeaders();
  const res = await apiFetch(`/api/admin/central-cadets/claims${qs}`, {
    headers,
    credentials: "include",
  });
  const data = await res.json().catch(() => ({}));
  if (!res.ok) throw new Error(data?.error || "Failed to load claim requests.");
  return data;
}

export async function adminReviewClaimRequest(
  claimId: string,
  payload: {
    action: "approve" | "reject" | "request_info" | "manual_verification";
    adminNotes?: string;
    infoRequestMessage?: string;
  }
): Promise<{
  claim: CadetClaimRequest;
  record?: CentralCadetRecord;
  cadetProfile?: any;
  publicVerification?: any;
}> {
  const headers = await getServerAuthHeaders({ "Content-Type": "application/json" });
  const res = await apiFetch(`/api/admin/central-cadets/claims/${encodeURIComponent(claimId)}`, {
    method: "PATCH",
    headers,
    credentials: "include",
    body: JSON.stringify(payload),
  });
  const data = await res.json().catch(() => ({}));
  if (!res.ok) throw new Error(data?.error || "Failed to review claim request.");

  // Mirror approved link into Firestore collections when Admin is signed in via Firebase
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
    if (data.cadetProfile) {
      await setDoc(doc(db, "cadet_profiles", data.cadetProfile.userId), data.cadetProfile, {
        merge: true,
      }).catch(() => {});
      await updateDoc(doc(db, "users", data.cadetProfile.userId), {
        cadetStatus: data.cadetProfile.cadetStatus,
        cadetProfileId: data.cadetProfile.id,
        cadetNumber: data.cadetProfile.cadetNumber,
        role: data.cadetProfile.cadetStatus === "Active Cadet" ? "cadet" : "user",
        updatedAt: new Date().toISOString(),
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

export async function adminReviewUserProfileCompletion(
  recordId: string,
  decision: "approve" | "reject",
  reviewNote?: string
): Promise<CentralCadetRecord> {
  const headers = await getServerAuthHeaders({ "Content-Type": "application/json" });
  const res = await apiFetch(
    `/api/admin/central-cadets/${encodeURIComponent(recordId)}/user-updates`,
    {
      method: "PATCH",
      headers,
      credentials: "include",
      body: JSON.stringify({ decision, reviewNote }),
    }
  );
  const data = await res.json().catch(() => ({}));
  if (!res.ok || !data?.record) {
    throw new Error(data?.error || "Failed to review user updates.");
  }
  return data.record as CentralCadetRecord;
}
