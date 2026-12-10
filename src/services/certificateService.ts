import {
  auth,
  collection,
  db,
  doc,
  getDoc,
  getDownloadURL,
  getDocs,
  query,
  setDoc,
  storage,
  storageRef,
  uploadBytesResumable,
  where,
} from "../firebase";
import { apiFetch, isJsonResponse } from "../lib/api";
import { derivePermanentUserId, getServerAuthHeaders, getSession } from "../lib/auth";
import {
  DEFAULT_CERTIFICATE_TEMPLATE,
  buildDefaultCertificateDraft,
  computeMissingCertificateFields,
  formatSignatoryHeading,
  renderCertificateBodyTemplate,
  resolveCertificateQrUrl,
} from "../lib/certificateTemplates";
import { getDynamicProfileBundle } from "./cadetSystemService";
import type {
  CadetAutoFillBundle,
  CertificateApplication,
  CertificateAuditEntry,
  CertificateDraftData,
  CertificateOverviewStats,
  CertificateStatus,
  CertificateTemplate,
  IssuedCertificate,
  PublicCertificateVerification,
  RankUpdateScope,
} from "../types/certificate";

function makeLocalId(prefix: string): string {
  return `${prefix}_${Date.now()}_${Math.random().toString(36).slice(2, 8)}`;
}

function hasLiveFirebaseUser(): boolean {
  return Boolean(auth.currentUser && !auth.currentUser.isAnonymous);
}

function resolveSessionUid(): string {
  const session = getSession();
  return auth.currentUser?.uid || session?.uid || session?.id || "";
}

function stripUndefined<T>(input: T): T {
  if (Array.isArray(input)) {
    return input.map((v) => stripUndefined(v)) as unknown as T;
  }
  if (input && typeof input === "object") {
    const out: Record<string, any> = {};
    for (const [k, v] of Object.entries(input as Record<string, any>)) {
      if (v !== undefined) {
        out[k] = stripUndefined(v);
      }
    }
    return out as T;
  }
  return input;
}

function mergeById<T extends { id: string }>(primary: T[], secondary: T[]): T[] {
  const map = new Map<string, T>();
  for (const item of secondary) {
    if (item?.id) map.set(item.id, item);
  }
  for (const item of primary) {
    if (item?.id) map.set(item.id, { ...(map.get(item.id) || {}), ...item });
  }
  return Array.from(map.values());
}

function sortNewestFirst<T extends { createdAt?: string; updatedAt?: string }>(items: T[]): T[] {
  return [...items].sort((a, b) =>
    (b.updatedAt || b.createdAt || "").localeCompare(a.updatedAt || a.createdAt || "")
  );
}

function buildPublicVerificationFromIssued(
  cert: IssuedCertificate
): PublicCertificateVerification {
  const snap = cert.certificateDataSnapshot;
  return stripUndefined({
    id: cert.certificateId,
    certificateId: cert.certificateId,
    serialNumber: cert.serialNumber,
    cadetName: (snap.cadetNameEnglish || "Cadet").trim() || "Cadet",
    cadetNumber: (snap.cadetNumber || cert.cadetNumber || "N/A").trim() || "N/A",
    cadetRank: (snap.cadetRank || "Cadet").trim() || "Cadet",
    certificateType: cert.certificateType || "Certificate of Endorsement",
    issueDate: cert.issueDate || new Date().toISOString().slice(0, 10),
    issuingInstitution:
      (snap.headerInstitutionName || snap.institution || "Cox’s Bazar City College BNCC Platoon")
        .trim(),
    platoon: snap.platoon || "Cox’s Bazar City College BNCC Platoon (Army Wing)",
    wing: snap.wing || "Army",
    battalion: snap.battalion || "15th BNCC Battalion",
    regiment: snap.regiment || "Karnaphuli Regiment",
    status: cert.status === "Revoked" ? ("Revoked" as const) : ("Valid" as const),
    revisionNumber: Math.max(1, Number(cert.revisionNumber) || 1),
    revokedAt: cert.revokedAt,
    revocationReason: cert.revocationReason,
    verificationUrl: cert.verificationUrl || `/verify-certificate/${cert.certificateId}`,
    updatedAt: new Date().toISOString(),
  });
}

async function syncIssuedRecordsToFirestore(params: {
  application?: CertificateApplication;
  issuedCertificate: IssuedCertificate;
  publicVerification?: PublicCertificateVerification;
  auditEntry?: CertificateAuditEntry;
}) {
  if (!hasLiveFirebaseUser()) return;
  const pubDoc =
    params.publicVerification || buildPublicVerificationFromIssued(params.issuedCertificate);
  const serialKey = pubDoc.serialNumber.toUpperCase();
  const tasks: Promise<unknown>[] = [
    setDoc(
      doc(db, "issued_certificates", params.issuedCertificate.certificateId),
      stripUndefined({
        ...params.issuedCertificate,
        cadetNumber: params.issuedCertificate.cadetNumber || "N/A",
      }),
      { merge: true }
    ),
    setDoc(
      doc(db, "public_certificate_verifications", pubDoc.certificateId),
      stripUndefined(pubDoc),
      { merge: true }
    ),
    setDoc(
      doc(db, "public_certificate_verifications", serialKey),
      stripUndefined({ ...pubDoc, id: serialKey }),
      { merge: true }
    ),
  ];

  if (params.application) {
    tasks.push(
      setDoc(
        doc(db, "certificate_applications", params.application.id),
        stripUndefined(params.application),
        { merge: true }
      )
    );
  }

  if (params.auditEntry) {
    tasks.push(
      setDoc(
        doc(db, "certificate_audit_logs", params.auditEntry.id),
        stripUndefined(params.auditEntry),
        { merge: true }
      )
    );
  }

  if (
    params.issuedCertificate.userId &&
    !params.issuedCertificate.userId.startsWith("manual_")
  ) {
    const cert = params.issuedCertificate;
    tasks.push(
      setDoc(
        doc(db, "cadet_certificates", cert.certificateId),
        stripUndefined({
          id: cert.certificateId,
          userId: cert.userId,
          cadetProfileId: cert.cadetProfileId || cert.userId,
          title: cert.certificateType,
          category: "Participation",
          certificateCode: cert.serialNumber,
          issueDate: cert.issueDate,
          issuedBy: cert.certificateDataSnapshot.authorizedPersonName
            ? formatSignatoryHeading(cert.certificateDataSnapshot.authorizedPersonName)
            : cert.issuedByName,
          verificationStatus: cert.status === "Revoked" ? "Revoked" : "Verified",
          remarks: `Purpose: ${cert.certificateDataSnapshot.certificatePurpose || ""}`,
          createdAt: cert.createdAt,
        }),
        { merge: true }
      )
    );
  }

  await Promise.all(tasks).catch(() => undefined);
}

