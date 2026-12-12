import React, { useCallback, useEffect, useState } from "react";
import {
  Search,
  RefreshCw,
  Link2,
  Unlink,
  UserCheck,
  AlertTriangle,
  CheckCircle2,
  X,
  Loader2,
  ShieldCheck,
  Clock,
  MessageSquare,
  Database,
  ArrowLeftRight,
  History,
  ExternalLink,
  FileText,
  User,
} from "lucide-react";
import { Link } from "react-router-dom";
import {
  CadetLinkingAccountSummary,
  CadetLinkingCompareResult,
  CadetLinkingCounts,
  CadetLinkingHistoryEntry,
  compareCadetAccountWithHistorical,
  fetchCadetLinkingAccounts,
  fetchCadetLinkingHistory,
  linkCadetAccountToHistoricalRecord,
  searchHistoricalCadetsForLinking,
  unlinkCadetAccount,
  updateCadetLinkingStatus,
} from "../../services/cadetLinkingService";
import type { CentralCadetRecord } from "../../types/centralCadet";
import { resolveMediaUrl } from "../../lib/api";

interface CadetAccountLinkingWorkspaceProps {
  onNotify: (type: "success" | "error", text: string) => void;
  onCountsChange?: (unlinkedOrReviewCount: number) => void;
  onRequireReauth?: () => void;
}

const STATUS_TABS: Array<{ id: string; label: string }> = [
  { id: "ALL", label: "All Cadets" },
  { id: "Unlinked", label: "Unlinked" },
  { id: "Additional Information Required", label: "Info Required" },
  { id: "Under Review", label: "Under Review" },
  { id: "Linked", label: "Linked" },
  { id: "Rejected", label: "Rejected" },
];

