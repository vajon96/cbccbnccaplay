import { PUBLIC_CENTRAL_CADET_REGISTRY } from "../data/publicCadetRegistry";
import { apiFetch, assetUrl, isJsonResponse } from "../lib/api";
import { CadetLifecycleStatus, PublicCadetVerificationRecord } from "../types/cadetProfile";
import {
  CadetSectorLogEntry,
  LOCAL_CADET_SCHEMA_VERSION,
  LOCAL_CADET_STALE_THRESHOLD_MS,
  LocalCadetDataset,
  LocalCadetMetadata,
  LocalCadetRecord,
  SectorLogCategory,
} from "../types/cadetSync";

const LOCAL_SNAPSHOT_STORAGE_KEY = "cbcc_local_cadet_store_v1";
const LOCAL_SECTOR_LOGS_STORAGE_KEY = "cbcc_cadet_sector_logs_v1";
const FORBIDDEN_KEYS = new Set(["__proto__", "constructor", "prototype"]);

export interface LocalStoreLoadResult {
  metadata: LocalCadetMetadata;
  records: LocalCadetRecord[];
  isOutdated: boolean;
  outdatedReason: string | null;
  cacheSource: "local_json" | "browser_cache" | "seed_fallback";
}

export interface LocalCadetSearchMatch {
  record: LocalCadetRecord;
  matchReason: string;
}

let inMemoryDataset: LocalCadetDataset | null = null;

