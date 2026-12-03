export type CentralCadetClaimStatus = "UNCLAIMED" | "PENDING_CLAIM" | "CLAIMED";

export type ClaimRequestStatus =
  | "PENDING_VERIFICATION"
  | "ADDITIONAL_INFO_REQUESTED"
  | "MANUAL_VERIFICATION"
  | "APPROVED"
  | "REJECTED";

export type CentralDataSource =
  | "legacy_import_2026"
  | "csv_import"
  | "excel_import"
  | "json_import"
  | "admin_manual";

export type PhotoHistoryType = "ORIGINAL" | "USER_UPLOADED";

export type PhotoApprovalStatus = "APPROVED" | "PENDING" | "REJECTED" | "RESTORED";

export interface CadetProfileLink {
  id: string;
  userId: string;
  permanentUserId: string;
  cadetRecordId: string;
  cadetProfileId: string;
  cadetNumber: string;
  officialCadetNumber?: string;
  linkedAt: string;
  linkedBy: string;
  linkedByName: string;
  claimRequestId?: string;
  status: "ACTIVE" | "REVOKED";
  unlinkedAt?: string;
  unlinkedBy?: string;
  unlinkReason?: string;
}

export interface CadetPhotoHistoryEntry {
  id: string;
  cadetRecordId: string;
  cadetNumber: string;
  userId: string;
  previousPhotoUrl: string;
  previousPhotoRef: string;
  photoUrl: string;
  storageReference: string;
  photoType: PhotoHistoryType;
  uploadedAt: string;
  uploadedBy: string;
  uploadedByName: string;
  fileName: string;
  fileSize: number;
  imageType: string;
  approvalStatus: PhotoApprovalStatus;
  versionNumber: number;
  reviewNote?: string;
  reviewedBy?: string;
  reviewedByName?: string;
  reviewedAt?: string;
}

export interface UserSubmittedProfileUpdates {
  pending?: Record<string, string>;
  approved?: Record<string, string>;
  status: "NONE" | "PENDING" | "APPROVED" | "REJECTED";
  lastSubmittedAt?: string;
  lastReviewedAt?: string;
  reviewedBy?: string;
  reviewNote?: string;
}

export interface CentralCadetRecord {
  internalRecordId: string;
  cadetNumber: string;
  officialCadetNumber?: string;
  linkedProfileCadetNumber?: string;
  exCadetNumber: string;

  // Claim & Linking State (1-to-1 with User Account once Approved)
  claimStatus: CentralCadetClaimStatus;
  claimedByUserId: string | null;
  claimedByPermanentUserId: string | null;
  linkedCadetProfileId: string | null;
  claimedAt: string | null;
  claimApprovedBy: string | null;
  claimApprovedByName: string | null;

  // Personal Information (Null/empty when absent in source dataset — never fabricated)
  fullName: string;
  alternativeName: string;
  banglaName: string;
  fatherName: string;
  motherName: string;
  gender: string;
  dateOfBirth: string;
  allDatesOfBirth: string[];
  bloodGroup: string;
  mobileNumber: string;
  allMobileNumbers: string[];
  guardianContact: string;
  nidOrBirthCert: string;
  emailAddress: string;
  allEmails: string[];

  // BNCC Information
  batch: string;
  wing: string;
  rank: string;
  currentOrFormerStatus: string;
  isFormerCadet: boolean;
  platoonResponsibility: string;
  servicePeriod: string;
  previousDesignation: string;
  certificateInfo: string;
  additionalServiceRecords: string;

  // Educational & Address Information
  institution: string;
  division: string;
  district: string;
  upazila: string;
  fullAddress: string;
  departmentOrGroup: string;

  // Media & Documents (profilePhotoUrl / originalPhotoUrl remain immutable historical originals)
  profilePhotoUrl: string;
  originalPhotoUrl?: string;
  originalPhotoRef?: string;
  currentPhotoUrl?: string;
  currentPhotoRef?: string;
  photoVersion?: number;
  photoUpdatedAt?: string;
  photoUpdatedByUserId?: string;
  photoApprovalStatus?: PhotoApprovalStatus;
  existingProfileUrl: string;
  sourceFiles: string[];
  otherDocuments: string[];

  // Additional Notes & Provenance
  additionalNotes: string;
  nationality: string;
  dataSource: CentralDataSource;
  importBatchId: string;
  importedAt: string;
  importedBy: string;
  rawImportedFields: Record<string, string>;
  missingFields: string[];
  duplicateFlags: string[];
  userSubmittedUpdates?: UserSubmittedProfileUpdates;
  createdAt: string;
  updatedAt: string;
}

export interface MaskedCadetSearchResult {
  internalRecordId: string;
  cadetNumber: string;
  exCadetNumber: string;
  fullName: string;
  alternativeName: string;
  banglaName: string;
  batch: string;
  wing: string;
  rank: string;
  currentOrFormerStatus: string;
  isFormerCadet: boolean;
  institution: string;
  claimStatus: CentralCadetClaimStatus;
  maskedEmailHint: string | null;
  hasFatherName: boolean;
  hasMotherName: boolean;
  hasDateOfBirth: boolean;
  hasHistoricalEmail: boolean;
  verificationHintScore: "strong" | "partial" | "none" | "mismatch" | "not_checked";
  requiresManualReview: boolean;
  matchReason: string;
}

