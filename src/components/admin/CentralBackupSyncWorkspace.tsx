import React, { useCallback, useEffect, useMemo, useState } from "react";
import {
  AlertTriangle,
  Archive,
  Cake,
  CheckCircle2,
  Clock,
  Cloud,
  CloudOff,
  Database,
  Download,
  Eye,
  FileCode2,
  HardDrive,
  History,
  Loader2,
  RefreshCw,
  RotateCcw,
  Search,
  ShieldAlert,
  ShieldCheck,
  Sparkles,
  X,
} from "lucide-react";
import { auth } from "../../firebase";
import { getSession } from "../../lib/auth";
import { checkFirestoreConnection } from "../../services/cadetSyncService";
import {
  downloadBackupFile,
  executeBackupRestore,
  fetchBackupHtmlViewer,
  fetchCentralBackupStatus,
  fetchLatestCentralBackup,
  previewBackupRestore,
  synchronizeFirebaseToBackup,
  triggerManualBackup,
  verifyBackupIntegrity,
} from "../../services/centralBackupService";
import {
  convertServerDatabaseToBirthdayHtml,
  fetchAdminBirthdayHtmlStatus,
  syncFirebaseBirthdaysToHtml,
} from "../../services/birthdayService";
import type { BirthdayHtmlSnapshotMeta } from "../../lib/birthdayHtmlGenerator";
import type {
  BackupManifestVersionEntry,
  BackupStatusResponse,
  CentralBackupCollectionKey,
  CentralBackupSnapshot,
  FirebaseSyncMode,
  IntegrityVerificationReport,
  RestorePreviewResponse,
} from "../../types/centralBackup";

interface CentralBackupSyncWorkspaceProps {
  onNotify?: (type: "success" | "error", text: string) => void;
  firebaseConnectedHint?: boolean;
  onDataRestored?: () => void;
}

const EXPLORER_COLLECTION_OPTIONS: Array<{
  key: CentralBackupCollectionKey;
  label: string;
}> = [
  { key: "centralRecords", label: "Central Cadet Records" },
  { key: "cadetProfiles", label: "Official Cadet Profiles" },
  { key: "userProfiles", label: "User Personal Profiles" },
  { key: "users", label: "Registered Accounts" },
  { key: "applicants", label: "Enrollment Applicants" },
  { key: "admissions", label: "Admissions" },
  { key: "certificateApplications", label: "Certificate Applications" },
  { key: "issuedCertificates", label: "Issued Certificates" },
  { key: "serviceRecords", label: "Service Records" },
  { key: "rankHistory", label: "Rank History" },
  { key: "trainingRecords", label: "Training & Camps" },
  { key: "attendance", label: "Attendance" },
  { key: "achievements", label: "Achievements" },
  { key: "claims", label: "Cadet Claims" },
  { key: "profileCorrectionRequests", label: "Profile Corrections" },
  { key: "profileLinks", label: "1-to-1 Profile Links" },
  { key: "photoHistory", label: "Photo Archive" },
  { key: "numberHistory", label: "Number History" },
];

function formatDateTime(iso?: string | null): string {
  if (!iso) return "Not yet";
  const ts = Date.parse(iso);
  if (Number.isNaN(ts)) return iso;
  return new Date(ts).toLocaleString();
}

function formatCountdown(targetIso?: string | null): string {
  if (!targetIso) return "Scheduled every 3 days";
  const diff = Date.parse(targetIso) - Date.now();
  if (Number.isNaN(diff)) return "Scheduled every 3 days";
  if (diff <= 0) return "Due now (running automatically)";
  const hours = Math.floor(diff / (1000 * 60 * 60));
  const days = Math.floor(hours / 24);
  const remHours = hours % 24;
  if (days > 0) return `In ${days}d ${remHours}h`;
  const mins = Math.max(1, Math.floor((diff % (1000 * 60 * 60)) / (1000 * 60)));
  return `In ${hours}h ${mins}m`;
}

