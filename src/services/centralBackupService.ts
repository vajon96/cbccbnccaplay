import {
  Timestamp,
  auth,
  collection,
  db,
  doc,
  getDoc,
  getDocs,
  query,
  where,
  writeBatch,
} from "../firebase";
import { apiFetch, isJsonResponse } from "../lib/api";
import { getServerAuthHeaders, recoverServerAuthHeaders } from "../lib/auth";
import { checkFirestoreConnection } from "./cadetSyncService";
import { notifyBirthdayHtmlUpdated } from "./birthdayService";
import type {
  BackupStatusResponse,
  CentralBackupCollectionKey,
  CentralBackupManifest,
  CentralBackupSnapshot,
  IncrementalSyncPushResponse,
  IntegrityVerificationReport,
  RestoreExecutionResponse,
  RestorePreviewResponse,
} from "../types/centralBackup";

interface FirestoreCollectionSyncMapping {
  firestoreName: string;
  backupKey: CentralBackupCollectionKey;
  cursorField:
    | "updatedAt"
    | "createdAt"
    | "uploadedAt"
    | "changedAt"
    | "linkedAt"
    | "importedAt"
    | "timestamp"
    | "issuedAt"
    | null;
  idField?: string;
}

const FIRESTORE_SYNC_MAP: FirestoreCollectionSyncMapping[] = [
  { firestoreName: "central_cadet_records", backupKey: "centralRecords", cursorField: "updatedAt", idField: "internalRecordId" },
  { firestoreName: "cadet_profiles", backupKey: "cadetProfiles", cursorField: "updatedAt", idField: "userId" },
  { firestoreName: "user_profiles", backupKey: "userProfiles", cursorField: "updatedAt", idField: "uid" },
  { firestoreName: "users", backupKey: "users", cursorField: "updatedAt", idField: "uid" },
  { firestoreName: "cadet_service_records", backupKey: "serviceRecords", cursorField: "createdAt" },
  { firestoreName: "cadet_rank_history", backupKey: "rankHistory", cursorField: "createdAt" },
  { firestoreName: "cadet_training_records", backupKey: "trainingRecords", cursorField: "createdAt" },
  { firestoreName: "cadet_attendance", backupKey: "attendance", cursorField: "createdAt" },
  { firestoreName: "cadet_certificates", backupKey: "certificates", cursorField: "createdAt" },
  { firestoreName: "cadet_achievements", backupKey: "achievements", cursorField: "createdAt" },
  { firestoreName: "cadet_documents", backupKey: "documents", cursorField: "createdAt" },
  { firestoreName: "cadet_activities", backupKey: "activities", cursorField: "createdAt" },
  { firestoreName: "cadet_profile_number_history", backupKey: "numberHistory", cursorField: "changedAt" },
  { firestoreName: "cadet_profile_links", backupKey: "profileLinks", cursorField: "linkedAt" },
  { firestoreName: "cadet_photo_history", backupKey: "photoHistory", cursorField: "uploadedAt" },
  { firestoreName: "cadet_claim_requests", backupKey: "claims", cursorField: "updatedAt" },
  { firestoreName: "cadet_identity_correction_requests", backupKey: "identityCorrectionRequests", cursorField: "updatedAt" },
  { firestoreName: "profile_update_requests", backupKey: "profileCorrectionRequests", cursorField: "updatedAt" },
  { firestoreName: "profile_audit_logs", backupKey: "profileAuditLogs", cursorField: "timestamp" },
  { firestoreName: "applicants", backupKey: "applicants", cursorField: "updatedAt" },
  { firestoreName: "admissions", backupKey: "admissions", cursorField: "updatedAt" },
  { firestoreName: "offline_applications", backupKey: "offlineApplications", cursorField: "updatedAt" },
  { firestoreName: "public_cadet_verifications", backupKey: "publicVerifications", cursorField: null },
  { firestoreName: "certificate_applications", backupKey: "certificateApplications", cursorField: "updatedAt" },
  { firestoreName: "issued_certificates", backupKey: "issuedCertificates", cursorField: "issuedAt" },
  { firestoreName: "certificate_templates", backupKey: "certificateTemplates", cursorField: null },
  { firestoreName: "public_certificate_verifications", backupKey: "publicCertificateVerifications", cursorField: null },
  { firestoreName: "certificate_audit_logs", backupKey: "certificateAuditLogs", cursorField: "timestamp" },
  { firestoreName: "cadet_import_logs", backupKey: "importLogs", cursorField: "importedAt" },
  { firestoreName: "cadet_record_history", backupKey: "recordHistory", cursorField: "timestamp" },
  { firestoreName: "admin_deletion_audit_logs", backupKey: "deletionAuditLogs", cursorField: "timestamp" },
  { firestoreName: "admin_audit_logs", backupKey: "adminAuditLogs", cursorField: "timestamp" },
];