export interface ClaimVerificationDetails {
  fatherName?: string;
  motherName?: string;
  dateOfBirth?: string;
  batch?: string;
  exCadetNumber?: string;
  mobileHint?: string;
  verificationNote?: string;
  additionalInfoResponse?: string;
  submittedPhotoUrl?: string;
  submittedPhotoRef?: string;
  submittedPhotoFileName?: string;
}

export interface ClaimAccountSnapshot {
  permanentUserId?: string;
  email?: string;
  displayName?: string;
  createdAt?: string;
  lastLoginAt?: string;
  provider?: string;
  currentPhotoUrl?: string;
}

export interface CadetClaimRequest {
  id: string;
  cadetRecordId: string;
  cadetNumber: string;
  exCadetNumber?: string;
  targetFullName: string;
  targetBatch?: string;
  submittedUserId: string;
  submittedPermanentUserId?: string;
  submittedFullName: string;
  registeredEmail: string;
  claimType: "existing_cadet" | "ex_cadet";
  searchMethod: "cadet_number" | "ex_cadet_number" | "full_name";
  verificationDetails: ClaimVerificationDetails;
  accountSnapshot?: ClaimAccountSnapshot;
  selectedInitialPhotoSource?: "historical" | "submitted";
  serverMatchSummary?: {
    fatherMatched?: boolean | null;
    motherMatched?: boolean | null;
    dobMatched?: boolean | null;
    batchMatched?: boolean | null;
    exCadetMatched?: boolean | null;
    scoreLabel: "Strong Match" | "Partial Match" | "Mismatch" | "Needs Manual Check";
  };
  flags: string[];
  status: ClaimRequestStatus;
  infoRequestMessage?: string;
  adminNotes?: string;
  reviewedBy?: string;
  reviewedByName?: string;
  reviewedAt?: string;
  submittedAt: string;
  updatedAt: string;
  history: Array<{
    action: string;
    actor: string;
    note?: string;
    timestamp: string;
  }>;
}

export interface CadetImportConflict {
  rowIndex: number;
  cadetNumber: string;
  fullName: string;
  reason: string;
  existingRecordId?: string;
  actionTaken: "skipped" | "flagged" | "inserted";
}

export interface CadetImportLog {
  id: string;
  batchId: string;
  sourceType: CentralDataSource;
  fileName?: string;
  importedBy: string;
  importedByUid: string;
  importedAt: string;
  totalRows: number;
  insertedCount: number;
  conflictCount: number;
  skippedCount: number;
  backupId?: string;
  conflicts: CadetImportConflict[];
}

export interface CadetRecordHistoryEntry {
  id: string;
  cadetRecordId: string;
  cadetNumber: string;
  action:
    | "IMPORTED"
    | "ADMIN_EDITED"
    | "CLAIM_SUBMITTED"
    | "CLAIM_APPROVED"
    | "CLAIM_REJECTED"
    | "USER_UPDATE_SUBMITTED"
    | "USER_UPDATE_APPROVED"
    | "PHOTO_UPDATED"
    | "PHOTO_REVIEWED"
    | "PHOTO_RESTORED"
    | "CADET_NUMBER_CHANGED"
    | "ACCOUNT_UNLINKED";
  actorUid: string;
  actorName: string;
  source: string;
  details: string;
  changedFields?: Record<string, { before: any; after: any }>;
  timestamp: string;
}

export interface CadetNumberHistoryEntry {
  id: string;
  userId: string;
  permanentUserId: string;
  centralRecordId?: string;
  officialCadetNumber: string;
  previousProfileCadetNumber: string;
  newProfileCadetNumber: string;
  changeReason: string;
  changedBy: string;
  changedByUid: string;
  changedAt: string;
}

export interface ExistingAccountMatchResponse {
  alreadyLinked: boolean;
  hasPendingClaim: boolean;
  matches: MaskedCadetSearchResult[];
  ambiguousMultiple: boolean;
  matchBasis: string;
}

export interface CentralCadetBackup {
  id: string;
  createdAt: string;
  createdBy: string;
  reason: string;
  recordCount: number;
  snapshot: CentralCadetRecord[];
}

export interface CentralCadetOverviewStats {
  totalImportedRecords: number;
  currentCadets: number;
  formerCadets: number;
  unclaimedRecords: number;
  pendingClaimRecords: number;
  claimedRecords: number;
  pendingVerificationClaims: number;
  manualVerificationClaims: number;
  infoRequestedClaims: number;
  approvedClaims: number;
  rejectedClaims: number;
  duplicateAlertCount: number;
  recordsWithMissingFields: number;
  photoReplacementAlerts?: number;
  batches: string[];
}