export async function getActiveCertificateTemplate(): Promise<CertificateTemplate> {
  try {
    const res = await apiFetch("/api/certificates/template");
    if (res.ok && isJsonResponse(res)) {
      const data = await res.json();
      if (data?.template) {
        return { ...DEFAULT_CERTIFICATE_TEMPLATE, ...data.template };
      }
    }
  } catch {
    // Fallback to Firestore
  }
  if (hasLiveFirebaseUser()) {
    try {
      const snap = await getDoc(doc(db, "certificate_templates", "default_endorsement"));
      if (snap.exists()) {
        return { ...DEFAULT_CERTIFICATE_TEMPLATE, ...(snap.data() as any) };
      }
    } catch {
      // Fallback to default
    }
  }
  return { ...DEFAULT_CERTIFICATE_TEMPLATE };
}

export async function getCadetCertificateRecords(userIdOverride?: string): Promise<{
  bundle: CadetAutoFillBundle;
  applications: CertificateApplication[];
  issuedCertificates: IssuedCertificate[];
  template: CertificateTemplate;
}> {
  const uid = userIdOverride || resolveSessionUid();
  const session = getSession();

  const [serverData, profileBundle, fsRecords, fallbackTemplate] = await Promise.all([
    (async () => {
      try {
        const headers = await getServerAuthHeaders();
        const res = await apiFetch("/api/certificates/my-records", {
          headers,
          credentials: "include",
        });
        if (res.ok && isJsonResponse(res)) {
          return await res.json();
        }
      } catch {
        // Continue with Firestore hydration
      }
      return null;
    })(),
    uid ? getDynamicProfileBundle(uid).catch(() => null) : Promise.resolve(null),
    (async () => {
      if (!uid || !hasLiveFirebaseUser()) {
        return { applications: [] as CertificateApplication[], issued: [] as IssuedCertificate[] };
      }
      try {
        const [appSnap, issuedSnap] = await Promise.all([
          getDocs(query(collection(db, "certificate_applications"), where("ownerUid", "==", uid))),
          getDocs(query(collection(db, "issued_certificates"), where("ownerUid", "==", uid))),
        ]);
        return {
          applications: appSnap.docs.map((d) => d.data() as CertificateApplication),
          issued: issuedSnap.docs.map((d) => d.data() as IssuedCertificate),
        };
      } catch {
        return { applications: [] as CertificateApplication[], issued: [] as IssuedCertificate[] };
      }
    })(),
    getActiveCertificateTemplate(),
  ]);

  const srvBundle: Partial<CadetAutoFillBundle> = serverData?.bundle || {};
  const template: CertificateTemplate = serverData?.template
    ? { ...DEFAULT_CERTIFICATE_TEMPLATE, ...serverData.template }
    : fallbackTemplate;

  const cp = profileBundle?.cadetProfile;
  const personal = profileBundle?.userProfile;
  const hist = profileBundle?.historicalRecord;

  const cadetStatus =
    cp?.cadetStatus ||
    profileBundle?.user?.cadetStatus ||
    srvBundle.cadetStatus ||
    "Standard User";

  const resolvedNumber =
    cp?.currentProfileCadetNumber ||
    cp?.cadetNumber ||
    hist?.linkedProfileCadetNumber ||
    hist?.cadetNumber ||
    srvBundle.cadetNumber ||
    "";

  // Allow all authenticated non-suspended users/candidates to submit applications cleanly.
  const isEligibleCadet = Boolean(uid) && cadetStatus !== "Suspended";

  const bundle: CadetAutoFillBundle = {
    userId: uid,
    permanentUserId:
      cp?.permanentUserId ||
      personal?.permanentUserId ||
      srvBundle.permanentUserId ||
      derivePermanentUserId(uid),
    cadetProfileId: cp?.id || srvBundle.cadetProfileId || uid,
    cadetNameEnglish:
      personal?.fullNameEnglish ||
      cp?.fullNameEnglish ||
      hist?.fullName ||
      srvBundle.cadetNameEnglish ||
      session?.name ||
      "",
    cadetNameBangla:
      personal?.fullNameBangla ||
      cp?.fullNameBangla ||
      hist?.banglaName ||
      srvBundle.cadetNameBangla ||
      "",
    cadetNumber: resolvedNumber,
    officialCadetNumber:
      cp?.officialCadetNumber ||
      cp?.cadetNumber ||
      hist?.cadetNumber ||
      srvBundle.officialCadetNumber ||
      resolvedNumber,
    cadetPhotoUrl:
      cp?.currentPhotoUrl ||
      cp?.photoUrl ||
      hist?.currentPhotoUrl ||
      hist?.originalPhotoUrl ||
      personal?.photoURL ||
      srvBundle.cadetPhotoUrl ||
      session?.photoURL ||
      "",
    currentRank: cp?.currentRank || hist?.rank || srvBundle.currentRank || "Cadet",
    battalion: cp?.battalion || srvBundle.battalion || "15th BNCC Battalion",
    regiment: cp?.regiment || srvBundle.regiment || "Karnaphuli Regiment",
    company: cp?.company || srvBundle.company || "E Company",
    wing: cp?.wing || hist?.wing || srvBundle.wing || "Army",
    platoon:
      cp?.platoon ||
      srvBundle.platoon ||
      "Cox’s Bazar City College BNCC Platoon (Army Wing)",
    batch:
      (cp as any)?.batch ||
      hist?.batch ||
      personal?.academicSession ||
      srvBundle.batch ||
      "",
    institution:
      cp?.institution ||
      personal?.institution ||
      hist?.institution ||
      srvBundle.institution ||
      "Cox’s Bazar City College",
    cadetStatus,
    isEligibleCadet,
    eligibilityReason: isEligibleCadet
      ? undefined
      : "Your account is currently suspended. Please contact the BNCC administration.",
    allowDuplicateCertificateTypes: srvBundle.allowDuplicateCertificateTypes || [],
    missingFields: [],
  };

  bundle.missingFields = computeMissingCertificateFields({
    cadetNameEnglish: bundle.cadetNameEnglish,
    cadetNumber: bundle.cadetNumber,
    cadetRank: bundle.currentRank,
    batch: bundle.batch,
    cadetPhotoUrl: bundle.cadetPhotoUrl,
    battalion: bundle.battalion,
    regiment: bundle.regiment,
    institution: bundle.institution,
  });

  const serverApps: CertificateApplication[] = Array.isArray(serverData?.applications)
    ? serverData.applications
    : [];
  const serverIssued: IssuedCertificate[] = Array.isArray(serverData?.issuedCertificates)
    ? serverData.issuedCertificates
    : [];

  return {
    bundle,
    applications: sortNewestFirst(mergeById(serverApps, fsRecords.applications)),
    issuedCertificates: sortNewestFirst(mergeById(serverIssued, fsRecords.issued)),
    template,
  };
}

