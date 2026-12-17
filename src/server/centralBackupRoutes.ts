import type express from "express";
import fs from "fs";
import path from "path";
import crypto from "crypto";
import type {
  BackupManifestVersionEntry,
  BackupStorageStatus,
  BackupSyncActivityEntry,
  BackupTriggerType,
  CentralBackupCollectionKey,
  CentralBackupCollections,
  CentralBackupManifest,
  CentralBackupSnapshot,
  IntegrityVerificationItem,
  IntegrityVerificationReport,
  RestoreCollectionDiffSummary,
  RestoreExecutionResponse,
  RestorePreviewResponse,
} from "../types/centralBackup";
import {
  BACKUP_COLLECTION_METADATA,
  generateCentralBackupHtmlViewer,
} from "./centralBackupHtmlGenerator";
import { syncBirthdayHtmlSnapshot } from "./birthdayHtmlStore";

const SCHEMA_VERSION = "cbcc-central-backup-v1" as const;
const SCHEDULE_INTERVAL_HOURS = 72; // Every 3 days
const SCHEDULE_INTERVAL_MS = SCHEDULE_INTERVAL_HOURS * 60 * 60 * 1000;
const FREQUENT_RETENTION_DAYS = 15;
const MAX_ARCHIVED_VERSIONS = 40;
const MAX_SYNC_LOGS = 200;

const FORBIDDEN_KEYS = new Set(["__proto__", "constructor", "prototype"]);

const ALLOWED_COLLECTION_KEYS: CentralBackupCollectionKey[] = BACKUP_COLLECTION_METADATA.map(
  (m) => m.key
);
const COLLECTION_KEY_SET = new Set<string>(ALLOWED_COLLECTION_KEYS);

export interface RegisterCentralBackupRoutesParams {
  app: express.Express;
  dataRootDir: string;
  storagePersistent: boolean;
  storageMode: string;
  requireAuth: (allowedRoles?: string[]) => express.RequestHandler;
  rateLimit: (windowMs: number, maxRequests: number) => express.RequestHandler;
  verifySameOriginMutation: (req: express.Request) => boolean;
  safeCleanText: (input: unknown, maxLen?: number) => string;
  fullAdminRoles: string[];
  adminRoleList: string[];
  readCentralStore: () => any;
  writeCentralStore: (store: any) => void;
  readCadetSystemStore: () => any;
  writeCadetSystemStore: (store: any) => void;
  readStoredApplicants: () => any[];
  writeStoredApplicants: (list: any[]) => void;
  readServerCmsStore: () => any;
  writeServerCmsStore: (store: any) => void;
  makeCadetSystemAuditEntry: (params: any) => any;
}

function hasUnsafeKeys(obj: unknown, depth = 0): boolean {
  if (!obj || typeof obj !== "object" || depth > 12) return false;
  if (Array.isArray(obj)) {
    return obj.some((item) => hasUnsafeKeys(item, depth + 1));
  }
  for (const key of Object.keys(obj as Record<string, unknown>)) {
    if (FORBIDDEN_KEYS.has(key)) return true;
    const val = (obj as Record<string, unknown>)[key];
    if (val && typeof val === "object" && hasUnsafeKeys(val, depth + 1)) return true;
  }
  return false;
}

function stripAuthSecrets(record: Record<string, any>): Record<string, any> {
  if (!record || typeof record !== "object") return {};
  const clone: Record<string, any> = { ...record };
  delete clone.password;
  delete clone.passwordHash;
  delete clone.plainPassword;
  return clone;
}

function emptyCollections(): CentralBackupCollections {
  return {
    centralRecords: [],
    cadetProfiles: [],
    userProfiles: [],
    users: [],
    serviceRecords: [],
    rankHistory: [],
    trainingRecords: [],
    attendance: [],
    certificates: [],
    achievements: [],
    documents: [],
    activities: [],
    numberHistory: [],
    profileLinks: [],
    photoHistory: [],
    claims: [],
    identityCorrectionRequests: [],
    profileCorrectionRequests: [],
    profileAuditLogs: [],
    applicants: [],
    admissions: [],
    offlineApplications: [],
    publicVerifications: [],
    certificateApplications: [],
    issuedCertificates: [],
    certificateTemplates: [],
    publicCertificateVerifications: [],
    certificateAuditLogs: [],
    importLogs: [],
    recordHistory: [],
    deletionAuditLogs: [],
    adminAuditLogs: [],
    deletedAccounts: [],
    cmsOrgSnapshots: [],
  };
}

function computeCanonicalSha256(payload: {
  schemaVersion: string;
  collections: CentralBackupCollections;
  orgConfig: Record<string, any>;
  certificateSerialCounter: number;
}): string {
  const serialized = JSON.stringify({
    schemaVersion: payload.schemaVersion,
    collections: payload.collections,
    orgConfig: payload.orgConfig || {},
    certificateSerialCounter: Number(payload.certificateSerialCounter || 1000),
  });
  return crypto.createHash("sha256").update(serialized, "utf8").digest("hex");
}

function parseTimestampMs(raw: unknown): number {
  if (!raw) return 0;
  if (typeof raw === "number" && Number.isFinite(raw)) {
    return raw > 1e12 ? raw : raw * 1000;
  }
  if (typeof raw === "object" && raw !== null) {
    const obj = raw as Record<string, any>;
    if (typeof obj.seconds === "number") return obj.seconds * 1000;
    if (typeof obj._seconds === "number") return obj._seconds * 1000;
  }
  if (typeof raw === "string") {
    const parsed = Date.parse(raw.trim());
    return Number.isNaN(parsed) ? 0 : parsed;
  }
  return 0;
}

function getRecordTimestampMs(rec: Record<string, any>): number {
  return Math.max(
    parseTimestampMs(rec?.updatedAt),
    parseTimestampMs(rec?.updatedAtIso),
    parseTimestampMs(rec?.lastUpdated),
    parseTimestampMs(rec?.reviewedAt),
    parseTimestampMs(rec?.issuedAt),
    parseTimestampMs(rec?.uploadedAt),
    parseTimestampMs(rec?.changedAt),
    parseTimestampMs(rec?.linkedAt),
    parseTimestampMs(rec?.timestamp),
    parseTimestampMs(rec?.createdAt),
    parseTimestampMs(rec?.createdAtIso)
  );
}

function getRecordStableId(colKey: CentralBackupCollectionKey, rec: Record<string, any>): string {
  if (!rec || typeof rec !== "object") return "";
  switch (colKey) {
    case "centralRecords":
      return String(rec.internalRecordId || rec.id || rec.cadetNumber || "").trim();
    case "users":
    case "userProfiles":
      return String(rec.uid || rec.id || rec.permanentUserId || "").trim();
    case "cadetProfiles":
      return String(rec.userId || rec.id || rec.cadetProfileId || "").trim();
    case "applicants":
      return String(rec.id || rec.registrationNumber || "").trim();
    case "admissions":
      return String(rec.id || rec.applicantId || "").trim();
    case "offlineApplications":
      return String(rec.id || rec.applicationNumber || "").trim();
    case "issuedCertificates":
      return String(rec.certificateId || rec.id || rec.serialNumber || "").trim();
    case "publicCertificateVerifications":
      return String(rec.id || rec.certificateId || rec.serialNumber || "").trim();
    case "deletedAccounts":
      return String(
        rec.deletionRefId || rec.id || rec.targetRecordId || rec.centralRecordId || rec.userId || ""
      ).trim();
    case "cmsOrgSnapshots":
      return String(rec.snapshotKey || rec.id || "").trim();
    default:
      return String(
        rec.id ||
          rec.requestId ||
          rec.deletionRefId ||
          rec.cadetProfileId ||
          rec.certificateId ||
          ""
      ).trim();
  }
}

function getRecordDisplayLabel(rec: Record<string, any>, fallbackId: string): string {
  return String(
    rec.fullName ||
      rec.fullNameEnglish ||
      rec.displayName ||
      rec.cadetNameEnglish ||
      rec.cadetName ||
      rec.targetFullName ||
      rec.submittedFullName ||
      rec.name ||
      rec.cadetNumber ||
      rec.serialNumber ||
      rec.title ||
      fallbackId
  ).trim();
}

function computeCollectionCounts(collections: CentralBackupCollections): {
  counts: Record<string, number>;
  totalRecords: number;
} {
  const counts: Record<string, number> = {};
  let totalRecords = 0;
  for (const key of ALLOWED_COLLECTION_KEYS) {
    const arr = Array.isArray(collections[key]) ? collections[key] : [];
    counts[key] = arr.length;
    totalRecords += arr.length;
  }
  return { counts, totalRecords };
}

function formatVersionTag(num: number): string {
  return `backup-${String(Math.max(1, num)).padStart(3, "0")}`;
}

function atomicWriteUtf8(targetPath: string, content: string): void {
  const dir = path.dirname(targetPath);
  fs.mkdirSync(dir, { recursive: true });
  const tempPath = `${targetPath}.tmp-${process.pid}-${Date.now()}-${crypto
    .randomBytes(3)
    .toString("hex")}`;
  fs.writeFileSync(tempPath, content, "utf8");
  fs.renameSync(tempPath, targetPath);
}

