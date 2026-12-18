import { useCallback, useEffect, useState } from "react";
import {
  Activity,
  AlertTriangle,
  CheckCircle2,
  Database,
  HardDrive,
  KeyRound,
  RefreshCw,
  Server,
  ShieldCheck,
  XCircle,
} from "lucide-react";
import { auth, storage, verifyFirestoreConfigReachable } from "../../firebase";
import { apiFetch, isJsonResponse } from "../../lib/api";
import { getServerAuthHeaders, recoverServerAuthHeaders } from "../../lib/auth";
import { checkFirestoreConnection } from "../../services/cadetSyncService";
import { fetchCentralBackupStatus } from "../../services/centralBackupService";

interface PublicHealthPayload {
  status?: string;
  service?: string;
  environment?: string;
  uptimeSeconds?: number;
  trustProxyHops?: number;
  firebaseProjectId?: string;
  firebaseDatabaseId?: string;
  corsConfigured?: boolean;
  allowedOriginCount?: number;
  storageConfigured?: {
    dataDir?: boolean;
    mediaDir?: boolean;
    dataMode?: string;
    mediaMode?: string;
    persistentDataStorage?: boolean;
    persistentMediaStorage?: boolean;
  };
  timestamp?: string;
}

interface AdminSystemHealthPayload {
  status: "healthy" | "degraded";
  timestamp: string;
  runtime: {
    service: string;
    environment: string;
    nodeVersion: string;
    uptimeSeconds: number;
    trustProxyHops: number;
    forwardedProtoDetected: boolean;
    forwardedHostDetected: boolean;
    vercelProxyDetected: boolean;
  };
  firebase: {
    projectId: string;
    databaseId: string;
    webApiKeyConfigured: boolean;
  };
  securityAndEnv: {
    sessionSecretConfigured: boolean;
    examKeySecretConfigured: boolean;
    adminLoginPasswordConfigured: boolean;
    geminiApiKeyConfigured: boolean;
    bnccAiServiceConfigured: boolean;
    corsConfigured: boolean;
    allowedOriginCount: number;
  };
  session: {
    authenticated: boolean;
    role: string;
    authSource: string;
    cookiePresent: boolean;
    bearerPresent: boolean;
    hasPermissionsMap: boolean;
  };
  storage: {
    dataDirConfigured: boolean;
    mediaDirConfigured: boolean;
    dataMode: string;
    mediaMode: string;
    persistentDataStorage: boolean;
    persistentMediaStorage: boolean;
    dataWritable: boolean;
    mediaWritable: boolean;
  };
  stores: {
    applicants: number;
    staffAccounts: number;
    cadetProfiles: number;
    portalUsers: number;
    centralCadets: number;
    certificates: number;
    notices: number;
    passwordChangeRequests: number;
    mediaAssets: number;
    exams: number;
    cmsSynced: boolean;
    cmsLastUpdated: string | null;
  };
  backup: {
    manifestPresent: boolean;
    latestVersion: string | null;
    lastSnapshotAt: string | null;
    lastSyncAt: string | null;
    totalVersions: number;
    lastIntegrityStatus: string | null;
  };
}

interface HealthSnapshot {
  checkedAt: string;
  apiLatencyMs: number | null;
  apiStatusCode: number | null;
  apiIsJson: boolean;
  apiCorsRejected: boolean;
  apiError: string | null;
  publicHealth: PublicHealthPayload | null;
  adminHealthStatusCode: number | null;
  adminHealthError: string | null;
  adminHealth: AdminSystemHealthPayload | null;
  firestore: {
    connected: boolean;
    latencyMs: number;
    message: string;
    configReachable: "valid" | "invalid_config" | "network_error";
  } | null;
  firebaseAuth: {
    signedIn: boolean;
    emailVerified: boolean;
    providerCount: number;
  };
  firebaseStorageConfigured: boolean;
  backupLive: {
    reachable: boolean;
    latestVersion: string | null;
    totalVersions: number;
    lastSyncAt: string | null;
    lastSnapshotAt: string | null;
    error: string | null;
  };
}