export async function submitCadetCertificateApplication(params: {
  certificateType: string;
  purpose: string;
  additionalNotes: string;
  status: "Draft" | "Pending";
  applicationId?: string;
  profileOverrides?: {
    cadetNameEnglish?: string;
    cadetNameBangla?: string;
    cadetNumber?: string;
    batch?: string;
    cadetRank?: string;
  };
}): Promise<CertificateApplication> {
  const { bundle, applications, template } = await getCadetCertificateRecords();
  if (!bundle.isEligibleCadet) {
    throw new Error(
      bundle.eligibilityReason ||
        "Your account is currently suspended. Please contact the BNCC administration."
    );
  }

  const ov = params.profileOverrides || {};
  const mergedBundle: CadetAutoFillBundle = {
    ...bundle,
    cadetNameEnglish: ov.cadetNameEnglish?.trim() || bundle.cadetNameEnglish,
    cadetNameBangla: ov.cadetNameBangla?.trim() || bundle.cadetNameBangla,
    cadetNumber: ov.cadetNumber?.trim() || bundle.cadetNumber,
    batch: ov.batch?.trim() || bundle.batch,
    currentRank: ov.cadetRank?.trim() || bundle.currentRank,
  };

  const headers = await getServerAuthHeaders({ "Content-Type": "application/json" });
  const isUpdate = Boolean(params.applicationId);
  const endpoint = isUpdate
    ? `/api/certificates/applications/${encodeURIComponent(params.applicationId!)}`
    : "/api/certificates/applications";

  const payload = {
    certificateType: params.certificateType,
    purpose: params.purpose,
    additionalNotes: params.additionalNotes,
    status: params.status,
    applicationId: params.applicationId,
    profileHints: mergedBundle,
  };

  const res = await apiFetch(endpoint, {
    method: isUpdate ? "PATCH" : "POST",
    headers,
    credentials: "include",
    body: JSON.stringify(payload),
  }).catch(() => null);

  if (res && !res.ok && isJsonResponse(res)) {
    // Only allow fallback to direct Firestore when server auth isn't hydrated yet (401)
    // or app doesn't exist on server disk (404 on PATCH) and Firebase user is active.
    const canFallbackToFirestore =
      hasLiveFirebaseUser() && (res.status === 401 || (isUpdate && res.status === 404));
    if (!canFallbackToFirestore) {
      const err = await res.json().catch(() => null);
      throw new Error(err?.error || "Failed to save certificate application");
    }
  }

  let savedApp: CertificateApplication | null = null;
  if (res?.ok && isJsonResponse(res)) {
    const data = await res.json();
    savedApp = data?.application || null;
  }

  if (!savedApp && hasLiveFirebaseUser()) {
    if (!params.applicationId) {
      const existingActive = applications.find(
        (a) =>
          ["Draft", "Pending", "Under Review", "Revision Required", "Approved"].includes(
            a.status
          ) &&
          a.certificateType.trim().toLowerCase() === params.certificateType.trim().toLowerCase()
      );
      if (existingActive) {
        throw new Error(
          `You already have an active "${params.certificateType}" application (${existingActive.status}, Reference: ${existingActive.id}).`
        );
      }
    }
    const uid = resolveSessionUid();
    const existingApp = params.applicationId
      ? applications.find((a) => a.id === params.applicationId)
      : undefined;
    const nowIso = new Date().toISOString();
    const draftData = buildDefaultCertificateDraft(mergedBundle, template, {
      certificateType: params.certificateType,
      purpose: params.purpose,
      additionalNotes: params.additionalNotes,
    });
    const appId = params.applicationId || makeLocalId("capp");
    savedApp = stripUndefined<CertificateApplication>({
      id: appId,
      ownerUid: uid,
      userId: uid,
      permanentUserId: mergedBundle.permanentUserId,
      cadetProfileId: mergedBundle.cadetProfileId,
      cadetNumber: mergedBundle.cadetNumber || "",
      status: params.status,
      certificateType: params.certificateType,
      purpose: params.purpose,
      additionalNotes: params.additionalNotes || "",
      originalProfileRank: existingApp?.originalProfileRank || mergedBundle.currentRank || "Cadet",
      rankScope: "certificate_only",
      permanentRankApplied: false,
      draftData,
      missingRequiredFields: computeMissingCertificateFields(draftData),
      submittedByUid: uid,
      submittedByName: mergedBundle.cadetNameEnglish || "Candidate",
      submittedAt: params.status === "Pending" ? existingApp?.submittedAt || nowIso : existingApp?.submittedAt,
      createdAt: existingApp?.createdAt || nowIso,
      updatedAt: nowIso,
    });
    await setDoc(doc(db, "certificate_applications", appId), savedApp, { merge: true });
  } else if (savedApp && hasLiveFirebaseUser()) {
    setDoc(
      doc(db, "certificate_applications", savedApp.id),
      stripUndefined(savedApp),
      { merge: true }
    ).catch(() => undefined);
  }

  if (!savedApp) {
    throw new Error("Could not submit certificate application. Please sign in and try again.");
  }
  return savedApp;
}

export interface DuplicateOverrideEntry {
  userId: string;
  certificateType: string;
  grantedByUid: string;
  grantedByName: string;
  reason: string;
  grantedAt: string;
}

export interface AdminCertificateOverviewResponse {
  stats: CertificateOverviewStats;
  applications: Array<
    CertificateApplication & {
      liveProfileRank?: string;
      liveProfilePhotoUrl?: string;
      liveMissingFields?: string[];
    }
  >;
  issuedCertificates: IssuedCertificate[];
  activeTemplate: CertificateTemplate;
  templates: CertificateTemplate[];
  duplicateOverrides: DuplicateOverrideEntry[];
  auditLogs: CertificateAuditEntry[];
}