async function authApiFetch(input: string, init: RequestInit = {}): Promise<Response> {
  const headers = await getServerAuthHeaders(
    (init.headers as Record<string, string>) || {}
  );
  let res = await apiFetch(input, { ...init, headers, credentials: "include" });
  if (res.status === 401) {
    const recoveredHeaders = await recoverServerAuthHeaders(
      (init.headers as Record<string, string>) || {}
    );
    res = await apiFetch(input, {
      ...init,
      headers: recoveredHeaders,
      credentials: "include",
    });
  }
  return res;
}

function serializeFirestoreValue(val: unknown, depth = 0): any {
  if (val === null || val === undefined) return val;
  if (depth > 10) return String(val);
  if (typeof (val as any)?.toDate === "function") {
    try {
      return (val as any).toDate().toISOString();
    } catch {
      return String(val);
    }
  }
  if (
    typeof val === "object" &&
    val !== null &&
    typeof (val as any).seconds === "number" &&
    typeof (val as any).nanoseconds === "number"
  ) {
    return new Date((val as any).seconds * 1000).toISOString();
  }
  if (Array.isArray(val)) {
    return val.map((item) => serializeFirestoreValue(item, depth + 1));
  }
  if (typeof val === "object") {
    const out: Record<string, any> = {};
    for (const [k, v] of Object.entries(val as Record<string, unknown>)) {
      if (k === "password" || k === "passwordHash" || k === "plainPassword") continue;
      if (k === "__proto__" || k === "constructor" || k === "prototype") continue;
      out[k] = serializeFirestoreValue(v, depth + 1);
    }
    return out;
  }
  return val;
}

function parseTimestampMs(raw: unknown): number {
  if (!raw) return 0;
  if (typeof (raw as any)?.toMillis === "function") return (raw as any).toMillis();
  if (typeof (raw as any)?.seconds === "number") return (raw as any).seconds * 1000;
  if (typeof raw === "number" && Number.isFinite(raw)) return raw > 1e12 ? raw : raw * 1000;
  if (typeof raw === "string") {
    const t = Date.parse(raw.trim());
    return Number.isNaN(t) ? 0 : t;
  }
  return 0;
}

export async function fetchCentralBackupStatus(): Promise<BackupStatusResponse> {
  const res = await authApiFetch("/api/admin/central-backup/status");
  if (!isJsonResponse(res)) {
    throw new Error("Central Backup API requires the active backend server.");
  }
  const data = await res.json();
  if (!res.ok) {
    throw new Error(data?.error || "Failed to fetch backup status.");
  }
  return data as BackupStatusResponse;
}

export async function fetchLatestCentralBackup(): Promise<{
  snapshot: CentralBackupSnapshot;
  integrityValid: boolean;
  manifest: CentralBackupManifest;
}> {
  const res = await authApiFetch("/api/admin/central-backup/latest");
  if (!isJsonResponse(res)) {
    throw new Error("Central Backup API requires the active backend server.");
  }
  const data = await res.json();
  if (!res.ok) {
    throw new Error(data?.error || "Failed to load latest central backup.");
  }
  return data;
}

export async function fetchBackupVersionDetail(versionTag: string): Promise<{
  snapshot: CentralBackupSnapshot;
  integrityValid: boolean;
  actualChecksum: string;
}> {
  const res = await authApiFetch(
    `/api/admin/central-backup/versions/${encodeURIComponent(versionTag)}`
  );
  if (!isJsonResponse(res)) {
    throw new Error("Central Backup API requires the active backend server.");
  }
  const data = await res.json();
  if (!res.ok) {
    throw new Error(data?.error || "Failed to load backup version.");
  }
  return data;
}

export async function triggerManualBackup(note?: string): Promise<{
  success: boolean;
  versionTag: string;
  manifest: CentralBackupManifest;
}> {
  const res = await authApiFetch("/api/admin/central-backup/create", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ note: note || "" }),
  });
  if (!isJsonResponse(res)) {
    throw new Error("Central Backup API requires the active backend server.");
  }
  const data = await res.json();
  if (!res.ok) {
    throw new Error(data?.error || "Manual backup creation failed.");
  }
  return data;
}

