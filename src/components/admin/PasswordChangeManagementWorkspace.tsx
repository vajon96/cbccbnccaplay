import React, { useCallback, useEffect, useMemo, useState } from "react";
import { Link } from "react-router-dom";
import {
  AlertCircle,
  CheckCircle2,
  Clock,
  ExternalLink,
  History,
  KeyRound,
  Loader2,
  RefreshCw,
  Search,
  Shield,
  ShieldAlert,
  ShieldCheck,
  User,
  UserCheck,
  X,
  XCircle,
} from "lucide-react";
import { resolveMediaUrl } from "../../lib/api";
import {
  approvePasswordChangeRequest,
  fetchAdminPasswordChangeRequests,
  rejectPasswordChangeRequest,
} from "../../services/passwordChangeService";
import type {
  PasswordChangeRequestEnriched,
  PasswordChangeRequestStatus,
} from "../../types/passwordChange";

type StatusFilter = "ALL" | PasswordChangeRequestStatus;

export interface PasswordChangeManagementWorkspaceProps {
  currentAdminUid?: string;
  onNotify?: (message: string, type?: "success" | "error" | "info") => void;
  onCountsChanged?: (pendingCount: number) => void;
}

function formatDateTime(iso?: string): string {
  if (!iso) return "—";
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return "—";
  return d.toLocaleString(undefined, {
    year: "numeric",
    month: "short",
    day: "2-digit",
    hour: "2-digit",
    minute: "2-digit",
  });
}

function adminStatusStyle(status: PasswordChangeRequestStatus): string {
  switch (status) {
    case "Pending":
      return "bg-amber-500/15 text-amber-300 border-amber-500/35";
    case "Approved":
      return "bg-sky-500/15 text-sky-300 border-sky-500/35";
    case "Completed":
      return "bg-emerald-500/15 text-emerald-300 border-emerald-500/35";
    case "Rejected":
      return "bg-rose-500/15 text-rose-300 border-rose-500/35";
    case "Expired":
    default:
      return "bg-slate-500/15 text-slate-300 border-slate-500/35";
  }
}

export const PasswordChangeManagementWorkspace: React.FC<
  PasswordChangeManagementWorkspaceProps
