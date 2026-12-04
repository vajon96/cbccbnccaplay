export const LOCAL_CADET_SCHEMA_VERSION = "1.0.0";
export const LOCAL_CADET_STALE_THRESHOLD_MS = 24 * 60 * 60 * 1000;

export type LocalCadetVerificationStatus = "Verified" | "Pending" | "Revoked";

export interface LocalCadetRecord {
  id: string;
  cadetProfileId: string;
  publicVerificationId: string;
  cadetNumber: string;
  officialCadetNumber?: string;
  currentProfileCadetNumber?: string;
  exCadetNumber?: string;
  idCardNumber?: string;
  fullNameEnglish: string;
  fullNameBangla?: string;
  photoUrl?: string;
  publicPhotoApproved: boolean;
  wing: string;
  regiment: string;
  battalion: string;
  company: string;
  institution: string;
  platoon: string;
  currentRank: string;
  currentAppointment?: string;
  cadetStatus: string;
  isFormerCadet: boolean;
  verificationStatus: LocalCadetVerificationStatus;
  joiningDate?: string;
  endDate?: string;
  claimStatus?: "UNCLAIMED" | "PENDING_CLAIM" | "CLAIMED";
  updatedAt: string;
  sourceCollection?: "central_cadet_records" | "cadet_profiles" | "public_cadet_verifications" | "seed_registry" | "json_import";
}

export interface LocalCadetMetadata {
  schemaVersion: string;
  dataVersion: number;
  lastSyncedAt: string;
  lastSyncTrigger: "seed" | "firestore_sync" | "json_import" | "manual_refresh";
  recordCount: number;
  currentCadetCount: number;
  exCadetCount: number;
  revokedCount: number;
  checksum: string;
  sourceDatabase: string;
}

export interface LocalCadetDataset {
  metadata: LocalCadetMetadata;
  records: LocalCadetRecord[];
}

export interface SyncRecordChangeItem {
  id: string;
  cadetNumber: string;
  fullNameEnglish: string;
  status: "added" | "updated" | "unchanged" | "skipped_newer_local" | "failed";
  reason?: string;
}

export interface SyncRunSummary {
  syncId: string;
  startedAt: string;
  completedAt: string;
  trigger: "firestore_sync" | "json_import";
  actorUid: string;
  actorName: string;
  actorRole: string;
  totalProcessed: number;
  totalLocalRecords: number;
  addedCount: number;
  updatedCount: number;
  unchangedCount: number;
  skippedNewerCount: number;
  failedCount: number;
  backupFileName?: string;
  dataVersion: number;
  failedRecords: Array<{ id: string; cadetNumber?: string; reason: string }>;
  sampleChanges: SyncRecordChangeItem[];
}

export interface SyncHistoryEntry extends SyncRunSummary {
  schemaVersion: string;
}

export interface LocalSyncBackupInfo {
  fileName: string;
  createdAt: string;
  reason: string;
  recordCount: number;
  dataVersion: number;
}

export interface LocalSyncStatusResponse {
  metadata: LocalCadetMetadata;
  isOutdated: boolean;
  outdatedReason: string | null;
  history: SyncHistoryEntry[];
  backups: LocalSyncBackupInfo[];
  latestRun: SyncHistoryEntry | null;
}

export type SectorLogCategory =
  | "CADET_IDENTIFY"
  | "VERIFICATION_CHECK"
  | "SYNC_EVENT"
  | "EXPORT_IMPORT"
  | "ADMIN_ACTION";

export interface CadetSectorLogEntry {
  id: string;
  category: SectorLogCategory;
  type: string;
  details: string;
  cadetId?: string;
  cadetNumber?: string;
  cadetName?: string;
  actorUid: string;
  actorName: string;
  actorRole: string;
  source: "local_store" | "firestore" | "express_sync";
  severity: "info" | "warning" | "error";
  timestamp: string;
}