export async function getAdminCertificatesOverview(): Promise<AdminCertificateOverviewResponse> {
  const headers = await getServerAuthHeaders();

  const [serverData, fsData, fallbackTemplate] = await Promise.all([
    apiFetch("/api/admin/certificates/overview", {
      headers,
      credentials: "include",
    })
      .then(async (res) => (res.ok && isJsonResponse(res) ? await res.json() : null))
      .catch(() => null),
    (async () => {
      if (!hasLiveFirebaseUser()) {
        return {
          applications: [] as CertificateApplication[],
          issuedCertificates: [] as IssuedCertificate[],
          auditLogs: [] as CertificateAuditEntry[],
        };
      }
      try {
        const [appSnap, issuedSnap, logSnap] = await Promise.all([
          getDocs(collection(db, "certificate_applications")),
          getDocs(collection(db, "issued_certificates")),
          getDocs(collection(db, "certificate_audit_logs")),
        ]);
        return {
          applications: appSnap.docs.map((d) => d.data() as CertificateApplication),
          issuedCertificates: issuedSnap.docs.map((d) => d.data() as IssuedCertificate),
          auditLogs: logSnap.docs.map((d) => d.data() as CertificateAuditEntry),
        };
      } catch {
        return {
          applications: [] as CertificateApplication[],
          issuedCertificates: [] as IssuedCertificate[],
          auditLogs: [] as CertificateAuditEntry[],
        };
      }
    })(),
    getActiveCertificateTemplate(),
  ]);

  const srvApps: AdminCertificateOverviewResponse["applications"] = Array.isArray(
    serverData?.applications
  )
    ? serverData.applications
    : [];
  const srvIssued: IssuedCertificate[] = Array.isArray(serverData?.issuedCertificates)
    ? serverData.issuedCertificates
    : [];
  const srvLogs: CertificateAuditEntry[] = Array.isArray(serverData?.auditLogs)
    ? serverData.auditLogs
    : [];

  const mergedApps = sortNewestFirst(mergeById(srvApps, fsData.applications)).map((appItem) => ({
    ...appItem,
    liveMissingFields:
      (appItem as any).liveMissingFields || computeMissingCertificateFields(appItem.draftData),
  }));
  const mergedIssued = sortNewestFirst(mergeById(srvIssued, fsData.issuedCertificates));
  const mergedLogs = mergeById(srvLogs, fsData.auditLogs).sort((a, b) =>
    (b.timestamp || "").localeCompare(a.timestamp || "")
  );

  const activeTemplate: CertificateTemplate = serverData?.activeTemplate
    ? { ...DEFAULT_CERTIFICATE_TEMPLATE, ...serverData.activeTemplate }
    : fallbackTemplate;

  const stats: CertificateOverviewStats = {
    totalApplications: mergedApps.length,
    draftCount: mergedApps.filter((a) => a.status === "Draft").length,
    pendingCount: mergedApps.filter((a) => a.status === "Pending").length,
    underReviewCount: mergedApps.filter((a) => a.status === "Under Review").length,
    revisionRequiredCount: mergedApps.filter((a) => a.status === "Revision Required").length,
    approvedCount: mergedApps.filter((a) => a.status === "Approved").length,
    issuedCount: mergedIssued.filter((c) => c.status === "Issued").length,
    rejectedCount: mergedApps.filter((a) => a.status === "Rejected").length,
    revokedCount: mergedIssued.filter((c) => c.status === "Revoked").length,
  };

  return {
    stats,
    applications: mergedApps,
    issuedCertificates: mergedIssued,
    activeTemplate,
    templates: Array.isArray(serverData?.templates)
      ? serverData.templates
      : [activeTemplate],
    duplicateOverrides: Array.isArray(serverData?.duplicateOverrides)
      ? serverData.duplicateOverrides
      : [],
    auditLogs: mergedLogs,
  };
}

export async function adminSetDuplicateAllowance(params: {
  userId: string;
  certificateType: string;
  allow: boolean;
  reason?: string;
}): Promise<DuplicateOverrideEntry[]> {
  const headers = await getServerAuthHeaders({ "Content-Type": "application/json" });
  const res = await apiFetch("/api/admin/certificates/allow-duplicate", {
    method: "POST",
    headers,
    credentials: "include",
    body: JSON.stringify(params),
  });
  const data = isJsonResponse(res) ? await res.json().catch(() => ({})) : {};
  if (!res.ok) {
    throw new Error(data?.error || "Failed to update duplicate application allowance");
  }
  return Array.isArray(data.duplicateOverrides) ? data.duplicateOverrides : [];
}

export async function getAdminCadetAutoFillBundle(
  userId: string
): Promise<{ bundle: CadetAutoFillBundle; template: CertificateTemplate }> {
  const fallback = await getCadetCertificateRecords(userId);
  return { bundle: fallback.bundle, template: fallback.template };
}

export async function adminSaveCertificateApplication(params: {
  applicationId: string;
  draftData: CertificateDraftData;
  status?: CertificateStatus;
  rankScope: RankUpdateScope;
  adminReviewNotes?: string;
  rejectionOrRevisionReason?: string;
  applicationFallback?: CertificateApplication;
}): Promise<CertificateApplication> {
  const headers = await getServerAuthHeaders({ "Content-Type": "application/json" });
  const res = await apiFetch(
    `/api/admin/certificates/applications/${encodeURIComponent(params.applicationId)}`,
    {
      method: "PATCH",
      headers,
      credentials: "include",
      body: JSON.stringify(params),
    }
  ).catch(() => null);

  if (res && !res.ok && isJsonResponse(res)) {
    const canFallback = hasLiveFirebaseUser() && (res.status === 401 || res.status === 404);
    if (!canFallback) {
      const err = await res.json().catch(() => null);
      throw new Error(err?.error || "Failed to update certificate application");
    }
  }

  let updated: CertificateApplication | null = null;
  if (res?.ok && isJsonResponse(res)) {
    const data = await res.json();
    updated = data?.application || null;
  }

  if (!updated && hasLiveFirebaseUser() && params.applicationFallback) {
    const nowIso = new Date().toISOString();
    const session = getSession();
    const nextStatus = params.status || params.applicationFallback.status;
    updated = stripUndefined<CertificateApplication>({
      ...params.applicationFallback,
      status: nextStatus === "Issued" ? params.applicationFallback.status : nextStatus,
      certificateType: params.draftData.certificateType || params.applicationFallback.certificateType,
      purpose: params.draftData.certificatePurpose || params.applicationFallback.purpose,
      additionalNotes: params.draftData.additionalNotes,
      rankScope: params.rankScope,
      draftData: params.draftData,
      missingRequiredFields: computeMissingCertificateFields(params.draftData),
      adminReviewNotes: params.adminReviewNotes ?? params.applicationFallback.adminReviewNotes,
      rejectionOrRevisionReason:
        params.rejectionOrRevisionReason ?? params.applicationFallback.rejectionOrRevisionReason,
      reviewedByUid: session?.uid || session?.id || auth.currentUser?.uid || "admin",
      reviewedByName: session?.name || session?.email || "Administrator",
      reviewedAt: nowIso,
      updatedAt: nowIso,
    });
  }

  if (updated && hasLiveFirebaseUser()) {
    await setDoc(
      doc(db, "certificate_applications", updated.id),
      stripUndefined(updated),
      { merge: true }
    ).catch(() => undefined);
  }
  if (!updated) {
    throw new Error("Server unreachable while saving certificate edits.");
  }
  return updated;
}

