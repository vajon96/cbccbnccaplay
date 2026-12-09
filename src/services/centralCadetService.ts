import {
  auth,
  db,
  doc,
  getDoc,
  getDocs,
  setDoc,
  updateDoc,
  deleteDoc,
  writeBatch,
  collection,
  query,
  where,
} from "../firebase";
import { apiFetch, isJsonResponse } from "../lib/api";
import { PUBLIC_CENTRAL_CADET_REGISTRY, PublicCentralCadetEntry } from "../data/publicCadetRegistry";
import {
  loadLocalCadetStore,
  saveLocalSnapshotFromSync,
  searchLocalCadets,
} from "./cadetLocalStore";
import { LOCAL_CADET_SCHEMA_VERSION, LocalCadetRecord } from "../types/cadetSync";
import {
  SUPER_ADMIN_EMAIL,
  derivePermanentUserId,
  getServerAuthHeaders,
  getServerAuthToken,
  getSession,
  setServerAuthToken,
  syncServerSession,
} from "../lib/auth";
import {
  AdminDeletionAuditRecord,
  CadetClaimRequest,
  CadetIdentityCorrectionRequest,
  CadetImportConflict,
  CadetImportLog,
  CadetNumberHistoryEntry,
  CadetPhotoHistoryEntry,
  CadetProfileLink,
  CadetRecordHistoryEntry,
  CentralCadetOverviewStats,
  CentralCadetRecord,
  ClaimAccountSnapshot,
  ClaimVerificationDetails,
  DeletionExecutionResponse,
  DeletionPreviewResponse,
  DeletionTargetType,
  ExistingAccountMatchResponse,
  IdentityCorrectionSearchResult,
  MaskedCadetSearchResult,
} from "../types/centralCadet";

function hasLiveFirebaseUser(): boolean {
  return Boolean(auth.currentUser && !auth.currentUser.isAnonymous);
}

async function ensureFirebaseAuthHydrated(): Promise<void> {
  if (auth.currentUser) return;
  try {
    if (typeof (auth as any).authStateReady === "function") {
      await (auth as any).authStateReady();
    } else {
      await new Promise<void>((resolve) => {
        const timer = setTimeout(() => {
          unsub();
          resolve();
        }, 1200);
        const unsub = auth.onAuthStateChanged(
          () => {
            clearTimeout(timer);
            unsub();
            resolve();
          },
          () => {
            clearTimeout(timer);
            unsub();
            resolve();
          }
        );
      });
    }
  } catch {
    // ignore hydration errors
  }
}

async function waitForLiveFirebaseUser(): Promise<boolean> {
  await ensureFirebaseAuthHydrated();
  return hasLiveFirebaseUser();
}

function isBackendOfflineError(err: unknown): boolean {
  if (err instanceof CentralCadetApiError) {
    return err.code === "BACKEND_UNAVAILABLE";
  }
  const msg = String((err as any)?.message || "").toLowerCase();
  return (
    msg.includes("failed to fetch") ||
    msg.includes("networkerror") ||
    msg.includes("network error") ||
    msg.includes("load failed") ||
    msg.includes("unavailable")
  );
}

async function assertFirebaseAdminFallbackOrThrow(err: unknown): Promise<void> {
  if (!isBackendOfflineError(err)) {
    throw err;
  }
  const hasFb = await waitForLiveFirebaseUser();
  if (!hasFb) {
    throw new CentralCadetApiError(
      "Static hosting mode: please sign in with your Firebase Admin email & password to manage records directly in Firestore.",
      401,
      "FIREBASE_AUTH_REQUIRED"
    );
  }
}

function sanitizeDocKey(input: string): string {
  return String(input || "")
    .trim()
    .toUpperCase()
    .replace(/[^A-Z0-9_.:-]/g, "-");
}

async function tryRecoverServerSession(): Promise<boolean> {
  try {
    await ensureFirebaseAuthHydrated();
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
        if (fbRes?.ok && isJsonResponse(fbRes)) {
          const fbData = await fbRes.json().catch(() => null);
          if (fbData?.token) {
            setServerAuthToken(fbData.token);
            return true;
          }
        }
      }
    } else {
      const sessRes = await apiFetch("/api/auth/session", { credentials: "include" }).catch(() => null);
      if (sessRes?.ok && isJsonResponse(sessRes)) {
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
  if (!getServerAuthToken() && !auth.currentUser) {
    await ensureFirebaseAuthHydrated();
  }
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
  if (!isJsonResponse(res)) {
    throw new CentralCadetApiError(
      "Express backend API is unavailable on static hosting.",
      res.status || 503,
      "BACKEND_UNAVAILABLE"
    );
  }
  const data = await res.json().catch(() => ({}));
  if (!res.ok) {
    const serverMsg =
      (typeof data?.error === "string" && data.error.trim()) ||
      (typeof data?.message === "string" && data.message.trim()) ||
      "";
    const msg =
      res.status === 401
        ? "Admin server session expired or unverified. Please re-verify your admin password or log in again."
        : res.status === 403
        ? serverMsg || "Insufficient admin permissions for Central Cadet Database."
        : serverMsg || fallbackMessage;
    const code =
      data?.code ||
      (res.status >= 502 && res.status <= 504 ? "BACKEND_UNAVAILABLE" : undefined);
    throw new CentralCadetApiError(msg, res.status, code);
  }
  return data;
}

function makeFallbackId(prefix: string): string {
  return `${prefix}_${Date.now()}_${Math.random().toString(36).slice(2, 8)}`;
}

function staticEntryToMaskedResult(
  entry: PublicCentralCadetEntry,
  matchReason: string
): MaskedCadetSearchResult {
  const isFormer = entry.cadetStatus === "Ex-Cadet";
  return {
    internalRecordId: entry.id,
    cadetNumber: entry.cadetNumber,
    exCadetNumber: entry.exCadetNumber || "",
    fullName: entry.fullNameEnglish,
    alternativeName: "",
    banglaName: entry.fullNameBangla || "",
    batch: entry.joiningDate || entry.battalion || "",
    wing: entry.wing || "Army Wing",
    rank: entry.currentRank || "Cadet",
    currentOrFormerStatus: entry.currentAppointment || entry.cadetStatus,
    isFormerCadet: isFormer,
    institution: entry.institution || "Cox's Bazar City College",
    claimStatus: "UNCLAIMED",
    maskedEmailHint: null,
    hasFatherName: false,
    hasMotherName: false,
    hasDateOfBirth: false,
    hasHistoricalEmail: false,
    verificationHintScore: "not_checked",
    requiresManualReview: true,
    matchReason,
  };
}

function localRecordToMaskedResult(
  rec: LocalCadetRecord,
  matchReason: string
): MaskedCadetSearchResult {
  return {
    internalRecordId: rec.id,
    cadetNumber: rec.cadetNumber,
    exCadetNumber: rec.exCadetNumber || "",
    fullName: rec.fullNameEnglish,
    alternativeName: "",
    banglaName: rec.fullNameBangla || "",
    batch: rec.joiningDate || rec.battalion || "",
    wing: rec.wing || "Army Wing",
    rank: rec.currentRank || "Cadet",
    currentOrFormerStatus: rec.currentAppointment || rec.cadetStatus,
    isFormerCadet: Boolean(rec.isFormerCadet),
    institution: rec.institution || "Cox's Bazar City College",
    claimStatus: rec.claimStatus || "UNCLAIMED",
    maskedEmailHint: null,
    hasFatherName: false,
    hasMotherName: false,
    hasDateOfBirth: false,
    hasHistoricalEmail: false,
    verificationHintScore: "not_checked",
    requiresManualReview: true,
    matchReason,
  };
}

function buildCentralRecordFromStaticEntry(entry: PublicCentralCadetEntry): CentralCadetRecord {
  const nowIso = new Date().toISOString();
  const isFormer = entry.cadetStatus === "Ex-Cadet";
  return {
    internalRecordId: entry.id,
    cadetNumber: entry.cadetNumber,
    exCadetNumber: entry.exCadetNumber || "",
    claimStatus: "UNCLAIMED",
    claimedByUserId: null,
    claimedByPermanentUserId: null,
    linkedCadetProfileId: null,
    claimedAt: null,
    claimApprovedBy: null,
    claimApprovedByName: null,
    fullName: entry.fullNameEnglish,
    alternativeName: "",
    banglaName: entry.fullNameBangla || "",
    fatherName: "",
    motherName: "",
    gender: "",
    dateOfBirth: "",
    allDatesOfBirth: [],
    bloodGroup: "",
    mobileNumber: "",
    allMobileNumbers: [],
    guardianContact: "",
    nidOrBirthCert: "",
    emailAddress: "",
    allEmails: [],
    batch: entry.joiningDate || entry.battalion || "",
    wing: entry.wing || "Army Wing",
    rank: entry.currentRank || "Cadet",
    currentOrFormerStatus: entry.currentAppointment || entry.cadetStatus,
    isFormerCadet: isFormer,
    platoonResponsibility: entry.platoon || "",
    servicePeriod: entry.joiningDate || "",
    previousDesignation: entry.currentAppointment || "",
    certificateInfo: "",
    additionalServiceRecords: "",
    institution: entry.institution || "Cox's Bazar City College",
    division: "",
    district: "",
    upazila: "",
    fullAddress: "",
    departmentOrGroup: "",
    profilePhotoUrl: entry.photoUrl || "",
    originalPhotoUrl: entry.photoUrl || "",
    originalPhotoRef: entry.photoUrl || "",
    currentPhotoUrl: entry.photoUrl || "",
    currentPhotoRef: entry.photoUrl || "",
    photoVersion: 1,
    photoApprovalStatus: "APPROVED",
    existingProfileUrl: "",
    sourceFiles: ["public_central_registry"],
    otherDocuments: [],
    additionalNotes: "",
    nationality: "Bangladeshi",
    dataSource: "legacy_import_2026",
    importBatchId: "STATIC-FALLBACK",
    importedAt: entry.updatedAt || nowIso,
    importedBy: "System",
    rawImportedFields: {},
    missingFields: [],
    duplicateFlags: [],
    createdAt: entry.updatedAt || nowIso,
    updatedAt: nowIso,
  };
}

function computeOverviewStatsFromLists(
  records: CentralCadetRecord[],
  claims: CadetClaimRequest[]
): CentralCadetOverviewStats {
  const batchesSet = new Set<string>();
  records.forEach((r) => {
    if (r.batch) batchesSet.add(r.batch);
  });
  return {
    totalImportedRecords: records.length,
    currentCadets: records.filter((r) => !r.isFormerCadet).length,
    formerCadets: records.filter((r) => Boolean(r.isFormerCadet)).length,
    unclaimedRecords: records.filter((r) => r.claimStatus === "UNCLAIMED").length,
    pendingClaimRecords: records.filter((r) => r.claimStatus === "PENDING_CLAIM").length,
    claimedRecords: records.filter((r) => r.claimStatus === "CLAIMED").length,
    pendingVerificationClaims: claims.filter((c) => c.status === "PENDING_VERIFICATION").length,
    manualVerificationClaims: claims.filter((c) => c.status === "MANUAL_VERIFICATION").length,
    infoRequestedClaims: claims.filter((c) => c.status === "ADDITIONAL_INFO_REQUESTED").length,
    approvedClaims: claims.filter((c) => c.status === "APPROVED").length,
    rejectedClaims: claims.filter((c) => c.status === "REJECTED").length,
    duplicateAlertCount: records.filter((r) => Array.isArray(r.duplicateFlags) && r.duplicateFlags.length > 0).length,
    recordsWithMissingFields: records.filter((r) => Array.isArray(r.missingFields) && r.missingFields.length > 0).length,
    batches: Array.from(batchesSet).sort(),
  };
}

export async function searchCentralCadetsMasked(params: {
  query: string;
  searchBy?: "auto" | "cadet_number" | "ex_cadet_number" | "full_name";
  batch?: string;
  accountType?: "existing_cadet" | "ex_cadet";
  verification?: ClaimVerificationDetails;
  preferLive?: boolean;
}): Promise<{
  results: MaskedCadetSearchResult[];
  totalMatches: number;
  ambiguousMultiple: boolean;
  source?: "local_store" | "live_api";
  lastSyncedAt?: string;
  isOutdated?: boolean;
  outdatedReason?: string | null;
}> {
  // 1. Default: Read from synchronized local JSON data store first (zero Firestore per-lookup calls)
  if (!params.preferLive) {
    const localSearch = await searchLocalCadets({
      query: params.query,
      searchBy: params.searchBy,
      batch: params.batch,
    });
    if (localSearch.results.length > 0) {
      return {
        results: localSearch.results.slice(0, 20).map((m) =>
          localRecordToMaskedResult(m.record, m.matchReason)
        ),
        totalMatches: localSearch.totalMatches,
        ambiguousMultiple: localSearch.ambiguousMultiple,
        source: "local_store",
        lastSyncedAt: localSearch.metadata.lastSyncedAt,
        isOutdated: localSearch.isOutdated,
        outdatedReason: localSearch.outdatedReason,
      };
    }
  }

  // 2. Authorized manual refresh OR backend live search fallback
  try {
    const res = await apiFetch("/api/central-cadets/search", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      credentials: "include",
      body: JSON.stringify(params),
    });
    if (isJsonResponse(res)) {
      const data = await res.json().catch(() => ({}));
      if (!res.ok) {
        throw new Error(data?.error || "Search failed. Please try again.");
      }
      const localMeta = await searchLocalCadets({
        query: "",
        forceRefresh: Boolean(params.preferLive),
        recordAudit: false,
      }).catch(() => null);
      return {
        results: Array.isArray(data.results) ? data.results : [],
        totalMatches: Number(data.totalMatches || 0),
        ambiguousMultiple: Boolean(data.ambiguousMultiple),
        source: "live_api",
        lastSyncedAt: localMeta?.metadata?.lastSyncedAt,
        isOutdated: localMeta?.isOutdated,
        outdatedReason: localMeta?.outdatedReason,
      };
    }
  } catch (err: any) {
    if (err?.message && !String(err.message).toLowerCase().includes("fetch")) {
      throw err;
    }
  }

  // 3. Offline local store final fallback
  const localFallback = await searchLocalCadets({
    query: params.query,
    searchBy: params.searchBy,
    batch: params.batch,
    forceRefresh: Boolean(params.preferLive),
    recordAudit: false,
  });
  return {
    results: localFallback.results.slice(0, 20).map((m) =>
      localRecordToMaskedResult(m.record, m.matchReason)
    ),
    totalMatches: localFallback.totalMatches,
    ambiguousMultiple: localFallback.ambiguousMultiple,
    source: "local_store",
    lastSyncedAt: localFallback.metadata.lastSyncedAt,
    isOutdated: localFallback.isOutdated,
    outdatedReason: localFallback.outdatedReason,
  };
}