function hasUnsafeKeys(obj: unknown, depth = 0): boolean {
  if (!obj || typeof obj !== "object" || depth > 6) return false;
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

function buildSeedFallbackDataset(): LocalCadetDataset {
  const records: LocalCadetRecord[] = PUBLIC_CENTRAL_CADET_REGISTRY.map((entry) => ({
    id: entry.id,
    cadetProfileId: entry.cadetProfileId || entry.id,
    publicVerificationId: entry.publicVerificationId,
    cadetNumber: entry.cadetNumber,
    officialCadetNumber: entry.officialCadetNumber || entry.cadetNumber,
    currentProfileCadetNumber: entry.currentProfileCadetNumber || entry.cadetNumber,
    exCadetNumber: entry.exCadetNumber || "",
    idCardNumber: entry.idCardNumber || "",
    fullNameEnglish: entry.fullNameEnglish,
    fullNameBangla: entry.fullNameBangla || "",
    photoUrl: entry.publicPhotoApproved ? entry.photoUrl || "" : "",
    publicPhotoApproved: Boolean(entry.publicPhotoApproved),
    wing: entry.wing || "Army Wing",
    regiment: entry.regiment || "BNCC",
    battalion: entry.battalion || "",
    company: entry.company || "Cox's Bazar City College",
    institution: entry.institution || "Cox's Bazar City College",
    platoon: entry.platoon || "",
    currentRank: entry.currentRank || "Cadet",
    currentAppointment: entry.currentAppointment || "",
    cadetStatus: entry.cadetStatus,
    isFormerCadet: entry.cadetStatus === "Ex-Cadet",
    verificationStatus: entry.verificationStatus,
    joiningDate: entry.joiningDate || "",
    endDate: entry.endDate || "",
    claimStatus: "UNCLAIMED",
    updatedAt: entry.updatedAt || "2026-11-30T14:46:00.000Z",
    sourceCollection: "seed_registry",
  }));

  return {
    metadata: {
      schemaVersion: LOCAL_CADET_SCHEMA_VERSION,
      dataVersion: 1,
      lastSyncedAt: "2026-11-30T14:46:00.000Z",
      lastSyncTrigger: "seed",
      recordCount: records.length,
      currentCadetCount: records.filter((r) => !r.isFormerCadet).length,
      exCadetCount: records.filter((r) => r.isFormerCadet).length,
      revokedCount: records.filter((r) => r.verificationStatus === "Revoked").length,
      checksum: "seed-fallback",
      sourceDatabase: "cbcc-bncc-portal-db",
    },
    records,
  };
}

function validateDatasetShape(raw: any): LocalCadetDataset | null {
  if (!raw || typeof raw !== "object" || Array.isArray(raw)) return null;
  if (hasUnsafeKeys(raw)) return null;
  if (!Array.isArray(raw.records) || !raw.metadata || typeof raw.metadata !== "object") {
    return null;
  }
  const cleanRecords: LocalCadetRecord[] = [];
  for (const r of raw.records) {
    if (!r || typeof r !== "object" || !r.id || (!r.cadetNumber && !r.fullNameEnglish)) continue;
    cleanRecords.push({
      id: String(r.id),
      cadetProfileId: String(r.cadetProfileId || r.id),
      publicVerificationId: String(r.publicVerificationId || `BNCC-VRF-${r.cadetNumber || r.id}`),
      cadetNumber: String(r.cadetNumber || ""),
      officialCadetNumber: r.officialCadetNumber ? String(r.officialCadetNumber) : undefined,
      currentProfileCadetNumber: r.currentProfileCadetNumber ? String(r.currentProfileCadetNumber) : undefined,
      exCadetNumber: r.exCadetNumber ? String(r.exCadetNumber) : "",
      idCardNumber: r.idCardNumber ? String(r.idCardNumber) : "",
      fullNameEnglish: String(r.fullNameEnglish || ""),
      fullNameBangla: r.fullNameBangla ? String(r.fullNameBangla) : "",
      photoUrl: r.publicPhotoApproved && r.photoUrl ? String(r.photoUrl) : "",
      publicPhotoApproved: Boolean(r.publicPhotoApproved),
      wing: String(r.wing || "Army Wing"),
      regiment: String(r.regiment || "BNCC"),
      battalion: String(r.battalion || ""),
      company: String(r.company || "Cox's Bazar City College"),
      institution: String(r.institution || "Cox's Bazar City College"),
      platoon: String(r.platoon || ""),
      currentRank: String(r.currentRank || "Cadet"),
      currentAppointment: r.currentAppointment ? String(r.currentAppointment) : "",
      cadetStatus: String(r.cadetStatus || "Active Cadet"),
      isFormerCadet: Boolean(r.isFormerCadet || /ex-cadet|retired|former/i.test(String(r.cadetStatus || ""))),
      verificationStatus:
        r.verificationStatus === "Revoked" || r.verificationStatus === "Pending"
          ? r.verificationStatus
          : "Verified",
      joiningDate: r.joiningDate ? String(r.joiningDate) : "",
      endDate: r.endDate ? String(r.endDate) : "",
      claimStatus:
        r.claimStatus === "CLAIMED" || r.claimStatus === "PENDING_CLAIM"
          ? r.claimStatus
          : "UNCLAIMED",
      updatedAt: String(r.updatedAt || new Date().toISOString()),
      sourceCollection: r.sourceCollection,
    });
  }
  return {
    metadata: {
      schemaVersion: String(raw.metadata.schemaVersion || LOCAL_CADET_SCHEMA_VERSION),
      dataVersion: Number(raw.metadata.dataVersion || 1),
      lastSyncedAt: String(raw.metadata.lastSyncedAt || new Date().toISOString()),
      lastSyncTrigger: raw.metadata.lastSyncTrigger || "seed",
      recordCount: cleanRecords.length,
      currentCadetCount: Number(
        raw.metadata.currentCadetCount ?? cleanRecords.filter((x) => !x.isFormerCadet).length
      ),
      exCadetCount: Number(
        raw.metadata.exCadetCount ?? cleanRecords.filter((x) => x.isFormerCadet).length
      ),
      revokedCount: Number(
        raw.metadata.revokedCount ?? cleanRecords.filter((x) => x.verificationStatus === "Revoked").length
      ),
      checksum: String(raw.metadata.checksum || ""),
      sourceDatabase: String(raw.metadata.sourceDatabase || "cbcc-bncc-portal-db"),
    },
    records: cleanRecords,
  };
}

export function isLocalDataOutdated(metadata: LocalCadetMetadata): {
  isOutdated: boolean;
  reason: string | null;
} {
  const lastMs = Date.parse(metadata.lastSyncedAt || "");
  if (!Number.isFinite(lastMs)) {
    return { isOutdated: true, reason: "Local store synchronization date unavailable." };
  }
  if (metadata.lastSyncTrigger === "seed") {
    return {
      isOutdated: true,
      reason: "Using static initial seed snapshot; Admin Firestore sync has not been executed yet.",
    };
  }
  if (Date.now() - lastMs > LOCAL_CADET_STALE_THRESHOLD_MS) {
    return {
      isOutdated: true,
      reason: "Local snapshot is older than 24 hours. Refresh when online.",
    };
  }
  return { isOutdated: false, reason: null };
}

function readBrowserCachedDataset(): LocalCadetDataset | null {
  if (typeof window === "undefined") return null;
  try {
    const raw = window.localStorage.getItem(LOCAL_SNAPSHOT_STORAGE_KEY);
    if (!raw) return null;
    return validateDatasetShape(JSON.parse(raw));
  } catch {
    return null;
  }
}

export function saveLocalSnapshotFromSync(dataset: LocalCadetDataset): void {
  const validated = validateDatasetShape(dataset);
  if (!validated) return;
  inMemoryDataset = validated;
  if (typeof window !== "undefined") {
    try {
      window.localStorage.setItem(LOCAL_SNAPSHOT_STORAGE_KEY, JSON.stringify(validated));
    } catch {
      // Ignore quota exceeded
    }
  }
}

function reconcileBrowserSeedCache(dataset: LocalCadetDataset): LocalCadetDataset {
  if (
    dataset.metadata.lastSyncTrigger !== "seed" ||
    dataset.records.length >= PUBLIC_CENTRAL_CADET_REGISTRY.length
  ) {
    return dataset;
  }
  const seed = buildSeedFallbackDataset();
  const existingIds = new Set(dataset.records.map((r) => r.id));
  const merged = [...dataset.records];
  let added = false;
  for (const rec of seed.records) {
    if (!existingIds.has(rec.id)) {
      merged.push(rec);
      existingIds.add(rec.id);
      added = true;
    }
  }
  if (!added) return dataset;
  return {
    metadata: {
      ...dataset.metadata,
      recordCount: merged.length,
      currentCadetCount: merged.filter((r) => !r.isFormerCadet).length,
      exCadetCount: merged.filter((r) => r.isFormerCadet).length,
      revokedCount: merged.filter((r) => r.verificationStatus === "Revoked").length,
      lastSyncedAt: seed.metadata.lastSyncedAt,
    },
    records: merged,
  };
}

export async function loadLocalCadetStore(forceRefresh = false): Promise<LocalStoreLoadResult> {
  if (!forceRefresh && inMemoryDataset) {
    const stale = isLocalDataOutdated(inMemoryDataset.metadata);
    return {
      metadata: inMemoryDataset.metadata,
      records: inMemoryDataset.records,
      isOutdated: stale.isOutdated,
      outdatedReason: stale.reason,
      cacheSource: "local_json",
    };
  }

  try {
    const url = assetUrl("/data/cadets.json");
    const res = await fetch(url, { cache: forceRefresh ? "no-store" : "no-cache" });
    const ct = String(res.headers.get("content-type") || "").toLowerCase();
    if (res.ok && ct.includes("application/json")) {
      const parsed = validateDatasetShape(await res.json());
      if (parsed) {
        const reconciled = reconcileBrowserSeedCache(parsed);
        saveLocalSnapshotFromSync(reconciled);
        const stale = isLocalDataOutdated(reconciled.metadata);
        return {
          metadata: reconciled.metadata,
          records: reconciled.records,
          isOutdated: stale.isOutdated,
          outdatedReason: stale.reason,
          cacheSource: "local_json",
        };
      }
    }
  } catch {
    // Offline or unreachable static JSON: fall back safely to browser cache / seed
  }

  const cached = readBrowserCachedDataset();
  if (cached) {
    const reconciled = reconcileBrowserSeedCache(cached);
    inMemoryDataset = reconciled;
    const stale = isLocalDataOutdated(reconciled.metadata);
    return {
      metadata: reconciled.metadata,
      records: reconciled.records,
      isOutdated: stale.isOutdated,
      outdatedReason: stale.reason,
      cacheSource: "browser_cache",
    };
  }

  const seed = buildSeedFallbackDataset();
  inMemoryDataset = seed;
  const stale = isLocalDataOutdated(seed.metadata);
  return {
    metadata: seed.metadata,
    records: seed.records,
    isOutdated: stale.isOutdated,
    outdatedReason: stale.reason,
    cacheSource: "seed_fallback",
  };
}

function normalizeLifecycleStatus(raw: string, isFormer: boolean): CadetLifecycleStatus {
  const val = String(raw || "").trim().toLowerCase();
  if (val === "suspended") return "Suspended";
  if (val === "inactive") return "Inactive";
  if (val === "pending cadet verification" || val === "pending") return "Pending Cadet Verification";
  if (val === "ex-cadet" || isFormer || /ex-cadet|retired|former/i.test(val)) return "Ex-Cadet";
  if (val === "applicant") return "Applicant";
  if (val === "standard user") return "Standard User";
  return "Active Cadet";
}

export function localRecordToPublicVerification(
  rec: LocalCadetRecord
): PublicCadetVerificationRecord {
  return {
    id: rec.id,
    cadetProfileId: rec.cadetProfileId || rec.id,
    publicVerificationId: rec.publicVerificationId,
    cadetNumber: rec.cadetNumber,
    officialCadetNumber: rec.officialCadetNumber,
    currentProfileCadetNumber: rec.currentProfileCadetNumber,
    idCardNumber: rec.idCardNumber,
    fullNameEnglish: rec.fullNameEnglish,
    fullNameBangla: rec.fullNameBangla,
    photoUrl: rec.publicPhotoApproved ? rec.photoUrl || "" : "",
    publicPhotoApproved: rec.publicPhotoApproved,
    wing: rec.wing,
    regiment: rec.regiment,
    battalion: rec.battalion,
    company: rec.company,
    institution: rec.institution,
    platoon: rec.platoon,
    currentRank: rec.currentRank,
    currentAppointment: rec.currentAppointment,
    cadetStatus: normalizeLifecycleStatus(rec.cadetStatus, rec.isFormerCadet),
    verificationStatus: rec.verificationStatus,
    joiningDate: rec.joiningDate,
    endDate: rec.endDate,
    updatedAt: rec.updatedAt,
  };
}

export function maskSensitiveText(raw: string): string {
  return String(raw || "")
    .replace(/[A-Z0-9._%+-]+@[A-Z0-9.-]+\.[A-Z]{2,}/gi, "[redacted-email]")
    .replace(/\b(?:\+?880|0)1[3-9]\d{8}\b/g, "[redacted-phone]")
    .slice(0, 320);
}

export function getLocalClientSectorLogs(): CadetSectorLogEntry[] {
  if (typeof window === "undefined") return [];
  try {
    const raw = window.localStorage.getItem(LOCAL_SECTOR_LOGS_STORAGE_KEY);
    if (!raw) return [];
    const parsed = JSON.parse(raw);
    return Array.isArray(parsed) ? parsed : [];
  } catch {
    return [];
  }
}

export async function recordLocalSectorLog(params: {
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
}): Promise<CadetSectorLogEntry> {
  const entry: CadetSectorLogEntry = {
    id: `cslog_${Date.now()}_${Math.random().toString(36).slice(2, 7)}`,
    category: params.category,
    type: String(params.type || "SYSTEM_EVENT").slice(0, 80),
    details: maskSensitiveText(params.details),
    cadetId: params.cadetId ? String(params.cadetId).slice(0, 120) : undefined,
    cadetNumber: params.cadetNumber ? String(params.cadetNumber).slice(0, 40) : undefined,
    cadetName: params.cadetName ? String(params.cadetName).slice(0, 120) : undefined,
    actorUid: String(params.actorUid || "portal_user").slice(0, 120),
    actorName: String(params.actorName || "Portal User").slice(0, 120),
    actorRole: String(params.actorRole || "guest").slice(0, 60),
    source: params.source || "local_store",
    severity: params.severity || "info",
    timestamp: new Date().toISOString(),
  };

  if (typeof window !== "undefined") {
    try {
      const existing = getLocalClientSectorLogs();
      const next = [entry, ...existing].slice(0, 250);
      window.localStorage.setItem(LOCAL_SECTOR_LOGS_STORAGE_KEY, JSON.stringify(next));
    } catch {
      // Ignore storage quota errors
    }
  }

  // Non-blocking mirror to Express sector log file when available
  void apiFetch("/api/local-cadets/log-activity", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(entry),
  }).catch(() => {});

  return entry;
}