export async function verifyBackupIntegrity(): Promise<{
  success: boolean;
  report: IntegrityVerificationReport;
  manifest: CentralBackupManifest;
}> {
  const res = await authApiFetch("/api/admin/central-backup/verify", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({}),
  });
  if (!isJsonResponse(res)) {
    throw new Error("Central Backup API requires the active backend server.");
  }
  const data = await res.json();
  if (!res.ok) {
    throw new Error(data?.error || "Backup integrity check failed.");
  }
  return data;
}

export async function fetchBackupHtmlViewer(versionTag?: string): Promise<string> {
  const suffix = versionTag ? `?version=${encodeURIComponent(versionTag)}` : "";
  const res = await authApiFetch(`/api/admin/central-backup/html${suffix}`);
  if (!res.ok) {
    throw new Error("Unable to load authenticated HTML backup viewer.");
  }
  return await res.text();
}

export async function downloadBackupFile(
  type: "html" | "json",
  versionTag?: string
): Promise<void> {
  let content = "";
  let mime = "application/json;charset=utf-8";
  let fileName = `bncc-central-backup-${versionTag || "latest"}.json`;

  if (type === "html") {
    content = await fetchBackupHtmlViewer(versionTag);
    mime = "text/html;charset=utf-8";
    fileName = `bncc-central-database-${versionTag || "index"}.html`;
  } else {
    const data = versionTag
      ? await fetchBackupVersionDetail(versionTag)
      : await fetchLatestCentralBackup();
    content = JSON.stringify(data.snapshot, null, 2);
  }

  const blob = new Blob([content], { type: mime });
  const url = URL.createObjectURL(blob);
  const a = document.createElement("a");
  a.href = url;
  a.download = fileName;
  document.body.appendChild(a);
  a.click();
  document.body.removeChild(a);
  URL.revokeObjectURL(url);
}