function formatBytes(bytes: number): string {
  if (!Number.isFinite(bytes) || bytes <= 0) return "0 KB";
  if (bytes < 1024) return `${bytes} B`;
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(1)} KB`;
  return `${(bytes / (1024 * 1024)).toFixed(2)} MB`;
}

function triggerLabel(type: string): string {
  switch (type) {
    case "initial_auto":
      return "Initial Auto";
    case "scheduled_3day":
      return "Scheduled (3-Day)";
    case "manual_backup":
      return "Manual Backup";
    case "incremental_sync":
      return "Incremental Sync";
    case "pre_restore_recovery":
      return "Pre-Restore Recovery";
    case "post_restore_snapshot":
      return "Post-Restore";
    default:
      return type;
  }
}

export const CentralBackupSyncWorkspace: React.FC<CentralBackupSyncWorkspaceProps> = ({
  onNotify,
  onDataRestored,
}) => {
  const session = getSession();
  const isSuperAdmin = session?.role === "super_admin";
  const canCreateBackup =
    isSuperAdmin ||
    Boolean(
      session?.permissions?.canAdd ||
        session?.permissions?.canEdit ||
        session?.permissions?.canExport
    );
  const canRestoreBackup =
    isSuperAdmin || (session?.role === "admin" && Boolean(session?.permissions?.canEdit));

  const [loading, setLoading] = useState(true);
  const [statusData, setStatusData] = useState<BackupStatusResponse | null>(null);
  const [latestSnapshot, setLatestSnapshot] = useState<CentralBackupSnapshot | null>(null);
  const [syncMode, setSyncMode] = useState<FirebaseSyncMode>("live_idle");
  const [firebaseStatusMsg, setFirebaseStatusMsg] = useState<string>("Checking Firebase connection...");
  const [firebaseLatencyMs, setFirebaseLatencyMs] = useState<number | null>(null);

  const [creatingBackup, setCreatingBackup] = useState(false);
  const [syncingFirebase, setSyncingFirebase] = useState(false);
  const [syncProgressText, setSyncProgressText] = useState("");
  const [verifyingIntegrity, setVerifyingIntegrity] = useState(false);
  const [integrityReport, setIntegrityReport] = useState<IntegrityVerificationReport | null>(null);
  const [birthdayHtmlMeta, setBirthdayHtmlMeta] = useState<BirthdayHtmlSnapshotMeta | null>(null);
  const [convertingBirthdayHtml, setConvertingBirthdayHtml] = useState(false);

  const [activeTab, setActiveTab] = useState<"overview" | "history" | "snapshot" | "logs">("overview");
  const [explorerCollection, setExplorerCollection] =
    useState<CentralBackupCollectionKey>("centralRecords");
  const [explorerSearch, setExplorerSearch] = useState("");
  const [explorerPage, setExplorerPage] = useState(0);

  // Secure HTML Viewer Modal
  const [viewerOpen, setViewerOpen] = useState(false);
  const [viewerLoading, setViewerLoading] = useState(false);
  const [viewerHtml, setViewerHtml] = useState("");
  const [viewerVersionTag, setViewerVersionTag] = useState<string | undefined>(undefined);

  // Restore Preview & Confirmation Modal
  const [restoreTargetTag, setRestoreTargetTag] = useState<string | null>(null);
  const [restorePreview, setRestorePreview] = useState<RestorePreviewResponse | null>(null);
  const [restorePreviewLoading, setRestorePreviewLoading] = useState(false);
  const [restoreConfirmed, setRestoreConfirmed] = useState(false);
  const [pushToFirebaseOnRestore, setPushToFirebaseOnRestore] = useState(true);
  const [executingRestore, setExecutingRestore] = useState(false);

  const notify = useCallback(
    (type: "success" | "error", text: string) => {
      if (onNotify) onNotify(type, text);
    },
    [onNotify]
  );

  const loadServerSnapshotAndStatus = useCallback(async () => {
    try {
      const [st, latest, bdayHtml] = await Promise.all([
        fetchCentralBackupStatus(),
        fetchLatestCentralBackup().catch(() => null),
        fetchAdminBirthdayHtmlStatus().catch(() => null),
      ]);
      setStatusData(st);
      if (latest?.snapshot) {
        setLatestSnapshot(latest.snapshot);
      }
      if (bdayHtml?.metadata) {
        setBirthdayHtmlMeta(bdayHtml.metadata);
      }
      return st;
    } catch (err: any) {
      notify("error", err?.message || "Failed to load Central Database backup status.");
      return null;
    } finally {
      setLoading(false);
    }
  }, [notify]);

  const handleConvertBirthdayHtml = useCallback(async () => {
    setConvertingBirthdayHtml(true);
    try {
      const res = await syncFirebaseBirthdaysToHtml({ forceWrite: true });
      if (res.synced) {
        if (res.metadata) setBirthdayHtmlMeta(res.metadata);
        notify(
          "success",
          `Birthday Card HTML updated from Firebase (${res.totalEligibleCadets} cadets).`
        );
      } else {
        // Fallback to server database-to-HTML conversion if Firebase is offline in browser
        const srv = await convertServerDatabaseToBirthdayHtml(true);
        const refreshed = srv.metadata ? null : await fetchAdminBirthdayHtmlStatus();
        const meta = srv.metadata || refreshed?.metadata || null;
        if (meta) setBirthdayHtmlMeta(meta);
        notify(
          "success",
          `Birthday Card HTML updated from server database (${meta?.totalEligibleCadets ?? srv.totalEligibleCadets} cadets).`
        );
      }
    } catch (err: any) {
      notify("error", err?.message || "Failed to convert Birthday Card HTML.");
    } finally {
      setConvertingBirthdayHtml(false);
    }
  }, [notify]);

  const runSync = useCallback(
    async (options?: { forceFullReconcile?: boolean; silent?: boolean }) => {
      setSyncingFirebase(true);
      setSyncMode("syncing");
      setSyncProgressText("Connecting to Cloud Firestore...");
      try {
        const res = await synchronizeFirebaseToBackup({
          forceFullReconcile: Boolean(options?.forceFullReconcile),
          onProgress: (msg) => setSyncProgressText(msg),
        });
        if (res.mode === "backup_mode") {
          setSyncMode("backup_mode");
          setFirebaseStatusMsg(res.message);
          if (!options?.silent) {
            notify("error", res.message);
          }
          return false;
        }
        setSyncMode("live_synced");
        setFirebaseStatusMsg("Connected & Synchronized with Cloud Firestore");
        await loadServerSnapshotAndStatus();
        if (!options?.silent) {
          notify("success", res.message);
        }
        return true;
      } catch (err: any) {
        setSyncMode("backup_mode");
        setFirebaseStatusMsg(err?.message || "Firebase unavailable — operating in Backup Mode.");
        if (!options?.silent) {
          notify("error", err?.message || "Firebase synchronization failed; using server backup.");
        }
        return false;
      } finally {
        setSyncingFirebase(false);
        setSyncProgressText("");
      }
    },
    [loadServerSnapshotAndStatus, notify]
  );

  const syncModeRef = React.useRef<FirebaseSyncMode>(syncMode);
  syncModeRef.current = syncMode;

  // Initial multi-device hydration: Load shared server backup immediately, then probe Firebase
  useEffect(() => {
    let active = true;
    const bootstrap = async () => {
      const st = await loadServerSnapshotAndStatus();
      if (!active) return;

      const conn = await checkFirestoreConnection();
      if (!active) return;
      setFirebaseLatencyMs(conn.latencyMs);

      if (!conn.connected) {
        setSyncMode("backup_mode");
        setFirebaseStatusMsg(conn.message);
        return;
      }

      if (!auth.currentUser || auth.currentUser.isAnonymous) {
        setSyncMode("backup_mode");
        setFirebaseStatusMsg(
          "Firebase client session inactive — serving shared server backup snapshot."
        );
        return;
      }

      setSyncMode("live_idle");
      setFirebaseStatusMsg(conn.message);

      // Auto incremental delta sync when Firestore is reachable & last sync > 2 min old
      const lastSyncMs = st?.manifest?.lastIncrementalSyncAt
        ? Date.parse(st.manifest.lastIncrementalSyncAt)
        : 0;
      if (!lastSyncMs || Date.now() - lastSyncMs > 2 * 60 * 1000) {
        await runSync({ silent: true });
      } else {
        setSyncMode("live_synced");
      }
    };
    void bootstrap();

    // Auto-retry sync when returning from offline / Backup Mode
    const handleOnline = () => {
      void runSync({ silent: true });
    };
    window.addEventListener("online", handleOnline);

    const retryTimer = window.setInterval(() => {
      if (syncModeRef.current === "backup_mode" && navigator.onLine !== false && auth.currentUser) {
        void checkFirestoreConnection().then((c) => {
          if (c.connected) {
            void runSync({ silent: true });
          }
        });
      }
    }, 45000);

    return () => {
      active = false;
      window.removeEventListener("online", handleOnline);
      window.clearInterval(retryTimer);
    };
  }, [loadServerSnapshotAndStatus, runSync]);

  const handleCreateManualBackup = async () => {
    if (!canCreateBackup || creatingBackup) return;
    setCreatingBackup(true);
    try {
      const res = await triggerManualBackup("Manual administrator backup trigger");
      await loadServerSnapshotAndStatus();
      notify("success", `Backup ${res.versionTag} created and SHA-256 verified.`);
    } catch (err: any) {
      notify("error", err?.message || "Failed to create backup.");
    } finally {
      setCreatingBackup(false);
    }
  };

  const handleVerifyIntegrity = async () => {
    if (verifyingIntegrity) return;
    setVerifyingIntegrity(true);
    try {
      const res = await verifyBackupIntegrity();
      setIntegrityReport(res.report);
      await loadServerSnapshotAndStatus();
      if (res.report.overallStatus === "VERIFIED") {
        notify(
          "success",
          `Integrity verified across ${res.report.verifiedCount} backup artifact(s).`
        );
      } else {
        notify(
          "error",
          `Integrity warning: ${res.report.failedCount} failed, ${res.report.missingCount} missing.`
        );
      }
    } catch (err: any) {
      notify("error", err?.message || "Integrity verification failed.");
    } finally {
      setVerifyingIntegrity(false);
    }
  };

  const openHtmlViewer = async (versionTag?: string) => {
    setViewerVersionTag(versionTag);
    setViewerOpen(true);
    setViewerLoading(true);
    try {
      const html = await fetchBackupHtmlViewer(versionTag);
      setViewerHtml(html);
    } catch (err: any) {
      setViewerOpen(false);
      notify("error", err?.message || "Could not load HTML backup viewer.");
    } finally {
      setViewerLoading(false);
    }
  };

  const openRestoreModal = async (versionTag: string) => {
    setRestoreTargetTag(versionTag);
    setRestoreConfirmed(false);
    setRestorePreview(null);
    setRestorePreviewLoading(true);
    try {
      const preview = await previewBackupRestore(versionTag);
      setRestorePreview(preview);
    } catch (err: any) {
      setRestoreTargetTag(null);
      notify("error", err?.message || "Failed to verify backup before restore.");
    } finally {
      setRestorePreviewLoading(false);
    }
  };

  const handleConfirmRestore = async () => {
    if (!restoreTargetTag || !restoreConfirmed || executingRestore) return;
    setExecutingRestore(true);
    try {
      const res = await executeBackupRestore({
        versionTag: restoreTargetTag,
        confirmRestore: true,
        pushSafeUpdatesToFirebase: pushToFirebaseOnRestore,
      });
      await loadServerSnapshotAndStatus();
      setRestoreTargetTag(null);
      setRestorePreview(null);
      if (onDataRestored) onDataRestored();
      notify(
        "success",
        `${res.message}${
          res.firebaseRestoredCount > 0
            ? ` Synced ${res.firebaseRestoredCount} record(s) to Firestore (${res.firebaseSkippedNewer} newer Firestore record(s) protected).`
            : ""
        }`
      );
    } catch (err: any) {
      notify("error", err?.message || "Restore operation aborted safely.");
    } finally {
      setExecutingRestore(false);
    }
  };

  const manifest = statusData?.manifest;
  const versions = manifest?.versions || [];

  const filteredSnapshotRows = useMemo(() => {
    if (!latestSnapshot?.collections) return [];
    const raw = latestSnapshot.collections[explorerCollection] || [];
    const q = explorerSearch.trim().toLowerCase();
    if (!q) return raw;
    return raw.filter((item) => {
      try {
        return JSON.stringify(item).toLowerCase().includes(q);
      } catch {
        return false;
      }
    });
  }, [latestSnapshot, explorerCollection, explorerSearch]);

  const pageSize = 25;
  const totalPages = Math.max(1, Math.ceil(filteredSnapshotRows.length / pageSize));
  const pagedSnapshotRows = filteredSnapshotRows.slice(
    explorerPage * pageSize,
    (explorerPage + 1) * pageSize
  );

  if (loading && !statusData) {
    return (
      <div className="bg-[#061830] border border-white/10 rounded-2xl p-10 flex items-center justify-center gap-3 text-slate-300 text-xs font-bold">
        <Loader2 className="w-4 h-4 animate-spin text-[#C5A059]" />
        <span>Loading Central Database Backup &amp; Synchronization System...</span>
      </div>
    );
  }

  return (
    <div className="space-y-6">
      {/* HEADER + CONNECTION STATUS BANNER */}
      <div className="bg-[#061830] border border-white/10 rounded-2xl p-5 sm:p-6 space-y-4">
        <div className="flex flex-wrap items-start justify-between gap-4">
          <div className="space-y-1">
            <div className="flex items-center gap-2.5">
              <div className="w-9 h-9 rounded-xl bg-[#002147] border border-[#C5A059]/40 text-[#C5A059] flex items-center justify-center shrink-0">
                <Database size={18} />
              </div>
              <div>
                <h2 className="text-base sm:text-lg font-extrabold tracking-tight text-white">
                  CENTRAL DATABASE BACKUP &amp; SYNCHRONIZATION
                </h2>
                <p className="text-xs text-slate-400">
                  Firebase Cloud Firestore remains the primary database. Automated server-side HTML + JSON snapshots run every 3 days for speed, resilience, and cross-device continuity.
                </p>
              </div>
            </div>
          </div>

          <div className="flex items-center gap-2">
            {syncMode === "backup_mode" ? (
              <span className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg bg-amber-500/15 border border-amber-500/30 text-amber-300 text-xs font-bold">
                <CloudOff size={14} />
                <span>Backup Mode (Offline Fallback)</span>
              </span>
            ) : syncMode === "syncing" ? (
              <span className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg bg-sky-500/15 border border-sky-500/30 text-sky-300 text-xs font-bold">
                <Loader2 size={14} className="animate-spin" />
                <span>Synchronizing</span>
              </span>
            ) : (
              <span className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg bg-emerald-500/15 border border-emerald-500/30 text-emerald-300 text-xs font-bold">
                <Cloud size={14} />
                <span>{syncMode === "live_synced" ? "Synchronized · Live" : "Firebase Connected"}</span>
              </span>
            )}
          </div>
        </div>

        {/* Backup Mode Notification Banner when Firebase is unreachable */}
        {syncMode === "backup_mode" && (
          <div className="p-3.5 rounded-xl bg-amber-500/10 border border-amber-500/30 text-xs text-amber-200 flex flex-wrap items-center justify-between gap-3">
            <div className="flex items-start gap-2.5">
              <AlertTriangle size={16} className="text-amber-300 shrink-0 mt-0.5" />
              <div>
                <p className="font-bold text-amber-100">
                  Backup Mode Active — Displaying Verified Server Snapshot ({manifest?.currentVersionTag || "Latest"})
                </p>
                <p className="text-amber-200/80 mt-0.5">
                  {firebaseStatusMsg} Existing valid backups remain protected and synchronization will retry automatically when connectivity returns.
                </p>
              </div>
            </div>
            <button
              type="button"
              onClick={() => void runSync({ silent: false })}
              disabled={syncingFirebase}
              className="px-3 py-1.5 rounded-lg bg-amber-500/20 hover:bg-amber-500/30 border border-amber-400/40 text-amber-100 text-xs font-bold cursor-pointer"
            >
              Retry Firebase Sync
            </button>
          </div>
        )}

        {syncProgressText && (
          <div className="p-3 rounded-xl bg-sky-500/10 border border-sky-500/30 text-xs text-sky-200 flex items-center gap-2">
            <Loader2 size={14} className="animate-spin shrink-0" />
            <span>{syncProgressText}</span>
          </div>
        )}

        {/* ACTION TOOLBAR */}
        <div className="flex flex-wrap items-center gap-2.5 pt-1">
          <button
            type="button"
            onClick={() => void handleCreateManualBackup()}
            disabled={!canCreateBackup || creatingBackup}
            className="px-3.5 py-2 rounded-xl bg-[#C5A059] hover:bg-[#d4b06a] text-[#00152e] text-xs font-extrabold flex items-center gap-1.5 disabled:opacity-50 cursor-pointer transition-colors"
          >
            {creatingBackup ? <Loader2 size={14} className="animate-spin" /> : <Archive size={14} />}
            <span>{creatingBackup ? "Creating Backup..." : "Create Backup Now"}</span>
          </button>

          <button
            type="button"
            onClick={() => void runSync({ forceFullReconcile: false })}
            disabled={syncingFirebase}
            className="px-3.5 py-2 rounded-xl bg-[#020B18] hover:bg-white/10 border border-[#C5A059]/40 text-[#C5A059] text-xs font-bold flex items-center gap-1.5 disabled:opacity-50 cursor-pointer transition-colors"
          >
            <RefreshCw size={14} className={syncingFirebase ? "animate-spin" : ""} />
            <span>Synchronize Firebase Data</span>
          </button>

          <button
            type="button"
            onClick={() => void runSync({ forceFullReconcile: true })}
            disabled={syncingFirebase}
            title="Re-scan all Firestore collections completely and update sync cursors"
            className="px-3 py-2 rounded-xl bg-[#020B18] hover:bg-white/10 border border-white/15 text-slate-200 text-xs font-semibold flex items-center gap-1.5 disabled:opacity-50 cursor-pointer transition-colors"
          >
            <Sparkles size={13} className="text-[#C5A059]" />
            <span>Full Reconcile</span>
          </button>

          <button
            type="button"
            onClick={() => void openHtmlViewer()}
            className="px-3.5 py-2 rounded-xl bg-[#020B18] hover:bg-white/10 border border-white/15 text-white text-xs font-bold flex items-center gap-1.5 cursor-pointer transition-colors"
          >
            <Eye size={14} className="text-[#C5A059]" />
            <span>View Latest Backup</span>
          </button>

          <button
            type="button"
            onClick={() => setActiveTab("history")}
            className="px-3.5 py-2 rounded-xl bg-[#020B18] hover:bg-white/10 border border-white/15 text-white text-xs font-bold flex items-center gap-1.5 cursor-pointer transition-colors"
          >
            <History size={14} className="text-[#C5A059]" />
            <span>View Backup History ({versions.length})</span>
          </button>

          <button
            type="button"
            onClick={() => {
              if (versions.length > 0) {
                void openRestoreModal(versions[0].versionTag);
              } else {
                setActiveTab("history");
              }
            }}
            disabled={!canRestoreBackup || versions.length === 0}
            className="px-3.5 py-2 rounded-xl bg-[#020B18] hover:bg-white/10 border border-white/15 text-amber-200 text-xs font-bold flex items-center gap-1.5 disabled:opacity-40 cursor-pointer transition-colors"
          >
            <RotateCcw size={14} />
            <span>Restore Previous Backup</span>
          </button>

          <button
            type="button"
            onClick={() => void handleVerifyIntegrity()}
            disabled={verifyingIntegrity}
            className="px-3.5 py-2 rounded-xl bg-[#020B18] hover:bg-white/10 border border-white/15 text-emerald-300 text-xs font-bold flex items-center gap-1.5 disabled:opacity-50 cursor-pointer transition-colors"
          >
            {verifyingIntegrity ? (
              <Loader2 size={14} className="animate-spin" />
            ) : (
              <ShieldCheck size={14} />
            )}
            <span>Verify Backup Integrity</span>
          </button>

          <button
            type="button"
            onClick={() => void handleConvertBirthdayHtml()}
            disabled={convertingBirthdayHtml}
            className="px-3.5 py-2 rounded-xl bg-[#020B18] hover:bg-white/10 border border-white/15 text-amber-200 text-xs font-bold flex items-center gap-1.5 disabled:opacity-50 cursor-pointer transition-colors"
          >
            {convertingBirthdayHtml ? (
              <Loader2 size={14} className="animate-spin" />
            ) : (
              <Cake size={14} className="text-[#C5A059]" />
            )}
            <span>
              {convertingBirthdayHtml ? "Converting HTML..." : "Convert Birthday Card HTML"}
            </span>
          </button>
        </div>
      </div>

      {/* 10 TELEMETRY & STATUS METRICS */}
      <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-5 gap-3">
        <div className="bg-[#061830] border border-white/10 rounded-xl p-4 space-y-1">
          <p className="text-[10px] font-bold uppercase tracking-wider text-slate-400">
            Total Database Records
          </p>
          <p className="text-xl font-extrabold text-white tabular-nums">
            {(manifest?.latestTotalRecords ?? 0).toLocaleString()}
          </p>
          <p className="text-[11px] text-slate-400 truncate">
            Across {Object.keys(manifest?.latestCollectionCounts || {}).length} collections
          </p>
        </div>

        <div className="bg-[#061830] border border-white/10 rounded-xl p-4 space-y-1">
          <p className="text-[10px] font-bold uppercase tracking-wider text-slate-400">
            Current Backup Version
          </p>
          <p className="text-xl font-extrabold text-[#C5A059] tabular-nums">
            {manifest?.currentVersionTag || "—"}
          </p>
          <p className="text-[11px] text-slate-400 font-mono truncate">
            SHA: {manifest?.latestChecksum ? `${manifest.latestChecksum.slice(0, 14)}…` : "Pending"}
          </p>
        </div>

        <div className="bg-[#061830] border border-white/10 rounded-xl p-4 space-y-1">
          <p className="text-[10px] font-bold uppercase tracking-wider text-slate-400">
            Last Successful Backup
          </p>
          <p className="text-xs font-bold text-white tabular-nums pt-0.5">
            {formatDateTime(manifest?.lastBackupAt)}
          </p>
          <p className="text-[11px] text-slate-400">
            Full: {formatDateTime(manifest?.lastFullBackupAt)}
          </p>
        </div>

        <div className="bg-[#061830] border border-white/10 rounded-xl p-4 space-y-1">
          <p className="text-[10px] font-bold uppercase tracking-wider text-slate-400">
            Next Scheduled Backup
          </p>
          <p className="text-sm font-extrabold text-white tabular-nums">
            {formatCountdown(manifest?.nextScheduledBackupAt)}
          </p>
          <p className="text-[11px] text-slate-400 tabular-nums">
            {formatDateTime(manifest?.nextScheduledBackupAt)}
          </p>
        </div>

        <div className="bg-[#061830] border border-white/10 rounded-xl p-4 space-y-1">
          <p className="text-[10px] font-bold uppercase tracking-wider text-slate-400">
            Latest Synchronization
          </p>
          <p className="text-xs font-bold text-white tabular-nums pt-0.5">
            {formatDateTime(manifest?.lastIncrementalSyncAt)}
          </p>
          <p className="text-[11px] text-slate-400 truncate">
            Source: {manifest?.latestSyncStats?.lastSyncSource || "server_scheduler"}
          </p>
        </div>

        <div className="bg-[#061830] border border-white/10 rounded-xl p-4 space-y-1">
          <p className="text-[10px] font-bold uppercase tracking-wider text-slate-400">
            Backup Storage Status
          </p>
          <p className="text-sm font-extrabold text-emerald-300 flex items-center gap-1.5">
            <HardDrive size={14} />
            <span>{statusData?.storageStatus || "HEALTHY"}</span>
          </p>
          <p className="text-[11px] text-slate-400 truncate">
            HTML Viewer: {statusData?.htmlViewerAvailable ? "Ready" : "Pending"} ·{" "}
            {statusData?.storagePersistent ? "Persistent" : "Ephemeral"}
          </p>
        </div>

        <div className="bg-[#061830] border border-white/10 rounded-xl p-4 space-y-1">
          <p className="text-[10px] font-bold uppercase tracking-wider text-slate-400">
            Firebase Connection Status
          </p>
          <p
            className={`text-sm font-extrabold ${
              syncMode === "backup_mode" ? "text-amber-300" : "text-emerald-300"
            }`}
          >
            {syncMode === "backup_mode" ? "Offline (Backup Mode)" : "Online · Ready"}
          </p>
          <p className="text-[11px] text-slate-400 tabular-nums truncate">
            {firebaseLatencyMs !== null ? `Latency: ${firebaseLatencyMs} ms` : firebaseStatusMsg}
          </p>
        </div>

        <div className="bg-[#061830] border border-white/10 rounded-xl p-4 space-y-1">
          <p className="text-[10px] font-bold uppercase tracking-wider text-slate-400">
            Backup Integrity Status
          </p>
          <p
            className={`text-sm font-extrabold flex items-center gap-1.5 ${
              manifest?.latestIntegrityStatus === "VERIFIED"
                ? "text-emerald-300"
                : manifest?.latestIntegrityStatus === "CORRUPTED"
                ? "text-rose-400"
                : "text-amber-300"
            }`}
          >
            {manifest?.latestIntegrityStatus === "VERIFIED" ? (
              <CheckCircle2 size={14} />
            ) : (
              <ShieldAlert size={14} />
            )}
            <span>{manifest?.latestIntegrityStatus || "PENDING"}</span>
          </p>
          <p className="text-[11px] text-slate-400 tabular-nums">
            Checked: {formatDateTime(manifest?.lastIntegrityCheckAt)}
          </p>
        </div>

        <div className="bg-[#061830] border border-white/10 rounded-xl p-4 space-y-1">
          <p className="text-[10px] font-bold uppercase tracking-wider text-slate-400">
            Newly Synced Records
          </p>
          <p className="text-xl font-extrabold text-emerald-300 tabular-nums">
            +{(manifest?.latestSyncStats?.newlySyncedCount ?? 0).toLocaleString()}
          </p>
          <p className="text-[11px] text-slate-400">In latest sync / backup</p>
        </div>

        <div className="bg-[#061830] border border-white/10 rounded-xl p-4 space-y-1">
          <p className="text-[10px] font-bold uppercase tracking-wider text-slate-400">
            Modified Records
          </p>
          <p className="text-xl font-extrabold text-[#C5A059] tabular-nums">
            ~{(manifest?.latestSyncStats?.modifiedCount ?? 0).toLocaleString()}
          </p>
          <p className="text-[11px] text-slate-400 tabular-nums">
            Deleted: {manifest?.latestSyncStats?.deletedCount ?? 0}
          </p>
        </div>

        <div className="bg-[#061830] border border-white/10 rounded-xl p-4 space-y-1">
          <p className="text-[10px] font-bold uppercase tracking-wider text-slate-400">
            Birthday Card HTML
          </p>
          <p className="text-sm font-extrabold text-emerald-300 flex items-center gap-1.5">
            <Cake size={14} className="text-[#C5A059]" />
            <span>
              {birthdayHtmlMeta
                ? `${birthdayHtmlMeta.totalEligibleCadets} Cadets`
                : "Auto HTML Ready"}
            </span>
          </p>
          <p className="text-[11px] text-slate-400 truncate">
            {birthdayHtmlMeta?.generatedAt
              ? `Synced: ${formatDateTime(birthdayHtmlMeta.generatedAt)}`
              : "Served via /birthday-card.html"}
          </p>
        </div>
      </div>

      {/* INTEGRITY REPORT BANNER (WHEN VERIFIED MANUALLY) */}
      {integrityReport && (
        <div className="bg-[#061830] border border-white/10 rounded-2xl p-4 sm:p-5 space-y-3">
          <div className="flex items-center justify-between gap-2">
            <div className="flex items-center gap-2">
              <ShieldCheck
                size={16}
                className={
                  integrityReport.overallStatus === "VERIFIED"
                    ? "text-emerald-400"
                    : "text-rose-400"
                }
              />
              <h3 className="text-xs font-extrabold uppercase tracking-wider text-white">
                SHA-256 Backup Integrity Audit ({integrityReport.overallStatus})
              </h3>
            </div>
            <button
              type="button"
              onClick={() => setIntegrityReport(null)}
              className="text-xs text-slate-400 hover:text-white cursor-pointer"
            >
              Dismiss
            </button>
          </div>
          <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 gap-2.5 max-h-56 overflow-y-auto">
            {integrityReport.items.map((item, idx) => (
              <div
                key={`${item.target}_${idx}`}
                className="p-2.5 rounded-xl bg-[#020B18] border border-white/10 text-xs flex items-center justify-between gap-2"
              >
                <div className="min-w-0">
                  <p className="font-bold text-white truncate">{item.target}</p>
                  <p className="text-[10px] font-mono text-slate-400 truncate">
                    {item.recordCount} records ·{" "}
                    {item.actualChecksum ? item.actualChecksum.slice(0, 12) : "missing"}
                  </p>
                </div>
                <span
                  className={`text-[11px] font-bold shrink-0 ${
                    item.valid ? "text-emerald-300" : "text-rose-400"
                  }`}
                >
                  {item.valid ? "Verified" : item.error || "Failed"}
                </span>
              </div>
            ))}
          </div>
        </div>
      )}

      {/* SUB-VIEW TABS */}
      <div className="flex flex-wrap items-center gap-2 border-b border-white/10 pb-2">
        {[
          { id: "overview" as const, label: "Collection Coverage & Storage" },
          { id: "snapshot" as const, label: "Read-Optimized Backup Explorer" },
          { id: "history" as const, label: `Backup History (${versions.length})` },
          { id: "logs" as const, label: "Sync & Audit Trail" },
        ].map((tab) => (
          <button
            key={tab.id}
            type="button"
            onClick={() => setActiveTab(tab.id)}
            className={`px-3.5 py-2 rounded-xl text-xs font-bold transition-colors cursor-pointer ${
              activeTab === tab.id
                ? "bg-[#C5A059] text-[#00152e]"
                : "bg-[#061830] text-slate-300 hover:text-white border border-white/10"
            }`}
          >
            {tab.label}
          </button>
        ))}
      </div>

      {/* TAB 1: COLLECTION COVERAGE */}
      {activeTab === "overview" && (
        <div className="bg-[#061830] border border-white/10 rounded-2xl p-5 space-y-4">
          <div className="flex flex-wrap items-center justify-between gap-3">
            <div>
              <h3 className="text-sm font-extrabold text-white">
                Complete Central Database Collection Snapshot Coverage
              </h3>
              <p className="text-xs text-slate-400">
                All authorized cadet profiles, identification numbers, photographs, academic/enrollment records, ranks, service logs, certificates, and audit collections are preserved verbatim.
              </p>
            </div>
            <div className="flex items-center gap-2">
              <button
                type="button"
                onClick={() => void downloadBackupFile("html")}
                className="px-3 py-1.5 rounded-lg bg-[#020B18] hover:bg-white/10 border border-white/15 text-xs font-bold text-slate-200 flex items-center gap-1.5 cursor-pointer"
              >
                <FileCode2 size={13} className="text-[#C5A059]" />
                <span>Download index.html</span>
              </button>
              <button
                type="button"
                onClick={() => void downloadBackupFile("json")}
                className="px-3 py-1.5 rounded-lg bg-[#020B18] hover:bg-white/10 border border-white/15 text-xs font-bold text-slate-200 flex items-center gap-1.5 cursor-pointer"
              >
                <Download size={13} className="text-[#C5A059]" />
                <span>Download latest.json</span>
              </button>
            </div>
          </div>

          <div className="grid grid-cols-2 sm:grid-cols-3 md:grid-cols-4 lg:grid-cols-6 gap-2.5">
            {Object.entries(manifest?.latestCollectionCounts || {}).map(([key, count]) => (
              <button
                key={key}
                type="button"
                onClick={() => {
                  if (EXPLORER_COLLECTION_OPTIONS.some((o) => o.key === key)) {
                    setExplorerCollection(key as CentralBackupCollectionKey);
                    setExplorerPage(0);
                    setActiveTab("snapshot");
                  }
                }}
                className="p-3 rounded-xl bg-[#020B18] border border-white/10 hover:border-[#C5A059]/40 text-left transition-colors cursor-pointer"
              >
                <p className="text-[11px] font-semibold text-slate-300 truncate">{key}</p>
                <p className="text-lg font-extrabold text-white tabular-nums mt-0.5">
                  {Number(count || 0).toLocaleString()}
                </p>
              </button>
            ))}
          </div>
        </div>
      )}

      {/* TAB 2: FAST MULTI-DEVICE READ-OPTIMIZED SNAPSHOT EXPLORER */}
      {activeTab === "snapshot" && (
        <div className="bg-[#061830] border border-white/10 rounded-2xl p-5 space-y-4">
          <div className="flex flex-wrap items-center justify-between gap-3">
            <div className="flex flex-wrap items-center gap-2">
              <select
                value={explorerCollection}
                onChange={(e) => {
                  setExplorerCollection(e.target.value as CentralBackupCollectionKey);
                  setExplorerPage(0);
                }}
                className="bg-[#020B18] border border-white/15 rounded-xl px-3 py-2 text-xs font-bold text-white outline-none focus:border-[#C5A059]"
              >
                {EXPLORER_COLLECTION_OPTIONS.map((opt) => (
                  <option key={opt.key} value={opt.key}>
                    {opt.label} ({latestSnapshot?.collections?.[opt.key]?.length ?? 0})
                  </option>
                ))}
              </select>

              <div className="relative">
                <Search
                  size={14}
                  className="absolute left-3 top-1/2 -translate-y-1/2 text-slate-400"
                />
                <input
                  type="search"
                  value={explorerSearch}
                  onChange={(e) => {
                    setExplorerSearch(e.target.value);
                    setExplorerPage(0);
                  }}
                  placeholder="Filter cached backup records..."
                  className="bg-[#020B18] border border-white/15 rounded-xl pl-8 pr-3 py-2 text-xs text-white outline-none focus:border-[#C5A059] w-64 max-w-full"
                />
              </div>
            </div>

            <div className="text-xs text-slate-400 tabular-nums">
              Showing {pagedSnapshotRows.length} of {filteredSnapshotRows.length} records (from{" "}
              {latestSnapshot?.versionTag || "latest.json"})
            </div>
          </div>

          <div className="overflow-x-auto border border-white/10 rounded-xl bg-[#020B18]">
            <table className="w-full text-left text-xs">
              <thead>
                <tr className="border-b border-white/10 text-[10px] uppercase tracking-wider text-[#C5A059]">
                  <th className="py-2.5 px-3">ID / Cadet No</th>
                  <th className="py-2.5 px-3">Name / Title</th>
                  <th className="py-2.5 px-3">Rank / Wing / Batch</th>
                  <th className="py-2.5 px-3">Status</th>
                  <th className="py-2.5 px-3">Updated</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-white/5">
                {pagedSnapshotRows.length === 0 ? (
                  <tr>
                    <td colSpan={5} className="py-8 text-center text-slate-400">
                      No matching records in this backup collection.
                    </td>
                  </tr>
                ) : (
                  pagedSnapshotRows.map((rec, idx) => {
                    const idStr =
                      rec.cadetNumber ||
                      rec.officialCadetNumber ||
                      rec.internalRecordId ||
                      rec.serialNumber ||
                      rec.uid ||
                      rec.id ||
                      `#${idx + 1}`;
                    const nameStr =
                      rec.fullName ||
                      rec.fullNameEnglish ||
                      rec.displayName ||
                      rec.cadetNameEnglish ||
                      rec.name ||
                      rec.certificateType ||
                      "—";
                    const metaStr = [
                      rec.rank || rec.currentRank || rec.cadetRank,
                      rec.wing,
                      rec.batch || rec.session,
                    ]
                      .filter(Boolean)
                      .join(" · ");
                    const statusStr =
                      rec.cadetStatus ||
                      rec.claimStatus ||
                      rec.status ||
                      rec.admissionStatus ||
                      rec.accountStatus ||
                      "—";
                    const updatedStr =
                      rec.updatedAt || rec.issuedAt || rec.timestamp || rec.createdAt || "";

                    return (
                      <tr key={`${idStr}_${idx}`} className="hover:bg-white/[0.03]">
                        <td className="py-2.5 px-3 font-mono text-[11px] text-[#C5A059]">
                          {String(idStr)}
                        </td>
                        <td className="py-2.5 px-3 font-semibold text-white">{String(nameStr)}</td>
                        <td className="py-2.5 px-3 text-slate-300">{metaStr || "—"}</td>
                        <td className="py-2.5 px-3 text-slate-300">{String(statusStr)}</td>
                        <td className="py-2.5 px-3 text-slate-400 tabular-nums">
                          {updatedStr ? formatDateTime(String(updatedStr)) : "—"}
                        </td>
                      </tr>
                    );
                  })
                )}
              </tbody>
            </table>
          </div>

          <div className="flex items-center justify-between text-xs text-slate-400">
            <span className="tabular-nums">
              Page {explorerPage + 1} of {totalPages}
            </span>
            <div className="flex items-center gap-2">
              <button
                type="button"
                disabled={explorerPage <= 0}
                onClick={() => setExplorerPage((p) => Math.max(0, p - 1))}
                className="px-3 py-1 rounded-lg bg-[#020B18] border border-white/15 text-slate-200 disabled:opacity-40 cursor-pointer"
              >
                Previous
              </button>
              <button
                type="button"
                disabled={explorerPage >= totalPages - 1}
                onClick={() => setExplorerPage((p) => Math.min(totalPages - 1, p + 1))}
                className="px-3 py-1 rounded-lg bg-[#020B18] border border-white/15 text-slate-200 disabled:opacity-40 cursor-pointer"
              >
                Next
              </button>
            </div>
          </div>
        </div>
      )}

      {/* TAB 3: BACKUP HISTORY */}
      {activeTab === "history" && (
        <div className="bg-[#061830] border border-white/10 rounded-2xl p-5 space-y-4">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <div>
              <h3 className="text-sm font-extrabold text-white">
                Versioned Backup History ({versions.length} retained snapshots)
              </h3>
              <p className="text-xs text-slate-400">
                Retains all snapshots within the past {manifest?.frequentHistoryRetentionDays || 15}{" "}
                days plus archived checkpoints up to {manifest?.maxArchivedVersions || 40} versions.
              </p>
            </div>
          </div>

          <div className="overflow-x-auto border border-white/10 rounded-xl bg-[#020B18]">
            <table className="w-full text-left text-xs">
              <thead>
                <tr className="border-b border-white/10 text-[10px] uppercase tracking-wider text-[#C5A059]">
                  <th className="py-3 px-3">Version</th>
                  <th className="py-3 px-3">Type</th>
                  <th className="py-3 px-3">Timestamp</th>
                  <th className="py-3 px-3">Records</th>
                  <th className="py-3 px-3">Delta</th>
                  <th className="py-3 px-3">Size</th>
                  <th className="py-3 px-3">Integrity</th>
                  <th className="py-3 px-3 text-right">Actions</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-white/5">
                {versions.length === 0 ? (
                  <tr>
                    <td colSpan={8} className="py-8 text-center text-slate-400">
                      No backup versions recorded yet.
                    </td>
                  </tr>
                ) : (
                  versions.map((v: BackupManifestVersionEntry) => (
                    <tr key={v.versionTag} className="hover:bg-white/[0.03]">
                      <td className="py-3 px-3 font-mono font-bold text-[#C5A059]">
                        {v.versionTag}
                      </td>
                      <td className="py-3 px-3 text-white font-semibold">
                        {triggerLabel(v.backupType)}
                      </td>
                      <td className="py-3 px-3 text-slate-300 tabular-nums">
                        {formatDateTime(v.createdAt)}
                      </td>
                      <td className="py-3 px-3 font-bold text-white tabular-nums">
                        {v.totalRecords.toLocaleString()}
                      </td>
                      <td className="py-3 px-3 text-slate-300 tabular-nums">
                        +{v.newlyAddedCount} / ~{v.modifiedCount}
                      </td>
                      <td className="py-3 px-3 text-slate-400 tabular-nums">
                        {formatBytes(v.sizeBytes)}
                      </td>
                      <td className="py-3 px-3">
                        <span
                          className={`font-bold ${
                            v.integrityStatus === "VERIFIED"
                              ? "text-emerald-300"
                              : v.integrityStatus === "CORRUPTED"
                              ? "text-rose-400"
                              : "text-amber-300"
                          }`}
                        >
                          {v.integrityStatus}
                        </span>
                      </td>
                      <td className="py-3 px-3">
                        <div className="flex items-center justify-end gap-1.5">
                          <button
                            type="button"
                            onClick={() => void openHtmlViewer(v.versionTag)}
                            className="px-2.5 py-1 rounded-lg bg-white/5 hover:bg-white/10 border border-white/10 text-slate-200 text-[11px] font-bold cursor-pointer"
                          >
                            HTML
                          </button>
                          <button
                            type="button"
                            onClick={() => void downloadBackupFile("json", v.versionTag)}
                            className="px-2.5 py-1 rounded-lg bg-white/5 hover:bg-white/10 border border-white/10 text-slate-200 text-[11px] font-bold cursor-pointer"
                          >
                            JSON
                          </button>
                          {canRestoreBackup && (
                            <button
                              type="button"
                              onClick={() => void openRestoreModal(v.versionTag)}
                              className="px-2.5 py-1 rounded-lg bg-[#C5A059]/15 hover:bg-[#C5A059]/25 border border-[#C5A059]/40 text-[#C5A059] text-[11px] font-bold cursor-pointer"
                            >
                              Restore
                            </button>
                          )}
                        </div>
                      </td>
                    </tr>
                  ))
                )}
              </tbody>
            </table>
          </div>
        </div>
      )}

      {/* TAB 4: SYNC & AUDIT LOGS */}
      {activeTab === "logs" && (
        <div className="bg-[#061830] border border-white/10 rounded-2xl p-5 space-y-3">
          <h3 className="text-sm font-extrabold text-white">
            Backup, Synchronization &amp; Restore Activity Logs
          </h3>
          <div className="space-y-2 max-h-96 overflow-y-auto">
            {(statusData?.recentLogs || []).length === 0 ? (
              <p className="text-xs text-slate-400 py-6 text-center">No backup activity logged yet.</p>
            ) : (
              statusData?.recentLogs.map((log) => (
                <div
                  key={log.id}
                  className="p-3 rounded-xl bg-[#020B18] border border-white/10 flex flex-wrap items-center justify-between gap-2 text-xs"
                >
                  <div className="space-y-0.5 min-w-0">
                    <div className="flex items-center gap-2">
                      <span className="font-mono font-bold text-[#C5A059]">{log.action}</span>
                      <span className="text-slate-400">·</span>
                      <span className="font-semibold text-white">{log.versionTag}</span>
                      <span className="text-slate-400">·</span>
                      <span className="text-slate-300">{log.actorName}</span>
                    </div>
                    <p className="text-slate-400">{log.details}</p>
                  </div>
                  <span className="text-[11px] text-slate-400 tabular-nums shrink-0 flex items-center gap-1">
                    <Clock size={12} />
                    {formatDateTime(log.timestamp)}
                  </span>
                </div>
              ))
            )}
          </div>
        </div>
      )}

      {/* IN-APP SANDBOXED HTML DATABASE VIEWER MODAL */}
      {viewerOpen && (
        <div className="fixed inset-0 z-[95] bg-black/80 backdrop-blur-xs flex items-center justify-center p-3 sm:p-6">
          <div className="bg-[#061830] border border-[#C5A059]/40 rounded-2xl w-full max-w-6xl h-[88vh] flex flex-col overflow-hidden shadow-2xl">
            <div className="px-5 py-3.5 bg-[#020B18] border-b border-white/10 flex flex-wrap items-center justify-between gap-3">
              <div>
                <h3 className="text-sm font-extrabold text-white">
                  Protected HTML Database Viewer — {viewerVersionTag || manifest?.currentVersionTag || "Latest"}
                </h3>
                <p className="text-[11px] text-slate-400">
                  Authenticated read-only sandbox preview of /database-backups/index.html
                </p>
              </div>
              <div className="flex items-center gap-2">
                <button
                  type="button"
                  onClick={() => void downloadBackupFile("html", viewerVersionTag)}
                  className="px-3 py-1.5 rounded-lg bg-[#C5A059] text-[#00152e] text-xs font-extrabold flex items-center gap-1.5 cursor-pointer"
                >
                  <Download size={13} />
                  <span>Download HTML</span>
                </button>
                <button
                  type="button"
                  onClick={() => setViewerOpen(false)}
                  className="p-1.5 rounded-lg bg-white/5 hover:bg-white/10 text-slate-300 hover:text-white cursor-pointer"
                >
                  <X size={16} />
                </button>
              </div>
            </div>
            <div className="flex-1 bg-[#020B18] relative">
              {viewerLoading ? (
                <div className="absolute inset-0 flex items-center justify-center gap-2 text-xs text-slate-300">
                  <Loader2 size={16} className="animate-spin text-[#C5A059]" />
                  <span>Rendering authenticated HTML database snapshot...</span>
                </div>
              ) : (
                <iframe
                  title="BNCC Central Database HTML Backup Viewer"
                  srcDoc={viewerHtml}
                  sandbox="allow-scripts"
                  className="w-full h-full border-0"
                />
              )}
            </div>
          </div>
        </div>
      )}

      {/* SAFE RESTORE PREVIEW & CONFIRMATION MODAL */}
      {restoreTargetTag && (
        <div className="fixed inset-0 z-[95] bg-black/80 backdrop-blur-xs flex items-center justify-center p-4">
          <div className="bg-[#061830] border border-[#C5A059]/40 rounded-2xl w-full max-w-2xl max-h-[90vh] flex flex-col overflow-hidden shadow-2xl">
            <div className="px-5 py-4 bg-[#020B18] border-b border-white/10 flex items-center justify-between">
              <div className="flex items-center gap-2">
                <RotateCcw size={16} className="text-[#C5A059]" />
                <h3 className="text-sm font-extrabold text-white">
                  Safe Restore Verification — {restoreTargetTag}
                </h3>
              </div>
              <button
                type="button"
                onClick={() => {
                  if (!executingRestore) setRestoreTargetTag(null);
                }}
                className="p-1.5 rounded-lg text-slate-400 hover:text-white cursor-pointer"
              >
                <X size={16} />
              </button>
            </div>

            <div className="p-5 overflow-y-auto space-y-4 text-xs">
              {restorePreviewLoading || !restorePreview ? (
                <div className="py-10 flex items-center justify-center gap-2 text-slate-300">
                  <Loader2 size={16} className="animate-spin text-[#C5A059]" />
                  <span>Verifying SHA-256 checksum &amp; calculating affected records...</span>
                </div>
              ) : (
                <>
                  <div className="p-3.5 rounded-xl bg-emerald-500/10 border border-emerald-500/30 text-emerald-200 space-y-1">
                    <p className="font-bold flex items-center gap-1.5">
                      <CheckCircle2 size={14} />
                      SHA-256 Integrity Verified — Safe to Inspect
                    </p>
                    <p className="text-[11px] text-emerald-200/80">
                      Before applying changes, the system will automatically create a recovery backup of your current live database. Records with strictly newer timestamps will NOT be overwritten.
                    </p>
                  </div>

                  <div className="grid grid-cols-2 sm:grid-cols-4 gap-2.5">
                    <div className="p-3 rounded-xl bg-[#020B18] border border-white/10">
                      <p className="text-[10px] text-slate-400 uppercase font-bold">To Add</p>
                      <p className="text-lg font-extrabold text-emerald-300 tabular-nums">
                        +{restorePreview.totalToAdd}
                      </p>
                    </div>
                    <div className="p-3 rounded-xl bg-[#020B18] border border-white/10">
                      <p className="text-[10px] text-slate-400 uppercase font-bold">To Update</p>
                      <p className="text-lg font-extrabold text-[#C5A059] tabular-nums">
                        ~{restorePreview.totalToUpdate}
                      </p>
                    </div>
                    <div className="p-3 rounded-xl bg-[#020B18] border border-white/10">
                      <p className="text-[10px] text-slate-400 uppercase font-bold">Newer Protected</p>
                      <p className="text-lg font-extrabold text-sky-300 tabular-nums">
                        {restorePreview.totalSkippedNewer}
                      </p>
                    </div>
                    <div className="p-3 rounded-xl bg-[#020B18] border border-white/10">
                      <p className="text-[10px] text-slate-400 uppercase font-bold">Unchanged</p>
                      <p className="text-lg font-extrabold text-slate-300 tabular-nums">
                        {restorePreview.totalUnchanged}
                      </p>
                    </div>
                  </div>

                  {restorePreview.warnings.length > 0 && (
                    <div className="p-3 rounded-xl bg-amber-500/10 border border-amber-500/30 text-amber-200 space-y-1">
                      {restorePreview.warnings.map((w, i) => (
                        <p key={i}>{w}</p>
                      ))}
                    </div>
                  )}

                  <div className="max-h-44 overflow-y-auto border border-white/10 rounded-xl bg-[#020B18] divide-y divide-white/5">
                    {restorePreview.collections
                      .filter((c) => c.toAddCount > 0 || c.toUpdateCount > 0 || c.skippedNewerCount > 0)
                      .map((c) => (
                        <div key={c.collection} className="p-2.5 flex items-center justify-between gap-2">
                          <div>
                            <p className="font-bold text-white">{c.label}</p>
                            {c.sampleAffectedNames.length > 0 && (
                              <p className="text-[11px] text-slate-400 truncate max-w-md">
                                {c.sampleAffectedNames.join(", ")}
                              </p>
                            )}
                          </div>
                          <span className="font-mono text-[11px] text-[#C5A059] shrink-0 tabular-nums">
                            +{c.toAddCount} / ~{c.toUpdateCount} / {c.skippedNewerCount} protected
                          </span>
                        </div>
                      ))}
                    {restorePreview.totalToAdd === 0 && restorePreview.totalToUpdate === 0 && (
                      <p className="p-4 text-center text-slate-400">
                        Current live database already matches or is newer than all records in {restoreTargetTag}.
                      </p>
                    )}
                  </div>

                  <label className="flex items-start gap-2.5 p-3 rounded-xl bg-[#020B18] border border-white/10 cursor-pointer">
                    <input
                      type="checkbox"
                      checked={pushToFirebaseOnRestore}
                      onChange={(e) => setPushToFirebaseOnRestore(e.target.checked)}
                      className="mt-0.5 accent-[#C5A059]"
                    />
                    <span className="text-slate-300">
                      Also sync restored missing/non-newer cadet records back to Cloud Firestore (existing newer Firebase records are always protected).
                    </span>
                  </label>

                  <label className="flex items-start gap-2.5 p-3 rounded-xl bg-rose-500/10 border border-rose-500/30 cursor-pointer">
                    <input
                      type="checkbox"
                      checked={restoreConfirmed}
                      onChange={(e) => setRestoreConfirmed(e.target.checked)}
                      className="mt-0.5 accent-[#C5A059]"
                    />
                    <span className="text-rose-100 font-semibold">
                      I have reviewed the affected record summary and confirm restoring {restoreTargetTag} after creating an automatic pre-restore recovery backup.
                    </span>
                  </label>
                </>
              )}
            </div>

            <div className="px-5 py-3.5 bg-[#020B18] border-t border-white/10 flex items-center justify-end gap-2">
              <button
                type="button"
                disabled={executingRestore}
                onClick={() => setRestoreTargetTag(null)}
                className="px-4 py-2 rounded-xl bg-white/5 hover:bg-white/10 text-slate-300 text-xs font-bold cursor-pointer"
              >
                Cancel
              </button>
              <button
                type="button"
                disabled={
                  restorePreviewLoading ||
                  !restorePreview ||
                  !restoreConfirmed ||
                  executingRestore
                }
                onClick={() => void handleConfirmRestore()}
                className="px-4 py-2 rounded-xl bg-[#C5A059] hover:bg-[#d4b06a] text-[#00152e] text-xs font-extrabold flex items-center gap-1.5 disabled:opacity-40 cursor-pointer"
              >
                {executingRestore ? (
                  <Loader2 size={14} className="animate-spin" />
                ) : (
                  <RotateCcw size={14} />
                )}
                <span>{executingRestore ? "Restoring..." : "Confirm & Restore Backup"}</span>
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
};