export function registerCentralBackupRoutes(params: RegisterCentralBackupRoutesParams) {
  const {
    app,
    dataRootDir,
    storagePersistent,
    storageMode,
    requireAuth,
    rateLimit,
    verifySameOriginMutation,
    safeCleanText,
    fullAdminRoles,
    adminRoleList,
    readCentralStore,
    writeCentralStore,
    readCadetSystemStore,
    writeCadetSystemStore,
    readStoredApplicants,
    writeStoredApplicants,
    readServerCmsStore,
    writeServerCmsStore,
    makeCadetSystemAuditEntry,
  } = params;

  const BACKUP_ROOT_DIR = path.join(dataRootDir, "database-backups");
  const VERSIONS_DIR = path.join(BACKUP_ROOT_DIR, "versions");
  const LATEST_FILE = path.join(BACKUP_ROOT_DIR, "latest.json");
  const MANIFEST_FILE = path.join(BACKUP_ROOT_DIR, "manifest.json");
  const HTML_VIEWER_FILE = path.join(BACKUP_ROOT_DIR, "index.html");
  const SYNC_LOGS_FILE = path.join(BACKUP_ROOT_DIR, "sync-logs.json");
  const CERT_STORE_FILE = path.join(dataRootDir, "certificates-store.json");
  const DELETED_ACCOUNTS_FILE = path.join(dataRootDir, "deleted-accounts.json");

  let backupOperationLock = false;

  function ensureBackupDirs(): void {
    fs.mkdirSync(BACKUP_ROOT_DIR, { recursive: true });
    fs.mkdirSync(VERSIONS_DIR, { recursive: true });
  }

  function resolveSafeVersionPath(versionTag: string): string | null {
    const clean = String(versionTag || "").trim();
    if (!/^backup-\d{3,6}$/.test(clean)) return null;
    const versionsRoot = path.resolve(VERSIONS_DIR);
    const candidate = path.resolve(VERSIONS_DIR, `${clean}.json`);
    if (!candidate.startsWith(versionsRoot + path.sep)) return null;
    return candidate;
  }

  function readCertificateStoreRaw(): Record<string, any> {
    try {
      if (!fs.existsSync(CERT_STORE_FILE)) return {};
      const parsed = JSON.parse(fs.readFileSync(CERT_STORE_FILE, "utf8"));
      return parsed && typeof parsed === "object" ? parsed : {};
    } catch {
      return {};
    }
  }

  function writeCertificateStoreRaw(store: Record<string, any>): void {
    fs.mkdirSync(path.dirname(CERT_STORE_FILE), { recursive: true });
    atomicWriteUtf8(CERT_STORE_FILE, JSON.stringify(store, null, 2));
  }

  function readDeletedAccountsRaw(): any[] {
    try {
      if (!fs.existsSync(DELETED_ACCOUNTS_FILE)) return [];
      const parsed = JSON.parse(fs.readFileSync(DELETED_ACCOUNTS_FILE, "utf8"));
      return Array.isArray(parsed) ? parsed : [];
    } catch {
      return [];
    }
  }

  function readSyncLogs(): BackupSyncActivityEntry[] {
    try {
      if (!fs.existsSync(SYNC_LOGS_FILE)) return [];
      const parsed = JSON.parse(fs.readFileSync(SYNC_LOGS_FILE, "utf8"));
      return Array.isArray(parsed) ? parsed : [];
    } catch {
      return [];
    }
  }

  function appendSyncLog(entry: BackupSyncActivityEntry): void {
    ensureBackupDirs();
    const logs = readSyncLogs();
    logs.unshift(entry);
    atomicWriteUtf8(SYNC_LOGS_FILE, JSON.stringify(logs.slice(0, MAX_SYNC_LOGS), null, 2));
  }

  function readSnapshotFileVerified(filePath: string): {
    snapshot: CentralBackupSnapshot | null;
    valid: boolean;
    actualChecksum: string;
    error?: string;
  } {
    try {
      if (!fs.existsSync(filePath)) {
        return { snapshot: null, valid: false, actualChecksum: "", error: "Snapshot file missing" };
      }
      const raw = fs.readFileSync(filePath, "utf8");
      const parsed = JSON.parse(raw) as CentralBackupSnapshot;
      if (
        !parsed ||
        typeof parsed !== "object" ||
        !parsed.collections ||
        typeof parsed.collections !== "object"
      ) {
        return {
          snapshot: null,
          valid: false,
          actualChecksum: "",
          error: "Malformed snapshot structure",
        };
      }
      const actualChecksum = computeCanonicalSha256({
        schemaVersion: parsed.schemaVersion || SCHEMA_VERSION,
        collections: parsed.collections,
        orgConfig: parsed.orgConfig || {},
        certificateSerialCounter: Number(parsed.certificateSerialCounter || 1000),
      });
      const valid = Boolean(parsed.checksum && actualChecksum === parsed.checksum);
      return {
        snapshot: parsed,
        valid,
        actualChecksum,
        ...(valid ? {} : { error: "SHA-256 checksum mismatch" }),
      };
    } catch (err: any) {
      return {
        snapshot: null,
        valid: false,
        actualChecksum: "",
        error: err?.message || "Failed to read snapshot JSON",
      };
    }
  }

  function buildDefaultManifest(): CentralBackupManifest {
    const nextIso = new Date(Date.now() + SCHEDULE_INTERVAL_MS).toISOString();
    return {
      schemaVersion: SCHEMA_VERSION,
      currentVersionNumber: 0,
      currentVersionTag: "",
      lastBackupAt: null,
      lastFullBackupAt: null,
      lastIncrementalSyncAt: null,
      nextScheduledBackupAt: nextIso,
      scheduleIntervalHours: SCHEDULE_INTERVAL_HOURS,
      frequentHistoryRetentionDays: FREQUENT_RETENTION_DAYS,
      maxArchivedVersions: MAX_ARCHIVED_VERSIONS,
      latestChecksum: "",
      latestIntegrityStatus: "PENDING",
      lastIntegrityCheckAt: null,
      latestTotalRecords: 0,
      latestCollectionCounts: {},
      latestSyncStats: {
        newlySyncedCount: 0,
        modifiedCount: 0,
        deletedCount: 0,
        lastSyncSource: "none",
      },
      firebaseCollectionCursors: {},
      versions: [],
    };
  }

  function readManifest(): CentralBackupManifest {
    try {
      if (!fs.existsSync(MANIFEST_FILE)) return buildDefaultManifest();
      const parsed = JSON.parse(fs.readFileSync(MANIFEST_FILE, "utf8"));
      if (!parsed || typeof parsed !== "object") return buildDefaultManifest();
      return {
        ...buildDefaultManifest(),
        ...parsed,
        firebaseCollectionCursors:
          parsed.firebaseCollectionCursors && typeof parsed.firebaseCollectionCursors === "object"
            ? parsed.firebaseCollectionCursors
            : {},
        versions: Array.isArray(parsed.versions) ? parsed.versions : [],
      };
    } catch {
      return buildDefaultManifest();
    }
  }

  function writeManifest(manifest: CentralBackupManifest): void {
    ensureBackupDirs();
    atomicWriteUtf8(MANIFEST_FILE, JSON.stringify(manifest, null, 2));
  }

  function mergeCollectionsPreferNewer(
    baseList: Array<Record<string, any>>,
    existingSnapshotList: Array<Record<string, any>>,
    colKey: CentralBackupCollectionKey,
    deletedSet: Set<string>
  ): Array<Record<string, any>> {
    const byId = new Map<string, Record<string, any>>();
    for (const item of existingSnapshotList) {
      if (!item || typeof item !== "object") continue;
      const id = getRecordStableId(colKey, item);
      if (!id || deletedSet.has(id)) continue;
      byId.set(id, stripAuthSecrets(item));
    }
    for (const item of baseList) {
      if (!item || typeof item !== "object") continue;
      const id = getRecordStableId(colKey, item);
      if (!id || deletedSet.has(id)) continue;
      const clean = stripAuthSecrets(item);
      const prev = byId.get(id);
      if (!prev) {
        byId.set(id, clean);
      } else {
        const prevTs = getRecordTimestampMs(prev);
        const curTs = getRecordTimestampMs(clean);
        if (curTs >= prevTs) {
          byId.set(id, { ...prev, ...clean });
        }
      }
    }
    return Array.from(byId.values());
  }

  function collectLiveAuthorizedDatabase(existingLatest?: CentralBackupSnapshot | null): {
    collections: CentralBackupCollections;
    orgConfig: Record<string, any>;
    certificateSerialCounter: number;
  } {
    const central = readCentralStore() || {};
    const sys = readCadetSystemStore() || {};
    const applicants = Array.isArray(readStoredApplicants()) ? readStoredApplicants() : [];
    const cert = readCertificateStoreRaw();
    const deletedAccounts = readDeletedAccountsRaw();
    const cms = readServerCmsStore() || {};

    const deletedIds = new Set<string>();
    for (const entry of deletedAccounts) {
      if (entry?.centralRecordId) deletedIds.add(String(entry.centralRecordId));
      if (entry?.targetRecordId) deletedIds.add(String(entry.targetRecordId));
      if (entry?.userId) deletedIds.add(String(entry.userId));
    }

    const prevCols = existingLatest?.collections || emptyCollections();
    const collections = emptyCollections();

    // Server-authoritative / live-mirrored stores (never omitting fields)
    collections.centralRecords = (Array.isArray(central.records) ? central.records : []).map(
      (r: any) => ({ ...r })
    );
    collections.claims = (Array.isArray(central.claims) ? central.claims : []).map((r: any) => ({
      ...r,
    }));
    collections.profileLinks = (Array.isArray(central.profileLinks)
      ? central.profileLinks
      : []
    ).map((r: any) => ({ ...r }));
    collections.photoHistory = (Array.isArray(central.photoHistory)
      ? central.photoHistory
      : []
    ).map((r: any) => ({ ...r }));
    collections.importLogs = (Array.isArray(central.importLogs) ? central.importLogs : []).map(
      (r: any) => ({ ...r })
    );
    collections.recordHistory = (Array.isArray(central.history) ? central.history : []).map(
      (r: any) => ({ ...r })
    );

    collections.users = mergeCollectionsPreferNewer(
      Array.isArray(sys.users) ? sys.users : [],
      prevCols.users || [],
      "users",
      deletedIds
    );
    collections.userProfiles = mergeCollectionsPreferNewer(
      Array.isArray(sys.userProfiles) ? sys.userProfiles : [],
      prevCols.userProfiles || [],
      "userProfiles",
      deletedIds
    );
    collections.cadetProfiles = mergeCollectionsPreferNewer(
      Array.isArray(sys.cadetProfiles) ? sys.cadetProfiles : [],
      prevCols.cadetProfiles || [],
      "cadetProfiles",
      deletedIds
    );

    collections.serviceRecords = mergeCollectionsPreferNewer(
      Array.isArray(sys.serviceRecords) ? sys.serviceRecords : [],
      prevCols.serviceRecords || [],
      "serviceRecords",
      deletedIds
    );
    collections.rankHistory = mergeCollectionsPreferNewer(
      Array.isArray(sys.rankHistory) ? sys.rankHistory : [],
      prevCols.rankHistory || [],
      "rankHistory",
      deletedIds
    );
    collections.trainingRecords = mergeCollectionsPreferNewer(
      Array.isArray(sys.trainingRecords) ? sys.trainingRecords : [],
      prevCols.trainingRecords || [],
      "trainingRecords",
      deletedIds
    );
    collections.attendance = mergeCollectionsPreferNewer(
      Array.isArray(sys.attendance) ? sys.attendance : [],
      prevCols.attendance || [],
      "attendance",
      deletedIds
    );
    collections.certificates = mergeCollectionsPreferNewer(
      Array.isArray(sys.certificates) ? sys.certificates : [],
      prevCols.certificates || [],
      "certificates",
      deletedIds
    );
    collections.achievements = mergeCollectionsPreferNewer(
      Array.isArray(sys.achievements) ? sys.achievements : [],
      prevCols.achievements || [],
      "achievements",
      deletedIds
    );
    collections.documents = mergeCollectionsPreferNewer(
      Array.isArray(sys.documents) ? sys.documents : [],
      prevCols.documents || [],
      "documents",
      deletedIds
    );
    collections.activities = mergeCollectionsPreferNewer(
      Array.isArray(sys.activities) ? sys.activities : [],
      prevCols.activities || [],
      "activities",
      deletedIds
    );
    collections.numberHistory = mergeCollectionsPreferNewer(
      Array.isArray(sys.numberHistory) ? sys.numberHistory : [],
      prevCols.numberHistory || [],
      "numberHistory",
      deletedIds
    );
    collections.identityCorrectionRequests = mergeCollectionsPreferNewer(
      Array.isArray(sys.identityCorrectionRequests) ? sys.identityCorrectionRequests : [],
      prevCols.identityCorrectionRequests || [],
      "identityCorrectionRequests",
      deletedIds
    );
    collections.profileCorrectionRequests = mergeCollectionsPreferNewer(
      Array.isArray(sys.profileCorrectionRequests) ? sys.profileCorrectionRequests : [],
      prevCols.profileCorrectionRequests || [],
      "profileCorrectionRequests",
      deletedIds
    );
    collections.profileAuditLogs = mergeCollectionsPreferNewer(
      Array.isArray(sys.profileAuditLogs) ? sys.profileAuditLogs : [],
      prevCols.profileAuditLogs || [],
      "profileAuditLogs",
      deletedIds
    );
    collections.deletionAuditLogs = mergeCollectionsPreferNewer(
      Array.isArray(sys.deletionAuditLogs) ? sys.deletionAuditLogs : [],
      prevCols.deletionAuditLogs || [],
      "deletionAuditLogs",
      deletedIds
    );
    collections.adminAuditLogs = mergeCollectionsPreferNewer(
      Array.isArray(sys.auditLogs) ? sys.auditLogs : [],
      prevCols.adminAuditLogs || [],
      "adminAuditLogs",
      deletedIds
    );

    collections.applicants = mergeCollectionsPreferNewer(
      applicants,
      prevCols.applicants || [],
      "applicants",
      deletedIds
    );

    // Collections primarily originated in Firestore & preserved across full server snapshots
    collections.admissions = Array.isArray(prevCols.admissions)
      ? prevCols.admissions.map((r) => stripAuthSecrets(r))
      : [];
    collections.offlineApplications = Array.isArray(prevCols.offlineApplications)
      ? prevCols.offlineApplications.map((r) => stripAuthSecrets(r))
      : [];
    collections.publicVerifications = Array.isArray(prevCols.publicVerifications)
      ? prevCols.publicVerifications.map((r) => stripAuthSecrets(r))
      : [];

    collections.certificateApplications = mergeCollectionsPreferNewer(
      Array.isArray(cert.applications) ? cert.applications : [],
      prevCols.certificateApplications || [],
      "certificateApplications",
      deletedIds
    );
    collections.issuedCertificates = mergeCollectionsPreferNewer(
      Array.isArray(cert.issuedCertificates) ? cert.issuedCertificates : [],
      prevCols.issuedCertificates || [],
      "issuedCertificates",
      deletedIds
    );
    collections.certificateTemplates = mergeCollectionsPreferNewer(
      Array.isArray(cert.templates) ? cert.templates : [],
      prevCols.certificateTemplates || [],
      "certificateTemplates",
      deletedIds
    );
    collections.publicCertificateVerifications = mergeCollectionsPreferNewer(
      Array.isArray(cert.publicVerifications) ? cert.publicVerifications : [],
      prevCols.publicCertificateVerifications || [],
      "publicCertificateVerifications",
      deletedIds
    );
    collections.certificateAuditLogs = mergeCollectionsPreferNewer(
      Array.isArray(cert.auditLogs) ? cert.auditLogs : [],
      prevCols.certificateAuditLogs || [],
      "certificateAuditLogs",
      deletedIds
    );

    collections.deletedAccounts = deletedAccounts.map((r: any) => ({ ...r }));

    const cmsItems: Array<Record<string, any>> = [];
    if (cms.settings && typeof cms.settings === "object") {
      cmsItems.push({ snapshotKey: "cms_settings", ...cms.settings });
    }
    if (cms.commander && typeof cms.commander === "object") {
      cmsItems.push({ snapshotKey: "cms_commander", ...cms.commander });
    }
    if (Array.isArray(cms.cadets)) {
      cms.cadets.forEach((c: any, idx: number) =>
        cmsItems.push({ snapshotKey: `cms_cadet_${c?.id || idx}`, ...c })
      );
    }
    if (Array.isArray(cms.incharges)) {
      cms.incharges.forEach((c: any, idx: number) =>
        cmsItems.push({ snapshotKey: `cms_incharge_${c?.id || idx}`, ...c })
      );
    }
    collections.cmsOrgSnapshots = cmsItems;

    return {
      collections,
      orgConfig: sys.orgConfig && typeof sys.orgConfig === "object" ? { ...sys.orgConfig } : {},
      certificateSerialCounter: Number(cert.serialCounter || 1000),
    };
  }

  function applyRetentionPolicy(versions: BackupManifestVersionEntry[]): BackupManifestVersionEntry[] {
    const now = Date.now();
    const frequentCutoff = now - FREQUENT_RETENTION_DAYS * 24 * 60 * 60 * 1000;
    const recoveryCutoff = now - 30 * 24 * 60 * 60 * 1000;

    // Sort newest first
    const sorted = [...versions].sort((a, b) => b.versionNumber - a.versionNumber);
    const keepTags = new Set<string>();

    // Always retain the latest 5 snapshots
    sorted.slice(0, 5).forEach((v) => keepTags.add(v.versionTag));

    // Retain all versions created within the 15-day frequent window
    for (const v of sorted) {
      const ts = Date.parse(v.createdAt);
      if (!Number.isNaN(ts) && ts >= frequentCutoff) {
        keepTags.add(v.versionTag);
      } else if (v.backupType === "pre_restore_recovery" && !Number.isNaN(ts) && ts >= recoveryCutoff) {
        keepTags.add(v.versionTag);
      }
    }

    // Also keep at most MAX_ARCHIVED_VERSIONS total, sampling older full backups
    let olderBucketCount = 0;
    for (const v of sorted) {
      if (keepTags.has(v.versionTag)) continue;
      if (
        keepTags.size + olderBucketCount < MAX_ARCHIVED_VERSIONS &&
        (v.backupType === "scheduled_3day" ||
          v.backupType === "manual_backup" ||
          v.backupType === "initial_auto")
      ) {
        keepTags.add(v.versionTag);
        olderBucketCount++;
      }
    }

    const updated: BackupManifestVersionEntry[] = [];
    for (const v of sorted) {
      const shouldKeep = keepTags.has(v.versionTag);
      if (!shouldKeep && v.retained) {
        const versionPath = resolveSafeVersionPath(v.versionTag);
        if (versionPath && fs.existsSync(versionPath)) {
          try {
            fs.unlinkSync(versionPath);
          } catch {
            // Non-blocking cleanup
          }
        }
      }
      if (shouldKeep) {
        updated.push({ ...v, retained: true });
      }
    }
    return updated;
  }

  function diffCollectionsMetrics(
    prevCols: CentralBackupCollections | undefined,
    nextCols: CentralBackupCollections
  ): { newlyAddedCount: number; modifiedCount: number; deletedCount: number; unchangedCount: number } {
    if (!prevCols) {
      const { totalRecords } = computeCollectionCounts(nextCols);
      return {
        newlyAddedCount: totalRecords,
        modifiedCount: 0,
        deletedCount: 0,
        unchangedCount: 0,
      };
    }
    let newlyAddedCount = 0;
    let modifiedCount = 0;
    let deletedCount = 0;
    let unchangedCount = 0;

    for (const colKey of ALLOWED_COLLECTION_KEYS) {
      const prevArr = Array.isArray(prevCols[colKey]) ? prevCols[colKey] : [];
      const nextArr = Array.isArray(nextCols[colKey]) ? nextCols[colKey] : [];
      const prevMap = new Map<string, string>();
      for (const p of prevArr) {
        const id = getRecordStableId(colKey, p);
        if (id) prevMap.set(id, JSON.stringify(p));
      }
      const seen = new Set<string>();
      for (const n of nextArr) {
        const id = getRecordStableId(colKey, n);
        if (!id) continue;
        seen.add(id);
        const prevSerialized = prevMap.get(id);
        if (prevSerialized === undefined) {
          newlyAddedCount++;
        } else if (prevSerialized !== JSON.stringify(n)) {
          modifiedCount++;
        } else {
          unchangedCount++;
        }
      }
      for (const id of prevMap.keys()) {
        if (!seen.has(id)) deletedCount++;
      }
    }

    return { newlyAddedCount, modifiedCount, deletedCount, unchangedCount };
  }

  function commitBackupSnapshot(input: {
    backupType: BackupTriggerType;
    actorUid: string;
    actorName: string;
    source: CentralBackupSnapshot["source"];
    collections: CentralBackupCollections;
    orgConfig: Record<string, any>;
    certificateSerialCounter: number;
    syncMetrics?: CentralBackupSnapshot["syncMetrics"];
    firebaseCollectionCursors?: Record<string, string>;
    note?: string;
  }): { snapshot: CentralBackupSnapshot; manifest: CentralBackupManifest; entry: BackupManifestVersionEntry } {
    ensureBackupDirs();
    const manifest = readManifest();
    const existingLatestRead = fs.existsSync(LATEST_FILE)
      ? readSnapshotFileVerified(LATEST_FILE).snapshot
      : null;

    const nextVersionNumber = (manifest.currentVersionNumber || 0) + 1;
    const versionTag = formatVersionTag(nextVersionNumber);
    const nowIso = new Date().toISOString();
    const { counts, totalRecords } = computeCollectionCounts(input.collections);

    const checksum = computeCanonicalSha256({
      schemaVersion: SCHEMA_VERSION,
      collections: input.collections,
      orgConfig: input.orgConfig,
      certificateSerialCounter: input.certificateSerialCounter,
    });

    const computedDiff = diffCollectionsMetrics(existingLatestRead?.collections, input.collections);
    const syncMetrics = input.syncMetrics || {
      newlyAddedCount: computedDiff.newlyAddedCount,
      modifiedCount: computedDiff.modifiedCount,
      deletedCount: computedDiff.deletedCount,
      unchangedCount: computedDiff.unchangedCount,
      syncScope: "server_full",
    };

    const snapshot: CentralBackupSnapshot = {
      schemaVersion: SCHEMA_VERSION,
      versionNumber: nextVersionNumber,
      versionTag,
      backupType: input.backupType,
      createdAt: nowIso,
      createdByUid: input.actorUid,
      createdByName: input.actorName,
      source: input.source,
      checksum,
      totalRecords,
      collectionCounts: counts,
      syncMetrics,
      collections: input.collections,
      orgConfig: input.orgConfig,
      certificateSerialCounter: input.certificateSerialCounter,
      ...(input.note ? { note: input.note } : {}),
    };

    const serializedSnapshot = JSON.stringify(snapshot, null, 2);
    const versionPath = path.join(VERSIONS_DIR, `${versionTag}.json`);

    // Step 1: Write versioned snapshot atomically
    atomicWriteUtf8(versionPath, serializedSnapshot);

    // Step 2: Verify integrity of written version file before replacing latest.json or index.html
    const verified = readSnapshotFileVerified(versionPath);
    if (!verified.valid || !verified.snapshot) {
      try {
        if (fs.existsSync(versionPath)) fs.unlinkSync(versionPath);
      } catch {
        // ignore cleanup error
      }
      throw new Error(`Backup integrity check failed before commit: ${verified.error || "Unknown"}`);
    }

    const sizeBytes = Buffer.byteLength(serializedSnapshot, "utf8");

    // Step 3: Atomically promote to latest.json and index.html
    atomicWriteUtf8(LATEST_FILE, serializedSnapshot);
    const viewerHtml = generateCentralBackupHtmlViewer(snapshot);
    atomicWriteUtf8(HTML_VIEWER_FILE, viewerHtml);

    // Step 4: Automatically convert Central Database / Firebase snapshot into public non-PII Birthday Card HTML
    try {
      syncBirthdayHtmlSnapshot(dataRootDir, {
        centralRecords: snapshot.collections.centralRecords,
        cadetProfiles: snapshot.collections.cadetProfiles,
        userProfiles: snapshot.collections.userProfiles,
        users: snapshot.collections.users,
        deletedAccounts: readDeletedAccountsRaw(),
        source: input.source,
        versionTag,
      });
    } catch (err) {
      console.warn("[CENTRAL BACKUP -> BIRTHDAY HTML]", err);
    }

    const versionEntry: BackupManifestVersionEntry = {
      versionNumber: nextVersionNumber,
      versionTag,
      fileName: `versions/${versionTag}.json`,
      backupType: input.backupType,
      createdAt: nowIso,
      createdByUid: input.actorUid,
      createdByName: input.actorName,
      checksum,
      integrityStatus: "VERIFIED",
      totalRecords,
      collectionCounts: counts,
      newlyAddedCount: syncMetrics.newlyAddedCount,
      modifiedCount: syncMetrics.modifiedCount,
      deletedCount: syncMetrics.deletedCount,
      sizeBytes,
      retained: true,
      ...(input.note ? { note: input.note } : {}),
    };

    const isFullBackup =
      input.backupType === "initial_auto" ||
      input.backupType === "scheduled_3day" ||
      input.backupType === "manual_backup";

    const nextVersions = applyRetentionPolicy([versionEntry, ...(manifest.versions || [])]);

    const nextScheduledIso = isFullBackup
      ? new Date(Date.now() + SCHEDULE_INTERVAL_MS).toISOString()
      : manifest.nextScheduledBackupAt || new Date(Date.now() + SCHEDULE_INTERVAL_MS).toISOString();

    const nextManifest: CentralBackupManifest = {
      ...manifest,
      schemaVersion: SCHEMA_VERSION,
      currentVersionNumber: nextVersionNumber,
      currentVersionTag: versionTag,
      lastBackupAt: nowIso,
      lastFullBackupAt: isFullBackup ? nowIso : manifest.lastFullBackupAt,
      lastIncrementalSyncAt:
        input.backupType === "incremental_sync" ? nowIso : manifest.lastIncrementalSyncAt,
      nextScheduledBackupAt: nextScheduledIso,
      scheduleIntervalHours: SCHEDULE_INTERVAL_HOURS,
      frequentHistoryRetentionDays: FREQUENT_RETENTION_DAYS,
      maxArchivedVersions: MAX_ARCHIVED_VERSIONS,
      latestChecksum: checksum,
      latestIntegrityStatus: "VERIFIED",
      lastIntegrityCheckAt: nowIso,
      latestTotalRecords: totalRecords,
      latestCollectionCounts: counts,
      latestSyncStats: {
        newlySyncedCount: syncMetrics.newlyAddedCount,
        modifiedCount: syncMetrics.modifiedCount,
        deletedCount: syncMetrics.deletedCount,
        lastSyncSource: input.source,
      },
      firebaseCollectionCursors: input.firebaseCollectionCursors || manifest.firebaseCollectionCursors || {},
      versions: nextVersions,
    };

    writeManifest(nextManifest);

    const actionMap: Record<BackupTriggerType, BackupSyncActivityEntry["action"]> = {
      initial_auto: "INITIAL_AUTO_BACKUP",
      scheduled_3day: "SCHEDULED_BACKUP",
      manual_backup: "MANUAL_BACKUP",
      incremental_sync:
        syncMetrics.syncScope === "full_reconcile" ? "FULL_RECONCILE_SYNC" : "INCREMENTAL_SYNC",
      pre_restore_recovery: "PRE_RESTORE_RECOVERY",
      post_restore_snapshot: "BACKUP_RESTORED",
    };

    appendSyncLog({
      id: `blog_${Date.now()}_${crypto.randomBytes(3).toString("hex")}`,
      timestamp: nowIso,
      action: actionMap[input.backupType] || "MANUAL_BACKUP",
      actorUid: input.actorUid,
      actorName: input.actorName,
      versionTag,
      newlySyncedCount: syncMetrics.newlyAddedCount,
      modifiedCount: syncMetrics.modifiedCount,
      deletedCount: syncMetrics.deletedCount,
      totalRecords,
      status: "success",
      details: `${versionTag} committed & SHA-256 verified (${totalRecords} total records; +${syncMetrics.newlyAddedCount} new, ~${syncMetrics.modifiedCount} modified).`,
    });

    return { snapshot, manifest: nextManifest, entry: versionEntry };
  }

  function createFullBackupSnapshot(options: {
    backupType: BackupTriggerType;
    actorUid: string;
    actorName: string;
    source: CentralBackupSnapshot["source"];
    note?: string;
  }) {
    const existingLatest = fs.existsSync(LATEST_FILE)
      ? readSnapshotFileVerified(LATEST_FILE).snapshot
      : null;
    const state = collectLiveAuthorizedDatabase(existingLatest);
    return commitBackupSnapshot({
      backupType: options.backupType,
      actorUid: options.actorUid,
      actorName: options.actorName,
      source: options.source,
      collections: state.collections,
      orgConfig: state.orgConfig,
      certificateSerialCounter: state.certificateSerialCounter,
      note: options.note,
    });
  }

  function runScheduledBackupIfDue(): { executed: boolean; versionTag?: string; reason: string } {
    if (backupOperationLock) {
      return { executed: false, reason: "Backup lock active" };
    }
    try {
      backupOperationLock = true;
      ensureBackupDirs();
      const hasManifest = fs.existsSync(MANIFEST_FILE);
      const hasLatest = fs.existsSync(LATEST_FILE);
      const manifest = readManifest();

      // 1. Initial backup immediately after system initialization if missing
      if (!hasManifest || !hasLatest || manifest.currentVersionNumber === 0) {
        const res = createFullBackupSnapshot({
          backupType: "initial_auto",
          actorUid: "system_scheduler",
          actorName: "Automated Backup Scheduler",
          source: "server_scheduler",
          note: "Initial central database backup generated automatically on initialization.",
        });
        return { executed: true, versionTag: res.entry.versionTag, reason: "initial_auto" };
      }

      // 2. Ensure HTML viewer exists if latest.json exists
      if (!fs.existsSync(HTML_VIEWER_FILE)) {
        const latestCheck = readSnapshotFileVerified(LATEST_FILE);
        if (latestCheck.valid && latestCheck.snapshot) {
          atomicWriteUtf8(HTML_VIEWER_FILE, generateCentralBackupHtmlViewer(latestCheck.snapshot));
        }
      }

      // 3. Check 3-day schedule (with duplicate-prevention guard of >= 12h since last full backup)
      const now = Date.now();
      const nextDueMs = Date.parse(manifest.nextScheduledBackupAt || "");
      const lastFullMs = Date.parse(manifest.lastFullBackupAt || manifest.lastBackupAt || "");
      const minGapMs = 12 * 60 * 60 * 1000;

      if (
        (!Number.isNaN(nextDueMs) && now >= nextDueMs) ||
        (Number.isNaN(lastFullMs) && now - Date.parse(manifest.lastBackupAt || "0") >= SCHEDULE_INTERVAL_MS)
      ) {
        if (!Number.isNaN(lastFullMs) && now - lastFullMs < minGapMs) {
          return { executed: false, reason: "Duplicate scheduled backup suppressed within 12h window" };
        }
        const res = createFullBackupSnapshot({
          backupType: "scheduled_3day",
          actorUid: "system_scheduler",
          actorName: "Automated Backup Scheduler (Every 3 Days)",
          source: "server_scheduler",
          note: "Automated 3-day complete central database backup.",
        });
        return { executed: true, versionTag: res.entry.versionTag, reason: "scheduled_3day" };
      }

      return { executed: false, reason: "Next scheduled backup not due yet" };
    } catch (err: any) {
      console.error("[CENTRAL BACKUP SCHEDULER ERROR]", err?.message || err);
      return { executed: false, reason: err?.message || "Scheduler error" };
    } finally {
      backupOperationLock = false;
    }
  }

  // Run initialization & start autonomous 3-day server scheduler
  const initOutcome = runScheduledBackupIfDue();
  if (initOutcome.executed) {
    console.log(
      `[CENTRAL BACKUP] Generated ${initOutcome.versionTag} (${initOutcome.reason}) in ${BACKUP_ROOT_DIR}`
    );
  }
  const schedulerInterval = setInterval(() => {
    void runScheduledBackupIfDue();
  }, 30 * 60 * 1000);
  if (typeof schedulerInterval.unref === "function") {
    schedulerInterval.unref();
  }

  function resolveStorageStatus(manifest: CentralBackupManifest): BackupStorageStatus {
    if (!fs.existsSync(LATEST_FILE) || manifest.currentVersionNumber === 0) return "EMPTY";
    if (!storagePersistent) return "EPHEMERAL";
    if (manifest.latestIntegrityStatus === "CORRUPTED") return "DEGRADED";
    return "HEALTHY";
  }

  function verifyAllStoredBackups(): IntegrityVerificationReport {
    ensureBackupDirs();
    const manifest = readManifest();
    const items: IntegrityVerificationItem[] = [];
    let verifiedCount = 0;
    let failedCount = 0;
    let missingCount = 0;

    // Verify latest.json
    const latestCheck = readSnapshotFileVerified(LATEST_FILE);
    if (!fs.existsSync(LATEST_FILE)) {
      missingCount++;
      items.push({
        target: "latest.json",
        expectedChecksum: manifest.latestChecksum || "",
        actualChecksum: "",
        valid: false,
        recordCount: 0,
        error: "latest.json not found",
      });
    } else {
      const matchesManifest =
        !manifest.latestChecksum || latestCheck.actualChecksum === manifest.latestChecksum;
      const valid = latestCheck.valid && matchesManifest;
      if (valid) verifiedCount++;
      else failedCount++;
      items.push({
        target: "latest.json",
        versionTag: latestCheck.snapshot?.versionTag || manifest.currentVersionTag,
        expectedChecksum: manifest.latestChecksum || latestCheck.snapshot?.checksum || "",
        actualChecksum: latestCheck.actualChecksum,
        valid,
        recordCount: latestCheck.snapshot?.totalRecords || 0,
        ...(valid ? {} : { error: latestCheck.error || "Manifest checksum mismatch" }),
      });
    }

    // Verify retained versions
    const updatedVersions: BackupManifestVersionEntry[] = manifest.versions.map((v) => {
      const vPath = resolveSafeVersionPath(v.versionTag);
      if (!vPath || !fs.existsSync(vPath)) {
        missingCount++;
        items.push({
          target: v.fileName,
          versionTag: v.versionTag,
          expectedChecksum: v.checksum,
          actualChecksum: "",
          valid: false,
          recordCount: v.totalRecords,
          error: "Version archive file missing",
        });
        return { ...v, integrityStatus: "WARNING" };
      }
      const check = readSnapshotFileVerified(vPath);
      const valid = check.valid && check.actualChecksum === v.checksum;
      if (valid) verifiedCount++;
      else failedCount++;
      items.push({
        target: v.fileName,
        versionTag: v.versionTag,
        expectedChecksum: v.checksum,
        actualChecksum: check.actualChecksum,
        valid,
        recordCount: check.snapshot?.totalRecords || v.totalRecords,
        ...(valid ? {} : { error: check.error || "Checksum mismatch" }),
      });
      return { ...v, integrityStatus: valid ? "VERIFIED" : "CORRUPTED" };
    });

    const overallStatus =
      failedCount > 0 ? "CORRUPTED" : missingCount > 0 ? "WARNING" : verifiedCount > 0 ? "VERIFIED" : "PENDING";

    const checkedAt = new Date().toISOString();
    const nextManifest: CentralBackupManifest = {
      ...manifest,
      latestIntegrityStatus: overallStatus,
      lastIntegrityCheckAt: checkedAt,
      versions: updatedVersions,
    };
    writeManifest(nextManifest);

    appendSyncLog({
      id: `blog_${Date.now()}_${crypto.randomBytes(3).toString("hex")}`,
      timestamp: checkedAt,
      action: overallStatus === "VERIFIED" ? "INTEGRITY_VERIFIED" : "INTEGRITY_FAILED",
      actorUid: "integrity_verifier",
      actorName: "SHA-256 Integrity Check",
      versionTag: manifest.currentVersionTag || "—",
      newlySyncedCount: 0,
      modifiedCount: 0,
      deletedCount: 0,
      totalRecords: manifest.latestTotalRecords,
      status: overallStatus === "VERIFIED" ? "success" : "error",
      details: `Verified ${verifiedCount} backup artifact(s); ${failedCount} failed, ${missingCount} missing.`,
    });

    return {
      checkedAt,
      overallStatus,
      verifiedCount,
      failedCount,
      missingCount,
      items,
    };
  }

  // =======================================================================
  // EXPLICIT DIRECT ACCESS BLOCK FOR PROTECTED BACKUP PATHS
  // =======================================================================

  app.use(["/database-backups", "/cbcc-bncc-portal-db/database-backups"], (_req, res) => {
    return res
      .status(403)
      .json({ error: "Direct access to protected database backup files is prohibited." });
  });

  // =======================================================================
  // AUTHENTICATED ADMIN ENDPOINTS
  // =======================================================================

  app.get(
    "/api/admin/central-backup/status",
    rateLimit(5 * 60 * 1000, 120),
    requireAuth(adminRoleList),
    (_req, res) => {
      ensureBackupDirs();
      const manifest = readManifest();
      return res.json({
        manifest,
        storageStatus: resolveStorageStatus(manifest),
        storagePersistent,
        storageMode,
        htmlViewerAvailable: fs.existsSync(HTML_VIEWER_FILE),
        latestFileExists: fs.existsSync(LATEST_FILE),
        recentLogs: readSyncLogs().slice(0, 40),
      });
    }
  );

  app.get(
    "/api/admin/central-backup/latest",
    rateLimit(5 * 60 * 1000, 90),
    requireAuth(adminRoleList),
    (_req, res) => {
      res.setHeader("Cache-Control", "no-store");
      ensureBackupDirs();
      let check = readSnapshotFileVerified(LATEST_FILE);
      if (!check.snapshot) {
        const created = runScheduledBackupIfDue();
        if (created.executed) {
          check = readSnapshotFileVerified(LATEST_FILE);
        }
      }
      if (!check.snapshot) {
        return res.status(404).json({ error: "No valid central database backup snapshot available yet." });
      }
      const manifest = readManifest();
      return res.json({
        snapshot: check.snapshot,
        integrityValid: check.valid,
        manifest,
      });
    }
  );

  app.get(
    "/api/admin/central-backup/versions",
    rateLimit(5 * 60 * 1000, 90),
    requireAuth(fullAdminRoles),
    (_req, res) => {
      ensureBackupDirs();
      const manifest = readManifest();
      const versions = manifest.versions.map((v) => {
        const vPath = resolveSafeVersionPath(v.versionTag);
        return {
          ...v,
          fileExists: Boolean(vPath && fs.existsSync(vPath)),
        };
      });
      return res.json({
        currentVersionTag: manifest.currentVersionTag,
        versions,
      });
    }
  );

  app.get(
    "/api/admin/central-backup/versions/:version",
    rateLimit(5 * 60 * 1000, 60),
    requireAuth(fullAdminRoles),
    (req, res) => {
      res.setHeader("Cache-Control", "no-store");
      const versionTag = safeCleanText(req.params.version || "", 32);
      const vPath = resolveSafeVersionPath(versionTag);
      if (!vPath || !fs.existsSync(vPath)) {
        return res.status(404).json({ error: "Backup version not found." });
      }
      const check = readSnapshotFileVerified(vPath);
      if (!check.snapshot) {
        return res.status(500).json({ error: check.error || "Unable to load backup version." });
      }
      return res.json({
        snapshot: check.snapshot,
        integrityValid: check.valid,
        actualChecksum: check.actualChecksum,
      });
    }
  );

  app.get(
    "/api/admin/central-backup/html",
    rateLimit(5 * 60 * 1000, 60),
    requireAuth(fullAdminRoles),
    (req, res) => {
      res.setHeader("Cache-Control", "no-store");
      const requestedVersion = safeCleanText(req.query?.version || "", 32);

      if (requestedVersion) {
        const vPath = resolveSafeVersionPath(requestedVersion);
        if (!vPath || !fs.existsSync(vPath)) {
          return res.status(404).send("Backup version not found.");
        }
        const check = readSnapshotFileVerified(vPath);
        if (!check.snapshot) {
          return res.status(500).send("Corrupted backup snapshot.");
        }
        res.setHeader("Content-Type", "text/html; charset=utf-8");
        return res.send(generateCentralBackupHtmlViewer(check.snapshot));
      }

      if (!fs.existsSync(HTML_VIEWER_FILE)) {
        const check = readSnapshotFileVerified(LATEST_FILE);
        if (!check.snapshot) {
          const outcome = runScheduledBackupIfDue();
          if (!outcome.executed || !fs.existsSync(HTML_VIEWER_FILE)) {
            return res.status(404).send("Central backup HTML viewer is not initialized yet.");
          }
        } else {
          atomicWriteUtf8(HTML_VIEWER_FILE, generateCentralBackupHtmlViewer(check.snapshot));
        }
      }

      res.setHeader("Content-Type", "text/html; charset=utf-8");
      return res.send(fs.readFileSync(HTML_VIEWER_FILE, "utf8"));
    }
  );

  app.post(
    "/api/admin/central-backup/create",
    rateLimit(5 * 60 * 1000, 30),
    requireAuth(fullAdminRoles),
    (req, res) => {
      if (!verifySameOriginMutation(req)) {
        return res.status(403).json({ error: "Cross-origin request rejected" });
      }
      const actor = (req as any).serverUser;
      const canCreateBackup =
        actor?.role === "super_admin" ||
        Boolean(actor?.permissions?.canAdd || actor?.permissions?.canEdit || actor?.permissions?.canExport);
      if (!canCreateBackup) {
        return res.status(403).json({ error: "Insufficient permissions to create database backup." });
      }
      if (backupOperationLock) {
        return res.status(409).json({ error: "Another backup operation is currently running. Please retry shortly." });
      }
      try {
        backupOperationLock = true;
        const note = safeCleanText(req.body?.note || "", 300);
        const result = createFullBackupSnapshot({
          backupType: "manual_backup",
          actorUid: String(actor?.uid || actor?.id || "admin"),
          actorName: String(actor?.name || actor?.username || actor?.email || "Administrator"),
          source: "admin_manual",
          ...(note ? { note } : {}),
        });
        return res.status(201).json({
          success: true,
          versionTag: result.entry.versionTag,
          entry: result.entry,
          manifest: result.manifest,
        });
      } catch (err: any) {
        return res.status(500).json({ error: err?.message || "Failed to create backup." });
      } finally {
        backupOperationLock = false;
      }
    }
  );

  app.post(
    "/api/admin/central-backup/verify",
    rateLimit(5 * 60 * 1000, 40),
    requireAuth(adminRoleList),
    (req, res) => {
      if (!verifySameOriginMutation(req)) {
        return res.status(403).json({ error: "Cross-origin request rejected" });
      }
      const report = verifyAllStoredBackups();
      const manifest = readManifest();
      return res.json({
        success: true,
        report,
        manifest,
      });
    }
  );

  app.post(
    "/api/admin/central-backup/sync",
    rateLimit(5 * 60 * 1000, 60),
    requireAuth(fullAdminRoles),
    (req, res) => {
      if (!verifySameOriginMutation(req)) {
        return res.status(403).json({ error: "Cross-origin request rejected" });
      }
      const actor = (req as any).serverUser;
      const body = req.body;
      if (!body || typeof body !== "object" || Array.isArray(body) || hasUnsafeKeys(body)) {
        return res.status(400).json({ error: "Invalid synchronization payload." });
      }
      if (backupOperationLock) {
        return res.status(409).json({ error: "Backup operation in progress; retry shortly." });
      }

      try {
        backupOperationLock = true;
        ensureBackupDirs();

        // Ensure baseline backup exists before applying incremental delta
        if (!fs.existsSync(LATEST_FILE)) {
          createFullBackupSnapshot({
            backupType: "initial_auto",
            actorUid: "system_scheduler",
            actorName: "Automated Backup Scheduler",
            source: "server_scheduler",
          });
        }

        const currentCheck = readSnapshotFileVerified(LATEST_FILE);
        const liveFallback = collectLiveAuthorizedDatabase(currentCheck.snapshot);
        const mergedCollections: CentralBackupCollections = currentCheck.snapshot?.collections
          ? JSON.parse(JSON.stringify(currentCheck.snapshot.collections))
          : liveFallback.collections;

        const deletedAccounts = readDeletedAccountsRaw();
        const deletedIdsRegistry = new Set<string>();
        for (const d of deletedAccounts) {
          if (d?.centralRecordId) deletedIdsRegistry.add(String(d.centralRecordId));
          if (d?.targetRecordId) deletedIdsRegistry.add(String(d.targetRecordId));
          if (d?.userId) deletedIdsRegistry.add(String(d.userId));
        }

        const incomingDelta =
          body.collectionsDelta && typeof body.collectionsDelta === "object"
            ? (body.collectionsDelta as Record<string, any[]>)
            : {};
        const incomingDeleted =
          body.deletedIds && typeof body.deletedIds === "object"
            ? (body.deletedIds as Record<string, string[]>)
            : {};
        const incomingCursors =
          body.collectionCursors && typeof body.collectionCursors === "object"
            ? (body.collectionCursors as Record<string, string>)
            : {};
        const syncScope: "incremental" | "full_reconcile" =
          body.syncScope === "full_reconcile" ? "full_reconcile" : "incremental";
        const warnings: string[] = Array.isArray(body.warnings)
          ? body.warnings.map((w: any) => safeCleanText(w, 240)).filter(Boolean)
          : [];

        let totalAdded = 0;
        let totalModified = 0;
        let totalDeleted = 0;
        let totalUnchanged = 0;
        const collectionsChecked: string[] = [];

        for (const colKey of ALLOWED_COLLECTION_KEYS) {
          const deltaArr = Array.isArray(incomingDelta[colKey]) ? incomingDelta[colKey] : null;
          const explicitlyDeleted = Array.isArray(incomingDeleted[colKey])
            ? new Set(incomingDeleted[colKey].map((x) => String(x || "").trim()).filter(Boolean))
            : new Set<string>();

          if (!deltaArr && explicitlyDeleted.size === 0) continue;
          collectionsChecked.push(colKey);

          const existingArr = Array.isArray(mergedCollections[colKey]) ? mergedCollections[colKey] : [];
          const byId = new Map<string, Record<string, any>>();
          for (const rec of existingArr) {
            const id = getRecordStableId(colKey, rec);
            if (!id) continue;
            if (explicitlyDeleted.has(id) || deletedIdsRegistry.has(id)) {
              totalDeleted++;
              continue;
            }
            byId.set(id, rec);
          }

          if (deltaArr) {
            for (const rawRec of deltaArr) {
              if (!rawRec || typeof rawRec !== "object") continue;
              const clean = stripAuthSecrets(rawRec);
              const id = getRecordStableId(colKey, clean);
              if (!id || deletedIdsRegistry.has(id) || explicitlyDeleted.has(id)) continue;

              const prev = byId.get(id);
              if (!prev) {
                byId.set(id, clean);
                totalAdded++;
              } else {
                const prevSerialized = JSON.stringify(prev);
                const mergedRec = { ...prev, ...clean };
                const mergedSerialized = JSON.stringify(mergedRec);
                if (prevSerialized !== mergedSerialized) {
                  byId.set(id, mergedRec);
                  totalModified++;
                } else {
                  totalUnchanged++;
                }
              }
            }
          }

          mergedCollections[colKey] = Array.from(byId.values());
        }

        const manifest = readManifest();
        const nextCursors: Record<string, string> = {
          ...(manifest.firebaseCollectionCursors || {}),
        };
        for (const [k, v] of Object.entries(incomingCursors)) {
          if (COLLECTION_KEY_SET.has(k) && typeof v === "string" && v.trim()) {
            nextCursors[k] = safeCleanText(v, 64);
          }
        }

        const hasChanges = totalAdded > 0 || totalModified > 0 || totalDeleted > 0;
        const nowIso = new Date().toISOString();

        if (!hasChanges) {
          try {
            syncBirthdayHtmlSnapshot(dataRootDir, {
              centralRecords: mergedCollections.centralRecords,
              cadetProfiles: mergedCollections.cadetProfiles,
              userProfiles: mergedCollections.userProfiles,
              users: mergedCollections.users,
              deletedAccounts,
              source: "firebase_incremental_sync",
              versionTag: manifest.currentVersionTag || "backup-001",
            });
          } catch {
            // Non-fatal birthday HTML check
          }
          const updatedManifest: CentralBackupManifest = {
            ...manifest,
            lastIncrementalSyncAt: nowIso,
            latestSyncStats: {
              newlySyncedCount: 0,
              modifiedCount: 0,
              deletedCount: 0,
              lastSyncSource: "firebase_incremental_sync",
            },
            firebaseCollectionCursors: nextCursors,
          };
          writeManifest(updatedManifest);
          appendSyncLog({
            id: `blog_${Date.now()}_${crypto.randomBytes(3).toString("hex")}`,
            timestamp: nowIso,
            action: syncScope === "full_reconcile" ? "FULL_RECONCILE_SYNC" : "INCREMENTAL_SYNC",
            actorUid: String(actor?.uid || actor?.id || "admin"),
            actorName: String(actor?.name || actor?.username || actor?.email || "Administrator"),
            versionTag: manifest.currentVersionTag || "backup-001",
            newlySyncedCount: 0,
            modifiedCount: 0,
            deletedCount: 0,
            totalRecords: manifest.latestTotalRecords,
            status: warnings.length > 0 ? "warning" : "success",
            details: `Firebase sync verified — no new or modified records detected (${collectionsChecked.length} collections checked; duplicate backup skipped).`,
          });

          return res.json({
            success: true,
            changed: false,
            skippedDuplicate: true,
            versionTag: manifest.currentVersionTag,
            newlySyncedCount: 0,
            modifiedCount: 0,
            deletedCount: 0,
            unchangedCount: totalUnchanged,
            totalRecords: manifest.latestTotalRecords,
            manifest: updatedManifest,
            warnings,
          });
        }

        // Preserve orgConfig from live system or incoming delta
        const orgConfig =
          body.orgConfig && typeof body.orgConfig === "object"
            ? { ...liveFallback.orgConfig, ...body.orgConfig }
            : liveFallback.orgConfig;

        const commitResult = commitBackupSnapshot({
          backupType: "incremental_sync",
          actorUid: String(actor?.uid || actor?.id || "admin"),
          actorName: String(actor?.name || actor?.username || actor?.email || "Administrator"),
          source: "firebase_incremental_sync",
          collections: mergedCollections,
          orgConfig,
          certificateSerialCounter: liveFallback.certificateSerialCounter,
          firebaseCollectionCursors: nextCursors,
          syncMetrics: {
            newlyAddedCount: totalAdded,
            modifiedCount: totalModified,
            deletedCount: totalDeleted,
            unchangedCount: totalUnchanged,
            firebaseSyncTimestamp: nowIso,
            collectionsChecked,
            syncScope,
            ...(warnings.length > 0 ? { warnings } : {}),
          },
          note: `${syncScope === "full_reconcile" ? "Full Reconcile" : "Incremental"} Firebase sync (+${totalAdded} added, ~${totalModified} modified, -${totalDeleted} deleted).`,
        });

        return res.json({
          success: true,
          changed: true,
          skippedDuplicate: false,
          versionTag: commitResult.entry.versionTag,
          newlySyncedCount: totalAdded,
          modifiedCount: totalModified,
          deletedCount: totalDeleted,
          unchangedCount: totalUnchanged,
          totalRecords: commitResult.entry.totalRecords,
          manifest: commitResult.manifest,
          warnings,
        });
      } catch (err: any) {
        return res.status(500).json({ error: err?.message || "Incremental synchronization failed." });
      } finally {
        backupOperationLock = false;
      }
    }
  );

  // Restore Preview & Safe Execution (Admin / Super Admin only)
  function computeRestoreDiff(
    targetSnapshot: CentralBackupSnapshot,
    selectedCollections?: CentralBackupCollectionKey[]
  ): RestorePreviewResponse {
    const live = collectLiveAuthorizedDatabase(null);
    const activeKeys =
      selectedCollections && selectedCollections.length > 0
        ? selectedCollections.filter((k) => COLLECTION_KEY_SET.has(k))
        : ALLOWED_COLLECTION_KEYS;

    const collectionsDiff: RestoreCollectionDiffSummary[] = [];
    let totalToAdd = 0;
    let totalToUpdate = 0;
    let totalSkippedNewer = 0;
    let totalUnchanged = 0;
    const warnings: string[] = [];

    for (const colKey of activeKeys) {
      const def = BACKUP_COLLECTION_METADATA.find((d) => d.key === colKey);
      const backupArr = Array.isArray(targetSnapshot.collections[colKey])
        ? targetSnapshot.collections[colKey]
        : [];
      const currentArr = Array.isArray(live.collections[colKey]) ? live.collections[colKey] : [];

      const currentMap = new Map<string, Record<string, any>>();
      for (const cur of currentArr) {
        const id = getRecordStableId(colKey, cur);
        if (id) currentMap.set(id, cur);
      }

      let toAddCount = 0;
      let toUpdateCount = 0;
      let skippedNewerCount = 0;
      let unchangedCount = 0;
      const sampleAffectedNames: string[] = [];

      for (const bRec of backupArr) {
        const id = getRecordStableId(colKey, bRec);
        if (!id) continue;
        const curRec = currentMap.get(id);
        if (!curRec) {
          toAddCount++;
          if (sampleAffectedNames.length < 5) {
            sampleAffectedNames.push(`+ ${getRecordDisplayLabel(bRec, id)}`);
          }
          continue;
        }
        if (JSON.stringify(curRec) === JSON.stringify(bRec)) {
          unchangedCount++;
          continue;
        }
        const curTs = getRecordTimestampMs(curRec);
        const bTs = getRecordTimestampMs(bRec);
        if (curTs > 0 && bTs > 0 && curTs > bTs) {
          skippedNewerCount++;
        } else {
          toUpdateCount++;
          if (sampleAffectedNames.length < 5) {
            sampleAffectedNames.push(`~ ${getRecordDisplayLabel(bRec, id)}`);
          }
        }
      }

      totalToAdd += toAddCount;
      totalToUpdate += toUpdateCount;
      totalSkippedNewer += skippedNewerCount;
      totalUnchanged += unchangedCount;

      collectionsDiff.push({
        collection: colKey,
        label: def?.label || colKey,
        backupCount: backupArr.length,
        currentCount: currentArr.length,
        toAddCount,
        toUpdateCount,
        skippedNewerCount,
        unchangedCount,
        sampleAffectedNames,
      });
    }

    if (totalSkippedNewer > 0) {
      warnings.push(
        `${totalSkippedNewer} live record(s) have strictly newer timestamps than this backup and will be protected automatically.`
      );
    }

    return {
      versionTag: targetSnapshot.versionTag,
      createdAt: targetSnapshot.createdAt,
      backupType: targetSnapshot.backupType,
      checksum: targetSnapshot.checksum,
      integrityValid: true,
      totalBackupRecords: targetSnapshot.totalRecords,
      totalToAdd,
      totalToUpdate,
      totalSkippedNewer,
      totalUnchanged,
      collections: collectionsDiff,
      warnings,
    };
  }

  app.post(
    "/api/admin/central-backup/restore/preview",
    rateLimit(5 * 60 * 1000, 30),
    requireAuth(["super_admin", "admin"]),
    (req, res) => {
      if (!verifySameOriginMutation(req)) {
        return res.status(403).json({ error: "Cross-origin request rejected" });
      }
      const versionTag = safeCleanText(req.body?.versionTag || "", 32);
      const vPath = resolveSafeVersionPath(versionTag);
      if (!vPath || !fs.existsSync(vPath)) {
        return res.status(404).json({ error: "Requested backup version not found." });
      }
      const check = readSnapshotFileVerified(vPath);
      if (!check.valid || !check.snapshot) {
        return res.status(400).json({
          error: `Backup integrity verification failed (${check.error || "checksum mismatch"}). Restore aborted safely.`,
        });
      }
      const selected = Array.isArray(req.body?.collections)
        ? (req.body.collections.filter((k: any) => COLLECTION_KEY_SET.has(String(k))) as CentralBackupCollectionKey[])
        : undefined;
      const preview = computeRestoreDiff(check.snapshot, selected);
      return res.json(preview);
    }
  );

  app.post(
    "/api/admin/central-backup/restore/execute",
    rateLimit(5 * 60 * 1000, 12),
    requireAuth(["super_admin", "admin"]),
    (req, res) => {
      if (!verifySameOriginMutation(req)) {
        return res.status(403).json({ error: "Cross-origin request rejected" });
      }
      const actor = (req as any).serverUser;
      const canRestore =
        actor?.role === "super_admin" ||
        (actor?.role === "admin" && Boolean(actor?.permissions?.canEdit));
      if (!canRestore) {
        return res.status(403).json({ error: "Administrator edit permissions are required to restore backups." });
      }
      const body = req.body;
      if (!body || typeof body !== "object" || hasUnsafeKeys(body)) {
        return res.status(400).json({ error: "Invalid restore payload." });
      }
      if (body.confirmRestore !== true) {
        return res.status(400).json({ error: "Explicit administrator confirmation is required before restore." });
      }

      const versionTag = safeCleanText(body.versionTag || "", 32);
      const vPath = resolveSafeVersionPath(versionTag);
      if (!vPath || !fs.existsSync(vPath)) {
        return res.status(404).json({ error: "Target backup version does not exist." });
      }
      if (backupOperationLock) {
        return res.status(409).json({ error: "Another backup operation is in progress." });
      }

      try {
        backupOperationLock = true;
        // 1. Verify target backup integrity BEFORE mutating anything
        const check = readSnapshotFileVerified(vPath);
        if (!check.valid || !check.snapshot) {
          return res.status(400).json({
            error: `Backup integrity check failed (${check.error || "checksum mismatch"}). Restore aborted.`,
          });
        }
        const target = check.snapshot;

        // 2. Create automatic pre-restore recovery backup first
        const actorUid = String(actor?.uid || actor?.id || "admin");
        const actorName = String(actor?.name || actor?.username || actor?.email || "Administrator");
        const recovery = createFullBackupSnapshot({
          backupType: "pre_restore_recovery",
          actorUid,
          actorName,
          source: "restore_guard",
          note: `Automatic pre-restore recovery snapshot prior to restoring ${versionTag}.`,
        });

        const selectedSet = new Set<CentralBackupCollectionKey>(
          Array.isArray(body.collections) && body.collections.length > 0
            ? (body.collections.filter((k: any) =>
                COLLECTION_KEY_SET.has(String(k))
              ) as CentralBackupCollectionKey[])
            : ALLOWED_COLLECTION_KEYS
        );

        let appliedAddedCount = 0;
        let appliedUpdatedCount = 0;
        let skippedNewerCount = 0;
        const restoredCollections: string[] = [];

        const mergeListSafe = (
          currentArr: any[],
          backupArr: any[],
          colKey: CentralBackupCollectionKey
        ): any[] => {
          const map = new Map<string, any>();
          for (const item of currentArr) {
            const id = getRecordStableId(colKey, item);
            if (id) map.set(id, item);
          }
          let touched = false;
          for (const bItem of backupArr) {
            const id = getRecordStableId(colKey, bItem);
            if (!id) continue;
            const cur = map.get(id);
            if (!cur) {
              map.set(id, bItem);
              appliedAddedCount++;
              touched = true;
            } else if (JSON.stringify(cur) !== JSON.stringify(bItem)) {
              const curTs = getRecordTimestampMs(cur);
              const bTs = getRecordTimestampMs(bItem);
              // Never overwrite newer live records with older backup data automatically
              if (curTs > 0 && bTs > 0 && curTs > bTs) {
                skippedNewerCount++;
              } else {
                map.set(id, { ...cur, ...bItem });
                appliedUpdatedCount++;
                touched = true;
              }
            }
          }
          if (touched) restoredCollections.push(colKey);
          return Array.from(map.values());
        };

        // Restore Central Cadet Store
        const centralStore = readCentralStore();
        let centralDirty = false;
        if (selectedSet.has("centralRecords")) {
          centralStore.records = mergeListSafe(
            centralStore.records || [],
            target.collections.centralRecords || [],
            "centralRecords"
          );
          centralDirty = true;
        }
        if (selectedSet.has("claims")) {
          centralStore.claims = mergeListSafe(
            centralStore.claims || [],
            target.collections.claims || [],
            "claims"
          );
          centralDirty = true;
        }
        if (selectedSet.has("profileLinks")) {
          centralStore.profileLinks = mergeListSafe(
            centralStore.profileLinks || [],
            target.collections.profileLinks || [],
            "profileLinks"
          );
          centralDirty = true;
        }
        if (selectedSet.has("photoHistory")) {
          centralStore.photoHistory = mergeListSafe(
            centralStore.photoHistory || [],
            target.collections.photoHistory || [],
            "photoHistory"
          );
          centralDirty = true;
        }
        if (centralDirty) writeCentralStore(centralStore);

        // Restore Cadet System Store
        const sysStore = readCadetSystemStore();
        const sysKeys: Array<[CentralBackupCollectionKey, string]> = [
          ["users", "users"],
          ["userProfiles", "userProfiles"],
          ["cadetProfiles", "cadetProfiles"],
          ["serviceRecords", "serviceRecords"],
          ["rankHistory", "rankHistory"],
          ["trainingRecords", "trainingRecords"],
          ["attendance", "attendance"],
          ["certificates", "certificates"],
          ["achievements", "achievements"],
          ["documents", "documents"],
          ["activities", "activities"],
          ["numberHistory", "numberHistory"],
          ["identityCorrectionRequests", "identityCorrectionRequests"],
          ["profileCorrectionRequests", "profileCorrectionRequests"],
        ];
        for (const [colKey, storeProp] of sysKeys) {
          if (selectedSet.has(colKey)) {
            sysStore[storeProp] = mergeListSafe(
              Array.isArray(sysStore[storeProp]) ? sysStore[storeProp] : [],
              target.collections[colKey] || [],
              colKey
            );
          }
        }
        if (target.orgConfig && Object.keys(target.orgConfig).length > 0 && !sysStore.orgConfig) {
          sysStore.orgConfig = target.orgConfig;
        }
        const auditEntry = makeCadetSystemAuditEntry({
          actor,
          action: "CENTRAL_DATABASE_BACKUP_RESTORED",
          targetCadetNumber: versionTag,
          details: `Restored verified backup ${versionTag} (+${appliedAddedCount} added, ~${appliedUpdatedCount} updated, ${skippedNewerCount} newer records preserved). Recovery snapshot: ${recovery.entry.versionTag}.`,
        });
        sysStore.auditLogs = Array.isArray(sysStore.auditLogs) ? sysStore.auditLogs : [];
        sysStore.auditLogs.unshift(auditEntry);
        writeCadetSystemStore(sysStore);

        // Restore Applicants Store (preserving any existing passwordHash fields if matched)
        if (selectedSet.has("applicants")) {
          const currentApps = Array.isArray(readStoredApplicants()) ? readStoredApplicants() : [];
          const pwMap = new Map<string, { passwordHash?: string; password?: string }>();
          for (const a of currentApps) {
            const id = getRecordStableId("applicants", a);
            if (id && (a.passwordHash || a.password)) {
              pwMap.set(id, { passwordHash: a.passwordHash, password: a.password });
            }
          }
          const mergedApps = mergeListSafe(
            currentApps,
            target.collections.applicants || [],
            "applicants"
          ).map((a) => {
            const id = getRecordStableId("applicants", a);
            const pw = id ? pwMap.get(id) : undefined;
            return pw ? { ...a, ...pw } : a;
          });
          writeStoredApplicants(mergedApps);
        }

        // Restore Certificate Vault Store
        const certStore = readCertificateStoreRaw();
        let certDirty = false;
        const certKeys: Array<[CentralBackupCollectionKey, string]> = [
          ["certificateApplications", "applications"],
          ["issuedCertificates", "issuedCertificates"],
          ["certificateTemplates", "templates"],
          ["publicCertificateVerifications", "publicVerifications"],
        ];
        for (const [colKey, storeProp] of certKeys) {
          if (selectedSet.has(colKey)) {
            certStore[storeProp] = mergeListSafe(
              Array.isArray(certStore[storeProp]) ? certStore[storeProp] : [],
              target.collections[colKey] || [],
              colKey
            );
            certDirty = true;
          }
        }
        if (certDirty) writeCertificateStoreRaw(certStore);

        // Also preserve any restored Firestore-backed collections in the post-restore snapshot
        const nextSnapshotCols = collectLiveAuthorizedDatabase(target).collections;
        if (selectedSet.has("admissions")) {
          nextSnapshotCols.admissions = mergeListSafe(
            nextSnapshotCols.admissions || [],
            target.collections.admissions || [],
            "admissions"
          );
        }
        if (selectedSet.has("offlineApplications")) {
          nextSnapshotCols.offlineApplications = mergeListSafe(
            nextSnapshotCols.offlineApplications || [],
            target.collections.offlineApplications || [],
            "offlineApplications"
          );
        }
        if (selectedSet.has("publicVerifications")) {
          nextSnapshotCols.publicVerifications = mergeListSafe(
            nextSnapshotCols.publicVerifications || [],
            target.collections.publicVerifications || [],
            "publicVerifications"
          );
        }

        const postRestore = commitBackupSnapshot({
          backupType: "post_restore_snapshot",
          actorUid,
          actorName,
          source: "restore_guard",
          collections: nextSnapshotCols,
          orgConfig: sysStore.orgConfig || target.orgConfig || {},
          certificateSerialCounter: Number(
            certStore.serialCounter || target.certificateSerialCounter || 1000
          ),
          note: `Post-restore snapshot after restoring ${versionTag} (recovery: ${recovery.entry.versionTag}).`,
        });

        // Re-sync CMS store only if explicitly restored & non-empty
        if (selectedSet.has("cmsOrgSnapshots") && Array.isArray(target.collections.cmsOrgSnapshots)) {
          const cms = readServerCmsStore() || {};
          const settingsItem = target.collections.cmsOrgSnapshots.find(
            (x) => x.snapshotKey === "cms_settings"
          );
          if (settingsItem && !cms.settings) {
            const { snapshotKey: _sk, ...rest } = settingsItem;
            cms.settings = rest;
            writeServerCmsStore(cms);
          }
        }

        const responsePayload: RestoreExecutionResponse = {
          success: true,
          restoredVersionTag: versionTag,
          recoveryBackupTag: recovery.entry.versionTag,
          postRestoreSnapshotTag: postRestore.entry.versionTag,
          appliedAddedCount,
          appliedUpdatedCount,
          skippedNewerCount,
          restoredCollections,
          auditEntryId: auditEntry.id,
          manifest: postRestore.manifest,
          message: `Successfully restored ${versionTag} (+${appliedAddedCount} added, ~${appliedUpdatedCount} updated). Automatic pre-restore recovery saved as ${recovery.entry.versionTag}.`,
        };
        return res.json(responsePayload);
      } catch (err: any) {
        return res.status(500).json({ error: err?.message || "Failed to execute restore." });
      } finally {
        backupOperationLock = false;
      }
    }
  );

  return {
    backupRootDir: BACKUP_ROOT_DIR,
    runScheduledBackupIfDue,
    createFullBackupSnapshot,
  };
}