export async function storeCertificatePdfPermanent(params: {
  certificateId: string;
  ownerUid: string;
  pdfBlob: Blob;
  pdfDataUri: string;
}): Promise<{
  pdfDataUri: string;
  pdfDownloadUrl?: string;
  pdfStoragePath?: string;
  pdfStorageProvider: "firebase_storage" | "server_vault" | "hybrid";
}> {
  if (!params.pdfBlob || params.pdfBlob.size < 16 || !params.pdfDataUri) {
    throw new Error("Generated PDF buffer is empty or invalid.");
  }

  const safeOwner = (params.ownerUid || "general").replace(/[^a-zA-Z0-9_-]/g, "_");
  const safeCertId = params.certificateId.replace(/[^a-zA-Z0-9_-]/g, "_");
  const firebasePath = `certificates/${safeOwner}/${safeCertId}.pdf`;

  let firebaseUrl: string | undefined;
  if (hasLiveFirebaseUser() && storage) {
    try {
      const refObj = storageRef(storage, firebasePath);
      await new Promise<void>((resolve, reject) => {
        const task = uploadBytesResumable(refObj, params.pdfBlob, {
          contentType: "application/pdf",
          cacheControl: "private, max-age=31536000",
        });
        const timer = setTimeout(() => {
          try {
            task.cancel();
          } catch {
            // ignore
          }
          reject(new Error("FIREBASE_STORAGE_TIMEOUT"));
        }, 7000);
        task.on(
          "state_changed",
          undefined,
          (err) => {
            clearTimeout(timer);
            reject(err);
          },
          () => {
            clearTimeout(timer);
            resolve();
          }
        );
      });
      firebaseUrl = await getDownloadURL(refObj);
    } catch {
      firebaseUrl = undefined;
    }
  }

  return {
    pdfDataUri: params.pdfDataUri,
    pdfDownloadUrl: firebaseUrl,
    pdfStoragePath: firebaseUrl ? firebasePath : `server_vault/certificates/${safeCertId}.pdf`,
    pdfStorageProvider: firebaseUrl ? "hybrid" : "server_vault",
  };
}

export async function logCertificateAuditEvent(params: {
  action: CertificateAuditEntry["action"];
  targetType: CertificateAuditEntry["targetType"];
  targetId: string;
  userId?: string;
  cadetNumber?: string;
  summary: string;
}): Promise<void> {
  try {
    const headers = await getServerAuthHeaders({ "Content-Type": "application/json" });
    await apiFetch("/api/admin/certificates/audit-event", {
      method: "POST",
      headers,
      credentials: "include",
      body: JSON.stringify(params),
    }).catch(() => null);
  } catch {
    // Non-blocking audit call
  }
}

export async function logAdminActivityEvent(params: {
  action: string;
  candidateId?: string;
  cadetNumber?: string;
  details: string;
}): Promise<void> {
  try {
    const headers = await getServerAuthHeaders({ "Content-Type": "application/json" });
    await apiFetch("/api/admin/activity-logs", {
      method: "POST",
      headers,
      credentials: "include",
      body: JSON.stringify(params),
    }).catch(() => null);
  } catch {
    // Non-blocking audit call
  }
}

export async function adminApproveAndIssueCertificate(params: {
  applicationId: string;
  certificateId?: string;
  serialNumber?: string;
  draftData: CertificateDraftData;
  rankScope: RankUpdateScope;
  adminReviewNotes?: string;
  allowMissingPhotoOverride?: boolean;
  pdfDataUri?: string;
  pdfDownloadUrl?: string;
  pdfStoragePath?: string;
  pdfStorageProvider?: "firebase_storage" | "server_vault" | "hybrid";
  requireStoredPdf?: boolean;
  applicationFallback?: CertificateApplication;
}): Promise<{
  application: CertificateApplication;
  issuedCertificate: IssuedCertificate;
  publicVerification: PublicCertificateVerification;
}> {
  const headers = await getServerAuthHeaders({ "Content-Type": "application/json" });
  const res = await apiFetch(
    `/api/admin/certificates/applications/${encodeURIComponent(params.applicationId)}/approve-and-issue`,
    {
      method: "POST",
      headers,
      credentials: "include",
      body: JSON.stringify(params),
    }
  ).catch(() => null);

  if (res && res.ok && isJsonResponse(res)) {
    const data = await res.json();
    await syncIssuedRecordsToFirestore({
      application: data.application,
      issuedCertificate: data.issuedCertificate,
      publicVerification: data.publicVerification,
    });
    return {
      application: data.application,
      issuedCertificate: data.issuedCertificate,
      publicVerification: data.publicVerification,
    };
  }

  if (res && isJsonResponse(res)) {
    const canFallback = hasLiveFirebaseUser() && (res.status === 401 || res.status === 404);
    if (!canFallback) {
      const err = await res.json().catch(() => null);
      throw new Error(err?.error || "Failed to approve and issue certificate");
    }
  }

  // Firestore fallback when server is offline or unauthenticated on cookie
  if (hasLiveFirebaseUser() && params.applicationFallback) {
    const session = getSession();
    const nowIso = new Date().toISOString();
    const year = new Date().getFullYear();
    const certificateId =
      params.certificateId ||
      `CERT-${year}-${Math.random().toString(16).slice(2, 10).toUpperCase()}`;
    const serialNumber =
      params.serialNumber && params.serialNumber.toUpperCase() !== "PENDING APPROVAL"
        ? params.serialNumber.toUpperCase()
        : `CBCC-BNCC-CERT-${year}-${String(Math.floor(1000 + Math.random() * 8999))}`;
    const finalDraft: CertificateDraftData = {
      ...params.draftData,
      cadetNumber: params.draftData.cadetNumber?.trim() || "N/A",
      cadetRank: params.draftData.cadetRank?.trim() || "Cadet",
      serialNumber,
      issueDate: params.draftData.issueDate || nowIso.slice(0, 10),
    };
    if (!finalDraft.certificateBody.trim()) {
      finalDraft.certificateBody = renderCertificateBodyTemplate(
        DEFAULT_CERTIFICATE_TEMPLATE.bodyTemplate,
        finalDraft
      );
    }

    const actorUid = session?.uid || session?.id || auth.currentUser?.uid || "admin";
    const actorName = session?.name || session?.email || "Administrator";
    const appDoc: CertificateApplication = stripUndefined({
      ...params.applicationFallback,
      status: "Issued",
      certificateType: finalDraft.certificateType,
      purpose: finalDraft.certificatePurpose,
      additionalNotes: finalDraft.additionalNotes,
      rankScope: params.rankScope,
      draftData: finalDraft,
      missingRequiredFields: computeMissingCertificateFields(finalDraft),
      adminReviewNotes: params.adminReviewNotes ?? params.applicationFallback.adminReviewNotes,
      approvedByUid: actorUid,
      approvedByName: actorName,
      approvedAt: nowIso,
      issuedCertificateId: certificateId,
      updatedAt: nowIso,
    });
    const issuedDoc: IssuedCertificate = stripUndefined({
      id: certificateId,
      certificateId,
      serialNumber,
      applicationId: appDoc.id,
      ownerUid: appDoc.ownerUid,
      userId: appDoc.userId,
      permanentUserId: appDoc.permanentUserId,
      cadetProfileId: appDoc.cadetProfileId,
      cadetNumber: finalDraft.cadetNumber,
      certificateType: finalDraft.certificateType,
      status: "Issued",
      revisionNumber: 1,
      issueDate: finalDraft.issueDate,
      issuedAt: nowIso,
      issuedByUid: actorUid,
      issuedByName: actorName,
      pdfFileName: `${certificateId}.pdf`,
      verificationUrl: `/verify-certificate/${certificateId}`,
      certificateDataSnapshot: finalDraft,
      createdAt: nowIso,
      updatedAt: nowIso,
    });
    const pubDoc = buildPublicVerificationFromIssued(issuedDoc);
    const auditEntry: CertificateAuditEntry = {
      id: makeLocalId("caud"),
      action: "CERTIFICATE_APPROVED_AND_ISSUED",
      actorUid,
      actorName,
      actorRole: session?.role || "admin",
      targetType: "certificate",
      targetId: certificateId,
      userId: appDoc.userId,
      cadetNumber: finalDraft.cadetNumber,
      summary: `Approved and issued Certificate ${serialNumber}.`,
      timestamp: nowIso,
    };

    await syncIssuedRecordsToFirestore({
      application: appDoc,
      issuedCertificate: issuedDoc,
      publicVerification: pubDoc,
      auditEntry,
    });
    return { application: appDoc, issuedCertificate: issuedDoc, publicVerification: pubDoc };
  }

  throw new Error("Failed to approve and issue certificate");
}