interface AdminSystemHealthPanelProps {
  adminRole?: string;
  onRequireReauth?: () => void;
  onOpenBackupWorkspace?: () => void;
}

function StatusChip({
  state,
  label,
}: {
  state: "ok" | "warn" | "error";
  label: string;
}) {
  const styles =
    state === "ok"
      ? "bg-emerald-500/15 border-emerald-500/35 text-emerald-300"
      : state === "warn"
      ? "bg-amber-500/15 border-amber-500/35 text-amber-300"
      : "bg-rose-500/15 border-rose-500/35 text-rose-300";

  const Icon =
    state === "ok" ? CheckCircle2 : state === "warn" ? AlertTriangle : XCircle;

  return (
    <span
      className={`inline-flex items-center gap-1.5 px-2.5 py-1 rounded-lg border text-[11px] font-bold whitespace-nowrap ${styles}`}
    >
      <Icon size={13} />
      {label}
    </span>
  );
}

function formatDuration(seconds?: number): string {
  if (!seconds || !Number.isFinite(seconds)) return "—";
  const hrs = Math.floor(seconds / 3600);
  const mins = Math.floor((seconds % 3600) / 60);
  const secs = Math.floor(seconds % 60);
  if (hrs > 0) return `${hrs}h ${mins}m ${secs}s`;
  if (mins > 0) return `${mins}m ${secs}s`;
  return `${secs}s`;
}

function formatTimestamp(iso?: string | null): string {
  if (!iso) return "Not recorded";
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return iso;
  return d.toLocaleString();
}

