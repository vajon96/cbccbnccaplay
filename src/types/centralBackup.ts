export type BackupTriggerType =
  | "initial_auto"
  | "scheduled_3day"
  | "manual_backup"
  | "incremental_sync"
  | "pre_restore_recovery"
  | "post_restore_snapshot";

export type BackupIntegrityStatus = "VERIFIED" | "WARNING" | "CORRUPTED" | "PENDING";

export type BackupStorageStatus = "HEALTHY" | "DEGRADED" | "EPHEMERAL" | "EMPTY";

export type FirebaseSyncMode = "live_synced" | "live_idle" | "backup_mode" | "syncing";

export type CentralBackupCollectionKey =
  | "centralRecords"
  | "cadetProfiles"
  | "userProfiles"
  | "users"
  | "serviceRecords"
  | "rankHistory"
  | "trainingRecords"
  | "attendance"
  | "certificates"
  | "achievements"
  | "documents"
  | "activities"
  | "numberHistory"
  | "profileLinks"
  | "photoHistory"
  | "claims"
  | "identityCorrectionRequests"
  | "profileCorrectionRequests"
  | "profileAuditLogs"
  | "applicants"
  | "admissions"
  | "offlineApplications"
  | "publicVerifications"
  | "certificateApplications"
  | "issuedCertificates"
  | "certificateTemplates"
  | "publicCertificateVerifications"
  | "certificateAuditLogs"
  | "importLogs"
  | "recordHistory"
  | "deletionAuditLogs"
  | "adminAuditLogs"
  | "deletedAccounts"
  | "cmsOrgSnapshots";

export type CentralBackupCollections = Record<
  CentralBackupCollectionKey,
  Array<Record<string, any>>
>;

export interface BackupSyncMetrics {
  newlyAddedCount: number;
  modifiedCount: number;
  deletedCount: number;
  unchangedCount: number;
  firebaseSyncTimestamp?: string;
  collectionsChecked?: string[];
  syncScope?: "server_full" | "incremental" | "full_reconcile" | "restore";
  warnings?: string[];
}

export interface CentralBackupSnapshot {
  schemaVersion: "cbcc-central-backup-v1";
  versionNumber: number;
  versionTag: string;
  backupType: BackupTriggerType;
  createdAt: string;
  createdByUid: string;
  createdByName: string;
  source: "server_scheduler" | "admin_manual" | "firebase_incremental_sync" | "restore_guard";
  checksum: string;
  totalRecords: number;
  collectionCounts: Record<string, number>;
  syncMetrics: BackupSyncMetrics;
  collections: CentralBackupCollections;
  orgConfig: Record<string, any>;
  certificateSerialCounter: number;
  note?: string;
}

export interface BackupManifestVersionEntry {
  versionNumber: number;
  versionTag: string;
  fileName: string;
  backupType: BackupTriggerType;
  createdAt: string;
  createdByUid: string;
  createdByName: string;
  checksum: string;
  integrityStatus: BackupIntegrityStatus;
  totalRecords: number;
  collectionCounts: Record<string, number>;
  newlyAddedCount: number;
  modifiedCount: number;
  deletedCount: number;
  sizeBytes: number;
  retained: boolean;
  note?: string;
}

export interface CentralBackupManifest {
  schemaVersion: "cbcc-central-backup-v1";
  currentVersionNumber: number;
  currentVersionTag: string;
  lastBackupAt: string | null;
  lastFullBackupAt: string | null;
  lastIncrementalSyncAt: string | null;
  nextScheduledBackupAt: string;
  scheduleIntervalHours: number;
  frequentHistoryRetentionDays: number;
  maxArchivedVersions: number;
  latestChecksum: string;
  latestIntegrityStatus: BackupIntegrityStatus;
  lastIntegrityCheckAt: string | null;
  latestTotalRecords: number;
  latestCollectionCounts: Record<string, number>;
  latestSyncStats: {
    newlySyncedCount: number;
    modifiedCount: number;
    deletedCount: number;
    lastSyncSource: string;
  };
  firebaseCollectionCursors: Record<string, string>;
  versions: BackupManifestVersionEntry[];
}

export interface BackupSyncActivityEntry {
  id: string;
  timestamp: string;
  action:
    | "INITIAL_AUTO_BACKUP"
    | "SCHEDULED_BACKUP"
    | "MANUAL_BACKUP"
    | "INCREMENTAL_SYNC"
    | "FULL_RECONCILE_SYNC"
    | "INTEGRITY_VERIFIED"
    | "INTEGRITY_FAILED"
    | "PRE_RESTORE_RECOVERY"
    | "BACKUP_RESTORED";
  actorUid: string;
  actorName: string;
  versionTag: string;
  newlySyncedCount: number;
  modifiedCount: number;
  deletedCount: number;
  totalRecords: number;
  status: "success" | "warning" | "error";
  details: string;
}

export interface BackupStatusResponse {
  manifest: CentralBackupManifest;
  storageStatus: BackupStorageStatus;
  storagePersistent: boolean;
  storageMode: string;
  htmlViewerAvailable: boolean;
  latestFileExists: boolean;
  recentLogs: BackupSyncActivityEntry[];
}

export interface IntegrityVerificationItem {
  target: string;
  versionTag?: string;
  expectedChecksum: string;
  actualChecksum: string;
  valid: boolean;
  recordCount: number;
  error?: string;
}

export interface IntegrityVerificationReport {
  checkedAt: string;
  overallStatus: BackupIntegrityStatus;
  verifiedCount: number;
  failedCount: number;
  missingCount: number;
  items: IntegrityVerificationItem[];
}

export interface RestoreCollectionDiffSummary {
  collection: CentralBackupCollectionKey;
  label: string;
  backupCount: number;
  currentCount: number;
  toAddCount: number;
  toUpdateCount: number;
  skippedNewerCount: number;
  unchangedCount: number;
  sampleAffectedNames: string[];
}

export interface RestorePreviewResponse {
  versionTag: string;
  createdAt: string;
  backupType: BackupTriggerType;
  checksum: string;
  integrityValid: boolean;
  totalBackupRecords: number;
  totalToAdd: number;
  totalToUpdate: number;
  totalSkippedNewer: number;
  totalUnchanged: number;
  collections: RestoreCollectionDiffSummary[];
  warnings: string[];
}

export interface RestoreExecutionResponse {
  success: boolean;
  restoredVersionTag: string;
  recoveryBackupTag: string;
  postRestoreSnapshotTag: string;
  appliedAddedCount: number;
  appliedUpdatedCount: number;
  skippedNewerCount: number;
  restoredCollections: string[];
  auditEntryId: string;
  manifest: CentralBackupManifest;
  message: string;
}

export interface IncrementalSyncPushResponse {
  success: boolean;
  changed: boolean;
  skippedDuplicate: boolean;
  versionTag: string;
  newlySyncedCount: number;
  modifiedCount: number;
  deletedCount: number;
  unchangedCount: number;
  totalRecords: number;
  manifest: CentralBackupManifest;
  warnings: string[];
}
