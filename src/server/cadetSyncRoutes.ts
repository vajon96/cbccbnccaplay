import crypto from "crypto";
import fs from "fs";
import path from "path";
import type { Express, Request, Response } from "express";
import { PUBLIC_CENTRAL_CADET_REGISTRY } from "../data/publicCadetRegistry";
import { scheduleBirthdayHtmlRefresh } from "./birthdayHtmlStore";
import {
  CadetSectorLogEntry,
  LOCAL_CADET_SCHEMA_VERSION,
  LOCAL_CADET_STALE_THRESHOLD_MS,
  LocalCadetDataset,
  LocalCadetMetadata,
  LocalCadetRecord,
  LocalCadetVerificationStatus,
  LocalSyncBackupInfo,
  SectorLogCategory,
  SyncHistoryEntry,
  SyncRecordChangeItem,
} from "../types/cadetSync";

interface ProtectedSyncStore {
  metadata: LocalCadetMetadata;
  records: Array<LocalCadetRecord & { protectedSyncedMeta?: Record<string, string> }>;
}

const FORBIDDEN_KEYS = new Set(["__proto__", "constructor", "prototype"]);
const SECRET_FIELD_PATTERNS = [
  /password/i,
  /secret/i,
  /token/i,
  /apikey/i,
  /api_key/i,
  /privatekey/i,
  /credential/i,
];
const PII_KEYS = new Set([
  "email",
  "emailAddress",
  "allEmails",
  "phone",
  "mobile",
  "mobileNumber",
  "allMobileNumbers",
  "guardianContact",
  "fatherName",
  "motherName",
  "dateOfBirth",
  "dob",
  "allDatesOfBirth",
  "nidOrBirthCert",
  "nid",
  "birthCertificate",
  "presentAddress",
  "permanentAddress",
  "fullAddress",
  "userId",
  "uid",
  "claimedByUserId",
  "permanentUserId",
  "claimedByPermanentUserId",
]);

function hasPrototypePollutionKeys(obj: unknown, depth = 0): boolean {
  if (!obj || typeof obj !== "object" || depth > 8) return false;
  if (Array.isArray(obj)) {
    return obj.some((item) => hasPrototypePollutionKeys(item, depth + 1));
  }
  const keys = Object.keys(obj as Record<string, unknown>);
  for (const k of keys) {
    if (FORBIDDEN_KEYS.has(k)) return true;
    const val = (obj as Record<string, unknown>)[k];
    if (val && typeof val === "object" && hasPrototypePollutionKeys(val, depth + 1)) {
      return true;
    }
  }
  return false;
}

function cleanStr(value: unknown, maxLen = 240): string {
  if (typeof value !== "string" && typeof value !== "number") return "";
  return String(value)
    .replace(/[\u0000-\u001F\u007F]/g, " ")
    .replace(/\s+/g, " ")
    .trim()
    .slice(0, maxLen);
}

function maskPossiblePiiInText(raw: unknown, maxLen = 360): string {
  const txt = cleanStr(raw, maxLen);
  if (!txt) return "";
  return txt
    .replace(/[A-Z0-9._%+-]+@[A-Z0-9.-]+\.[A-Z]{2,}/gi, "[redacted-email]")
    .replace(/\b(?:\+?880|0)1[3-9]\d{8}\b/g, "[redacted-phone]")
    .replace(/\b\d{10,17}\b/g, (m) => (m.length > 9 ? `[id-${m.slice(-4)}]` : m));
}

function computeDatasetChecksum(records: LocalCadetRecord[]): string {
  const canonical = records
    .map((r) => `${r.id}|${r.cadetNumber}|${r.officialCadetNumber || ""}|${r.fullNameEnglish}|${r.cadetStatus}|${r.verificationStatus}|${r.updatedAt}`)
    .sort()
    .join("\n");
  return crypto.createHash("sha256").update(canonical).digest("hex").slice(0, 16);
}

function normalizeVerificationStatus(raw: unknown): LocalCadetVerificationStatus {
  const val = cleanStr(raw, 40).toLowerCase();
  if (val === "revoked" || val === "suspended" || val === "rejected") return "Revoked";
  if (val === "pending") return "Pending";
  return "Verified";
}

function sanitizePublicPhotoUrl(urlRaw: unknown, approved: boolean): string {
  if (!approved) return "";
  const url = cleanStr(urlRaw, 500);
  if (!url) return "";
  if (url.startsWith("/api/media/private/")) return "";
  if (
    url.startsWith("https://") ||
    url.startsWith("http://") ||
    url.startsWith("/") ||
    url.startsWith("assets/")
  ) {
    return url;
  }
  return "";
}