export async function adminDirectGenerateCertificate(params: {
  userId?: string;
  certificateId?: string;
  serialNumber?: string;
  draftData: CertificateDraftData;
  rankScope: RankUpdateScope;
  adminReviewNotes?: string;
  profileHints?: Partial<CadetAutoFillBundle>;
  pdfDataUri?: string;
  pdfDownloadUrl?: string;
  pdfStoragePath?: string;
  pdfStorageProvider?: "firebase_storage" | "server_vault" | "hybrid";
  requireStoredPdf?: boolean;
}): Promise<{
  application: CertificateApplication;
  issuedCertificate: IssuedCertificate;
  publicVerification: PublicCertificateVerification;
}> {
  const headers = await getServerAuthHeaders({ "Content-Type": "application/json" });
  const res = await apiFetch("/api/admin/certificates/direct-issue", {
    method: "POST",
    headers,
    credentials: "include",
    body: JSON.stringify(params),
  }).catch(() => null);

  if (res && res.ok && isJsonResponse(res)) {
    const data = await res.json();
    await syncIssuedRecordsToFirestore({
      application: data.application,
      issuedCertificate: data.issuedCertificate,
      publicVerification: data.publicVerification,
    });
    return {
      application: data.application,
      issuedCertificate: data.issuedCertificate,
      publicVerification: data.publicVerification,
    };
  }

  if (res && isJsonResponse(res) && res.status !== 401) {
    const err = await res.json().catch(() => null);
    throw new Error(err?.error || "Failed to generate certificate");
  }

  if (hasLiveFirebaseUser()) {
    const session = getSession();
    const nowIso = new Date().toISOString();
    const year = new Date().getFullYear();
    const targetUserId = params.userId?.trim() || makeLocalId("manual");
    const appId = makeLocalId("capp");
    const certificateId =
      params.certificateId ||
      `CERT-${year}-${Math.random().toString(16).slice(2, 10).toUpperCase()}`;
    const serialNumber =
      params.serialNumber && params.serialNumber.toUpperCase() !== "PENDING APPROVAL"
        ? params.serialNumber.toUpperCase()
        : `CBCC-BNCC-CERT-${year}-${String(Math.floor(1000 + Math.random() * 8999))}`;
    const finalDraft: CertificateDraftData = {
      ...params.draftData,
      cadetNumber: params.draftData.cadetNumber?.trim() || "N/A",
      cadetRank: params.draftData.cadetRank?.trim() || "Cadet",
      serialNumber,
      issueDate: params.draftData.issueDate || nowIso.slice(0, 10),
    };
    if (!finalDraft.certificateBody.trim()) {
      finalDraft.certificateBody = renderCertificateBodyTemplate(
        DEFAULT_CERTIFICATE_TEMPLATE.bodyTemplate,
        finalDraft
      );
    }
    const actorUid = session?.uid || session?.id || auth.currentUser?.uid || "admin";
    const actorName = session?.name || session?.email || "Administrator";
    const appDoc: CertificateApplication = stripUndefined({
      id: appId,
      ownerUid: targetUserId,
      userId: targetUserId,
      permanentUserId:
        params.profileHints?.permanentUserId || derivePermanentUserId(targetUserId),
      cadetProfileId: params.profileHints?.cadetProfileId || targetUserId,
      cadetNumber: finalDraft.cadetNumber,
      status: "Issued",
      certificateType: finalDraft.certificateType,
      purpose: finalDraft.certificatePurpose,
      additionalNotes: finalDraft.additionalNotes,
      originalProfileRank: params.profileHints?.currentRank || finalDraft.cadetRank || "Cadet",
      rankScope: params.rankScope,
      permanentRankApplied: false,
      draftData: finalDraft,
      missingRequiredFields: computeMissingCertificateFields(finalDraft),
      adminReviewNotes: params.adminReviewNotes || "Directly generated by Administrator.",
      submittedByUid: actorUid,
      submittedByName: finalDraft.cadetNameEnglish,
      submittedAt: nowIso,
      approvedByUid: actorUid,
      approvedByName: actorName,
      approvedAt: nowIso,
      issuedCertificateId: certificateId,
      createdAt: nowIso,
      updatedAt: nowIso,
    });
    const issuedDoc: IssuedCertificate = stripUndefined({
      id: certificateId,
      certificateId,
      serialNumber,
      applicationId: appId,
      ownerUid: targetUserId,
      userId: targetUserId,
      permanentUserId: appDoc.permanentUserId,
      cadetProfileId: appDoc.cadetProfileId,
      cadetNumber: finalDraft.cadetNumber,
      certificateType: finalDraft.certificateType,
      status: "Issued",
      revisionNumber: 1,
      issueDate: finalDraft.issueDate,
      issuedAt: nowIso,
      issuedByUid: actorUid,
      issuedByName: actorName,
      pdfFileName: `${certificateId}.pdf`,
      verificationUrl: `/verify-certificate/${certificateId}`,
      certificateDataSnapshot: finalDraft,
      createdAt: nowIso,
      updatedAt: nowIso,
    });
    const pubDoc = buildPublicVerificationFromIssued(issuedDoc);
    const auditEntry: CertificateAuditEntry = {
      id: makeLocalId("caud"),
      action: "CERTIFICATE_APPROVED_AND_ISSUED",
      actorUid,
      actorName,
      actorRole: session?.role || "admin",
      targetType: "certificate",
      targetId: certificateId,
      userId: targetUserId,
      cadetNumber: finalDraft.cadetNumber,
      summary: `Directly generated & issued Certificate ${serialNumber} for ${finalDraft.cadetNameEnglish}.`,
      timestamp: nowIso,
    };

    await syncIssuedRecordsToFirestore({
      application: appDoc,
      issuedCertificate: issuedDoc,
      publicVerification: pubDoc,
      auditEntry,
    });
    return { application: appDoc, issuedCertificate: issuedDoc, publicVerification: pubDoc };
  }

  throw new Error("Failed to generate certificate");
}