export async function checkExistingAccountCentralMatch(userHints?: {
  displayName?: string;
  email?: string;
}): Promise<ExistingAccountMatchResponse> {
  try {
    const res = await centralApiFetchWithRecovery("/api/central-cadets/existing-account-match");
    if (isJsonResponse(res)) {
      const data = await res.json().catch(() => null);
      if (res.ok && data) {
        return {
          alreadyLinked: Boolean(data.alreadyLinked),
          hasPendingClaim: Boolean(data.hasPendingClaim),
          matches: Array.isArray(data.matches) ? data.matches : [],
          ambiguousMultiple: Boolean(data.ambiguousMultiple),
          matchBasis: String(data.matchBasis || ""),
        };
      }
    }
  } catch {
    // Fallback to Firestore + static non-PII registry check
  }

  const fbUser = auth.currentUser;
  const session = getSession();
  const uid = fbUser?.uid || session?.uid || session?.id || "";
  if (!uid) {
    return {
      alreadyLinked: false,
      hasPendingClaim: false,
      matches: [],
      ambiguousMultiple: false,
      matchBasis: "unauthenticated",
    };
  }

  if (hasLiveFirebaseUser() && fbUser) {
    try {
      const [claimedSnap, claimsSnap, cadetSnap] = await Promise.all([
        getDocs(
          query(
            collection(db, "central_cadet_records"),
            where("claimedByUserId", "==", fbUser.uid),
            where("claimStatus", "==", "CLAIMED")
          )
        ).catch(() => null),
        getDocs(
          query(collection(db, "cadet_claim_requests"), where("submittedUserId", "==", fbUser.uid))
        ).catch(() => null),
        getDoc(doc(db, "cadet_profiles", fbUser.uid)).catch(() => null),
      ]);
      if ((claimedSnap && !claimedSnap.empty) || cadetSnap?.exists()) {
        return {
          alreadyLinked: true,
          hasPendingClaim: false,
          matches: [],
          ambiguousMultiple: false,
          matchBasis: "already_linked",
        };
      }
      const hasPending = claimsSnap?.docs.some((d) =>
        ["PENDING_VERIFICATION", "ADDITIONAL_INFO_REQUESTED", "MANUAL_VERIFICATION"].includes(
          String(d.data()?.status || "")
        )
      );
      if (hasPending) {
        return {
          alreadyLinked: false,
          hasPendingClaim: true,
          matches: [],
          ambiguousMultiple: false,
          matchBasis: "pending_claim",
        };
      }
    } catch {
      // Continue safely
    }
  }

  const rawName = String(
    userHints?.displayName || fbUser?.displayName || session?.name || ""
  )
    .trim()
    .toLowerCase();
  const nameTokens = rawName
    .split(/\s+/)
    .map((t) => t.replace(/[^a-z0-9\u0980-\u09ff]/gi, ""))
    .filter((t) => t.length >= 3);

  if (nameTokens.length === 0) {
    return {
      alreadyLinked: false,
      hasPendingClaim: false,
      matches: [],
      ambiguousMultiple: false,
      matchBasis: "insufficient_identity_signals",
    };
  }

  const matched: MaskedCadetSearchResult[] = [];
  for (const entry of PUBLIC_CENTRAL_CADET_REGISTRY) {
    const en = String(entry.fullNameEnglish || "").toLowerCase();
    const bn = String(entry.fullNameBangla || "").toLowerCase();
    const exactMatch = en === rawName || (bn && bn === rawName);
    const tokenMatch =
      nameTokens.length >= 2 &&
      (nameTokens.every((t) => en.includes(t)) || nameTokens.every((t) => bn.includes(t)));
    if (exactMatch || tokenMatch) {
      const preview = staticEntryToMaskedResult(
        entry,
        exactMatch ? "Registered Name match" : "Similar Name token match"
      );
      preview.requiresManualReview = true;
      matched.push(preview);
    }
  }

  const matches = matched.slice(0, 8);
  return {
    alreadyLinked: false,
    hasPendingClaim: false,
    matches,
    ambiguousMultiple: matches.length > 1,
    matchBasis:
      matches.length > 1
        ? "Multiple historical records share a similar name — additional verification & admin review required."
        : matches.length === 1
        ? "Potential historical cadet record found — verify ownership before admin linking."
        : "no_unclaimed_match",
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
  try {
    const res = await centralApiFetchWithRecovery(
      "/api/central-cadets/claims/upload-photo",
      {
        method: "POST",
        body: JSON.stringify(payload),
      },
      { "Content-Type": "application/json" }
    );
    if (isJsonResponse(res)) {
      return parseCentralResponseJson(res, "Failed to upload claim verification photo.");
    }
  } catch (err: any) {
    if (err instanceof CentralCadetApiError && err.code !== "BACKEND_UNAVAILABLE") {
      throw err;
    }
  }

  // Static fallback: validate and store bounded data URL directly
  const cleanMime = String(payload.mimeType || "image/jpeg").toLowerCase();
  if (!["image/jpeg", "image/jpg", "image/png", "image/webp"].includes(cleanMime)) {
    throw new Error("Only JPG, PNG, and WEBP image files are accepted.");
  }
  const rawBase64 = String(payload.dataBase64 || "").replace(/^data:[^;]+;base64,/, "");
  const dataUrl = `data:${cleanMime};base64,${rawBase64}`;
  if (dataUrl.length > 480000) {
    throw new Error("Photo size must be under 350 KB after compression.");
  }
  return {
    photoUrl: dataUrl,
    storageReference: `inline-claim-photo://${payload.fileName}`,
    fileName: payload.fileName,
    sizeBytes: Math.round((rawBase64.length * 3) / 4),
    mimeType: cleanMime,
  };
}

export async function submitCadetRecordClaim(params: {
  cadetRecordId: string;
  claimType: "existing_cadet" | "ex_cadet";
  searchMethod: "cadet_number" | "ex_cadet_number" | "full_name";
  submittedFullName: string;
  verificationDetails: ClaimVerificationDetails;
}): Promise<CadetClaimRequest> {
  try {
    const res = await centralApiFetchWithRecovery(
      "/api/central-cadets/claims",
      {
        method: "POST",
        body: JSON.stringify(params),
      },
      { "Content-Type": "application/json" }
    );
    if (isJsonResponse(res)) {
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
  } catch (err: any) {
    if (err?.message && !String(err.message).toLowerCase().includes("fetch") && !(err instanceof CentralCadetApiError)) {
      throw err;
    }
  }

  // Direct Firestore fallback on static hosting
  const fbUser = auth.currentUser;
  if (!hasLiveFirebaseUser() || !fbUser) {
    throw new Error("অনুগ্রহ করে প্রথমে ইমেইল অ্যাকাউন্ট দিয়ে সাইন-ইন করুন।");
  }

  const staticEntry = PUBLIC_CENTRAL_CADET_REGISTRY.find(
    (r) =>
      r.id === params.cadetRecordId ||
      r.cadetProfileId === params.cadetRecordId ||
      r.cadetNumber === params.cadetRecordId
  );

  // Prevent duplicate active pending claims for same record by same user
  const existingSnap = await getDocs(
    query(collection(db, "cadet_claim_requests"), where("submittedUserId", "==", fbUser.uid))
  ).catch(() => null);
  const duplicatePending = existingSnap?.docs.find((d) => {
    const c = d.data() as CadetClaimRequest;
    return (
      c.cadetRecordId === params.cadetRecordId &&
      ["PENDING_VERIFICATION", "ADDITIONAL_INFO_REQUESTED", "MANUAL_VERIFICATION"].includes(c.status)
    );
  });
  if (duplicatePending) {
    throw new Error("এই রেকর্ডের জন্য আপনার একটি ক্লেইম অনুরোধ ইতিমধ্যেই পর্যালোচনাধীন রয়েছে।");
  }

  const nowIso = new Date().toISOString();
  const session = getSession();
  const claimId = makeFallbackId("CLM");
  const cleanVerification = Object.fromEntries(
    Object.entries(params.verificationDetails || {}).filter(([, v]) => v !== undefined && v !== "")
  ) as ClaimVerificationDetails;

  const claim: CadetClaimRequest = {
    id: claimId,
    cadetRecordId: params.cadetRecordId,
    cadetNumber: staticEntry?.cadetNumber || params.cadetRecordId,
    exCadetNumber: staticEntry?.exCadetNumber || "",
    targetFullName: staticEntry?.fullNameEnglish || params.submittedFullName,
    targetBatch: staticEntry?.joiningDate || staticEntry?.battalion || "",
    submittedUserId: fbUser.uid,
    submittedPermanentUserId: derivePermanentUserId(fbUser.uid),
    submittedFullName: (params.submittedFullName || fbUser.displayName || "Cadet").trim(),
    registeredEmail: (fbUser.email || session?.email || "").toLowerCase(),
    claimType: params.claimType,
    searchMethod: params.searchMethod,
    verificationDetails: cleanVerification,
    accountSnapshot: {
      permanentUserId: derivePermanentUserId(fbUser.uid),
      email: (fbUser.email || "").toLowerCase(),
      displayName: fbUser.displayName || params.submittedFullName,
      lastLoginAt: nowIso,
      provider: fbUser.providerData?.[0]?.providerId || "password",
    },
    flags: ["submitted_via_static_portal"],
    status: "PENDING_VERIFICATION",
    submittedAt: nowIso,
    updatedAt: nowIso,
    history: [
      {
        action: "CLAIM_SUBMITTED",
        actor: fbUser.email || fbUser.uid,
        note: "Submitted for admin verification",
        timestamp: nowIso,
      },
    ],
  };

  await setDoc(doc(db, "cadet_claim_requests", claim.id), claim);
  return claim;
}

export async function getMyClaimStatus(): Promise<{
  claims: CadetClaimRequest[];
  claimedRecord: CentralCadetRecord | null;
}> {
  try {
    const res = await centralApiFetchWithRecovery("/api/central-cadets/my-claim");
    if (isJsonResponse(res)) {
      const data = await res.json().catch(() => ({}));
      if (res.ok) {
        return {
          claims: Array.isArray(data.claims) ? data.claims : [],
          claimedRecord: data.claimedRecord || null,
        };
      }
    }
  } catch {
    // Fall back to Firestore
  }

  const fbUser = auth.currentUser;
  if (!hasLiveFirebaseUser() || !fbUser) {
    return { claims: [], claimedRecord: null };
  }

  try {
    const [claimsSnap, claimedRecSnap] = await Promise.all([
      getDocs(
        query(collection(db, "cadet_claim_requests"), where("submittedUserId", "==", fbUser.uid))
      ).catch(() => null),
      getDocs(
        query(
          collection(db, "central_cadet_records"),
          where("claimedByUserId", "==", fbUser.uid),
          where("claimStatus", "==", "CLAIMED")
        )
      ).catch(() => null),
    ]);

    const claims = (claimsSnap?.docs.map((d) => ({ id: d.id, ...(d.data() as any) })) || []) as CadetClaimRequest[];
    claims.sort((a, b) => String(b.submittedAt || "").localeCompare(String(a.submittedAt || "")));

    const claimedRecord =
      claimedRecSnap && !claimedRecSnap.empty
        ? ({ ...claimedRecSnap.docs[0].data() } as CentralCadetRecord)
        : null;

    return { claims, claimedRecord };
  } catch {
    return { claims: [], claimedRecord: null };
  }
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
  try {
    const res = await centralApiFetchWithRecovery(
      `/api/central-cadets/my-claim/${encodeURIComponent(claimId)}/respond`,
      {
        method: "POST",
        body: JSON.stringify(payload),
      },
      { "Content-Type": "application/json" }
    );
    if (isJsonResponse(res)) {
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
  } catch (err: any) {
    if (err?.message && !String(err.message).toLowerCase().includes("fetch")) {
      throw err;
    }
  }

  const fbUser = auth.currentUser;
  if (!hasLiveFirebaseUser() || !fbUser) {
    throw new Error("অনুগ্রহ করে পুনরায় লগইন করুন।");
  }
  const ref = doc(db, "cadet_claim_requests", claimId);
  const snap = await getDoc(ref);
  if (!snap.exists()) {
    throw new Error("Claim request not found.");
  }
  const existing = snap.data() as CadetClaimRequest;
  const nowIso = new Date().toISOString();
  const nextDetails: ClaimVerificationDetails = {
    ...(existing.verificationDetails || {}),
    additionalInfoResponse: payload.additionalInfoResponse.trim(),
    ...(payload.fatherName ? { fatherName: payload.fatherName.trim() } : {}),
    ...(payload.motherName ? { motherName: payload.motherName.trim() } : {}),
    ...(payload.dateOfBirth ? { dateOfBirth: payload.dateOfBirth.trim() } : {}),
  };
  const nextHistory = [
    ...(Array.isArray(existing.history) ? existing.history : []),
    {
      action: "ADDITIONAL_INFO_SUBMITTED",
      actor: fbUser.email || fbUser.uid,
      note: payload.additionalInfoResponse.trim(),
      timestamp: nowIso,
    },
  ];

  await updateDoc(ref, {
    verificationDetails: nextDetails,
    status: "PENDING_VERIFICATION",
    updatedAt: nowIso,
    history: nextHistory,
  });

  return {
    ...existing,
    verificationDetails: nextDetails,
    status: "PENDING_VERIFICATION",
    updatedAt: nowIso,
    history: nextHistory,
  };
}

export async function submitClaimedProfileCompletionUpdates(
  updates: Record<string, string>
): Promise<CentralCadetRecord> {
  try {
    const res = await centralApiFetchWithRecovery(
      "/api/central-cadets/my-profile/updates",
      {
        method: "POST",
        body: JSON.stringify(updates),
      },
      { "Content-Type": "application/json" }
    );
    if (isJsonResponse(res)) {
      const data = await res.json().catch(() => ({}));
      if (!res.ok || !data?.record) {
        throw new Error(data?.error || "Failed to submit profile updates.");
      }
      return data.record as CentralCadetRecord;
    }
  } catch (err: any) {
    if (err?.message && !String(err.message).toLowerCase().includes("fetch")) {
      throw err;
    }
  }

  // Firestore fallback: save personal fields to user_profiles/{uid} & queue cadet_activities update request
  const fbUser = auth.currentUser;
  if (!hasLiveFirebaseUser() || !fbUser) {
    throw new Error("Please sign in to submit profile updates.");
  }

  const nowIso = new Date().toISOString();
  const claimedSnap = await getDocs(
    query(
      collection(db, "central_cadet_records"),
      where("claimedByUserId", "==", fbUser.uid),
      where("claimStatus", "==", "CLAIMED")
    )
  ).catch(() => null);
  const existingRecord =
    claimedSnap && !claimedSnap.empty
      ? (claimedSnap.docs[0].data() as CentralCadetRecord)
      : null;

  await setDoc(
    doc(db, "user_profiles", fbUser.uid),
    {
      uid: fbUser.uid,
      permanentUserId: derivePermanentUserId(fbUser.uid),
      fullNameEnglish: existingRecord?.fullName || fbUser.displayName || "BNCC Cadet",
      email: updates.emailAddress || fbUser.email || "",
      phone: updates.mobileNumber || "",
      dob: updates.dateOfBirth || "",
      bloodGroup: updates.bloodGroup || "",
      institution: updates.institution || "",
      department: updates.departmentOrGroup || "",
      presentAddress: updates.fullAddress || "",
      emergencyContactPhone: updates.guardianContact || "",
      updatedAt: nowIso,
    },
    { merge: true }
  );

  const reqId = makeFallbackId("act");
  await setDoc(doc(db, "cadet_activities", reqId), {
    id: reqId,
    userId: fbUser.uid,
    cadetProfileId: existingRecord?.linkedCadetProfileId || fbUser.uid,
    activityType: "profile_update_request",
    title: "Central Record Profile Completion Updates",
    details: Object.entries(updates)
      .filter(([, v]) => Boolean(v))
      .map(([k, v]) => `${k}: ${v}`)
      .join(" | "),
    status: "pending",
    createdAt: nowIso,
  }).catch(() => {});

  if (!existingRecord) {
    throw new Error("Claimed cadet record not found.");
  }

  return {
    ...existingRecord,
    userSubmittedUpdates: {
      ...(existingRecord.userSubmittedUpdates || {}),
      pending: updates,
      status: "PENDING",
      lastSubmittedAt: nowIso,
    },
  };
}

// =========================================================================
// ADMIN CENTRAL CADET DATABASE SERVICE FUNCTIONS
// =========================================================================

export async function adminFetchCentralOverview(): Promise<{
  stats: CentralCadetOverviewStats;
  importLogs: CadetImportLog[];
  backups: Array<{ id: string; createdAt: string; createdBy: string; reason: string; recordCount: number }>;
}> {
  try {
    const res = await centralApiFetchWithRecovery("/api/admin/central-cadets/overview");
    return await parseCentralResponseJson(res, "Failed to load Central Cadet Database overview.");
  } catch (err: any) {
    if (!(await waitForLiveFirebaseUser())) throw err;
    const [recordsSnap, claimsSnap, logsSnap] = await Promise.all([
      getDocs(collection(db, "central_cadet_records")).catch(() => null),
      getDocs(collection(db, "cadet_claim_requests")).catch(() => null),
      getDocs(collection(db, "cadet_import_logs")).catch(() => null),
    ]);
    const recordMap = new Map<string, CentralCadetRecord>();
    PUBLIC_CENTRAL_CADET_REGISTRY.forEach((e) => {
      recordMap.set(e.id, buildCentralRecordFromStaticEntry(e));
    });
    recordsSnap?.docs.forEach((d) => {
      const r = d.data() as CentralCadetRecord;
      const recId = r?.internalRecordId || d.id;
      if (recId) recordMap.set(recId, { ...r, internalRecordId: recId });
    });
    const records = Array.from(recordMap.values());
    const claims = (claimsSnap?.docs.map((d) => ({ id: d.id, ...(d.data() as any) })) || []) as CadetClaimRequest[];
    const importLogs = (logsSnap?.docs.map((d) => ({ id: d.id, ...(d.data() as any) })) || []) as CadetImportLog[];
    return {
      stats: computeOverviewStatsFromLists(records, claims),
      importLogs: importLogs.sort((a, b) => String(b.importedAt || "").localeCompare(String(a.importedAt || ""))),
      backups: [],
    };
  }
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

  try {
    const res = await centralApiFetchWithRecovery(`/api/admin/central-cadets?${params.toString()}`);
    return await parseCentralResponseJson(res, "Failed to load Central Cadet records.");
  } catch (err: any) {
    if (!(await waitForLiveFirebaseUser())) throw err;
    const [recordsSnap, claimsSnap] = await Promise.all([
      getDocs(collection(db, "central_cadet_records")).catch(() => null),
      getDocs(collection(db, "cadet_claim_requests")).catch(() => null),
    ]);
    const recordMap = new Map<string, CentralCadetRecord>();
    PUBLIC_CENTRAL_CADET_REGISTRY.forEach((e) => {
      recordMap.set(e.id, buildCentralRecordFromStaticEntry(e));
    });
    recordsSnap?.docs.forEach((d) => {
      const r = d.data() as CentralCadetRecord;
      const recId = r?.internalRecordId || d.id;
      if (recId) recordMap.set(recId, { ...r, internalRecordId: recId });
    });
    const allRecords = Array.from(recordMap.values());
    const claims = (claimsSnap?.docs.map((d) => ({ id: d.id, ...(d.data() as any) })) || []) as CadetClaimRequest[];

    const qLower = String(filters?.q || "").trim().toLowerCase();
    const filtered = allRecords.filter((r) => {
      if (qLower) {
        const hay = `${r.cadetNumber} ${r.officialCadetNumber || ""} ${r.linkedProfileCadetNumber || ""} ${r.exCadetNumber} ${r.fullName} ${r.banglaName} ${r.batch} ${r.mobileNumber}`.toLowerCase();
        if (!hay.includes(qLower)) return false;
      }
      if (filters?.batch && r.batch !== filters.batch) return false;
      if (filters?.wing && r.wing !== filters.wing) return false;
      if (filters?.rank && r.rank !== filters.rank) return false;
      if (filters?.status) {
        if (filters.status === "former" && !r.isFormerCadet) return false;
        if (filters.status === "current" && r.isFormerCadet) return false;
      }
      if (filters?.claimStatus && r.claimStatus !== filters.claimStatus) return false;
      if (filters?.missingOnly && (!r.missingFields || r.missingFields.length === 0)) return false;
      if (filters?.duplicatesOnly && (!r.duplicateFlags || r.duplicateFlags.length === 0)) return false;
      return true;
    });

    return {
      records: filtered,
      stats: computeOverviewStatsFromLists(allRecords, claims),
    };
  }
}

export async function adminFetchCentralCadetDetail(recordId: string): Promise<{
  record: CentralCadetRecord;
  claims: CadetClaimRequest[];
  history: CadetRecordHistoryEntry[];
  profileLink?: CadetProfileLink | null;
  photoHistory?: CadetPhotoHistoryEntry[];
  numberHistory?: CadetNumberHistoryEntry[];
  linkedUser?: any;
  linkedUserProfile?: any;
  linkedCadetProfile?: any;
}> {
  try {
    const res = await centralApiFetchWithRecovery(
      `/api/admin/central-cadets/${encodeURIComponent(recordId)}`
    );
    return await parseCentralResponseJson(res, "Failed to load cadet detail.");
  } catch (err: any) {
    if (!(await waitForLiveFirebaseUser())) throw err;
    const recSnap = await getDoc(doc(db, "central_cadet_records", recordId)).catch(() => null);
    let record: CentralCadetRecord | null = recSnap?.exists()
      ? (recSnap.data() as CentralCadetRecord)
      : null;
    if (!record) {
      const staticEntry = PUBLIC_CENTRAL_CADET_REGISTRY.find((e) => e.id === recordId);
      if (staticEntry) record = buildCentralRecordFromStaticEntry(staticEntry);
    }
    if (!record) {
      throw new Error("Central Cadet record not found.");
    }
    const [claimsSnap, historySnap, photoSnap, numSnap] = await Promise.all([
      getDocs(query(collection(db, "cadet_claim_requests"), where("cadetRecordId", "==", recordId))).catch(() => null),
      getDocs(query(collection(db, "cadet_record_history"), where("cadetRecordId", "==", recordId))).catch(() => null),
      getDocs(query(collection(db, "cadet_photo_history"), where("cadetRecordId", "==", recordId))).catch(() => null),
      getDocs(
        query(collection(db, "cadet_profile_number_history"), where("centralRecordId", "==", recordId))
      ).catch(() => null),
    ]);
    return {
      record,
      claims: (claimsSnap?.docs.map((d) => ({ id: d.id, ...(d.data() as any) })) || []) as CadetClaimRequest[],
      history: (historySnap?.docs.map((d) => ({ id: d.id, ...(d.data() as any) })) || []) as CadetRecordHistoryEntry[],
      photoHistory: (photoSnap?.docs.map((d) => ({ id: d.id, ...(d.data() as any) })) || []) as CadetPhotoHistoryEntry[],
      numberHistory: (numSnap?.docs.map((d) => ({ id: d.id, ...(d.data() as any) })) || []) as CadetNumberHistoryEntry[],
      profileLink: null,
    };
  }
}

export async function adminCreateCentralCadet(
  payload: Partial<CentralCadetRecord>
): Promise<CentralCadetRecord> {
  try {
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
    if (await waitForLiveFirebaseUser()) {
      await setDoc(doc(db, "central_cadet_records", rec.internalRecordId), rec, { merge: true }).catch(
        () => {}
      );
    }
    return rec;
  } catch (err: any) {
    if (!(await waitForLiveFirebaseUser())) throw err;
    const nowIso = new Date().toISOString();
    const session = getSession();
    const cadetNumber = String(payload.cadetNumber || "").trim();
    const fullName = String(payload.fullName || "").trim();
    if (!cadetNumber || !fullName) {
      throw new Error("Cadet Number and Full Name are required.");
    }
    const internalRecordId = payload.internalRecordId || `CDR-MAN-${sanitizeDocKey(cadetNumber)}`;
    const rec: CentralCadetRecord = {
      internalRecordId,
      cadetNumber,
      exCadetNumber: String(payload.exCadetNumber || ""),
      claimStatus: "UNCLAIMED",
      claimedByUserId: null,
      claimedByPermanentUserId: null,
      linkedCadetProfileId: null,
      claimedAt: null,
      claimApprovedBy: null,
      claimApprovedByName: null,
      fullName,
      alternativeName: String(payload.alternativeName || ""),
      banglaName: String(payload.banglaName || ""),
      fatherName: String(payload.fatherName || ""),
      motherName: String(payload.motherName || ""),
      gender: String(payload.gender || ""),
      dateOfBirth: String(payload.dateOfBirth || ""),
      allDatesOfBirth: [],
      bloodGroup: String(payload.bloodGroup || ""),
      mobileNumber: String(payload.mobileNumber || ""),
      allMobileNumbers: [],
      guardianContact: String(payload.guardianContact || ""),
      nidOrBirthCert: String(payload.nidOrBirthCert || ""),
      emailAddress: String(payload.emailAddress || ""),
      allEmails: [],
      batch: String(payload.batch || ""),
      wing: String(payload.wing || "Army Wing"),
      rank: String(payload.rank || "Cadet"),
      currentOrFormerStatus: String(payload.currentOrFormerStatus || "Active Cadet"),
      isFormerCadet: Boolean(payload.isFormerCadet),
      platoonResponsibility: String(payload.platoonResponsibility || ""),
      servicePeriod: String(payload.servicePeriod || ""),
      previousDesignation: String(payload.previousDesignation || ""),
      certificateInfo: String(payload.certificateInfo || ""),
      additionalServiceRecords: String(payload.additionalServiceRecords || ""),
      institution: String(payload.institution || "Cox's Bazar City College"),
      division: String(payload.division || ""),
      district: String(payload.district || ""),
      upazila: String(payload.upazila || ""),
      fullAddress: String(payload.fullAddress || ""),
      departmentOrGroup: String(payload.departmentOrGroup || ""),
      profilePhotoUrl: String(payload.profilePhotoUrl || ""),
      originalPhotoUrl: String(payload.profilePhotoUrl || ""),
      currentPhotoUrl: String(payload.profilePhotoUrl || ""),
      photoVersion: 1,
      photoApprovalStatus: "APPROVED",
      existingProfileUrl: "",
      sourceFiles: ["admin_manual"],
      otherDocuments: [],
      additionalNotes: String(payload.additionalNotes || ""),
      nationality: "Bangladeshi",
      dataSource: "admin_manual",
      importBatchId: "ADMIN-MANUAL",
      importedAt: nowIso,
      importedBy: session?.name || "Administrator",
      rawImportedFields: {},
      missingFields: [],
      duplicateFlags: [],
      createdAt: nowIso,
      updatedAt: nowIso,
    };
    await setDoc(doc(db, "central_cadet_records", rec.internalRecordId), rec);
    return rec;
  }
}

export async function adminUpdateCentralCadet(
  recordId: string,
  updates: Partial<CentralCadetRecord> & { editReason?: string }
): Promise<CentralCadetRecord> {
  try {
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
    if (await waitForLiveFirebaseUser()) {
      await Promise.all([
        setDoc(doc(db, "central_cadet_records", rec.internalRecordId), rec, { merge: true }).catch(() => {}),
        data.cadetProfile?.userId
          ? setDoc(doc(db, "cadet_profiles", data.cadetProfile.userId), data.cadetProfile, { merge: true }).catch(() => {})
          : Promise.resolve(),
      ]);
    }
    if (updates.profilePhotoUrl !== undefined || updates.currentPhotoUrl !== undefined) {
      await syncUpdatedCentralRecordsToLocalStore([rec]).catch(() => {});
    }
    return rec;
  } catch (err: any) {
    if (!(await waitForLiveFirebaseUser())) throw err;
    const ref = doc(db, "central_cadet_records", recordId);
    const snap = await getDoc(ref).catch(() => null);
    const base: CentralCadetRecord | null = snap?.exists()
      ? (snap.data() as CentralCadetRecord)
      : (() => {
          const s = PUBLIC_CENTRAL_CADET_REGISTRY.find((e) => e.id === recordId);
          return s ? buildCentralRecordFromStaticEntry(s) : null;
        })();
    if (!base) throw new Error("Central Cadet record not found.");
    const { editReason: _ignored, ...cleanUpdates } = updates;
    const activePhoto = String(
      cleanUpdates.currentPhotoUrl ?? cleanUpdates.profilePhotoUrl ?? ""
    ).trim();
    const merged: CentralCadetRecord = {
      ...base,
      ...cleanUpdates,
      ...(activePhoto
        ? {
            profilePhotoUrl: base.profilePhotoUrl || activePhoto,
            originalPhotoUrl: base.originalPhotoUrl || activePhoto,
            originalPhotoRef: base.originalPhotoRef || "historical_import_url",
            currentPhotoUrl: activePhoto,
            currentPhotoRef: base.currentPhotoRef || "admin_edit",
            photoApprovalStatus: "APPROVED" as const,
          }
        : {}),
      updatedAt: new Date().toISOString(),
    };
    await setDoc(ref, merged, { merge: true });
    if (activePhoto) {
      await syncUpdatedCentralRecordsToLocalStore([merged]).catch(() => {});
    }
    return merged;
  }
}

export async function adminPreviewCentralImport(records: CentralCadetRecord[]): Promise<{
  totalRows: number;
  insertableCount: number;
  conflictCount: number;
  newRecordsPreview: CentralCadetRecord[];
  conflicts: CadetImportConflict[];
}> {
  try {
    const res = await centralApiFetchWithRecovery(
      "/api/admin/central-cadets/import/preview",
      {
        method: "POST",
        body: JSON.stringify({ records }),
      },
      { "Content-Type": "application/json" }
    );
    return await parseCentralResponseJson(res, "Import preview failed.");
  } catch (err: any) {
    await assertFirebaseAdminFallbackOrThrow(err);
    const recordsSnap = await getDocs(collection(db, "central_cadet_records")).catch(() => null);
    const existingList: CentralCadetRecord[] = [];
    PUBLIC_CENTRAL_CADET_REGISTRY.forEach((e) => existingList.push(buildCentralRecordFromStaticEntry(e)));
    recordsSnap?.docs.forEach((d) => {
      existingList.push({ ...(d.data() as CentralCadetRecord), internalRecordId: d.id });
    });

    const existingNums = new Set<string>();
    const existingById = new Map<string, CentralCadetRecord>();
    existingList.forEach((r) => {
      if (r.internalRecordId) existingById.set(r.internalRecordId, r);
      [r.cadetNumber, r.officialCadetNumber, r.linkedProfileCadetNumber]
        .filter(Boolean)
        .forEach((n) => existingNums.add(String(n).trim().toUpperCase()));
    });

    const seenInBatch = new Set<string>();
    const newRecordsPreview: CentralCadetRecord[] = [];
    const conflicts: CadetImportConflict[] = [];

    records.forEach((row, idx) => {
      const cleanNo = String(row.cadetNumber || "").trim();
      const upperNo = cleanNo.toUpperCase();
      const recId = row.internalRecordId || `CDR-IMP-${sanitizeDocKey(cleanNo || String(idx + 1))}`;
      if (!cleanNo || !String(row.fullName || "").trim()) {
        conflicts.push({
          rowIndex: idx + 1,
          cadetNumber: cleanNo || "MISSING",
          fullName: String(row.fullName || "MISSING"),
          reason: "Missing required Cadet Number or Full Name.",
          actionTaken: "skipped",
        });
        return;
      }
      if (existingNums.has(upperNo) || existingById.has(recId) || seenInBatch.has(upperNo)) {
        const match = existingList.find(
          (e) =>
            String(e.cadetNumber || "").trim().toUpperCase() === upperNo ||
            e.internalRecordId === recId
        );
        conflicts.push({
          rowIndex: idx + 1,
          cadetNumber: cleanNo,
          fullName: row.fullName,
          reason: seenInBatch.has(upperNo)
            ? "Duplicate Cadet Number inside uploaded file."
            : `Cadet Number ${cleanNo} already exists in Central Database.`,
          existingRecordId: match?.internalRecordId,
          actionTaken: "skipped",
        });
        return;
      }
      seenInBatch.add(upperNo);
      newRecordsPreview.push({
        ...row,
        internalRecordId: recId,
        cadetNumber: cleanNo,
        officialCadetNumber: row.officialCadetNumber || cleanNo,
        claimStatus: row.claimStatus || "UNCLAIMED",
      });
    });

    return {
      totalRows: records.length,
      insertableCount: newRecordsPreview.length,
      conflictCount: conflicts.length,
      newRecordsPreview,
      conflicts,
    };
  }
}

export async function adminCommitCentralImport(params: {
  records: CentralCadetRecord[];
  sourceType: CentralCadetRecord["dataSource"];
  fileName: string;
}): Promise<{ importLog: CadetImportLog; stats: CentralCadetOverviewStats }> {
  try {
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
  } catch (err: any) {
    await assertFirebaseAdminFallbackOrThrow(err);
    const preview = await adminPreviewCentralImport(params.records);
    const nowIso = new Date().toISOString();
    const session = getSession();
    const actorUid = auth.currentUser?.uid || session?.uid || "admin";
    const actorName = session?.name || session?.email || "Administrator";
    const batchId = makeFallbackId("IMP-BATCH");

    let batch = writeBatch(db);
    let ops = 0;
    for (const rec of preview.newRecordsPreview) {
      const docData: CentralCadetRecord = {
        ...rec,
        dataSource: params.sourceType,
        importBatchId: batchId,
        importedAt: nowIso,
        importedBy: actorName,
        createdAt: rec.createdAt || nowIso,
        updatedAt: nowIso,
      };
      batch.set(doc(db, "central_cadet_records", docData.internalRecordId), docData, { merge: true });
      ops += 1;
      if (ops >= 350) {
        await batch.commit();
        batch = writeBatch(db);
        ops = 0;
      }
    }
    if (ops > 0) {
      await batch.commit();
    }

    const importLog: CadetImportLog = {
      id: makeFallbackId("implog"),
      batchId,
      sourceType: params.sourceType,
      fileName: params.fileName,
      importedBy: actorName,
      importedByUid: actorUid,
      importedAt: nowIso,
      totalRows: params.records.length,
      insertedCount: preview.insertableCount,
      conflictCount: preview.conflictCount,
      skippedCount: preview.conflictCount,
      conflicts: preview.conflicts.slice(0, 100),
    };
    await setDoc(doc(db, "cadet_import_logs", importLog.id), importLog).catch(() => {});

    const [recordsSnap, claimsSnap] = await Promise.all([
      getDocs(collection(db, "central_cadet_records")).catch(() => null),
      getDocs(collection(db, "cadet_claim_requests")).catch(() => null),
    ]);
    const recordMap = new Map<string, CentralCadetRecord>();
    PUBLIC_CENTRAL_CADET_REGISTRY.forEach((e) => recordMap.set(e.id, buildCentralRecordFromStaticEntry(e)));
    recordsSnap?.docs.forEach((d) => {
      const r = d.data() as CentralCadetRecord;
      recordMap.set(d.id, { ...r, internalRecordId: d.id });
    });
    const claims = (claimsSnap?.docs.map((d) => ({ id: d.id, ...(d.data() as any) })) ||
      []) as CadetClaimRequest[];

    return {
      importLog,
      stats: computeOverviewStatsFromLists(Array.from(recordMap.values()), claims),
    };
  }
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
  try {
    const res = await centralApiFetchWithRecovery(`/api/admin/central-cadets/claims${qs}`);
    return await parseCentralResponseJson(res, "Failed to load claim requests.");
  } catch (err: any) {
    if (!(await waitForLiveFirebaseUser())) throw err;
    const [recordsSnap, claimsSnap] = await Promise.all([
      getDocs(collection(db, "central_cadet_records")).catch(() => null),
      getDocs(collection(db, "cadet_claim_requests")).catch(() => null),
    ]);
    const recordMap = new Map<string, CentralCadetRecord>();
    PUBLIC_CENTRAL_CADET_REGISTRY.forEach((e) => {
      recordMap.set(e.id, buildCentralRecordFromStaticEntry(e));
    });
    recordsSnap?.docs.forEach((d) => {
      const r = d.data() as CentralCadetRecord;
      const recId = r?.internalRecordId || d.id;
      if (recId) recordMap.set(recId, { ...r, internalRecordId: recId });
    });
    const allRecords = Array.from(recordMap.values());
    const allClaims = (claimsSnap?.docs.map((d) => ({ id: d.id, ...(d.data() as any) })) || []) as CadetClaimRequest[];
    allClaims.sort((a, b) => String(b.submittedAt || "").localeCompare(String(a.submittedAt || "")));

    const filteredClaims = status
      ? allClaims.filter((c) => c.status === status)
      : allClaims;

    return {
      claims: filteredClaims.map((c) => ({
        ...c,
        historicalRecord: recordMap.get(c.cadetRecordId) || null,
        accountSnapshot: c.accountSnapshot,
      })),
      stats: computeOverviewStatsFromLists(allRecords, allClaims),
    };
  }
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
  let data: any = null;
  try {
    const res = await centralApiFetchWithRecovery(
      `/api/admin/central-cadets/claims/${encodeURIComponent(claimId)}`,
      {
        method: "PATCH",
        body: JSON.stringify(payload),
      },
      { "Content-Type": "application/json" }
    );
    data = await parseCentralResponseJson(res, "Failed to review claim request.");
  } catch (err: any) {
    const hasFb = await waitForLiveFirebaseUser();
    if (!(err instanceof CentralCadetApiError && err.code === "BACKEND_UNAVAILABLE") && !hasFb) {
      throw err;
    }
    if (!hasFb) throw err;

    // Direct Firestore admin claim review fallback
    const claimRef = doc(db, "cadet_claim_requests", claimId);
    const claimSnap = await getDoc(claimRef);
    if (!claimSnap.exists()) {
      throw new Error("Claim request not found.");
    }
    const existingClaim = claimSnap.data() as CadetClaimRequest;
    const nowIso = new Date().toISOString();
    const session = getSession();
    const actorUid = auth.currentUser?.uid || session?.uid || "admin";
    const actorName = session?.name || session?.email || "Administrator";

    const nextStatus =
      payload.action === "approve"
        ? "APPROVED"
        : payload.action === "reject"
        ? "REJECTED"
        : payload.action === "request_info"
        ? "ADDITIONAL_INFO_REQUESTED"
        : "MANUAL_VERIFICATION";

    const updatedClaim: CadetClaimRequest = {
      ...existingClaim,
      status: nextStatus,
      adminNotes: payload.adminNotes ?? existingClaim.adminNotes ?? "",
      infoRequestMessage:
        payload.action === "request_info"
          ? payload.infoRequestMessage || existingClaim.infoRequestMessage || ""
          : existingClaim.infoRequestMessage || "",
      selectedInitialPhotoSource:
        payload.selectedInitialPhotoSource || existingClaim.selectedInitialPhotoSource || "historical",
      reviewedBy: actorUid,
      reviewedByName: actorName,
      reviewedAt: nowIso,
      updatedAt: nowIso,
      history: [
        ...(Array.isArray(existingClaim.history) ? existingClaim.history : []),
        {
          action: `ADMIN_${payload.action.toUpperCase()}`,
          actor: actorName,
          note: payload.adminNotes || payload.infoRequestMessage || "",
          timestamp: nowIso,
        },
      ],
    };

    if (payload.action !== "approve") {
      await setDoc(claimRef, updatedClaim, { merge: true });
      return { claim: updatedClaim };
    }

    // Approve path: hydrate historical central_cadet_records, create cadet_profiles, profileLink, photoHistory, and public verification
    const recSnap = await getDoc(doc(db, "central_cadet_records", existingClaim.cadetRecordId)).catch(() => null);
    let baseRecord: CentralCadetRecord | null = recSnap?.exists()
      ? (recSnap.data() as CentralCadetRecord)
      : null;
    if (!baseRecord) {
      const staticMatch = PUBLIC_CENTRAL_CADET_REGISTRY.find(
        (e) => e.id === existingClaim.cadetRecordId || e.cadetNumber === existingClaim.cadetNumber
      );
      if (staticMatch) baseRecord = buildCentralRecordFromStaticEntry(staticMatch);
    }
    if (!baseRecord) {
      throw new Error("Referenced historical Central Cadet record not found.");
    }

    const permUserId =
      existingClaim.submittedPermanentUserId || derivePermanentUserId(existingClaim.submittedUserId);
    const historicalPhoto = baseRecord.originalPhotoUrl || baseRecord.profilePhotoUrl || "";
    const submittedPhoto = existingClaim.verificationDetails?.submittedPhotoUrl || "";
    const activePhoto =
      payload.selectedInitialPhotoSource === "submitted" && submittedPhoto
        ? submittedPhoto
        : historicalPhoto || submittedPhoto || "";

    const officialCadetNumber = baseRecord.officialCadetNumber || baseRecord.cadetNumber;
    const activeCadetNumber = baseRecord.linkedProfileCadetNumber || officialCadetNumber;

    const updatedRecord: CentralCadetRecord = {
      ...baseRecord,
      officialCadetNumber,
      linkedProfileCadetNumber: activeCadetNumber,
      claimStatus: "CLAIMED",
      claimedByUserId: existingClaim.submittedUserId,
      claimedByPermanentUserId: permUserId,
      linkedCadetProfileId: existingClaim.submittedUserId,
      claimedAt: nowIso,
      claimApprovedBy: actorUid,
      claimApprovedByName: actorName,
      originalPhotoUrl: historicalPhoto,
      currentPhotoUrl: activePhoto,
      photoVersion: baseRecord.photoVersion || 1,
      photoApprovalStatus: "APPROVED",
      updatedAt: nowIso,
    };

    const cadetStatusVal = updatedRecord.isFormerCadet ? "Ex-Cadet" : "Active Cadet";
    const cadetProfile = {
      id: existingClaim.submittedUserId,
      userId: existingClaim.submittedUserId,
      permanentUserId: permUserId,
      centralRecordId: updatedRecord.internalRecordId,
      cadetNumber: activeCadetNumber,
      officialCadetNumber,
      currentProfileCadetNumber: activeCadetNumber,
      publicVerificationId: `BNCC-VRF-${sanitizeDocKey(activeCadetNumber)}`,
      fullNameEnglish: updatedRecord.fullName || existingClaim.submittedFullName,
      fullNameBangla: updatedRecord.banglaName || "",
      photoUrl: activePhoto,
      originalPhotoUrl: historicalPhoto,
      currentPhotoUrl: activePhoto,
      publicPhotoApproved: true,
      wing: updatedRecord.wing || "Army Wing",
      regiment: "BNCC",
      battalion: updatedRecord.batch ? `Batch: ${updatedRecord.batch}` : "15 BNCC Battalion",
      company: updatedRecord.institution || "Cox's Bazar City College",
      institution: updatedRecord.institution || "Cox's Bazar City College",
      platoon: updatedRecord.platoonResponsibility || updatedRecord.batch || "City College Platoon",
      joiningDate: updatedRecord.servicePeriod || updatedRecord.batch || nowIso.slice(0, 10),
      currentRank: updatedRecord.rank || "Cadet",
      currentAppointment: updatedRecord.currentOrFormerStatus || cadetStatusVal,
      cadetStatus: cadetStatusVal,
      verificationStatus: "Verified",
      previousUnitInfo: updatedRecord.additionalServiceRecords || "",
      approvedByUid: actorUid,
      approvedByName: actorName,
      approvedAt: nowIso,
      createdAt: nowIso,
      updatedAt: nowIso,
    };

    const profileLink: CadetProfileLink = {
      id: `LNK-${existingClaim.submittedUserId}-${updatedRecord.internalRecordId}`,
      userId: existingClaim.submittedUserId,
      permanentUserId: permUserId,
      cadetRecordId: updatedRecord.internalRecordId,
      cadetProfileId: existingClaim.submittedUserId,
      cadetNumber: activeCadetNumber,
      officialCadetNumber,
      linkedAt: nowIso,
      linkedBy: actorUid,
      linkedByName: actorName,
      claimRequestId: updatedClaim.id,
      status: "ACTIVE",
    };

    const photoHistory: CadetPhotoHistoryEntry[] = [];
    if (historicalPhoto) {
      photoHistory.push({
        id: makeFallbackId("PHT"),
        cadetRecordId: updatedRecord.internalRecordId,
        cadetNumber: updatedRecord.cadetNumber,
        userId: existingClaim.submittedUserId,
        previousPhotoUrl: "",
        previousPhotoRef: "",
        photoUrl: historicalPhoto,
        storageReference: updatedRecord.originalPhotoRef || historicalPhoto,
        photoType: "ORIGINAL",
        uploadedAt: nowIso,
        uploadedBy: actorUid,
        uploadedByName: actorName,
        fileName: "historical_archive_photo.jpg",
        fileSize: 0,
        imageType: "image/jpeg",
        approvalStatus: "APPROVED",
        versionNumber: 1,
      });
    }

    const publicVerification = {
      id: cadetProfile.publicVerificationId,
      cadetProfileId: cadetProfile.id,
      publicVerificationId: cadetProfile.publicVerificationId,
      cadetNumber: cadetProfile.cadetNumber,
      fullNameEnglish: cadetProfile.fullNameEnglish,
      fullNameBangla: cadetProfile.fullNameBangla,
      photoUrl: activePhoto,
      publicPhotoApproved: true,
      wing: cadetProfile.wing,
      regiment: cadetProfile.regiment,
      battalion: cadetProfile.battalion,
      company: cadetProfile.company,
      institution: cadetProfile.institution,
      platoon: cadetProfile.platoon,
      currentRank: cadetProfile.currentRank,
      currentAppointment: cadetProfile.currentAppointment,
      cadetStatus: cadetProfile.cadetStatus,
      verificationStatus: "Verified",
      joiningDate: cadetProfile.joiningDate,
      endDate: updatedRecord.isFormerCadet ? "Completed" : "",
      updatedAt: nowIso,
    };

    data = {
      claim: updatedClaim,
      record: updatedRecord,
      profileLink,
      photoHistory,
      cadetProfile,
      publicVerification,
    };
  }

  // Mirror approved link & photo metadata into Firestore collections when Admin is signed in via Firebase
  if (hasLiveFirebaseUser() && data) {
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
        officialCadetNumber: data.cadetProfile.officialCadetNumber || data.cadetProfile.cadetNumber,
        currentProfileCadetNumber: data.cadetProfile.currentProfileCadetNumber || data.cadetProfile.cadetNumber,
        photoURL: data.cadetProfile.photoUrl || "",
        role:
          data.cadetProfile.cadetStatus === "Active Cadet" || data.cadetProfile.cadetStatus === "Ex-Cadet"
            ? "cadet"
            : "user",
        updatedAt: new Date().toISOString(),
      }).catch(() => {});
    }
    if (data.userProfile) {
      await setDoc(doc(db, "user_profiles", data.userProfile.uid), data.userProfile, {
        merge: true,
      }).catch(() => {});
    }
    if (data.publicVerification) {
      const pubKeys = Array.from(
        new Set(
          [
            data.publicVerification.cadetNumber,
            data.publicVerification.publicVerificationId,
            data.publicVerification.officialCadetNumber,
            data.publicVerification.officialCadetNumber
              ? `BNCC-VRF-${data.publicVerification.officialCadetNumber}`
              : "",
          ]
            .map((k) => sanitizeDocKey(String(k || "")))
            .filter(Boolean)
        )
      );
      await Promise.all(
        pubKeys.map((pk) =>
          setDoc(doc(db, "public_cadet_verifications", pk), data.publicVerification, {
            merge: true,
          }).catch(() => {})
        )
      );
    }
  }

  return data;
}