function buildPublicSafeLocalRecord(input: Record<string, any>): LocalCadetRecord | null {
  const cadetNumber = cleanStr(
    input.cadetNumber || input.currentProfileCadetNumber || input.officialCadetNumber,
    40
  );
  const fullNameEnglish = cleanStr(input.fullNameEnglish || input.fullName, 160);
  const id = cleanStr(input.id || input.internalRecordId || input.cadetProfileId, 120) ||
    (cadetNumber ? `CDR-${cadetNumber}` : "");

  if (!id || (!cadetNumber && !fullNameEnglish)) {
    return null;
  }

  const officialCadetNumber = cleanStr(input.officialCadetNumber || input.cadetNumber, 40);
  const currentProfileCadetNumber = cleanStr(
    input.currentProfileCadetNumber || input.cadetNumber,
    40
  );
  const exCadetNumber = cleanStr(input.exCadetNumber, 40);
  const idCardNumber = cleanStr(input.idCardNumber, 48);
  const publicVerificationId =
    cleanStr(input.publicVerificationId, 80) ||
    (officialCadetNumber ? `BNCC-VRF-${officialCadetNumber}` : cadetNumber ? `BNCC-VRF-${cadetNumber}` : `BNCC-VRF-${id}`);

  const rawStatus = cleanStr(input.cadetStatus || input.currentOrFormerStatus, 60);
  const isFormer =
    typeof input.isFormerCadet === "boolean"
      ? input.isFormerCadet
      : /ex-cadet|retired|former|completed/i.test(rawStatus);
  const cadetStatus = rawStatus || (isFormer ? "Ex-Cadet" : "Active Cadet");
  const verificationStatus = normalizeVerificationStatus(input.verificationStatus);
  const publicPhotoApproved =
    typeof input.publicPhotoApproved === "boolean"
      ? input.publicPhotoApproved
      : input.photoApprovalStatus !== "REJECTED";

  const photoCandidate =
    input.photoUrl ||
    input.currentPhotoUrl ||
    input.originalPhotoUrl ||
    input.profilePhotoUrl ||
    "";

  const rawClaimStatus = cleanStr(input.claimStatus, 30).toUpperCase();
  const claimStatus =
    rawClaimStatus === "CLAIMED" || rawClaimStatus === "PENDING_CLAIM"
      ? rawClaimStatus
      : "UNCLAIMED";

  const updatedAtRaw = cleanStr(input.updatedAt, 64);
  const updatedMs = updatedAtRaw ? Date.parse(updatedAtRaw) : NaN;
  const updatedAt = Number.isFinite(updatedMs)
    ? new Date(updatedMs).toISOString()
    : new Date().toISOString();

  const srcCol = cleanStr(input.sourceCollection, 60);
  const sourceCollection: LocalCadetRecord["sourceCollection"] =
    srcCol === "central_cadet_records" ||
    srcCol === "cadet_profiles" ||
    srcCol === "public_cadet_verifications" ||
    srcCol === "json_import"
      ? srcCol
      : "seed_registry";

  return {
    id,
    cadetProfileId: cleanStr(input.cadetProfileId || id, 120),
    publicVerificationId,
    cadetNumber: cadetNumber || officialCadetNumber,
    officialCadetNumber: officialCadetNumber || cadetNumber,
    currentProfileCadetNumber: currentProfileCadetNumber || cadetNumber,
    exCadetNumber,
    idCardNumber,
    fullNameEnglish: fullNameEnglish || `Cadet ${cadetNumber}`,
    fullNameBangla: cleanStr(input.fullNameBangla || input.banglaName, 160),
    photoUrl: sanitizePublicPhotoUrl(photoCandidate, publicPhotoApproved),
    publicPhotoApproved,
    wing: cleanStr(input.wing, 60) || "Army Wing",
    regiment: cleanStr(input.regiment, 60) || "BNCC",
    battalion: cleanStr(input.battalion || input.batch, 100) || "Batch Record",
    company: cleanStr(input.company, 100) || "Cox's Bazar City College",
    institution: cleanStr(input.institution, 120) || "Cox's Bazar City College",
    platoon: cleanStr(input.platoon || input.platoonResponsibility, 120) || "BNCC Mixed Platoon",
    currentRank: cleanStr(input.currentRank || input.rank, 80) || "Cadet",
    currentAppointment: cleanStr(input.currentAppointment || input.previousDesignation, 120),
    cadetStatus,
    isFormerCadet: isFormer,
    verificationStatus,
    joiningDate: cleanStr(input.joiningDate || input.servicePeriod || input.batch, 80),
    endDate: cleanStr(input.endDate, 80) || (isFormer ? "Completed" : ""),
    claimStatus,
    updatedAt,
    sourceCollection,
  };
}

function buildMetadata(
  records: LocalCadetRecord[],
  dataVersion: number,
  trigger: LocalCadetMetadata["lastSyncTrigger"],
  syncedAtIso = new Date().toISOString()
): LocalCadetMetadata {
  const currentCadetCount = records.filter((r) => !r.isFormerCadet).length;
  const exCadetCount = records.filter((r) => r.isFormerCadet).length;
  const revokedCount = records.filter((r) => r.verificationStatus === "Revoked").length;
  return {
    schemaVersion: LOCAL_CADET_SCHEMA_VERSION,
    dataVersion,
    lastSyncedAt: syncedAtIso,
    lastSyncTrigger: trigger,
    recordCount: records.length,
    currentCadetCount,
    exCadetCount,
    revokedCount,
    checksum: computeDatasetChecksum(records),
    sourceDatabase: "cbcc-bncc-portal-db",
  };
}

export function createInitialSeedDataset(): LocalCadetDataset {
  const seedRecords: LocalCadetRecord[] = [];
  for (const entry of PUBLIC_CENTRAL_CADET_REGISTRY) {
    const clean = buildPublicSafeLocalRecord({
      ...entry,
      sourceCollection: "seed_registry",
    });
    if (clean) seedRecords.push(clean);
  }
  const latestUpdate = seedRecords.reduce((acc, rec) => {
    return rec.updatedAt > acc ? rec.updatedAt : acc;
  }, "2026-11-30T14:46:00.000Z");

  return {
    metadata: buildMetadata(seedRecords, 1, "seed", latestUpdate),
    records: seedRecords,
  };
}

function stripForbiddenAndSecretKeys(record: Record<string, any>): Record<string, any> {
  const cleaned: Record<string, any> = {};
  for (const [key, val] of Object.entries(record)) {
    if (FORBIDDEN_KEYS.has(key)) continue;
    if (SECRET_FIELD_PATTERNS.some((rx) => rx.test(key))) continue;
    if (PII_KEYS.has(key)) continue;
    cleaned[key] = val;
  }
  return cleaned;
}

function isOutdatedMetadata(meta: LocalCadetMetadata): { isOutdated: boolean; reason: string | null } {
  const lastMs = Date.parse(meta.lastSyncedAt || "");
  if (!Number.isFinite(lastMs)) {
    return { isOutdated: true, reason: "Missing valid synchronization timestamp." };
  }
  if (meta.lastSyncTrigger === "seed") {
    return {
      isOutdated: true,
      reason: "Running initial static seed snapshot — run Sync Now from Admin Panel when connected.",
    };
  }
  if (Date.now() - lastMs > LOCAL_CADET_STALE_THRESHOLD_MS) {
    return {
      isOutdated: true,
      reason: "Local snapshot is over 24 hours old. Run Admin synchronization to refresh.",
    };
  }
  return { isOutdated: false, reason: null };
}