export async function searchLocalCadets(params: {
  query: string;
  searchBy?: "auto" | "cadet_number" | "ex_cadet_number" | "full_name";
  batch?: string;
  forceRefresh?: boolean;
  recordAudit?: boolean;
}): Promise<{
  results: LocalCadetSearchMatch[];
  totalMatches: number;
  ambiguousMultiple: boolean;
  metadata: LocalCadetMetadata;
  isOutdated: boolean;
  outdatedReason: string | null;
}> {
  const cleanQ = String(params.query || "").trim();
  const mode = params.searchBy || "auto";
  const cleanBatch = String(params.batch || "").trim().toLowerCase();

  // Try Express local-store identify endpoint first if available (keeps server audit centralized)
  if (!params.forceRefresh && (cleanQ || cleanBatch)) {
    try {
      const apiPath = `/api/local-cadets/identify?q=${encodeURIComponent(cleanQ)}&mode=${encodeURIComponent(mode)}&batch=${encodeURIComponent(cleanBatch)}&audit=${params.recordAudit === false ? "0" : "1"}`;
      const res = await apiFetch(apiPath, { cache: "no-store" });
      if (res.ok && isJsonResponse(res)) {
        const data = await res.json();
        if (data && Array.isArray(data.matches) && data.metadata) {
          return {
            results: data.matches,
            totalMatches: Number(data.totalMatches || data.matches.length),
            ambiguousMultiple: Number(data.totalMatches || data.matches.length) > 1,
            metadata: data.metadata,
            isOutdated: Boolean(data.isOutdated),
            outdatedReason: data.outdatedReason || null,
          };
        }
      }
    } catch {
      // Fall back seamlessly to local /data/cadets.json or offline browser snapshot
    }
  }

  const store = await loadLocalCadetStore(Boolean(params.forceRefresh));
  const qLower = cleanQ.toLowerCase();
  const qTokens = qLower.split(/\s+/).filter((t) => t.length >= 2);
  const matched: LocalCadetSearchMatch[] = [];

  for (const rec of store.records) {
    if (cleanBatch) {
      const batchBlob = `${rec.battalion} ${rec.joiningDate || ""} ${rec.platoon}`.toLowerCase();
      if (!batchBlob.includes(cleanBatch)) continue;
    }

    if (!qLower) {
      if (cleanBatch) {
        matched.push({ record: rec, matchReason: `${rec.battalion || cleanBatch} Batch match` });
      }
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

    if (reason) matched.push({ record: rec, matchReason: reason });
  }

  matched.sort((a, b) => {
    const aExact =
      a.record.cadetNumber.toLowerCase() === qLower ||
      (a.record.officialCadetNumber || "").toLowerCase() === qLower
        ? 0
        : 1;
    const bExact =
      b.record.cadetNumber.toLowerCase() === qLower ||
      (b.record.officialCadetNumber || "").toLowerCase() === qLower
        ? 0
        : 1;
    return aExact - bExact;
  });

  if (params.recordAudit !== false && cleanQ) {
    const top = matched[0]?.record;
    void recordLocalSectorLog({
      category: "CADET_IDENTIFY",
      type: "LOCAL_IDENTIFY_LOOKUP",
      details: top
        ? `Cadet Identify lookup matched ${top.fullNameEnglish} (${top.cadetNumber}) from local JSON store.`
        : `Cadet Identify lookup found 0 matches in local JSON store for "${cleanQ.slice(0, 40)}".`,
      cadetId: top?.id,
      cadetNumber: top?.cadetNumber,
      cadetName: top?.fullNameEnglish,
      source: "local_store",
      severity: "info",
    });
  }

  return {
    results: matched.slice(0, 25),
    totalMatches: matched.length,
    ambiguousMultiple: matched.length > 1,
    metadata: store.metadata,
    isOutdated: store.isOutdated,
    outdatedReason: store.outdatedReason,
  };
}

export async function verifyLocalCadet(
  queryStr: string,
  options?: { forceRefresh?: boolean; recordAudit?: boolean }
): Promise<{
  cadet: PublicCadetVerificationRecord | null;
  metadata: LocalCadetMetadata;
  isOutdated: boolean;
  outdatedReason: string | null;
}> {
  const clean = String(queryStr || "").trim().toUpperCase();
  const store = await loadLocalCadetStore(Boolean(options?.forceRefresh));

  if (!clean) {
    return {
      cadet: null,
      metadata: store.metadata,
      isOutdated: store.isOutdated,
      outdatedReason: store.outdatedReason,
    };
  }

  const primary = store.records.find((r) => {
    const keys = [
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
    return keys.some((k) => String(k || "").trim().toUpperCase() === clean);
  });

  const match =
    primary ||
    store.records.find(
      (r) => String(r.exCadetNumber || "").trim().toUpperCase() === clean
    ) ||
    null;

  const publicRecord = match ? localRecordToPublicVerification(match) : null;

  if (options?.recordAudit !== false) {
    void recordLocalSectorLog({
      category: "VERIFICATION_CHECK",
      type: publicRecord ? "CADET_VERIFIED_LOCAL" : "CADET_VERIFY_NOT_FOUND",
      details: publicRecord
        ? `Verified credential ${publicRecord.cadetNumber} (${publicRecord.fullNameEnglish}) from local snapshot v${store.metadata.dataVersion}.`
        : `No matching credential found in local store for "${clean.slice(0, 40)}".`,
      cadetId: publicRecord?.id,
      cadetNumber: publicRecord?.cadetNumber,
      cadetName: publicRecord?.fullNameEnglish,
      source: "local_store",
      severity: publicRecord ? "info" : "warning",
    });
  }

  return {
    cadet: publicRecord,
    metadata: store.metadata,
    isOutdated: store.isOutdated,
    outdatedReason: store.outdatedReason,
  };
}

export async function lookupLocalCadetForLog(
  identifier: string
): Promise<LocalCadetRecord | null> {
  const clean = String(identifier || "").trim().toUpperCase();
  if (!clean) return null;
  const store = await loadLocalCadetStore(false);
  return (
    store.records.find(
      (r) =>
        r.id.toUpperCase() === clean ||
        r.cadetProfileId.toUpperCase() === clean ||
        r.cadetNumber.toUpperCase() === clean ||
        (r.officialCadetNumber || "").toUpperCase() === clean ||
        (r.publicVerificationId || "").toUpperCase() === clean
    ) || null
  );
}