export async function adminUploadIssuedCertificatePdf(
  certificateId: string,
  pdfDataUri: string
): Promise<IssuedCertificate | null> {
  const headers = await getServerAuthHeaders({ "Content-Type": "application/json" });
  const res = await apiFetch(
    `/api/admin/certificates/issued/${encodeURIComponent(certificateId)}/pdf`,
    {
      method: "POST",
      headers,
      credentials: "include",
      body: JSON.stringify({ pdfDataUri }),
    }
  ).catch(() => null);
  if (res?.ok && isJsonResponse(res)) {
    const data = await res.json();
    return data?.issuedCertificate || null;
  }
  return null;
}

export async function adminUpdateIssuedCertificateQr(params: {
  certificateId: string;
  qrMode: "auto" | "custom";
  customQrUrl?: string;
  pdfDataUri?: string;
  pdfDownloadUrl?: string;
  pdfStoragePath?: string;
  pdfStorageProvider?: "firebase_storage" | "server_vault" | "hybrid";
  certificateFallback?: IssuedCertificate;
}): Promise<{
  issuedCertificate: IssuedCertificate;
  publicVerification?: PublicCertificateVerification;
}> {
  const headers = await getServerAuthHeaders({ "Content-Type": "application/json" });
  const res = await apiFetch(
    `/api/admin/certificates/issued/${encodeURIComponent(params.certificateId)}/qr`,
    {
      method: "PATCH",
      headers,
      credentials: "include",
      body: JSON.stringify(params),
    }
  ).catch(() => null);

  if (res && res.ok && isJsonResponse(res)) {
    const data = await res.json();
    if (data.issuedCertificate) {
      await syncIssuedRecordsToFirestore({
        issuedCertificate: data.issuedCertificate,
        publicVerification: data.publicVerification,
      });
    }
    return {
      issuedCertificate: data.issuedCertificate,
      publicVerification: data.publicVerification,
    };
  }

  if (res && isJsonResponse(res)) {
    const canFallback = hasLiveFirebaseUser() && (res.status === 401 || res.status === 404);
    if (!canFallback) {
      const err = await res.json().catch(() => null);
      throw new Error(err?.error || "Failed to update certificate QR settings");
    }
  }

  if (hasLiveFirebaseUser() && params.certificateFallback) {
    const existing = params.certificateFallback;
    const nextSnapshot: CertificateDraftData = {
      ...existing.certificateDataSnapshot,
      qrMode: params.qrMode,
      customQrUrl: params.qrMode === "custom" ? params.customQrUrl || "" : "",
    };
    const resolvedQrUrl = resolveCertificateQrUrl({
      draft: nextSnapshot,
      certificateId: existing.certificateId,
    });
    const updated: IssuedCertificate = stripUndefined({
      ...existing,
      qrMode: params.qrMode,
      customQrUrl: params.qrMode === "custom" ? params.customQrUrl || "" : undefined,
      resolvedQrUrl,
      pdfDownloadUrl: params.pdfDownloadUrl || existing.pdfDownloadUrl,
      pdfStoragePath: params.pdfStoragePath || existing.pdfStoragePath,
      pdfStorageProvider: params.pdfStorageProvider || existing.pdfStorageProvider,
      certificateDataSnapshot: nextSnapshot,
      updatedAt: new Date().toISOString(),
    });
    await syncIssuedRecordsToFirestore({ issuedCertificate: updated });
    return { issuedCertificate: updated };
  }

  throw new Error("Failed to update certificate QR settings");
}

export async function adminReissueCertificate(params: {
  previousCertificateId: string;
  newCertificateId?: string;
  reissueReason: string;
  draftData: CertificateDraftData;
  rankScope: RankUpdateScope;
  pdfDataUri?: string;
  pdfDownloadUrl?: string;
  pdfStoragePath?: string;
  pdfStorageProvider?: "firebase_storage" | "server_vault" | "hybrid";
  requireStoredPdf?: boolean;
  certificateFallback?: IssuedCertificate;
}): Promise<{ issuedCertificate: IssuedCertificate }> {
  const headers = await getServerAuthHeaders({ "Content-Type": "application/json" });
  const res = await apiFetch(
    `/api/admin/certificates/issued/${encodeURIComponent(params.previousCertificateId)}/reissue`,
    {
      method: "POST",
      headers,
      credentials: "include",
      body: JSON.stringify(params),
    }
  ).catch(() => null);

  if (res && res.ok && isJsonResponse(res)) {
    const data = await res.json();
    if (data.issuedCertificate) {
      await syncIssuedRecordsToFirestore({
        issuedCertificate: data.issuedCertificate,
      });
    }
    return { issuedCertificate: data.issuedCertificate };
  }

  if (res && isJsonResponse(res)) {
    const canFallback = hasLiveFirebaseUser() && (res.status === 401 || res.status === 404);
    if (!canFallback) {
      const err = await res.json().catch(() => null);
      throw new Error(err?.error || "Failed to reissue certificate");
    }
  }

  if (hasLiveFirebaseUser() && params.certificateFallback) {
    const prev = params.certificateFallback;
    const session = getSession();
    const nowIso = new Date().toISOString();
    const year = new Date().getFullYear();
    const nextRev = (prev.revisionNumber || 1) + 1;
    const nextCertId =
      params.newCertificateId ||
      `CERT-${year}-${Math.random().toString(16).slice(2, 10).toUpperCase()}`;
    const nextSerial = `${prev.serialNumber.replace(/-R\d+$/i, "")}-R${nextRev}`;
    const nextSnapshot: CertificateDraftData = {
      ...params.draftData,
      cadetNumber: params.draftData.cadetNumber?.trim() || "N/A",
      cadetRank: params.draftData.cadetRank?.trim() || "Cadet",
      serialNumber: nextSerial,
      issueDate: params.draftData.issueDate || nowIso.slice(0, 10),
    };
    const actorUid = session?.uid || session?.id || auth.currentUser?.uid || "admin";
    const actorName = session?.name || session?.email || "Administrator";
    const reissued: IssuedCertificate = stripUndefined({
      ...prev,
      id: nextCertId,
      certificateId: nextCertId,
      serialNumber: nextSerial,
      cadetNumber: nextSnapshot.cadetNumber,
      status: "Issued",
      revisionNumber: nextRev,
      supersedesCertificateId: prev.certificateId,
      supersededByCertificateId: undefined,
      reissueReason: params.reissueReason || "Official Administrative Revision",
      issueDate: nextSnapshot.issueDate,
      issuedAt: nowIso,
      issuedByUid: actorUid,
      issuedByName: actorName,
      pdfFileName: `${nextCertId}.pdf`,
      verificationUrl: `/verify-certificate/${nextCertId}`,
      certificateDataSnapshot: nextSnapshot,
      revokedAt: undefined,
      revokedByUid: undefined,
      revokedByName: undefined,
      revocationReason: undefined,
      createdAt: nowIso,
      updatedAt: nowIso,
    });
    const auditEntry: CertificateAuditEntry = {
      id: makeLocalId("caud"),
      action: "CERTIFICATE_REISSUED",
      actorUid,
      actorName,
      actorRole: session?.role || "admin",
      targetType: "certificate",
      targetId: nextCertId,
      userId: prev.userId,
      cadetNumber: nextSnapshot.cadetNumber,
      summary: `Reissued ${prev.serialNumber} as Rev ${nextRev} (${nextSerial}).`,
      timestamp: nowIso,
    };
    await syncIssuedRecordsToFirestore({
      issuedCertificate: reissued,
      auditEntry,
    });
    return { issuedCertificate: reissued };
  }

  throw new Error("Failed to reissue certificate");
}

