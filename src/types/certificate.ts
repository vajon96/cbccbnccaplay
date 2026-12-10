export type CertificateStatus =
  | "Draft"
  | "Pending"
  | "Under Review"
  | "Revision Required"
  | "Approved"
  | "Rejected"
  | "Issued";

export type IssuedCertificateStatus = "Issued" | "Revoked";

export type RankUpdateScope = "certificate_only" | "update_permanent";

export type CertificatePurpose =
  | "Bangladesh Army Recruitment Process"
  | "ISSB / Officer Selection Board"
  | "Higher Education / University Admission"
  | "Official Institutional Verification"
  | "Employment / Character Endorsement"
  | "Other Official Purpose";

export type CertificateQrMode = "auto" | "custom";

export interface CertificateDraftData {
  cadetNameEnglish: string;
  cadetNameBangla: string;
  cadetNumber: string;
  cadetRank: string;
  batch: string;
  platoon: string;
  wing: string;
  battalion: string;
  regiment: string;
  company: string;
  institution: string;
  cadetPhotoUrl: string;
  certificateType: string;
  certificatePurpose: string;
  certificateBody: string;
  authorizedPersonName: string;
  authorizedPersonDesignation: string;
  authorizedOrganizationLine1: string;
  authorizedOrganizationLine2: string;
  authorizedSignatureUrl: string;
  officialSealText: string;
  showOfficialSeal: boolean;
  issueDate: string;
  serialNumber: string;
  additionalNotes: string;
  collegeLogoUrl: string;
  bnccLogoUrl: string;
  headerMainHeading: string;
  headerInstitutionName: string;
  headerUnitInfo: string;
  certificateTitle: string;
  qrMode?: CertificateQrMode;
  customQrUrl?: string;
}

export interface CadetAutoFillBundle {
  userId: string;
  permanentUserId: string;
  cadetProfileId: string;
  cadetNameEnglish: string;
  cadetNameBangla: string;
  cadetNumber: string;
  officialCadetNumber: string;
  cadetPhotoUrl: string;
  currentRank: string;
  battalion: string;
  regiment: string;
  company: string;
  wing: string;
  platoon: string;
  batch: string;
  institution: string;
  cadetStatus: string;
  isEligibleCadet: boolean;
  eligibilityReason?: string;
  allowDuplicateCertificateTypes?: string[];
  missingFields: string[];
}

export interface CertificateApplication {
  id: string;
  ownerUid: string;
  userId: string;
  permanentUserId: string;
  cadetProfileId: string;
  cadetNumber: string;
  status: CertificateStatus;
  certificateType: string;
  purpose: string;
  additionalNotes: string;
  originalProfileRank: string;
  rankScope: RankUpdateScope;
  permanentRankApplied: boolean;
  draftData: CertificateDraftData;
  missingRequiredFields: string[];
  adminReviewNotes?: string;
  rejectionOrRevisionReason?: string;
  submittedByUid: string;
  submittedByName: string;
  submittedAt?: string;
  reviewedByUid?: string;
  reviewedByName?: string;
  reviewedAt?: string;
  approvedByUid?: string;
  approvedByName?: string;
  approvedAt?: string;
  issuedCertificateId?: string;
  createdAt: string;
  updatedAt: string;
}

export interface IssuedCertificate {
  id: string;
  certificateId: string;
  serialNumber: string;
  applicationId: string;
  ownerUid: string;
  userId: string;
  permanentUserId: string;
  cadetProfileId: string;
  cadetNumber: string;
  certificateType: string;
  status: IssuedCertificateStatus;
  revisionNumber: number;
  supersedesCertificateId?: string;
  supersededByCertificateId?: string;
  reissueReason?: string;
  issueDate: string;
  issuedAt: string;
  issuedByUid: string;
  issuedByName: string;
  pdfStorageUrl?: string;
  pdfDownloadUrl?: string;
  pdfStoragePath?: string;
  pdfStorageProvider?: "firebase_storage" | "server_vault" | "hybrid";
  pdfFileName: string;
  pdfSizeBytes?: number;
  qrMode?: CertificateQrMode;
  customQrUrl?: string;
  resolvedQrUrl?: string;
  verificationUrl: string;
  certificateDataSnapshot: CertificateDraftData;
  revokedAt?: string;
  revokedByUid?: string;
  revokedByName?: string;
  revocationReason?: string;
  createdAt: string;
  updatedAt: string;
}

export interface CertificateTemplate {
  id: string;
  name: string;
  certificateType: string;
  enabledCertificateTypes: string[];
  headerMainHeading: string;
  headerInstitutionName: string;
  headerUnitInfo: string;
  certificateTitle: string;
  bodyTemplate: string;
  authorizedPersonName: string;
  authorizedPersonDesignation: string;
  authorizedOrganizationLine1: string;
  authorizedOrganizationLine2: string;
  authorizedSignatureUrl: string;
  officialSealText: string;
  showOfficialSeal: boolean;
  collegeLogoUrl: string;
  bnccLogoUrl: string;
  outerBorderColor: string;
  innerBorderColor: string;
  headerDividerColor: string;
  titleUnderlineColor: string;
  bodyFontSizePx: number;
  titleFontSizePx: number;
  showQrCode: boolean;
  showSerialNumber: boolean;
  updatedAt: string;
  updatedBy: string;
}

export interface PublicCertificateVerification {
  id: string;
  certificateId: string;
  serialNumber: string;
  cadetName: string;
  cadetNumber: string;
  cadetRank: string;
  certificateType: string;
  issueDate: string;
  issuingInstitution: string;
  platoon: string;
  wing: string;
  battalion: string;
  regiment: string;
  status: "Valid" | "Revoked";
  revisionNumber: number;
  revokedAt?: string;
  revocationReason?: string;
  qrMode?: CertificateQrMode;
  customQrUrl?: string;
  resolvedQrUrl?: string;
  verificationUrl: string;
  updatedAt: string;
}

export interface CertificateAuditDiff {
  field: string;
  previousValue: string;
  newValue: string;
}

export interface CertificateAuditEntry {
  id: string;
  action:
    | "APPLICATION_DRAFT_SAVED"
    | "APPLICATION_SUBMITTED"
    | "APPLICATION_EDITED"
    | "STATUS_CHANGED"
    | "PERMANENT_RANK_UPDATED"
    | "CERTIFICATE_APPROVED"
    | "CERTIFICATE_APPROVED_AND_ISSUED"
    | "CERTIFICATE_PDF_GENERATED"
    | "PDF_STORAGE_SUCCESS"
    | "PDF_STORAGE_FAILURE"
    | "QR_CODE_CREATED"
    | "QR_CODE_UPDATED"
    | "CANDIDATE_PHOTO_LOADING_ERROR"
    | "CERTIFICATE_REISSUED"
    | "CERTIFICATE_REVOKED"
    | "TEMPLATE_UPDATED"
    | "PDF_DOWNLOADED"
    | "DUPLICATE_ALLOWANCE_UPDATED";
  actorUid: string;
  actorName: string;
  actorRole: string;
  targetType: "application" | "certificate" | "template" | "profile";
  targetId: string;
  userId?: string;
  cadetNumber?: string;
  summary: string;
  diffs?: CertificateAuditDiff[];
  timestamp: string;
}

export interface CertificateOverviewStats {
  totalApplications: number;
  draftCount: number;
  pendingCount: number;
  underReviewCount: number;
  revisionRequiredCount: number;
  approvedCount: number;
  issuedCount: number;
  rejectedCount: number;
  revokedCount: number;
}