export async function synchronizeFirebaseToBackup(options?: {
  forceFullReconcile?: boolean;
  onProgress?: (message: string) => void;
}): Promise<{
  mode: "live_synced" | "backup_mode";
  fallbackUsed: boolean;
  syncResult?: IncrementalSyncPushResponse;
  message: string;
}> {
  const onProgress = options?.onProgress;
  onProgress?.("Checking Firebase Cloud Firestore connectivity...");
  const conn = await checkFirestoreConnection();
  if (!conn.connected) {
    return {
      mode: "backup_mode",
      fallbackUsed: true,
      message: `${conn.message} Serving verified server backup snapshot.`,
    };
  }

  if (!auth.currentUser || auth.currentUser.isAnonymous) {
    return {
      mode: "backup_mode",
      fallbackUsed: true,
      message:
        "Firebase Admin authentication is not active in this browser session — serving verified server backup snapshot.",
    };
  }

  onProgress?.("Loading incremental synchronization cursors...");
  const status = await fetchCentralBackupStatus();
  const cursors = status.manifest.firebaseCollectionCursors || {};
  const forceFull = Boolean(options?.forceFullReconcile);

  const collectionsDelta: Record<string, Array<Record<string, any>>> = {};
  const deletedIds: Record<string, string[]> = {};
  const nextCursors: Record<string, string> = { ...cursors };
  const warnings: string[] = [];
  let orgConfigDelta: Record<string, any> | undefined;

  // Query each authorized collection incrementally when cursor exists
  for (let i = 0; i < FIRESTORE_SYNC_MAP.length; i++) {
    const mapping = FIRESTORE_SYNC_MAP[i];
    const cursorIso = cursors[mapping.backupKey] || "";
    const cursorMs = cursorIso ? Date.parse(cursorIso) : 0;
    const useIncremental = Boolean(!forceFull && mapping.cursorField && cursorIso && cursorMs > 0);

    onProgress?.(
      `${useIncremental ? "Incremental sync" : "Full sync"} (${i + 1}/${FIRESTORE_SYNC_MAP.length}): ${mapping.firestoreName}...`
    );

    const docMap = new Map<string, Record<string, any>>();
    let maxTimestampMs = cursorMs;

    try {
      if (useIncremental && mapping.cursorField) {
        // Query both string-ISO updatedAt and Firestore Timestamp updatedAt safely
        const [strSnap, tsSnap] = await Promise.all([
          getDocs(
            query(
              collection(db, mapping.firestoreName),
              where(mapping.cursorField, ">", cursorIso)
            )
          ).catch(() => null),
          getDocs(
            query(
              collection(db, mapping.firestoreName),
              where(mapping.cursorField, ">", Timestamp.fromMillis(cursorMs))
            )
          ).catch(() => null),
        ]);

        const snapshots = [strSnap, tsSnap].filter(Boolean);
        if (snapshots.length === 0) {
          warnings.push(`${mapping.firestoreName}: incremental query unavailable`);
          continue;
        }
        for (const snap of snapshots) {
          snap!.docs.forEach((docSnap) => {
            const serialized = serializeFirestoreValue(docSnap.data());
            if (!serialized.id && !mapping.idField) {
              serialized.id = docSnap.id;
            } else if (mapping.idField && !serialized[mapping.idField]) {
              serialized[mapping.idField] = docSnap.id;
            }
            docMap.set(docSnap.id, serialized);
            const ts = parseTimestampMs(serialized[mapping.cursorField!]);
            if (ts > maxTimestampMs) maxTimestampMs = ts;
          });
        }
      } else {
        const snap = await getDocs(collection(db, mapping.firestoreName));
        snap.docs.forEach((docSnap) => {
          const serialized = serializeFirestoreValue(docSnap.data());
          if (!serialized.id && !mapping.idField) {
            serialized.id = docSnap.id;
          } else if (mapping.idField && !serialized[mapping.idField]) {
            serialized[mapping.idField] = docSnap.id;
          }
          docMap.set(docSnap.id, serialized);
          if (mapping.cursorField) {
            const ts = parseTimestampMs(serialized[mapping.cursorField]);
            if (ts > maxTimestampMs) maxTimestampMs = ts;
          }
        });
      }

      collectionsDelta[mapping.backupKey] = Array.from(docMap.values());
      if (maxTimestampMs > 0) {
        nextCursors[mapping.backupKey] = new Date(maxTimestampMs).toISOString();
      } else if (!nextCursors[mapping.backupKey]) {
        nextCursors[mapping.backupKey] = new Date().toISOString();
      }
    } catch (err: any) {
      warnings.push(`${mapping.firestoreName}: ${err?.message || "skipped"}`);
    }
  }

  // Also sync organizational config if present
  try {
    const orgSnap = await getDocs(collection(db, "cadet_org_config"));
    if (!orgSnap.empty) {
      const mergedOrg: Record<string, any> = {};
      orgSnap.docs.forEach((d) => {
        Object.assign(mergedOrg, serializeFirestoreValue(d.data()));
      });
      if (Object.keys(mergedOrg).length > 0) {
        orgConfigDelta = mergedOrg;
      }
    }
  } catch {
    // Optional orgConfig sync
  }

  onProgress?.("Verifying and saving incremental snapshot on server...");
  const res = await authApiFetch("/api/admin/central-backup/sync", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({
      syncScope: forceFull ? "full_reconcile" : "incremental",
      collectionsDelta,
      deletedIds,
      collectionCursors: nextCursors,
      orgConfig: orgConfigDelta,
      warnings,
    }),
  });

  if (!isJsonResponse(res)) {
    throw new Error("Server backup synchronization endpoint unavailable.");
  }
  const syncResult = (await res.json()) as IncrementalSyncPushResponse & { error?: string };
  if (!res.ok || !syncResult.success) {
    throw new Error(syncResult?.error || "Failed to merge Firebase synchronization delta.");
  }

  notifyBirthdayHtmlUpdated();

  return {
    mode: "live_synced",
    fallbackUsed: false,
    syncResult,
    message: syncResult.changed
      ? `Synchronized ${syncResult.newlySyncedCount} new and ${syncResult.modifiedCount} modified record(s) into ${syncResult.versionTag}.`
      : `Database is already synchronized with Firebase (${syncResult.totalRecords} total records).`,
  };
}

