import type express from "express";
import fs from "fs";
import path from "path";
import crypto from "crypto";
import {
  DEFAULT_BNCC_LOGO_PATH,
  DEFAULT_CERTIFICATE_TEMPLATE,
  DEFAULT_COLLEGE_LOGO_PATH,
  buildDefaultCertificateDraft,
  computeMissingCertificateFields,
  formatSignatoryHeading,
  isValidCustomQrUrl,
  renderCertificateBodyTemplate,
  resolveCertificateQrUrl,
} from "../lib/certificateTemplates";
import type {
  CadetAutoFillBundle,
  CertificateApplication,
  CertificateAuditDiff,
  CertificateAuditEntry,
  CertificateDraftData,
  CertificateOverviewStats,
  CertificateStatus,
  CertificateTemplate,
  IssuedCertificate,
  PublicCertificateVerification,
  RankUpdateScope,
} from "../types/certificate";
import type { BnccEmailService } from "./emailService";

export interface DuplicateCertificateOverride {
  userId: string;
  certificateType: string;
  grantedByUid: string;
  grantedByName: string;
  reason: string;
  grantedAt: string;
}

export interface CertificateStore {
  applications: CertificateApplication[];
  issuedCertificates: IssuedCertificate[];
  templates: CertificateTemplate[];
  publicVerifications: PublicCertificateVerification[];
  auditLogs: CertificateAuditEntry[];
  duplicateOverrides?: DuplicateCertificateOverride[];
  serialCounter: number;
}

export interface RegisterCertificateRoutesParams {
  app: express.Express;
  dataRootDir: string;
  mediaRootDir: string;
  requireAuth: (allowedRoles?: string[]) => express.RequestHandler;
  rateLimit: (windowMs: number, maxRequests: number) => express.RequestHandler;
  verifySameOriginMutation: (req: express.Request) => boolean;
  safeCleanText: (input: unknown, maxLen?: number) => string;
  certificateAdminRoles: string[];
  readCadetSystemStore: () => any;
  writeCadetSystemStore: (store: any) => void;
  readCentralStore?: () => any;
  writeCentralStore?: (store: any) => void;
  readStoredApplicants: () => any[];
  makePermanentUserId: (uid: string) => string;
  makeCadetSystemAuditEntry: (params: any) => any;
  emailService?: BnccEmailService;
}

const VALID_APPLICATION_STATUSES = new Set<CertificateStatus>([
  "Draft",
  "Pending",
  "Under Review",
  "Revision Required",
  "Approved",
  "Rejected",
  "Issued",
]);

function emptyCertificateStore(): CertificateStore {
  return {
    applications: [],
    issuedCertificates: [],
    templates: [{ ...DEFAULT_CERTIFICATE_TEMPLATE }],
    publicVerifications: [],
    auditLogs: [],
    duplicateOverrides: [],
    serialCounter: 1000,
  };
}

function cleanMultilineText(input: unknown, maxLen = 12000): string {
  return String(input ?? "")
    .replace(/\r\n/g, "\n")
    .trim()
    .slice(0, maxLen);
}

function sanitizeImageOrLogoRef(input: unknown, fallback = ""): string {
  const raw = String(input ?? "").trim();
  if (!raw) return fallback;
  if (raw.length > 1500000) return fallback;
  if (
    raw.startsWith("data:image/") ||
    raw.startsWith("/assets/") ||
    raw.startsWith("/api/media/") ||
    /^https?:\/\//i.test(raw)
  ) {
    return raw;
  }
  return fallback;
}

function normalizeDraftData(
  raw: Partial<CertificateDraftData> | undefined,
  fallbackDraft: CertificateDraftData,
  safeCleanText: (input: unknown, maxLen?: number) => string
): CertificateDraftData {
  const src = raw && typeof raw === "object" ? raw : {};
  return {
    cadetNameEnglish: safeCleanText(src.cadetNameEnglish ?? fallbackDraft.cadetNameEnglish, 180),
    cadetNameBangla: safeCleanText(src.cadetNameBangla ?? fallbackDraft.cadetNameBangla, 180),
    cadetNumber: safeCleanText(src.cadetNumber ?? fallbackDraft.cadetNumber, 64),
    cadetRank: safeCleanText(src.cadetRank ?? fallbackDraft.cadetRank, 80) || "Cadet",
    batch: safeCleanText(src.batch ?? fallbackDraft.batch, 80),
    platoon: safeCleanText(src.platoon ?? fallbackDraft.platoon, 180),
    wing: safeCleanText(src.wing ?? fallbackDraft.wing, 60) || "Army",
    battalion: safeCleanText(src.battalion ?? fallbackDraft.battalion, 140),
    regiment: safeCleanText(src.regiment ?? fallbackDraft.regiment, 140),
    company: safeCleanText(src.company ?? fallbackDraft.company, 100),
    institution: safeCleanText(src.institution ?? fallbackDraft.institution, 200),
    cadetPhotoUrl: sanitizeImageOrLogoRef(src.cadetPhotoUrl, fallbackDraft.cadetPhotoUrl),
    certificateType:
      safeCleanText(src.certificateType ?? fallbackDraft.certificateType, 120) ||
      "Certificate of Endorsement",
    certificatePurpose: safeCleanText(
      src.certificatePurpose ?? fallbackDraft.certificatePurpose,
      240
    ),
    certificateBody: cleanMultilineText(
      src.certificateBody ?? fallbackDraft.certificateBody,
      16000
    ),
    authorizedPersonName:
      safeCleanText(src.authorizedPersonName ?? fallbackDraft.authorizedPersonName, 160) ||
      DEFAULT_CERTIFICATE_TEMPLATE.authorizedPersonName,
    authorizedPersonDesignation:
      safeCleanText(
        src.authorizedPersonDesignation ?? fallbackDraft.authorizedPersonDesignation,
        160
      ) || DEFAULT_CERTIFICATE_TEMPLATE.authorizedPersonDesignation,
    authorizedOrganizationLine1:
      safeCleanText(
        src.authorizedOrganizationLine1 ?? fallbackDraft.authorizedOrganizationLine1,
        160
      ) || DEFAULT_CERTIFICATE_TEMPLATE.authorizedOrganizationLine1,
    authorizedOrganizationLine2:
      safeCleanText(
        src.authorizedOrganizationLine2 ?? fallbackDraft.authorizedOrganizationLine2,
        160
      ) || DEFAULT_CERTIFICATE_TEMPLATE.authorizedOrganizationLine2,
    authorizedSignatureUrl: sanitizeImageOrLogoRef(
      src.authorizedSignatureUrl,
      fallbackDraft.authorizedSignatureUrl
    ),
    officialSealText:
      safeCleanText(src.officialSealText ?? fallbackDraft.officialSealText, 120) ||
      DEFAULT_CERTIFICATE_TEMPLATE.officialSealText,
    showOfficialSeal:
      typeof src.showOfficialSeal === "boolean"
        ? src.showOfficialSeal
        : fallbackDraft.showOfficialSeal,
    issueDate: safeCleanText(src.issueDate ?? fallbackDraft.issueDate, 40) || fallbackDraft.issueDate,
    serialNumber: safeCleanText(src.serialNumber ?? fallbackDraft.serialNumber, 80),
    additionalNotes: cleanMultilineText(
      src.additionalNotes ?? fallbackDraft.additionalNotes,
      1500
    ),
    collegeLogoUrl: sanitizeImageOrLogoRef(
      src.collegeLogoUrl,
      fallbackDraft.collegeLogoUrl || DEFAULT_COLLEGE_LOGO_PATH
    ),
    bnccLogoUrl: sanitizeImageOrLogoRef(
      src.bnccLogoUrl,
      fallbackDraft.bnccLogoUrl || DEFAULT_BNCC_LOGO_PATH
    ),
    headerMainHeading:
      safeCleanText(src.headerMainHeading ?? fallbackDraft.headerMainHeading, 200) ||
      DEFAULT_CERTIFICATE_TEMPLATE.headerMainHeading,
    headerInstitutionName:
      safeCleanText(src.headerInstitutionName ?? fallbackDraft.headerInstitutionName, 200) ||
      DEFAULT_CERTIFICATE_TEMPLATE.headerInstitutionName,
    headerUnitInfo:
      safeCleanText(src.headerUnitInfo ?? fallbackDraft.headerUnitInfo, 200) ||
      DEFAULT_CERTIFICATE_TEMPLATE.headerUnitInfo,
    certificateTitle:
      safeCleanText(src.certificateTitle ?? fallbackDraft.certificateTitle, 160) ||
      DEFAULT_CERTIFICATE_TEMPLATE.certificateTitle,
    qrMode: src.qrMode === "custom" ? "custom" : fallbackDraft.qrMode === "custom" ? "custom" : "auto",
    customQrUrl: (() => {
      const candidate = safeCleanText(src.customQrUrl ?? fallbackDraft.customQrUrl ?? "", 600);
      if (!candidate) return "";
      const check = isValidCustomQrUrl(candidate);
      return check.valid ? check.normalizedUrl : candidate;
    })(),
  };
}

function computeDraftDiffs(
  before: CertificateDraftData,
  after: CertificateDraftData
): CertificateAuditDiff[] {
  const keys: Array<keyof CertificateDraftData> = [
    "cadetNameEnglish",
    "cadetNameBangla",
    "cadetNumber",
    "cadetRank",
    "batch",
    "platoon",
    "wing",
    "battalion",
    "regiment",
    "company",
    "institution",
    "cadetPhotoUrl",
    "certificateType",
    "certificatePurpose",
    "certificateBody",
    "authorizedPersonName",
    "authorizedPersonDesignation",
    "authorizedOrganizationLine1",
    "authorizedOrganizationLine2",
    "authorizedSignatureUrl",
    "officialSealText",
    "showOfficialSeal",
    "issueDate",
    "serialNumber",
    "additionalNotes",
    "qrMode",
    "customQrUrl",
  ];
  const diffs: CertificateAuditDiff[] = [];
  for (const k of keys) {
    const prevStr = String(before[k] ?? "");
    const nextStr = String(after[k] ?? "");
    if (prevStr !== nextStr) {
      diffs.push({
        field: String(k),
        previousValue:
          prevStr.length > 260 ? `${prevStr.slice(0, 260)}...` : prevStr,
        newValue: nextStr.length > 260 ? `${nextStr.slice(0, 260)}...` : nextStr,
      });
    }
  }
  return diffs;
}

function decodePdfPayloadToBuffer(rawPayload: unknown): Buffer | null {
  const raw = String(rawPayload ?? "").trim();
  if (!raw) return null;
  const base64Part = raw.includes(",") ? raw.split(",").pop() || "" : raw;
  if (!base64Part || base64Part.length > 18 * 1024 * 1024) return null;
  try {
    const buf = Buffer.from(base64Part, "base64");
    if (buf.length < 16 || buf.length > 14 * 1024 * 1024) return null;
    const header = buf.subarray(0, 4).toString("ascii");
    if (header !== "%PDF") return null;
    return buf;
  } catch {
    return null;
  }
}

