import {
  OperationType,
  auth,
  collection,
  db,
  doc,
  getDocFromServer,
  getDocs,
  reportFirestoreListenerError,
  verifyFirestoreConfigReachable,
} from "../firebase";
import { apiFetch, isJsonResponse } from "../lib/api";
import { getServerAuthHeaders, getSession } from "../lib/auth";
import {
  CadetSectorLogEntry,
  LOCAL_CADET_SCHEMA_VERSION,
  LocalCadetDataset,
  LocalCadetMetadata,
  LocalSyncBackupInfo,
  LocalSyncStatusResponse,
  SectorLogCategory,
  SyncHistoryEntry,
  SyncRunSummary,
} from "../types/cadetSync";
import { loadLocalCadetStore, saveLocalSnapshotFromSync } from "./cadetLocalStore";

const FORBIDDEN_KEYS = new Set(["__proto__", "constructor", "prototype"]);

function hasUnsafeKeys(obj: unknown, depth = 0): boolean {
  if (!obj || typeof obj !== "object" || depth > 8) return false;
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

export async function checkFirestoreConnection(): Promise<{
  connected: boolean;
  latencyMs: number;
  message: string;
}> {
  if (typeof navigator !== "undefined" && navigator.onLine === false) {
    return {
      connected: false,
      latencyMs: 0,
      message: "Browser is offline — running in local store mode.",
    };
  }
  const started = Date.now();
  const probe = await verifyFirestoreConfigReachable();
  if (probe !== "valid") {
    return {
      connected: false,
      latencyMs: Date.now() - started,
      message:
        probe === "invalid_config"
          ? "Invalid Firebase configuration — check firebase-applet-config.json."
          : "Firestore unreachable / offline — local JSON store remains active.",
    };
  }
  try {
    await getDocFromServer(doc(db, "test", "connection"));
    return {
      connected: true,
      latencyMs: Date.now() - started,
      message: "Connected to Firestore (cbcc-bncc-portal-db)",
    };
  } catch (err: any) {
    const msg = String(err?.message || "Firestore connection unavailable");
    if (msg.toLowerCase().includes("permission")) {
      // Server responded (rules check reached Firestore server), so transport is connected
      return {
        connected: true,
        latencyMs: Date.now() - started,
        message: "Connected to Firestore (cbcc-bncc-portal-db)",
      };
    }
    reportFirestoreListenerError(err, OperationType.GET, "test/connection");
    return {
      connected: false,
      latencyMs: Date.now() - started,
      message: msg.includes("offline")
        ? "Firestore unreachable / offline — local JSON store remains active."
        : msg,
    };
  }
}

export async function fetchLocalSyncStatus(): Promise<LocalSyncStatusResponse> {
  try {
    const headers = await getServerAuthHeaders();
    const res = await apiFetch("/api/admin/local-sync/status", {
      headers,
      credentials: "include",
    });
    if (res.ok && isJsonResponse(res)) {
      const data = await res.json();
      if (data?.metadata) {
        return data as LocalSyncStatusResponse;
      }
    }
  } catch {
    // Fall back to static/client metadata when backend is unreachable
  }

  const localStore = await loadLocalCadetStore(false);
  return {
    metadata: localStore.metadata,
    isOutdated: localStore.isOutdated,
    outdatedReason: localStore.outdatedReason,
    history: [],
    backups: [],
    latestRun: null,
  };
}

function projectFirestoreDocToSyncRecord(
  docId: string,
  data: Record<string, any>,
  sourceCollection: "central_cadet_records" | "cadet_profiles" | "public_cadet_verifications"
): Record<string, any> {
  const cadetNumber = String(
    data.cadetNumber || data.currentProfileCadetNumber || data.officialCadetNumber || ""
  ).trim();
  const officialCadetNumber = String(
    data.officialCadetNumber || data.cadetNumber || ""
  ).trim();
  const isFormer =
    typeof data.isFormerCadet === "boolean"
      ? data.isFormerCadet
      : /ex-cadet|retired|former|completed/i.test(
          String(data.cadetStatus || data.currentOrFormerStatus || "")
        );

  const publicPhotoApproved =
    typeof data.publicPhotoApproved === "boolean"
      ? data.publicPhotoApproved
      : data.photoApprovalStatus !== "REJECTED";

  const photoUrl = publicPhotoApproved
    ? String(
        data.currentPhotoUrl ||
          data.photoUrl ||
          data.originalPhotoUrl ||
          data.profilePhotoUrl ||
          ""
      ).trim()
    : "";

  const updatedAtRaw = data.updatedAt?.toDate
    ? data.updatedAt.toDate().toISOString()
    : data.updatedAt || data.createdAt || new Date().toISOString();

  return {
    id: String(data.internalRecordId || data.cadetProfileId || data.id || docId),
    cadetProfileId: String(data.cadetProfileId || data.internalRecordId || docId),
    publicVerificationId: String(
      data.publicVerificationId ||
        (officialCadetNumber ? `BNCC-VRF-${officialCadetNumber}` : `BNCC-VRF-${cadetNumber || docId}`)
    ),
    cadetNumber,
    officialCadetNumber,
    currentProfileCadetNumber: String(data.currentProfileCadetNumber || cadetNumber),
    exCadetNumber: String(data.exCadetNumber || ""),
    idCardNumber: String(data.idCardNumber || ""),
    fullNameEnglish: String(data.fullNameEnglish || data.fullName || "").trim(),
    fullNameBangla: String(data.fullNameBangla || data.banglaName || "").trim(),
    photoUrl,
    publicPhotoApproved,
    wing: String(data.wing || "Army Wing").trim(),
    regiment: String(data.regiment || "BNCC").trim(),
    battalion: String(data.battalion || data.batch || "").trim(),
    company: String(data.company || "Cox's Bazar City College").trim(),
    institution: String(data.institution || "Cox's Bazar City College").trim(),
    platoon: String(data.platoon || data.platoonResponsibility || "").trim(),
    currentRank: String(data.currentRank || data.rank || "Cadet").trim(),
    currentAppointment: String(data.currentAppointment || data.previousDesignation || "").trim(),
    cadetStatus: String(
      data.cadetStatus || data.currentOrFormerStatus || (isFormer ? "Ex-Cadet" : "Active Cadet")
    ).trim(),
    isFormerCadet: isFormer,
    verificationStatus: String(data.verificationStatus || "Verified").trim(),
    joiningDate: String(data.joiningDate || data.servicePeriod || data.batch || "").trim(),
    endDate: String(data.endDate || (isFormer ? "Completed" : "")).trim(),
    claimStatus: String(data.claimStatus || "UNCLAIMED").trim(),
    updatedAt: String(updatedAtRaw),
    sourceCollection,
  };
}

export async function syncFromFirestoreToLocalStore(options?: {
  forceOverwriteNewerLocal?: boolean;
}): Promise<{
  metadata: LocalCadetMetadata;
  summary: SyncRunSummary;
  backups: LocalSyncBackupInfo[];
}> {
  if (!auth.currentUser || auth.currentUser.isAnonymous) {
    throw new Error(
      "Please sign in with an authenticated Admin Firebase account before syncing from Firestore."
    );
  }

  // Strictly READ-ONLY reads from Firestore — never write, overwrite, or delete Firestore records!
  const collectedById = new Map<string, Record<string, any>>();
  const readErrors: string[] = [];

  const sourceDefs: Array<{
    name: "central_cadet_records" | "cadet_profiles" | "public_cadet_verifications";
  }> = [
    { name: "central_cadet_records" },
    { name: "cadet_profiles" },
    { name: "public_cadet_verifications" },
  ];

  for (const src of sourceDefs) {
    try {
      const snap = await getDocs(collection(db, src.name));
      snap.docs.forEach((docSnap) => {
        const projected = projectFirestoreDocToSyncRecord(
          docSnap.id,
          docSnap.data() as Record<string, any>,
          src.name
        );
        if (!projected.id || (!projected.cadetNumber && !projected.fullNameEnglish)) return;
        const existing = collectedById.get(projected.id);
        if (!existing) {
          collectedById.set(projected.id, projected);
        } else {
          // Prefer central_cadet_records / cadet_profiles richer institutional fields while preserving non-empty fields
          collectedById.set(projected.id, {
            ...existing,
            ...projected,
            officialCadetNumber:
              existing.officialCadetNumber || projected.officialCadetNumber,
            cadetNumber: existing.cadetNumber || projected.cadetNumber,
            exCadetNumber: existing.exCadetNumber || projected.exCadetNumber,
            photoUrl: projected.photoUrl || existing.photoUrl || "",
            fullNameBangla: projected.fullNameBangla || existing.fullNameBangla || "",
          });
        }
      });
    } catch (err: any) {
      reportFirestoreListenerError(err, OperationType.LIST, src.name);
      readErrors.push(`${src.name}: ${err?.message || "read denied"}`);
    }
  }

  const records = Array.from(collectedById.values());
  if (records.length === 0 && readErrors.length > 0) {
    throw new Error(`Could not read Firestore collections (${readErrors.join("; ")})`);
  }

  const headers = await getServerAuthHeaders({ "Content-Type": "application/json" });
  const res = await apiFetch("/api/admin/local-sync/sync", {
    method: "POST",
    headers,
    credentials: "include",
    body: JSON.stringify({
      records,
      forceOverwriteNewerLocal: Boolean(options?.forceOverwriteNewerLocal),
      readErrors,
    }),
  });

  if (!isJsonResponse(res)) {
    throw new Error("Synchronization endpoint requires the active Node/Express backend server.");
  }

  const data = await res.json().catch(() => ({}));
  if (!res.ok || !data?.success) {
    throw new Error(data?.error || "Synchronization failed on backend server.");
  }

  // Refresh client local JSON snapshot immediately
  const reloaded = await loadLocalCadetStore(true);
  saveLocalSnapshotFromSync({
    metadata: data.metadata || reloaded.metadata,
    records: reloaded.records,
  });

  return {
    metadata: data.metadata,
    summary: data.summary,
    backups: Array.isArray(data.backups) ? data.backups : [],
  };
}

export async function exportLocalCadetsJson(): Promise<void> {
  let exportPayload: any = null;
  try {
    const headers = await getServerAuthHeaders();
    const res = await apiFetch("/api/admin/local-sync/export", {
      headers,
      credentials: "include",
    });
    if (res.ok && isJsonResponse(res)) {
      exportPayload = await res.json();
    }
  } catch {
    // Fallback to loaded client local dataset
  }

  if (!exportPayload) {
    const localStore = await loadLocalCadetStore(false);
    exportPayload = {
      exportedAt: new Date().toISOString(),
      metadata: localStore.metadata,
      records: localStore.records,
    };
  }

  const blob = new Blob([JSON.stringify(exportPayload, null, 2)], {
    type: "application/json;charset=utf-8",
  });
  const url = URL.createObjectURL(blob);
  const a = document.createElement("a");
  const stamp = new Date().toISOString().slice(0, 10);
  a.href = url;
  a.download = `cbcc-bncc-cadets-local-v${exportPayload?.metadata?.dataVersion || 1}-${stamp}.json`;
  document.body.appendChild(a);
  a.click();
  document.body.removeChild(a);
  URL.revokeObjectURL(url);
}

export async function importLocalCadetsJson(
  jsonText: string,
  options?: { forceOverwriteNewerLocal?: boolean }
): Promise<{
  metadata: LocalCadetMetadata;
  summary: SyncRunSummary;
  backups: LocalSyncBackupInfo[];
}> {
  let parsed: any;
  try {
    parsed = JSON.parse(jsonText);
  } catch {
    throw new Error("Invalid JSON syntax. Please select a valid exported JSON file.");
  }

  if (!parsed || typeof parsed !== "object" || Array.isArray(parsed)) {
    throw new Error("Imported JSON must be a structured dataset object containing metadata and records.");
  }
  if (hasUnsafeKeys(parsed)) {
    throw new Error("Rejected JSON file due to unsafe object prototype keys.");
  }

  const datasetObj = parsed.dataset && typeof parsed.dataset === "object" ? parsed.dataset : parsed;
  if (!Array.isArray(datasetObj.records) || datasetObj.records.length === 0) {
    throw new Error("Imported JSON must contain a non-empty 'records' array.");
  }
  if (
    datasetObj.metadata?.schemaVersion &&
    String(datasetObj.metadata.schemaVersion) !== LOCAL_CADET_SCHEMA_VERSION
  ) {
    throw new Error(
      `Schema version mismatch: found '${datasetObj.metadata.schemaVersion}', expected '${LOCAL_CADET_SCHEMA_VERSION}'.`
    );
  }

  const headers = await getServerAuthHeaders({ "Content-Type": "application/json" });
  const res = await apiFetch("/api/admin/local-sync/import", {
    method: "POST",
    headers,
    credentials: "include",
    body: JSON.stringify({
      dataset: datasetObj as LocalCadetDataset,
      forceOverwriteNewerLocal: Boolean(options?.forceOverwriteNewerLocal),
    }),
  });

  if (!isJsonResponse(res)) {
    throw new Error("Import endpoint requires the active Node/Express backend server.");
  }
  const data = await res.json().catch(() => ({}));
  if (!res.ok || !data?.success) {
    throw new Error(data?.error || "Failed to import JSON dataset.");
  }

  const reloaded = await loadLocalCadetStore(true);
  saveLocalSnapshotFromSync({
    metadata: data.metadata || reloaded.metadata,
    records: reloaded.records,
  });

  return {
    metadata: data.metadata,
    summary: data.summary,
    backups: Array.isArray(data.backups) ? data.backups : [],
  };
}

export function downloadSyncReport(entry: SyncHistoryEntry): void {
  const report = {
    reportType: "CBCC_BNCC_LOCAL_SYNC_REPORT",
    generatedAt: new Date().toISOString(),
    ...entry,
  };
  const blob = new Blob([JSON.stringify(report, null, 2)], {
    type: "application/json;charset=utf-8",
  });
  const url = URL.createObjectURL(blob);
  const a = document.createElement("a");
  a.href = url;
  a.download = `sync-report-${entry.syncId || "latest"}.json`;
  document.body.appendChild(a);
  a.click();
  document.body.removeChild(a);
  URL.revokeObjectURL(url);
}

export async function fetchSectorLogsFromBackend(): Promise<CadetSectorLogEntry[]> {
  try {
    const headers = await getServerAuthHeaders();
    const res = await apiFetch("/api/admin/local-sync/logs", {
      headers,
      credentials: "include",
    });
    if (res.ok && isJsonResponse(res)) {
      const data = await res.json();
      if (Array.isArray(data?.logs)) {
        return data.logs as CadetSectorLogEntry[];
      }
    }
  } catch {
    // Offline fallback handled by AuditLogs / caller
  }
  return [];
}

export async function postAdminSectorLog(params: {
  category: SectorLogCategory;
  type: string;
  details: string;
  cadetId?: string;
  cadetNumber?: string;
  cadetName?: string;
  severity?: "info" | "warning" | "error";
}): Promise<void> {
  const session = getSession();
  try {
    const headers = await getServerAuthHeaders({ "Content-Type": "application/json" });
    await apiFetch("/api/admin/local-sync/logs", {
      method: "POST",
      headers,
      credentials: "include",
      body: JSON.stringify({
        ...params,
        actorName: session?.name || "Administrator",
      }),
    });
  } catch {
    // Non-blocking audit mirror
  }
}
