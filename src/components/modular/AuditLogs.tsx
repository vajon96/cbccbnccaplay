import { useEffect, useMemo, useState } from "react";
import { motion } from "framer-motion";
import {
  History,
  User,
  Settings,
  ShieldAlert,
  CheckCircle2,
  Search,
  Database,
  Download,
  RefreshCw,
} from "lucide-react";
import {
  getLocalClientSectorLogs,
  loadLocalCadetStore,
  lookupLocalCadetForLog,
} from "../../services/cadetLocalStore";
import { fetchSectorLogsFromBackend } from "../../services/cadetSyncService";
import { CadetSectorLogEntry, SectorLogCategory } from "../../types/cadetSync";
import { apiFetch, isJsonResponse } from "../../lib/api";
import { getServerAuthHeaders } from "../../lib/auth";

export type ExtendedLogCategory = SectorLogCategory | "CERT_QR_PDF" | "CADET_DB_SYNC";

export interface AuditLogInput {
  id: string;
  type: string;
  details: string;
  timestamp: string;
  actorName: string;
  adminId?: string;
  severity: "info" | "warning" | "error";
  source?: "local_store" | "firestore" | "express_sync" | "activity_api";
  category?: ExtendedLogCategory;
  cadetId?: string;
  candidateId?: string;
  cadetNumber?: string;
  cadetName?: string;
}

function inferCategory(log: AuditLogInput): ExtendedLogCategory {
  if (log.category) return log.category;
  const t = String(log.type || "").toUpperCase();
  if (
    t.includes("CERTIFICATE") ||
    t.includes("PDF") ||
    t.includes("QR_CODE") ||
    t.includes("PHOTO_LOADING")
  ) {
    return "CERT_QR_PDF";
  }
  if (
    t.includes("CADET_PROFILE_SYNCHRONIZED") ||
    t.includes("CADET_ACCOUNT_LINKED") ||
    t.includes("CADET_ACCOUNT_UNLINKED") ||
    t.includes("CADET_DATABASE") ||
    t.includes("ADMIN_DATA_UPDATED")
  ) {
    return "CADET_DB_SYNC";
  }
  if (t.includes("SYNC")) return "SYNC_EVENT";
  if (t.includes("EXPORT") || t.includes("IMPORT")) return "EXPORT_IMPORT";
  if (t.includes("VERIFY") || t.includes("VERIFICATION")) return "VERIFICATION_CHECK";
  if (t.includes("IDENTIFY") || t.includes("CLAIM") || t.includes("LOOKUP")) {
    return "CADET_IDENTIFY";
  }
  return "ADMIN_ACTION";
}