export async function previewBackupRestore(
  versionTag: string,
  collections?: CentralBackupCollectionKey[]
): Promise<RestorePreviewResponse> {
  const res = await authApiFetch("/api/admin/central-backup/restore/preview", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ versionTag, collections }),
  });
  if (!isJsonResponse(res)) {
    throw new Error("Restore preview endpoint requires the active backend server.");
  }
  const data = await res.json();
  if (!res.ok) {
    throw new Error(data?.error || "Failed to preview backup restore.");
  }

  const preview = data as RestorePreviewResponse;

  // Check Firestore if live to ensure newer Firebase records are surfaced clearly
  if (auth.currentUser && !auth.currentUser.isAnonymous) {
    try {
      const backupTs = Date.parse(preview.createdAt);
      if (!Number.isNaN(backupTs)) {
        const newerCentral = await getDocs(
          query(
            collection(db, "central_cadet_records"),
            where("updatedAt", ">", preview.createdAt)
          )
        ).catch(() => null);
        if (newerCentral && newerCentral.size > 0) {
          preview.warnings.push(
            `${newerCentral.size} Firebase Central Cadet record(s) were updated after this backup (${new Date(preview.createdAt).toLocaleString()}) and will NOT be overwritten.`
          );
        }
      }
    } catch {
      // Non-blocking check
    }
  }

  return preview;
}

export async function executeBackupRestore(params: {
  versionTag: string;
  confirmRestore: boolean;
  collections?: CentralBackupCollectionKey[];
  pushSafeUpdatesToFirebase?: boolean;
}): Promise<RestoreExecutionResponse & { firebaseRestoredCount: number; firebaseSkippedNewer: number }> {
  const res = await authApiFetch("/api/admin/central-backup/restore/execute", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({
      versionTag: params.versionTag,
      confirmRestore: params.confirmRestore,
      collections: params.collections,
    }),
  });
  if (!isJsonResponse(res)) {
    throw new Error("Restore endpoint requires the active backend server.");
  }
  const data = await res.json();
  if (!res.ok || !data?.success) {
    throw new Error(data?.error || "Backup restore failed.");
  }

  let firebaseRestoredCount = 0;
  let firebaseSkippedNewer = 0;

  // Optional non-clobbering Firebase restore (only writes records missing or not newer in Firestore)
  if (
    params.pushSafeUpdatesToFirebase &&
    auth.currentUser &&
    !auth.currentUser.isAnonymous
  ) {
    try {
      const detail = await fetchBackupVersionDetail(params.versionTag);
      const targetSnapshot = detail.snapshot;
      const pushTargets: Array<{
        backupKey: CentralBackupCollectionKey;
        firestoreCol: string;
        getDocId: (r: Record<string, any>) => string;
      }> = [
        {
          backupKey: "centralRecords",
          firestoreCol: "central_cadet_records",
          getDocId: (r) => String(r.internalRecordId || r.id || "").trim(),
        },
        {
          backupKey: "cadetProfiles",
          firestoreCol: "cadet_profiles",
          getDocId: (r) => String(r.userId || r.id || "").trim(),
        },
      ];

      for (const target of pushTargets) {
        if (
          params.collections &&
          params.collections.length > 0 &&
          !params.collections.includes(target.backupKey)
        ) {
          continue;
        }
        const items = targetSnapshot.collections[target.backupKey] || [];
        const writes: Array<{ ref: ReturnType<typeof doc>; data: Record<string, any> }> = [];
        for (const item of items) {
          const docId = target.getDocId(item);
          if (!docId || !/^[a-zA-Z0-9_.:-]+$/.test(docId)) continue;
          const ref = doc(db, target.firestoreCol, docId);
          const existingSnap = await getDoc(ref).catch(() => null);
          if (existingSnap && existingSnap.exists()) {
            const liveData = existingSnap.data();
            const liveTs = parseTimestampMs(liveData?.updatedAt);
            const backupTs = parseTimestampMs(item.updatedAt || targetSnapshot.createdAt);
            if (liveTs > 0 && backupTs > 0 && liveTs > backupTs) {
              firebaseSkippedNewer++;
              continue;
            }
          }
          writes.push({ ref, data: item });
        }

        const CHUNK = 300;
        for (let i = 0; i < writes.length; i += CHUNK) {
          const batch = writeBatch(db);
          writes.slice(i, i + CHUNK).forEach(({ ref, data }) => {
            batch.set(ref, data, { merge: true });
            firebaseRestoredCount++;
          });
          await batch.commit();
        }
      }
    } catch {
      // Non-blocking partial Firestore write-back; server recovery backup & audit log remain intact
    }
  }

  return {
    ...(data as RestoreExecutionResponse),
    firebaseRestoredCount,
    firebaseSkippedNewer,
  };
}