export async function adminDisconnectCentralClaim(
  recordId: string,
  reason: string
): Promise<{ success: boolean; record: CentralCadetRecord; unlinkedUserId?: string }> {
  let result: any = null;
  try {
    const res = await centralApiFetchWithRecovery(
      `/api/admin/central-cadets/${encodeURIComponent(recordId)}/disconnect`,
      {
        method: "POST",
        body: JSON.stringify({ reason }),
      },
      { "Content-Type": "application/json" }
    );
    result = await parseCentralResponseJson(res, "Failed to disconnect linked account.");
  } catch (err: any) {
    if (!(await waitForLiveFirebaseUser())) throw err;
    const recRef = doc(db, "central_cadet_records", recordId);
    const snap = await getDoc(recRef);
    if (!snap.exists()) throw new Error("Central Cadet record not found.");
    const prev = snap.data() as CentralCadetRecord;
    const linkedUid = prev.claimedByUserId || "";
    const nowIso = new Date().toISOString();
    const updatedRec: CentralCadetRecord = {
      ...prev,
      claimStatus: "UNCLAIMED",
      claimedByUserId: null,
      claimedByPermanentUserId: null,
      linkedCadetProfileId: null,
      linkedProfileCadetNumber: undefined,
      claimedAt: null,
      claimApprovedBy: null,
      claimApprovedByName: null,
      updatedAt: nowIso,
    };
    await setDoc(recRef, updatedRec, { merge: true });
    result = { success: true, record: updatedRec, unlinkedUserId: linkedUid };
  }

  if (hasLiveFirebaseUser() && result?.record) {
    const nowIso = new Date().toISOString();
    await setDoc(doc(db, "central_cadet_records", recordId), result.record, { merge: true }).catch(() => {});
    if (result.unlinkedUserId) {
      await updateDoc(doc(db, "users", result.unlinkedUserId), {
        cadetStatus: "Standard User",
        cadetProfileId: "",
        cadetNumber: "",
        officialCadetNumber: "",
        currentProfileCadetNumber: "",
        updatedAt: nowIso,
      }).catch(() => {});
      await updateDoc(doc(db, "cadet_profiles", result.unlinkedUserId), {
        verificationStatus: "Revoked",
        cadetStatus: "Standard User",
        revocationReason: reason,
        updatedAt: nowIso,
      }).catch(() => {});
    }
  }
  return result;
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
  try {
    const res = await centralApiFetchWithRecovery(
      `/api/admin/central-cadets/photo-history?${params.toString()}`
    );
    return await parseCentralResponseJson(res, "Failed to load photograph history.");
  } catch (err: any) {
    if (!(await waitForLiveFirebaseUser())) throw err;
    const [photoSnap, recordsSnap] = await Promise.all([
      getDocs(collection(db, "cadet_photo_history")).catch(() => null),
      getDocs(collection(db, "central_cadet_records")).catch(() => null),
    ]);
    const recMap = new Map<string, CentralCadetRecord>();
    recordsSnap?.docs.forEach((d) => {
      const r = d.data() as CentralCadetRecord;
      const recId = r?.internalRecordId || d.id;
      if (recId) recMap.set(recId, { ...r, internalRecordId: recId });
    });
    const rawEntries = (photoSnap?.docs.map((d) => ({ id: d.id, ...(d.data() as any) })) || []) as CadetPhotoHistoryEntry[];
    const enriched = rawEntries.map((entry) => {
      const rec = recMap.get(entry.cadetRecordId);
      return {
        ...entry,
        cadetName: rec?.fullName || entry.uploadedByName || entry.cadetNumber,
        batch: rec?.batch || "",
        permanentUserId: derivePermanentUserId(entry.userId),
        originalPhotoUrl: rec?.originalPhotoUrl || rec?.profilePhotoUrl || "",
        currentActivePhotoUrl: rec?.currentPhotoUrl || rec?.profilePhotoUrl || entry.photoUrl,
      };
    });
    const qLower = String(filters?.q || "").trim().toLowerCase();
    const filtered = enriched.filter((e) => {
      if (filters?.status && e.approvalStatus !== filters.status) return false;
      if (filters?.photoType && e.photoType !== filters.photoType) return false;
      if (qLower) {
        const hay = `${e.cadetNumber} ${e.cadetName} ${e.batch} ${e.userId}`.toLowerCase();
        if (!hay.includes(qLower)) return false;
      }
      return true;
    });
    filtered.sort((a, b) => String(b.uploadedAt || "").localeCompare(String(a.uploadedAt || "")));
    return {
      entries: filtered,
      summary: {
        total: enriched.length,
        originalCount: enriched.filter((e) => e.photoType === "ORIGINAL").length,
        userUploadedCount: enriched.filter((e) => e.photoType === "USER_UPLOADED").length,
        pendingCount: enriched.filter((e) => e.approvalStatus === "PENDING").length,
        restoredCount: enriched.filter((e) => e.approvalStatus === "RESTORED").length,
      },
    };
  }
}