export interface CadetSyncRoutesDeps {
  app: Express;
  dataRootDir: string;
  requireAuth: (allowedRoles?: string[]) => any;
  rateLimit: (windowMs: number, maxRequests: number) => any;
  verifySameOriginMutation: (req: Request) => boolean;
  fullAdminRoles: string[];
  adminRoleList: string[];
}

export interface CadetSyncRoutesApi {
  lookupPublicLocalCadet: (queryRaw: string) => LocalCadetRecord | null;
  getMetadata: () => LocalCadetMetadata;
}

export function registerCadetSyncRoutes(deps: CadetSyncRoutesDeps): CadetSyncRoutesApi {
  const {
    app,
    dataRootDir,
    requireAuth,
    rateLimit,
    verifySameOriginMutation,
    fullAdminRoles,
    adminRoleList,
  } = deps;

  const PROTECTED_STORE_FILE = path.join(dataRootDir, "local-cadet-sync-store.json");
  const SYNC_HISTORY_FILE = path.join(dataRootDir, "local-cadet-sync-history.json");
  const SECTOR_LOGS_FILE = path.join(dataRootDir, "cadet-sector-logs.json");
  const BACKUPS_DIR = path.join(dataRootDir, "local-cadet-backups");

  const PUBLIC_DATA_DIR = path.join(process.cwd(), "public", "data");
  const PUBLIC_CADETS_FILE = path.join(PUBLIC_DATA_DIR, "cadets.json");
  const PUBLIC_METADATA_FILE = path.join(PUBLIC_DATA_DIR, "cadet-metadata.json");

  const DIST_DATA_DIR = path.join(process.cwd(), "dist", "data");

  function mergeMissingSeedRecords(store: ProtectedSyncStore): ProtectedSyncStore {
    let deletedIds = new Set<string>();
    try {
      const deletedFile = path.join(dataRootDir, "deleted-accounts.json");
      if (fs.existsSync(deletedFile)) {
        const deletedRaw = JSON.parse(fs.readFileSync(deletedFile, "utf8"));
        if (Array.isArray(deletedRaw)) {
          for (const d of deletedRaw) {
            if (d?.centralRecordId) deletedIds.add(String(d.centralRecordId));
            if (d?.targetRecordId) deletedIds.add(String(d.targetRecordId));
          }
        }
      }
    } catch {
      // Ignore unreadable deletion archive
    }

    const existingIds = new Set(store.records.map((r) => String(r.id || "")));
    let added = false;
    const nextRecords = [...store.records];
    for (const entry of PUBLIC_CENTRAL_CADET_REGISTRY) {
      if (existingIds.has(entry.id) || deletedIds.has(entry.id)) continue;
      const clean = buildPublicSafeLocalRecord({
        ...entry,
        sourceCollection: "seed_registry",
      });
      if (clean) {
        nextRecords.push(clean);
        existingIds.add(clean.id);
        added = true;
      }
    }

    if (!added) {
      let publicOutOfSync = !fs.existsSync(PUBLIC_CADETS_FILE);
      if (!publicOutOfSync) {
        try {
          const pubRaw = JSON.parse(fs.readFileSync(PUBLIC_CADETS_FILE, "utf8"));
          if (
            !pubRaw?.metadata ||
            pubRaw.metadata.checksum !== store.metadata?.checksum ||
            (Array.isArray(pubRaw.records) ? pubRaw.records.length : 0) !== store.records.length
          ) {
            publicOutOfSync = true;
          }
        } catch {
          publicOutOfSync = true;
        }
      }
      if (publicOutOfSync) {
        writeStoreAtomically({
          metadata: store.metadata,
          records: store.records,
        });
      }
      return store;
    }

    const updatedDataset: LocalCadetDataset = {
      metadata: buildMetadata(
        nextRecords,
        Number(store.metadata?.dataVersion || 1),
        store.metadata?.lastSyncTrigger || "seed",
        store.metadata?.lastSyncedAt || new Date().toISOString()
      ),
      records: nextRecords,
    };
    writeStoreAtomically(updatedDataset);
    return updatedDataset;
  }

  function ensureLocalStoreInitialized(): ProtectedSyncStore {
    fs.mkdirSync(dataRootDir, { recursive: true });
    fs.mkdirSync(BACKUPS_DIR, { recursive: true });
    fs.mkdirSync(PUBLIC_DATA_DIR, { recursive: true });

    if (fs.existsSync(PROTECTED_STORE_FILE)) {
      try {
        const parsed = JSON.parse(fs.readFileSync(PROTECTED_STORE_FILE, "utf8"));
        if (parsed && Array.isArray(parsed.records) && parsed.metadata) {
          return mergeMissingSeedRecords(parsed as ProtectedSyncStore);
        }
      } catch {
        // Re-seed if corrupted
      }
    }

    // Try reading existing public/data/cadets.json first before falling back to hardcoded seed
    if (fs.existsSync(PUBLIC_CADETS_FILE)) {
      try {
        const pubParsed = JSON.parse(fs.readFileSync(PUBLIC_CADETS_FILE, "utf8"));
        if (pubParsed && Array.isArray(pubParsed.records) && pubParsed.metadata) {
          const store: ProtectedSyncStore = {
            metadata: pubParsed.metadata,
            records: pubParsed.records,
          };
          fs.writeFileSync(PROTECTED_STORE_FILE, JSON.stringify(store, null, 2), "utf8");
          return mergeMissingSeedRecords(store);
        }
      } catch {
        // Fallback to seed
      }
    }

    const seed = createInitialSeedDataset();
    writeStoreAtomically(seed);
    return seed;
  }

  function writeStoreAtomically(dataset: LocalCadetDataset): void {
    fs.mkdirSync(dataRootDir, { recursive: true });
    fs.mkdirSync(PUBLIC_DATA_DIR, { recursive: true });

    // Strip any PII again as defense-in-depth before writing public files
    const publicSafeRecords = dataset.records
      .map((rec) => buildPublicSafeLocalRecord(stripForbiddenAndSecretKeys(rec)))
      .filter((r): r is LocalCadetRecord => Boolean(r));

    const publicPayload: LocalCadetDataset = {
      metadata: dataset.metadata,
      records: publicSafeRecords,
    };

    const tmpStore = `${PROTECTED_STORE_FILE}.tmp.${process.pid}`;
    fs.writeFileSync(tmpStore, JSON.stringify(publicPayload, null, 2), "utf8");
    fs.renameSync(tmpStore, PROTECTED_STORE_FILE);

    const serializedDataset = JSON.stringify(publicPayload, null, 2);
    const serializedMeta = JSON.stringify(dataset.metadata, null, 2);

    const tmpPub = `${PUBLIC_CADETS_FILE}.tmp.${process.pid}`;
    fs.writeFileSync(tmpPub, serializedDataset, "utf8");
    fs.renameSync(tmpPub, PUBLIC_CADETS_FILE);

    const tmpMeta = `${PUBLIC_METADATA_FILE}.tmp.${process.pid}`;
    fs.writeFileSync(tmpMeta, serializedMeta, "utf8");
    fs.renameSync(tmpMeta, PUBLIC_METADATA_FILE);

    if (fs.existsSync(path.join(process.cwd(), "dist"))) {
      try {
        fs.mkdirSync(DIST_DATA_DIR, { recursive: true });
        fs.writeFileSync(path.join(DIST_DATA_DIR, "cadets.json"), serializedDataset, "utf8");
        fs.writeFileSync(path.join(DIST_DATA_DIR, "cadet-metadata.json"), serializedMeta, "utf8");
      } catch {
        // Non-fatal if dist is read-only in some environments
      }
    }
  }

  function readSyncHistory(): SyncHistoryEntry[] {
    try {
      if (!fs.existsSync(SYNC_HISTORY_FILE)) return [];
      const parsed = JSON.parse(fs.readFileSync(SYNC_HISTORY_FILE, "utf8"));
      return Array.isArray(parsed) ? parsed : [];
    } catch {
      return [];
    }
  }

  function appendSyncHistory(entry: SyncHistoryEntry): void {
    fs.mkdirSync(dataRootDir, { recursive: true });
    const history = readSyncHistory();
    history.unshift(entry);
    fs.writeFileSync(SYNC_HISTORY_FILE, JSON.stringify(history.slice(0, 100), null, 2), "utf8");
  }

  function readSectorLogs(): CadetSectorLogEntry[] {
    try {
      if (!fs.existsSync(SECTOR_LOGS_FILE)) return [];
      const parsed = JSON.parse(fs.readFileSync(SECTOR_LOGS_FILE, "utf8"));
      return Array.isArray(parsed) ? parsed : [];
    } catch {
      return [];
    }
  }

  function appendSectorLog(params: {
    category: SectorLogCategory;
    type: string;
    details: string;
    cadetId?: string;
    cadetNumber?: string;
    cadetName?: string;
    actorUid?: string;
    actorName?: string;
    actorRole?: string;
    source?: "local_store" | "firestore" | "express_sync";
    severity?: "info" | "warning" | "error";
  }): CadetSectorLogEntry {
    fs.mkdirSync(dataRootDir, { recursive: true });
    const entry: CadetSectorLogEntry = {
      id: `slog_${Date.now()}_${crypto.randomBytes(3).toString("hex")}`,
      category: params.category,
      type: cleanStr(params.type, 80) || "SYSTEM_EVENT",
      details: maskPossiblePiiInText(params.details, 360),
      cadetId: cleanStr(params.cadetId, 120) || undefined,
      cadetNumber: cleanStr(params.cadetNumber, 40) || undefined,
      cadetName: cleanStr(params.cadetName, 120) || undefined,
      actorUid: cleanStr(params.actorUid, 120) || "public_visitor",
      actorName: cleanStr(params.actorName, 120) || "Public Portal",
      actorRole: cleanStr(params.actorRole, 60) || "guest",
      source: params.source || "local_store",
      severity: params.severity || "info",
      timestamp: new Date().toISOString(),
    };
    const logs = readSectorLogs();
    logs.unshift(entry);
    fs.writeFileSync(SECTOR_LOGS_FILE, JSON.stringify(logs.slice(0, 800), null, 2), "utf8");
    return entry;
  }

  function createPreReplaceBackup(store: ProtectedSyncStore, reason: string): string {
    fs.mkdirSync(BACKUPS_DIR, { recursive: true });
    const stamp = new Date().toISOString().replace(/[:.]/g, "-");
    const safeName = `cadets-backup-${stamp}-${crypto.randomBytes(2).toString("hex")}.json`;
    const resolvedRoot = path.resolve(BACKUPS_DIR);
    const targetPath = path.resolve(resolvedRoot, safeName);
    if (!targetPath.startsWith(resolvedRoot + path.sep)) {
      throw new Error("Invalid backup path");
    }
    const payload = {
      createdAt: new Date().toISOString(),
      reason: cleanStr(reason, 120),
      metadata: store.metadata,
      records: store.records,
    };
    fs.writeFileSync(targetPath, JSON.stringify(payload, null, 2), "utf8");
    return safeName;
  }

  function listBackups(): LocalSyncBackupInfo[] {
    try {
      if (!fs.existsSync(BACKUPS_DIR)) return [];
      const resolvedRoot = path.resolve(BACKUPS_DIR);
      const files = fs
        .readdirSync(BACKUPS_DIR)
        .filter((f) => f.endsWith(".json"))
        .sort()
        .reverse()
        .slice(0, 30);

      const items: LocalSyncBackupInfo[] = [];
      for (const f of files) {
        const safeBase = path.basename(f);
        const fullPath = path.resolve(resolvedRoot, safeBase);
        if (!fullPath.startsWith(resolvedRoot + path.sep)) continue;
        try {
          const parsed = JSON.parse(fs.readFileSync(fullPath, "utf8"));
          items.push({
            fileName: safeBase,
            createdAt: cleanStr(parsed.createdAt, 64) || new Date().toISOString(),
            reason: cleanStr(parsed.reason, 120) || "Pre-sync backup",
            recordCount: Array.isArray(parsed.records) ? parsed.records.length : 0,
            dataVersion: Number(parsed?.metadata?.dataVersion || 1),
          });
        } catch {
          // skip unreadable backup
        }
      }
      return items;
    } catch {
      return [];
    }
  }

  function findMatchForLookup(records: LocalCadetRecord[], queryRaw: string): LocalCadetRecord | null {
    const clean = cleanStr(queryRaw, 120).toUpperCase();
    if (!clean) return null;

    const exactPrimary = records.find((r) => {
      const candidates = [
        r.cadetNumber,
        r.officialCadetNumber,
        r.currentProfileCadetNumber,
        r.idCardNumber,
        r.publicVerificationId,
        r.id,
        r.cadetProfileId,
        r.cadetNumber ? `BNCC-VRF-${r.cadetNumber}` : "",
        r.officialCadetNumber ? `BNCC-VRF-${r.officialCadetNumber}` : "",
      ];
      return candidates.some((c) => cleanStr(c, 120).toUpperCase() === clean);
    });
    if (exactPrimary) return exactPrimary;

    return (
      records.find((r) => cleanStr(r.exCadetNumber, 40).toUpperCase() === clean) ||
      null
    );
  }

  function applySynchronizationDataset(params: {
    incomingRaw: unknown[];
    trigger: "firestore_sync" | "json_import";
    actor: { uid: string; name: string; role: string };
    forceOverwriteNewerLocal: boolean;
    backupReason: string;
  }) {
    const existingStore = ensureLocalStoreInitialized();
    const backupFileName = createPreReplaceBackup(existingStore, params.backupReason);

    const existingById = new Map<string, LocalCadetRecord>();
    const existingByCompositeNumber = new Map<string, LocalCadetRecord>();

    for (const rec of existingStore.records) {
      existingById.set(rec.id, rec);
      if (rec.cadetProfileId) existingById.set(rec.cadetProfileId, rec);
      const offKey = cleanStr(rec.officialCadetNumber || rec.cadetNumber, 40).toUpperCase();
      if (offKey && !existingByCompositeNumber.has(offKey)) {
        existingByCompositeNumber.set(offKey, rec);
      }
    }

    const mergedById = new Map<string, LocalCadetRecord>();
    for (const rec of existingStore.records) {
      mergedById.set(rec.id, rec);
    }

    const failedRecords: Array<{ id: string; cadetNumber?: string; reason: string }> = [];
    const sampleChanges: SyncRecordChangeItem[] = [];
    let addedCount = 0;
    let updatedCount = 0;
    let unchangedCount = 0;
    let skippedNewerCount = 0;

    for (let i = 0; i < params.incomingRaw.length; i += 1) {
      const rawItem = params.incomingRaw[i];
      if (!rawItem || typeof rawItem !== "object" || Array.isArray(rawItem)) {
        failedRecords.push({ id: `row-${i + 1}`, reason: "Invalid record object structure" });
        continue;
      }
      if (hasPrototypePollutionKeys(rawItem)) {
        failedRecords.push({ id: `row-${i + 1}`, reason: "Disallowed prototype keys detected" });
        continue;
      }

      const stripped = stripForbiddenAndSecretKeys(rawItem as Record<string, any>);
      const normalized = buildPublicSafeLocalRecord(stripped);
      if (!normalized) {
        failedRecords.push({
          id: cleanStr((rawItem as any).id, 64) || `row-${i + 1}`,
          cadetNumber: cleanStr((rawItem as any).cadetNumber, 40) || undefined,
          reason: "Missing unique ID or cadet number/name",
        });
        continue;
      }

      const offKey = cleanStr(normalized.officialCadetNumber || normalized.cadetNumber, 40).toUpperCase();
      const matchedExisting =
        existingById.get(normalized.id) ||
        existingById.get(normalized.cadetProfileId) ||
        (offKey && !normalized.id.startsWith("CDR-") ? existingByCompositeNumber.get(offKey) : undefined);

      if (!matchedExisting) {
        mergedById.set(normalized.id, normalized);
        addedCount += 1;
        if (sampleChanges.length < 40) {
          sampleChanges.push({
            id: normalized.id,
            cadetNumber: normalized.cadetNumber,
            fullNameEnglish: normalized.fullNameEnglish,
            status: "added",
          });
        }
        continue;
      }

      // Preserve original historical cadet numbers unless explicitly replacing empty field
      const preservedRecord: LocalCadetRecord = {
        ...normalized,
        id: matchedExisting.id,
        cadetProfileId: matchedExisting.cadetProfileId || normalized.cadetProfileId,
        officialCadetNumber:
          matchedExisting.officialCadetNumber || normalized.officialCadetNumber,
        cadetNumber: matchedExisting.cadetNumber || normalized.cadetNumber,
        exCadetNumber: matchedExisting.exCadetNumber || normalized.exCadetNumber,
        photoUrl: normalized.photoUrl || matchedExisting.photoUrl || "",
      };

      const existingMs = Date.parse(matchedExisting.updatedAt || "");
      const incomingMs = Date.parse(preservedRecord.updatedAt || "");
      if (
        !params.forceOverwriteNewerLocal &&
        Number.isFinite(existingMs) &&
        Number.isFinite(incomingMs) &&
        existingMs > incomingMs
      ) {
        skippedNewerCount += 1;
        if (sampleChanges.length < 40) {
          sampleChanges.push({
            id: matchedExisting.id,
            cadetNumber: matchedExisting.cadetNumber,
            fullNameEnglish: matchedExisting.fullNameEnglish,
            status: "skipped_newer_local",
            reason: "Local snapshot has newer updatedAt timestamp",
          });
        }
        continue;
      }

      const prevFingerprint = JSON.stringify({ ...matchedExisting, updatedAt: "" });
      const nextFingerprint = JSON.stringify({ ...preservedRecord, updatedAt: "" });
      if (prevFingerprint === nextFingerprint) {
        unchangedCount += 1;
        continue;
      }

      mergedById.set(matchedExisting.id, preservedRecord);
      updatedCount += 1;
      if (sampleChanges.length < 40) {
        sampleChanges.push({
          id: preservedRecord.id,
          cadetNumber: preservedRecord.cadetNumber,
          fullNameEnglish: preservedRecord.fullNameEnglish,
          status: "updated",
        });
      }
    }

    const finalRecords = Array.from(mergedById.values()).sort((a, b) =>
      String(a.cadetNumber || "").localeCompare(String(b.cadetNumber || ""))
    );

    const nextVersion = Number(existingStore.metadata?.dataVersion || 0) + 1;
    const nowIso = new Date().toISOString();
    const nextMeta = buildMetadata(finalRecords, nextVersion, params.trigger, nowIso);
    const dataset: LocalCadetDataset = {
      metadata: nextMeta,
      records: finalRecords,
    };

    writeStoreAtomically(dataset);
    scheduleBirthdayHtmlRefresh(dataRootDir, params.trigger);

    const historyEntry: SyncHistoryEntry = {
      syncId: `sync_${Date.now()}_${crypto.randomBytes(3).toString("hex")}`,
      schemaVersion: LOCAL_CADET_SCHEMA_VERSION,
      startedAt: nowIso,
      completedAt: new Date().toISOString(),
      trigger: params.trigger,
      actorUid: params.actor.uid,
      actorName: params.actor.name,
      actorRole: params.actor.role,
      totalProcessed: params.incomingRaw.length,
      totalLocalRecords: finalRecords.length,
      addedCount,
      updatedCount,
      unchangedCount,
      skippedNewerCount,
      failedCount: failedRecords.length,
      backupFileName,
      dataVersion: nextVersion,
      failedRecords: failedRecords.slice(0, 50),
      sampleChanges,
    };

    appendSyncHistory(historyEntry);

    appendSectorLog({
      category: params.trigger === "firestore_sync" ? "SYNC_EVENT" : "EXPORT_IMPORT",
      type: params.trigger === "firestore_sync" ? "SYNC_FROM_FIRESTORE" : "JSON_IMPORT",
      details: `${params.trigger === "firestore_sync" ? "Synced Firestore -> Local Store" : "Imported JSON dataset"}: ${finalRecords.length} total (${addedCount} new, ${updatedCount} updated, ${failedRecords.length} failed). Backup: ${backupFileName}`,
      actorUid: params.actor.uid,
      actorName: params.actor.name,
      actorRole: params.actor.role,
      source: "express_sync",
      severity: failedRecords.length > 0 ? "warning" : "info",
    });

    return { dataset, summary: historyEntry };
  }

  // Initialize local JSON files immediately on startup
  ensureLocalStoreInitialized();

  // Dynamic serving of /data/cadets.json & /data/cadet-metadata.json (root & VITE_BASE_PATH)
  const rawBase = (process.env.VITE_BASE_PATH || "/").trim().replace(/^\/+|\/+$/g, "");
  const basePrefix = rawBase ? `/${rawBase}` : "";
  const dataMountPaths = basePrefix ? ["", basePrefix] : [""];

  for (const prefix of dataMountPaths) {
    app.get(`${prefix}/data/cadets.json`, (_req, res) => {
      const store = ensureLocalStoreInitialized();
      res.setHeader("Content-Type", "application/json; charset=utf-8");
      res.setHeader("Cache-Control", "no-store");
      return res.json({
        metadata: store.metadata,
        records: store.records,
      });
    });

    app.get(`${prefix}/data/cadet-metadata.json`, (_req, res) => {
      const store = ensureLocalStoreInitialized();
      res.setHeader("Content-Type", "application/json; charset=utf-8");
      res.setHeader("Cache-Control", "no-store");
      return res.json(store.metadata);
    });
  }

  // Public Non-PII Local Store Identify & Search Endpoint
  app.get("/api/local-cadets/identify", rateLimit(5 * 60 * 1000, 120), (req, res) => {
    const q = cleanStr(req.query?.q, 120);
    const mode = cleanStr(req.query?.mode || "auto", 30);
    const batch = cleanStr(req.query?.batch, 60).toLowerCase();
    const recordAudit = cleanStr(req.query?.audit, 10) !== "0";

    const store = ensureLocalStoreInitialized();
    const staleInfo = isOutdatedMetadata(store.metadata);

    if (!q && !batch) {
      return res.json({
        found: false,
        matches: [],
        totalMatches: 0,
        metadata: store.metadata,
        isOutdated: staleInfo.isOutdated,
        outdatedReason: staleInfo.reason,
        source: "local_store",
      });
    }

    const qLower = q.toLowerCase();
    const qTokens = qLower.split(/\s+/).filter((t) => t.length >= 2);
    const exactMatch = q ? findMatchForLookup(store.records, q) : null;
    const matches: Array<{ record: LocalCadetRecord; matchReason: string }> = [];

    for (const rec of store.records) {
      if (batch) {
        const batchBlob = `${rec.battalion} ${rec.joiningDate || ""} ${rec.platoon}`.toLowerCase();
        if (!batchBlob.includes(batch)) continue;
      }

      if (!qLower) {
        matches.push({ record: rec, matchReason: `${rec.battalion || batch} Batch match` });
        continue;
      }

      const cNum = (rec.cadetNumber || "").toLowerCase();
      const offNum = (rec.officialCadetNumber || "").toLowerCase();
      const curNum = (rec.currentProfileCadetNumber || "").toLowerCase();
      const exNum = (rec.exCadetNumber || "").toLowerCase();
      const idCard = (rec.idCardNumber || "").toLowerCase();
      const vrf = (rec.publicVerificationId || "").toLowerCase();
      const recId = (rec.id || "").toLowerCase();
      const en = (rec.fullNameEnglish || "").toLowerCase();
      const bn = (rec.fullNameBangla || "").toLowerCase();

      let reason = "";
      if (mode === "cadet_number") {
        if (cNum === qLower || offNum === qLower || curNum === qLower || idCard === qLower) {
          reason = "Exact Cadet Number match";
        } else if (exNum && exNum === qLower) {
          reason = "Ex-Cadet Number match";
        } else if (cNum.includes(qLower) || offNum.includes(qLower) || curNum.includes(qLower)) {
          reason = "Partial Cadet Number match";
        }
      } else if (mode === "ex_cadet_number") {
        if (exNum && (exNum === qLower || exNum.includes(qLower))) {
          reason = "Ex-Cadet Number match";
        }
      } else if (mode === "full_name") {
        if (
          en.includes(qLower) ||
          bn.includes(qLower) ||
          (qTokens.length > 0 && qTokens.every((t) => en.includes(t) || bn.includes(t)))
        ) {
          reason = "Full Name match";
        }
      } else {
        if (cNum === qLower || offNum === qLower || curNum === qLower || vrf === qLower || recId === qLower || idCard === qLower) {
          reason = "Exact Credential / Cadet Number match";
        } else if (exNum && exNum === qLower) {
          reason = "Exact Ex-Cadet Number match";
        } else if (cNum.includes(qLower) || offNum.includes(qLower) || exNum.includes(qLower)) {
          reason = "Partial Cadet Number match";
        } else if (
          en.includes(qLower) ||
          bn.includes(qLower) ||
          (qTokens.length > 0 && qTokens.every((t) => en.includes(t) || bn.includes(t)))
        ) {
          reason = "Full Name match";
        }
      }

      if (reason) {
        matches.push({ record: rec, matchReason: reason });
      }
    }

    matches.sort((a, b) => {
      const aExact = a.record.id === exactMatch?.id ? 0 : 1;
      const bExact = b.record.id === exactMatch?.id ? 0 : 1;
      return aExact - bExact;
    });

    if (recordAudit) {
      const top = exactMatch || matches[0]?.record;
      appendSectorLog({
        category: "CADET_IDENTIFY",
        type: "LOCAL_IDENTIFY_LOOKUP",
        details: top
          ? `Cadet Identify lookup matched ${top.fullNameEnglish} (${top.cadetNumber}) via local store.`
          : `Cadet Identify lookup returned 0 local matches for query "${maskPossiblePiiInText(q, 40)}".`,
        cadetId: top?.id,
        cadetNumber: top?.cadetNumber,
        cadetName: top?.fullNameEnglish,
        source: "local_store",
        severity: "info",
      });
    }

    return res.json({
      found: matches.length > 0,
      cadet: exactMatch || matches[0]?.record || null,
      matches: matches.slice(0, 25),
      totalMatches: matches.length,
      metadata: store.metadata,
      isOutdated: staleInfo.isOutdated,
      outdatedReason: staleInfo.reason,
      source: "local_store",
    });
  });

  // Public rate-limited logging for verification & identify checks triggered client-side
  app.post("/api/local-cadets/log-activity", rateLimit(5 * 60 * 1000, 90), (req, res) => {
    const body = req.body;
    if (!body || typeof body !== "object" || Array.isArray(body) || hasPrototypePollutionKeys(body)) {
      return res.status(400).json({ error: "Invalid log payload" });
    }
    const rawCat = cleanStr(body.category, 40);
    const category: SectorLogCategory =
      rawCat === "CADET_IDENTIFY" || rawCat === "VERIFICATION_CHECK"
        ? rawCat
        : "VERIFICATION_CHECK";

    const entry = appendSectorLog({
      category,
      type: cleanStr(body.type || "VERIFICATION_CHECK", 80),
      details: cleanStr(body.details || "Verification check recorded", 300),
      cadetId: cleanStr(body.cadetId, 120) || undefined,
      cadetNumber: cleanStr(body.cadetNumber, 40) || undefined,
      cadetName: cleanStr(body.cadetName, 120) || undefined,
      actorUid: "portal_client",
      actorName: "Cadet Identify / Verify Portal",
      actorRole: "client",
      source: body.source === "firestore" ? "firestore" : "local_store",
      severity: body.severity === "warning" ? "warning" : "info",
    });
    return res.status(201).json({ success: true, log: entry });
  });

  // Admin: Sync Status, History & Backups
  app.get("/api/admin/local-sync/status", requireAuth(adminRoleList), (_req, res) => {
    const store = ensureLocalStoreInitialized();
    const staleInfo = isOutdatedMetadata(store.metadata);
    const history = readSyncHistory();
    const backups = listBackups();
    return res.json({
      metadata: store.metadata,
      isOutdated: staleInfo.isOutdated,
      outdatedReason: staleInfo.reason,
      history,
      backups,
      latestRun: history[0] || null,
    });
  });

  // Admin: Sync from Firestore (read-only snapshot) into Local Store
  app.post("/api/admin/local-sync/sync", rateLimit(5 * 60 * 1000, 30), requireAuth(fullAdminRoles), (req: Request, res: Response) => {
    if (!verifySameOriginMutation(req)) {
      return res.status(403).json({ error: "Cross-origin request rejected" });
    }
    const body = req.body;
    if (!body || typeof body !== "object" || Array.isArray(body) || hasPrototypePollutionKeys(body)) {
      return res.status(400).json({ error: "Invalid synchronization payload" });
    }
    if (!Array.isArray(body.records)) {
      return res.status(400).json({ error: "Synchronization payload must include a records array" });
    }
    if (body.records.length > 10000) {
      return res.status(400).json({ error: "Record batch exceeds 10,000 item limit" });
    }

    const actor = (req as any).serverUser || {};
    const { dataset, summary } = applySynchronizationDataset({
      incomingRaw: body.records,
      trigger: "firestore_sync",
      actor: {
        uid: cleanStr(actor.uid || actor.id || "admin", 120),
        name: cleanStr(actor.name || actor.email || "Administrator", 120),
        role: cleanStr(actor.role || "admin", 40),
      },
      forceOverwriteNewerLocal: body.forceOverwriteNewerLocal === true,
      backupReason: "Automatic pre-Firestore-sync snapshot",
    });

    return res.json({
      success: true,
      metadata: dataset.metadata,
      summary,
      backups: listBackups(),
    });
  });

  // Admin: Export Local Store as JSON
  app.get("/api/admin/local-sync/export", requireAuth(fullAdminRoles), (req: Request, res: Response) => {
    const store = ensureLocalStoreInitialized();
    const actor = (req as any).serverUser || {};
    appendSectorLog({
      category: "EXPORT_IMPORT",
      type: "JSON_EXPORT",
      details: `Exported ${store.records.length} non-PII local cadet records (dataVersion ${store.metadata.dataVersion}).`,
      actorUid: cleanStr(actor.uid || actor.id || "admin", 120),
      actorName: cleanStr(actor.name || actor.email || "Administrator", 120),
      actorRole: cleanStr(actor.role || "admin", 40),
      source: "express_sync",
      severity: "info",
    });
    return res.json({
      exportedAt: new Date().toISOString(),
      metadata: store.metadata,
      records: store.records,
    });
  });

  // Admin: Validate & Import Exported JSON Dataset
  app.post("/api/admin/local-sync/import", rateLimit(5 * 60 * 1000, 20), requireAuth(fullAdminRoles), (req: Request, res: Response) => {
    if (!verifySameOriginMutation(req)) {
      return res.status(403).json({ error: "Cross-origin request rejected" });
    }
    const body = req.body;
    if (!body || typeof body !== "object" || Array.isArray(body) || hasPrototypePollutionKeys(body)) {
      return res.status(400).json({ error: "Malformed or unsafe JSON dataset payload" });
    }

    const rawDataset = body.dataset && typeof body.dataset === "object" ? body.dataset : body;
    const rawRecords = Array.isArray(rawDataset.records) ? rawDataset.records : null;
    if (!rawRecords || rawRecords.length === 0) {
      return res.status(400).json({ error: "Imported JSON must contain a non-empty 'records' array" });
    }
    if (rawDataset.metadata?.schemaVersion && cleanStr(rawDataset.metadata.schemaVersion, 20) !== LOCAL_CADET_SCHEMA_VERSION) {
      return res.status(400).json({
        error: `Unsupported schemaVersion '${cleanStr(rawDataset.metadata.schemaVersion, 20)}'. Expected '${LOCAL_CADET_SCHEMA_VERSION}'.`,
      });
    }

    const actor = (req as any).serverUser || {};
    const { dataset, summary } = applySynchronizationDataset({
      incomingRaw: rawRecords.map((r: any) =>
        r && typeof r === "object" ? { ...r, sourceCollection: "json_import" } : r
      ),
      trigger: "json_import",
      actor: {
        uid: cleanStr(actor.uid || actor.id || "admin", 120),
        name: cleanStr(actor.name || actor.email || "Administrator", 120),
        role: cleanStr(actor.role || "admin", 40),
      },
      forceOverwriteNewerLocal: body.forceOverwriteNewerLocal === true,
      backupReason: "Automatic pre-JSON-import snapshot",
    });

    return res.json({
      success: true,
      metadata: dataset.metadata,
      summary,
      backups: listBackups(),
    });
  });

  // Admin: Independent Logging Sector Endpoints
  app.get("/api/admin/local-sync/logs", requireAuth(adminRoleList), (_req, res) => {
    return res.json({
      logs: readSectorLogs(),
    });
  });

  app.post("/api/admin/local-sync/logs", rateLimit(5 * 60 * 1000, 120), requireAuth(adminRoleList), (req: Request, res: Response) => {
    if (!verifySameOriginMutation(req)) {
      return res.status(403).json({ error: "Cross-origin request rejected" });
    }
    const body = req.body;
    if (!body || typeof body !== "object" || Array.isArray(body) || hasPrototypePollutionKeys(body)) {
      return res.status(400).json({ error: "Invalid audit log payload" });
    }
    const actor = (req as any).serverUser || {};
    const rawCat = cleanStr(body.category, 40);
    const category: SectorLogCategory =
      rawCat === "CADET_IDENTIFY" ||
      rawCat === "VERIFICATION_CHECK" ||
      rawCat === "SYNC_EVENT" ||
      rawCat === "EXPORT_IMPORT"
        ? rawCat
        : "ADMIN_ACTION";

    const entry = appendSectorLog({
      category,
      type: cleanStr(body.type || "ADMIN_ACTION", 80),
      details: cleanStr(body.details || "", 360),
      cadetId: cleanStr(body.cadetId, 120) || undefined,
      cadetNumber: cleanStr(body.cadetNumber, 40) || undefined,
      cadetName: cleanStr(body.cadetName, 120) || undefined,
      actorUid: cleanStr(actor.uid || actor.id || "admin", 120),
      actorName: cleanStr(actor.name || actor.email || "Administrator", 120),
      actorRole: cleanStr(actor.role || "admin", 40),
      source: "express_sync",
      severity: body.severity === "error" || body.severity === "warning" ? body.severity : "info",
    });
    return res.status(201).json({ success: true, log: entry });
  });

  return {
    lookupPublicLocalCadet: (queryRaw: string) => {
      const store = ensureLocalStoreInitialized();
      return findMatchForLookup(store.records, queryRaw);
    },
    getMetadata: () => ensureLocalStoreInitialized().metadata,
  };
}