> = ({ currentAdminUid = "", onNotify, onCountsChanged }) => {
  const [requests, setRequests] = useState<PasswordChangeRequestEnriched[]>([]);
  const [counts, setCounts] = useState({
    total: 0,
    pending: 0,
    approved: 0,
    rejected: 0,
    completed: 0,
    expired: 0,
  });
  const [loading, setLoading] = useState(true);
  const [refreshing, setRefreshing] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const [statusFilter, setStatusFilter] = useState<StatusFilter>("ALL");
  const [searchTerm, setSearchTerm] = useState("");

  // Review Modals
  const [approveTarget, setApproveTarget] =
    useState<PasswordChangeRequestEnriched | null>(null);
  const [ownershipVerified, setOwnershipVerified] = useState(false);
  const [approving, setApproving] = useState(false);

  const [rejectTarget, setRejectTarget] =
    useState<PasswordChangeRequestEnriched | null>(null);
  const [rejectionReason, setRejectionReason] = useState("");
  const [rejecting, setRejecting] = useState(false);

  const [profileTarget, setProfileTarget] =
    useState<PasswordChangeRequestEnriched | null>(null);
  const [historyTarget, setHistoryTarget] =
    useState<PasswordChangeRequestEnriched | null>(null);

  const loadRequests = useCallback(
    async (silent = false) => {
      if (silent) setRefreshing(true);
      else setLoading(true);
      setError(null);
      try {
        const res = await fetchAdminPasswordChangeRequests();
        setRequests(res.requests);
        setCounts(res.counts);
        onCountsChanged?.(res.counts.pending);
      } catch (err: any) {
        setError(err?.message || "Failed to load password change requests.");
      } finally {
        setLoading(false);
        setRefreshing(false);
      }
    },
    [onCountsChanged]
  );

  useEffect(() => {
    void loadRequests(false);
  }, [loadRequests]);

  const filteredRequests = useMemo(() => {
    const q = searchTerm.trim().toLowerCase();
    return requests.filter((req) => {
      if (statusFilter !== "ALL" && req.status !== statusFilter) return false;
      if (!q) return true;
      const haystack = [
        req.displayName,
        req.userId,
        req.cadetNumber,
        req.requestId,
        req.maskedEmail,
        req.accountType,
        req.accountSummary?.institution,
      ]
        .filter(Boolean)
        .join(" ")
        .toLowerCase();
      return haystack.includes(q);
    });
  }, [requests, statusFilter, searchTerm]);

  const handleOpenApprove = (req: PasswordChangeRequestEnriched) => {
    setApproveTarget(req);
    setOwnershipVerified(false);
  };

  const handleConfirmApprove = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!approveTarget || !ownershipVerified) return;
    setApproving(true);
    try {
      const updated = await approvePasswordChangeRequest(approveTarget.requestId);
      setRequests((prev) =>
        prev.map((r) => (r.requestId === updated.requestId ? updated : r))
      );
      setApproveTarget(null);
      setOwnershipVerified(false);
      await loadRequests(true);
      onNotify?.(
        `Approved password change authorization for ${updated.displayName}.`,
        "success"
      );
    } catch (err: any) {
      onNotify?.(err?.message || "Approval failed.", "error");
    } finally {
      setApproving(false);
    }
  };

  const handleOpenReject = (req: PasswordChangeRequestEnriched) => {
    setRejectTarget(req);
    setRejectionReason("");
  };

  const handleConfirmReject = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!rejectTarget) return;
    setRejecting(true);
    try {
      const updated = await rejectPasswordChangeRequest(
        rejectTarget.requestId,
        rejectionReason
      );
      setRequests((prev) =>
        prev.map((r) => (r.requestId === updated.requestId ? updated : r))
      );
      setRejectTarget(null);
      setRejectionReason("");
      await loadRequests(true);
      onNotify?.(
        `Rejected password change request for ${updated.displayName}.`,
        "info"
      );
    } catch (err: any) {
      onNotify?.(err?.message || "Rejection failed.", "error");
    } finally {
      setRejecting(false);
    }
  };

  return (
    <div className="space-y-6 text-slate-100">
      {/* Top Institutional Header & Privacy Notice */}
      <section className="bg-[#061830] border border-white/10 rounded-2xl p-5 sm:p-6 space-y-5">
        <div className="flex flex-col lg:flex-row lg:items-center justify-between gap-4">
          <div className="flex items-start gap-3.5">
            <div className="w-11 h-11 rounded-2xl bg-[#C5A059]/20 border border-[#C5A059]/40 flex items-center justify-center text-[#C5A059] shrink-0">
              <KeyRound size={22} />
            </div>
            <div>
              <h2 className="text-base sm:text-lg font-extrabold tracking-tight text-white uppercase">
                Password Change Request Management
              </h2>
              <p className="text-xs text-slate-300 mt-0.5 max-w-2xl">
                Verify account ownership and institutional profile records before issuing temporary, single-use password-change authorization.
              </p>
            </div>
          </div>

          <button
            type="button"
            disabled={refreshing || loading}
            onClick={() => void loadRequests(true)}
            className="self-start lg:self-auto px-4 py-2 rounded-xl bg-white/10 hover:bg-white/20 border border-white/15 text-xs font-bold text-white flex items-center gap-2 cursor-pointer disabled:opacity-50"
          >
            <RefreshCw size={14} className={refreshing ? "animate-spin text-[#C5A059]" : "text-[#C5A059]"} />
            <span>{refreshing ? "Refreshing..." : "Refresh Queue"}</span>
          </button>
        </div>

        {/* Strict Zero-Credential Privacy Safeguard */}
        <div className="p-3.5 rounded-xl bg-[#002147] border border-[#C5A059]/30 text-xs text-slate-200 flex items-start gap-2.5">
          <ShieldCheck size={16} className="text-[#C5A059] shrink-0 mt-0.5" />
          <span>
            <strong className="text-white">Credential Isolation Policy:</strong>{" "}
            Administrators never view user current passwords, newly chosen passwords, password hashes, or authentication tokens. Users execute their password update strictly inside Firebase Authentication after approval.
          </span>
        </div>

        {/* KPI Counters */}
        <div className="grid grid-cols-2 sm:grid-cols-3 lg:grid-cols-6 gap-3">
          <KpiCard label="Total Requests" value={counts.total} />
          <KpiCard label="Pending Review" value={counts.pending} tone="amber" />
          <KpiCard label="Approved" value={counts.approved} tone="sky" />
          <KpiCard label="Completed" value={counts.completed} tone="emerald" />
          <KpiCard label="Rejected" value={counts.rejected} tone="rose" />
          <KpiCard label="Expired" value={counts.expired} tone="slate" />
        </div>
      </section>

      {/* Filter & Search Toolbar */}
      <section className="bg-[#061830] border border-white/10 rounded-2xl p-4 flex flex-col lg:flex-row lg:items-center justify-between gap-3">
        <div className="flex flex-wrap items-center gap-1.5">
          {(
            [
              "ALL",
              "Pending",
              "Approved",
              "Completed",
              "Rejected",
              "Expired",
            ] as StatusFilter[]
          ).map((st) => {
            const active = statusFilter === st;
            return (
              <button
                key={st}
                type="button"
                onClick={() => setStatusFilter(st)}
                className={`px-3 py-1.5 rounded-lg text-xs font-bold transition-colors cursor-pointer ${
                  active
                    ? "bg-[#C5A059] text-[#002147]"
                    : "bg-white/5 text-slate-300 hover:bg-white/10 hover:text-white"
                }`}
              >
                {st === "ALL" ? `All (${counts.total})` : st}
              </button>
            );
          })}
        </div>

        <div className="relative w-full lg:w-80">
          <Search
            size={15}
            className="absolute left-3 top-1/2 -translate-y-1/2 text-slate-400"
          />
          <input
            type="text"
            value={searchTerm}
            onChange={(e) => setSearchTerm(e.target.value)}
            placeholder="Search name, Cadet No, User ID..."
            className="w-full pl-9 pr-3.5 py-2 rounded-xl bg-[#031024] border border-white/15 text-xs text-white placeholder:text-slate-500 outline-none focus:border-[#C5A059]"
          />
        </div>
      </section>

      {error && (
        <div className="p-4 rounded-xl bg-rose-500/15 border border-rose-500/35 text-xs font-semibold text-rose-200 flex items-center gap-2">
          <AlertCircle size={16} />
          <span>{error}</span>
        </div>
      )}

      {/* Request Cards */}
      {loading ? (
        <div className="bg-[#061830] border border-white/10 rounded-2xl p-12 flex flex-col items-center justify-center gap-3 text-slate-300">
          <Loader2 size={28} className="animate-spin text-[#C5A059]" />
          <p className="text-xs font-bold uppercase tracking-wider">
            Loading Password Change Requests...
          </p>
        </div>
      ) : filteredRequests.length === 0 ? (
        <div className="bg-[#061830] border border-white/10 rounded-2xl p-12 text-center space-y-2">
          <Shield size={30} className="mx-auto text-slate-500" />
          <h3 className="text-sm font-bold text-white">No Matching Requests</h3>
          <p className="text-xs text-slate-400">
            No password change requests match the selected filter or search criteria.
          </p>
        </div>
      ) : (
        <div className="space-y-4">
          {filteredRequests.map((req) => {
            const avatarSrc = resolveMediaUrl(req.photoUrl || "");
            const isSelfRequest =
              Boolean(currentAdminUid) && req.userUid === currentAdminUid;

            return (
              <article
                key={req.requestId}
                className="bg-[#061830] border border-white/10 rounded-2xl p-5 space-y-4 hover:border-[#C5A059]/35 transition-colors"
              >
                {/* Header Row: Photo, Identity & Status */}
                <div className="flex flex-col md:flex-row md:items-start justify-between gap-4">
                  <div className="flex items-start gap-3.5 min-w-0">
                    <div className="w-14 h-14 rounded-2xl bg-[#002147] border border-[#C5A059]/40 overflow-hidden flex items-center justify-center shrink-0">
                      {avatarSrc ? (
                        <img
                          src={avatarSrc}
                          alt={req.displayName}
                          className="w-full h-full object-cover"
                          referrerPolicy="no-referrer"
                        />
                      ) : (
                        <User size={24} className="text-[#C5A059]" />
                      )}
                    </div>
                    <div className="min-w-0 space-y-1">
                      <div className="flex flex-wrap items-center gap-2">
                        <h3 className="text-sm sm:text-base font-extrabold text-white truncate">
                          {req.displayName}
                        </h3>
                        <span
                          className={`px-2.5 py-0.5 rounded-lg border text-[11px] font-extrabold ${adminStatusStyle(
                            req.status
                          )}`}
                        >
                          {req.status}
                        </span>
                      </div>

                      <div className="flex flex-wrap items-center gap-x-3 gap-y-1 text-xs text-slate-300 font-mono tabular-nums">
                        <span>User ID: {req.userId}</span>
                        {req.cadetNumber && (
                          <span>· Cadet No: {req.cadetNumber}</span>
                        )}
                        <span>· {req.maskedEmail}</span>
                      </div>

                      <p className="text-[11px] text-slate-400">
                        Account Type:{" "}
                        <span className="text-slate-200 font-semibold">
                          {req.accountType || req.accountSummary?.cadetStatus || "Registered Member"}
                        </span>
                        {" · "}
                        Submitted:{" "}
                        <span className="text-slate-200 font-mono tabular-nums">
                          {formatDateTime(req.submittedAt)}
                        </span>
                      </p>
                    </div>
                  </div>

                  {/* Action Buttons */}
                  <div className="flex flex-wrap items-center gap-2 shrink-0">
                    {req.status === "Pending" && (
                      <button
                        type="button"
                        disabled={isSelfRequest}
                        title={
                          isSelfRequest
                            ? "Administrators cannot approve their own password change request."
                            : "Verify ownership and approve request"
                        }
                        onClick={() => handleOpenApprove(req)}
                        className="px-3.5 py-2 rounded-xl bg-emerald-600 hover:bg-emerald-500 text-white text-xs font-extrabold flex items-center gap-1.5 cursor-pointer disabled:opacity-40 disabled:cursor-not-allowed"
                      >
                        <UserCheck size={14} />
                        <span>Approve Request</span>
                      </button>
                    )}

                    {(req.status === "Pending" || req.status === "Approved") && (
                      <button
                        type="button"
                        onClick={() => handleOpenReject(req)}
                        className="px-3.5 py-2 rounded-xl bg-rose-600/20 hover:bg-rose-600 text-rose-200 hover:text-white border border-rose-500/35 text-xs font-bold flex items-center gap-1.5 cursor-pointer"
                      >
                        <XCircle size={14} />
                        <span>Reject Request</span>
                      </button>
                    )}

                    <button
                      type="button"
                      onClick={() => setProfileTarget(req)}
                      className="px-3 py-2 rounded-xl bg-white/10 hover:bg-white/20 border border-white/15 text-xs font-bold text-white flex items-center gap-1.5 cursor-pointer"
                    >
                      <User size={13} className="text-[#C5A059]" />
                      <span>View User Profile</span>
                    </button>

                    <button
                      type="button"
                      onClick={() => setHistoryTarget(req)}
                      className="px-3 py-2 rounded-xl bg-white/10 hover:bg-white/20 border border-white/15 text-xs font-bold text-white flex items-center gap-1.5 cursor-pointer"
                    >
                      <History size={13} className="text-[#C5A059]" />
                      <span>View Request History</span>
                    </button>
                  </div>
                </div>

                {/* Registration & Existing Profile Summary Row */}
                <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-3 text-xs bg-[#031024] border border-white/10 rounded-xl p-3.5">
                  <div>
                    <p className="text-[10px] uppercase tracking-wider text-slate-400 font-bold">
                      Account Status &amp; Role
                    </p>
                    <p className="mt-1 font-semibold text-white">
                      {req.accountSummary?.accountStatus || "Active"} ·{" "}
                      {req.accountSummary?.role || "user"}
                    </p>
                  </div>
                  <div>
                    <p className="text-[10px] uppercase tracking-wider text-slate-400 font-bold">
                      Registration Date
                    </p>
                    <p className="mt-1 font-mono tabular-nums text-slate-200">
                      {formatDateTime(req.registrationDate || req.accountSummary?.createdAt)}
                    </p>
                  </div>
                  <div>
                    <p className="text-[10px] uppercase tracking-wider text-slate-400 font-bold">
                      Institution / Contact
                    </p>
                    <p className="mt-1 text-slate-200 truncate">
                      {req.accountSummary?.institution || "Cox's Bazar City College"}
                      {req.accountSummary?.phone ? ` · ${req.accountSummary.phone}` : ""}
                    </p>
                  </div>
                  <div>
                    <p className="text-[10px] uppercase tracking-wider text-slate-400 font-bold">
                      Linking Status
                    </p>
                    <p className="mt-1 font-semibold text-[#C5A059]">
                      {req.accountSummary?.linkingStatus || "Standard"}
                    </p>
                  </div>
                </div>

                {/* Request Reason & Decision Metadata */}
                {(req.requestReason || req.reviewedAt || req.rejectionReason) && (
                  <div className="grid grid-cols-1 lg:grid-cols-2 gap-3 text-xs">
                    {req.requestReason && (
                      <div className="p-3 rounded-xl bg-white/5 border border-white/10">
                        <span className="text-[10px] uppercase tracking-wider text-slate-400 font-bold">
                          Request Reason
                        </span>
                        <p className="mt-1 text-slate-200">{req.requestReason}</p>
                      </div>
                    )}
                    {(req.reviewedAt || req.rejectionReason) && (
                      <div className="p-3 rounded-xl bg-white/5 border border-white/10 space-y-1">
                        <span className="text-[10px] uppercase tracking-wider text-slate-400 font-bold">
                          Review Audit
                        </span>
                        <p className="text-slate-200">
                          Reviewed by{" "}
                          <span className="font-bold text-white">
                            {req.reviewedByName || "Administrator"}
                          </span>{" "}
                          on{" "}
                          <span className="font-mono tabular-nums">
                            {formatDateTime(req.reviewedAt)}
                          </span>
                        </p>
                        {req.status === "Approved" && req.authorizationExpiresAt && (
                          <p className="text-sky-300 font-mono tabular-nums">
                            Authorization window expires:{" "}
                            {formatDateTime(req.authorizationExpiresAt)}
                          </p>
                        )}
                        {req.completedAt && (
                          <p className="text-emerald-300 font-mono tabular-nums">
                            Password updated cleanly at {formatDateTime(req.completedAt)}
                          </p>
                        )}
                        {req.rejectionReason && (
                          <p className="text-rose-300">
                            Rejection reason: {req.rejectionReason}
                          </p>
                        )}
                      </div>
                    )}
                  </div>
                )}
              </article>
            );
          })}
        </div>
      )}

      {/* APPROVE MODAL (MANDATORY IDENTITY OWNERSHIP VERIFICATION) */}
      {approveTarget && (
        <div className="fixed inset-0 z-50 flex items-center justify-center p-4 bg-black/75 backdrop-blur-sm">
          <form
            onSubmit={handleConfirmApprove}
            className="w-full max-w-lg bg-[#061830] border border-[#C5A059]/40 rounded-2xl p-6 space-y-5 shadow-2xl"
          >
            <div className="flex items-start justify-between gap-3 border-b border-white/10 pb-4">
              <div className="flex items-center gap-2.5">
                <UserCheck size={20} className="text-emerald-400" />
                <h3 className="text-base font-extrabold text-white">
                  Verify Ownership &amp; Approve Request
                </h3>
              </div>
              <button
                type="button"
                onClick={() => setApproveTarget(null)}
                className="text-slate-400 hover:text-white cursor-pointer"
              >
                <X size={18} />
              </button>
            </div>

            <div className="p-4 rounded-xl bg-[#031024] border border-white/10 space-y-2 text-xs">
              <div className="flex items-center gap-3">
                <div className="w-12 h-12 rounded-xl bg-[#002147] border border-[#C5A059]/40 overflow-hidden flex items-center justify-center shrink-0">
                  {approveTarget.photoUrl ? (
                    <img
                      src={resolveMediaUrl(approveTarget.photoUrl)}
                      alt={approveTarget.displayName}
                      className="w-full h-full object-cover"
                      referrerPolicy="no-referrer"
                    />
                  ) : (
                    <User size={20} className="text-[#C5A059]" />
                  )}
                </div>
                <div>
                  <p className="font-extrabold text-white text-sm">
                    {approveTarget.displayName}
                  </p>
                  <p className="font-mono text-slate-300">
                    User ID: {approveTarget.userId}{" "}
                    {approveTarget.cadetNumber
                      ? `· Cadet: ${approveTarget.cadetNumber}`
                      : ""}
                  </p>
                </div>
              </div>
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-2 pt-2 text-slate-300 border-t border-white/10">
                <div>Masked Email: {approveTarget.maskedEmail}</div>
                <div>
                  Phone: {approveTarget.accountSummary?.phone || "Not provided"}
                </div>
                <div>
                  Type: {approveTarget.accountType || "Registered Member"}
                </div>
                <div>
                  Reg Date:{" "}
                  {formatDateTime(
                    approveTarget.registrationDate ||
                      approveTarget.accountSummary?.createdAt
                  )}
                </div>
              </div>
            </div>

            <label className="flex items-start gap-3 p-3.5 rounded-xl bg-emerald-500/10 border border-emerald-500/30 cursor-pointer text-xs text-emerald-100">
              <input
                type="checkbox"
                checked={ownershipVerified}
                onChange={(e) => setOwnershipVerified(e.target.checked)}
                className="mt-0.5 w-4 h-4 accent-[#C5A059]"
              />
              <span>
                I have verified the user's account ownership and existing profile information. Authorize a single-use 30-minute Firebase Authentication password update window for this account.
              </span>
            </label>

            <div className="flex justify-end gap-3 pt-1">
              <button
                type="button"
                onClick={() => setApproveTarget(null)}
                className="px-4 py-2 rounded-xl bg-white/10 hover:bg-white/20 text-xs font-bold text-white cursor-pointer"
              >
                Cancel
              </button>
              <button
                type="submit"
                disabled={!ownershipVerified || approving}
                className="px-5 py-2 rounded-xl bg-emerald-600 hover:bg-emerald-500 text-white text-xs font-extrabold flex items-center gap-2 cursor-pointer disabled:opacity-45"
              >
                {approving ? (
                  <Loader2 size={14} className="animate-spin" />
                ) : (
                  <CheckCircle2 size={14} />
                )}
                <span>{approving ? "Approving..." : "Approve Request"}</span>
              </button>
            </div>
          </form>
        </div>
      )}

      {/* REJECT MODAL */}
      {rejectTarget && (
        <div className="fixed inset-0 z-50 flex items-center justify-center p-4 bg-black/75 backdrop-blur-sm">
          <form
            onSubmit={handleConfirmReject}
            className="w-full max-w-md bg-[#061830] border border-rose-500/40 rounded-2xl p-6 space-y-4 shadow-2xl"
          >
            <div className="flex items-start justify-between gap-3 border-b border-white/10 pb-3">
              <div className="flex items-center gap-2">
                <ShieldAlert size={19} className="text-rose-400" />
                <h3 className="text-base font-extrabold text-white">
                  Reject Password Change Request
                </h3>
              </div>
              <button
                type="button"
                onClick={() => setRejectTarget(null)}
                className="text-slate-400 hover:text-white cursor-pointer"
              >
                <X size={18} />
              </button>
            </div>

            <p className="text-xs text-slate-300">
              Account:{" "}
              <strong className="text-white">{rejectTarget.displayName}</strong> (
              <span className="font-mono">{rejectTarget.userId}</span>)
            </p>

            <div className="space-y-1.5">
              <label className="block text-xs font-bold text-slate-200">
                Rejection Reason *
              </label>
              <textarea
                required
                minLength={3}
                maxLength={1000}
                rows={3}
                value={rejectionReason}
                onChange={(e) => setRejectionReason(e.target.value)}
                placeholder="Explain clearly why the request is rejected (e.g., ownership verification pending)"
                className="w-full px-3.5 py-2.5 rounded-xl bg-[#031024] border border-white/15 text-xs text-white outline-none focus:border-rose-400 resize-none"
              />
            </div>

            <div className="flex justify-end gap-3">
              <button
                type="button"
                onClick={() => setRejectTarget(null)}
                className="px-4 py-2 rounded-xl bg-white/10 hover:bg-white/20 text-xs font-bold text-white cursor-pointer"
              >
                Cancel
              </button>
              <button
                type="submit"
                disabled={rejecting || rejectionReason.trim().length < 3}
                className="px-5 py-2 rounded-xl bg-rose-600 hover:bg-rose-500 text-white text-xs font-extrabold flex items-center gap-2 cursor-pointer disabled:opacity-45"
              >
                {rejecting ? (
                  <Loader2 size={14} className="animate-spin" />
                ) : (
                  <XCircle size={14} />
                )}
                <span>{rejecting ? "Rejecting..." : "Confirm Reject"}</span>
              </button>
            </div>
          </form>
        </div>
      )}

      {/* VIEW USER PROFILE SUMMARY MODAL */}
      {profileTarget && (
        <div className="fixed inset-0 z-50 flex items-center justify-center p-4 bg-black/75 backdrop-blur-sm">
          <div className="w-full max-w-lg bg-[#061830] border border-white/15 rounded-2xl p-6 space-y-5 shadow-2xl">
            <div className="flex items-start justify-between gap-3 border-b border-white/10 pb-3">
              <h3 className="text-base font-extrabold text-white flex items-center gap-2">
                <User size={18} className="text-[#C5A059]" />
                <span>Registered Account &amp; Profile Summary</span>
              </h3>
              <button
                type="button"
                onClick={() => setProfileTarget(null)}
                className="text-slate-400 hover:text-white cursor-pointer"
              >
                <X size={18} />
              </button>
            </div>

            <div className="flex items-center gap-4">
              <div className="w-16 h-16 rounded-2xl bg-[#002147] border-2 border-[#C5A059] overflow-hidden flex items-center justify-center shrink-0">
                {profileTarget.photoUrl ? (
                  <img
                    src={resolveMediaUrl(profileTarget.photoUrl)}
                    alt={profileTarget.displayName}
                    className="w-full h-full object-cover"
                    referrerPolicy="no-referrer"
                  />
                ) : (
                  <User size={28} className="text-[#C5A059]" />
                )}
              </div>
              <div>
                <h4 className="text-base font-extrabold text-white">
                  {profileTarget.displayName}
                </h4>
                <p className="text-xs text-[#C5A059] font-mono">
                  {profileTarget.userId}
                  {profileTarget.cadetNumber
                    ? ` · Cadet #${profileTarget.cadetNumber}`
                    : ""}
                </p>
              </div>
            </div>

            <div className="grid grid-cols-1 sm:grid-cols-2 gap-3 text-xs">
              <SummaryCell
                label="Account Type"
                value={profileTarget.accountType || "Standard User"}
              />
              <SummaryCell
                label="Masked Email"
                value={profileTarget.maskedEmail}
                mono
              />
              <SummaryCell
                label="Role & Account Status"
                value={`${profileTarget.accountSummary?.role || "user"} · ${
                  profileTarget.accountSummary?.accountStatus || "Active"
                }`}
              />
              <SummaryCell
                label="Cadet Status"
                value={profileTarget.accountSummary?.cadetStatus || "Standard User"}
              />
              <SummaryCell
                label="Institution"
                value={
                  profileTarget.accountSummary?.institution ||
                  "Cox's Bazar City College"
                }
              />
              <SummaryCell
                label="Contact Phone"
                value={profileTarget.accountSummary?.phone || "Not Provided"}
                mono
              />
              <SummaryCell
                label="Registration Date"
                value={formatDateTime(
                  profileTarget.registrationDate ||
                    profileTarget.accountSummary?.createdAt
                )}
                mono
              />
              <SummaryCell
                label="Linking Status"
                value={profileTarget.accountSummary?.linkingStatus || "Unlinked"}
              />
            </div>

            <div className="flex flex-wrap items-center justify-between gap-3 pt-2 border-t border-white/10">
              <Link
                to={`/profile/${encodeURIComponent(profileTarget.userUid)}`}
                className="px-4 py-2 rounded-xl bg-[#C5A059] hover:bg-[#d4b06a] text-[#002147] text-xs font-extrabold flex items-center gap-1.5"
              >
                <ExternalLink size={14} />
                <span>Open Full Profile Page</span>
              </Link>
              <button
                type="button"
                onClick={() => setProfileTarget(null)}
                className="px-4 py-2 rounded-xl bg-white/10 hover:bg-white/20 text-xs font-bold text-white cursor-pointer"
              >
                Close
              </button>
            </div>
          </div>
        </div>
      )}

      {/* VIEW REQUEST HISTORY MODAL */}
      {historyTarget && (
        <div className="fixed inset-0 z-50 flex items-center justify-center p-4 bg-black/75 backdrop-blur-sm">
          <div className="w-full max-w-2xl bg-[#061830] border border-white/15 rounded-2xl p-6 space-y-4 shadow-2xl max-h-[85vh] flex flex-col">
            <div className="flex items-start justify-between gap-3 border-b border-white/10 pb-3">
              <div>
                <h3 className="text-base font-extrabold text-white flex items-center gap-2">
                  <Clock size={18} className="text-[#C5A059]" />
                  <span>Password Change Request History</span>
                </h3>
                <p className="text-xs text-slate-400 mt-0.5">
                  {historyTarget.displayName} ({historyTarget.userId})
                </p>
              </div>
              <button
                type="button"
                onClick={() => setHistoryTarget(null)}
                className="text-slate-400 hover:text-white cursor-pointer"
              >
                <X size={18} />
              </button>
            </div>

            <div className="overflow-y-auto space-y-2.5 pr-1">
              {(historyTarget.userHistory || [historyTarget]).map((item) => (
                <div
                  key={item.requestId}
                  className="p-4 rounded-xl bg-[#031024] border border-white/10 text-xs space-y-2"
                >
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <span className="font-mono text-slate-300">
                      {item.requestId}
                    </span>
                    <span
                      className={`px-2 py-0.5 rounded border text-[11px] font-bold ${adminStatusStyle(
                        item.status
                      )}`}
                    >
                      {item.status}
                    </span>
                  </div>
                  <div className="grid grid-cols-1 sm:grid-cols-3 gap-2 text-slate-300 font-mono tabular-nums">
                    <div>Submitted: {formatDateTime(item.submittedAt)}</div>
                    <div>Reviewed: {formatDateTime(item.reviewedAt)}</div>
                    <div>Completed: {formatDateTime(item.completedAt)}</div>
                  </div>
                  {item.reviewedByName && (
                    <p className="text-slate-400">
                      Decision by:{" "}
                      <span className="text-slate-200 font-semibold">
                        {item.reviewedByName}
                      </span>
                    </p>
                  )}
                  {item.rejectionReason && (
                    <p className="text-rose-300">
                      Rejection Reason: {item.rejectionReason}
                    </p>
                  )}
                </div>
              ))}
            </div>

            <div className="flex justify-end pt-2 border-t border-white/10">
              <button
                type="button"
                onClick={() => setHistoryTarget(null)}
                className="px-4 py-2 rounded-xl bg-white/10 hover:bg-white/20 text-xs font-bold text-white cursor-pointer"
              >
                Close History
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
};

function KpiCard({
  label,
  value,
  tone = "white",
}: {
  label: string;
  value: number;
  tone?: "white" | "amber" | "sky" | "emerald" | "rose" | "slate";
}) {
  const color =
    tone === "amber"
      ? "text-amber-300"
      : tone === "sky"
      ? "text-sky-300"
      : tone === "emerald"
      ? "text-emerald-300"
      : tone === "rose"
      ? "text-rose-300"
      : tone === "slate"
      ? "text-slate-300"
      : "text-white";
  return (
    <div className="p-3.5 rounded-xl bg-[#031024] border border-white/10">
      <p className="text-[10px] font-bold uppercase tracking-wider text-slate-400">
        {label}
      </p>
      <p className={`text-xl font-mono tabular-nums font-extrabold mt-1 ${color}`}>
        {value}
      </p>
    </div>
  );
}

function SummaryCell({
  label,
  value,
  mono,
}: {
  label: string;
  value: string;
  mono?: boolean;
}) {
  return (
    <div className="p-3 rounded-xl bg-[#031024] border border-white/10">
      <p className="text-[10px] font-bold uppercase tracking-wider text-slate-400">
        {label}
      </p>
      <p
        className={`mt-1 font-semibold text-white break-words ${
          mono ? "font-mono tabular-nums" : ""
        }`}
      >
        {value}
      </p>
    </div>
  );
}