export function AdminSystemHealthPanel({
  adminRole = "admin",
  onRequireReauth,
  onOpenBackupWorkspace,
}: AdminSystemHealthPanelProps) {
  const [running, setRunning] = useState(false);
  const [snapshot, setSnapshot] = useState<HealthSnapshot | null>(null);

  const runDiagnostics = useCallback(async () => {
    setRunning(true);
    try {
      const apiStart = performance.now();
      let apiLatencyMs: number | null = null;
      let apiStatusCode: number | null = null;
      let apiIsJson = false;
      let apiCorsRejected = false;
      let apiError: string | null = null;
      let publicHealth: PublicHealthPayload | null = null;

      let adminHealthStatusCode: number | null = null;
      let adminHealthError: string | null = null;
      let adminHealth: AdminSystemHealthPayload | null = null;

      const publicHealthPromise = (async () => {
        try {
          const res = await apiFetch("/api/health", {
            credentials: "include",
            cache: "no-store",
          });
          apiLatencyMs = Math.round(performance.now() - apiStart);
          apiStatusCode = res.status;
          apiIsJson = isJsonResponse(res);
          if (!apiIsJson) {
            apiError =
              "Received non-JSON response (likely Vercel SPA HTML instead of Express API rewrite).";
            return;
          }
          const payload = (await res.json().catch(() => null)) as PublicHealthPayload | null;
          if (!res.ok) {
            apiError = (payload as any)?.error || `HTTP ${res.status}`;
            if (res.status === 403 && (payload as any)?.code === "ORIGIN_NOT_ALLOWED") {
              apiCorsRejected = true;
            }
            return;
          }
          publicHealth = payload;
        } catch (err) {
          apiLatencyMs = Math.round(performance.now() - apiStart);
          apiError = err instanceof Error ? err.message : "Network error connecting to backend";
        }
      })();

      const adminHealthPromise = (async () => {
        try {
          let headers = await getServerAuthHeaders();
          let res = await apiFetch("/api/admin/system-health", {
            headers,
            credentials: "include",
            cache: "no-store",
          });
          if (res.status === 401) {
            headers = await recoverServerAuthHeaders();
            res = await apiFetch("/api/admin/system-health", {
              headers,
              credentials: "include",
              cache: "no-store",
            });
          }
          adminHealthStatusCode = res.status;
          if (!isJsonResponse(res)) {
            adminHealthError = "Backend rewrite missing or returning HTML fallback.";
            return;
          }
          const data = await res.json().catch(() => null);
          if (!res.ok) {
            if (res.status === 403 && data?.code === "ORIGIN_NOT_ALLOWED") {
              apiCorsRejected = true;
            }
            adminHealthError = data?.error || `HTTP ${res.status}`;
            return;
          }
          adminHealth = data as AdminSystemHealthPayload;
        } catch (err) {
          adminHealthError =
            err instanceof Error ? err.message : "Failed to query admin diagnostics";
        }
      })();

      const firestorePromise = (async () => {
        const [conn, configReachable] = await Promise.all([
          checkFirestoreConnection(),
          verifyFirestoreConfigReachable(),
        ]);
        return {
          connected: conn.connected,
          latencyMs: conn.latencyMs,
          message: conn.message,
          configReachable,
        };
      })();

      const backupPromise = (async () => {
        try {
          const status = await fetchCentralBackupStatus();
          return {
            reachable: true,
            latestVersion: status.manifest?.currentVersionTag || null,
            totalVersions: Array.isArray(status.manifest?.versions)
              ? status.manifest.versions.length
              : 0,
            lastSyncAt: status.manifest?.lastIncrementalSyncAt || null,
            lastSnapshotAt: status.manifest?.lastBackupAt || null,
            error: null,
          };
        } catch (err) {
          return {
            reachable: false,
            latestVersion: null,
            totalVersions: 0,
            lastSyncAt: null,
            lastSnapshotAt: null,
            error: err instanceof Error ? err.message : "Backup service unreachable",
          };
        }
      })();

      const [firestoreRes, backupRes] = await Promise.all([
        firestorePromise,
        backupPromise,
        publicHealthPromise,
        adminHealthPromise,
      ]);

      const currentUser = auth.currentUser;
      const bucket = storage?.app?.options?.storageBucket || "";

      setSnapshot({
        checkedAt: new Date().toISOString(),
        apiLatencyMs,
        apiStatusCode,
        apiIsJson,
        apiCorsRejected,
        apiError,
        publicHealth,
        adminHealthStatusCode,
        adminHealthError,
        adminHealth,
        firestore: firestoreRes,
        firebaseAuth: {
          signedIn: Boolean(currentUser),
          emailVerified: Boolean(currentUser?.emailVerified),
          providerCount: Array.isArray(currentUser?.providerData)
            ? currentUser.providerData.length
            : 0,
        },
        firebaseStorageConfigured: Boolean(bucket && String(bucket).trim()),
        backupLive: backupRes,
      });
    } finally {
      setRunning(false);
    }
  }, []);

  useEffect(() => {
    void runDiagnostics();
  }, [runDiagnostics]);

  const backendHealthy = Boolean(snapshot?.apiIsJson && snapshot?.publicHealth?.status === "ok");
  const adminSessionHealthy = Boolean(snapshot?.adminHealth?.session?.authenticated);
  const firestoreHealthy = Boolean(snapshot?.firestore?.connected);
  const persistentStorageHealthy = Boolean(
    snapshot?.adminHealth?.storage?.persistentDataStorage &&
      snapshot?.adminHealth?.storage?.dataWritable &&
      snapshot?.adminHealth?.storage?.persistentMediaStorage &&
      snapshot?.adminHealth?.storage?.mediaWritable
  );

  const hints: Array<{ severity: "error" | "warn"; title: string; action: string }> = [];
  if (snapshot) {
    if (!snapshot.apiIsJson) {
      hints.push({
        severity: "error",
        title: "Vercel → Express API Proxy Missing or Misconfigured",
        action:
          "Ensure vercel.json rewrites /api/:path* to your live Render URL before the SPA fallback, and redeploy Frontend on Vercel.",
      });
    } else if (snapshot.apiCorsRejected) {
      hints.push({
        severity: "error",
        title: "Origin Rejected by Backend CORS Policy",
        action:
          "Add your Vercel production & preview URLs to ALLOWED_ORIGINS in Render Environment Variables.",
      });
    }
    if (snapshot.adminHealthStatusCode === 401) {
      hints.push({
        severity: "warn",
        title: "Express Admin Session Verification Required",
        action:
          "Your browser does not currently hold a valid Express session token. Re-verify your admin password to synchronize all backend modules.",
      });
    }
    if (snapshot.adminHealth && !persistentStorageHealthy) {
      hints.push({
        severity: "warn",
        title: "Ephemeral Server Disk Detected",
        action:
          "Mount a persistent disk at /var/data on Render (DATA_DIR=/var/data/bncc-data, MEDIA_DIR=/var/data/bncc-media) so JSON stores and uploaded media survive deploys.",
      });
    }
    if (snapshot.adminHealth && !snapshot.adminHealth.securityAndEnv.sessionSecretConfigured) {
      hints.push({
        severity: "warn",
        title: "SESSION_SECRET Not Set in Environment",
        action:
          "Configure a permanent SESSION_SECRET on Render so signed admin session cookies survive backend restarts.",
      });
    }
    if (!snapshot.firebaseAuth.signedIn) {
      hints.push({
        severity: "warn",
        title: "Firebase Auth Client Session Not Active",
        action:
          "You are authenticated via Express staff credentials only. Sign in with Firebase Admin credentials to read live Firestore listeners directly.",
      });
    }
    if (snapshot.firestore && !snapshot.firestore.connected) {
      hints.push({
        severity: "error",
        title: "Cloud Firestore Unreachable",
        action: snapshot.firestore.message,
      });
    }
  }

  return (
    <div className="space-y-6">
      {/* Top Action Header */}
      <div className="bg-[#061830] border border-white/10 rounded-2xl p-5 flex flex-wrap items-center justify-between gap-4">
        <div className="space-y-1">
          <div className="flex flex-wrap items-center gap-2.5">
            <h2 className="text-base font-bold text-white flex items-center gap-2">
              <Activity size={18} className="text-[#C5A059]" />
              Production System Health &amp; Deployment Diagnostics
            </h2>
            {snapshot && (
              <StatusChip
                state={
                  backendHealthy && adminSessionHealthy && firestoreHealthy
                    ? persistentStorageHealthy
                      ? "ok"
                      : "warn"
                    : "error"
                }
                label={
                  backendHealthy && adminSessionHealthy && firestoreHealthy
                    ? persistentStorageHealthy
                      ? "All Systems Operational"
                      : "Operational (Storage Check)"
                    : "Action Required"
                }
              />
            )}
          </div>
          <p className="text-xs text-slate-400">
            Live verification across Vercel Proxy, Render Express API, Firebase Auth, Cloud Firestore (
            {snapshot?.adminHealth?.firebase.databaseId || "cbcc-bncc-portal-db"}), Storage, and Central Backup.
            {snapshot?.checkedAt ? ` · Last checked: ${formatTimestamp(snapshot.checkedAt)}` : ""}
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-2.5">
          {snapshot?.adminHealthStatusCode === 401 && onRequireReauth && (
            <button
              type="button"
              onClick={onRequireReauth}
              className="px-3.5 py-2 rounded-xl bg-amber-500 hover:bg-amber-400 text-[#00152e] text-xs font-extrabold cursor-pointer"
            >
              Re-verify Admin Session
            </button>
          )}
          <button
            type="button"
            disabled={running}
            onClick={() => void runDiagnostics()}
            className="px-4 py-2 rounded-xl bg-[#C5A059] hover:bg-[#d4b06a] text-[#002147] text-xs font-black flex items-center gap-1.5 cursor-pointer disabled:opacity-50"
          >
            <RefreshCw size={14} className={running ? "animate-spin" : ""} />
            {running ? "Running Diagnostics..." : "Run Full Health Check"}
          </button>
        </div>
      </div>

      {/* Diagnostic Hints */}
      {hints.length > 0 && (
        <div className="space-y-2.5">
          {hints.map((hint) => (
            <div
              key={hint.title}
              className={`rounded-2xl border p-4 flex items-start gap-3 text-xs ${
                hint.severity === "error"
                  ? "bg-rose-950/50 border-rose-500/40 text-rose-100"
                  : "bg-amber-950/50 border-amber-500/40 text-amber-100"
              }`}
            >
              <AlertTriangle
                size={16}
                className={
                  hint.severity === "error"
                    ? "text-rose-400 shrink-0 mt-0.5"
                    : "text-amber-400 shrink-0 mt-0.5"
                }
              />
              <div className="space-y-0.5">
                <p className="font-bold">{hint.title}</p>
                <p className="text-white/80 leading-relaxed">{hint.action}</p>
              </div>
            </div>
          ))}
        </div>
      )}

      {/* 6 Subsystem Cards */}
      <div className="grid grid-cols-1 md:grid-cols-2 xl:grid-cols-3 gap-4">
        {/* 1. Backend Connection & API Health */}
        <div className="bg-[#061830] border border-white/10 rounded-2xl p-5 space-y-3">
          <div className="flex items-center justify-between gap-2">
            <span className="text-xs font-bold text-white flex items-center gap-2">
              <Server size={15} className="text-[#C5A059]" /> Backend API &amp; Proxy
            </span>
            <StatusChip
              state={backendHealthy ? "ok" : snapshot ? "error" : "warn"}
              label={
                backendHealthy
                  ? `Connected (${snapshot?.apiLatencyMs ?? "—"}ms)`
                  : snapshot?.apiError
                  ? "Unreachable"
                  : "Checking..."
              }
            />
          </div>
          <dl className="grid grid-cols-2 gap-y-2 text-xs">
            <dt className="text-slate-400">Endpoint</dt>
            <dd className="text-right font-mono text-slate-200">/api/health</dd>
            <dt className="text-slate-400">JSON Response</dt>
            <dd className="text-right font-semibold text-slate-200">
              {snapshot ? (snapshot.apiIsJson ? "Verified JSON" : "HTML / Non-JSON") : "—"}
            </dd>
            <dt className="text-slate-400">Environment</dt>
            <dd className="text-right font-mono text-slate-200">
              {snapshot?.adminHealth?.runtime.environment ||
                snapshot?.publicHealth?.environment ||
                "—"}
            </dd>
            <dt className="text-slate-400">Backend Uptime</dt>
            <dd className="text-right font-mono text-slate-200">
              {formatDuration(
                snapshot?.adminHealth?.runtime.uptimeSeconds ??
                  snapshot?.publicHealth?.uptimeSeconds
              )}
            </dd>
            <dt className="text-slate-400">Proxy Hops / Headers</dt>
            <dd className="text-right font-mono text-slate-200">
              {snapshot?.adminHealth
                ? `${snapshot.adminHealth.runtime.trustProxyHops} hops (${
                    snapshot.adminHealth.runtime.vercelProxyDetected ? "Proxy active" : "Direct"
                  })`
                : snapshot?.publicHealth?.trustProxyHops
                ? `${snapshot.publicHealth.trustProxyHops} hops`
                : "—"}
            </dd>
          </dl>
        </div>

        {/* 2. Firebase Auth */}
        <div className="bg-[#061830] border border-white/10 rounded-2xl p-5 space-y-3">
          <div className="flex items-center justify-between gap-2">
            <span className="text-xs font-bold text-white flex items-center gap-2">
              <KeyRound size={15} className="text-[#C5A059]" /> Firebase &amp; Admin Auth
            </span>
            <StatusChip
              state={adminSessionHealthy && snapshot?.firebaseAuth.signedIn ? "ok" : adminSessionHealthy ? "warn" : "error"}
              label={
                adminSessionHealthy
                  ? snapshot?.firebaseAuth.signedIn
                    ? "Verified Dual Auth"
                    : "Server Auth Only"
                  : "Session Unverified"
              }
            />
          </div>
          <dl className="grid grid-cols-2 gap-y-2 text-xs">
            <dt className="text-slate-400">Firebase SDK User</dt>
            <dd className="text-right font-semibold text-slate-200">
              {snapshot?.firebaseAuth.signedIn ? "Active" : "Not signed in"}
            </dd>
            <dt className="text-slate-400">Email Verified</dt>
            <dd className="text-right font-semibold text-slate-200">
              {snapshot?.firebaseAuth.emailVerified ? "Yes" : "No"}
            </dd>
            <dt className="text-slate-400">Admin RBAC Role</dt>
            <dd className="text-right font-mono text-[#C5A059]">
              {snapshot?.adminHealth?.session.role || adminRole}
            </dd>
            <dt className="text-slate-400">Server Auth Source</dt>
            <dd className="text-right font-mono text-slate-200">
              {snapshot?.adminHealth?.session.authSource || "—"}
            </dd>
            <dt className="text-slate-400">Cookie / Bearer</dt>
            <dd className="text-right font-mono text-slate-200">
              {snapshot?.adminHealth
                ? `${snapshot.adminHealth.session.cookiePresent ? "Cookie" : "No Cookie"} · ${
                    snapshot.adminHealth.session.bearerPresent ? "Bearer" : "No Bearer"
                  }`
                : "—"}
            </dd>
          </dl>
        </div>

        {/* 3. Cloud Firestore */}
        <div className="bg-[#061830] border border-white/10 rounded-2xl p-5 space-y-3">
          <div className="flex items-center justify-between gap-2">
            <span className="text-xs font-bold text-white flex items-center gap-2">
              <Database size={15} className="text-[#C5A059]" /> Cloud Firestore
            </span>
            <StatusChip
              state={firestoreHealthy ? "ok" : snapshot ? "error" : "warn"}
              label={
                firestoreHealthy
                  ? `Live (${snapshot?.firestore?.latencyMs ?? 0}ms)`
                  : snapshot
                  ? "Unreachable"
                  : "Checking..."
              }
            />
          </div>
          <dl className="grid grid-cols-2 gap-y-2 text-xs">
            <dt className="text-slate-400">Project ID</dt>
            <dd className="text-right font-mono text-slate-200 truncate">
              {snapshot?.adminHealth?.firebase.projectId ||
                snapshot?.publicHealth?.firebaseProjectId ||
                "—"}
            </dd>
            <dt className="text-slate-400">Database ID</dt>
            <dd className="text-right font-mono text-[#C5A059] truncate">
              {snapshot?.adminHealth?.firebase.databaseId ||
                snapshot?.publicHealth?.firebaseDatabaseId ||
                "cbcc-bncc-portal-db"}
            </dd>
            <dt className="text-slate-400">REST Config Probe</dt>
            <dd className="text-right font-mono text-slate-200">
              {snapshot?.firestore?.configReachable || "—"}
            </dd>
            <dt className="text-slate-400">Server SDK Key</dt>
            <dd className="text-right font-semibold text-slate-200">
              {snapshot?.adminHealth
                ? snapshot.adminHealth.firebase.webApiKeyConfigured
                  ? "Configured"
                  : "Missing"
                : "—"}
            </dd>
            <dt className="text-slate-400">Connection Note</dt>
            <dd className="text-right text-slate-300 truncate" title={snapshot?.firestore?.message || ""}>
              {snapshot?.firestore?.message || "—"}
            </dd>
          </dl>
        </div>

        {/* 4. Storage & Media Vault */}
        <div className="bg-[#061830] border border-white/10 rounded-2xl p-5 space-y-3">
          <div className="flex items-center justify-between gap-2">
            <span className="text-xs font-bold text-white flex items-center gap-2">
              <HardDrive size={15} className="text-[#C5A059]" /> Storage &amp; Disk Persistence
            </span>
            <StatusChip
              state={
                persistentStorageHealthy
                  ? "ok"
                  : snapshot?.adminHealth?.storage.dataWritable
                  ? "warn"
                  : "error"
              }
              label={
                persistentStorageHealthy
                  ? "Persistent & Writable"
                  : snapshot?.adminHealth?.storage.dataWritable
                  ? "Ephemeral Mode"
                  : "Check Required"
              }
            />
          </div>
          <dl className="grid grid-cols-2 gap-y-2 text-xs">
            <dt className="text-slate-400">Firebase Storage Bucket</dt>
            <dd className="text-right font-semibold text-slate-200">
              {snapshot?.firebaseStorageConfigured ? "Configured" : "Not set"}
            </dd>
            <dt className="text-slate-400">DATA_DIR Storage</dt>
            <dd className="text-right font-mono text-slate-200">
              {snapshot?.adminHealth
                ? `${snapshot.adminHealth.storage.dataMode} (${
                    snapshot.adminHealth.storage.dataWritable ? "R/W" : "Read-only"
                  })`
                : snapshot?.publicHealth?.storageConfigured?.dataMode || "—"}
            </dd>
            <dt className="text-slate-400">MEDIA_DIR Storage</dt>
            <dd className="text-right font-mono text-slate-200">
              {snapshot?.adminHealth
                ? `${snapshot.adminHealth.storage.mediaMode} (${
                    snapshot.adminHealth.storage.mediaWritable ? "R/W" : "Read-only"
                  })`
                : snapshot?.publicHealth?.storageConfigured?.mediaMode || "—"}
            </dd>
            <dt className="text-slate-400">Render Disk Mounted</dt>
            <dd className="text-right font-semibold text-slate-200">
              {snapshot?.adminHealth
                ? snapshot.adminHealth.storage.persistentDataStorage
                  ? "Yes (Persistent)"
                  : "No (Local/Tmp)"
                : "—"}
            </dd>
            <dt className="text-slate-400">Media Assets Vault</dt>
            <dd className="text-right font-mono text-slate-200">
              {snapshot?.adminHealth?.stores.mediaAssets ?? "—"} files
            </dd>
          </dl>
        </div>

        {/* 5. Security, Secrets & CORS */}
        <div className="bg-[#061830] border border-white/10 rounded-2xl p-5 space-y-3">
          <div className="flex items-center justify-between gap-2">
            <span className="text-xs font-bold text-white flex items-center gap-2">
              <ShieldCheck size={15} className="text-[#C5A059]" /> Security &amp; Environment Checks
            </span>
            <StatusChip
              state={
                snapshot?.adminHealth?.securityAndEnv.sessionSecretConfigured &&
                snapshot?.adminHealth?.securityAndEnv.corsConfigured
                  ? "ok"
                  : "warn"
              }
              label={
                snapshot?.adminHealth?.securityAndEnv.sessionSecretConfigured
                  ? "Hardened"
                  : "Check Env Vars"
              }
            />
          </div>
          <dl className="grid grid-cols-2 gap-y-2 text-xs">
            <dt className="text-slate-400">SESSION_SECRET</dt>
            <dd className="text-right font-semibold text-slate-200">
              {snapshot?.adminHealth?.securityAndEnv.sessionSecretConfigured
                ? "Configured"
                : "Ephemeral fallback"}
            </dd>
            <dt className="text-slate-400">EXAM_KEY_SECRET</dt>
            <dd className="text-right font-semibold text-slate-200">
              {snapshot?.adminHealth?.securityAndEnv.examKeySecretConfigured
                ? "Configured"
                : "Derived fallback"}
            </dd>
            <dt className="text-slate-400">CORS Allowlist</dt>
            <dd className="text-right font-mono text-slate-200">
              {snapshot?.adminHealth
                ? `${snapshot.adminHealth.securityAndEnv.allowedOriginCount} origin rule(s)`
                : snapshot?.publicHealth
                ? `${snapshot.publicHealth.allowedOriginCount ?? 0} origin rule(s)`
                : "—"}
            </dd>
            <dt className="text-slate-400">GEMINI_API_KEY</dt>
            <dd className="text-right font-semibold text-slate-200">
              {snapshot?.adminHealth?.securityAndEnv.geminiApiKeyConfigured
                ? "Configured"
                : "Not set"}
            </dd>
            <dt className="text-slate-400">RBAC Permissions Map</dt>
            <dd className="text-right font-semibold text-slate-200">
              {snapshot?.adminHealth?.session.hasPermissionsMap ? "Custom / Active" : "Role Default"}
            </dd>
          </dl>
        </div>

        {/* 6. Central Backup & Sync Health */}
        <div className="bg-[#061830] border border-white/10 rounded-2xl p-5 space-y-3">
          <div className="flex items-center justify-between gap-2">
            <span className="text-xs font-bold text-white flex items-center gap-2">
              <HardDrive size={15} className="text-[#C5A059]" /> Central Backup &amp; Sync
            </span>
            <StatusChip
              state={snapshot?.backupLive.reachable ? "ok" : "warn"}
              label={
                snapshot?.backupLive.reachable
                  ? snapshot.backupLive.latestVersion || "Ready"
                  : "Check Backup API"
              }
            />
          </div>
          <dl className="grid grid-cols-2 gap-y-2 text-xs">
            <dt className="text-slate-400">Manifest Present</dt>
            <dd className="text-right font-semibold text-slate-200">
              {snapshot?.adminHealth?.backup.manifestPresent ? "Yes" : "No"}
            </dd>
            <dt className="text-slate-400">Latest Snapshot</dt>
            <dd className="text-right font-mono text-[#C5A059]">
              {snapshot?.backupLive.latestVersion ||
                snapshot?.adminHealth?.backup.latestVersion ||
                "None yet"}
            </dd>
            <dt className="text-slate-400">Stored Versions</dt>
            <dd className="text-right font-mono text-slate-200">
              {snapshot?.backupLive.totalVersions ??
                snapshot?.adminHealth?.backup.totalVersions ??
                0}
            </dd>
            <dt className="text-slate-400">Last Incremental Sync</dt>
            <dd className="text-right text-slate-200 truncate">
              {formatTimestamp(
                snapshot?.backupLive.lastSyncAt || snapshot?.adminHealth?.backup.lastSyncAt
              )}
            </dd>
            <dt className="text-slate-400">Last Snapshot</dt>
            <dd className="text-right text-slate-200 truncate">
              {formatTimestamp(
                snapshot?.backupLive.lastSnapshotAt ||
                  snapshot?.adminHealth?.backup.lastSnapshotAt
              )}
            </dd>
          </dl>
          {onOpenBackupWorkspace && (
            <button
              type="button"
              onClick={onOpenBackupWorkspace}
              className="w-full py-2 rounded-xl bg-white/5 hover:bg-white/10 border border-white/10 text-xs font-bold text-slate-200 cursor-pointer"
            >
              Open Database Backup &amp; Sync
            </button>
          )}
        </div>
      </div>

      {/* Persistent Backend Store Counts */}
      {snapshot?.adminHealth && (
        <div className="bg-[#061830] border border-white/10 rounded-2xl p-5 space-y-4">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <div>
              <h3 className="text-sm font-bold text-white">Backend Persistent Record Summary</h3>
              <p className="text-xs text-slate-400">
                Live counts verified directly from Express server storage (
                {snapshot.adminHealth.storage.dataMode})
              </p>
            </div>
            <span className="text-[11px] font-mono text-slate-400">
              CMS Sync: {formatTimestamp(snapshot.adminHealth.stores.cmsLastUpdated)}
            </span>
          </div>

          <div className="grid grid-cols-2 sm:grid-cols-3 md:grid-cols-5 gap-3">
            {[
              { label: "Applicants", value: snapshot.adminHealth.stores.applicants },
              { label: "Central Cadets", value: snapshot.adminHealth.stores.centralCadets },
              { label: "Cadet Profiles", value: snapshot.adminHealth.stores.cadetProfiles },
              { label: "Portal Users", value: snapshot.adminHealth.stores.portalUsers },
              { label: "Staff Accounts", value: snapshot.adminHealth.stores.staffAccounts },
              { label: "Certificates", value: snapshot.adminHealth.stores.certificates },
              { label: "Notice Studio", value: snapshot.adminHealth.stores.notices },
              { label: "PW Change Req", value: snapshot.adminHealth.stores.passwordChangeRequests },
              { label: "Exams Vault", value: snapshot.adminHealth.stores.exams },
              { label: "Media Assets", value: snapshot.adminHealth.stores.mediaAssets },
            ].map((item) => (
              <div
                key={item.label}
                className="bg-[#020B18] border border-white/10 rounded-xl p-3 space-y-1"
              >
                <p className="text-[11px] text-slate-400 font-medium">{item.label}</p>
                <p className="text-lg font-extrabold font-mono text-white">{item.value}</p>
              </div>
            ))}
          </div>
        </div>
      )}
    </div>
  );
}
