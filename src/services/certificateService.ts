import {
  auth,
  collection,
  db,
  doc,
  getDoc,
  getDocs,
  query,
  setDoc,
  where,
} from "../firebase";
import { apiFetch, isJsonResponse } from "../lib/api";
import { derivePermanentUserId, getServerAuthHeaders, getSession } from "../lib/auth";
import {
  DEFAULT_CERTIFICATE_TEMPLATE,
  buildDefaultCertificateDraft,
  computeMissingCertificateFields,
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
  try {
    const headers = await getServerAuthHeaders();
    const res = await apiFetch("/api/certificates/my-records", {
      headers,
      credentials: "include",
    });
    if (res.ok && isJsonResponse(res)) {
      const data = await res.json();
      if (data?.bundle) {
        return {
          bundle: data.bundle,
          applications: Array.isArray(data.applications) ? data.applications : [],
          issuedCertificates: Array.isArray(data.issuedCertificates)
            ? data.issuedCertificates
            : [],
          template: data.template
            ? { ...DEFAULT_CERTIFICATE_TEMPLATE, ...data.template }
            : { ...DEFAULT_CERTIFICATE_TEMPLATE },
        };
      }
    }
  } catch {
    // Fallback to Firestore below
  }

  // Fallback: assemble bundle directly from existing profile system without duplicating records
  const template = await getActiveCertificateTemplate();
  const profileBundle = uid ? await getDynamicProfileBundle(uid) : null;
  const session = getSession();
  const cp = profileBundle?.cadetProfile;
  const personal = profileBundle?.userProfile;
  const hist = profileBundle?.historicalRecord;
  const cadetStatus = cp?.cadetStatus || profileBundle?.user?.cadetStatus || "Standard User";
  const resolvedNumber =
    cp?.currentProfileCadetNumber ||
    cp?.cadetNumber ||
    hist?.linkedProfileCadetNumber ||
    hist?.cadetNumber ||
    "";
  const isEligibleCadet =
    Boolean(
      cp &&
        (cp.cadetStatus === "Active Cadet" || cp.cadetStatus === "Ex-Cadet") &&
        String(resolvedNumber).trim()
    ) ||
    Boolean(
      hist &&
        hist.claimStatus === "CLAIMED" &&
        String(hist.cadetNumber || hist.linkedProfileCadetNumber || "").trim() &&
        cadetStatus !== "Suspended" &&
        cadetStatus !== "Inactive"
    );

  const bundle: CadetAutoFillBundle = {
    userId: uid,
    permanentUserId:
      cp?.permanentUserId || personal?.permanentUserId || derivePermanentUserId(uid),
    cadetProfileId: cp?.id || uid,
    cadetNameEnglish:
      personal?.fullNameEnglish ||
      cp?.fullNameEnglish ||
      hist?.fullName ||
      session?.name ||
      "",
    cadetNameBangla:
      personal?.fullNameBangla || cp?.fullNameBangla || hist?.banglaName || "",
    cadetNumber: resolvedNumber,
    officialCadetNumber:
      cp?.officialCadetNumber || cp?.cadetNumber || hist?.cadetNumber || "",
    cadetPhotoUrl:
      cp?.currentPhotoUrl ||
      cp?.photoUrl ||
      hist?.currentPhotoUrl ||
      hist?.originalPhotoUrl ||
      personal?.photoURL ||
      "",
    currentRank: cp?.currentRank || hist?.rank || "Cadet",
    battalion: cp?.battalion || "15th BNCC Battalion",
    regiment: cp?.regiment || "Karnaphuli Regiment",
    company: cp?.company || "E Company",
    wing: cp?.wing || hist?.wing || "Army",
    platoon: cp?.platoon || "Cox’s Bazar City College BNCC Platoon (Army Wing)",
    batch: (cp as any)?.batch || hist?.batch || personal?.academicSession || "",
    institution:
      cp?.institution || personal?.institution || hist?.institution || "Cox’s Bazar City College",
    cadetStatus,
    isEligibleCadet,
    eligibilityReason: isEligibleCadet
      ? undefined
      : "Your account is not linked to an eligible cadet profile. Please contact the BNCC administration.",
    allowDuplicateCertificateTypes: [],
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

  let applications: CertificateApplication[] = [];
  let issuedCertificates: IssuedCertificate[] = [];

  if (uid && hasLiveFirebaseUser()) {
    try {
      const appSnap = await getDocs(
        query(collection(db, "certificate_applications"), where("ownerUid", "==", uid))
      );
      applications = appSnap.docs.map((d) => d.data() as CertificateApplication);
      const issuedSnap = await getDocs(
        query(collection(db, "issued_certificates"), where("ownerUid", "==", uid))
      );
      issuedCertificates = issuedSnap.docs.map((d) => d.data() as IssuedCertificate);
    } catch {
      // Offline / rule fallback
    }
  }

  return { bundle, applications, issuedCertificates, template };
}

export async function submitCadetCertificateApplication(params: {
  certificateType: string;
  purpose: string;
  additionalNotes: string;
  status: "Draft" | "Pending";
  applicationId?: string;
}): Promise<CertificateApplication> {
  const headers = await getServerAuthHeaders({ "Content-Type": "application/json" });
  const isUpdate = Boolean(params.applicationId);
  const endpoint = isUpdate
    ? `/api/certificates/applications/${encodeURIComponent(params.applicationId!)}`
    : "/api/certificates/applications";

  const res = await apiFetch(endpoint, {
    method: isUpdate ? "PATCH" : "POST",
    headers,
    credentials: "include",
    body: JSON.stringify(params),
  }).catch(() => null);

  if (res && !res.ok && isJsonResponse(res)) {
    const err = await res.json().catch(() => null);
    throw new Error(err?.error || "Failed to save certificate application");
  }

  let savedApp: CertificateApplication | null = null;
  if (res?.ok && isJsonResponse(res)) {
    const data = await res.json();
    savedApp = data?.application || null;
  }

  if (!savedApp && hasLiveFirebaseUser()) {
    const { bundle, applications, template } = await getCadetCertificateRecords();
    if (!bundle.isEligibleCadet) {
      throw new Error(
        bundle.eligibilityReason ||
          "Your account is not linked to an eligible cadet profile. Please contact the BNCC administration."
      );
    }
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
    const nowIso = new Date().toISOString();
    const draftData = buildDefaultCertificateDraft(bundle, template, {
      certificateType: params.certificateType,
      purpose: params.purpose,
      additionalNotes: params.additionalNotes,
    });
    const appId = params.applicationId || makeLocalId("capp");
    savedApp = {
      id: appId,
      ownerUid: uid,
      userId: uid,
      permanentUserId: bundle.permanentUserId,
      cadetProfileId: bundle.cadetProfileId,
      cadetNumber: bundle.cadetNumber || "",
      status: params.status,
      certificateType: params.certificateType,
      purpose: params.purpose,
      additionalNotes: params.additionalNotes,
      originalProfileRank: bundle.currentRank || "Cadet",
      rankScope: "certificate_only",
      permanentRankApplied: false,
      draftData,
      missingRequiredFields: computeMissingCertificateFields(draftData),
      submittedByUid: uid,
      submittedByName: bundle.cadetNameEnglish || "Cadet",
      submittedAt: params.status === "Pending" ? nowIso : undefined,
      createdAt: nowIso,
      updatedAt: nowIso,
    };
    await setDoc(doc(db, "certificate_applications", appId), savedApp, { merge: true });
  } else if (savedApp && hasLiveFirebaseUser()) {
    setDoc(doc(db, "certificate_applications", savedApp.id), savedApp, { merge: true }).catch(
      () => undefined
    );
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
  const res = await apiFetch("/api/admin/certificates/overview", {
    headers,
    credentials: "include",
  }).catch(() => null);

  if (res?.ok && isJsonResponse(res)) {
    const data = await res.json();
    return {
      stats: data.stats,
      applications: Array.isArray(data.applications) ? data.applications : [],
      issuedCertificates: Array.isArray(data.issuedCertificates)
        ? data.issuedCertificates
        : [],
      activeTemplate: data.activeTemplate
        ? { ...DEFAULT_CERTIFICATE_TEMPLATE, ...data.activeTemplate }
        : { ...DEFAULT_CERTIFICATE_TEMPLATE },
      templates: Array.isArray(data.templates)
        ? data.templates
        : [{ ...DEFAULT_CERTIFICATE_TEMPLATE }],
      duplicateOverrides: Array.isArray(data.duplicateOverrides)
        ? data.duplicateOverrides
        : [],
      auditLogs: Array.isArray(data.auditLogs) ? data.auditLogs : [],
    };
  }

  // Firestore fallback for static hosting
  let applications: CertificateApplication[] = [];
  let issuedCertificates: IssuedCertificate[] = [];
  let auditLogs: CertificateAuditEntry[] = [];
  const activeTemplate = await getActiveCertificateTemplate();

  if (hasLiveFirebaseUser()) {
    try {
      const [appSnap, issuedSnap, logSnap] = await Promise.all([
        getDocs(collection(db, "certificate_applications")),
        getDocs(collection(db, "issued_certificates")),
        getDocs(collection(db, "certificate_audit_logs")),
      ]);
      applications = appSnap.docs.map((d) => d.data() as CertificateApplication);
      issuedCertificates = issuedSnap.docs.map((d) => d.data() as IssuedCertificate);
      auditLogs = logSnap.docs
        .map((d) => d.data() as CertificateAuditEntry)
        .sort((a, b) => (b.timestamp || "").localeCompare(a.timestamp || ""));
    } catch {
      // Ignore offline fallback error
    }
  }

  return {
    stats: {
      totalApplications: applications.length,
      draftCount: applications.filter((a) => a.status === "Draft").length,
      pendingCount: applications.filter((a) => a.status === "Pending").length,
      underReviewCount: applications.filter((a) => a.status === "Under Review").length,
      revisionRequiredCount: applications.filter((a) => a.status === "Revision Required").length,
      approvedCount: applications.filter((a) => a.status === "Approved").length,
      issuedCount: issuedCertificates.filter((c) => c.status === "Issued").length,
      rejectedCount: applications.filter((a) => a.status === "Rejected").length,
      revokedCount: issuedCertificates.filter((c) => c.status === "Revoked").length,
    },
    applications: mergeById(applications, []),
    issuedCertificates: mergeById(issuedCertificates, []),
    activeTemplate,
    templates: [activeTemplate],
    duplicateOverrides: [],
    auditLogs,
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
  const headers = await getServerAuthHeaders();
  const res = await apiFetch(
    `/api/admin/certificates/cadet-bundle/${encodeURIComponent(userId)}`,
    { headers, credentials: "include" }
  ).catch(() => null);
  if (res?.ok && isJsonResponse(res)) {
    const data = await res.json();
    if (data?.bundle) {
      return {
        bundle: data.bundle,
        template: data.template
          ? { ...DEFAULT_CERTIFICATE_TEMPLATE, ...data.template }
          : { ...DEFAULT_CERTIFICATE_TEMPLATE },
      };
    }
  }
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
    const err = await res.json().catch(() => null);
    throw new Error(err?.error || "Failed to update certificate application");
  }

  let updated: CertificateApplication | null = null;
  if (res?.ok && isJsonResponse(res)) {
    const data = await res.json();
    updated = data?.application || null;
  }

  if (updated && hasLiveFirebaseUser()) {
    setDoc(doc(db, "certificate_applications", updated.id), updated, { merge: true }).catch(
      () => undefined
    );
  }
  if (!updated) {
    throw new Error("Server unreachable while saving certificate edits.");
  }
  return updated;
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
  );

  const data = isJsonResponse(res) ? await res.json().catch(() => ({})) : {};
  if (!res.ok) {
    throw new Error(data?.error || "Failed to approve and issue certificate");
  }

  if (hasLiveFirebaseUser()) {
    const appDoc = data.application as CertificateApplication;
    const issuedDoc = data.issuedCertificate as IssuedCertificate;
    const pubDoc = data.publicVerification as PublicCertificateVerification;
    Promise.all([
      setDoc(doc(db, "certificate_applications", appDoc.id), appDoc, { merge: true }),
      setDoc(doc(db, "issued_certificates", issuedDoc.certificateId), issuedDoc, { merge: true }),
      setDoc(doc(db, "public_certificate_verifications", pubDoc.certificateId), pubDoc, {
        merge: true,
      }),
      setDoc(
        doc(db, "public_certificate_verifications", pubDoc.serialNumber.toUpperCase()),
        { ...pubDoc, id: pubDoc.serialNumber.toUpperCase() },
        { merge: true }
      ),
    ]).catch(() => undefined);
  }

  return {
    application: data.application,
    issuedCertificate: data.issuedCertificate,
    publicVerification: data.publicVerification,
  };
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

export async function adminReissueCertificate(params: {
  previousCertificateId: string;
  newCertificateId?: string;
  reissueReason: string;
  draftData: CertificateDraftData;
  rankScope: RankUpdateScope;
  pdfDataUri?: string;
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
  );
  const data = isJsonResponse(res) ? await res.json().catch(() => ({})) : {};
  if (!res.ok) {
    throw new Error(data?.error || "Failed to reissue certificate");
  }
  if (hasLiveFirebaseUser() && data.issuedCertificate) {
    setDoc(
      doc(db, "issued_certificates", data.issuedCertificate.certificateId),
      data.issuedCertificate,
      { merge: true }
    ).catch(() => undefined);
  }
  return { issuedCertificate: data.issuedCertificate };
}

export async function adminRevokeCertificate(params: {
  certificateId: string;
  reason: string;
}): Promise<IssuedCertificate> {
  const headers = await getServerAuthHeaders({ "Content-Type": "application/json" });
  const res = await apiFetch(
    `/api/admin/certificates/issued/${encodeURIComponent(params.certificateId)}/revoke`,
    {
      method: "POST",
      headers,
      credentials: "include",
      body: JSON.stringify({ reason: params.reason }),
    }
  );
  const data = isJsonResponse(res) ? await res.json().catch(() => ({})) : {};
  if (!res.ok) {
    throw new Error(data?.error || "Failed to revoke certificate");
  }
  if (hasLiveFirebaseUser() && data.issuedCertificate) {
    const c = data.issuedCertificate as IssuedCertificate;
    setDoc(doc(db, "issued_certificates", c.certificateId), c, { merge: true }).catch(
      () => undefined
    );
  }
  return data.issuedCertificate;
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
    setDoc(doc(db, "certificate_templates", data.template.id), data.template, {
      merge: true,
    }).catch(() => undefined);
  }
  return data.template;
}

export async function fetchStoredCertificatePdfBlob(
  certificateId: string
): Promise<Blob | null> {
  try {
    const headers = await getServerAuthHeaders();
    const res = await apiFetch(
      `/api/certificates/issued/${encodeURIComponent(certificateId)}/pdf`,
      {
        headers,
        credentials: "include",
      }
    );
    if (!res.ok) return null;
    const contentType = res.headers.get("content-type") || "";
    if (!contentType.includes("pdf")) return null;
    return await res.blob();
  } catch {
    return null;
  }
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
    if (res.status === 404 && isJsonResponse(res)) {
      const data = await res.json().catch(() => ({}));
      return { found: false, error: data?.error || "No matching certificate found." };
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