export const CadetAccountLinkingWorkspace: React.FC<CadetAccountLinkingWorkspaceProps> = ({
  onNotify,
  onCountsChange,
  onRequireReauth,
}) => {
  const [workspaceTab, setWorkspaceTab] = useState<"queue" | "history">("queue");
  const [statusFilter, setStatusFilter] = useState<string>("ALL");
  const [searchQuery, setSearchQuery] = useState<string>("");
  const [accounts, setAccounts] = useState<CadetLinkingAccountSummary[]>([]);
  const [counts, setCounts] = useState<CadetLinkingCounts>({
    total: 0,
    unlinked: 0,
    underReview: 0,
    additionalInfo: 0,
    linked: 0,
    rejected: 0,
  });
  const [loading, setLoading] = useState<boolean>(true);

  // Linking History Tab State
  const [historyEntries, setHistoryEntries] = useState<CadetLinkingHistoryEntry[]>([]);
  const [historyQuery, setHistoryQuery] = useState<string>("");
  const [loadingHistory, setLoadingHistory] = useState<boolean>(false);

  // Selected Account & Verification Panel State
  const [selectedAccount, setSelectedAccount] = useState<CadetLinkingAccountSummary | null>(null);
  const [histQuery, setHistQuery] = useState<string>("");
  const [histClaimFilter, setHistClaimFilter] = useState<string>("UNCLAIMED");
  const [histResults, setHistResults] = useState<CentralCadetRecord[]>([]);
  const [searchingHist, setSearchingHist] = useState<boolean>(false);

  // Side-by-side comparison & link confirmation state
  const [compareData, setCompareData] = useState<CadetLinkingCompareResult | null>(null);
  const [loadingCompare, setLoadingCompare] = useState<boolean>(false);
  const [showLinkModal, setShowLinkModal] = useState<boolean>(false);
  const [linkRemarks, setLinkRemarks] = useState<string>("");
  const [allowReassign, setAllowReassign] = useState<boolean>(false);
  const [linking, setLinking] = useState<boolean>(false);

  // Safe Unlink Modal state
  const [unlinkTarget, setUnlinkTarget] = useState<CadetLinkingAccountSummary | null>(null);
  const [unlinkReason, setUnlinkReason] = useState<string>("");
  const [unlinking, setUnlinking] = useState<boolean>(false);

  // Status update remarks state
  const [statusRemarks, setStatusRemarks] = useState<string>("");
  const [updatingStatus, setUpdatingStatus] = useState<boolean>(false);

  const loadAccounts = useCallback(async () => {
    setLoading(true);
    try {
      const data = await fetchCadetLinkingAccounts(statusFilter, searchQuery);
      setAccounts(data.accounts || []);
      setCounts(data.counts);
      onCountsChange?.(
        (data.counts.unlinked || 0) +
          (data.counts.underReview || 0) +
          (data.counts.additionalInfo || 0)
      );
      setSelectedAccount((prev) =>
        prev ? data.accounts.find((a) => a.uid === prev.uid) || prev : null
      );
    } catch (err: any) {
      const msg = String(err?.message || "").toLowerCase();
      if (
        msg.includes("unauthorized") ||
        msg.includes("authentication required") ||
        msg.includes("insufficient permissions") ||
        msg.includes("401") ||
        msg.includes("403")
      ) {
        onRequireReauth?.();
      }
      onNotify("error", err?.message || "Failed to load Cadet linking queue.");
    } finally {
      setLoading(false);
    }
  }, [statusFilter, searchQuery, onCountsChange, onNotify, onRequireReauth]);

  const loadHistory = useCallback(async () => {
    setLoadingHistory(true);
    try {
      const res = await fetchCadetLinkingHistory(historyQuery);
      setHistoryEntries(res.history || []);
    } catch (err: any) {
      const msg = String(err?.message || "").toLowerCase();
      if (
        msg.includes("unauthorized") ||
        msg.includes("authentication required") ||
        msg.includes("insufficient permissions")
      ) {
        onRequireReauth?.();
      }
      onNotify("error", err?.message || "Failed to load linking history.");
    } finally {
      setLoadingHistory(false);
    }
  }, [historyQuery, onNotify, onRequireReauth]);

  useEffect(() => {
    void loadAccounts();
  }, [loadAccounts]);

  useEffect(() => {
    if (workspaceTab === "history") {
      void loadHistory();
    }
  }, [workspaceTab, loadHistory]);

  const handleSearchHistorical = async (queryOverride?: string, claimOverride?: string) => {
    const q = queryOverride !== undefined ? queryOverride : histQuery;
    const cf = claimOverride !== undefined ? claimOverride : histClaimFilter;
    setSearchingHist(true);
    try {
      const res = await searchHistoricalCadetsForLinking(q, cf);
      setHistResults(res.records || []);
    } catch (err: any) {
      onNotify("error", err?.message || "Historical search failed.");
    } finally {
      setSearchingHist(false);
    }
  };

  const handleSelectAccount = (account: CadetLinkingAccountSummary) => {
    setSelectedAccount(account);
    setCompareData(null);
    setShowLinkModal(false);
    setAllowReassign(false);
    setLinkRemarks("");
    setStatusRemarks(account.linkingRemarks || "");
    const initialSearch =
      account.linkedCadetNumber ||
      account.requestedCadetNumber ||
      account.displayName ||
      "";
    setHistQuery(initialSearch);
    const defaultClaim = account.linkingStatus === "Linked" ? "ALL" : "UNCLAIMED";
    setHistClaimFilter(defaultClaim);
    void handleSearchHistorical(initialSearch, defaultClaim);
  };

  const handleCompareRecord = async (record: CentralCadetRecord) => {
    if (!selectedAccount) return;
    setLoadingCompare(true);
    setAllowReassign(false);
    try {
      const data = await compareCadetAccountWithHistorical(
        selectedAccount.uid,
        record.internalRecordId
      );
      setCompareData(data);
    } catch (err: any) {
      onNotify("error", err?.message || "Could not load record comparison.");
    } finally {
      setLoadingCompare(false);
    }
  };

  const handleConfirmLink = async () => {
    if (!selectedAccount || !compareData) return;
    setLinking(true);
    try {
      const res = await linkCadetAccountToHistoricalRecord({
        userId: selectedAccount.uid,
        recordId: compareData.historicalRecord.internalRecordId,
        adminRemarks: linkRemarks.trim(),
        allowReassign,
      });
      setShowLinkModal(false);
      setCompareData(null);
      onNotify(
        "success",
        `Successfully linked ${res.user?.displayName || selectedAccount.displayName} to Cadet No. ${res.historicalRecord.cadetNumber}.`
      );
      await loadAccounts();
      if (workspaceTab === "history") await loadHistory();
    } catch (err: any) {
      onNotify("error", err?.message || "Failed to link historical cadet record.");
    } finally {
      setLinking(false);
    }
  };

  const handleConfirmUnlink = async () => {
    if (!unlinkTarget) return;
    if (unlinkReason.trim().length < 3) {
      onNotify("error", "Please enter a clear reason (at least 3 characters) to unlink.");
      return;
    }
    setUnlinking(true);
    try {
      const res = await unlinkCadetAccount({
        userId: unlinkTarget.uid,
        recordId: unlinkTarget.linkedHistoricalCadetId || undefined,
        reason: unlinkReason.trim(),
      });
      onNotify(
        "success",
        `Safely unlinked ${unlinkTarget.displayName} from Cadet No. ${res.removedCadetNumber || unlinkTarget.linkedCadetNumber || "record"}. Central DB record and photo remain preserved.`
      );
      setUnlinkTarget(null);
      setUnlinkReason("");
      if (selectedAccount?.uid === unlinkTarget.uid) {
        setCompareData(null);
      }
      await loadAccounts();
      if (workspaceTab === "history") await loadHistory();
    } catch (err: any) {
      onNotify("error", err?.message || "Could not unlink Cadet record.");
    } finally {
      setUnlinking(false);
    }
  };

  const handleStatusAction = async (
    nextStatus: "Under Review" | "Additional Information Required" | "Rejected"
  ) => {
    if (!selectedAccount) return;
    if (
      (nextStatus === "Additional Information Required" || nextStatus === "Rejected") &&
      !statusRemarks.trim()
    ) {
      onNotify(
        "error",
        "Please enter Admin Remarks explaining what information is needed or why the request was declined."
      );
      return;
    }
    setUpdatingStatus(true);
    try {
      await updateCadetLinkingStatus({
        userId: selectedAccount.uid,
        linkingStatus: nextStatus,
        adminRemarks: statusRemarks.trim(),
      });
      onNotify("success", `Linking status updated to "${nextStatus}".`);
      await loadAccounts();
    } catch (err: any) {
      onNotify("error", err?.message || "Could not update linking status.");
    } finally {
      setUpdatingStatus(false);
    }
  };

  const statusBadgeClass = (status: string) => {
    switch (status) {
      case "Linked":
        return "bg-emerald-500/15 text-emerald-300 border-emerald-500/35";
      case "Under Review":
        return "bg-sky-500/15 text-sky-300 border-sky-500/35";
      case "Additional Information Required":
        return "bg-amber-500/15 text-amber-300 border-amber-500/35";
      case "Rejected":
        return "bg-rose-500/15 text-rose-300 border-rose-500/35";
      default:
        return "bg-slate-700/60 text-slate-200 border-white/15";
    }
  };

  const countRecordPersonalFields = (rec: CentralCadetRecord) => {
    const items = [
      rec.fatherName,
      rec.motherName,
      rec.dateOfBirth,
      rec.mobileNumber,
      rec.emailAddress,
      rec.bloodGroup,
      rec.fullAddress,
    ].filter((v) => Boolean(String(v || "").trim()));
    return items.length;
  };

  return (
    <div className="space-y-6">
      {/* Header & Metrics Strip */}
      <div className="bg-[#061830] border border-white/10 rounded-2xl p-5 sm:p-6 space-y-5">
        <div className="flex flex-col md:flex-row md:items-center justify-between gap-4">
          <div className="space-y-1">
            <h2 className="text-base sm:text-lg font-extrabold text-white flex items-center gap-2">
              <Link2 size={20} className="text-[#C5A059]" />
              <span>Cadet Account Linking &amp; Central Synchronization</span>
            </h2>
            <p className="text-xs text-slate-400">
              Link user accounts to Central Cadet Database records, inspect dual photos, reassign or safely unlink accounts, and track full linking audit logs.
            </p>
          </div>
          <div className="flex flex-wrap items-center gap-2 self-start">
            <button
              type="button"
              onClick={() => setWorkspaceTab("queue")}
              className={`min-h-[40px] px-4 py-2 rounded-xl text-xs font-bold flex items-center gap-1.5 cursor-pointer ${
                workspaceTab === "queue"
                  ? "bg-[#C5A059] text-[#002147]"
                  : "bg-white/10 hover:bg-white/15 border border-white/15 text-white"
              }`}
            >
              <Link2 size={14} />
              <span>Linking Queue</span>
            </button>
            <button
              type="button"
              onClick={() => setWorkspaceTab("history")}
              className={`min-h-[40px] px-4 py-2 rounded-xl text-xs font-bold flex items-center gap-1.5 cursor-pointer ${
                workspaceTab === "history"
                  ? "bg-[#C5A059] text-[#002147]"
                  : "bg-white/10 hover:bg-white/15 border border-white/15 text-white"
              }`}
            >
              <History size={14} />
              <span>Linking History</span>
            </button>
            <button
              type="button"
              onClick={() => (workspaceTab === "queue" ? void loadAccounts() : void loadHistory())}
              disabled={loading || loadingHistory}
              className="min-h-[40px] px-4 py-2 rounded-xl bg-white/10 hover:bg-white/15 border border-white/15 text-xs font-bold text-white flex items-center gap-2 cursor-pointer"
            >
              <RefreshCw
                size={14}
                className={(loading || loadingHistory) ? "animate-spin text-[#C5A059]" : "text-[#C5A059]"}
              />
              <span>Refresh</span>
            </button>
          </div>
        </div>

        {/* Summary KPI Strip */}
        <div className="grid grid-cols-2 sm:grid-cols-3 lg:grid-cols-6 gap-3">
          {[
            { label: "Total Cadets", value: counts.total, tone: "text-white" },
            { label: "Unlinked", value: counts.unlinked, tone: "text-amber-300" },
            { label: "Info Required", value: counts.additionalInfo, tone: "text-orange-300" },
            { label: "Under Review", value: counts.underReview, tone: "text-sky-300" },
            { label: "Linked", value: counts.linked, tone: "text-emerald-300" },
            { label: "Rejected", value: counts.rejected, tone: "text-rose-300" },
          ].map((stat) => (
            <div
              key={stat.label}
              className="p-3.5 rounded-xl bg-[#020B18] border border-white/10 space-y-1"
            >
              <p className="text-[10px] font-bold uppercase tracking-wider text-slate-400">
                {stat.label}
              </p>
              <p className={`text-xl font-extrabold font-mono tabular-nums ${stat.tone}`}>
                {stat.value}
              </p>
            </div>
          ))}
        </div>

        {workspaceTab === "queue" ? (
          <div className="flex flex-col lg:flex-row lg:items-center justify-between gap-3">
            <div className="flex flex-wrap items-center gap-1.5">
              {STATUS_TABS.map((tab) => {
                const active = statusFilter === tab.id;
                return (
                  <button
                    key={tab.id}
                    type="button"
                    onClick={() => setStatusFilter(tab.id)}
                    className={`min-h-[38px] px-3.5 py-1.5 rounded-xl text-xs font-bold transition-colors cursor-pointer ${
                      active
                        ? "bg-[#C5A059] text-[#002147]"
                        : "bg-[#020B18] text-slate-300 hover:text-white border border-white/10"
                    }`}
                  >
                    {tab.label}
                  </button>
                );
              })}
            </div>

            <div className="relative w-full lg:w-80">
              <Search size={15} className="absolute left-3.5 top-1/2 -translate-y-1/2 text-slate-400" />
              <input
                type="text"
                value={searchQuery}
                onChange={(e) => setSearchQuery(e.target.value)}
                placeholder="Search name, email, Cadet No, ID..."
                className="w-full min-h-[40px] pl-10 pr-4 py-2 rounded-xl bg-[#020B18] border border-white/15 text-xs text-white placeholder-slate-500 outline-none focus:border-[#C5A059]"
              />
            </div>
          </div>
        ) : (
          <div className="relative w-full lg:w-96">
            <Search size={15} className="absolute left-3.5 top-1/2 -translate-y-1/2 text-slate-400" />
            <input
              type="text"
              value={historyQuery}
              onChange={(e) => setHistoryQuery(e.target.value)}
              placeholder="Filter history by Cadet No, User ID, action, admin..."
              className="w-full min-h-[40px] pl-10 pr-4 py-2 rounded-xl bg-[#020B18] border border-white/15 text-xs text-white placeholder-slate-500 outline-none focus:border-[#C5A059]"
            />
          </div>
        )}
      </div>

      {/* LINKING HISTORY VIEW */}
      {workspaceTab === "history" && (
        <div className="bg-[#061830] border border-white/10 rounded-2xl overflow-hidden">
          {loadingHistory ? (
            <div className="py-16 flex flex-col items-center justify-center gap-3 text-slate-300 text-xs font-semibold">
              <Loader2 size={24} className="animate-spin text-[#C5A059]" />
              <span>Loading link, unlink &amp; reassignment history...</span>
            </div>
          ) : historyEntries.length === 0 ? (
            <div className="py-16 text-center text-xs text-slate-400">
              No Cadet linking history records found.
            </div>
          ) : (
            <div className="divide-y divide-white/10">
              {historyEntries.map((item) => (
                <div
                  key={item.id}
                  className="p-4 flex flex-col sm:flex-row sm:items-center justify-between gap-3 text-xs hover:bg-white/[0.02]"
                >
                  <div className="space-y-1">
                    <div className="flex flex-wrap items-center gap-2">
                      <span
                        className={`px-2 py-0.5 rounded text-[10px] font-bold uppercase ${
                          item.action === "ACCOUNT_UNLINKED"
                            ? "bg-rose-500/20 text-rose-300 border border-rose-500/35"
                            : item.action === "ACCOUNT_REASSIGNED"
                            ? "bg-amber-500/20 text-amber-300 border border-amber-500/35"
                            : item.action === "ACCOUNT_LINKED" || item.action === "CLAIM_APPROVED"
                            ? "bg-emerald-500/20 text-emerald-300 border border-emerald-500/35"
                            : "bg-sky-500/20 text-sky-300 border border-sky-500/35"
                        }`}
                      >
                        {item.action.replace(/_/g, " ")}
                      </span>
                      {item.cadetNumber && (
                        <span className="font-mono font-bold text-[#C5A059]">
                          Cadet No: {item.cadetNumber}
                        </span>
                      )}
                      {item.userId && (
                        <span className="font-mono text-[11px] text-slate-400">
                          User: {item.userId}
                        </span>
                      )}
                    </div>
                    <p className="text-slate-200">{item.details}</p>
                    {item.notes && (
                      <p className="text-[11px] text-slate-400">Reason / Remarks: {item.notes}</p>
                    )}
                  </div>
                  <div className="text-[11px] text-slate-400 sm:text-right shrink-0">
                    <p className="font-semibold text-slate-200">{item.actorName}</p>
                    <p className="font-mono tabular-nums">
                      {item.timestamp ? new Date(item.timestamp).toLocaleString() : "—"}
                    </p>
                  </div>
                </div>
              ))}
            </div>
          )}
        </div>
      )}

      {/* ACCOUNTS MANAGEMENT TABLE (9 COLUMNS) */}
      {workspaceTab === "queue" && (
        <div className="bg-[#061830] border border-white/10 rounded-2xl overflow-hidden">
          {loading ? (
            <div className="py-16 flex flex-col items-center justify-center gap-3 text-slate-300 text-xs font-semibold">
              <Loader2 size={24} className="animate-spin text-[#C5A059]" />
              <span>Loading Cadet accounts...</span>
            </div>
          ) : accounts.length === 0 ? (
            <div className="py-16 text-center text-xs text-slate-400">
              No Cadet accounts match the selected filter criteria.
            </div>
          ) : (
            <div className="overflow-x-auto">
              <table className="w-full text-left border-collapse text-xs">
                <thead>
                  <tr className="bg-[#020B18] border-b border-white/10 text-slate-400">
                    <th className="py-3.5 px-3.5 font-bold uppercase tracking-wider">User ID</th>
                    <th className="py-3.5 px-3.5 font-bold uppercase tracking-wider">Account Name</th>
                    <th className="py-3.5 px-3.5 font-bold uppercase tracking-wider">Cadet Number</th>
                    <th className="py-3.5 px-3.5 font-bold uppercase tracking-wider">Historical Cadet ID</th>
                    <th className="py-3.5 px-3.5 font-bold uppercase tracking-wider">Central Photo</th>
                    <th className="py-3.5 px-3.5 font-bold uppercase tracking-wider">Profile Photo</th>
                    <th className="py-3.5 px-3.5 font-bold uppercase tracking-wider">Linking Status</th>
                    <th className="py-3.5 px-3.5 font-bold uppercase tracking-wider">Verification</th>
                    <th className="py-3.5 px-3.5 font-bold uppercase tracking-wider text-right">Action</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-white/10">
                  {accounts.map((acc) => {
                    const isSelected = selectedAccount?.uid === acc.uid;
                    const centralPhoto =
                      acc.centralPhotoUrl || acc.historicalRecordSummary?.profilePhotoUrl || "";
                    const profilePhoto = acc.userProfilePhotoUrl || "";
                    return (
                      <tr
                        key={acc.uid}
                        className={`transition-colors ${
                          isSelected ? "bg-[#C5A059]/10" : "hover:bg-white/[0.03]"
                        }`}
                      >
                        <td className="py-3 px-3.5 font-mono tabular-nums text-slate-300 whitespace-nowrap">
                          <span className="block font-bold text-white">{acc.permanentUserId}</span>
                          <span className="text-[10px] text-slate-400 block truncate max-w-[125px]" title={acc.uid}>
                            {acc.uid}
                          </span>
                        </td>
                        <td className="py-3 px-3.5 min-w-[160px]">
                          <span className="font-bold text-white block">{acc.displayName}</span>
                          <span className="text-[11px] text-slate-400 block truncate max-w-[190px]">
                            {acc.email || acc.phone || "—"}
                          </span>
                        </td>
                        <td className="py-3 px-3.5 font-mono tabular-nums whitespace-nowrap">
                          {acc.linkedCadetNumber ? (
                            <span className="font-bold text-[#C5A059]">{acc.linkedCadetNumber}</span>
                          ) : acc.requestedCadetNumber ? (
                            <span className="text-sky-300 text-[11px]">
                              Req: {acc.requestedCadetNumber}
                            </span>
                          ) : (
                            <span className="text-slate-500">Unassigned</span>
                          )}
                        </td>
                        <td className="py-3 px-3.5 font-mono tabular-nums text-slate-300 whitespace-nowrap">
                          {acc.linkedHistoricalCadetId || "—"}
                        </td>
                        <td className="py-3 px-3.5 whitespace-nowrap">
                          {centralPhoto ? (
                            <img
                              src={resolveMediaUrl(centralPhoto)}
                              alt="Central DB"
                              className="w-9 h-9 rounded-lg object-cover border border-[#C5A059]/50"
                              referrerPolicy="no-referrer"
                            />
                          ) : (
                            <span className="text-[10px] text-slate-500">None</span>
                          )}
                        </td>
                        <td className="py-3 px-3.5 whitespace-nowrap">
                          {profilePhoto ? (
                            <img
                              src={resolveMediaUrl(profilePhoto)}
                              alt="Profile"
                              className="w-9 h-9 rounded-lg object-cover border border-sky-400/50"
                              referrerPolicy="no-referrer"
                            />
                          ) : (
                            <span className="text-[10px] text-slate-500">None</span>
                          )}
                        </td>
                        <td className="py-3 px-3.5 whitespace-nowrap">
                          <span
                            className={`inline-flex items-center px-2.5 py-1 rounded-lg border text-[11px] font-bold ${statusBadgeClass(
                              acc.linkingStatus
                            )}`}
                          >
                            {acc.linkingStatus}
                          </span>
                        </td>
                        <td className="py-3 px-3.5 whitespace-nowrap">
                          <span
                            className={`text-[11px] font-bold ${
                              acc.verificationStatus === "Verified"
                                ? "text-emerald-300"
                                : acc.verificationStatus === "Rejected"
                                ? "text-rose-300"
                                : "text-amber-300"
                            }`}
                          >
                            {acc.verificationStatus || (acc.linkingStatus === "Linked" ? "Verified" : "Pending")}
                          </span>
                        </td>
                        <td className="py-3 px-3.5 text-right whitespace-nowrap">
                          <div className="inline-flex items-center gap-1.5">
                            <Link
                              to={`/profile/${encodeURIComponent(acc.uid)}`}
                              className="min-h-[34px] px-2.5 py-1.5 rounded-lg bg-white/10 hover:bg-white/20 border border-white/15 text-white text-[11px] font-bold inline-flex items-center gap-1"
                              title="View full profile"
                            >
                              <ExternalLink size={12} />
                              <span>View</span>
                            </Link>
                            <button
                              type="button"
                              onClick={() => handleSelectAccount(acc)}
                              className="min-h-[34px] px-3 py-1.5 rounded-lg bg-[#C5A059] hover:bg-[#d4b068] text-[#002147] text-[11px] font-extrabold cursor-pointer"
                            >
                              {acc.linkingStatus === "Linked" ? "Reassign" : "Link"}
                            </button>
                            {acc.linkingStatus === "Linked" && (
                              <button
                                type="button"
                                onClick={() => {
                                  setUnlinkTarget(acc);
                                  setUnlinkReason("");
                                }}
                                className="min-h-[34px] px-2.5 py-1.5 rounded-lg bg-rose-500/15 hover:bg-rose-600 border border-rose-500/35 text-rose-200 hover:text-white text-[11px] font-bold inline-flex items-center gap-1 cursor-pointer"
                              >
                                <Unlink size={12} />
                                <span>Unlink</span>
                              </button>
                            )}
                          </div>
                        </td>
                      </tr>
                    );
                  })}
                </tbody>
              </table>
            </div>
          )}
        </div>
      )}

      {/* Selected Account Verification & Historical Search Workspace */}
      {workspaceTab === "queue" && selectedAccount && (
        <div className="bg-[#061830] border border-[#C5A059]/40 rounded-2xl p-5 sm:p-6 space-y-6">
          <div className="flex flex-wrap items-start justify-between gap-4 border-b border-white/10 pb-4">
            <div className="space-y-1">
              <div className="flex flex-wrap items-center gap-2.5">
                <h3 className="text-base font-extrabold text-white">
                  Verification Workspace: {selectedAccount.displayName}
                </h3>
                <span
                  className={`px-2.5 py-0.5 rounded-lg border text-[11px] font-bold ${statusBadgeClass(
                    selectedAccount.linkingStatus
                  )}`}
                >
                  {selectedAccount.linkingStatus}
                </span>
                {selectedAccount.requestedCadetNumber && (
                  <button
                    type="button"
                    onClick={() => {
                      const reqNo = selectedAccount.requestedCadetNumber || "";
                      setHistQuery(reqNo);
                      setHistClaimFilter("ALL");
                      void handleSearchHistorical(reqNo, "ALL");
                    }}
                    className="px-2.5 py-0.5 rounded-lg bg-sky-500/15 hover:bg-sky-500/25 border border-sky-400/35 text-[11px] font-mono font-bold text-sky-200 cursor-pointer"
                    title="Click to search this submitted Cadet Number in Central Database"
                  >
                    Requested No: {selectedAccount.requestedCadetNumber} (Search)
                  </button>
                )}
              </div>
              <p className="text-xs font-mono text-slate-400">
                User UID: {selectedAccount.uid} · Permanent ID: {selectedAccount.permanentUserId}
                {selectedAccount.linkedCadetNumber
                  ? ` · Linked Cadet No: ${selectedAccount.linkedCadetNumber} (${selectedAccount.linkedHistoricalCadetId || "DB"})`
                  : ""}
              </p>
            </div>
            <div className="flex items-center gap-2">
              {selectedAccount.linkingStatus === "Linked" && (
                <button
                  type="button"
                  onClick={() => {
                    setUnlinkTarget(selectedAccount);
                    setUnlinkReason("");
                  }}
                  className="min-h-[36px] px-3 py-1.5 rounded-xl bg-rose-500/15 hover:bg-rose-600 border border-rose-500/35 text-rose-200 hover:text-white text-xs font-bold flex items-center gap-1.5 cursor-pointer"
                >
                  <Unlink size={13} /> Unlink Account
                </button>
              )}
              <button
                type="button"
                onClick={() => {
                  setSelectedAccount(null);
                  setCompareData(null);
                }}
                className="p-2 rounded-xl bg-white/10 hover:bg-white/20 text-slate-300 hover:text-white cursor-pointer"
                aria-label="Close workspace"
              >
                <X size={16} />
              </button>
            </div>
          </div>

          <div className="grid grid-cols-1 xl:grid-cols-12 gap-6">
            {/* Left Column: Registered Account Profile + Dual Photos + Admin Status Controls */}
            <div className="xl:col-span-5 space-y-4">
              <div className="p-4 rounded-xl bg-[#020B18] border border-white/10 space-y-3 text-xs">
                <p className="text-[11px] font-extrabold uppercase tracking-wider text-[#C5A059]">
                  Selected User Account Details
                </p>

                {/* Dual Photo Preview Strip */}
                <div className="grid grid-cols-2 gap-3 p-2.5 rounded-xl bg-[#061830] border border-white/10">
                  <div className="flex items-center gap-2.5">
                    {selectedAccount.userProfilePhotoUrl ? (
                      <img
                        src={resolveMediaUrl(selectedAccount.userProfilePhotoUrl)}
                        alt="User profile"
                        className="w-11 h-11 rounded-lg object-cover border border-sky-400/50 shrink-0"
                        referrerPolicy="no-referrer"
                      />
                    ) : (
                      <div className="w-11 h-11 rounded-lg bg-white/5 border border-white/10 flex items-center justify-center shrink-0">
                        <User size={16} className="text-slate-400" />
                      </div>
                    )}
                    <div className="min-w-0">
                      <span className="text-[10px] uppercase text-sky-300 font-bold block">User Photo</span>
                      <span className="text-[10px] text-slate-400 truncate block">
                        {selectedAccount.userProfilePhotoUrl ? "Uploaded" : "Not Uploaded"}
                      </span>
                    </div>
                  </div>
                  <div className="flex items-center gap-2.5">
                    {selectedAccount.centralPhotoUrl ? (
                      <img
                        src={resolveMediaUrl(selectedAccount.centralPhotoUrl)}
                        alt="Central database"
                        className="w-11 h-11 rounded-lg object-cover border border-[#C5A059]/60 shrink-0"
                        referrerPolicy="no-referrer"
                      />
                    ) : (
                      <div className="w-11 h-11 rounded-lg bg-white/5 border border-white/10 flex items-center justify-center shrink-0">
                        <Database size={16} className="text-slate-400" />
                      </div>
                    )}
                    <div className="min-w-0">
                      <span className="text-[10px] uppercase text-[#C5A059] font-bold block">Central Photo</span>
                      <span className="text-[10px] text-slate-400 truncate block">
                        {selectedAccount.centralPhotoUrl ? "Archived" : "None"}
                      </span>
                    </div>
                  </div>
                </div>

                <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                  <div>
                    <span className="text-slate-400 block text-[10px] uppercase">Full Name</span>
                    <span className="font-bold text-white">{selectedAccount.displayName}</span>
                  </div>
                  <div>
                    <span className="text-slate-400 block text-[10px] uppercase">Email</span>
                    <span className="text-slate-200 break-all">{selectedAccount.email || "—"}</span>
                  </div>
                  <div>
                    <span className="text-slate-400 block text-[10px] uppercase">Mobile</span>
                    <span className="font-mono text-slate-200">{selectedAccount.phone || "—"}</span>
                  </div>
                  <div>
                    <span className="text-slate-400 block text-[10px] uppercase">Date of Birth</span>
                    <span className="font-mono text-slate-200">{selectedAccount.dob || "Not Provided"}</span>
                  </div>
                  <div>
                    <span className="text-slate-400 block text-[10px] uppercase">Father's Name</span>
                    <span className="text-slate-200">{selectedAccount.fatherName || "Not Provided"}</span>
                  </div>
                  <div>
                    <span className="text-slate-400 block text-[10px] uppercase">Mother's Name</span>
                    <span className="text-slate-200">{selectedAccount.motherName || "Not Provided"}</span>
                  </div>
                  <div>
                    <span className="text-slate-400 block text-[10px] uppercase">Submitted Cadet No.</span>
                    <span className="font-mono text-sky-300">
                      {selectedAccount.requestedCadetNumber || "Blank on Signup"}
                    </span>
                  </div>
                  <div>
                    <span className="text-slate-400 block text-[10px] uppercase">Institution</span>
                    <span className="text-slate-200">{selectedAccount.institution || "Not Provided"}</span>
                  </div>
                </div>

                {selectedAccount.additionalInfoResponse && (
                  <div className="p-3 rounded-lg bg-sky-500/10 border border-sky-500/30 space-y-1">
                    <p className="text-[10px] font-bold uppercase text-sky-300 flex items-center gap-1">
                      <MessageSquare size={12} /> Cadet's Submitted Clarification Response
                    </p>
                    <p className="text-slate-200 leading-relaxed">
                      {selectedAccount.additionalInfoResponse}
                    </p>
                  </div>
                )}
              </div>

              {/* Admin Status Actions (Non-Link Actions) */}
              <div className="p-4 rounded-xl bg-[#020B18] border border-white/10 space-y-3 text-xs">
                <p className="text-[11px] font-extrabold uppercase tracking-wider text-slate-300">
                  Verification Status &amp; Admin Remarks
                </p>
                <textarea
                  rows={2}
                  value={statusRemarks}
                  onChange={(e) => setStatusRemarks(e.target.value)}
                  placeholder="Enter verification notes, missing detail requests, or rejection reason..."
                  className="w-full px-3 py-2 rounded-xl bg-[#061830] border border-white/15 text-xs text-white placeholder-slate-500 outline-none focus:border-[#C5A059]"
                />
                <div className="flex flex-wrap gap-2">
                  <button
                    type="button"
                    disabled={updatingStatus}
                    onClick={() => void handleStatusAction("Under Review")}
                    className="min-h-[38px] px-3 py-1.5 rounded-xl bg-sky-500/15 hover:bg-sky-600 border border-sky-500/30 text-sky-200 hover:text-white font-bold flex items-center gap-1.5 cursor-pointer disabled:opacity-50"
                  >
                    <Clock size={13} /> Mark Under Review
                  </button>
                  <button
                    type="button"
                    disabled={updatingStatus}
                    onClick={() => void handleStatusAction("Additional Information Required")}
                    className="min-h-[38px] px-3 py-1.5 rounded-xl bg-amber-500/15 hover:bg-amber-600 border border-amber-500/30 text-amber-200 hover:text-white font-bold flex items-center gap-1.5 cursor-pointer disabled:opacity-50"
                  >
                    <AlertTriangle size={13} /> Request Info
                  </button>
                  <button
                    type="button"
                    disabled={updatingStatus}
                    onClick={() => void handleStatusAction("Rejected")}
                    className="min-h-[38px] px-3 py-1.5 rounded-xl bg-rose-500/15 hover:bg-rose-600 border border-rose-500/30 text-rose-200 hover:text-white font-bold flex items-center gap-1.5 cursor-pointer disabled:opacity-50"
                  >
                    <X size={13} /> Reject
                  </button>
                </div>
              </div>
            </div>

            {/* Right Column: Search Central Cadet Database & Compare */}
            <div className="xl:col-span-7 space-y-4">
              <div className="p-4 rounded-xl bg-[#020B18] border border-white/10 space-y-4">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <p className="text-[11px] font-extrabold uppercase tracking-wider text-[#C5A059] flex items-center gap-1.5">
                    <Database size={14} /> Search Central Cadet Database
                  </p>
                  <select
                    value={histClaimFilter}
                    onChange={(e) => {
                      const next = e.target.value;
                      setHistClaimFilter(next);
                      void handleSearchHistorical(histQuery, next);
                    }}
                    className="px-2.5 py-1.5 rounded-lg bg-[#061830] border border-white/15 text-[11px] font-semibold text-slate-200 outline-none"
                  >
                    <option value="UNCLAIMED">Available (Unlinked) Only</option>
                    <option value="ALL">All Central Records</option>
                    <option value="CLAIMED">Already Linked</option>
                  </select>
                </div>

                <form
                  onSubmit={(e) => {
                    e.preventDefault();
                    void handleSearchHistorical();
                  }}
                  className="flex gap-2"
                >
                  <div className="relative flex-1">
                    <Search size={14} className="absolute left-3 top-1/2 -translate-y-1/2 text-slate-400" />
                    <input
                      type="text"
                      value={histQuery}
                      onChange={(e) => setHistQuery(e.target.value)}
                      placeholder="Cadet No, Name (EN/BN), Parents, Batch, Regiment, Battalion, Institution..."
                      className="w-full min-h-[40px] pl-9 pr-3 py-2 rounded-xl bg-[#061830] border border-white/15 text-xs text-white placeholder-slate-500 outline-none focus:border-[#C5A059]"
                    />
                  </div>
                  <button
                    type="submit"
                    disabled={searchingHist}
                    className="min-h-[40px] px-4 py-2 rounded-xl bg-[#C5A059] hover:bg-[#d4b068] text-[#002147] text-xs font-extrabold cursor-pointer disabled:opacity-50"
                  >
                    {searchingHist ? "Searching..." : "Search"}
                  </button>
                </form>

                {/* Central Cadet Results List */}
                <div className="max-h-72 overflow-y-auto border border-white/10 rounded-xl divide-y divide-white/10">
                  {searchingHist ? (
                    <div className="p-6 text-center text-xs text-slate-400 flex items-center justify-center gap-2">
                      <Loader2 size={15} className="animate-spin text-[#C5A059]" /> Searching Central Cadet Database...
                    </div>
                  ) : histResults.length === 0 ? (
                    <div className="p-6 text-center text-xs text-slate-400">
                      No matching Central Cadet records found. Try searching by Cadet Number, Name, Batch, Unit, or Parents' Name.
                    </div>
                  ) : (
                    histResults.map((rec) => {
                      const activeCompare =
                        compareData?.historicalRecord.internalRecordId === rec.internalRecordId;
                      const centralPhoto = rec.centralPhotoUrl || rec.originalPhotoUrl || rec.profilePhotoUrl || "";
                      const personalFieldsCount = countRecordPersonalFields(rec);
                      const docsCount = Number(rec.documentsCount || 0);
                      return (
                        <div
                          key={rec.internalRecordId}
                          className={`p-3.5 flex flex-wrap items-center justify-between gap-3 text-xs ${
                            activeCompare ? "bg-[#C5A059]/15" : "hover:bg-white/[0.03]"
                          }`}
                        >
                          <div className="flex items-start gap-3 min-w-0 flex-1">
                            {centralPhoto ? (
                              <img
                                src={resolveMediaUrl(centralPhoto)}
                                alt={rec.fullName}
                                className="w-11 h-11 rounded-lg object-cover border border-[#C5A059]/50 shrink-0"
                                referrerPolicy="no-referrer"
                              />
                            ) : (
                              <div className="w-11 h-11 rounded-lg bg-white/5 border border-white/10 flex items-center justify-center text-[10px] font-bold text-[#C5A059] shrink-0">
                                BNCC
                              </div>
                            )}
                            <div className="min-w-0 space-y-0.5">
                              <p className="font-bold text-white truncate">
                                {rec.fullName}{" "}
                                {rec.banglaName ? (
                                  <span className="font-normal text-slate-400 font-bengali">
                                    ({rec.banglaName})
                                  </span>
                                ) : null}
                              </p>
                              <p className="text-[11px] font-mono text-[#C5A059]">
                                {rec.cadetNumber} · {rec.wing} Wing · {rec.isFormerCadet ? "Ex-Cadet" : "Active Cadet"}
                                {rec.batch ? ` · Batch ${rec.batch}` : ""}
                              </p>
                              <p className="text-[10px] text-slate-300 truncate">
                                {[rec.regiment, rec.battalion, rec.company, rec.institution]
                                  .filter(Boolean)
                                  .join(" · ")}
                              </p>
                              <div className="flex flex-wrap items-center gap-2 text-[10px] text-slate-400 pt-0.5">
                                <span>Personal Info Fields: {personalFieldsCount}/7</span>
                                <span className="inline-flex items-center gap-0.5">
                                  <FileText size={10} /> Docs: {docsCount}
                                </span>
                                {rec.fatherName && <span>Father: {rec.fatherName}</span>}
                              </div>
                            </div>
                          </div>

                          <div className="flex items-center gap-2 shrink-0">
                            <span
                              className={`px-2 py-0.5 rounded text-[10px] font-bold ${
                                rec.claimStatus === "CLAIMED"
                                  ? "bg-amber-500/20 text-amber-300"
                                  : "bg-emerald-500/15 text-emerald-300"
                              }`}
                            >
                              {rec.claimStatus === "CLAIMED" ? "Linked" : "Available"}
                            </span>
                            <button
                              type="button"
                              onClick={() => void handleCompareRecord(rec)}
                              className="min-h-[34px] px-3 py-1 rounded-lg bg-white/10 hover:bg-[#C5A059] text-white hover:text-[#002147] text-[11px] font-bold cursor-pointer transition-colors"
                            >
                              Compare
                            </button>
                          </div>
                        </div>
                      );
                    })
                  )}
                </div>
              </div>

              {/* Side-by-Side Comparison View */}
              {loadingCompare && (
                <div className="p-6 rounded-xl bg-[#020B18] border border-white/10 text-center text-xs text-slate-300 flex items-center justify-center gap-2">
                  <Loader2 size={16} className="animate-spin text-[#C5A059]" /> Loading comparison...
                </div>
              )}

              {compareData && !loadingCompare && (
                <div className="p-5 rounded-xl bg-[#020B18] border border-[#C5A059]/45 space-y-4">
                  <div className="flex flex-wrap items-center justify-between gap-3 border-b border-white/10 pb-3">
                    <h4 className="text-xs font-extrabold uppercase tracking-wider text-white flex items-center gap-2">
                      <ArrowLeftRight size={15} className="text-[#C5A059]" />
                      Side-by-Side Comparison Before Linking
                    </h4>
                    <span className="text-[11px] font-mono text-[#C5A059]">
                      Central Record ID: {compareData.historicalRecord.internalRecordId} · No: {compareData.historicalRecord.cadetNumber}
                    </span>
                  </div>

                  {(compareData.conflicts.recordLinkedToOtherUser ||
                    compareData.conflicts.userLinkedToOtherRecord) && (
                    <div className="p-3.5 rounded-xl bg-amber-500/15 border border-amber-500/40 text-xs text-amber-100 space-y-2">
                      <div className="flex items-start gap-2 font-bold">
                        <AlertTriangle size={15} className="text-amber-400 shrink-0 mt-0.5" />
                        <div className="space-y-1">
                          {compareData.conflicts.recordLinkedToOtherUser && (
                            <p>
                              This Cadet Number ({compareData.historicalRecord.cadetNumber}) is currently linked to{" "}
                              <strong>
                                {compareData.conflicts.existingOwnerName ||
                                  compareData.conflicts.existingOwnerUserId}
                              </strong>
                              .
                            </p>
                          )}
                          {compareData.conflicts.userLinkedToOtherRecord && (
                            <p>
                              This account is already linked to Cadet No.{" "}
                              <strong>{compareData.conflicts.userExistingCadetNumber}</strong>.
                            </p>
                          )}
                        </div>
                      </div>
                      <label className="flex items-center gap-2 cursor-pointer text-[11px] font-semibold text-amber-200 pt-1">
                        <input
                          type="checkbox"
                          checked={allowReassign}
                          onChange={(e) => setAllowReassign(e.target.checked)}
                        />
                        <span>Confirm Reassignment (revoke previous link and enforce strict 1-to-1 transfer)</span>
                      </label>
                    </div>
                  )}

                  <div className="grid grid-cols-1 md:grid-cols-2 gap-4 text-xs">
                    {/* Selected User Account Information */}
                    <div className="p-4 rounded-xl bg-[#061830] border border-white/10 space-y-2">
                      <div className="flex items-center justify-between border-b border-white/10 pb-2">
                        <p className="text-[10px] font-extrabold uppercase tracking-wider text-sky-300">
                          Selected User Account
                        </p>
                        {compareData.account.userProfilePhotoUrl ? (
                          <img
                            src={resolveMediaUrl(compareData.account.userProfilePhotoUrl)}
                            alt="User profile"
                            className="w-10 h-10 rounded-lg object-cover border border-sky-400/60"
                            referrerPolicy="no-referrer"
                          />
                        ) : (
                          <span className="text-[10px] text-slate-500">No Profile Photo</span>
                        )}
                      </div>
                      <CompareRow label="User ID" value={compareData.account.permanentUserId} mono />
                      <CompareRow label="Account Name" value={compareData.account.displayName} />
                      <CompareRow label="Requested Cadet No." value={compareData.account.requestedCadetNumber} mono />
                      <CompareRow label="Father's Name" value={compareData.account.fatherName} />
                      <CompareRow label="Mother's Name" value={compareData.account.motherName} />
                      <CompareRow label="Date of Birth" value={compareData.account.dob} mono />
                      <CompareRow label="Mobile Number" value={compareData.account.phone} mono />
                      <CompareRow label="Email" value={compareData.account.email} />
                      <CompareRow label="Institution" value={compareData.account.institution} />
                    </div>

                    {/* Selected Central Cadet Record */}
                    <div className="p-4 rounded-xl bg-[#061830] border border-[#C5A059]/30 space-y-2">
                      <div className="flex items-center justify-between border-b border-white/10 pb-2">
                        <p className="text-[10px] font-extrabold uppercase tracking-wider text-[#C5A059]">
                          Selected Central Cadet Record
                        </p>
                        {(compareData.historicalRecord.centralPhotoUrl ||
                          compareData.historicalRecord.originalPhotoUrl ||
                          compareData.historicalRecord.profilePhotoUrl) ? (
                          <img
                            src={resolveMediaUrl(
                              compareData.historicalRecord.centralPhotoUrl ||
                                compareData.historicalRecord.originalPhotoUrl ||
                                compareData.historicalRecord.profilePhotoUrl ||
                                ""
                            )}
                            alt="Central DB"
                            className="w-10 h-10 rounded-lg object-cover border border-[#C5A059]"
                            referrerPolicy="no-referrer"
                          />
                        ) : (
                          <span className="text-[10px] text-slate-500">No Central Photo</span>
                        )}
                      </div>
                      <CompareRow label="Cadet Number" value={compareData.historicalRecord.cadetNumber} mono />
                      <CompareRow
                        label="Full Name"
                        value={`${compareData.historicalRecord.fullName}${
                          compareData.historicalRecord.banglaName
                            ? ` (${compareData.historicalRecord.banglaName})`
                            : ""
                        }`}
                      />
                      <CompareRow label="Father's Name" value={compareData.historicalRecord.fatherName} />
                      <CompareRow label="Mother's Name" value={compareData.historicalRecord.motherName} />
                      <CompareRow label="Date of Birth" value={compareData.historicalRecord.dateOfBirth} mono />
                      <CompareRow label="Mobile Number" value={compareData.historicalRecord.mobileNumber} mono />
                      <CompareRow
                        label="Batch / Wing / Rank"
                        value={`${compareData.historicalRecord.batch || "—"} · ${compareData.historicalRecord.wing} · ${
                          compareData.historicalRecord.rank || "Cadet"
                        }`}
                      />
                      <CompareRow
                        label="Unit"
                        value={[
                          compareData.historicalRecord.regiment,
                          compareData.historicalRecord.battalion,
                          compareData.historicalRecord.company,
                        ]
                          .filter(Boolean)
                          .join(" · ")}
                      />
                      <CompareRow
                        label="Record Status"
                        value={
                          compareData.historicalRecord.isFormerCadet
                            ? "Ex-Cadet (Preserved)"
                            : "Active Cadet (Preserved)"
                        }
                      />
                      <CompareRow label="Institution" value={compareData.historicalRecord.institution} />
                    </div>
                  </div>

                  <div className="flex justify-end pt-2">
                    <button
                      type="button"
                      disabled={
                        (compareData.conflicts.recordLinkedToOtherUser ||
                          compareData.conflicts.userLinkedToOtherRecord) &&
                        !allowReassign
                      }
                      onClick={() => setShowLinkModal(true)}
                      className="min-h-[44px] px-5 py-2.5 rounded-xl bg-emerald-500 hover:bg-emerald-600 text-slate-950 font-black text-xs uppercase tracking-wider flex items-center gap-2 cursor-pointer disabled:opacity-45 disabled:cursor-not-allowed"
                    >
                      <UserCheck size={16} />
                      <span>{allowReassign ? "REASSIGN & LINK RECORD" : "LINK THIS CADET RECORD"}</span>
                    </button>
                  </div>
                </div>
              )}
            </div>
          </div>
        </div>
      )}

      {/* Confirmation Modal: LINK THIS CADET RECORD */}
      {showLinkModal && selectedAccount && compareData && (
        <div className="fixed inset-0 z-[95] flex items-center justify-center p-4 bg-black/80 backdrop-blur-xs">
          <div className="w-full max-w-lg bg-[#061830] border border-[#C5A059]/45 rounded-2xl p-6 space-y-5 shadow-2xl">
            <div className="flex items-start justify-between gap-3 border-b border-white/10 pb-3">
              <div className="flex items-center gap-2.5">
                <div className="w-10 h-10 rounded-xl bg-emerald-500/20 border border-emerald-500/35 text-emerald-300 flex items-center justify-center shrink-0">
                  <ShieldCheck size={20} />
                </div>
                <div>
                  <h3 className="text-base font-extrabold text-white">
                    Confirm Central Cadet Record Link
                  </h3>
                  <p className="text-[11px] text-slate-400">
                    Preserves Central Database Photo separately from User Profile Photo
                  </p>
                </div>
              </div>
              <button
                type="button"
                onClick={() => setShowLinkModal(false)}
                className="text-slate-400 hover:text-white cursor-pointer"
              >
                <X size={18} />
              </button>
            </div>

            <div className="p-4 rounded-xl bg-[#020B18] border border-white/10 space-y-2 text-xs">
              <p className="text-slate-300">
                User Account: <strong className="text-white">{selectedAccount.displayName}</strong>{" "}
                <span className="font-mono text-slate-400">({selectedAccount.email})</span>
              </p>
              <p className="text-slate-300">
                Central Cadet No.:{" "}
                <strong className="text-[#C5A059] font-mono">
                  {compareData.historicalRecord.cadetNumber}
                </strong>{" "}
                ·{" "}
                <strong className="text-emerald-300">
                  {compareData.historicalRecord.isFormerCadet ? "Ex-Cadet" : "Active Cadet"}
                </strong>
              </p>
              <p className="text-slate-400 text-[11px] pt-1">
                Upon confirmation, all Central Cadet Database fields, service records, and photos will synchronize cleanly to this single account. Any existing User Profile Photo remains separate and is never overwritten.
              </p>
            </div>

            <label className="block space-y-1.5 text-xs">
              <span className="font-bold text-slate-200">Admin Verification Remarks (Optional)</span>
              <textarea
                rows={2}
                value={linkRemarks}
                onChange={(e) => setLinkRemarks(e.target.value)}
                placeholder="e.g., Verified against 2024 platoon register and parents' records."
                className="w-full px-3.5 py-2.5 rounded-xl bg-[#020B18] border border-white/15 text-xs text-white placeholder-slate-500 outline-none focus:border-[#C5A059]"
              />
            </label>

            <div className="flex justify-end gap-3 pt-1">
              <button
                type="button"
                onClick={() => setShowLinkModal(false)}
                className="min-h-[40px] px-4 py-2 rounded-xl bg-white/10 hover:bg-white/15 text-xs font-bold text-white cursor-pointer"
              >
                Cancel
              </button>
              <button
                type="button"
                disabled={linking}
                onClick={() => void handleConfirmLink()}
                className="min-h-[40px] px-5 py-2 rounded-xl bg-emerald-500 hover:bg-emerald-600 text-slate-950 text-xs font-black flex items-center gap-2 cursor-pointer disabled:opacity-50"
              >
                {linking ? <Loader2 size={14} className="animate-spin" /> : <CheckCircle2 size={14} />}
                <span>{linking ? "Linking Record..." : "Confirm & Link Record"}</span>
              </button>
            </div>
          </div>
        </div>
      )}

      {/* Confirmation Modal: SAFE UNLINK */}
      {unlinkTarget && (
        <div className="fixed inset-0 z-[95] flex items-center justify-center p-4 bg-black/80 backdrop-blur-xs">
          <div className="w-full max-w-lg bg-[#061830] border border-rose-500/45 rounded-2xl p-6 space-y-5 shadow-2xl">
            <div className="flex items-start justify-between gap-3 border-b border-white/10 pb-3">
              <div className="flex items-center gap-2.5">
                <div className="w-10 h-10 rounded-xl bg-rose-500/20 border border-rose-500/35 text-rose-300 flex items-center justify-center shrink-0">
                  <Unlink size={20} />
                </div>
                <div>
                  <h3 className="text-base font-extrabold text-white">
                    Confirm Safe Unlink
                  </h3>
                  <p className="text-[11px] text-slate-400">
                    Disconnects user account while preserving Central Cadet Record &amp; Photo
                  </p>
                </div>
              </div>
              <button
                type="button"
                onClick={() => setUnlinkTarget(null)}
                className="text-slate-400 hover:text-white cursor-pointer"
              >
                <X size={18} />
              </button>
            </div>

            <div className="p-4 rounded-xl bg-[#020B18] border border-white/10 space-y-2 text-xs">
              <p className="text-slate-300">
                Account: <strong className="text-white">{unlinkTarget.displayName}</strong>{" "}
                <span className="font-mono text-slate-400">({unlinkTarget.permanentUserId})</span>
              </p>
              <p className="text-slate-300">
                Linked Cadet No.:{" "}
                <strong className="text-[#C5A059] font-mono">
                  {unlinkTarget.linkedCadetNumber || "N/A"}
                </strong>
                {unlinkTarget.linkedHistoricalCadetId && (
                  <span className="font-mono text-slate-400">
                    {" "}
                    · {unlinkTarget.linkedHistoricalCadetId}
                  </span>
                )}
              </p>
              <p className="text-rose-200/90 text-[11px] pt-1 leading-relaxed">
                This action revokes the link on the user account and resets their linking status to Unlinked. The Central Cadet Database record, service history, and Central Database Photo will NOT be deleted.
              </p>
            </div>

            <label className="block space-y-1.5 text-xs">
              <span className="font-bold text-slate-200">Reason for Unlinking *</span>
              <textarea
                rows={2}
                required
                value={unlinkReason}
                onChange={(e) => setUnlinkReason(e.target.value)}
                placeholder="e.g., Linked to wrong cadet record during verification; reassigning to true owner."
                className="w-full px-3.5 py-2.5 rounded-xl bg-[#020B18] border border-white/15 text-xs text-white placeholder-slate-500 outline-none focus:border-rose-400"
              />
            </label>

            <div className="flex justify-end gap-3 pt-1">
              <button
                type="button"
                onClick={() => setUnlinkTarget(null)}
                disabled={unlinking}
                className="min-h-[40px] px-4 py-2 rounded-xl bg-white/10 hover:bg-white/15 text-xs font-bold text-white cursor-pointer"
              >
                Cancel
              </button>
              <button
                type="button"
                disabled={unlinking || unlinkReason.trim().length < 3}
                onClick={() => void handleConfirmUnlink()}
                className="min-h-[40px] px-5 py-2 rounded-xl bg-rose-600 hover:bg-rose-700 text-white text-xs font-black flex items-center gap-2 cursor-pointer disabled:opacity-50"
              >
                {unlinking ? <Loader2 size={14} className="animate-spin" /> : <Unlink size={14} />}
                <span>{unlinking ? "Unlinking..." : "Confirm Safe Unlink"}</span>
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
};

function CompareRow({
  label,
  value,
  mono,
}: {
  label: string;
  value?: string | null;
  mono?: boolean;
}) {
  return (
    <div className="flex items-start justify-between gap-3 py-1 border-b border-white/[0.06] last:border-none">
      <span className="text-slate-400 shrink-0">{label}:</span>
      <span
        className={`text-right text-slate-100 font-semibold break-words ${
          mono ? "font-mono tabular-nums" : ""
        }`}
      >
        {value && String(value).trim() ? String(value).trim() : "Not Provided"}
      </span>
    </div>
  );
}
