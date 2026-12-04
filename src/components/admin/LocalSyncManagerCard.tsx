import React, { useCallback, useEffect, useRef, useState } from "react";
import {
  Database,
  RefreshCw,
  Download,
  Upload,
  History,
  CheckCircle2,
  AlertTriangle,
  XCircle,
  Loader2,
  FileJson,
  Archive,
  BookOpen,
  ChevronDown,
  ChevronUp,
  Wifi,
  WifiOff,
  FileDown,
} from "lucide-react";
import {
  checkFirestoreConnection,
  downloadSyncReport,
  exportLocalCadetsJson,
  fetchLocalSyncStatus,
  importLocalCadetsJson,
  syncFromFirestoreToLocalStore,
} from "../../services/cadetSyncService";
import {
  LocalSyncStatusResponse,
  SyncHistoryEntry,
} from "../../types/cadetSync";

interface LocalSyncManagerCardProps {
  onNotify?: (type: "success" | "error", text: string) => void;
}

export const LocalSyncManagerCard: React.FC<LocalSyncManagerCardProps> = ({ onNotify }) => {
  const [status, setStatus] = useState<LocalSyncStatusResponse | null>(null);
  const [loading, setLoading] = useState(true);
  const [syncing, setSyncing] = useState(false);
  const [importing, setImporting] = useState(false);
  const [exporting, setExporting] = useState(false);
  const [forceOverwrite, setForceOverwrite] = useState(false);
  const [showHistory, setShowHistory] = useState(false);
  const [showGuide, setShowGuide] = useState(false);
  const [fbHealth, setFbHealth] = useState<{
    checking: boolean;
    connected: boolean;
    message: string;
  }>({
    checking: true,
    connected: false,
    message: "Checking Firestore connectivity...",
  });
  const [lastError, setLastError] = useState<string | null>(null);
  const fileInputRef = useRef<HTMLInputElement | null>(null);

  const loadAll = useCallback(async () => {
    setLoading(true);
    setFbHealth((prev) => ({ ...prev, checking: true }));
    try {
      const [syncData, fbConn] = await Promise.all([
        fetchLocalSyncStatus(),
        checkFirestoreConnection(),
      ]);
      setStatus(syncData);
      setFbHealth({
        checking: false,
        connected: fbConn.connected,
        message: fbConn.message,
      });
    } catch (err: any) {
      setLastError(err?.message || "Failed to load local synchronization status.");
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    void loadAll();
  }, [loadAll]);

  const handleSyncNow = async () => {
    setSyncing(true);
    setLastError(null);
    try {
      const result = await syncFromFirestoreToLocalStore({
        forceOverwriteNewerLocal: forceOverwrite,
      });
      onNotify?.(
        "success",
        `Local store synchronized (v${result.metadata.dataVersion}): ${result.summary.totalLocalRecords} records (${result.summary.addedCount} new, ${result.summary.updatedCount} updated).`
      );
      await loadAll();
      setShowHistory(true);
    } catch (err: any) {
      const msg = err?.message || "Firestore synchronization failed.";
      setLastError(msg);
      onNotify?.("error", msg);
    } finally {
      setSyncing(false);
    }
  };

  const handleExport = async () => {
    setExporting(true);
    setLastError(null);
    try {
      await exportLocalCadetsJson();
      onNotify?.("success", "Exported non-PII local cadet JSON dataset.");
    } catch (err: any) {
      const msg = err?.message || "Failed to export local JSON dataset.";
      setLastError(msg);
      onNotify?.("error", msg);
    } finally {
      setExporting(false);
    }
  };

  const handleFileChosen = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    e.target.value = "";
    if (!file) return;
    if (file.size > 15 * 1024 * 1024) {
      const msg = "JSON file size exceeds 15 MB safety limit.";
      setLastError(msg);
      onNotify?.("error", msg);
      return;
    }

    setImporting(true);
    setLastError(null);
    try {
      const text = await file.text();
      const result = await importLocalCadetsJson(text, {
        forceOverwriteNewerLocal: forceOverwrite,
      });
      onNotify?.(
        "success",
        `JSON dataset restored (v${result.metadata.dataVersion}): ${result.summary.totalLocalRecords} total (${result.summary.addedCount} added, ${result.summary.updatedCount} updated).`
      );
      await loadAll();
      setShowHistory(true);
    } catch (err: any) {
      const msg = err?.message || "JSON import validation failed.";
      setLastError(msg);
      onNotify?.("error", msg);
    } finally {
      setImporting(false);
    }
  };

  const meta = status?.metadata;
  const latestRun: SyncHistoryEntry | null = status?.latestRun || null;

  return (
    <div className="bg-[#061830] border border-white/10 rounded-2xl p-6 space-y-5">
      {/* Header & Action Buttons */}
      <div className="flex flex-wrap items-start justify-between gap-4">
        <div className="space-y-1">
          <h3 className="text-base font-bold text-white flex items-center gap-2">
            <FileJson size={18} className="text-[#C5A059]" />
            <span>Local JSON Data Store &amp; Firestore Synchronization</span>
          </h3>
          <p className="text-xs text-slate-400 max-w-2xl">
            Maintains an exportable non-PII local JSON copy for Cadet Identify and Logging Sector continuity while preserving Firebase Firestore as the unmodified primary database.
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          <button
            type="button"
            onClick={() => void handleSyncNow()}
            disabled={syncing || loading}
            className="px-4 py-2 rounded-xl bg-[#C5A059] hover:bg-[#d4b06a] text-[#00152e] text-xs font-black flex items-center gap-1.5 cursor-pointer disabled:opacity-50"
          >
            {syncing ? <Loader2 size={14} className="animate-spin" /> : <RefreshCw size={14} />}
            <span>{syncing ? "Syncing..." : "Sync Now"}</span>
          </button>

          <button
            type="button"
            onClick={() => void handleExport()}
            disabled={exporting || loading}
            className="px-3.5 py-2 rounded-xl bg-[#020B18] hover:bg-white/10 border border-white/10 text-xs font-bold text-slate-200 flex items-center gap-1.5 cursor-pointer disabled:opacity-50"
          >
            {exporting ? <Loader2 size={14} className="animate-spin" /> : <Download size={14} className="text-[#C5A059]" />}
            <span>Export JSON</span>
          </button>

          <button
            type="button"
            onClick={() => fileInputRef.current?.click()}
            disabled={importing || loading}
            className="px-3.5 py-2 rounded-xl bg-[#020B18] hover:bg-white/10 border border-white/10 text-xs font-bold text-slate-200 flex items-center gap-1.5 cursor-pointer disabled:opacity-50"
          >
            {importing ? <Loader2 size={14} className="animate-spin" /> : <Upload size={14} className="text-emerald-400" />}
            <span>{importing ? "Importing..." : "Import JSON"}</span>
          </button>
          <input
            ref={fileInputRef}
            type="file"
            accept=".json,application/json"
            onChange={(e) => void handleFileChosen(e)}
            className="hidden"
          />

          <button
            type="button"
            onClick={() => setShowHistory((prev) => !prev)}
            className="px-3.5 py-2 rounded-xl bg-[#020B18] hover:bg-white/10 border border-white/10 text-xs font-bold text-slate-200 flex items-center gap-1.5 cursor-pointer"
          >
            <History size={14} className="text-sky-400" />
            <span>View Sync History ({status?.history?.length || 0})</span>
          </button>
        </div>
      </div>

      {/* Force Overwrite Safety Toggle */}
      <div className="flex flex-wrap items-center justify-between gap-3 px-4 py-2.5 rounded-xl bg-[#020B18] border border-white/10 text-xs">
        <label className="inline-flex items-center gap-2 text-slate-300 cursor-pointer">
          <input
            type="checkbox"
            checked={forceOverwrite}
            onChange={(e) => setForceOverwrite(e.target.checked)}
            className="rounded border-white/20"
          />
          <span>
            Allow overwriting newer local timestamps during sync/import (default preserves newer local edits)
          </span>
        </label>

        {latestRun && (
          <button
            type="button"
            onClick={() => downloadSyncReport(latestRun)}
            className="text-[11px] font-bold text-[#C5A059] hover:underline inline-flex items-center gap-1 cursor-pointer"
          >
            <FileDown size={13} />
            Download Latest Sync Report
          </button>
        )}
      </div>

      {lastError && (
        <div className="p-3.5 rounded-xl bg-rose-950/60 border border-rose-500/40 text-xs text-rose-200 flex items-start gap-2">
          <XCircle size={16} className="text-rose-400 shrink-0 mt-0.5" />
          <span>{lastError}</span>
        </div>
      )}

      {status?.isOutdated && (
        <div className="p-3.5 rounded-xl bg-amber-500/10 border border-amber-500/30 text-xs text-amber-200 flex items-start gap-2">
          <AlertTriangle size={16} className="text-amber-400 shrink-0 mt-0.5" />
          <span>{status.outdatedReason || "Local JSON snapshot may be outdated. Click Sync Now when connected."}</span>
        </div>
      )}

      {/* Telemetry Grid */}
      <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-3 text-xs">
        <div className="p-3.5 rounded-xl bg-[#020B18] border border-white/10 space-y-1">
          <p className="text-[10px] font-bold uppercase tracking-wider text-slate-400">
            Local Database Status
          </p>
          <p className="text-sm font-extrabold text-emerald-400 flex items-center gap-1.5">
            <CheckCircle2 size={15} />
            <span>
              {loading ? "Loading..." : `Ready · v${meta?.dataVersion || 1}`}
            </span>
          </p>
          <p className="text-[10px] font-mono text-slate-500 truncate">
            Schema {meta?.schemaVersion || "1.0.0"} · {meta?.checksum || "seed"}
          </p>
        </div>

        <div className="p-3.5 rounded-xl bg-[#020B18] border border-white/10 space-y-1">
          <p className="text-[10px] font-bold uppercase tracking-wider text-slate-400">
            Firebase Connection Status
          </p>
          <p
            className={`text-sm font-extrabold flex items-center gap-1.5 ${
              fbHealth.checking
                ? "text-slate-300"
                : fbHealth.connected
                ? "text-emerald-400"
                : "text-amber-400"
            }`}
          >
            {fbHealth.checking ? (
              <Loader2 size={14} className="animate-spin" />
            ) : fbHealth.connected ? (
              <Wifi size={14} />
            ) : (
              <WifiOff size={14} />
            )}
            <span>
              {fbHealth.checking ? "Checking..." : fbHealth.connected ? "Connected" : "Offline / Restricted"}
            </span>
          </p>
          <p className="text-[10px] text-slate-400 truncate" title={fbHealth.message}>
            {fbHealth.message}
          </p>
        </div>

        <div className="p-3.5 rounded-xl bg-[#020B18] border border-white/10 space-y-1">
          <p className="text-[10px] font-bold uppercase tracking-wider text-slate-400">
            Last Successful Sync
          </p>
          <p className="text-sm font-extrabold text-white">
            {meta?.lastSyncedAt
              ? new Date(meta.lastSyncedAt).toLocaleString([], {
                  dateStyle: "medium",
                  timeStyle: "short",
                })
              : "Never"}
          </p>
          <p className="text-[10px] text-slate-400 uppercase font-mono">
            Trigger: {meta?.lastSyncTrigger || "seed"}
          </p>
        </div>

        <div className="p-3.5 rounded-xl bg-[#020B18] border border-white/10 space-y-1">
          <p className="text-[10px] font-bold uppercase tracking-wider text-slate-400">
            Total Local Cadet Records
          </p>
          <p className="text-sm font-extrabold text-[#C5A059] flex items-center gap-1.5">
            <Database size={14} />
            <span>{meta?.recordCount ?? 0} Records</span>
          </p>
          <p className="text-[10px] text-slate-400">
            Current: {meta?.currentCadetCount ?? 0} · Ex-Cadet: {meta?.exCadetCount ?? 0}
          </p>
        </div>
      </div>

      {/* Latest Sync Run Counters */}
      {latestRun && (
        <div className="grid grid-cols-3 gap-3 text-xs">
          <div className="p-3 rounded-xl bg-emerald-500/10 border border-emerald-500/25 flex items-center justify-between">
            <span className="text-emerald-200 font-semibold">New Records (Last Run)</span>
            <span className="text-base font-black text-emerald-300 font-mono">
              +{latestRun.addedCount}
            </span>
          </div>
          <div className="p-3 rounded-xl bg-sky-500/10 border border-sky-500/25 flex items-center justify-between">
            <span className="text-sky-200 font-semibold">Updated Records</span>
            <span className="text-base font-black text-sky-300 font-mono">
              {latestRun.updatedCount}
            </span>
          </div>
          <div className="p-3 rounded-xl bg-rose-500/10 border border-rose-500/25 flex items-center justify-between">
            <span className="text-rose-200 font-semibold">Sync Errors / Failed</span>
            <span className="text-base font-black text-rose-300 font-mono">
              {latestRun.failedCount}
            </span>
          </div>
        </div>
      )}

      {/* Sync History & Pre-Replace Backups */}
      {showHistory && (
        <div className="grid lg:grid-cols-2 gap-4 pt-2 border-t border-white/10">
          <div className="space-y-2.5">
            <h4 className="text-xs font-extrabold uppercase tracking-wider text-white flex items-center gap-1.5">
              <History size={14} className="text-[#C5A059]" />
              Synchronization History
            </h4>
            {!status?.history?.length ? (
              <p className="text-xs text-slate-400 p-4 rounded-xl bg-[#020B18] border border-white/10">
                No admin synchronization runs recorded yet. Click Sync Now or Import JSON to create the first run history entry.
              </p>
            ) : (
              <div className="space-y-2 max-h-72 overflow-y-auto pr-1 text-xs">
                {status.history.map((run) => (
                  <div
                    key={run.syncId}
                    className="p-3 rounded-xl bg-[#020B18] border border-white/10 space-y-1.5"
                  >
                    <div className="flex flex-wrap items-center justify-between gap-2">
                      <span className="font-mono font-bold text-[#C5A059]">
                        {run.trigger === "firestore_sync" ? "FIRESTORE SYNC" : "JSON IMPORT"} · v{run.dataVersion}
                      </span>
                      <span className="text-[10px] text-slate-400">
                        {new Date(run.completedAt).toLocaleString()}
                      </span>
                    </div>
                    <p className="text-slate-200">
                      Total: <strong>{run.totalLocalRecords}</strong> · New:{" "}
                      <strong className="text-emerald-400">{run.addedCount}</strong> · Updated:{" "}
                      <strong className="text-sky-400">{run.updatedCount}</strong> · Unchanged:{" "}
                      <strong>{run.unchangedCount}</strong> · Failed:{" "}
                      <strong className={run.failedCount > 0 ? "text-rose-400" : "text-slate-300"}>
                        {run.failedCount}
                      </strong>
                    </p>
                    <div className="flex flex-wrap items-center justify-between gap-2 text-[10px] text-slate-400">
                      <span>By: {run.actorName} ({run.actorRole})</span>
                      <button
                        type="button"
                        onClick={() => downloadSyncReport(run)}
                        className="text-[#C5A059] hover:underline font-bold inline-flex items-center gap-1 cursor-pointer"
                      >
                        <Download size={11} /> Report JSON
                      </button>
                    </div>
                  </div>
                ))}
              </div>
            )}
          </div>

          <div className="space-y-2.5">
            <h4 className="text-xs font-extrabold uppercase tracking-wider text-white flex items-center gap-1.5">
              <Archive size={14} className="text-emerald-400" />
              Pre-Replace Local Backups ({status?.backups?.length || 0})
            </h4>
            {!status?.backups?.length ? (
              <p className="text-xs text-slate-400 p-4 rounded-xl bg-[#020B18] border border-white/10">
                Automatic timestamped backups are written safely inside server storage prior to every sync or JSON import.
              </p>
            ) : (
              <div className="space-y-2 max-h-72 overflow-y-auto pr-1 text-xs">
                {status.backups.map((bk) => (
                  <div
                    key={bk.fileName}
                    className="p-3 rounded-xl bg-[#020B18] border border-white/10 space-y-0.5"
                  >
                    <div className="flex items-center justify-between gap-2">
                      <span className="font-mono font-bold text-emerald-300 truncate">
                        {bk.fileName}
                      </span>
                      <span className="text-[10px] font-mono text-slate-400 shrink-0">
                        {bk.recordCount} recs · v{bk.dataVersion}
                      </span>
                    </div>
                    <p className="text-[11px] text-slate-300">{bk.reason}</p>
                    <p className="text-[10px] text-slate-500">
                      {new Date(bk.createdAt).toLocaleString()}
                    </p>
                  </div>
                ))}
              </div>
            )}
          </div>
        </div>
      )}

      {/* Collapsible Synchronization & Recovery Guide */}
      <div className="rounded-xl bg-[#020B18] border border-white/10 overflow-hidden">
        <button
          type="button"
          onClick={() => setShowGuide((prev) => !prev)}
          className="w-full px-4 py-3 flex items-center justify-between text-xs font-bold text-slate-200 hover:bg-white/5 cursor-pointer"
        >
          <span className="flex items-center gap-2">
            <BookOpen size={14} className="text-[#C5A059]" />
            Synchronization &amp; Recovery Architecture Guide
          </span>
          {showGuide ? <ChevronUp size={15} /> : <ChevronDown size={15} />}
        </button>
        {showGuide && (
          <div className="px-4 pb-4 pt-1 text-[11px] text-slate-300 space-y-2 border-t border-white/10 leading-relaxed">
            <p>
              <strong>1. Read-Only Firestore Source:</strong> Clicking <em>Sync Now</em> reads existing cadet records from Firebase Firestore (<em>central_cadet_records</em>, <em>cadet_profiles</em>, <em>public_cadet_verifications</em>) without modifying or deleting any Firestore documents.
            </p>
            <p>
              <strong>2. Public vs. Protected Data Boundary:</strong> Public files (<em>/data/cadets.json</em> &amp; <em>/data/cadet-metadata.json</em>) store only strictly non-PII verification fields (cadet numbers, ranks, names, institution, approved public photo URLs). Private PII (phone, email, NID, guardian contact, addresses) and secrets are excluded.
            </p>
            <p>
              <strong>3. Safe Restore &amp; Pre-Replace Backups:</strong> Every sync or JSON import first writes a timestamped pre-replace backup inside the server backup directory, matches records by stable unique ID, preserves original historical numbers, and skips older incoming timestamps unless explicitly overridden.
            </p>
            <p className="text-amber-200">
              <strong>4. Offline &amp; Firebase Scope:</strong> Cadet Identify and the Logging Sector work offline or when Firestore is temporarily unavailable using the synchronized local snapshot and local sector log store. Firebase connectivity is still required for fetching newly updated records during Admin sync and for Firebase user authentication.
            </p>
          </div>
        )}
      </div>
    </div>
  );
};