export async function adminReviewPhotoHistory(
  photoId: string,
  payload: { action: "approve" | "reject" | "restore"; reviewNote?: string }
): Promise<{
  entry: CadetPhotoHistoryEntry;
  record?: CentralCadetRecord | null;
}> {
  let data: any = null;
  try {
    const res = await centralApiFetchWithRecovery(
      `/api/admin/central-cadets/photo-history/${encodeURIComponent(photoId)}/review`,
      {
        method: "PATCH",
        body: JSON.stringify(payload),
      },
      { "Content-Type": "application/json" }
    );
    data = await parseCentralResponseJson(res, "Failed to update photograph status.");
  } catch (err: any) {
    if (!(await waitForLiveFirebaseUser())) throw err;
    const entrySnap = await getDoc(doc(db, "cadet_photo_history", photoId));
    if (!entrySnap.exists()) throw new Error("Photo history entry not found.");
    const prev = entrySnap.data() as CadetPhotoHistoryEntry;
    const nowIso = new Date().toISOString();
    const session = getSession();
    const nextApprovalStatus =
      payload.action === "approve" ? "APPROVED" : payload.action === "reject" ? "REJECTED" : "RESTORED";
    const entry: CadetPhotoHistoryEntry = {
      ...prev,
      approvalStatus: nextApprovalStatus,
      reviewNote: payload.reviewNote || prev.reviewNote || "",
      reviewedBy: auth.currentUser?.uid || session?.uid || "admin",
      reviewedByName: session?.name || "Administrator",
      reviewedAt: nowIso,
    };
    const recSnap = prev.cadetRecordId
      ? await getDoc(doc(db, "central_cadet_records", prev.cadetRecordId)).catch(() => null)
      : null;
    let record: CentralCadetRecord | null = recSnap?.exists()
      ? (recSnap.data() as CentralCadetRecord)
      : null;
    if (record) {
      if (payload.action === "restore") {
        const orig = record.originalPhotoUrl || record.profilePhotoUrl || "";
        record = { ...record, currentPhotoUrl: orig, photoApprovalStatus: "RESTORED", updatedAt: nowIso };
      } else if (payload.action === "approve") {
        record = { ...record, currentPhotoUrl: prev.photoUrl, photoApprovalStatus: "APPROVED", updatedAt: nowIso };
      } else if (payload.action === "reject") {
        record = { ...record, photoApprovalStatus: "REJECTED", updatedAt: nowIso };
      }
    }
    data = { entry, record };
  }

  if (hasLiveFirebaseUser() && data) {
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
  try {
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
  } catch (err: any) {
    if (!(await waitForLiveFirebaseUser())) throw err;
    const ref = doc(db, "central_cadet_records", recordId);
    const snap = await getDoc(ref);
    if (!snap.exists()) throw new Error("Central Cadet record not found.");
    const prev = snap.data() as CentralCadetRecord;
    const nowIso = new Date().toISOString();
    const session = getSession();
    const next: CentralCadetRecord = {
      ...prev,
      userSubmittedUpdates: {
        pending: {},
        approved:
          decision === "approve"
            ? { ...(prev.userSubmittedUpdates?.approved || {}), ...(prev.userSubmittedUpdates?.pending || {}) }
            : prev.userSubmittedUpdates?.approved || {},
        status: decision === "approve" ? "APPROVED" : "REJECTED",
        lastReviewedAt: nowIso,
        reviewedBy: session?.name || "Administrator",
        reviewNote: reviewNote || "",
      },
      updatedAt: nowIso,
    };
    await setDoc(ref, next, { merge: true });
    return next;
  }
}

// =========================================================================
// COORDINATED USER ACCOUNT & COMPLETE CADET RECORD DELETION CLIENT API
// =========================================================================

async function deleteFirestoreQueryMatches(
  collectionName: string,
  fieldName: string,
  fieldValue: string
): Promise<void> {
  if (!fieldValue || !hasLiveFirebaseUser()) return;
  const snap = await getDocs(
    query(collection(db, collectionName), where(fieldName, "==", fieldValue))
  );
  if (snap.empty) return;
  let batch = writeBatch(db);
  let opCount = 0;
  for (const d of snap.docs) {
    batch.delete(d.ref);
    opCount += 1;
    if (opCount >= 400) {
      await batch.commit();
      batch = writeBatch(db);
      opCount = 0;
    }
  }
  if (opCount > 0) {
    await batch.commit();
  }
}

async function cleanupFirestoreAccountData(params: {
  uid: string;
  applicantIds?: string[];
  centralRecordId?: string;
  permanentDeleteCentral?: boolean;
}): Promise<string | undefined> {
  if (!(await waitForLiveFirebaseUser())) return undefined;
  const errors: string[] = [];
  const { uid, applicantIds = [], centralRecordId, permanentDeleteCentral } = params;

  const safeRun = async (label: string, fn: () => Promise<void>) => {
    try {
      await fn();
    } catch (err: any) {
      errors.push(`${label}: ${err?.message || "Firestore permission or network error"}`);
    }
  };

  if (uid) {
    await Promise.all([
      safeRun("users", () => deleteDoc(doc(db, "users", uid))),
      safeRun("user_profiles", () => deleteDoc(doc(db, "user_profiles", uid))),
      safeRun("cadet_profiles", () => deleteDoc(doc(db, "cadet_profiles", uid))),
      safeRun("applicants(ownerUid)", () => deleteFirestoreQueryMatches("applicants", "ownerUid", uid)),
      safeRun("cadet_profile_links", () => deleteFirestoreQueryMatches("cadet_profile_links", "userId", uid)),
      safeRun("cadet_claim_requests", () => deleteFirestoreQueryMatches("cadet_claim_requests", "submittedUserId", uid)),
      safeRun("cadet_service_records", () => deleteFirestoreQueryMatches("cadet_service_records", "userId", uid)),
      safeRun("cadet_rank_history", () => deleteFirestoreQueryMatches("cadet_rank_history", "userId", uid)),
      safeRun("cadet_training_records", () => deleteFirestoreQueryMatches("cadet_training_records", "userId", uid)),
      safeRun("cadet_attendance", () => deleteFirestoreQueryMatches("cadet_attendance", "userId", uid)),
      safeRun("cadet_certificates", () => deleteFirestoreQueryMatches("cadet_certificates", "userId", uid)),
      safeRun("cadet_achievements", () => deleteFirestoreQueryMatches("cadet_achievements", "userId", uid)),
      safeRun("cadet_documents", () => deleteFirestoreQueryMatches("cadet_documents", "userId", uid)),
      safeRun("cadet_activities", () => deleteFirestoreQueryMatches("cadet_activities", "userId", uid)),
      safeRun("cadet_profile_number_history", () =>
        deleteFirestoreQueryMatches("cadet_profile_number_history", "userId", uid)
      ),
      safeRun("public_cadet_verifications", () =>
        deleteFirestoreQueryMatches("public_cadet_verifications", "cadetProfileId", uid)
      ),
    ]);
  }

  for (const appId of applicantIds) {
    if (appId) {
      await safeRun(`applicants(${appId})`, () => deleteDoc(doc(db, "applicants", appId)));
    }
  }

  if (centralRecordId) {
    if (permanentDeleteCentral) {
      await Promise.all([
        safeRun("central_cadet_records", () =>
          deleteDoc(doc(db, "central_cadet_records", centralRecordId))
        ),
        safeRun("cadet_photo_history", () =>
          deleteFirestoreQueryMatches("cadet_photo_history", "cadetRecordId", centralRecordId)
        ),
        safeRun("cadet_record_history", () =>
          deleteFirestoreQueryMatches("cadet_record_history", "cadetRecordId", centralRecordId)
        ),
        safeRun("cadet_claim_requests(central)", () =>
          deleteFirestoreQueryMatches("cadet_claim_requests", "cadetRecordId", centralRecordId)
        ),
        safeRun("cadet_profile_links(central)", () =>
          deleteFirestoreQueryMatches("cadet_profile_links", "cadetRecordId", centralRecordId)
        ),
      ]);
    } else {
      await safeRun("central_cadet_records(unlink)", async () => {
        const recRef = doc(db, "central_cadet_records", centralRecordId);
        const snap = await getDoc(recRef);
        if (snap.exists()) {
          const d = snap.data() as CentralCadetRecord;
          const origPhoto = d.originalPhotoUrl || d.profilePhotoUrl || "";
          await updateDoc(recRef, {
            claimStatus: "UNCLAIMED",
            claimedByUserId: null,
            claimedByPermanentUserId: null,
            linkedCadetProfileId: null,
            linkedProfileCadetNumber: "",
            claimedAt: null,
            claimApprovedBy: null,
            claimApprovedByName: null,
            currentPhotoUrl: origPhoto,
            photoVersion: 1,
            updatedAt: new Date().toISOString(),
          });
        }
      });
    }
  }

  return errors.length > 0 ? errors.join("; ") : undefined;
}

function makeFirestoreDeletionRefId(prefix: string): string {
  const stamp = new Date().toISOString().slice(0, 10).replace(/-/g, "");
  const rand = Math.random().toString(36).slice(2, 8).toUpperCase();
  return `${prefix}-${stamp}-${rand}`;
}

function isProtectedAdminAccount(
  userRec: any,
  resolvedUid: string | null
): { isProtected: boolean; reason?: string } {
  const actorUid = auth.currentUser?.uid || getSession()?.uid || "";
  const emailLower = String(userRec?.email || "").trim().toLowerCase();
  const roleLower = String(userRec?.role || "").trim().toLowerCase();
  if (resolvedUid && actorUid && resolvedUid === actorUid) {
    return {
      isProtected: true,
      reason: "You cannot delete the currently signed-in Administrator account.",
    };
  }
  if (roleLower === "super_admin" || (emailLower && emailLower === SUPER_ADMIN_EMAIL)) {
    return {
      isProtected: true,
      reason: "Primary Super Admin accounts are protected from portal deletion.",
    };
  }
  return { isProtected: false };
}

async function safeQueryDocs(
  collectionName: string,
  fieldName: string,
  fieldValue?: string | null
) {
  if (!fieldValue) return [];
  const snap = await getDocs(
    query(collection(db, collectionName), where(fieldName, "==", fieldValue))
  ).catch(() => null);
  return snap ? snap.docs.map((d) => ({ id: d.id, ...(d.data() as any) })) : [];
}

function dedupeByDocId<T extends { id?: string }>(items: T[]): T[] {
  const map = new Map<string, T>();
  for (const item of items) {
    const key = String(item?.id || Math.random());
    if (!map.has(key)) map.set(key, item);
  }
  return Array.from(map.values());
}

async function buildFirestoreDeletionPreview(
  targetType: DeletionTargetType,
  targetId: string
): Promise<DeletionPreviewResponse> {
  let centralRecord: CentralCadetRecord | null = null;
  let resolvedUid: string | null = null;

  if (targetType === "central_record") {
    const recSnap = await getDoc(doc(db, "central_cadet_records", targetId)).catch(() => null);
    if (recSnap?.exists()) {
      centralRecord = { ...(recSnap.data() as CentralCadetRecord), internalRecordId: recSnap.id };
    } else {
      const staticEntry = PUBLIC_CENTRAL_CADET_REGISTRY.find((e) => e.id === targetId);
      if (staticEntry) centralRecord = buildCentralRecordFromStaticEntry(staticEntry);
    }
    resolvedUid = centralRecord?.claimedByUserId || null;
  } else {
    resolvedUid = targetId;
  }

  const [userSnap, userProfSnap, cadetProfSnap, claimedByUidDocs] = await Promise.all([
    resolvedUid ? getDoc(doc(db, "users", resolvedUid)).catch(() => null) : Promise.resolve(null),
    resolvedUid ? getDoc(doc(db, "user_profiles", resolvedUid)).catch(() => null) : Promise.resolve(null),
    resolvedUid ? getDoc(doc(db, "cadet_profiles", resolvedUid)).catch(() => null) : Promise.resolve(null),
    !centralRecord && resolvedUid
      ? safeQueryDocs("central_cadet_records", "claimedByUserId", resolvedUid)
      : Promise.resolve([]),
  ]);

  const userRec = userSnap?.exists() ? { id: userSnap.id, ...(userSnap.data() as any) } : null;
  const userProfile = userProfSnap?.exists()
    ? { id: userProfSnap.id, ...(userProfSnap.data() as any) }
    : null;
  const cadetProfile = cadetProfSnap?.exists()
    ? { id: cadetProfSnap.id, ...(cadetProfSnap.data() as any) }
    : null;

  if (!centralRecord && claimedByUidDocs.length > 0) {
    const first = claimedByUidDocs[0];
    centralRecord = { ...first, internalRecordId: first.internalRecordId || first.id };
  } else if (!centralRecord && cadetProfile?.centralRecordId) {
    const cSnap = await getDoc(doc(db, "central_cadet_records", cadetProfile.centralRecordId)).catch(
      () => null
    );
    if (cSnap?.exists()) {
      centralRecord = { ...(cSnap.data() as CentralCadetRecord), internalRecordId: cSnap.id };
    }
  }

  const applicantDocSnap =
    !userRec && !cadetProfile && !centralRecord && targetType !== "central_record"
      ? await getDoc(doc(db, "applicants", targetId)).catch(() => null)
      : null;
  const ownerApplicants = resolvedUid
    ? await safeQueryDocs("applicants", "ownerUid", resolvedUid)
    : [];
  const matchedApplicants = dedupeByDocId([
    ...ownerApplicants,
    ...(applicantDocSnap?.exists()
      ? [{ id: applicantDocSnap.id, ...(applicantDocSnap.data() as any) }]
      : []),
  ]);

  if (!centralRecord && !cadetProfile && !userRec && !userProfile && matchedApplicants.length === 0) {
    throw new Error("Target user or cadet record was not found in Firestore.");
  }

  const centralId = centralRecord?.internalRecordId || null;

  const [
    claimsByUser,
    claimsByCentral,
    linksByUser,
    linksByCentral,
    numHistByUser,
    numHistByCentral,
    photoHistByUser,
    photoHistByCentral,
    serviceRecords,
    trainingRecords,
    attendance,
    certificates,
    achievements,
    documents,
    activities,
  ] = await Promise.all([
    safeQueryDocs("cadet_claim_requests", "submittedUserId", resolvedUid),
    safeQueryDocs("cadet_claim_requests", "cadetRecordId", centralId),
    safeQueryDocs("cadet_profile_links", "userId", resolvedUid),
    safeQueryDocs("cadet_profile_links", "cadetRecordId", centralId),
    safeQueryDocs("cadet_profile_number_history", "userId", resolvedUid),
    safeQueryDocs("cadet_profile_number_history", "centralRecordId", centralId),
    safeQueryDocs("cadet_photo_history", "userId", resolvedUid),
    safeQueryDocs("cadet_photo_history", "cadetRecordId", centralId),
    safeQueryDocs("cadet_service_records", "userId", resolvedUid),
    safeQueryDocs("cadet_training_records", "userId", resolvedUid),
    safeQueryDocs("cadet_attendance", "userId", resolvedUid),
    safeQueryDocs("cadet_certificates", "userId", resolvedUid),
    safeQueryDocs("cadet_achievements", "userId", resolvedUid),
    safeQueryDocs("cadet_documents", "userId", resolvedUid),
    safeQueryDocs("cadet_activities", "userId", resolvedUid),
  ]);

  const claimRequests = dedupeByDocId([...claimsByUser, ...claimsByCentral]);
  const profileLinks = dedupeByDocId([...linksByUser, ...linksByCentral]);
  const numberHistory = dedupeByDocId([...numHistByUser, ...numHistByCentral]);
  const photoHistory = dedupeByDocId([...photoHistByUser, ...photoHistByCentral]);

  const protection = isProtectedAdminAccount(userRec, resolvedUid);
  const uniquePhotos = new Set<string>();
  for (const p of photoHistory) {
    if (p?.photoUrl) uniquePhotos.add(p.photoUrl);
  }
  if (cadetProfile?.currentPhotoUrl) uniquePhotos.add(cadetProfile.currentPhotoUrl);
  if (cadetProfile?.photoUrl) uniquePhotos.add(cadetProfile.photoUrl);
  if (centralRecord?.originalPhotoUrl) uniquePhotos.add(centralRecord.originalPhotoUrl);
  if (centralRecord?.profilePhotoUrl) uniquePhotos.add(centralRecord.profilePhotoUrl);
  if (userProfile?.photoURL) uniquePhotos.add(userProfile.photoURL);
  if (userRec?.photoURL) uniquePhotos.add(userRec.photoURL);

  const userUploadedCount = photoHistory.filter((p) => p?.photoType === "USER_UPLOADED").length;
  const session = getSession();
  const canDeletePerm =
    session?.role === "super_admin" ||
    String(auth.currentUser?.email || "").trim().toLowerCase() === SUPER_ADMIN_EMAIL ||
    Boolean(session?.permissions?.canDelete);

  const officialNo =
    cadetProfile?.officialCadetNumber ||
    centralRecord?.officialCadetNumber ||
    centralRecord?.cadetNumber ||
    userRec?.officialCadetNumber ||
    "Not Assigned";
  const currentProfileNo =
    cadetProfile?.currentProfileCadetNumber ||
    cadetProfile?.cadetNumber ||
    centralRecord?.linkedProfileCadetNumber ||
    userRec?.currentProfileCadetNumber ||
    userRec?.cadetNumber ||
    "None";

  return {
    targetType,
    targetId,
    cadetName:
      cadetProfile?.fullNameEnglish ||
      centralRecord?.fullName ||
      userProfile?.fullNameEnglish ||
      userRec?.displayName ||
      matchedApplicants[0]?.fullNameEnglish ||
      "Unnamed Record",
    email:
      userRec?.email ||
      userProfile?.email ||
      centralRecord?.emailAddress ||
      matchedApplicants[0]?.studentEmail ||
      "",
    userId: resolvedUid,
    permanentUserId:
      cadetProfile?.permanentUserId ||
      userRec?.permanentUserId ||
      centralRecord?.claimedByPermanentUserId ||
      (resolvedUid ? derivePermanentUserId(resolvedUid) : null),
    centralRecordId: centralId,
    officialCadetNumber: officialNo,
    currentProfileCadetNumber: currentProfileNo,
    idCardNumber:
      cadetProfile?.idCardNumber || centralRecord?.idCardNumber || userRec?.idCardNumber || "",
    accountStatus: resolvedUid
      ? userRec?.accountStatus || (userRec?.isActive === false ? "Suspended" : "Active")
      : "No Linked User Account",
    linkedProfileStatus: centralRecord
      ? `${centralRecord.claimStatus}${cadetProfile ? ` · ${cadetProfile.cadetStatus}` : ""}`
      : cadetProfile
      ? cadetProfile.cadetStatus
      : "Unlinked Profile",
    associatedPhotoCount: uniquePhotos.size,
    userUploadedPhotoCount: userUploadedCount,
    originalHistoricalPhotoPresent: Boolean(
      centralRecord?.originalPhotoUrl || centralRecord?.profilePhotoUrl
    ),
    dependentCounts: {
      cadetProfiles: cadetProfile ? 1 : 0,
      claimRequests: claimRequests.length,
      profileLinks: profileLinks.length,
      numberHistory: numberHistory.length,
      serviceRecords: serviceRecords.length,
      trainingRecords: trainingRecords.length,
      attendance: attendance.length,
      certificates: certificates.length,
      achievements: achievements.length,
      documents: documents.length,
      activities: activities.length,
      applicants: matchedApplicants.length,
    },
    canDeleteUserAccount: !protection.isProtected && Boolean(resolvedUid),
    canPermanentDelete:
      !protection.isProtected &&
      canDeletePerm &&
      Boolean(centralRecord || cadetProfile || resolvedUid),
    isProtectedAdmin: protection.isProtected,
    protectionReason: protection.reason,
    deletionCategoriesAccountOnly: [
      "User login identity & authentication revocation",
      "User Personal Profile & Portal User account",
      "Linked active Cadet Profile & service/rank/training/attendance/certificates/documents",
      "Verification claim requests, 1-to-1 profile links & number change logs",
      "User-uploaded replacement profile photographs",
      centralRecord
        ? "Reverts Central Historical Record back to UNCLAIMED (Original historical archive & original photo are PRESERVED)"
        : "No historical Central Cadet archive record affected",
    ],
    deletionCategoriesPermanent: [
      "Historical record in Central Cadet Database (IRREVERSIBLE)",
      "Original Historical Photograph metadata & versioned photo history",
      "User login identity, personal profile, portal account & applicant dossier",
      "Linked Cadet Profile & all service/rank/training/attendance/certificates/documents",
      "All claim requests, profile links & number history",
    ],
  };
}

export async function adminFetchDeletionPreview(
  targetType: DeletionTargetType,
  targetId: string
): Promise<DeletionPreviewResponse> {
  try {
    const res = await centralApiFetchWithRecovery(
      `/api/admin/deletion-preview?targetType=${encodeURIComponent(
        targetType
      )}&targetId=${encodeURIComponent(targetId)}`
    );
    return await parseCentralResponseJson(res, "Failed to load deletion preview.");
  } catch (err: any) {
    await assertFirebaseAdminFallbackOrThrow(err);
    return buildFirestoreDeletionPreview(targetType, targetId);
  }
}

export async function adminDeleteUserAccount(
  uid: string,
  reason?: string
): Promise<DeletionExecutionResponse> {
  let data: DeletionExecutionResponse | null = null;
  let usedFirestoreOnly = false;
  try {
    const res = await centralApiFetchWithRecovery(
      `/api/admin/users/${encodeURIComponent(uid)}/delete-account`,
      {
        method: "POST",
        body: JSON.stringify({ reason: reason || "Admin account removal" }),
      },
      { "Content-Type": "application/json" }
    );
    data = (await parseCentralResponseJson(
      res,
      "Failed to delete user account."
    )) as DeletionExecutionResponse;
  } catch (err: any) {
    await assertFirebaseAdminFallbackOrThrow(err);
    usedFirestoreOnly = true;

    const preview = await buildFirestoreDeletionPreview("user", uid);
    if (preview.isProtectedAdmin) {
      throw new Error(preview.protectionReason || "Protected administrator account cannot be deleted.");
    }

    // Delete USER_UPLOADED photo history entries while keeping ORIGINAL historical photos
    const userPhotoSnap = await getDocs(
      query(collection(db, "cadet_photo_history"), where("userId", "==", uid))
    ).catch(() => null);
    let removedUserPhotos = 0;
    if (userPhotoSnap && !userPhotoSnap.empty) {
      for (const d of userPhotoSnap.docs) {
        if ((d.data() as any)?.photoType === "USER_UPLOADED") {
          await deleteDoc(d.ref).catch(() => {});
          removedUserPhotos += 1;
        }
      }
    }

    const warning = await cleanupFirestoreAccountData({
      uid,
      centralRecordId: preview.centralRecordId || undefined,
      permanentDeleteCentral: false,
    });

    const nowIso = new Date().toISOString();
    const deletionRefId = makeFirestoreDeletionRefId("DEL-USR");
    const session = getSession();
    const actorUid = auth.currentUser?.uid || session?.uid || "admin";
    const actorRole = session?.role || "admin";
    const removedCounts: Record<string, number> = {
      users: 1,
      cadetProfiles: preview.dependentCounts.cadetProfiles,
      claimRequests: preview.dependentCounts.claimRequests,
      profileLinks: preview.dependentCounts.profileLinks,
      numberHistory: preview.dependentCounts.numberHistory,
      serviceRecords: preview.dependentCounts.serviceRecords,
      trainingRecords: preview.dependentCounts.trainingRecords,
      attendance: preview.dependentCounts.attendance,
      certificates: preview.dependentCounts.certificates,
      achievements: preview.dependentCounts.achievements,
      documents: preview.dependentCounts.documents,
      activities: preview.dependentCounts.activities,
      applicants: preview.dependentCounts.applicants,
      userUploadedPhotos: removedUserPhotos,
    };
    const auditRecord: AdminDeletionAuditRecord = {
      id: deletionRefId,
      deletionRefId,
      operation: "DELETE_USER_ACCOUNT",
      targetType: "user",
      actorUid,
      actorRole,
      timestamp: nowIso,
      removedCountsSummary: removedCounts,
    };

    await setDoc(doc(db, "admin_deletion_audit_logs", deletionRefId), auditRecord).catch(() => {});

    return {
      success: true,
      operation: "DELETE_USER_ACCOUNT",
      deletionRefId,
      deletedUserId: uid,
      unlinkedCentralRecordId: preview.centralRecordId || null,
      deletedEmail: preview.email || null,
      removedCategories: preview.deletionCategoriesAccountOnly,
      removedCounts,
      deletedFilesCount: removedUserPhotos,
      historicalRecordPreserved: Boolean(preview.centralRecordId),
      auditRecord,
      firestoreSyncWarning: warning,
      message: preview.centralRecordId
        ? "User account and profile removed from Firestore; Central Historical Record preserved as UNCLAIMED."
        : "User account and linked profile records removed from Firestore.",
    };
  }

  if (!usedFirestoreOnly && data) {
    const warning = await cleanupFirestoreAccountData({
      uid: data.deletedUserId || uid,
      centralRecordId: data.unlinkedCentralRecordId || undefined,
      permanentDeleteCentral: false,
    });

    if (data.auditRecord && hasLiveFirebaseUser()) {
      await setDoc(
        doc(db, "admin_deletion_audit_logs", data.auditRecord.deletionRefId),
        data.auditRecord
      ).catch(() => {});
    }

    return warning ? { ...data, firestoreSyncWarning: warning } : data;
  }

  throw new Error("Failed to delete user account.");
}

export async function adminPermanentDeleteRecord(
  targetType: "central_record" | "cadet_profile",
  targetId: string,
  payload: {
    reason: string;
    confirmPermanent: boolean;
    secondConfirmation: boolean;
  }
): Promise<DeletionExecutionResponse> {
  const endpoint =
    targetType === "central_record"
      ? `/api/admin/central-cadets/${encodeURIComponent(targetId)}/permanent-delete`
      : `/api/admin/cadet-records/${encodeURIComponent(targetId)}/permanent-delete`;

  let data: DeletionExecutionResponse | null = null;
  let usedFirestoreOnly = false;

  try {
    const res = await centralApiFetchWithRecovery(
      endpoint,
      {
        method: "POST",
        body: JSON.stringify(payload),
      },
      { "Content-Type": "application/json" }
    );
    data = (await parseCentralResponseJson(
      res,
      "Failed to permanently delete Cadet record."
    )) as DeletionExecutionResponse;
  } catch (err: any) {
    await assertFirebaseAdminFallbackOrThrow(err);
    usedFirestoreOnly = true;

    if (!payload.confirmPermanent || !payload.secondConfirmation) {
      throw new Error("Dual confirmation checkboxes are required for permanent deletion.");
    }
    if (!payload.reason || payload.reason.trim().length < 3) {
      throw new Error("Deletion reason is required for permanent erasure.");
    }

    const preview = await buildFirestoreDeletionPreview(targetType, targetId);
    if (preview.isProtectedAdmin) {
      throw new Error(preview.protectionReason || "Protected administrator account cannot be deleted.");
    }

    const warning = await cleanupFirestoreAccountData({
      uid: preview.userId || (targetType === "cadet_profile" ? targetId : ""),
      centralRecordId:
        preview.centralRecordId || (targetType === "central_record" ? targetId : undefined),
      permanentDeleteCentral: true,
    });

    if (preview.centralRecordId) {
      await deleteFirestoreQueryMatches(
        "cadet_profile_number_history",
        "centralRecordId",
        preview.centralRecordId
      ).catch(() => {});
    }

    const nowIso = new Date().toISOString();
    const deletionRefId = makeFirestoreDeletionRefId("DEL-PRM");
    const session = getSession();
    const actorUid = auth.currentUser?.uid || session?.uid || "admin";
    const actorRole = session?.role || "admin";
    const removedCounts: Record<string, number> = {
      centralRecords: preview.centralRecordId ? 1 : 0,
      users: preview.userId ? 1 : 0,
      cadetProfiles: preview.dependentCounts.cadetProfiles,
      claimRequests: preview.dependentCounts.claimRequests,
      profileLinks: preview.dependentCounts.profileLinks,
      numberHistory: preview.dependentCounts.numberHistory,
      serviceRecords: preview.dependentCounts.serviceRecords,
      trainingRecords: preview.dependentCounts.trainingRecords,
      attendance: preview.dependentCounts.attendance,
      certificates: preview.dependentCounts.certificates,
      achievements: preview.dependentCounts.achievements,
      documents: preview.dependentCounts.documents,
      activities: preview.dependentCounts.activities,
      applicants: preview.dependentCounts.applicants,
    };
    const auditRecord: AdminDeletionAuditRecord = {
      id: deletionRefId,
      deletionRefId,
      operation: "PERMANENT_DELETE_RECORD",
      targetType: targetType === "central_record" ? "central_record" : "cadet_profile",
      actorUid,
      actorRole,
      timestamp: nowIso,
      removedCountsSummary: removedCounts,
    };

    await setDoc(doc(db, "admin_deletion_audit_logs", deletionRefId), auditRecord).catch(() => {});

    return {
      success: true,
      operation: "PERMANENT_DELETE_RECORD",
      deletionRefId,
      deletedUserId: preview.userId || null,
      deletedCentralRecordId: preview.centralRecordId || null,
      deletedEmail: preview.email || null,
      removedCategories: preview.deletionCategoriesPermanent,
      removedCounts,
      deletedFilesCount: preview.associatedPhotoCount,
      historicalRecordPreserved: false,
      auditRecord,
      firestoreSyncWarning: warning,
      message: "Cadet record, linked user account, and associated collections permanently removed from Firestore.",
    };
  }

  if (!usedFirestoreOnly && data) {
    const warning = await cleanupFirestoreAccountData({
      uid: data.deletedUserId || (targetType === "cadet_profile" ? targetId : ""),
      centralRecordId:
        data.deletedCentralRecordId || (targetType === "central_record" ? targetId : undefined),
      permanentDeleteCentral: true,
    });

    if (data.auditRecord && hasLiveFirebaseUser()) {
      await setDoc(
        doc(db, "admin_deletion_audit_logs", data.auditRecord.deletionRefId),
        data.auditRecord
      ).catch(() => {});
    }

    return warning ? { ...data, firestoreSyncWarning: warning } : data;
  }

  throw new Error("Failed to permanently delete Cadet record.");
}

export async function adminFetchDeletionAuditLogs(): Promise<AdminDeletionAuditRecord[]> {
  try {
    const res = await centralApiFetchWithRecovery("/api/admin/deletion-audit-logs");
    const data = await parseCentralResponseJson(res, "Failed to load deletion audit logs.");
    return Array.isArray(data?.logs) ? data.logs : [];
  } catch (err: any) {
    await assertFirebaseAdminFallbackOrThrow(err);
    const snap = await getDocs(collection(db, "admin_deletion_audit_logs")).catch(() => null);
    const logs = (snap?.docs.map((d) => ({ id: d.id, ...(d.data() as any) })) ||
      []) as AdminDeletionAuditRecord[];
    logs.sort((a, b) => String(b.timestamp || "").localeCompare(String(a.timestamp || "")));
    return logs;
  }
}

// =========================================================================
// CADET ID CORRECTION, ID CARD NUMBER & DUAL-ADMIN REASSIGNMENT CLIENT API
// =========================================================================

function toFirestoreIdentityRequestDoc(req: CadetIdentityCorrectionRequest) {
  return {
    ...req,
    requestType: req.requestType === "REASSIGN_NUMBER" ? "ACCOUNT_REASSIGNMENT" : req.requestType,
    status: req.status === "PENDING_SECOND_APPROVAL" ? "PENDING_SECOND_ADMIN" : req.status,
    createdAt: req.requestedAt || new Date().toISOString(),
  };
}

function fromFirestoreIdentityRequestDoc(raw: any): CadetIdentityCorrectionRequest {
  return {
    ...raw,
    requestType:
      raw?.requestType === "ACCOUNT_REASSIGNMENT"
        ? "REASSIGN_NUMBER"
        : raw?.requestType || "REASSIGN_NUMBER",
    status:
      raw?.status === "PENDING_SECOND_ADMIN"
        ? "PENDING_SECOND_APPROVAL"
        : raw?.status || "PENDING_SECOND_APPROVAL",
    requestedAt: raw?.requestedAt || raw?.createdAt || new Date().toISOString(),
  };
}

export async function adminSearchIdentityCorrections(
  queryStr: string
): Promise<IdentityCorrectionSearchResult> {
  const qs = queryStr ? `?q=${encodeURIComponent(queryStr)}` : "";
  try {
    const res = await centralApiFetchWithRecovery(`/api/admin/identity-corrections/search${qs}`);
    return await parseCentralResponseJson(res, "Failed to search Cadet identity records.");
  } catch (err: any) {
    await assertFirebaseAdminFallbackOrThrow(err);
    const [cpSnap, crSnap, usrSnap, reqSnap, histSnap] = await Promise.all([
      getDocs(collection(db, "cadet_profiles")).catch(() => null),
      getDocs(collection(db, "central_cadet_records")).catch(() => null),
      getDocs(collection(db, "users")).catch(() => null),
      getDocs(collection(db, "cadet_identity_correction_requests")).catch(() => null),
      getDocs(collection(db, "cadet_profile_number_history")).catch(() => null),
    ]);

    const qLower = queryStr.trim().toLowerCase();
    const matchesQuery = (parts: Array<any>) => {
      if (!qLower) return true;
      return parts.map((p) => String(p || "").toLowerCase()).join(" ").includes(qLower);
    };

    const cadetProfiles = (cpSnap?.docs.map((d) => ({ id: d.id, ...(d.data() as any) })) || []).filter((c) =>
      matchesQuery([
        c.userId,
        c.fullNameEnglish,
        c.cadetNumber,
        c.officialCadetNumber,
        c.currentProfileCadetNumber,
        c.idCardNumber,
      ])
    );

    const centralMap = new Map<string, CentralCadetRecord>();
    PUBLIC_CENTRAL_CADET_REGISTRY.forEach((e) =>
      centralMap.set(e.id, buildCentralRecordFromStaticEntry(e))
    );
    crSnap?.docs.forEach((d) => {
      centralMap.set(d.id, { ...(d.data() as CentralCadetRecord), internalRecordId: d.id });
    });
    const centralRecords = Array.from(centralMap.values()).filter((r) =>
      matchesQuery([
        r.internalRecordId,
        r.fullName,
        r.cadetNumber,
        r.officialCadetNumber,
        r.linkedProfileCadetNumber,
        r.idCardNumber,
        r.claimedByUserId,
      ])
    );

    const users = (usrSnap?.docs.map((d) => ({ id: d.id, uid: d.id, ...(d.data() as any) })) || []).filter(
      (u) =>
        matchesQuery([
          u.uid,
          u.displayName,
          u.email,
          u.cadetNumber,
          u.officialCadetNumber,
          u.currentProfileCadetNumber,
          u.idCardNumber,
        ])
    );

    const pendingRequests = (
      reqSnap?.docs.map((d) => fromFirestoreIdentityRequestDoc({ id: d.id, ...(d.data() as any) })) || []
    ).sort((a, b) => String(b.requestedAt || "").localeCompare(String(a.requestedAt || "")));

    const history = (
      (histSnap?.docs.map((d) => ({ id: d.id, ...(d.data() as any) })) || []) as CadetNumberHistoryEntry[]
    ).sort((a, b) => String(b.changedAt || "").localeCompare(String(a.changedAt || "")));

    return {
      cadetProfiles,
      centralRecords,
      users,
      pendingRequests,
      history,
      conflicts: [],
    };
  }
}

export async function adminUpdateIdentityProfileAndIdCard(payload: {
  userId?: string;
  centralRecordId?: string;
  newProfileCadetNumber?: string;
  idCardNumber?: string;
  reason: string;
}): Promise<{
  success: boolean;
  cadetProfile?: any;
  centralRecord?: CentralCadetRecord | null;
  historyEntry?: CadetNumberHistoryEntry | null;
}> {
  let data: any = null;
  try {
    const res = await centralApiFetchWithRecovery(
      "/api/admin/identity-corrections/profile",
      {
        method: "POST",
        body: JSON.stringify(payload),
      },
      { "Content-Type": "application/json" }
    );
    data = await parseCentralResponseJson(
      res,
      "Failed to update Profile Cadet Number / ID Card Number."
    );
  } catch (err: any) {
    await assertFirebaseAdminFallbackOrThrow(err);
    const reason = String(payload.reason || "").trim();
    if (!reason || reason.length < 3) {
      throw new Error("Change reason (minimum 3 characters) is required.");
    }
    const nowIso = new Date().toISOString();
    const session = getSession();
    const actorUid = auth.currentUser?.uid || session?.uid || "admin";
    const actorName = session?.name || session?.email || "Administrator";

    const cpSnap = payload.userId
      ? await getDoc(doc(db, "cadet_profiles", payload.userId)).catch(() => null)
      : null;
    const prevCp = cpSnap?.exists() ? ({ id: cpSnap.id, ...(cpSnap.data() as any) } as any) : null;
    const targetCentralId = payload.centralRecordId || prevCp?.centralRecordId || "";
    const crSnap = targetCentralId
      ? await getDoc(doc(db, "central_cadet_records", targetCentralId)).catch(() => null)
      : null;
    const prevCr = crSnap?.exists()
      ? ({ ...(crSnap.data() as CentralCadetRecord), internalRecordId: crSnap.id } as CentralCadetRecord)
      : null;

    if (!prevCp && !prevCr) {
      throw new Error("No matching Cadet Profile or Central Record found in Firestore.");
    }

    const nextProfileNo =
      payload.newProfileCadetNumber?.trim() ||
      prevCp?.currentProfileCadetNumber ||
      prevCp?.cadetNumber ||
      prevCr?.linkedProfileCadetNumber ||
      prevCr?.cadetNumber ||
      "";
    const prevProfileNo =
      prevCp?.currentProfileCadetNumber || prevCp?.cadetNumber || prevCr?.linkedProfileCadetNumber || "";
    const nextIdCard =
      payload.idCardNumber !== undefined
        ? payload.idCardNumber.trim()
        : prevCp?.idCardNumber || prevCr?.idCardNumber || "";

    const updatedCp = prevCp
      ? {
          ...prevCp,
          currentProfileCadetNumber: nextProfileNo,
          cadetNumber: nextProfileNo,
          previousProfileCadetNumber:
            nextProfileNo !== prevProfileNo ? prevProfileNo : prevCp.previousProfileCadetNumber || "",
          publicVerificationId: `BNCC-VRF-${sanitizeDocKey(nextProfileNo)}`,
          idCardNumber: nextIdCard,
          idCardUpdatedAt: nowIso,
          idCardUpdatedBy: actorName,
          cadetNumberChangeReason: reason,
          cadetNumberChangedBy: actorName,
          cadetNumberChangedAt: nowIso,
          updatedAt: nowIso,
        }
      : null;

    const updatedCr = prevCr
      ? {
          ...prevCr,
          linkedProfileCadetNumber: nextProfileNo,
          idCardNumber: nextIdCard,
          idCardUpdatedAt: nowIso,
          idCardUpdatedBy: actorName,
          updatedAt: nowIso,
        }
      : null;

    const historyEntry: CadetNumberHistoryEntry = {
      id: makeFallbackId("cnh"),
      userId: prevCp?.userId || payload.userId || targetCentralId,
      permanentUserId: prevCp?.permanentUserId || prevCr?.claimedByPermanentUserId || "CENTRAL-ARCHIVE",
      centralRecordId: targetCentralId,
      officialCadetNumber:
        prevCp?.officialCadetNumber || prevCr?.officialCadetNumber || prevCr?.cadetNumber || nextProfileNo,
      previousProfileCadetNumber: prevProfileNo || "None",
      newProfileCadetNumber: nextProfileNo || "None",
      previousIdCardNumber: prevCp?.idCardNumber || prevCr?.idCardNumber || "",
      newIdCardNumber: nextIdCard,
      actionType: payload.newProfileCadetNumber ? "PROFILE_NUMBER_UPDATE" : "ID_CARD_UPDATE",
      changeReason: reason,
      changedBy: actorName,
      changedByUid: actorUid,
      changedAt: nowIso,
    };

    data = {
      success: true,
      cadetProfile: updatedCp,
      centralRecord: updatedCr,
      historyEntry,
    };
  }

  if (hasLiveFirebaseUser()) {
    if (data?.cadetProfile?.userId) {
      await setDoc(doc(db, "cadet_profiles", data.cadetProfile.userId), data.cadetProfile, {
        merge: true,
      }).catch(() => {});
      await updateDoc(doc(db, "users", data.cadetProfile.userId), {
        cadetNumber: data.cadetProfile.cadetNumber,
        currentProfileCadetNumber: data.cadetProfile.currentProfileCadetNumber,
        idCardNumber: data.cadetProfile.idCardNumber || "",
        updatedAt: new Date().toISOString(),
      }).catch(() => {});
    }
    if (data?.centralRecord?.internalRecordId) {
      await setDoc(
        doc(db, "central_cadet_records", data.centralRecord.internalRecordId),
        data.centralRecord,
        { merge: true }
      ).catch(() => {});
    }
    if (data?.historyEntry?.id) {
      await setDoc(doc(db, "cadet_profile_number_history", data.historyEntry.id), data.historyEntry, {
        merge: true,
      }).catch(() => {});
    }
  }

  return data;
}

export async function adminUnlinkIdentityAccount(payload: {
  centralRecordId?: string;
  userId?: string;
  reason: string;
}): Promise<{
  success: boolean;
  unlinkedUserId?: string;
  centralRecord?: CentralCadetRecord | null;
}> {
  let data: any = null;
  try {
    const res = await centralApiFetchWithRecovery(
      "/api/admin/identity-corrections/unlink",
      {
        method: "POST",
        body: JSON.stringify(payload),
      },
      { "Content-Type": "application/json" }
    );
    data = await parseCentralResponseJson(res, "Failed to unlink account.");
  } catch (err: any) {
    await assertFirebaseAdminFallbackOrThrow(err);
    const reason = String(payload.reason || "").trim();
    if (!reason || reason.length < 3) {
      throw new Error("Unlink reason is required.");
    }
    const nowIso = new Date().toISOString();
    let targetCentralId = payload.centralRecordId || "";
    let unlinkedUid = payload.userId || "";

    if (!targetCentralId && unlinkedUid) {
      const claimedDocs = await safeQueryDocs("central_cadet_records", "claimedByUserId", unlinkedUid);
      if (claimedDocs[0]?.id) targetCentralId = claimedDocs[0].id;
    }

    let updatedCentral: CentralCadetRecord | null = null;
    if (targetCentralId) {
      const crSnap = await getDoc(doc(db, "central_cadet_records", targetCentralId)).catch(() => null);
      if (crSnap?.exists()) {
        const prev = crSnap.data() as CentralCadetRecord;
        if (!unlinkedUid && prev.claimedByUserId) unlinkedUid = prev.claimedByUserId;
        const origPhoto = prev.originalPhotoUrl || prev.profilePhotoUrl || "";
        updatedCentral = {
          ...prev,
          internalRecordId: crSnap.id,
          claimStatus: "UNCLAIMED",
          claimedByUserId: null,
          claimedByPermanentUserId: null,
          linkedCadetProfileId: null,
          linkedProfileCadetNumber: undefined,
          claimedAt: null,
          claimApprovedBy: null,
          claimApprovedByName: null,
          currentPhotoUrl: origPhoto,
          photoVersion: 1,
          updatedAt: nowIso,
        };
      }
    }

    data = {
      success: true,
      unlinkedUserId: unlinkedUid || undefined,
      centralRecord: updatedCentral,
    };
  }

  if (hasLiveFirebaseUser()) {
    const nowIso = new Date().toISOString();
    if (data?.centralRecord?.internalRecordId) {
      await setDoc(
        doc(db, "central_cadet_records", data.centralRecord.internalRecordId),
        data.centralRecord,
        { merge: true }
      ).catch(() => {});
    }
    if (data?.unlinkedUserId) {
      await deleteDoc(doc(db, "cadet_profiles", data.unlinkedUserId)).catch(() => {});
      await updateDoc(doc(db, "users", data.unlinkedUserId), {
        cadetStatus: "Standard User",
        cadetProfileId: "",
        cadetNumber: "",
        officialCadetNumber: "",
        currentProfileCadetNumber: "",
        idCardNumber: "",
        updatedAt: nowIso,
      }).catch(() => {});
    }
  }
  return data;
}

export async function adminLinkVerifiedAccount(payload: {
  centralRecordId: string;
  userId: string;
  idCardNumber?: string;
  reason: string;
}): Promise<{
  success: boolean;
  centralRecord?: CentralCadetRecord;
  cadetProfile?: any;
}> {
  let data: any = null;
  try {
    const res = await centralApiFetchWithRecovery(
      "/api/admin/identity-corrections/link",
      {
        method: "POST",
        body: JSON.stringify(payload),
      },
      { "Content-Type": "application/json" }
    );
    data = await parseCentralResponseJson(res, "Failed to link verified account.");
  } catch (err: any) {
    await assertFirebaseAdminFallbackOrThrow(err);
    const nowIso = new Date().toISOString();
    const session = getSession();
    const actorUid = auth.currentUser?.uid || session?.uid || "admin";
    const actorName = session?.name || session?.email || "Administrator";

    const [crSnap, usrSnap] = await Promise.all([
      getDoc(doc(db, "central_cadet_records", payload.centralRecordId)).catch(() => null),
      getDoc(doc(db, "users", payload.userId)).catch(() => null),
    ]);
    const prevCr: CentralCadetRecord | null = crSnap?.exists()
      ? ({ ...(crSnap.data() as CentralCadetRecord), internalRecordId: crSnap.id } as CentralCadetRecord)
      : (() => {
          const s = PUBLIC_CENTRAL_CADET_REGISTRY.find((e) => e.id === payload.centralRecordId);
          return s ? buildCentralRecordFromStaticEntry(s) : null;
        })();
    if (!prevCr) {
      throw new Error("Central Cadet record not found in Firestore.");
    }
    if (!usrSnap?.exists()) {
      throw new Error("Target User account not found in Firestore.");
    }
    const usr = usrSnap.data() as any;
    const permUid = usr.permanentUserId || derivePermanentUserId(payload.userId);
    const officialNo = prevCr.officialCadetNumber || prevCr.cadetNumber;
    const profileNo = prevCr.linkedProfileCadetNumber || officialNo;
    const idCard = payload.idCardNumber?.trim() || prevCr.idCardNumber || "";

    const updatedCr: CentralCadetRecord = {
      ...prevCr,
      claimStatus: "CLAIMED",
      claimedByUserId: payload.userId,
      claimedByPermanentUserId: permUid,
      linkedCadetProfileId: payload.userId,
      linkedProfileCadetNumber: profileNo,
      idCardNumber: idCard,
      claimedAt: nowIso,
      claimApprovedBy: actorUid,
      claimApprovedByName: actorName,
      updatedAt: nowIso,
    };

    const cadetProfile = {
      id: payload.userId,
      userId: payload.userId,
      permanentUserId: permUid,
      centralRecordId: prevCr.internalRecordId,
      cadetNumber: profileNo,
      officialCadetNumber: officialNo,
      currentProfileCadetNumber: profileNo,
      idCardNumber: idCard,
      publicVerificationId: `BNCC-VRF-${sanitizeDocKey(profileNo)}`,
      fullNameEnglish: prevCr.fullName || usr.displayName || "BNCC Cadet",
      fullNameBangla: prevCr.banglaName || "",
      photoUrl: prevCr.currentPhotoUrl || prevCr.originalPhotoUrl || prevCr.profilePhotoUrl || "",
      originalPhotoUrl: prevCr.originalPhotoUrl || prevCr.profilePhotoUrl || "",
      publicPhotoApproved: true,
      wing: prevCr.wing || "Army Wing",
      regiment: "Karnaphuli Regiment",
      battalion: prevCr.batch || "4 BNCC Battalion",
      company: "City College Company",
      institution: prevCr.institution || "Cox's Bazar City College",
      platoon: prevCr.platoonResponsibility || "Cox's Bazar City College Platoon",
      joiningDate: prevCr.batch || nowIso.slice(0, 10),
      currentRank: prevCr.rank || "Cadet",
      currentAppointment: prevCr.currentOrFormerStatus || "General Cadet",
      cadetStatus: prevCr.isFormerCadet ? "Ex-Cadet" : "Active Cadet",
      verificationStatus: "Verified",
      approvedByUid: actorUid,
      approvedByName: actorName,
      approvedAt: nowIso,
      createdAt: nowIso,
      updatedAt: nowIso,
    };

    await updateDoc(doc(db, "users", payload.userId), {
      cadetStatus: cadetProfile.cadetStatus,
      cadetProfileId: payload.userId,
      cadetNumber: profileNo,
      officialCadetNumber: officialNo,
      currentProfileCadetNumber: profileNo,
      idCardNumber: idCard,
      updatedAt: nowIso,
    }).catch(() => {});

    data = { success: true, centralRecord: updatedCr, cadetProfile };
  }

  if (hasLiveFirebaseUser()) {
    if (data?.centralRecord?.internalRecordId) {
      await setDoc(
        doc(db, "central_cadet_records", data.centralRecord.internalRecordId),
        data.centralRecord,
        { merge: true }
      ).catch(() => {});
    }
    if (data?.cadetProfile?.userId) {
      await setDoc(doc(db, "cadet_profiles", data.cadetProfile.userId), data.cadetProfile, {
        merge: true,
      }).catch(() => {});
    }
  }
  return data;
}

export async function adminSubmitIdentityReassignment(payload: {
  requestType: "REASSIGN_NUMBER" | "HISTORICAL_NUMBER_EDIT";
  centralRecordId?: string;
  previousUserId?: string;
  newUserId?: string;
  newCadetNumber?: string;
  newIdCardNumber?: string;
  reason: string;
  evidenceRef?: string;
}): Promise<{
  success: boolean;
  request: CadetIdentityCorrectionRequest;
  message: string;
}> {
  let data: any = null;
  try {
    const res = await centralApiFetchWithRecovery(
      "/api/admin/identity-corrections/reassign",
      {
        method: "POST",
        body: JSON.stringify(payload),
      },
      { "Content-Type": "application/json" }
    );
    data = await parseCentralResponseJson(
      res,
      "Failed to queue high-risk identity correction request."
    );
  } catch (err: any) {
    await assertFirebaseAdminFallbackOrThrow(err);
    const nowIso = new Date().toISOString();
    const session = getSession();
    const actorUid = auth.currentUser?.uid || session?.uid || "admin";
    const actorName = session?.name || session?.email || "Administrator";
    const reqItem: CadetIdentityCorrectionRequest = {
      id: makeFallbackId("icr"),
      requestType: payload.requestType,
      status: "PENDING_SECOND_APPROVAL",
      centralRecordId: payload.centralRecordId,
      previousCadetNumber: "",
      newCadetNumber: payload.newCadetNumber || "",
      newIdCardNumber: payload.newIdCardNumber || "",
      previousUserId: payload.previousUserId,
      newUserId: payload.newUserId,
      reason: payload.reason.trim(),
      evidenceRef: payload.evidenceRef?.trim(),
      conflictFlags: [],
      requestedByUid: actorUid,
      requestedByName: actorName,
      requestedByRole: String(session?.role || "admin"),
      requestedAt: nowIso,
    };
    data = {
      success: true,
      request: reqItem,
      message: "High-risk identity correction queued in Firestore for second-administrator approval.",
    };
  }

  if (hasLiveFirebaseUser() && data?.request?.id) {
    await setDoc(
      doc(db, "cadet_identity_correction_requests", data.request.id),
      toFirestoreIdentityRequestDoc(data.request),
      { merge: true }
    ).catch(() => {});
  }
  return data;
}

export async function adminReviewIdentityCorrectionRequest(
  requestId: string,
  decision: "approve" | "reject",
  reviewNote?: string
): Promise<{
  success: boolean;
  request: CadetIdentityCorrectionRequest;
}> {
  let data: any = null;
  try {
    const res = await centralApiFetchWithRecovery(
      `/api/admin/identity-corrections/requests/${encodeURIComponent(requestId)}/review`,
      {
        method: "POST",
        body: JSON.stringify({ decision, reviewNote }),
      },
      { "Content-Type": "application/json" }
    );
    data = await parseCentralResponseJson(res, "Failed to review identity correction request.");
  } catch (err: any) {
    await assertFirebaseAdminFallbackOrThrow(err);
    const reqRef = doc(db, "cadet_identity_correction_requests", requestId);
    const snap = await getDoc(reqRef);
    if (!snap.exists()) {
      throw new Error("Identity correction request not found in Firestore.");
    }
    const prev = fromFirestoreIdentityRequestDoc({ id: snap.id, ...(snap.data() as any) });
    const actorUid = auth.currentUser?.uid || getSession()?.uid || "admin";
    const actorName = getSession()?.name || getSession()?.email || "Administrator";
    if (decision === "approve" && prev.requestedByUid === actorUid) {
      throw new Error(
        "Dual-admin approval required: the administrator who submitted this request cannot approve it."
      );
    }
    const nowIso = new Date().toISOString();
    const updated: CadetIdentityCorrectionRequest = {
      ...prev,
      status: decision === "approve" ? "APPROVED" : "REJECTED",
      reviewedByUid: actorUid,
      reviewedByName: actorName,
      reviewedAt: nowIso,
      reviewNote: reviewNote || "",
    };
    data = { success: true, request: updated };
  }

  if (hasLiveFirebaseUser() && data?.request?.id) {
    await setDoc(
      doc(db, "cadet_identity_correction_requests", data.request.id),
      toFirestoreIdentityRequestDoc(data.request),
      { merge: true }
    ).catch(() => {});
  }
  return data;
}

export async function adminUpdateCentralRecordNumbers(
  recordId: string,
  payload: {
    officialCadetNumber?: string;
    currentProfileCadetNumber?: string;
    previousProfileCadetNumber?: string;
    changeReason: string;
  }
): Promise<{
  success: boolean;
  record: CentralCadetRecord;
  cadetProfile?: any;
  numberEntry?: CadetNumberHistoryEntry | null;
}> {
  const officialInput =
    payload.officialCadetNumber !== undefined
      ? String(payload.officialCadetNumber).trim()
      : undefined;
  const currentInput =
    payload.currentProfileCadetNumber !== undefined
      ? String(payload.currentProfileCadetNumber).trim()
      : undefined;
  const previousInput =
    payload.previousProfileCadetNumber !== undefined
      ? String(payload.previousProfileCadetNumber).trim()
      : undefined;
  const reason = String(payload.changeReason || "").trim();

  if (officialInput !== undefined && officialInput.length < 2) {
    throw new Error("Official Historical Cadet Number must be at least 2 characters.");
  }
  if (currentInput !== undefined && currentInput.length < 2) {
    throw new Error("Current Profile Cadet Number must be at least 2 characters.");
  }
  if (!reason || reason.length < 3) {
    throw new Error("Change Reason is required when updating Cadet Numbers.");
  }

  const body: Record<string, string> = { changeReason: reason };
  if (officialInput !== undefined) body.officialCadetNumber = officialInput;
  if (currentInput !== undefined) body.currentProfileCadetNumber = currentInput;
  if (previousInput !== undefined) body.previousProfileCadetNumber = previousInput;

  let data: any = null;
  try {
    const res = await centralApiFetchWithRecovery(
      `/api/admin/central-cadets/${encodeURIComponent(recordId)}/cadet-numbers`,
      {
        method: "PATCH",
        body: JSON.stringify(body),
      },
      { "Content-Type": "application/json" }
    );
    data = await parseCentralResponseJson(res, "Failed to update Central Cadet numbers.");
  } catch (err: any) {
    const isBackendOffline =
      (err instanceof CentralCadetApiError && err.code === "BACKEND_UNAVAILABLE") ||
      !(err instanceof CentralCadetApiError);
    if (!isBackendOffline || !(await waitForLiveFirebaseUser())) {
      throw err;
    }

    // Firestore-only static hosting fallback
    const recRef = doc(db, "central_cadet_records", recordId);
    const snap = await getDoc(recRef).catch(() => null);
    const base: CentralCadetRecord | null = snap?.exists()
      ? (snap.data() as CentralCadetRecord)
      : (() => {
          const s = PUBLIC_CENTRAL_CADET_REGISTRY.find((e) => e.id === recordId);
          return s ? buildCentralRecordFromStaticEntry(s) : null;
        })();
    if (!base) {
      throw new Error("Central Cadet record not found.");
    }

    const prevOfficialNo = String(base.officialCadetNumber || base.cadetNumber).trim();
    const prevCurrentNo = String(base.linkedProfileCadetNumber || base.cadetNumber).trim();
    const prevPreviousNo = String(base.previousProfileCadetNumber || "").trim();

    const nextOfficialNo = officialInput !== undefined ? officialInput : prevOfficialNo;
    const nextCurrentNo = currentInput !== undefined ? currentInput : prevCurrentNo;
    const officialChanged = nextOfficialNo.toUpperCase() !== prevOfficialNo.toUpperCase();
    const currentChanged = nextCurrentNo.toUpperCase() !== prevCurrentNo.toUpperCase();

    let nextPreviousNo = prevPreviousNo;
    if (previousInput !== undefined) {
      nextPreviousNo = previousInput;
    } else if (currentChanged) {
      nextPreviousNo = prevCurrentNo;
    }
    const previousChanged = nextPreviousNo !== prevPreviousNo;

    if (!officialChanged && !currentChanged && !previousChanged) {
      throw new Error("No changes detected across Cadet Number fields.");
    }

    // Check conflicts across other records in Firestore
    const allCentralSnap = await getDocs(collection(db, "central_cadet_records")).catch(() => null);
    const checkTargets = [
      ...(officialChanged ? [{ label: "Official Historical Cadet No.", upper: nextOfficialNo.toUpperCase(), raw: nextOfficialNo }] : []),
      ...(currentChanged ? [{ label: "Current Profile Cadet No.", upper: nextCurrentNo.toUpperCase(), raw: nextCurrentNo }] : []),
    ];
    for (const target of checkTargets) {
      const conflictDoc = allCentralSnap?.docs.find((d) => {
        if (d.id === recordId) return false;
        const other = d.data() as CentralCadetRecord;
        return (
          String(other.cadetNumber || "").trim().toUpperCase() === target.upper ||
          String(other.officialCadetNumber || "").trim().toUpperCase() === target.upper ||
          String(other.linkedProfileCadetNumber || "").trim().toUpperCase() === target.upper
        );
      });
      if (conflictDoc) {
        const conflictData = conflictDoc.data() as CentralCadetRecord;
        throw new Error(
          `${target.label} "${target.raw}" is already assigned to ${conflictData.fullName} (${conflictDoc.id}).`
        );
      }
    }

    const nowIso = new Date().toISOString();
    const session = getSession();
    const actorUid = auth.currentUser?.uid || session?.uid || session?.id || "admin";
    const actorName = session?.name || session?.email || "Administrator";

    const updatedRec: CentralCadetRecord = {
      ...base,
      cadetNumber: nextOfficialNo,
      officialCadetNumber: nextOfficialNo,
      linkedProfileCadetNumber: nextCurrentNo,
      previousProfileCadetNumber: nextPreviousNo,
      updatedAt: nowIso,
    };

    const linkedUid = base.claimedByUserId || "";
    let updatedCadetProfile: any = null;
    if (linkedUid) {
      const cpSnap = await getDoc(doc(db, "cadet_profiles", linkedUid)).catch(() => null);
      if (cpSnap?.exists()) {
        const prevCp = cpSnap.data() as any;
        updatedCadetProfile = {
          ...prevCp,
          officialCadetNumber: nextOfficialNo,
          currentProfileCadetNumber: nextCurrentNo,
          previousProfileCadetNumber: nextPreviousNo,
          cadetNumber: nextCurrentNo,
          publicVerificationId: `BNCC-VRF-${sanitizeDocKey(nextCurrentNo)}`,
          cadetNumberChangeReason: reason,
          cadetNumberChangedBy: actorName,
          cadetNumberChangedAt: nowIso,
          updatedAt: nowIso,
        };
      }
    }

    const numberEntry: CadetNumberHistoryEntry = {
      id: makeFallbackId("cnh"),
      userId: linkedUid || recordId,
      permanentUserId: base.claimedByPermanentUserId || "CENTRAL-ARCHIVE",
      centralRecordId: recordId,
      officialCadetNumber: nextOfficialNo,
      previousProfileCadetNumber: nextPreviousNo || prevCurrentNo || "None",
      newProfileCadetNumber: nextCurrentNo,
      actionType:
        officialChanged && !currentChanged
          ? "HISTORICAL_NUMBER_CORRECTION"
          : "PROFILE_NUMBER_UPDATE",
      changeReason: reason,
      changedBy: actorName,
      changedByUid: actorUid,
      changedAt: nowIso,
    };

    data = {
      success: true,
      record: updatedRec,
      cadetProfile: updatedCadetProfile,
      numberEntry,
    };
  }

  if (hasLiveFirebaseUser() && data?.record) {
    const nowIso = new Date().toISOString();
    const rec = data.record as CentralCadetRecord;
    await setDoc(doc(db, "central_cadet_records", recordId), rec, { merge: true }).catch(() => {});
    if (data.cadetProfile?.userId) {
      const cp = data.cadetProfile;
      await setDoc(doc(db, "cadet_profiles", cp.userId), cp, { merge: true }).catch(() => {});
      await updateDoc(doc(db, "users", cp.userId), {
        cadetNumber: cp.cadetNumber,
        officialCadetNumber: cp.officialCadetNumber || cp.cadetNumber,
        currentProfileCadetNumber: cp.currentProfileCadetNumber || cp.cadetNumber,
        updatedAt: nowIso,
      }).catch(() => {});
      const pubKeys = Array.from(
        new Set(
          [
            cp.currentProfileCadetNumber || cp.cadetNumber,
            cp.publicVerificationId,
            cp.officialCadetNumber,
            cp.officialCadetNumber ? `BNCC-VRF-${cp.officialCadetNumber}` : "",
          ]
            .map((k) => sanitizeDocKey(String(k || "")))
            .filter(Boolean)
        )
      );
      await Promise.all(
        pubKeys.map((pk) =>
          setDoc(
            doc(db, "public_cadet_verifications", pk),
            {
              cadetProfileId: cp.id || cp.userId,
              publicVerificationId: cp.publicVerificationId,
              cadetNumber: cp.currentProfileCadetNumber || cp.cadetNumber,
              officialCadetNumber: cp.officialCadetNumber || cp.cadetNumber,
              currentProfileCadetNumber: cp.currentProfileCadetNumber || cp.cadetNumber,
              updatedAt: nowIso,
            },
            { merge: true }
          ).catch(() => {})
        )
      );
    }
    if (data.numberEntry?.id) {
      await setDoc(
        doc(db, "cadet_profile_number_history", data.numberEntry.id),
        data.numberEntry,
        { merge: true }
      ).catch(() => {});
    }
  }

  return data;
}

export interface BulkPhotoImportItem {
  rowIndex: number;
  internalRecordId?: string;
  cadetNumber?: string;
  exCadetNumber?: string;
  fullName?: string;
  imageUrl: string;
}

export interface BulkPhotoImportRowResult {
  rowIndex: number;
  identifier: string;
  cadetNumber?: string;
  fullName?: string;
  status: "updated" | "unchanged" | "unmatched" | "invalid_url";
  imageUrl?: string;
  reason: string;
}

export interface BulkPhotoImportResponse {
  success: boolean;
  backupId?: string;
  totalRows: number;
  updatedCount: number;
  unchangedCount: number;
  unmatchedCount: number;
  invalidCount: number;
  updatedRecords: CentralCadetRecord[];
  results: BulkPhotoImportRowResult[];
}

export function normalizeSubmittedPhotoUrl(raw: unknown): string | null {
  if (typeof raw !== "string") return null;
  const trimmed = raw.replace(/[\u0000-\u001F\u007F]/g, "").trim();
  if (!trimmed || trimmed.length > 1200) return null;
  if (/^(javascript|vbscript|data:text\/html)/i.test(trimmed)) return null;

  const driveFileMatch =
    trimmed.match(/https?:\/\/drive\.google\.com\/file\/d\/([a-zA-Z0-9_-]+)/i) ||
    trimmed.match(/https?:\/\/drive\.google\.com\/open\?id=([a-zA-Z0-9_-]+)/i) ||
    trimmed.match(/https?:\/\/drive\.google\.com\/uc\?(?:[^#]*&)?id=([a-zA-Z0-9_-]+)/i);
  if (driveFileMatch?.[1]) {
    return `https://drive.google.com/thumbnail?id=${driveFileMatch[1]}&sz=w1000`;
  }

  if (
    trimmed.startsWith("https://") ||
    trimmed.startsWith("http://") ||
    trimmed.startsWith("/assets/") ||
    trimmed.startsWith("/uploads/") ||
    trimmed.startsWith("assets/")
  ) {
    return trimmed;
  }
  return null;
}

function mapCentralRecordToLocalSyncRecord(rec: CentralCadetRecord): LocalCadetRecord {
  const activePhoto = String(
    rec.currentPhotoUrl || rec.originalPhotoUrl || rec.profilePhotoUrl || ""
  ).trim();
  const approved = rec.photoApprovalStatus !== "REJECTED" && Boolean(activePhoto);
  const currentNo = rec.linkedProfileCadetNumber || rec.cadetNumber;
  const officialNo = rec.officialCadetNumber || rec.cadetNumber;
  return {
    id: rec.internalRecordId,
    cadetProfileId: rec.linkedCadetProfileId || rec.internalRecordId,
    publicVerificationId: `BNCC-VRF-${currentNo || rec.internalRecordId}`,
    cadetNumber: currentNo,
    officialCadetNumber: officialNo,
    currentProfileCadetNumber: currentNo,
    exCadetNumber: rec.exCadetNumber || "",
    idCardNumber: rec.idCardNumber || "",
    fullNameEnglish: rec.fullName,
    fullNameBangla: rec.banglaName || "",
    photoUrl: approved ? activePhoto : "",
    publicPhotoApproved: approved,
    wing: rec.wing || "Army Wing",
    regiment: "BNCC",
    battalion: rec.batch ? `Batch: ${rec.batch}` : "Cox's Bazar City College Platoon",
    company: rec.institution || "Cox's Bazar City College",
    institution: rec.institution || "Cox's Bazar City College",
    platoon: rec.platoonResponsibility || rec.batch || "BNCC Platoon",
    currentRank: rec.rank || (rec.isFormerCadet ? "Ex-Cadet" : "Cadet"),
    currentAppointment: rec.currentOrFormerStatus || rec.platoonResponsibility || "",
    cadetStatus: rec.isFormerCadet ? "Ex-Cadet" : "Active Cadet",
    isFormerCadet: Boolean(rec.isFormerCadet),
    verificationStatus: "Verified",
    joiningDate: rec.servicePeriod || rec.batch || "",
    endDate: rec.isFormerCadet ? "Completed" : "",
    claimStatus: rec.claimStatus || "UNCLAIMED",
    updatedAt: rec.updatedAt || new Date().toISOString(),
    sourceCollection: "central_cadet_records",
  };
}

async function syncUpdatedCentralRecordsToLocalStore(
  updatedRecords: CentralCadetRecord[]
): Promise<void> {
  if (!updatedRecords || updatedRecords.length === 0) return;
  const projectedUpdates = updatedRecords.map(mapCentralRecordToLocalSyncRecord);

  // Update browser local store immediately
  try {
    const store = await loadLocalCadetStore(false);
    const byId = new Map<string, LocalCadetRecord>();
    store.records.forEach((r) => byId.set(r.id, r));
    projectedUpdates.forEach((u) => {
      const prev = byId.get(u.id);
      byId.set(u.id, prev ? { ...prev, ...u } : u);
    });
    const merged = Array.from(byId.values());
    saveLocalSnapshotFromSync({
      metadata: {
        ...store.metadata,
        schemaVersion: store.metadata?.schemaVersion || LOCAL_CADET_SCHEMA_VERSION,
        dataVersion: (store.metadata?.dataVersion || 1) + 1,
        lastSyncedAt: new Date().toISOString(),
        lastSyncTrigger: "firestore_sync",
        recordCount: merged.length,
        currentCadetCount: merged.filter((r) => !r.isFormerCadet).length,
        exCadetCount: merged.filter((r) => r.isFormerCadet).length,
        revokedCount: merged.filter((r) => r.verificationStatus === "Revoked").length,
      },
      records: merged,
    });
  } catch {
    // Non-fatal browser cache update failure
  }

  // Persist into public/data/cadets.json on Express backend when available
  try {
    const headers = await getServerAuthHeaders({ "Content-Type": "application/json" });
    await apiFetch("/api/admin/local-sync/sync", {
      method: "POST",
      headers,
      credentials: "include",
      body: JSON.stringify({
        records: projectedUpdates,
        forceOverwriteNewerLocal: true,
        readErrors: [],
      }),
    });
    await loadLocalCadetStore(true).catch(() => {});
  } catch {
    // Non-fatal on static hosting
  }
}

export async function adminBulkImportCadetPhotos(payload: {
  items: BulkPhotoImportItem[];
  fileName: string;
  overwriteExisting?: boolean;
}): Promise<BulkPhotoImportResponse> {
  let responseData: BulkPhotoImportResponse | null = null;
  const overwriteExisting = payload.overwriteExisting !== false;

  try {
    const res = await centralApiFetchWithRecovery(
      "/api/admin/central-cadets/bulk-photo-import",
      {
        method: "POST",
        body: JSON.stringify({
          items: payload.items,
          fileName: payload.fileName,
          overwriteExisting,
        }),
      },
      { "Content-Type": "application/json" }
    );
    responseData = await parseCentralResponseJson(res, "Failed to upload Excel image links.");
  } catch (err: any) {
    await assertFirebaseAdminFallbackOrThrow(err);
    // Direct Firestore fallback (static hosting mode with authenticated Firebase Admin)
    const recordsSnap = await getDocs(collection(db, "central_cadet_records")).catch(() => null);
    const recordMap = new Map<string, CentralCadetRecord>();
    PUBLIC_CENTRAL_CADET_REGISTRY.forEach((e) => {
      recordMap.set(e.id, buildCentralRecordFromStaticEntry(e));
    });
    recordsSnap?.docs.forEach((d) => {
      const r = d.data() as CentralCadetRecord;
      const recId = r?.internalRecordId || d.id;
      if (recId) recordMap.set(recId, { ...r, internalRecordId: recId });
    });

    const allRecords = Array.from(recordMap.values());
    const byRecordId = new Map<string, CentralCadetRecord>();
    const byCadetNumber = new Map<string, CentralCadetRecord>();
    const byExCadetNumber = new Map<string, CentralCadetRecord>();
    const byFullNameCounts = new Map<string, CentralCadetRecord[]>();

    allRecords.forEach((rec) => {
      if (rec.internalRecordId) byRecordId.set(rec.internalRecordId.trim().toUpperCase(), rec);
      [rec.cadetNumber, rec.officialCadetNumber, rec.linkedProfileCadetNumber]
        .filter(Boolean)
        .forEach((num) => byCadetNumber.set(String(num).trim().toUpperCase(), rec));
      if (rec.exCadetNumber) byExCadetNumber.set(rec.exCadetNumber.trim().toUpperCase(), rec);
      const cleanName = String(rec.fullName || "")
        .toLowerCase()
        .replace(/\s+/g, " ")
        .trim();
      if (cleanName) {
        const list = byFullNameCounts.get(cleanName) || [];
        list.push(rec);
        byFullNameCounts.set(cleanName, list);
      }
    });

    const nowIso = new Date().toISOString();
    const session = getSession();
    const actorUid = auth.currentUser?.uid || session?.uid || "admin";

    let updatedCount = 0;
    let unchangedCount = 0;
    let unmatchedCount = 0;
    let invalidCount = 0;
    const updatedRecords: CentralCadetRecord[] = [];
    const results: BulkPhotoImportRowResult[] = [];

    for (let idx = 0; idx < payload.items.length; idx++) {
      const item = payload.items[idx];
      const rowIndex = Number(item.rowIndex || idx + 1);
      const rawId = String(item.internalRecordId || "").trim();
      const rawCadetNo = String(item.cadetNumber || "").trim();
      const rawExNo = String(item.exCadetNumber || "").trim();
      const rawName = String(item.fullName || "").trim();
      const identifierLabel = rawCadetNo || rawExNo || rawId || rawName || `Row #${rowIndex}`;

      const normalizedUrl = normalizeSubmittedPhotoUrl(item.imageUrl);
      if (!normalizedUrl) {
        invalidCount += 1;
        results.push({
          rowIndex,
          identifier: identifierLabel,
          cadetNumber: rawCadetNo,
          fullName: rawName,
          status: "invalid_url",
          reason: "Missing or invalid image link URL.",
        });
        continue;
      }

      let match: CentralCadetRecord | undefined;
      if (rawId && byRecordId.has(rawId.toUpperCase())) {
        match = byRecordId.get(rawId.toUpperCase());
      } else if (rawCadetNo && byCadetNumber.has(rawCadetNo.toUpperCase())) {
        match = byCadetNumber.get(rawCadetNo.toUpperCase());
      } else if (rawExNo && byExCadetNumber.has(rawExNo.toUpperCase())) {
        match = byExCadetNumber.get(rawExNo.toUpperCase());
      } else if (rawCadetNo && byExCadetNumber.has(rawCadetNo.toUpperCase())) {
        match = byExCadetNumber.get(rawCadetNo.toUpperCase());
      } else if (rawName) {
        const cleanName = rawName.toLowerCase().replace(/\s+/g, " ").trim();
        const hits = byFullNameCounts.get(cleanName) || [];
        if (hits.length === 1) match = hits[0];
      }

      if (!match) {
        unmatchedCount += 1;
        results.push({
          rowIndex,
          identifier: identifierLabel,
          cadetNumber: rawCadetNo,
          fullName: rawName,
          status: "unmatched",
          imageUrl: normalizedUrl,
          reason: "No unique Central Cadet Database record matched this identifier.",
        });
        continue;
      }

      const prevActive = String(
        match.currentPhotoUrl || match.originalPhotoUrl || match.profilePhotoUrl || ""
      ).trim();

      if (prevActive === normalizedUrl || (prevActive && !overwriteExisting)) {
        unchangedCount += 1;
        results.push({
          rowIndex,
          identifier: identifierLabel,
          cadetNumber: match.cadetNumber,
          fullName: match.fullName,
          status: "unchanged",
          imageUrl: prevActive,
          reason:
            prevActive === normalizedUrl
              ? "Photo link is already identical."
              : "Existing photo preserved (overwrite disabled).",
        });
        continue;
      }

      const nextRec: CentralCadetRecord = {
        ...match,
        profilePhotoUrl: overwriteExisting || !match.profilePhotoUrl ? normalizedUrl : match.profilePhotoUrl,
        originalPhotoUrl: overwriteExisting || !match.originalPhotoUrl ? normalizedUrl : match.originalPhotoUrl,
        originalPhotoRef: match.originalPhotoRef || "historical_import_url",
        currentPhotoUrl: normalizedUrl,
        currentPhotoRef: "excel_bulk_import",
        photoVersion: Math.max(1, Number(match.photoVersion || 0) + 1),
        photoUpdatedAt: nowIso,
        photoUpdatedByUserId: actorUid,
        photoApprovalStatus: "APPROVED",
        updatedAt: nowIso,
      };
      updatedRecords.push(nextRec);
      updatedCount += 1;
      results.push({
        rowIndex,
        identifier: identifierLabel,
        cadetNumber: match.cadetNumber,
        fullName: match.fullName,
        status: "updated",
        imageUrl: normalizedUrl,
        reason: "Photo updated in Central Cadet Database.",
      });
    }

    if (updatedRecords.length > 0) {
      let batch = writeBatch(db);
      let ops = 0;
      for (const rec of updatedRecords) {
        batch.set(doc(db, "central_cadet_records", rec.internalRecordId), rec, { merge: true });
        ops += 1;
        if (ops >= 350) {
          await batch.commit();
          batch = writeBatch(db);
          ops = 0;
        }
      }
      if (ops > 0) {
        await batch.commit();
      }
    }

    responseData = {
      success: true,
      totalRows: payload.items.length,
      updatedCount,
      unchangedCount,
      unmatchedCount,
      invalidCount,
      updatedRecords,
      results,
    };
  }

  // Mirror updated records into Firestore when authenticated
  if (responseData && responseData.updatedRecords.length > 0 && hasLiveFirebaseUser()) {
    try {
      let batch = writeBatch(db);
      let ops = 0;
      for (const rec of responseData.updatedRecords) {
        batch.set(doc(db, "central_cadet_records", rec.internalRecordId), rec, { merge: true });
        ops += 1;
        if (ops >= 350) {
          await batch.commit();
          batch = writeBatch(db);
          ops = 0;
        }
      }
      if (ops > 0) {
        await batch.commit();
      }
    } catch {
      // Non-fatal Firestore mirror error
    }
  }

  if (responseData && responseData.updatedRecords.length > 0) {
    await syncUpdatedCentralRecordsToLocalStore(responseData.updatedRecords).catch(() => {});
  }

  return responseData!;
}