export async function adminRevokeCertificate(params: {
  certificateId: string;
  reason: string;
  certificateFallback?: IssuedCertificate;
}): Promise<IssuedCertificate> {
  const headers = await getServerAuthHeaders({ "Content-Type": "application/json" });
  const res = await apiFetch(
    `/api/admin/certificates/issued/${encodeURIComponent(params.certificateId)}/revoke`,
    {
      method: "POST",
      headers,
      credentials: "include",
      body: JSON.stringify({
        reason: params.reason,
        certificateFallback: params.certificateFallback,
      }),
    }
  ).catch(() => null);

  if (res && res.ok && isJsonResponse(res)) {
    const data = await res.json();
    if (data.issuedCertificate) {
      await syncIssuedRecordsToFirestore({
        issuedCertificate: data.issuedCertificate,
      });
    }
    return data.issuedCertificate;
  }

  if (res && isJsonResponse(res)) {
    const canFallback = hasLiveFirebaseUser() && (res.status === 401 || res.status === 404);
    if (!canFallback) {
      const err = await res.json().catch(() => null);
      throw new Error(err?.error || "Failed to revoke certificate");
    }
  }

  if (hasLiveFirebaseUser() && params.certificateFallback) {
    const session = getSession();
    const nowIso = new Date().toISOString();
    const actorUid = session?.uid || session?.id || auth.currentUser?.uid || "admin";
    const actorName = session?.name || session?.email || "Administrator";
    const updated: IssuedCertificate = stripUndefined({
      ...params.certificateFallback,
      status: "Revoked",
      revokedAt: nowIso,
      revokedByUid: actorUid,
      revokedByName: actorName,
      revocationReason: params.reason || "Revoked by platoon administration",
      updatedAt: nowIso,
    });
    const auditEntry: CertificateAuditEntry = {
      id: makeLocalId("caud"),
      action: "CERTIFICATE_REVOKED",
      actorUid,
      actorName,
      actorRole: session?.role || "admin",
      targetType: "certificate",
      targetId: updated.certificateId,
      userId: updated.userId,
      cadetNumber: updated.cadetNumber,
      summary: `Revoked Certificate ${updated.serialNumber}. Reason: ${updated.revocationReason}`,
      timestamp: nowIso,
    };
    await syncIssuedRecordsToFirestore({
      issuedCertificate: updated,
      auditEntry,
    });
    return updated;
  }

  throw new Error("Failed to revoke certificate");
}

export async function adminUpdateCertificateTemplate(
  template: Partial<CertificateTemplate>
): Promise<CertificateTemplate> {
  const headers = await getServerAuthHeaders({ "Content-Type": "application/json" });
  const res = await apiFetch("/api/admin/certificates/template", {
    method: "PUT",
    headers,
    credentials: "include",
    body: JSON.stringify(template),
  });
  const data = isJsonResponse(res) ? await res.json().catch(() => ({})) : {};
  if (!res.ok) {
    throw new Error(data?.error || "Failed to save certificate template");
  }
  if (hasLiveFirebaseUser() && data.template) {
    setDoc(
      doc(db, "certificate_templates", data.template.id),
      stripUndefined(data.template),
      { merge: true }
    ).catch(() => undefined);
  }
  return data.template;
}

export async function fetchStoredCertificatePdfBlob(
  certificateId: string,
  fallbackDownloadUrl?: string,
  options?: { disposition?: "inline" | "attachment" }
): Promise<Blob | null> {
  const disposition = options?.disposition === "inline" ? "inline" : "attachment";
  try {
    const headers = await getServerAuthHeaders();
    const res = await apiFetch(
      `/api/certificates/issued/${encodeURIComponent(certificateId)}/pdf?disposition=${disposition}`,
      {
        headers,
        credentials: "include",
      }
    );
    if (res.ok) {
      const contentType = res.headers.get("content-type") || "";
      if (contentType.includes("pdf")) {
        return await res.blob();
      }
    }
  } catch {
    // Fall through to remote stored URL if provided
  }

  if (fallbackDownloadUrl && /^https?:\/\//i.test(fallbackDownloadUrl)) {
    try {
      const remoteRes = await fetch(fallbackDownloadUrl, { mode: "cors", cache: "no-store" });
      if (remoteRes.ok) {
        const blob = await remoteRes.blob();
        if (blob.size > 16) return blob;
      }
    } catch {
      // Ignore
    }
  }
  return null;
}

export async function verifyPublicCertificate(
  queryStr: string
): Promise<{ found: boolean; verification?: PublicCertificateVerification; error?: string }> {
  const clean = String(queryStr || "").trim();
  if (!clean) {
    return { found: false, error: "Please enter a Certificate ID or Serial Number." };
  }
  try {
    const res = await apiFetch(
      `/api/public/certificates/verify/${encodeURIComponent(clean)}`
    );
    if (res.ok && isJsonResponse(res)) {
      const data = await res.json();
      if (data?.found && data?.verification) {
        return { found: true, verification: data.verification };
      }
    }
  } catch {
    // Fallback to direct Firestore non-PII doc lookup by ID or uppercase serial
  }

  try {
    const exactSnap = await getDoc(doc(db, "public_certificate_verifications", clean));
    if (exactSnap.exists()) {
      return {
        found: true,
        verification: exactSnap.data() as PublicCertificateVerification,
      };
    }
    const upperSnap = await getDoc(
      doc(db, "public_certificate_verifications", clean.toUpperCase())
    );
    if (upperSnap.exists()) {
      return {
        found: true,
        verification: upperSnap.data() as PublicCertificateVerification,
      };
    }
  } catch {
    // Ignore
  }

  return {
    found: false,
    error: "No matching official BNCC Certificate record found.",
  };
}