export function AuditLogs({ logs }: { logs: AuditLogInput[] }) {
  const [sectorLogs, setSectorLogs] = useState<CadetSectorLogEntry[]>([]);
  const [activityApiLogs, setActivityApiLogs] = useState<AuditLogInput[]>([]);
  const [loadingSector, setLoadingSector] = useState(false);
  const [searchQuery, setSearchQuery] = useState("");
  const [categoryFilter, setCategoryFilter] = useState<"ALL" | ExtendedLogCategory>("ALL");
  const [localSnapshotCount, setLocalSnapshotCount] = useState<number>(0);
  const [lastSyncedAt, setLastSyncedAt] = useState<string | null>(null);
  const [resolvedCadetHint, setResolvedCadetHint] = useState<string | null>(null);

  const loadIndependentLogs = async () => {
    setLoadingSector(true);
    try {
      const headers = await getServerAuthHeaders().catch(() => ({}));
      const [backendLogs, store, actData] = await Promise.all([
        fetchSectorLogsFromBackend(),
        loadLocalCadetStore(false),
        apiFetch("/api/admin/activity-logs", { headers, credentials: "include" })
          .then(async (r) => (r.ok && isJsonResponse(r) ? await r.json() : null))
          .catch(() => null),
      ]);
      const clientLogs = getLocalClientSectorLogs();
      const map = new Map<string, CadetSectorLogEntry>();
      for (const l of [...clientLogs, ...backendLogs]) {
        if (l?.id) map.set(l.id, l);
      }
      setSectorLogs(
        Array.from(map.values()).sort((a, b) =>
          String(b.timestamp || "").localeCompare(String(a.timestamp || ""))
        )
      );
      const mappedAct: AuditLogInput[] = Array.isArray(actData?.logs)
        ? actData.logs.map((entry: any) => {
            const actionStr = String(entry.action || "ADMIN_ACTION");
            const isErr =
              actionStr.includes("FAILURE") ||
              actionStr.includes("ERROR") ||
              actionStr.includes("REVOKED");
            const isWarn = actionStr.includes("UNLINK");
            return {
              id: `${entry.id}_${actionStr}`,
              type: actionStr,
              details: String(entry.details || ""),
              timestamp: String(entry.timestamp || ""),
              actorName: String(entry.actorName || "Administrator"),
              adminId: String(entry.adminId || "system"),
              severity: isErr ? "error" : isWarn ? "warning" : "info",
              source: "activity_api",
              candidateId: String(entry.candidateId || entry.cadetNumber || "—"),
              cadetNumber: String(entry.cadetNumber || ""),
            };
          })
        : [];
      setActivityApiLogs(mappedAct);
      setLocalSnapshotCount(store.records.length);
      setLastSyncedAt(store.metadata.lastSyncedAt);
    } finally {
      setLoadingSector(false);
    }
  };

  useEffect(() => {
    void loadIndependentLogs();
  }, []);

  useEffect(() => {
    const clean = searchQuery.trim();
    if (!clean || clean.length < 2) {
      setResolvedCadetHint(null);
      return;
    }
    void lookupLocalCadetForLog(clean).then((match) => {
      if (match) {
        setResolvedCadetHint(
          `Local Store Match: ${match.fullNameEnglish} (Cadet No: ${match.cadetNumber}, ${match.cadetStatus})`
        );
      } else {
        setResolvedCadetHint(null);
      }
    });
  }, [searchQuery]);

  const mergedLogs = useMemo(() => {
    const byId = new Map<string, AuditLogInput>();
    for (const act of activityApiLogs) {
      byId.set(act.id, {
        ...act,
        category: inferCategory(act),
      });
    }
    for (const s of sectorLogs) {
      if (!byId.has(s.id)) {
        byId.set(s.id, {
          id: s.id,
          type: s.type,
          details: s.details,
          timestamp: s.timestamp,
          actorName: s.actorName || s.actorUid || "System",
          adminId: s.actorUid,
          severity: s.severity,
          source: s.source,
          category: s.category,
          cadetId: s.cadetId,
          candidateId: s.cadetId || s.cadetNumber,
          cadetNumber: s.cadetNumber,
          cadetName: s.cadetName,
        });
      }
    }
    for (const f of logs) {
      if (!f?.id) continue;
      if (!byId.has(f.id)) {
        byId.set(f.id, {
          ...f,
          source: f.source || "firestore",
          category: inferCategory(f),
        });
      }
    }
    return Array.from(byId.values()).sort((a, b) =>
      String(b.timestamp || "").localeCompare(String(a.timestamp || ""))
    );
  }, [activityApiLogs, logs, sectorLogs]);

  const filteredLogs = useMemo(() => {
    const q = searchQuery.trim().toLowerCase();
    return mergedLogs.filter((log) => {
      const cat = inferCategory(log);
      if (categoryFilter !== "ALL" && cat !== categoryFilter) return false;
      if (!q) return true;
      const blob = `${log.type} ${log.details} ${log.actorName} ${log.adminId || ""} ${log.cadetNumber || ""} ${log.cadetName || ""} ${log.cadetId || ""} ${log.candidateId || ""}`.toLowerCase();
      return blob.includes(q);
    });
  }, [mergedLogs, categoryFilter, searchQuery]);

  const getSeverityStyles = (severity: string) => {
    switch (severity) {
      case "error":
        return "text-red-400 border-red-400/20 bg-red-400/5";
      case "warning":
        return "text-amber-400 border-amber-400/20 bg-amber-400/5";
      default:
        return "text-cyan-400 border-cyan-400/20 bg-cyan-400/5";
    }
  };

  const getIcon = (type: string) => {
    if (type.includes("CREATE") || type.includes("SYNC")) return CheckCircle2;
    if (type.includes("DELETE") || type.includes("REVOKE")) return ShieldAlert;
    if (type.includes("UPDATE") || type.includes("IMPORT") || type.includes("EXPORT")) {
      return Settings;
    }
    return User;
  };

  const handleDownloadAuditReport = () => {
    const payload = {
      reportType: "CBCC_BNCC_LOGGING_SECTOR_AUDIT_REPORT",
      generatedAt: new Date().toISOString(),
      localStoreSnapshotCount: localSnapshotCount,
      localStoreLastSyncedAt: lastSyncedAt,
      totalEntries: filteredLogs.length,
      logs: filteredLogs,
    };
    const blob = new Blob([JSON.stringify(payload, null, 2)], {
      type: "application/json;charset=utf-8",
    });
    const url = URL.createObjectURL(blob);
    const a = document.createElement("a");
    a.href = url;
    a.download = `cbcc-bncc-audit-report-${new Date().toISOString().slice(0, 10)}.json`;
    document.body.appendChild(a);
    a.click();
    document.body.removeChild(a);
    URL.revokeObjectURL(url);
  };

  return (
    <div className="glass-card rounded-[2rem] overflow-hidden border border-white/10 bg-[#061830] flex flex-col h-full">
      <div className="p-6 border-b border-white/10 bg-white/5 flex flex-wrap items-center justify-between gap-3">
        <div className="space-y-1">
          <div className="flex items-center gap-3">
            <History size={20} className="text-[#C5A059]" />
            <h3 className="text-sm font-black uppercase tracking-widest text-white">
              Logging Sector &amp; System Audit Trail
            </h3>
          </div>
          <p className="text-[11px] text-slate-400 flex flex-wrap items-center gap-2">
            <span className="inline-flex items-center gap-1 text-emerald-300 font-semibold">
              <Database size={12} /> Local Store Active ({localSnapshotCount} cadet refs)
            </span>
            {lastSyncedAt && (
              <span>· Last Sync: {new Date(lastSyncedAt).toLocaleString()}</span>
            )}
          </p>
        </div>

        <button
          type="button"
          onClick={() => void loadIndependentLogs()}
          disabled={loadingSector}
          className="text-[10px] font-black uppercase px-4 py-2 bg-white/5 border border-white/10 rounded-xl hover:bg-white/10 transition-all text-slate-200 flex items-center gap-1.5 cursor-pointer"
        >
          <RefreshCw size={12} className={loadingSector ? "animate-spin" : ""} />
          Refresh Local Logs
        </button>
      </div>

      {/* Filter & Local Cadet Lookup Strip */}
      <div className="p-4 border-b border-white/10 bg-[#020B18]/70 space-y-2.5">
        <div className="flex flex-col sm:flex-row gap-2.5">
          <div className="relative flex-1">
            <Search size={14} className="absolute left-3 top-1/2 -translate-y-1/2 text-slate-400" />
            <input
              type="text"
              value={searchQuery}
              onChange={(e) => setSearchQuery(e.target.value)}
              placeholder="Search logs by Cadet No, Name, Event Type, or Admin..."
              className="w-full pl-9 pr-3 py-2 rounded-xl bg-[#061830] border border-white/15 text-xs text-white placeholder-slate-500 outline-none focus:border-[#C5A059]"
            />
          </div>
          <select
            value={categoryFilter}
            onChange={(e) => setCategoryFilter(e.target.value as any)}
            className="px-3 py-2 rounded-xl bg-[#061830] border border-white/15 text-xs text-slate-200 outline-none focus:border-[#C5A059]"
          >
            <option value="ALL">All Categories ({mergedLogs.length})</option>
            <option value="CERT_QR_PDF">Certificates, QR &amp; PDF Events</option>
            <option value="CADET_DB_SYNC">Cadet DB Link, Unlink &amp; Sync Events</option>
            <option value="CADET_IDENTIFY">Cadet Identify Lookups</option>
            <option value="VERIFICATION_CHECK">Verification Checks</option>
            <option value="SYNC_EVENT">Synchronization Events</option>
            <option value="EXPORT_IMPORT">Export / Import Events</option>
            <option value="ADMIN_ACTION">Admin &amp; Portal Actions</option>
          </select>
        </div>
        {resolvedCadetHint && (
          <div className="px-3 py-1.5 rounded-lg bg-[#C5A059]/10 border border-[#C5A059]/30 text-[11px] text-[#C5A059] font-semibold">
            {resolvedCadetHint}
          </div>
        )}
      </div>

      <div className="flex-grow overflow-y-auto no-scrollbar p-6 space-y-3 max-h-[580px]">
        {filteredLogs.length === 0 ? (
          <div className="py-12 text-center text-xs text-slate-400">
            No audit log entries match the current filter. Local sector logs remain preserved independently of Firebase status.
          </div>
        ) : (
          filteredLogs.map((log, idx) => {
            const Icon = getIcon(log.type);
            return (
              <motion.div
                initial={{ opacity: 0, x: -10 }}
                animate={{ opacity: 1, x: 0 }}
                transition={{ delay: Math.min(idx, 12) * 0.03 }}
                key={log.id}
                className={`p-4 rounded-2xl border flex items-start gap-4 group transition-colors hover:bg-white/5 ${getSeverityStyles(log.severity)}`}
              >
                <div className="w-10 h-10 rounded-xl bg-black/20 flex items-center justify-center shrink-0">
                  <Icon size={18} />
                </div>
                <div className="flex-grow space-y-1 min-w-0">
                  <div className="flex flex-wrap justify-between items-start gap-2">
                    <div className="flex flex-wrap items-center gap-2">
                      <span className="text-[10px] font-black uppercase tracking-widest">
                        {log.type}
                      </span>
                      <span className="px-2 py-0.5 rounded bg-black/30 text-[9px] font-mono text-slate-300 border border-white/10">
                        {log.source === "activity_api"
                          ? "Admin Activity"
                          : log.source === "firestore"
                          ? "Firestore"
                          : log.source === "express_sync"
                          ? "Local Sync Audit"
                          : "Local Store"}
                      </span>
                    </div>
                    <span className="text-[9px] font-bold opacity-70 font-mono">
                      {new Date(log.timestamp).toLocaleString([], {
                        dateStyle: "short",
                        timeStyle: "short",
                      })}
                    </span>
                  </div>
                  <p className="text-xs font-bold text-white leading-relaxed break-words">
                    {log.details}
                  </p>
                  <div className="flex flex-wrap items-center gap-3 pt-1 opacity-85 text-[10px] font-bold">
                    <span className="inline-flex items-center gap-1">
                      <User size={10} /> Admin: {log.actorName}
                      {log.adminId ? ` (${log.adminId})` : ""}
                    </span>
                    {(log.candidateId || log.cadetId) && (
                      <span className="font-mono text-sky-300">
                        Candidate ID: {log.candidateId || log.cadetId}
                      </span>
                    )}
                    {log.cadetNumber && (
                      <span className="font-mono text-[#C5A059]">
                        Cadet No: {log.cadetNumber}
                        {log.cadetName ? ` (${log.cadetName})` : ""}
                      </span>
                    )}
                  </div>
                </div>
              </motion.div>
            );
          })
        )}
      </div>

      <div className="p-4 bg-white/5 border-t border-white/10">
        <button
          type="button"
          onClick={handleDownloadAuditReport}
          className="w-full py-3 rounded-xl bg-[#020B18] hover:bg-white/10 border border-white/10 text-[11px] font-black uppercase tracking-widest text-[#C5A059] transition-colors flex items-center justify-center gap-2 cursor-pointer"
        >
          <Download size={14} />
          Download Full Audit Report (JSON)
        </button>
      </div>
    </div>
  );
}