export function registerCertificateRoutes(params: RegisterCertificateRoutesParams) {
  const {
    app,
    dataRootDir,
    mediaRootDir,
    requireAuth,
    rateLimit,
    verifySameOriginMutation,
    safeCleanText,
    certificateAdminRoles,
    readCadetSystemStore,
    writeCadetSystemStore,
    readCentralStore,
    writeCentralStore,
    readStoredApplicants,
    makePermanentUserId,
    makeCadetSystemAuditEntry,
    emailService,
  } = params;

  function resolveCadetEmail(userId: string, fallbackEmail?: string): string {
    const cleanFallback = String(fallbackEmail || "").trim();
    try {
      const sysStore = readCadetSystemStore();
      const userRec = (sysStore.users || []).find(
        (u: any) => u?.uid === userId || u?.id === userId || u?.permanentUserId === userId
      );
      const personal = (sysStore.userProfiles || []).find((p: any) => p?.uid === userId);
      const applicant = (readStoredApplicants() || []).find(
        (a: any) => a?.ownerUid === userId || a?.id === userId
      );
      return (
        String(
          userRec?.email ||
            personal?.email ||
            applicant?.studentEmail ||
            cleanFallback ||
            ""
        ).trim()
      );
    } catch {
      return cleanFallback;
    }
  }

  const CERT_STORE_FILE = path.join(dataRootDir, "certificates-store.json");
  const CERT_PDF_DIR = path.join(mediaRootDir, "certificates");

  function ensureCertPdfDir() {
    fs.mkdirSync(CERT_PDF_DIR, { recursive: true });
  }

  function resolveConfinedCertPdfPath(fileName: string): string | null {
    const clean = path.basename(String(fileName || "").trim());
    if (!clean || clean === "." || clean === ".." || !/^[a-zA-Z0-9_.-]+\.pdf$/.test(clean)) {
      return null;
    }
    const root = path.resolve(CERT_PDF_DIR);
    const target = path.resolve(root, clean);
    if (!target.startsWith(root + path.sep)) return null;
    return target;
  }

  function readCertificateStore(): CertificateStore {
    const fallback = emptyCertificateStore();
    try {
      if (!fs.existsSync(CERT_STORE_FILE)) return fallback;
      const raw = fs.readFileSync(CERT_STORE_FILE, "utf8");
      const parsed = JSON.parse(raw);
      if (!parsed || typeof parsed !== "object") return fallback;
      const templates =
        Array.isArray(parsed.templates) && parsed.templates.length > 0
          ? parsed.templates.map((t: any) => ({ ...DEFAULT_CERTIFICATE_TEMPLATE, ...t }))
          : [{ ...DEFAULT_CERTIFICATE_TEMPLATE }];
      return {
        applications: Array.isArray(parsed.applications) ? parsed.applications : [],
        issuedCertificates: Array.isArray(parsed.issuedCertificates)
          ? parsed.issuedCertificates
          : [],
        templates,
        publicVerifications: Array.isArray(parsed.publicVerifications)
          ? parsed.publicVerifications
          : [],
        auditLogs: Array.isArray(parsed.auditLogs) ? parsed.auditLogs : [],
        duplicateOverrides: Array.isArray(parsed.duplicateOverrides)
          ? parsed.duplicateOverrides
          : [],
        serialCounter:
          typeof parsed.serialCounter === "number" && parsed.serialCounter >= 1000
            ? parsed.serialCounter
            : 1000,
      };
    } catch {
      return fallback;
    }
  }

  function writeCertificateStore(store: CertificateStore) {
    fs.mkdirSync(dataRootDir, { recursive: true });
    fs.writeFileSync(CERT_STORE_FILE, JSON.stringify(store, null, 2), "utf8");
  }

  function getActiveTemplate(store: CertificateStore): CertificateTemplate {
    return store.templates[0] || { ...DEFAULT_CERTIFICATE_TEMPLATE };
  }

  function resolveCadetAutoFillBundle(
    userId: string,
    fallbackSession?: { name?: string; email?: string },
    profileHints?: Partial<CadetAutoFillBundle> & { cadetRank?: string }
  ): CadetAutoFillBundle {
    const sysStore = readCadetSystemStore();
    const centralStore = readCentralStore ? readCentralStore() : null;
    const applicants = readStoredApplicants();
    const hints = profileHints && typeof profileHints === "object" ? profileHints : {};

    const userRec = (sysStore.users || []).find(
      (u: any) => u.uid === userId || u.id === userId || u.permanentUserId === userId
    );
    const personal = (sysStore.userProfiles || []).find((p: any) => p.uid === userId);
    const cadetProfile = (sysStore.cadetProfiles || []).find(
      (c: any) => c.userId === userId || c.id === userId
    );
    const matchedApp = (applicants || []).find(
      (a: any) => a.ownerUid === userId || a.id === userId
    );

    const centralRecords = Array.isArray(centralStore?.records) ? centralStore.records : [];
    const centralLinks = Array.isArray(centralStore?.profileLinks) ? centralStore.profileLinks : [];
    const profileLink = centralLinks.find(
      (l: any) => l.userId === userId && l.status === "ACTIVE"
    );
    const centralRecord =
      centralRecords.find(
        (r: any) =>
          (profileLink && r.internalRecordId === profileLink.cadetRecordId) ||
          r.claimedByUserId === userId ||
          (cadetProfile?.centralRecordId && r.internalRecordId === cadetProfile.centralRecordId)
      ) || null;

    const permanentUserId =
      cadetProfile?.permanentUserId ||
      personal?.permanentUserId ||
      userRec?.permanentUserId ||
      safeCleanText(hints.permanentUserId, 64) ||
      makePermanentUserId(userId);

    const cadetNameEnglish =
      personal?.fullNameEnglish ||
      cadetProfile?.fullNameEnglish ||
      centralRecord?.fullName ||
      userRec?.displayName ||
      matchedApp?.fullNameEnglish ||
      safeCleanText(hints.cadetNameEnglish, 180) ||
      fallbackSession?.name ||
      "";
    const cadetNameBangla =
      personal?.fullNameBangla ||
      cadetProfile?.fullNameBangla ||
      centralRecord?.banglaName ||
      matchedApp?.fullNameBangla ||
      safeCleanText(hints.cadetNameBangla, 180) ||
      "";
    const cadetNumber =
      cadetProfile?.currentProfileCadetNumber ||
      cadetProfile?.cadetNumber ||
      centralRecord?.linkedProfileCadetNumber ||
      centralRecord?.cadetNumber ||
      safeCleanText(hints.cadetNumber, 64) ||
      "";
    const officialCadetNumber =
      cadetProfile?.officialCadetNumber ||
      centralRecord?.officialCadetNumber ||
      centralRecord?.cadetNumber ||
      safeCleanText(hints.officialCadetNumber, 64) ||
      cadetNumber;
    const cadetPhotoUrl =
      cadetProfile?.currentPhotoUrl ||
      cadetProfile?.photoUrl ||
      centralRecord?.currentPhotoUrl ||
      centralRecord?.originalPhotoUrl ||
      centralRecord?.profilePhotoUrl ||
      personal?.photoURL ||
      userRec?.photoURL ||
      matchedApp?.photo ||
      sanitizeImageOrLogoRef(hints.cadetPhotoUrl, "") ||
      "";
    const currentRank =
      cadetProfile?.currentRank ||
      centralRecord?.rank ||
      centralRecord?.previousDesignation ||
      safeCleanText(hints.currentRank || hints.cadetRank, 80) ||
      "Cadet";
    const battalion =
      cadetProfile?.battalion ||
      safeCleanText(hints.battalion, 140) ||
      sysStore.orgConfig?.defaultBattalion ||
      "15th BNCC Battalion";
    const regiment =
      cadetProfile?.regiment ||
      safeCleanText(hints.regiment, 140) ||
      sysStore.orgConfig?.defaultRegiment ||
      "Karnaphuli Regiment";
    const company =
      cadetProfile?.company ||
      safeCleanText(hints.company, 100) ||
      sysStore.orgConfig?.defaultCompany ||
      "E Company";
    const wing =
      cadetProfile?.wing ||
      centralRecord?.wing ||
      safeCleanText(hints.wing, 60) ||
      sysStore.orgConfig?.defaultWing ||
      "Army";
    const platoon =
      cadetProfile?.platoon ||
      centralRecord?.platoonResponsibility ||
      safeCleanText(hints.platoon, 180) ||
      sysStore.orgConfig?.defaultPlatoon ||
      "Cox’s Bazar City College BNCC Platoon (Army Wing)";
    const batch =
      cadetProfile?.batch ||
      cadetProfile?.intakeBatch ||
      centralRecord?.batch ||
      personal?.academicSession ||
      matchedApp?.session ||
      safeCleanText(hints.batch, 80) ||
      "";
    const institution =
      cadetProfile?.institution ||
      personal?.institution ||
      centralRecord?.institution ||
      matchedApp?.collegeName ||
      safeCleanText(hints.institution, 200) ||
      "Cox’s Bazar City College";
    const cadetStatus =
      cadetProfile?.cadetStatus ||
      userRec?.cadetStatus ||
      safeCleanText(hints.cadetStatus, 60) ||
      (centralRecord
        ? centralRecord.isFormerCadet
          ? "Ex-Cadet"
          : "Active Cadet"
        : matchedApp
        ? "Applicant"
        : "Standard User");

    // Allow all authenticated non-suspended members/candidates to apply easily.
    // Missing profile fields are flagged for Admin review prior to issuance.
    const isEligibleCadet = cadetStatus !== "Suspended";
    const eligibilityReason = isEligibleCadet
      ? undefined
      : "Your account is currently suspended. Please contact the BNCC administration.";

    const certStore = readCertificateStore();
    const allowDuplicateCertificateTypes = (certStore.duplicateOverrides || [])
      .filter((ov) => ov.userId === userId)
      .map((ov) => ov.certificateType);

    const bundle: CadetAutoFillBundle = {
      userId,
      permanentUserId,
      cadetProfileId: cadetProfile?.id || safeCleanText(hints.cadetProfileId, 128) || userId,
      cadetNameEnglish,
      cadetNameBangla,
      cadetNumber,
      officialCadetNumber,
      cadetPhotoUrl,
      currentRank,
      battalion,
      regiment,
      company,
      wing,
      platoon,
      batch,
      institution,
      cadetStatus,
      isEligibleCadet,
      eligibilityReason,
      allowDuplicateCertificateTypes,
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
    return bundle;
  }

  function resolveQrFieldsForCertificate(paramsIn: {
    draft: CertificateDraftData;
    certificateId: string;
    req: express.Request;
  }): { qrMode: "auto" | "custom"; customQrUrl?: string; resolvedQrUrl: string } {
    const mode = paramsIn.draft.qrMode === "custom" ? "custom" : "auto";
    const proto = String(paramsIn.req.headers["x-forwarded-proto"] || paramsIn.req.protocol || "https").split(",")[0].trim();
    const host = String(paramsIn.req.headers["x-forwarded-host"] || paramsIn.req.get("host") || "").split(",")[0].trim();
    const origin = host ? `${proto}://${host}` : "https://cbcc-bncc-platoon.app";
    if (mode === "custom") {
      const check = isValidCustomQrUrl(paramsIn.draft.customQrUrl || "");
      if (check.valid) {
        return {
          qrMode: "custom",
          customQrUrl: check.normalizedUrl,
          resolvedQrUrl: check.normalizedUrl,
        };
      }
    }
    return {
      qrMode: "auto",
      customQrUrl: mode === "custom" ? paramsIn.draft.customQrUrl || "" : undefined,
      resolvedQrUrl: resolveCertificateQrUrl({
        draft: { ...paramsIn.draft, qrMode: "auto" },
        certificateId: paramsIn.certificateId,
        origin,
      }),
    };
  }

  function buildPublicVerificationRecord(
    cert: IssuedCertificate
  ): PublicCertificateVerification {
    const snap = cert.certificateDataSnapshot;
    const qrMode = cert.qrMode || snap.qrMode || "auto";
    const customQrUrl = cert.customQrUrl ?? snap.customQrUrl;
    const resolvedQrUrl = cert.resolvedQrUrl || (qrMode === "custom" && customQrUrl ? customQrUrl : cert.verificationUrl);
    return {
      id: cert.certificateId,
      certificateId: cert.certificateId,
      serialNumber: cert.serialNumber,
      cadetName: snap.cadetNameEnglish,
      cadetNumber: snap.cadetNumber,
      cadetRank: snap.cadetRank,
      certificateType: cert.certificateType,
      issueDate: cert.issueDate,
      issuingInstitution: snap.headerInstitutionName || snap.institution,
      platoon: snap.platoon,
      wing: snap.wing,
      battalion: snap.battalion,
      regiment: snap.regiment,
      status: cert.status === "Revoked" ? "Revoked" : "Valid",
      revisionNumber: cert.revisionNumber,
      revokedAt: cert.revokedAt,
      revocationReason: cert.revocationReason,
      qrMode,
      customQrUrl,
      resolvedQrUrl,
      verificationUrl: cert.verificationUrl,
      updatedAt: new Date().toISOString(),
    };
  }

  function upsertPublicVerification(store: CertificateStore, cert: IssuedCertificate) {
    const entry = buildPublicVerificationRecord(cert);
    const idx = store.publicVerifications.findIndex(
      (v) => v.certificateId === cert.certificateId
    );
    if (idx >= 0) {
      store.publicVerifications[idx] = entry;
    } else {
      store.publicVerifications.unshift(entry);
    }
  }

  function computeStats(store: CertificateStore): CertificateOverviewStats {
    const apps = store.applications;
    const issued = store.issuedCertificates;
    return {
      totalApplications: apps.length,
      draftCount: apps.filter((a) => a.status === "Draft").length,
      pendingCount: apps.filter((a) => a.status === "Pending").length,
      underReviewCount: apps.filter((a) => a.status === "Under Review").length,
      revisionRequiredCount: apps.filter((a) => a.status === "Revision Required").length,
      approvedCount: apps.filter((a) => a.status === "Approved").length,
      issuedCount: issued.filter((c) => c.status === "Issued").length,
      rejectedCount: apps.filter((a) => a.status === "Rejected").length,
      revokedCount: issued.filter((c) => c.status === "Revoked").length,
    };
  }

  function makeAuditEntry(input: Omit<CertificateAuditEntry, "id" | "timestamp">): CertificateAuditEntry {
    return {
      ...input,
      id: `caud_${Date.now()}_${crypto.randomBytes(3).toString("hex")}`,
      timestamp: new Date().toISOString(),
    };
  }

  function applyPermanentRankUpdate(paramsIn: {
    actor: any;
    userId: string;
    newRank: string;
    certificateId: string;
    reason: string;
  }): { updated: boolean; previousRank: string } {
    const sysStore = readCadetSystemStore();
    const cIdx = (sysStore.cadetProfiles || []).findIndex(
      (c: any) => c.userId === paramsIn.userId || c.id === paramsIn.userId
    );
    if (cIdx < 0) {
      return { updated: false, previousRank: "" };
    }
    const prev = sysStore.cadetProfiles[cIdx];
    const previousRank = prev.currentRank || "Cadet";
    const nowIso = new Date().toISOString();
    const todayDate = nowIso.slice(0, 10);

    sysStore.rankHistory = (sysStore.rankHistory || []).map((rh: any) =>
      rh.userId === paramsIn.userId && !rh.appointmentEndDate
        ? { ...rh, appointmentEndDate: todayDate }
        : rh
    );
    sysStore.rankHistory.unshift({
      id: `rnk_${Date.now()}_${crypto.randomBytes(3).toString("hex")}`,
      userId: paramsIn.userId,
      cadetProfileId: prev.id || paramsIn.userId,
      rank: paramsIn.newRank,
      previousRank,
      appointmentTitle: prev.currentAppointment || "",
      promotionDate: todayDate,
      appointmentStartDate: todayDate,
      approvedByUid: paramsIn.actor.uid || paramsIn.actor.id,
      approvedByName: paramsIn.actor.name || paramsIn.actor.email || "Administrator",
      approvalNotes: paramsIn.reason,
      createdAt: nowIso,
    });

    sysStore.cadetProfiles[cIdx] = {
      ...prev,
      currentRank: paramsIn.newRank,
      updatedAt: nowIso,
    };

    sysStore.serviceRecords = sysStore.serviceRecords || [];
    sysStore.serviceRecords.unshift({
      id: `srv_${Date.now()}_${crypto.randomBytes(3).toString("hex")}`,
      userId: paramsIn.userId,
      cadetProfileId: prev.id || paramsIn.userId,
      eventType: "RANK_CHANGE",
      title: `Rank Updated During Certificate Issuance: ${paramsIn.newRank}`,
      description: `${previousRank} -> ${paramsIn.newRank} (Certificate ${paramsIn.certificateId})`,
      effectiveDate: todayDate,
      recordedByUid: paramsIn.actor.uid || paramsIn.actor.id,
      recordedByName: paramsIn.actor.name || paramsIn.actor.email || "Administrator",
      createdAt: nowIso,
    });

    sysStore.auditLogs = sysStore.auditLogs || [];
    sysStore.auditLogs.unshift(
      makeCadetSystemAuditEntry({
        actor: paramsIn.actor,
        action: "CADET_RANK_UPDATED_VIA_CERTIFICATE",
        targetUserId: paramsIn.userId,
        targetCadetNumber: prev.cadetNumber,
        details: paramsIn.reason,
        beforeState: { rank: previousRank },
        afterState: { rank: paramsIn.newRank },
      })
    );
    writeCadetSystemStore(sysStore);

    if (readCentralStore && writeCentralStore) {
      const central = readCentralStore();
      const idx = (central.records || []).findIndex(
        (r: any) =>
          r.claimedByUserId === paramsIn.userId ||
          (prev.centralRecordId && r.internalRecordId === prev.centralRecordId)
      );
      if (idx >= 0) {
        central.records[idx] = {
          ...central.records[idx],
          rank: paramsIn.newRank,
          updatedAt: nowIso,
        };
        writeCentralStore(central);
      }
    }
    return { updated: true, previousRank };
  }

  function appendIssuedCertificateToProfile(cert: IssuedCertificate) {
    const sysStore = readCadetSystemStore();
    sysStore.certificates = Array.isArray(sysStore.certificates) ? sysStore.certificates : [];
    const existingIdx = sysStore.certificates.findIndex(
      (c: any) => c.certificateCode === cert.serialNumber || c.id === cert.certificateId
    );
    const profileCertEntry = {
      id: cert.certificateId,
      userId: cert.userId,
      cadetProfileId: cert.cadetProfileId || cert.userId,
      title: cert.certificateType,
      category: "Participation" as const,
      certificateCode: cert.serialNumber,
      issueDate: cert.issueDate,
      issuedBy: cert.certificateDataSnapshot.authorizedPersonName
        ? formatSignatoryHeading(cert.certificateDataSnapshot.authorizedPersonName)
        : cert.issuedByName,
      verificationStatus: cert.status === "Revoked" ? "Revoked" : "Verified",
      remarks: `Purpose: ${cert.certificateDataSnapshot.certificatePurpose}`,
      createdAt: cert.createdAt,
    };
    if (existingIdx >= 0) {
      sysStore.certificates[existingIdx] = profileCertEntry;
    } else {
      sysStore.certificates.unshift(profileCertEntry);
    }
    writeCadetSystemStore(sysStore);
  }

  // Public non-PII active template endpoint (logos, institutional headings, default wording)
  app.get("/api/certificates/template", (_req, res) => {
    const store = readCertificateStore();
    return res.json({ template: getActiveTemplate(store) });
  });

  // Cadet: Live Auto-Fill Profile Bundle
  app.get("/api/certificates/my-profile-bundle", requireAuth(), (req, res) => {
    const session = (req as any).serverUser;
    const uid = session.uid || session.id;
    const store = readCertificateStore();
    const bundle = resolveCadetAutoFillBundle(uid, session);
    return res.json({
      bundle,
      template: getActiveTemplate(store),
    });
  });

  // Cadet: Own Applications + Issued Certificates
  app.get("/api/certificates/my-records", requireAuth(), (req, res) => {
    const session = (req as any).serverUser;
    const uid = session.uid || session.id;
    const store = readCertificateStore();
    const bundle = resolveCadetAutoFillBundle(uid, session);
    const applications = store.applications.filter(
      (a) => a.ownerUid === uid || a.userId === uid
    );
    const issuedCertificates = store.issuedCertificates.filter(
      (c) => c.ownerUid === uid || c.userId === uid
    );
    return res.json({
      bundle,
      applications,
      issuedCertificates,
      template: getActiveTemplate(store),
    });
  });

  // Cadet: Create Draft or Submit Application (auto-populated from existing DB profile)
  app.post(
    "/api/certificates/applications",
    rateLimit(5 * 60 * 1000, 60),
    requireAuth(),
    (req, res) => {
      if (!verifySameOriginMutation(req)) {
        return res.status(403).json({ error: "Cross-origin request rejected" });
      }
      const session = (req as any).serverUser;
      const uid = session.uid || session.id;
      const store = readCertificateStore();
      const template = getActiveTemplate(store);
      const bundle = resolveCadetAutoFillBundle(uid, session, req.body?.profileHints);

      if (!bundle.isEligibleCadet) {
        return res.status(403).json({
          error:
            bundle.eligibilityReason ||
            "Your account is currently suspended. Please contact the BNCC administration.",
          code: "CADET_NOT_ELIGIBLE",
        });
      }

      const requestedStatusRaw = safeCleanText(req.body?.status || "Pending", 40);
      const status: CertificateStatus =
        requestedStatusRaw === "Draft" ? "Draft" : "Pending";

      const purpose =
        safeCleanText(req.body?.purpose, 240) || "Bangladesh Army Recruitment Process";
      const certificateType =
        safeCleanText(req.body?.certificateType, 120) ||
        template.certificateType ||
        "Certificate of Endorsement";
      const additionalNotes = cleanMultilineText(req.body?.additionalNotes, 1500);

      const ACTIVE_APP_STATUSES = new Set<CertificateStatus>([
        "Draft",
        "Pending",
        "Under Review",
        "Revision Required",
        "Approved",
      ]);
      const existingActive = store.applications.find(
        (a) =>
          (a.ownerUid === uid || a.userId === uid) &&
          ACTIVE_APP_STATUSES.has(a.status) &&
          a.certificateType.trim().toLowerCase() === certificateType.trim().toLowerCase()
      );
      if (existingActive) {
        const overrides = Array.isArray(store.duplicateOverrides) ? store.duplicateOverrides : [];
        const overrideIdx = overrides.findIndex(
          (ov) =>
            ov.userId === uid &&
            ov.certificateType.trim().toLowerCase() === certificateType.trim().toLowerCase()
        );
        if (overrideIdx < 0) {
          return res.status(409).json({
            error: `You already have an active "${certificateType}" application (${existingActive.status}, Reference: ${existingActive.id}). Please await review or contact the BNCC administration before submitting a duplicate request.`,
            code: "DUPLICATE_ACTIVE_APPLICATION",
            existingApplicationId: existingActive.id,
            existingStatus: existingActive.status,
          });
        }
        // Consume one-time admin duplicate allowance upon creating the new application
        overrides.splice(overrideIdx, 1);
        store.duplicateOverrides = overrides;
      }

      const draftData = buildDefaultCertificateDraft(bundle, template, {
        certificateType,
        purpose,
        additionalNotes,
      });

      const nowIso = new Date().toISOString();
      const appId = `capp_${Date.now()}_${crypto.randomBytes(3).toString("hex")}`;
      const record: CertificateApplication = {
        id: appId,
        ownerUid: uid,
        userId: uid,
        permanentUserId: bundle.permanentUserId,
        cadetProfileId: bundle.cadetProfileId,
        cadetNumber: bundle.cadetNumber || "",
        status,
        certificateType,
        purpose,
        additionalNotes,
        originalProfileRank: bundle.currentRank || "Cadet",
        rankScope: "certificate_only",
        permanentRankApplied: false,
        draftData,
        missingRequiredFields: computeMissingCertificateFields(draftData),
        submittedByUid: uid,
        submittedByName: bundle.cadetNameEnglish || session.name || session.email || "Cadet",
        submittedAt: status === "Pending" ? nowIso : undefined,
        createdAt: nowIso,
        updatedAt: nowIso,
      };

      store.applications.unshift(record);
      store.auditLogs.unshift(
        makeAuditEntry({
          action: status === "Draft" ? "APPLICATION_DRAFT_SAVED" : "APPLICATION_SUBMITTED",
          actorUid: uid,
          actorName: record.submittedByName,
          actorRole: session.role || "cadet",
          targetType: "application",
          targetId: record.id,
          userId: uid,
          cadetNumber: record.cadetNumber,
          summary:
            status === "Draft"
              ? `Saved certificate draft for ${purpose}`
              : `Submitted certificate application for ${purpose}`,
        })
      );
      writeCertificateStore(store);
      if (status === "Pending" && emailService) {
        void emailService
          .notifyCertificateEvent({
            event: "applied",
            recipientEmail: resolveCadetEmail(uid, session?.email),
            cadetName: draftData.cadetNameEnglish || record.submittedByName,
            cadetNumber: record.cadetNumber,
            certificateType: record.certificateType,
          })
          .catch(() => {});
      }
      return res.status(201).json({ success: true, application: record });
    }
  );

  // Cadet: Update own Draft or Revision Required application (never self-approve or alter profile fields)
  app.patch(
    "/api/certificates/applications/:id",
    rateLimit(5 * 60 * 1000, 60),
    requireAuth(),
    (req, res) => {
      if (!verifySameOriginMutation(req)) {
        return res.status(403).json({ error: "Cross-origin request rejected" });
      }
      const session = (req as any).serverUser;
      const uid = session.uid || session.id;
      const appId = safeCleanText(req.params.id, 128);
      const store = readCertificateStore();
      const idx = store.applications.findIndex((a) => a.id === appId);
      if (idx < 0) {
        return res.status(404).json({ error: "Certificate application not found" });
      }
      const existing = store.applications[idx];
      if (existing.ownerUid !== uid && existing.userId !== uid) {
        return res.status(403).json({ error: "Access denied to another cadet's application" });
      }
      if (existing.status !== "Draft" && existing.status !== "Revision Required") {
        return res.status(400).json({
          error: `Application in status "${existing.status}" can no longer be modified by cadet`,
        });
      }

      const template = getActiveTemplate(store);
      const bundle = resolveCadetAutoFillBundle(uid, session, req.body?.profileHints);
      if (!bundle.isEligibleCadet) {
        return res.status(403).json({
          error:
            bundle.eligibilityReason ||
            "Your account is currently suspended. Please contact the BNCC administration.",
          code: "CADET_NOT_ELIGIBLE",
        });
      }
      const nextPurpose = safeCleanText(req.body?.purpose, 240) || existing.purpose;
      const nextType = safeCleanText(req.body?.certificateType, 120) || existing.certificateType;
      const nextNotes =
        req.body?.additionalNotes !== undefined
          ? cleanMultilineText(req.body.additionalNotes, 1500)
          : existing.additionalNotes;
      const nextStatusRaw = safeCleanText(req.body?.status || existing.status, 40);
      const nextStatus: CertificateStatus =
        nextStatusRaw === "Draft" ? "Draft" : "Pending";

      const refreshedDraft = buildDefaultCertificateDraft(bundle, template, {
        certificateType: nextType,
        purpose: nextPurpose,
        additionalNotes: nextNotes,
      });

      const nowIso = new Date().toISOString();
      const updated: CertificateApplication = {
        ...existing,
        cadetNumber: bundle.cadetNumber || existing.cadetNumber,
        certificateType: nextType,
        purpose: nextPurpose,
        additionalNotes: nextNotes,
        status: nextStatus,
        draftData: refreshedDraft,
        missingRequiredFields: computeMissingCertificateFields(refreshedDraft),
        submittedAt: nextStatus === "Pending" ? existing.submittedAt || nowIso : existing.submittedAt,
        updatedAt: nowIso,
      };
      store.applications[idx] = updated;
      store.auditLogs.unshift(
        makeAuditEntry({
          action: nextStatus === "Pending" ? "APPLICATION_SUBMITTED" : "APPLICATION_DRAFT_SAVED",
          actorUid: uid,
          actorName: bundle.cadetNameEnglish || session.name || "Cadet",
          actorRole: session.role || "cadet",
          targetType: "application",
          targetId: updated.id,
          userId: uid,
          cadetNumber: updated.cadetNumber,
          summary: `Cadet updated application (${existing.status} -> ${nextStatus})`,
        })
      );
      writeCertificateStore(store);
      return res.json({ success: true, application: updated });
    }
  );

  // Authenticated Cadet / Admin: Serve canonical stored PDF for an issued certificate (no regeneration)
  app.get("/api/certificates/issued/:certificateId/pdf", requireAuth(), (req, res) => {
    const session = (req as any).serverUser;
    const uid = session.uid || session.id;
    const certificateId = safeCleanText(req.params.certificateId, 128);
    const disposition = String(req.query?.disposition || "attachment").toLowerCase() === "inline" ? "inline" : "attachment";
    const store = readCertificateStore();
    const cert = store.issuedCertificates.find(
      (c) => c.certificateId === certificateId || c.id === certificateId
    );
    if (!cert) {
      return res.status(404).json({ error: "Issued certificate not found" });
    }
    const isAdminUser = certificateAdminRoles.includes(String(session.role || ""));
    if (!isAdminUser && cert.ownerUid !== uid && cert.userId !== uid) {
      return res.status(403).json({ error: "Access denied to another cadet's certificate" });
    }
    if (!isAdminUser && cert.status !== "Issued") {
      return res.status(403).json({ error: "Certificate PDF download is only permitted for officially Issued certificates." });
    }
    const pdfPath = resolveConfinedCertPdfPath(cert.pdfFileName);
    if (!pdfPath || !fs.existsSync(pdfPath)) {
      return res.status(404).json({ error: "Stored canonical certificate PDF file is not available" });
    }
    res.setHeader("Content-Type", "application/pdf");
    res.setHeader("Content-Disposition", `${disposition}; filename="${cert.pdfFileName}"`);
    res.setHeader("X-Content-Type-Options", "nosniff");
    res.setHeader("Cache-Control", "private, no-store");
    return fs.createReadStream(pdfPath).pipe(res);
  });

  // Admin: Overview (stats, applications with refreshed missing fields, issued, template, audit logs)
  app.get(
    "/api/admin/certificates/overview",
    requireAuth(certificateAdminRoles),
    (_req, res) => {
      const store = readCertificateStore();
      const applications = store.applications.map((appItem) => {
        const liveBundle = resolveCadetAutoFillBundle(appItem.userId);
        return {
          ...appItem,
          liveProfileRank: liveBundle.currentRank,
          liveProfilePhotoUrl: liveBundle.cadetPhotoUrl,
          liveMissingFields: computeMissingCertificateFields(appItem.draftData),
        };
      });
      return res.json({
        stats: computeStats(store),
        applications,
        issuedCertificates: store.issuedCertificates,
        activeTemplate: getActiveTemplate(store),
        templates: store.templates,
        duplicateOverrides: store.duplicateOverrides || [],
        auditLogs: store.auditLogs.slice(0, 300),
      });
    }
  );

  // Admin: Grant or Revoke explicit allowance for a cadet to submit another active application of the same certificate type
  app.post(
    "/api/admin/certificates/allow-duplicate",
    rateLimit(5 * 60 * 1000, 60),
    requireAuth(certificateAdminRoles),
    (req, res) => {
      if (!verifySameOriginMutation(req)) {
        return res.status(403).json({ error: "Cross-origin request rejected" });
      }
      const actor = (req as any).serverUser;
      const userId = safeCleanText(req.body?.userId, 128);
      const certificateType =
        safeCleanText(req.body?.certificateType, 120) || "Certificate of Endorsement";
      const allow = Boolean(req.body?.allow ?? true);
      const reason =
        cleanMultilineText(req.body?.reason, 400) ||
        "Administrator permitted an additional certificate application.";

      if (!userId) {
        return res.status(400).json({ error: "Cadet userId is required" });
      }

      const store = readCertificateStore();
      const overrides = Array.isArray(store.duplicateOverrides)
        ? [...store.duplicateOverrides]
        : [];
      const existingIdx = overrides.findIndex(
        (ov) =>
          ov.userId === userId &&
          ov.certificateType.trim().toLowerCase() === certificateType.trim().toLowerCase()
      );

      if (allow) {
        const entry = {
          userId,
          certificateType,
          grantedByUid: actor.uid || actor.id,
          grantedByName: actor.name || actor.email || "Administrator",
          reason,
          grantedAt: new Date().toISOString(),
        };
        if (existingIdx >= 0) {
          overrides[existingIdx] = entry;
        } else {
          overrides.unshift(entry);
        }
      } else if (existingIdx >= 0) {
        overrides.splice(existingIdx, 1);
      }

      store.duplicateOverrides = overrides;
      store.auditLogs.unshift(
        makeAuditEntry({
          action: "DUPLICATE_ALLOWANCE_UPDATED",
          actorUid: actor.uid || actor.id,
          actorName: actor.name || actor.email || "Administrator",
          actorRole: actor.role || "admin",
          targetType: "profile",
          targetId: userId,
          userId,
          summary: allow
            ? `Permitted duplicate "${certificateType}" application for cadet ${userId}. Reason: ${reason}`
            : `Revoked duplicate "${certificateType}" allowance for cadet ${userId}.`,
        })
      );
      writeCertificateStore(store);
      return res.json({ success: true, duplicateOverrides: store.duplicateOverrides });
    }
  );

  // Admin: Fetch latest live profile bundle for a specific cadet userId
  app.get(
    "/api/admin/certificates/cadet-bundle/:userId",
    requireAuth(certificateAdminRoles),
    (req, res) => {
      const userId = safeCleanText(req.params.userId, 128);
      if (!userId) {
        return res.status(400).json({ error: "User ID is required" });
      }
      const store = readCertificateStore();
      const bundle = resolveCadetAutoFillBundle(userId);
      return res.json({ bundle, template: getActiveTemplate(store) });
    }
  );

  // Admin: Save 20-field edits, review notes, rank scope, or workflow status
  app.patch(
    "/api/admin/certificates/applications/:id",
    rateLimit(5 * 60 * 1000, 120),
    requireAuth(certificateAdminRoles),
    (req, res) => {
      if (!verifySameOriginMutation(req)) {
        return res.status(403).json({ error: "Cross-origin request rejected" });
      }
      const actor = (req as any).serverUser;
      const appId = safeCleanText(req.params.id, 128);
      const store = readCertificateStore();
      let idx = store.applications.findIndex((a) => a.id === appId);
      if (idx < 0 && req.body?.applicationFallback && typeof req.body.applicationFallback === "object") {
        const fb = req.body.applicationFallback;
        const template = getActiveTemplate(store);
        const fallbackDraft = normalizeDraftData(
          fb.draftData,
          buildDefaultCertificateDraft(resolveCadetAutoFillBundle(safeCleanText(fb.userId || appId, 128)), template),
          safeCleanText
        );
        const recoveredApp: CertificateApplication = {
          id: appId,
          ownerUid: safeCleanText(fb.ownerUid || fb.userId || appId, 128),
          userId: safeCleanText(fb.userId || fb.ownerUid || appId, 128),
          permanentUserId: safeCleanText(fb.permanentUserId, 64) || makePermanentUserId(appId),
          cadetProfileId: safeCleanText(fb.cadetProfileId || fb.userId || appId, 128),
          cadetNumber: safeCleanText(fb.cadetNumber, 64),
          status: VALID_APPLICATION_STATUSES.has(fb.status) ? fb.status : "Pending",
          certificateType: safeCleanText(fb.certificateType, 120) || "Certificate of Endorsement",
          purpose: safeCleanText(fb.purpose, 240) || "Bangladesh Army Recruitment Process",
          additionalNotes: cleanMultilineText(fb.additionalNotes, 1500),
          originalProfileRank: safeCleanText(fb.originalProfileRank, 80) || "Cadet",
          rankScope: "certificate_only",
          permanentRankApplied: false,
          draftData: fallbackDraft,
          missingRequiredFields: computeMissingCertificateFields(fallbackDraft),
          submittedByUid: safeCleanText(fb.submittedByUid || fb.ownerUid || fb.userId, 128),
          submittedByName: safeCleanText(fb.submittedByName, 160) || fallbackDraft.cadetNameEnglish || "Cadet",
          submittedAt: fb.submittedAt,
          createdAt: fb.createdAt || new Date().toISOString(),
          updatedAt: fb.updatedAt || new Date().toISOString(),
        };
        store.applications.unshift(recoveredApp);
        idx = 0;
      }
      if (idx < 0) {
        return res.status(404).json({ error: "Certificate application not found" });
      }
      const existing = store.applications[idx];
      if (existing.status === "Issued") {
        return res.status(400).json({
          error:
            "Issued certificates cannot be silently overwritten. Use Reissue Revision on the issued certificate.",
        });
      }

      const nextDraft = normalizeDraftData(req.body?.draftData, existing.draftData, safeCleanText);
      const requestedStatus = safeCleanText(req.body?.status || existing.status, 40) as CertificateStatus;
      const nextStatus: CertificateStatus = VALID_APPLICATION_STATUSES.has(requestedStatus)
        ? requestedStatus === "Issued"
          ? existing.status
          : requestedStatus
        : existing.status;

      const requestedRankScope: RankUpdateScope =
        req.body?.rankScope === "update_permanent" ? "update_permanent" : "certificate_only";

      const diffs = computeDraftDiffs(existing.draftData, nextDraft);
      const nowIso = new Date().toISOString();

      const updated: CertificateApplication = {
        ...existing,
        status: nextStatus,
        certificateType: nextDraft.certificateType || existing.certificateType,
        purpose: nextDraft.certificatePurpose || existing.purpose,
        additionalNotes: nextDraft.additionalNotes,
        rankScope: requestedRankScope,
        draftData: nextDraft,
        missingRequiredFields: computeMissingCertificateFields(nextDraft),
        adminReviewNotes:
          req.body?.adminReviewNotes !== undefined
            ? cleanMultilineText(req.body.adminReviewNotes, 1500)
            : existing.adminReviewNotes,
        rejectionOrRevisionReason:
          req.body?.rejectionOrRevisionReason !== undefined
            ? cleanMultilineText(req.body.rejectionOrRevisionReason, 1000)
            : existing.rejectionOrRevisionReason,
        reviewedByUid: actor.uid || actor.id,
        reviewedByName: actor.name || actor.email || "Administrator",
        reviewedAt: nowIso,
        updatedAt: nowIso,
      };
      store.applications[idx] = updated;

      if (diffs.length > 0 || nextStatus !== existing.status) {
        store.auditLogs.unshift(
          makeAuditEntry({
            action: nextStatus !== existing.status ? "STATUS_CHANGED" : "APPLICATION_EDITED",
            actorUid: actor.uid || actor.id,
            actorName: actor.name || actor.email || "Administrator",
            actorRole: actor.role || "admin",
            targetType: "application",
            targetId: updated.id,
            userId: updated.userId,
            cadetNumber: updated.draftData.cadetNumber || updated.cadetNumber,
            summary:
              nextStatus !== existing.status
                ? `Updated status (${existing.status} -> ${nextStatus}) with ${diffs.length} field edits.`
                : `Edited ${diffs.length} certificate field(s) before approval.`,
            diffs,
          })
        );
      }

      writeCertificateStore(store);
      if (
        emailService &&
        nextStatus !== existing.status &&
        (nextStatus === "Rejected" || nextStatus === "Revision Required")
      ) {
        void emailService
          .notifyCertificateEvent({
            event: "rejected",
            recipientEmail: resolveCadetEmail(updated.userId),
            cadetName: updated.draftData?.cadetNameEnglish || updated.submittedByName || "Cadet",
            cadetNumber: updated.draftData?.cadetNumber || updated.cadetNumber,
            certificateType: updated.certificateType,
            reason: updated.rejectionOrRevisionReason || updated.adminReviewNotes || nextStatus,
          })
          .catch(() => {});
      }
      return res.json({ success: true, application: updated, diffs });
    }
  );

  // Admin: Approve & Issue Certificate (stores canonical PDF, immutable snapshot, public non-PII record, optional permanent rank update)
  app.post(
    "/api/admin/certificates/applications/:id/approve-and-issue",
    rateLimit(5 * 60 * 1000, 60),
    requireAuth(certificateAdminRoles),
    (req, res) => {
      if (!verifySameOriginMutation(req)) {
        return res.status(403).json({ error: "Cross-origin request rejected" });
      }
      const actor = (req as any).serverUser;
      const appId = safeCleanText(req.params.id, 128);
      const store = readCertificateStore();
      let idx = store.applications.findIndex((a) => a.id === appId);
      if (idx < 0 && req.body?.applicationFallback && typeof req.body.applicationFallback === "object") {
        const fb = req.body.applicationFallback;
        const template = getActiveTemplate(store);
        const fallbackDraft = normalizeDraftData(
          fb.draftData,
          buildDefaultCertificateDraft(resolveCadetAutoFillBundle(safeCleanText(fb.userId || appId, 128)), template),
          safeCleanText
        );
        const recoveredApp: CertificateApplication = {
          id: appId,
          ownerUid: safeCleanText(fb.ownerUid || fb.userId || appId, 128),
          userId: safeCleanText(fb.userId || fb.ownerUid || appId, 128),
          permanentUserId: safeCleanText(fb.permanentUserId, 64) || makePermanentUserId(appId),
          cadetProfileId: safeCleanText(fb.cadetProfileId || fb.userId || appId, 128),
          cadetNumber: safeCleanText(fb.cadetNumber, 64),
          status: VALID_APPLICATION_STATUSES.has(fb.status) ? fb.status : "Pending",
          certificateType: safeCleanText(fb.certificateType, 120) || "Certificate of Endorsement",
          purpose: safeCleanText(fb.purpose, 240) || "Bangladesh Army Recruitment Process",
          additionalNotes: cleanMultilineText(fb.additionalNotes, 1500),
          originalProfileRank: safeCleanText(fb.originalProfileRank, 80) || "Cadet",
          rankScope: "certificate_only",
          permanentRankApplied: false,
          draftData: fallbackDraft,
          missingRequiredFields: computeMissingCertificateFields(fallbackDraft),
          submittedByUid: safeCleanText(fb.submittedByUid || fb.ownerUid || fb.userId, 128),
          submittedByName: safeCleanText(fb.submittedByName, 160) || fallbackDraft.cadetNameEnglish || "Cadet",
          submittedAt: fb.submittedAt,
          createdAt: fb.createdAt || new Date().toISOString(),
          updatedAt: fb.updatedAt || new Date().toISOString(),
        };
        store.applications.unshift(recoveredApp);
        idx = 0;
      }
      if (idx < 0) {
        return res.status(404).json({ error: "Certificate application not found" });
      }
      const existing = store.applications[idx];
      if (existing.status === "Issued" && existing.issuedCertificateId) {
        const alreadyIssued = store.issuedCertificates.find(
          (c) => c.certificateId === existing.issuedCertificateId
        );
        return res.status(409).json({
          error: "Certificate has already been issued for this application.",
          issuedCertificate: alreadyIssued,
        });
      }

      const finalDraft = normalizeDraftData(req.body?.draftData, existing.draftData, safeCleanText);
      if (!finalDraft.cadetNameEnglish.trim()) {
        finalDraft.cadetNameEnglish = safeCleanText(existing.submittedByName, 180);
      }
      if (!finalDraft.cadetNumber.trim()) {
        finalDraft.cadetNumber = "N/A";
      }
      if (!finalDraft.cadetRank.trim()) {
        finalDraft.cadetRank = "Cadet";
      }
      if (!finalDraft.certificateBody.trim()) {
        finalDraft.certificateBody = renderCertificateBodyTemplate(
          getActiveTemplate(store).bodyTemplate,
          finalDraft
        );
      }

      const rankScope: RankUpdateScope =
        req.body?.rankScope === "update_permanent" ? "update_permanent" : "certificate_only";

      if (!finalDraft.cadetNameEnglish.trim()) {
        return res.status(400).json({
          error: "Cannot issue certificate: Cadet Name (English) is required.",
          missingFields: ["Cadet Name (English)"],
        });
      }

      const nowIso = new Date().toISOString();
      const year = new Date().getFullYear();
      const requestedSerial = safeCleanText(req.body?.serialNumber || finalDraft.serialNumber, 80);
      const shouldAllocateNewSerial =
        !requestedSerial ||
        requestedSerial.toUpperCase() === "PENDING APPROVAL" ||
        requestedSerial.toUpperCase() === "AUTO";

      store.serialCounter = (store.serialCounter || 1000) + 1;
      const serialNumber = shouldAllocateNewSerial
        ? `CBCC-BNCC-CERT-${year}-${String(store.serialCounter).padStart(4, "0")}`
        : requestedSerial.toUpperCase();

      const requestedCertId = safeCleanText(req.body?.certificateId, 128);
      const certificateId =
        requestedCertId && /^[a-zA-Z0-9_-]{8,128}$/.test(requestedCertId)
          ? requestedCertId
          : `CERT-${year}-${crypto.randomBytes(4).toString("hex").toUpperCase()}`;

      finalDraft.serialNumber = serialNumber;
      finalDraft.issueDate = finalDraft.issueDate || nowIso.slice(0, 10);

      // Rank Update Scope Option B: explicit permanent DB rank update ONLY when Admin confirms Option B
      let permanentRankApplied = false;
      if (
        rankScope === "update_permanent" &&
        finalDraft.cadetRank &&
        finalDraft.cadetRank !== existing.originalProfileRank
      ) {
        const resRank = applyPermanentRankUpdate({
          actor,
          userId: existing.userId,
          newRank: finalDraft.cadetRank,
          certificateId,
          reason: `Permanent rank updated during Certificate ${serialNumber} approval (${existing.originalProfileRank} -> ${finalDraft.cadetRank})`,
        });
        permanentRankApplied = resRank.updated;
        if (resRank.updated) {
          store.auditLogs.unshift(
            makeAuditEntry({
              action: "PERMANENT_RANK_UPDATED",
              actorUid: actor.uid || actor.id,
              actorName: actor.name || actor.email || "Administrator",
              actorRole: actor.role || "admin",
              targetType: "profile",
              targetId: existing.userId,
              userId: existing.userId,
              cadetNumber: finalDraft.cadetNumber,
              summary: `Explicit Option B: Permanent Cadet Profile rank updated (${resRank.previousRank} -> ${finalDraft.cadetRank})`,
              diffs: [
                {
                  field: "currentRank",
                  previousValue: resRank.previousRank,
                  newValue: finalDraft.cadetRank,
                },
              ],
            })
          );
        }
      }

      if (finalDraft.qrMode === "custom") {
        const qrCheck = isValidCustomQrUrl(finalDraft.customQrUrl || "");
        if (!qrCheck.valid) {
          return res.status(400).json({ error: qrCheck.error || "Invalid custom QR URL." });
        }
        finalDraft.customQrUrl = qrCheck.normalizedUrl;
      }

      // Store official canonical PDF file on server before finalizing approval
      const pdfFileName = `${certificateId}.pdf`;
      let pdfSizeBytes: number | undefined;
      let pdfStorageUrl: string | undefined;
      let pdfDownloadUrl = safeCleanText(req.body?.pdfDownloadUrl || "", 1200) || undefined;
      const pdfStoragePath = safeCleanText(req.body?.pdfStoragePath || "", 400) || undefined;
      const pdfStorageProviderRaw = safeCleanText(req.body?.pdfStorageProvider || "", 40);
      let pdfStorageProvider: IssuedCertificate["pdfStorageProvider"] =
        pdfStorageProviderRaw === "firebase_storage" || pdfStorageProviderRaw === "hybrid"
          ? (pdfStorageProviderRaw as IssuedCertificate["pdfStorageProvider"])
          : undefined;

      const pdfBuffer = decodePdfPayloadToBuffer(req.body?.pdfDataUri || req.body?.pdfBase64);
      const requireStoredPdf = Boolean(req.body?.requireStoredPdf);
      if (pdfBuffer) {
        const targetPath = resolveConfinedCertPdfPath(pdfFileName);
        if (targetPath) {
          ensureCertPdfDir();
          fs.writeFileSync(targetPath, pdfBuffer);
          pdfSizeBytes = pdfBuffer.length;
          pdfStorageUrl = `/api/certificates/issued/${encodeURIComponent(certificateId)}/pdf`;
          if (!pdfDownloadUrl) pdfDownloadUrl = pdfStorageUrl;
          pdfStorageProvider = pdfStorageProvider === "firebase_storage" ? "hybrid" : "server_vault";
        }
      }
      if (requireStoredPdf && !pdfStorageUrl && !pdfDownloadUrl) {
        store.auditLogs.unshift(
          makeAuditEntry({
            action: "PDF_STORAGE_FAILURE",
            actorUid: actor.uid || actor.id,
            actorName: actor.name || actor.email || "Administrator",
            actorRole: actor.role || "admin",
            targetType: "application",
            targetId: existing.id,
            userId: existing.userId,
            cadetNumber: finalDraft.cadetNumber,
            summary: `Blocked approval of ${serialNumber}: PDF generation/permanent storage failed or payload was missing.`,
          })
        );
        writeCertificateStore(store);
        return res.status(400).json({
          error: "Official PDF generation and permanent storage must succeed before certificate approval can be finalized.",
        });
      }

      const qrFields = resolveQrFieldsForCertificate({ draft: finalDraft, certificateId, req });

      const issuedCert: IssuedCertificate = {
        id: certificateId,
        certificateId,
        serialNumber,
        applicationId: existing.id,
        ownerUid: existing.ownerUid,
        userId: existing.userId,
        permanentUserId: existing.permanentUserId,
        cadetProfileId: existing.cadetProfileId,
        cadetNumber: finalDraft.cadetNumber,
        certificateType: finalDraft.certificateType,
        status: "Issued",
        revisionNumber: 1,
        issueDate: finalDraft.issueDate,
        issuedAt: nowIso,
        issuedByUid: actor.uid || actor.id,
        issuedByName: actor.name || actor.email || "Administrator",
        pdfStorageUrl,
        pdfDownloadUrl: pdfDownloadUrl || pdfStorageUrl,
        pdfStoragePath: pdfStoragePath || (pdfStorageUrl ? `server_vault/certificates/${pdfFileName}` : undefined),
        pdfStorageProvider,
        pdfFileName,
        pdfSizeBytes,
        qrMode: qrFields.qrMode,
        customQrUrl: qrFields.customQrUrl,
        resolvedQrUrl: qrFields.resolvedQrUrl,
        verificationUrl: `/verify-certificate/${certificateId}`,
        certificateDataSnapshot: finalDraft,
        createdAt: nowIso,
        updatedAt: nowIso,
      };

      const diffs = computeDraftDiffs(existing.draftData, finalDraft);
      store.applications[idx] = {
        ...existing,
        status: "Issued",
        certificateType: finalDraft.certificateType,
        purpose: finalDraft.certificatePurpose,
        additionalNotes: finalDraft.additionalNotes,
        rankScope,
        permanentRankApplied,
        draftData: finalDraft,
        missingRequiredFields: computeMissingCertificateFields(finalDraft),
        adminReviewNotes:
          req.body?.adminReviewNotes !== undefined
            ? cleanMultilineText(req.body.adminReviewNotes, 1500)
            : existing.adminReviewNotes,
        approvedByUid: actor.uid || actor.id,
        approvedByName: actor.name || actor.email || "Administrator",
        approvedAt: nowIso,
        issuedCertificateId: certificateId,
        updatedAt: nowIso,
      };

      store.issuedCertificates.unshift(issuedCert);
      upsertPublicVerification(store, issuedCert);
      appendIssuedCertificateToProfile(issuedCert);

      store.auditLogs.unshift(
        makeAuditEntry({
          action: "CERTIFICATE_APPROVED",
          actorUid: actor.uid || actor.id,
          actorName: actor.name || actor.email || "Administrator",
          actorRole: actor.role || "admin",
          targetType: "certificate",
          targetId: certificateId,
          userId: existing.userId,
          cadetNumber: finalDraft.cadetNumber,
          summary: `Certificate Approved: ${serialNumber} for ${finalDraft.cadetNameEnglish}.`,
        }),
        makeAuditEntry({
          action: "QR_CODE_CREATED",
          actorUid: actor.uid || actor.id,
          actorName: actor.name || actor.email || "Administrator",
          actorRole: actor.role || "admin",
          targetType: "certificate",
          targetId: certificateId,
          userId: existing.userId,
          cadetNumber: finalDraft.cadetNumber,
          summary: `QR Code Created (${qrFields.qrMode === "custom" ? "Custom URL" : "Automatic Verification URL"}): ${qrFields.resolvedQrUrl}`,
        }),
        ...(pdfStorageUrl || pdfDownloadUrl
          ? [
              makeAuditEntry({
                action: "CERTIFICATE_PDF_GENERATED",
                actorUid: actor.uid || actor.id,
                actorName: actor.name || actor.email || "Administrator",
                actorRole: actor.role || "admin",
                targetType: "certificate",
                targetId: certificateId,
                userId: existing.userId,
                cadetNumber: finalDraft.cadetNumber,
                summary: `Certificate PDF Generated (${pdfFileName}, ${pdfSizeBytes || 0} bytes).`,
              }),
              makeAuditEntry({
                action: "PDF_STORAGE_SUCCESS",
                actorUid: actor.uid || actor.id,
                actorName: actor.name || actor.email || "Administrator",
                actorRole: actor.role || "admin",
                targetType: "certificate",
                targetId: certificateId,
                userId: existing.userId,
                cadetNumber: finalDraft.cadetNumber,
                summary: `PDF Storage Success (${pdfStorageProvider || "server_vault"}): ${issuedCert.pdfStoragePath || pdfFileName}`,
              }),
            ]
          : []),
        makeAuditEntry({
          action: "CERTIFICATE_APPROVED_AND_ISSUED",
          actorUid: actor.uid || actor.id,
          actorName: actor.name || actor.email || "Administrator",
          actorRole: actor.role || "admin",
          targetType: "certificate",
          targetId: certificateId,
          userId: existing.userId,
          cadetNumber: finalDraft.cadetNumber,
          summary: `Approved and issued Certificate ${serialNumber} (${rankScope === "update_permanent" ? "Permanent Rank Updated" : "Certificate-Only Rank"}).`,
          diffs,
        })
      );

      writeCertificateStore(store);
      if (emailService) {
        void emailService
          .notifyCertificateEvent({
            event: "approved",
            recipientEmail: resolveCadetEmail(existing.userId),
            cadetName: finalDraft.cadetNameEnglish || existing.submittedByName || "Cadet",
            cadetNumber: finalDraft.cadetNumber,
            certificateType: finalDraft.certificateType,
            serialNumber,
            certificateId,
          })
          .catch(() => {});
      }
      return res.status(201).json({
        success: true,
        application: store.applications[idx],
        issuedCertificate: issuedCert,
        publicVerification: buildPublicVerificationRecord(issuedCert),
      });
    }
  );

  // Admin: Direct Generate & Issue Certificate (without requiring prior cadet application)
  app.post(
    "/api/admin/certificates/direct-issue",
    rateLimit(5 * 60 * 1000, 60),
    requireAuth(certificateAdminRoles),
    (req, res) => {
      if (!verifySameOriginMutation(req)) {
        return res.status(403).json({ error: "Cross-origin request rejected" });
      }
      const actor = (req as any).serverUser;
      const store = readCertificateStore();
      const template = getActiveTemplate(store);

      const targetUserId =
        safeCleanText(req.body?.userId, 128) ||
        `manual_${Date.now()}_${crypto.randomBytes(2).toString("hex")}`;
      const bundle = resolveCadetAutoFillBundle(
        targetUserId,
        undefined,
        req.body?.profileHints
      );
      const baseDraft = buildDefaultCertificateDraft(bundle, template, {
        certificateType: req.body?.draftData?.certificateType || template.certificateType,
        purpose: req.body?.draftData?.certificatePurpose || "Bangladesh Army Recruitment Process",
        additionalNotes: req.body?.draftData?.additionalNotes || "",
      });
      const finalDraft = normalizeDraftData(req.body?.draftData, baseDraft, safeCleanText);

      if (!finalDraft.cadetNameEnglish.trim()) {
        return res.status(400).json({
          error: "Candidate / Cadet Name (English) is required to generate a certificate.",
        });
      }
      if (!finalDraft.cadetNumber.trim()) {
        finalDraft.cadetNumber = "N/A";
      }
      if (!finalDraft.cadetRank.trim()) {
        finalDraft.cadetRank = "Cadet";
      }
      if (!finalDraft.certificateBody.trim()) {
        finalDraft.certificateBody = renderCertificateBodyTemplate(
          template.bodyTemplate,
          finalDraft
        );
      }

      const nowIso = new Date().toISOString();
      const year = new Date().getFullYear();
      const requestedSerial = safeCleanText(req.body?.serialNumber || finalDraft.serialNumber, 80);
      const shouldAllocateNewSerial =
        !requestedSerial ||
        requestedSerial.toUpperCase() === "PENDING APPROVAL" ||
        requestedSerial.toUpperCase() === "AUTO";

      store.serialCounter = (store.serialCounter || 1000) + 1;
      const serialNumber = shouldAllocateNewSerial
        ? `CBCC-BNCC-CERT-${year}-${String(store.serialCounter).padStart(4, "0")}`
        : requestedSerial.toUpperCase();

      const requestedCertId = safeCleanText(req.body?.certificateId, 128);
      const certificateId =
        requestedCertId && /^[a-zA-Z0-9_-]{8,128}$/.test(requestedCertId)
          ? requestedCertId
          : `CERT-${year}-${crypto.randomBytes(4).toString("hex").toUpperCase()}`;

      finalDraft.serialNumber = serialNumber;
      finalDraft.issueDate = finalDraft.issueDate || nowIso.slice(0, 10);

      const rankScope: RankUpdateScope =
        req.body?.rankScope === "update_permanent" ? "update_permanent" : "certificate_only";
      let permanentRankApplied = false;
      if (
        rankScope === "update_permanent" &&
        finalDraft.cadetRank &&
        finalDraft.cadetRank !== bundle.currentRank
      ) {
        const resRank = applyPermanentRankUpdate({
          actor,
          userId: targetUserId,
          newRank: finalDraft.cadetRank,
          certificateId,
          reason: `Permanent rank updated during Direct Certificate ${serialNumber} generation`,
        });
        permanentRankApplied = resRank.updated;
      }

      if (finalDraft.qrMode === "custom") {
        const qrCheck = isValidCustomQrUrl(finalDraft.customQrUrl || "");
        if (!qrCheck.valid) {
          return res.status(400).json({ error: qrCheck.error || "Invalid custom QR URL." });
        }
        finalDraft.customQrUrl = qrCheck.normalizedUrl;
      }

      const pdfFileName = `${certificateId}.pdf`;
      let pdfSizeBytes: number | undefined;
      let pdfStorageUrl: string | undefined;
      let pdfDownloadUrl = safeCleanText(req.body?.pdfDownloadUrl || "", 1200) || undefined;
      const pdfStoragePath = safeCleanText(req.body?.pdfStoragePath || "", 400) || undefined;
      const pdfStorageProviderRaw = safeCleanText(req.body?.pdfStorageProvider || "", 40);
      let pdfStorageProvider: IssuedCertificate["pdfStorageProvider"] =
        pdfStorageProviderRaw === "firebase_storage" || pdfStorageProviderRaw === "hybrid"
          ? (pdfStorageProviderRaw as IssuedCertificate["pdfStorageProvider"])
          : undefined;
      const pdfBuffer = decodePdfPayloadToBuffer(req.body?.pdfDataUri || req.body?.pdfBase64);
      const requireStoredPdf = Boolean(req.body?.requireStoredPdf);
      if (pdfBuffer) {
        const targetPath = resolveConfinedCertPdfPath(pdfFileName);
        if (targetPath) {
          ensureCertPdfDir();
          fs.writeFileSync(targetPath, pdfBuffer);
          pdfSizeBytes = pdfBuffer.length;
          pdfStorageUrl = `/api/certificates/issued/${encodeURIComponent(certificateId)}/pdf`;
          if (!pdfDownloadUrl) pdfDownloadUrl = pdfStorageUrl;
          pdfStorageProvider = pdfStorageProvider === "firebase_storage" ? "hybrid" : "server_vault";
        }
      }
      if (requireStoredPdf && !pdfStorageUrl && !pdfDownloadUrl) {
        store.auditLogs.unshift(
          makeAuditEntry({
            action: "PDF_STORAGE_FAILURE",
            actorUid: actor.uid || actor.id,
            actorName: actor.name || actor.email || "Administrator",
            actorRole: actor.role || "admin",
            targetType: "certificate",
            targetId: certificateId,
            userId: targetUserId,
            cadetNumber: finalDraft.cadetNumber,
            summary: `Blocked direct issuance of ${serialNumber}: PDF generation/permanent storage failed or payload was missing.`,
          })
        );
        writeCertificateStore(store);
        return res.status(400).json({
          error: "Official PDF generation and permanent storage must succeed before direct issuance can be completed.",
        });
      }

      const qrFields = resolveQrFieldsForCertificate({ draft: finalDraft, certificateId, req });

      const appId = `capp_${Date.now()}_${crypto.randomBytes(3).toString("hex")}`;
      const directApp: CertificateApplication = {
        id: appId,
        ownerUid: targetUserId,
        userId: targetUserId,
        permanentUserId: bundle.permanentUserId,
        cadetProfileId: bundle.cadetProfileId,
        cadetNumber: finalDraft.cadetNumber,
        status: "Issued",
        certificateType: finalDraft.certificateType,
        purpose: finalDraft.certificatePurpose,
        additionalNotes: finalDraft.additionalNotes,
        originalProfileRank: bundle.currentRank || "Cadet",
        rankScope,
        permanentRankApplied,
        draftData: finalDraft,
        missingRequiredFields: computeMissingCertificateFields(finalDraft),
        adminReviewNotes:
          cleanMultilineText(req.body?.adminReviewNotes, 1500) ||
          "Directly generated & issued by Administrator.",
        submittedByUid: actor.uid || actor.id,
        submittedByName: finalDraft.cadetNameEnglish,
        submittedAt: nowIso,
        approvedByUid: actor.uid || actor.id,
        approvedByName: actor.name || actor.email || "Administrator",
        approvedAt: nowIso,
        issuedCertificateId: certificateId,
        createdAt: nowIso,
        updatedAt: nowIso,
      };

      const issuedCert: IssuedCertificate = {
        id: certificateId,
        certificateId,
        serialNumber,
        applicationId: appId,
        ownerUid: targetUserId,
        userId: targetUserId,
        permanentUserId: bundle.permanentUserId,
        cadetProfileId: bundle.cadetProfileId,
        cadetNumber: finalDraft.cadetNumber,
        certificateType: finalDraft.certificateType,
        status: "Issued",
        revisionNumber: 1,
        issueDate: finalDraft.issueDate,
        issuedAt: nowIso,
        issuedByUid: actor.uid || actor.id,
        issuedByName: actor.name || actor.email || "Administrator",
        pdfStorageUrl,
        pdfDownloadUrl: pdfDownloadUrl || pdfStorageUrl,
        pdfStoragePath: pdfStoragePath || (pdfStorageUrl ? `server_vault/certificates/${pdfFileName}` : undefined),
        pdfStorageProvider,
        pdfFileName,
        pdfSizeBytes,
        qrMode: qrFields.qrMode,
        customQrUrl: qrFields.customQrUrl,
        resolvedQrUrl: qrFields.resolvedQrUrl,
        verificationUrl: `/verify-certificate/${certificateId}`,
        certificateDataSnapshot: finalDraft,
        createdAt: nowIso,
        updatedAt: nowIso,
      };

      store.applications.unshift(directApp);
      store.issuedCertificates.unshift(issuedCert);
      upsertPublicVerification(store, issuedCert);
      if (!targetUserId.startsWith("manual_")) {
        appendIssuedCertificateToProfile(issuedCert);
      }

      store.auditLogs.unshift(
        makeAuditEntry({
          action: "CERTIFICATE_APPROVED",
          actorUid: actor.uid || actor.id,
          actorName: actor.name || actor.email || "Administrator",
          actorRole: actor.role || "admin",
          targetType: "certificate",
          targetId: certificateId,
          userId: targetUserId,
          cadetNumber: finalDraft.cadetNumber,
          summary: `Direct Certificate Approved: ${serialNumber} for ${finalDraft.cadetNameEnglish}.`,
        }),
        makeAuditEntry({
          action: "QR_CODE_CREATED",
          actorUid: actor.uid || actor.id,
          actorName: actor.name || actor.email || "Administrator",
          actorRole: actor.role || "admin",
          targetType: "certificate",
          targetId: certificateId,
          userId: targetUserId,
          cadetNumber: finalDraft.cadetNumber,
          summary: `QR Code Created (${qrFields.qrMode === "custom" ? "Custom URL" : "Automatic Verification URL"}): ${qrFields.resolvedQrUrl}`,
        }),
        ...(pdfStorageUrl || pdfDownloadUrl
          ? [
              makeAuditEntry({
                action: "CERTIFICATE_PDF_GENERATED",
                actorUid: actor.uid || actor.id,
                actorName: actor.name || actor.email || "Administrator",
                actorRole: actor.role || "admin",
                targetType: "certificate",
                targetId: certificateId,
                userId: targetUserId,
                cadetNumber: finalDraft.cadetNumber,
                summary: `Certificate PDF Generated (${pdfFileName}, ${pdfSizeBytes || 0} bytes).`,
              }),
              makeAuditEntry({
                action: "PDF_STORAGE_SUCCESS",
                actorUid: actor.uid || actor.id,
                actorName: actor.name || actor.email || "Administrator",
                actorRole: actor.role || "admin",
                targetType: "certificate",
                targetId: certificateId,
                userId: targetUserId,
                cadetNumber: finalDraft.cadetNumber,
                summary: `PDF Storage Success (${pdfStorageProvider || "server_vault"}): ${issuedCert.pdfStoragePath || pdfFileName}`,
              }),
            ]
          : []),
        makeAuditEntry({
          action: "CERTIFICATE_APPROVED_AND_ISSUED",
          actorUid: actor.uid || actor.id,
          actorName: actor.name || actor.email || "Administrator",
          actorRole: actor.role || "admin",
          targetType: "certificate",
          targetId: certificateId,
          userId: targetUserId,
          cadetNumber: finalDraft.cadetNumber,
          summary: `Directly generated & issued Certificate ${serialNumber} for ${finalDraft.cadetNameEnglish}.`,
        })
      );

      writeCertificateStore(store);
      if (emailService && !targetUserId.startsWith("manual_")) {
        void emailService
          .notifyCertificateEvent({
            event: "approved",
            recipientEmail: resolveCadetEmail(targetUserId),
            cadetName: finalDraft.cadetNameEnglish || "Cadet",
            cadetNumber: finalDraft.cadetNumber,
            certificateType: finalDraft.certificateType,
            serialNumber,
            certificateId,
          })
          .catch(() => {});
      }
      return res.status(201).json({
        success: true,
        application: directApp,
        issuedCertificate: issuedCert,
        publicVerification: buildPublicVerificationRecord(issuedCert),
      });
    }
  );

  // Admin: Attach/Store PDF bytes after client-side rendering (if issued during batch or retry)
  app.post(
    "/api/admin/certificates/issued/:certificateId/pdf",
    rateLimit(5 * 60 * 1000, 60),
    requireAuth(certificateAdminRoles),
    (req, res) => {
      if (!verifySameOriginMutation(req)) {
        return res.status(403).json({ error: "Cross-origin request rejected" });
      }
      const certificateId = safeCleanText(req.params.certificateId, 128);
      const store = readCertificateStore();
      const idx = store.issuedCertificates.findIndex((c) => c.certificateId === certificateId);
      if (idx < 0) {
        return res.status(404).json({ error: "Issued certificate not found" });
      }
      const pdfBuffer = decodePdfPayloadToBuffer(req.body?.pdfDataUri || req.body?.pdfBase64);
      if (!pdfBuffer) {
        return res.status(400).json({ error: "Valid PDF payload is required" });
      }
      const cert = store.issuedCertificates[idx];
      const targetPath = resolveConfinedCertPdfPath(cert.pdfFileName);
      if (!targetPath) {
        return res.status(400).json({ error: "Invalid PDF filename" });
      }
      ensureCertPdfDir();
      fs.writeFileSync(targetPath, pdfBuffer);
      store.issuedCertificates[idx] = {
        ...cert,
        pdfSizeBytes: pdfBuffer.length,
        pdfStorageUrl: `/api/certificates/issued/${encodeURIComponent(cert.certificateId)}/pdf`,
        updatedAt: new Date().toISOString(),
      };
      writeCertificateStore(store);
      return res.json({ success: true, issuedCertificate: store.issuedCertificates[idx] });
    }
  );

  // Admin: Explicit Reissue (creates new revision without silently mutating historical certificate snapshot)
  app.post(
    "/api/admin/certificates/issued/:certificateId/reissue",
    rateLimit(5 * 60 * 1000, 40),
    requireAuth(certificateAdminRoles),
    (req, res) => {
      if (!verifySameOriginMutation(req)) {
        return res.status(403).json({ error: "Cross-origin request rejected" });
      }
      const actor = (req as any).serverUser;
      const prevCertId = safeCleanText(req.params.certificateId, 128);
      const reissueReason =
        cleanMultilineText(req.body?.reissueReason, 500) || "Official Administrative Reissue";
      const store = readCertificateStore();
      let prevIdx = store.issuedCertificates.findIndex(
        (c) => c.certificateId === prevCertId
      );
      if (prevIdx < 0 && req.body?.certificateFallback && typeof req.body.certificateFallback === "object") {
        const fb = req.body.certificateFallback as IssuedCertificate;
        if (fb.certificateId === prevCertId && fb.certificateDataSnapshot) {
          store.issuedCertificates.unshift({
            ...fb,
            id: fb.id || prevCertId,
            certificateId: prevCertId,
            cadetNumber: safeCleanText(fb.cadetNumber, 64) || "N/A",
          });
          prevIdx = 0;
        }
      }
      if (prevIdx < 0) {
        return res.status(404).json({ error: "Original issued certificate not found" });
      }
      const prevCert = store.issuedCertificates[prevIdx];
      const nowIso = new Date().toISOString();
      const year = new Date().getFullYear();
      const nextRevision = (prevCert.revisionNumber || 1) + 1;

      store.serialCounter = (store.serialCounter || 1000) + 1;
      const nextSerial = `CBCC-BNCC-CERT-${year}-${String(store.serialCounter).padStart(4, "0")}-R${nextRevision}`;
      const requestedNewId = safeCleanText(req.body?.newCertificateId, 128);
      const nextCertId =
        requestedNewId && /^[a-zA-Z0-9_-]{8,128}$/.test(requestedNewId)
          ? requestedNewId
          : `CERT-${year}-${crypto.randomBytes(4).toString("hex").toUpperCase()}`;

      const nextSnapshot = normalizeDraftData(
        req.body?.draftData,
        prevCert.certificateDataSnapshot,
        safeCleanText
      );
      nextSnapshot.cadetNumber = nextSnapshot.cadetNumber.trim() || "N/A";
      nextSnapshot.cadetRank = nextSnapshot.cadetRank.trim() || "Cadet";
      nextSnapshot.serialNumber = nextSerial;
      nextSnapshot.issueDate = nextSnapshot.issueDate || nowIso.slice(0, 10);

      if (req.body?.rankScope === "update_permanent" && nextSnapshot.cadetRank) {
        applyPermanentRankUpdate({
          actor,
          userId: prevCert.userId,
          newRank: nextSnapshot.cadetRank,
          certificateId: nextCertId,
          reason: `Permanent rank updated during certificate reissue ${nextSerial}`,
        });
      }

      if (nextSnapshot.qrMode === "custom") {
        const qrCheck = isValidCustomQrUrl(nextSnapshot.customQrUrl || "");
        if (!qrCheck.valid) {
          return res.status(400).json({ error: qrCheck.error || "Invalid custom QR URL." });
        }
        nextSnapshot.customQrUrl = qrCheck.normalizedUrl;
      }

      const pdfFileName = `${nextCertId}.pdf`;
      let pdfSizeBytes: number | undefined;
      let pdfStorageUrl: string | undefined;
      let pdfDownloadUrl = safeCleanText(req.body?.pdfDownloadUrl || "", 1200) || undefined;
      const pdfStoragePath = safeCleanText(req.body?.pdfStoragePath || "", 400) || undefined;
      const pdfStorageProviderRaw = safeCleanText(req.body?.pdfStorageProvider || "", 40);
      let pdfStorageProvider: IssuedCertificate["pdfStorageProvider"] =
        pdfStorageProviderRaw === "firebase_storage" || pdfStorageProviderRaw === "hybrid"
          ? (pdfStorageProviderRaw as IssuedCertificate["pdfStorageProvider"])
          : undefined;
      const pdfBuffer = decodePdfPayloadToBuffer(req.body?.pdfDataUri || req.body?.pdfBase64);
      const requireStoredPdf = Boolean(req.body?.requireStoredPdf);
      if (pdfBuffer) {
        const targetPath = resolveConfinedCertPdfPath(pdfFileName);
        if (targetPath) {
          ensureCertPdfDir();
          fs.writeFileSync(targetPath, pdfBuffer);
          pdfSizeBytes = pdfBuffer.length;
          pdfStorageUrl = `/api/certificates/issued/${encodeURIComponent(nextCertId)}/pdf`;
          if (!pdfDownloadUrl) pdfDownloadUrl = pdfStorageUrl;
          pdfStorageProvider = pdfStorageProvider === "firebase_storage" ? "hybrid" : "server_vault";
        }
      }
      if (requireStoredPdf && !pdfStorageUrl && !pdfDownloadUrl) {
        store.auditLogs.unshift(
          makeAuditEntry({
            action: "PDF_STORAGE_FAILURE",
            actorUid: actor.uid || actor.id,
            actorName: actor.name || actor.email || "Administrator",
            actorRole: actor.role || "admin",
            targetType: "certificate",
            targetId: nextCertId,
            userId: prevCert.userId,
            cadetNumber: nextSnapshot.cadetNumber,
            summary: `Blocked reissue ${nextSerial}: PDF generation/permanent storage failed or payload was missing.`,
          })
        );
        writeCertificateStore(store);
        return res.status(400).json({
          error: "Official PDF generation and permanent storage must succeed before certificate reissue can be finalized.",
        });
      }

      const qrFields = resolveQrFieldsForCertificate({ draft: nextSnapshot, certificateId: nextCertId, req });

      const reissuedCert: IssuedCertificate = {
        ...prevCert,
        id: nextCertId,
        certificateId: nextCertId,
        serialNumber: nextSerial,
        cadetNumber: nextSnapshot.cadetNumber,
        status: "Issued",
        revisionNumber: nextRevision,
        supersedesCertificateId: prevCert.certificateId,
        supersededByCertificateId: undefined,
        reissueReason,
        issueDate: nextSnapshot.issueDate,
        issuedAt: nowIso,
        issuedByUid: actor.uid || actor.id,
        issuedByName: actor.name || actor.email || "Administrator",
        pdfStorageUrl,
        pdfDownloadUrl: pdfDownloadUrl || pdfStorageUrl,
        pdfStoragePath: pdfStoragePath || (pdfStorageUrl ? `server_vault/certificates/${pdfFileName}` : undefined),
        pdfStorageProvider,
        pdfFileName,
        pdfSizeBytes,
        qrMode: qrFields.qrMode,
        customQrUrl: qrFields.customQrUrl,
        resolvedQrUrl: qrFields.resolvedQrUrl,
        verificationUrl: `/verify-certificate/${nextCertId}`,
        certificateDataSnapshot: nextSnapshot,
        revokedAt: undefined,
        revokedByUid: undefined,
        revokedByName: undefined,
        revocationReason: undefined,
        createdAt: nowIso,
        updatedAt: nowIso,
      };

      store.issuedCertificates[prevIdx] = {
        ...prevCert,
        supersededByCertificateId: nextCertId,
        updatedAt: nowIso,
      };
      store.issuedCertificates.unshift(reissuedCert);
      upsertPublicVerification(store, reissuedCert);
      if (!reissuedCert.userId.startsWith("manual_")) {
        appendIssuedCertificateToProfile(reissuedCert);
      }

      const diffs = computeDraftDiffs(prevCert.certificateDataSnapshot, nextSnapshot);
      store.auditLogs.unshift(
        makeAuditEntry({
          action: "QR_CODE_CREATED",
          actorUid: actor.uid || actor.id,
          actorName: actor.name || actor.email || "Administrator",
          actorRole: actor.role || "admin",
          targetType: "certificate",
          targetId: nextCertId,
          userId: prevCert.userId,
          cadetNumber: nextSnapshot.cadetNumber,
          summary: `QR Code Created for Rev ${nextRevision} (${qrFields.qrMode}): ${qrFields.resolvedQrUrl}`,
        }),
        ...(pdfStorageUrl || pdfDownloadUrl
          ? [
              makeAuditEntry({
                action: "CERTIFICATE_PDF_GENERATED",
                actorUid: actor.uid || actor.id,
                actorName: actor.name || actor.email || "Administrator",
                actorRole: actor.role || "admin",
                targetType: "certificate",
                targetId: nextCertId,
                userId: prevCert.userId,
                cadetNumber: nextSnapshot.cadetNumber,
                summary: `Certificate PDF Generated for Rev ${nextRevision} (${pdfFileName}).`,
              }),
              makeAuditEntry({
                action: "PDF_STORAGE_SUCCESS",
                actorUid: actor.uid || actor.id,
                actorName: actor.name || actor.email || "Administrator",
                actorRole: actor.role || "admin",
                targetType: "certificate",
                targetId: nextCertId,
                userId: prevCert.userId,
                cadetNumber: nextSnapshot.cadetNumber,
                summary: `PDF Storage Success (${pdfStorageProvider || "server_vault"}): ${reissuedCert.pdfStoragePath || pdfFileName}`,
              }),
            ]
          : []),
        makeAuditEntry({
          action: "CERTIFICATE_REISSUED",
          actorUid: actor.uid || actor.id,
          actorName: actor.name || actor.email || "Administrator",
          actorRole: actor.role || "admin",
          targetType: "certificate",
          targetId: nextCertId,
          userId: prevCert.userId,
          cadetNumber: nextSnapshot.cadetNumber,
          summary: `Reissued ${prevCert.serialNumber} as Rev ${nextRevision} (${nextSerial}). Reason: ${reissueReason}`,
          diffs,
        })
      );

      writeCertificateStore(store);
      return res.status(201).json({
        success: true,
        issuedCertificate: reissuedCert,
        previousCertificate: store.issuedCertificates[prevIdx],
      });
    }
  );

  // Admin: Update QR Code settings (Auto or Custom URL) for an issued certificate and optionally refresh stored canonical PDF
  app.patch(
    "/api/admin/certificates/issued/:certificateId/qr",
    rateLimit(5 * 60 * 1000, 60),
    requireAuth(certificateAdminRoles),
    (req, res) => {
      if (!verifySameOriginMutation(req)) {
        return res.status(403).json({ error: "Cross-origin request rejected" });
      }
      const actor = (req as any).serverUser;
      const certificateId = safeCleanText(req.params.certificateId, 128);
      const store = readCertificateStore();
      let idx = store.issuedCertificates.findIndex((c) => c.certificateId === certificateId);
      if (idx < 0 && req.body?.certificateFallback && typeof req.body.certificateFallback === "object") {
        const fb = req.body.certificateFallback as IssuedCertificate;
        if (fb.certificateId === certificateId && fb.certificateDataSnapshot) {
          store.issuedCertificates.unshift({
            ...fb,
            id: fb.id || certificateId,
            certificateId,
            cadetNumber: safeCleanText(fb.cadetNumber, 64) || "N/A",
          });
          idx = 0;
        }
      }
      if (idx < 0) {
        return res.status(404).json({ error: "Issued certificate not found" });
      }
      const existingCert = store.issuedCertificates[idx];
      const qrMode = req.body?.qrMode === "custom" ? "custom" : "auto";
      let customQrUrl = "";
      if (qrMode === "custom") {
        const check = isValidCustomQrUrl(req.body?.customQrUrl || "");
        if (!check.valid) {
          return res.status(400).json({ error: check.error || "Invalid custom QR URL." });
        }
        customQrUrl = check.normalizedUrl;
      }

      const nextSnapshot: CertificateDraftData = {
        ...existingCert.certificateDataSnapshot,
        qrMode,
        customQrUrl,
      };
      const qrFields = resolveQrFieldsForCertificate({
        draft: nextSnapshot,
        certificateId: existingCert.certificateId,
        req,
      });

      let pdfSizeBytes = existingCert.pdfSizeBytes;
      let pdfStorageUrl = existingCert.pdfStorageUrl;
      let pdfDownloadUrl = safeCleanText(req.body?.pdfDownloadUrl || "", 1200) || existingCert.pdfDownloadUrl;
      const pdfStoragePath = safeCleanText(req.body?.pdfStoragePath || "", 400) || existingCert.pdfStoragePath;
      const pdfStorageProviderRaw = safeCleanText(req.body?.pdfStorageProvider || "", 40);
      let pdfStorageProvider = existingCert.pdfStorageProvider;

      const pdfBuffer = decodePdfPayloadToBuffer(req.body?.pdfDataUri || req.body?.pdfBase64);
      if (pdfBuffer) {
        const targetPath = resolveConfinedCertPdfPath(existingCert.pdfFileName);
        if (targetPath) {
          ensureCertPdfDir();
          fs.writeFileSync(targetPath, pdfBuffer);
          pdfSizeBytes = pdfBuffer.length;
          pdfStorageUrl = `/api/certificates/issued/${encodeURIComponent(existingCert.certificateId)}/pdf`;
          if (!pdfDownloadUrl) pdfDownloadUrl = pdfStorageUrl;
          pdfStorageProvider = pdfStorageProviderRaw === "firebase_storage" ? "hybrid" : "server_vault";
        }
      }

      const nowIso = new Date().toISOString();
      const updatedCert: IssuedCertificate = {
        ...existingCert,
        qrMode: qrFields.qrMode,
        customQrUrl: qrFields.customQrUrl,
        resolvedQrUrl: qrFields.resolvedQrUrl,
        pdfSizeBytes,
        pdfStorageUrl,
        pdfDownloadUrl: pdfDownloadUrl || pdfStorageUrl,
        pdfStoragePath: pdfStoragePath || (pdfStorageUrl ? `server_vault/certificates/${existingCert.pdfFileName}` : undefined),
        pdfStorageProvider,
        certificateDataSnapshot: nextSnapshot,
        updatedAt: nowIso,
      };

      store.issuedCertificates[idx] = updatedCert;
      upsertPublicVerification(store, updatedCert);

      store.auditLogs.unshift(
        makeAuditEntry({
          action: "QR_CODE_UPDATED",
          actorUid: actor.uid || actor.id,
          actorName: actor.name || actor.email || "Administrator",
          actorRole: actor.role || "admin",
          targetType: "certificate",
          targetId: existingCert.certificateId,
          userId: existingCert.userId,
          cadetNumber: existingCert.cadetNumber,
          summary: `QR Code Updated (${qrFields.qrMode === "custom" ? "Custom URL" : "Automatic Verification URL"}): ${qrFields.resolvedQrUrl}`,
        }),
        ...(pdfBuffer
          ? [
              makeAuditEntry({
                action: "CERTIFICATE_PDF_GENERATED",
                actorUid: actor.uid || actor.id,
                actorName: actor.name || actor.email || "Administrator",
                actorRole: actor.role || "admin",
                targetType: "certificate",
                targetId: existingCert.certificateId,
                userId: existingCert.userId,
                cadetNumber: existingCert.cadetNumber,
                summary: `Regenerated & replaced stored canonical PDF after QR Code update (${existingCert.pdfFileName}).`,
              }),
              makeAuditEntry({
                action: "PDF_STORAGE_SUCCESS",
                actorUid: actor.uid || actor.id,
                actorName: actor.name || actor.email || "Administrator",
                actorRole: actor.role || "admin",
                targetType: "certificate",
                targetId: existingCert.certificateId,
                userId: existingCert.userId,
                cadetNumber: existingCert.cadetNumber,
                summary: `Updated canonical PDF stored (${pdfStorageProvider || "server_vault"}).`,
              }),
            ]
          : [])
      );

      writeCertificateStore(store);
      return res.json({
        success: true,
        issuedCertificate: updatedCert,
        publicVerification: buildPublicVerificationRecord(updatedCert),
      });
    }
  );

  // Admin: Record explicit certificate workflow / photo-loading / PDF audit events
  app.post(
    "/api/admin/certificates/audit-event",
    rateLimit(5 * 60 * 1000, 120),
    requireAuth(certificateAdminRoles),
    (req, res) => {
      if (!verifySameOriginMutation(req)) {
        return res.status(403).json({ error: "Cross-origin request rejected" });
      }
      const actor = (req as any).serverUser;
      const action = safeCleanText(req.body?.action || "", 80) as CertificateAuditEntry["action"];
      const targetType =
        req.body?.targetType === "application" ||
        req.body?.targetType === "template" ||
        req.body?.targetType === "profile"
          ? req.body.targetType
          : "certificate";
      const targetId = safeCleanText(req.body?.targetId || "system", 128);
      const userId = safeCleanText(req.body?.userId || "", 128) || undefined;
      const cadetNumber = safeCleanText(req.body?.cadetNumber || "", 64) || undefined;
      const summary = cleanMultilineText(req.body?.summary || "", 1000);
      if (!action || !summary) {
        return res.status(400).json({ error: "Audit action and summary are required" });
      }
      const store = readCertificateStore();
      const entry = makeAuditEntry({
        action,
        actorUid: actor.uid || actor.id,
        actorName: actor.name || actor.email || "Administrator",
        actorRole: actor.role || "admin",
        targetType,
        targetId,
        userId,
        cadetNumber,
        summary,
      });
      store.auditLogs.unshift(entry);
      writeCertificateStore(store);
      return res.status(201).json({ success: true, entry });
    }
  );

  // Admin: Revoke an issued certificate
  app.post(
    "/api/admin/certificates/issued/:certificateId/revoke",
    rateLimit(5 * 60 * 1000, 40),
    requireAuth(certificateAdminRoles),
    (req, res) => {
      if (!verifySameOriginMutation(req)) {
        return res.status(403).json({ error: "Cross-origin request rejected" });
      }
      const actor = (req as any).serverUser;
      const certificateId = safeCleanText(req.params.certificateId, 128);
      const revocationReason =
        cleanMultilineText(req.body?.reason, 500) || "Revoked by platoon administration";
      const store = readCertificateStore();
      let idx = store.issuedCertificates.findIndex(
        (c) => c.certificateId === certificateId
      );
      if (idx < 0 && req.body?.certificateFallback && typeof req.body.certificateFallback === "object") {
        const fb = req.body.certificateFallback as IssuedCertificate;
        if (fb.certificateId === certificateId && fb.certificateDataSnapshot) {
          store.issuedCertificates.unshift({
            ...fb,
            id: fb.id || certificateId,
            certificateId,
            cadetNumber: safeCleanText(fb.cadetNumber, 64) || "N/A",
          });
          idx = 0;
        }
      }
      if (idx < 0) {
        return res.status(404).json({ error: "Issued certificate not found" });
      }
      const nowIso = new Date().toISOString();
      const updated: IssuedCertificate = {
        ...store.issuedCertificates[idx],
        status: "Revoked",
        revokedAt: nowIso,
        revokedByUid: actor.uid || actor.id,
        revokedByName: actor.name || actor.email || "Administrator",
        revocationReason,
        updatedAt: nowIso,
      };
      store.issuedCertificates[idx] = updated;
      upsertPublicVerification(store, updated);
      if (!updated.userId.startsWith("manual_")) {
        appendIssuedCertificateToProfile(updated);
      }

      store.auditLogs.unshift(
        makeAuditEntry({
          action: "CERTIFICATE_REVOKED",
          actorUid: actor.uid || actor.id,
          actorName: actor.name || actor.email || "Administrator",
          actorRole: actor.role || "admin",
          targetType: "certificate",
          targetId: certificateId,
          userId: updated.userId,
          cadetNumber: updated.cadetNumber,
          summary: `Revoked Certificate ${updated.serialNumber}. Reason: ${revocationReason}`,
        })
      );

      writeCertificateStore(store);
      return res.json({ success: true, issuedCertificate: updated });
    }
  );

  // Admin: Update Certificate Template
  app.put(
    "/api/admin/certificates/template",
    rateLimit(5 * 60 * 1000, 40),
    requireAuth(certificateAdminRoles),
    (req, res) => {
      if (!verifySameOriginMutation(req)) {
        return res.status(403).json({ error: "Cross-origin request rejected" });
      }
      const actor = (req as any).serverUser;
      const store = readCertificateStore();
      const current = getActiveTemplate(store);
      const body = req.body && typeof req.body === "object" ? req.body : {};
      const nextTemplate: CertificateTemplate = {
        ...current,
        id: current.id || "default_endorsement",
        name: safeCleanText(body.name ?? current.name, 160) || current.name,
        certificateType:
          safeCleanText(body.certificateType ?? current.certificateType, 120) ||
          current.certificateType,
        enabledCertificateTypes: Array.isArray(body.enabledCertificateTypes)
          ? body.enabledCertificateTypes
              .map((t: unknown) => safeCleanText(t, 120))
              .filter(Boolean)
              .slice(0, 12)
          : current.enabledCertificateTypes,
        headerMainHeading:
          safeCleanText(body.headerMainHeading ?? current.headerMainHeading, 200) ||
          current.headerMainHeading,
        headerInstitutionName:
          safeCleanText(body.headerInstitutionName ?? current.headerInstitutionName, 200) ||
          current.headerInstitutionName,
        headerUnitInfo:
          safeCleanText(body.headerUnitInfo ?? current.headerUnitInfo, 200) ||
          current.headerUnitInfo,
        certificateTitle:
          safeCleanText(body.certificateTitle ?? current.certificateTitle, 160) ||
          current.certificateTitle,
        bodyTemplate:
          cleanMultilineText(body.bodyTemplate ?? current.bodyTemplate, 18000) ||
          current.bodyTemplate,
        authorizedPersonName:
          safeCleanText(body.authorizedPersonName ?? current.authorizedPersonName, 160) ||
          current.authorizedPersonName,
        authorizedPersonDesignation:
          safeCleanText(
            body.authorizedPersonDesignation ?? current.authorizedPersonDesignation,
            160
          ) || current.authorizedPersonDesignation,
        authorizedOrganizationLine1:
          safeCleanText(
            body.authorizedOrganizationLine1 ?? current.authorizedOrganizationLine1,
            160
          ) || current.authorizedOrganizationLine1,
        authorizedOrganizationLine2:
          safeCleanText(
            body.authorizedOrganizationLine2 ?? current.authorizedOrganizationLine2,
            160
          ) || current.authorizedOrganizationLine2,
        authorizedSignatureUrl: sanitizeImageOrLogoRef(
          body.authorizedSignatureUrl,
          current.authorizedSignatureUrl
        ),
        officialSealText:
          safeCleanText(body.officialSealText ?? current.officialSealText, 120) ||
          current.officialSealText,
        showOfficialSeal:
          typeof body.showOfficialSeal === "boolean"
            ? body.showOfficialSeal
            : current.showOfficialSeal,
        collegeLogoUrl: sanitizeImageOrLogoRef(
          body.collegeLogoUrl,
          current.collegeLogoUrl || DEFAULT_COLLEGE_LOGO_PATH
        ),
        bnccLogoUrl: sanitizeImageOrLogoRef(
          body.bnccLogoUrl,
          current.bnccLogoUrl || DEFAULT_BNCC_LOGO_PATH
        ),
        outerBorderColor:
          safeCleanText(body.outerBorderColor ?? current.outerBorderColor, 32) ||
          current.outerBorderColor,
        innerBorderColor:
          safeCleanText(body.innerBorderColor ?? current.innerBorderColor, 32) ||
          current.innerBorderColor,
        headerDividerColor:
          safeCleanText(body.headerDividerColor ?? current.headerDividerColor, 32) ||
          current.headerDividerColor,
        titleUnderlineColor:
          safeCleanText(body.titleUnderlineColor ?? current.titleUnderlineColor, 32) ||
          current.titleUnderlineColor,
        bodyFontSizePx:
          typeof body.bodyFontSizePx === "number" &&
          body.bodyFontSizePx >= 10 &&
          body.bodyFontSizePx <= 20
            ? body.bodyFontSizePx
            : current.bodyFontSizePx,
        titleFontSizePx:
          typeof body.titleFontSizePx === "number" &&
          body.titleFontSizePx >= 18 &&
          body.titleFontSizePx <= 38
            ? body.titleFontSizePx
            : current.titleFontSizePx,
        showQrCode:
          typeof body.showQrCode === "boolean" ? body.showQrCode : current.showQrCode,
        showSerialNumber:
          typeof body.showSerialNumber === "boolean"
            ? body.showSerialNumber
            : current.showSerialNumber,
        updatedAt: new Date().toISOString(),
        updatedBy: actor.name || actor.email || "Administrator",
      };
      store.templates[0] = nextTemplate;
      store.auditLogs.unshift(
        makeAuditEntry({
          action: "TEMPLATE_UPDATED",
          actorUid: actor.uid || actor.id,
          actorName: actor.name || actor.email || "Administrator",
          actorRole: actor.role || "admin",
          targetType: "template",
          targetId: nextTemplate.id,
          summary: `Updated official certificate template "${nextTemplate.name}".`,
        })
      );
      writeCertificateStore(store);
      return res.json({ success: true, template: nextTemplate });
    }
  );

  // Public strictly non-PII Certificate Verification Endpoint
  app.get(
    "/api/public/certificates/verify/:query",
    rateLimit(5 * 60 * 1000, 120),
    (req, res) => {
      const q = safeCleanText(req.params.query, 128).trim();
      if (!q) {
        return res.status(400).json({ found: false, error: "Certificate ID or Serial Number is required" });
      }
      const norm = q.toUpperCase();
      const store = readCertificateStore();

      const verif = store.publicVerifications.find(
        (v) =>
          v.certificateId.toUpperCase() === norm ||
          v.serialNumber.toUpperCase() === norm
      );
      if (verif) {
        return res.json({ found: true, verification: verif });
      }
      const cert = store.issuedCertificates.find(
        (c) =>
          c.certificateId.toUpperCase() === norm ||
          c.serialNumber.toUpperCase() === norm
      );
      if (cert) {
        return res.json({
          found: true,
          verification: buildPublicVerificationRecord(cert),
        });
      }
      return res.status(404).json({
        found: false,
        error: "No matching official BNCC Certificate record found.",
      });
    }
  );

  return {
    readCertificateStore,
    writeCertificateStore,
    resolveCadetAutoFillBundle,
  };
}
