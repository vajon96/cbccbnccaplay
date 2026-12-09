import React, { useCallback, useEffect, useState } from "react";
import {
  FileEdit,
  Search,
  RefreshCw,
  CheckCircle2,
  X,
  AlertTriangle,
  History,
  Loader2,
  Paperclip,
  MessageSquare,
  Edit3,
  ExternalLink,
} from "lucide-react";
import {
  CorrectionRequestCounts,
  fetchAdminProfileCorrectionRequests,
  reviewProfileCorrectionRequest,
} from "../../services/cadetLinkingService";
import type {
  ProfileAuditLogEntry,
  ProfileCorrectionRequest,
} from "../../types/cadetProfile";

interface ProfileCorrectionRequestsWorkspaceProps {
  onNotify: (type: "success" | "error", text: string) => void;
  onCountsChange?: (pendingCount: number) => void;
  onRequireReauth?: () => void;
}

const REQUEST_STATUS_FILTERS: Array<{ id: string; label: string }> = [
  { id: "ALL", label: "All Requests" },
  { id: "Pending", label: "Pending" },
  { id: "Additional Information Required", label: "Info Required" },
  { id: "Approved", label: "Approved" },
  { id: "Rejected", label: "Rejected" },
];

export const ProfileCorrectionRequestsWorkspace: React.FC<
  ProfileCorrectionRequestsWorkspaceProps
> = ({ onNotify, onCountsChange, onRequireReauth }) => {
  const [activeSubTab, setActiveSubTab] = useState<"requests" | "audit">("requests");
  const [statusFilter, setStatusFilter] = useState<string>("ALL");
  const [searchQuery, setSearchQuery] = useState<string>("");
  const [requests, setRequests] = useState<ProfileCorrectionRequest[]>([]);
  const [auditLogs, setAuditLogs] = useState<ProfileAuditLogEntry[]>([]);
  const [counts, setCounts] = useState<CorrectionRequestCounts>({
    total: 0,
    pending: 0,
    additionalInfo: 0,
    approved: 0,
    rejected: 0,
  });
  const [loading, setLoading] = useState<boolean>(true);

  // Review Modal State
  const [selectedReq, setSelectedReq] = useState<ProfileCorrectionRequest | null>(null);
  const [editedValue, setEditedValue] = useState<string>("");
  const [adminRemarks, setAdminRemarks] = useState<string>("");
  const [confirmSensitive, setConfirmSensitive] = useState<boolean>(false);
  const [processing, setProcessing] = useState<boolean>(false);

  const loadData = useCallback(async () => {
    setLoading(true);
    try {
      const data = await fetchAdminProfileCorrectionRequests(statusFilter, searchQuery);
      setRequests(data.requests || []);
      setAuditLogs(data.auditLogs || []);
      setCounts(data.counts);
      onCountsChange?.((data.counts.pending || 0) + (data.counts.additionalInfo || 0));
    } catch (err: any) {
      if (String(err?.message || "").toLowerCase().includes("unauthorized")) {
        onRequireReauth?.();
      }
      onNotify("error", err?.message || "Failed to load profile correction requests.");
    } finally {
      setLoading(false);
    }
  }, [statusFilter, searchQuery, onCountsChange, onNotify, onRequireReauth]);

  useEffect(() => {
    void loadData();
  }, [loadData]);

  const openReviewModal = (reqItem: ProfileCorrectionRequest) => {
    setSelectedReq(reqItem);
    setEditedValue(reqItem.approvedValue || reqItem.requestedValue || "");
    setAdminRemarks(reqItem.adminRemarks || "");
    setConfirmSensitive(false);
  };

  const handleAction = async (
    action: "approve" | "edit_and_approve" | "reject" | "request_info"
  ) => {
    if (!selectedReq) return;
    if ((action === "approve" || action === "edit_and_approve") && selectedReq.isSensitiveField && !confirmSensitive) {
      onNotify(
        "error",
        `Please check the sensitive identity verification confirmation before approving "${selectedReq.fieldLabel}".`
      );
      return;
    }
    if (action === "edit_and_approve" && !editedValue.trim()) {
      onNotify("error", "Please enter the adjusted approved value.");
      return;
    }
    if ((action === "reject" || action === "request_info") && !adminRemarks.trim()) {
      onNotify(
        "error",
        "Please enter Admin Remarks explaining the missing information or rejection reason."
      );
      return;
    }

    setProcessing(true);
    try {
      await reviewProfileCorrectionRequest({
        requestId: selectedReq.id,
        action,
        editedValue: action === "edit_and_approve" ? editedValue.trim() : undefined,
        adminRemarks: adminRemarks.trim(),
        additionalInfoMessage: action === "request_info" ? adminRemarks.trim() : undefined,
        confirmSensitiveChange: confirmSensitive,
      });
      setSelectedReq(null);
      onNotify(
        "success",
        action === "approve" || action === "edit_and_approve"
          ? `Approved ${selectedReq.requestId} and synchronized records across central, cadet & user databases.`
          : action === "request_info"
          ? `Requested additional verification details for ${selectedReq.requestId}.`
          : `Rejected ${selectedReq.requestId}. Original database records remain unchanged.`
      );
      await loadData();
    } catch (err: any) {
      onNotify("error", err?.message || "Failed to process correction request.");
    } finally {
      setProcessing(false);
    }
  };

  const statusTone = (status: string) => {
    switch (status) {
      case "Approved":
        return "bg-emerald-500/15 text-emerald-300 border-emerald-500/35";
      case "Rejected":
        return "bg-rose-500/15 text-rose-300 border-rose-500/35";
      case "Additional Information Required":
        return "bg-amber-500/15 text-amber-300 border-amber-500/35";
      default:
        return "bg-sky-500/15 text-sky-300 border-sky-500/35";
    }
  };

  return (
    <div className="space-y-6">
      {/* Header & Controls */}
      <div className="bg-[#061830] border border-white/10 rounded-2xl p-5 sm:p-6 space-y-5">
        <div className="flex flex-col md:flex-row md:items-center justify-between gap-4">
          <div className="space-y-1">
            <h2 className="text-base sm:text-lg font-extrabold text-white flex items-center gap-2">
              <FileEdit size={20} className="text-[#C5A059]" />
              <span>Profile Update Requests &amp; Audit History</span>
            </h2>
            <p className="text-xs text-slate-400">
              Review Cadet profile correction requests, verify supporting proof, and synchronize approved edits atomically across databases.
            </p>
          </div>
          <div className="flex flex-wrap items-center gap-2">
            <button
              type="button"
              onClick={() => setActiveSubTab("requests")}
              className={`min-h-[38px] px-4 py-1.5 rounded-xl text-xs font-bold cursor-pointer ${
                activeSubTab === "requests"
                  ? "bg-[#C5A059] text-[#002147]"
                  : "bg-[#020B18] text-slate-300 border border-white/10"
              }`}
            >
              Correction Requests ({counts.total})
            </button>
            <button
              type="button"
              onClick={() => setActiveSubTab("audit")}
              className={`min-h-[38px] px-4 py-1.5 rounded-xl text-xs font-bold flex items-center gap-1.5 cursor-pointer ${
                activeSubTab === "audit"
                  ? "bg-[#C5A059] text-[#002147]"
                  : "bg-[#020B18] text-slate-300 border border-white/10"
              }`}
            >
              <History size={14} /> Audit History ({auditLogs.length})
            </button>
            <button
              type="button"
              onClick={() => void loadData()}
              disabled={loading}
              className="min-h-[38px] px-3.5 py-1.5 rounded-xl bg-white/10 hover:bg-white/15 border border-white/15 text-xs font-bold text-white flex items-center gap-1.5 cursor-pointer"
            >
              <RefreshCw size={13} className={loading ? "animate-spin text-[#C5A059]" : "text-[#C5A059]"} />
              <span>Refresh</span>
            </button>
          </div>
        </div>

        {/* KPI Cards */}
        <div className="grid grid-cols-2 sm:grid-cols-5 gap-3">
          {[
            { label: "Total Requests", value: counts.total, tone: "text-white" },
            { label: "Pending Review", value: counts.pending, tone: "text-sky-300" },
            { label: "Info Required", value: counts.additionalInfo, tone: "text-amber-300" },
            { label: "Approved", value: counts.approved, tone: "text-emerald-300" },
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

        {activeSubTab === "requests" && (
          <div className="flex flex-col lg:flex-row lg:items-center justify-between gap-3">
            <div className="flex flex-wrap items-center gap-1.5">
              {REQUEST_STATUS_FILTERS.map((tab) => (
                <button
                  key={tab.id}
                  type="button"
                  onClick={() => setStatusFilter(tab.id)}
                  className={`min-h-[38px] px-3.5 py-1.5 rounded-xl text-xs font-bold cursor-pointer ${
                    statusFilter === tab.id
                      ? "bg-[#C5A059] text-[#002147]"
                      : "bg-[#020B18] text-slate-300 hover:text-white border border-white/10"
                  }`}
                >
                  {tab.label}
                </button>
              ))}
            </div>

            <div className="relative w-full lg:w-80">
              <Search size={15} className="absolute left-3.5 top-1/2 -translate-y-1/2 text-slate-400" />
              <input
                type="text"
                value={searchQuery}
                onChange={(e) => setSearchQuery(e.target.value)}
                placeholder="Search Request ID, Cadet No, Name, Field..."
                className="w-full min-h-[40px] pl-10 pr-4 py-2 rounded-xl bg-[#020B18] border border-white/15 text-xs text-white placeholder-slate-500 outline-none focus:border-[#C5A059]"
              />
            </div>
          </div>
        )}
      </div>

      {/* Sub-Tab 1: Requests Table */}
      {activeSubTab === "requests" && (
        <div className="bg-[#061830] border border-white/10 rounded-2xl overflow-hidden">
          {loading ? (
            <div className="py-16 flex flex-col items-center justify-center gap-3 text-slate-300 text-xs font-semibold">
              <Loader2 size={24} className="animate-spin text-[#C5A059]" />
              <span>Loading correction requests...</span>
            </div>
          ) : requests.length === 0 ? (
            <div className="py-16 text-center text-xs text-slate-400">
              No profile correction requests found for the selected filters.
            </div>
          ) : (
            <div className="overflow-x-auto">
              <table className="w-full text-left border-collapse text-xs">
                <thead>
                  <tr className="bg-[#020B18] border-b border-white/10 text-slate-400">
                    <th className="py-3.5 px-4 font-bold uppercase tracking-wider">Request ID</th>
                    <th className="py-3.5 px-4 font-bold uppercase tracking-wider">User / Cadet No.</th>
                    <th className="py-3.5 px-4 font-bold uppercase tracking-wider">Cadet Name</th>
                    <th className="py-3.5 px-4 font-bold uppercase tracking-wider">Field Name</th>
                    <th className="py-3.5 px-4 font-bold uppercase tracking-wider">Existing Info</th>
                    <th className="py-3.5 px-4 font-bold uppercase tracking-wider">Requested Info</th>
                    <th className="py-3.5 px-4 font-bold uppercase tracking-wider">Reason</th>
                    <th className="py-3.5 px-4 font-bold uppercase tracking-wider">Docs</th>
                    <th className="py-3.5 px-4 font-bold uppercase tracking-wider">Date</th>
                    <th className="py-3.5 px-4 font-bold uppercase tracking-wider">Status</th>
                    <th className="py-3.5 px-4 font-bold uppercase tracking-wider text-right">Action</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-white/10">
                  {requests.map((reqItem) => (
                    <tr key={reqItem.id} className="hover:bg-white/[0.03]">
                      <td className="py-3.5 px-4 font-mono font-bold text-[#C5A059] whitespace-nowrap">
                        {reqItem.requestId}
                      </td>
                      <td className="py-3.5 px-4 font-mono tabular-nums whitespace-nowrap">
                        <span className="block text-white font-semibold">{reqItem.cadetNumber}</span>
                        <span className="text-[10px] text-slate-400">
                          {reqItem.permanentUserId || reqItem.userId.slice(0, 12)}
                        </span>
                      </td>
                      <td className="py-3.5 px-4 font-bold text-white whitespace-nowrap">
                        {reqItem.cadetName}
                      </td>
                      <td className="py-3.5 px-4 whitespace-nowrap">
                        <span className="font-semibold text-slate-100 block">{reqItem.fieldLabel}</span>
                        {reqItem.isSensitiveField && (
                          <span className="text-[10px] text-amber-300 font-bold uppercase">
                            Sensitive Field
                          </span>
                        )}
                      </td>
                      <td className="py-3.5 px-4 text-slate-400 max-w-[160px] truncate" title={reqItem.oldValue}>
                        {reqItem.oldValue || "Not Provided"}
                      </td>
                      <td className="py-3.5 px-4 text-emerald-300 font-semibold max-w-[160px] truncate" title={reqItem.approvedValue || reqItem.requestedValue}>
                        {reqItem.approvedValue || reqItem.requestedValue}
                      </td>
                      <td className="py-3.5 px-4 text-slate-300 max-w-[180px] truncate" title={reqItem.reason}>
                        {reqItem.reason}
                      </td>
                      <td className="py-3.5 px-4 whitespace-nowrap">
                        {reqItem.supportingDocuments?.length > 0 ? (
                          <span className="inline-flex items-center gap-1 text-[#C5A059] font-mono">
                            <Paperclip size={12} /> {reqItem.supportingDocuments.length}
                          </span>
                        ) : (
                          <span className="text-slate-500">—</span>
                        )}
                      </td>
                      <td className="py-3.5 px-4 font-mono tabular-nums text-slate-400 whitespace-nowrap">
                        {String(reqItem.createdAt || "").slice(0, 10)}
                      </td>
                      <td className="py-3.5 px-4 whitespace-nowrap">
                        <span
                          className={`inline-flex items-center px-2.5 py-1 rounded-lg border text-[11px] font-bold ${statusTone(
                            reqItem.status
                          )}`}
                        >
                          {reqItem.status}
                        </span>
                      </td>
                      <td className="py-3.5 px-4 text-right whitespace-nowrap">
                        <button
                          type="button"
                          onClick={() => openReviewModal(reqItem)}
                          className="min-h-[36px] px-3.5 py-1.5 rounded-xl bg-[#C5A059] hover:bg-[#d4b068] text-[#002147] text-xs font-extrabold cursor-pointer"
                        >
                          Review
                        </button>
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}
        </div>
      )}

      {/* Sub-Tab 2: Immutable Audit Logs */}
      {activeSubTab === "audit" && (
        <div className="bg-[#061830] border border-white/10 rounded-2xl overflow-hidden">
          {auditLogs.length === 0 ? (
            <div className="py-16 text-center text-xs text-slate-400">
              No profile modification or linking audit logs recorded yet.
            </div>
          ) : (
            <div className="overflow-x-auto">
              <table className="w-full text-left border-collapse text-xs">
                <thead>
                  <tr className="bg-[#020B18] border-b border-white/10 text-slate-400">
                    <th className="py-3.5 px-4 font-bold uppercase tracking-wider">Timestamp</th>
                    <th className="py-3.5 px-4 font-bold uppercase tracking-wider">User / Cadet</th>
                    <th className="py-3.5 px-4 font-bold uppercase tracking-wider">Action</th>
                    <th className="py-3.5 px-4 font-bold uppercase tracking-wider">Field</th>
                    <th className="py-3.5 px-4 font-bold uppercase tracking-wider">Previous Value</th>
                    <th className="py-3.5 px-4 font-bold uppercase tracking-wider">Updated Value</th>
                    <th className="py-3.5 px-4 font-bold uppercase tracking-wider">Changed By</th>
                    <th className="py-3.5 px-4 font-bold uppercase tracking-wider">Notes</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-white/10">
                  {auditLogs.map((log) => (
                    <tr key={log.id} className="hover:bg-white/[0.03]">
                      <td className="py-3 px-4 font-mono tabular-nums text-slate-400 whitespace-nowrap">
                        {new Date(log.timestamp).toLocaleString()}
                      </td>
                      <td className="py-3 px-4 font-mono whitespace-nowrap">
                        <span className="block text-white font-semibold">
                          {log.cadetNumber || "Unlinked"}
                        </span>
                        <span className="text-[10px] text-slate-400">{log.userId.slice(0, 14)}</span>
                      </td>
                      <td className="py-3 px-4 font-bold text-[#C5A059] whitespace-nowrap">
                        {log.action}
                      </td>
                      <td className="py-3 px-4 font-semibold text-slate-200 whitespace-nowrap">
                        {log.fieldName}
                      </td>
                      <td className="py-3 px-4 text-slate-400 max-w-[160px] truncate" title={log.previousValue}>
                        {log.previousValue || "—"}
                      </td>
                      <td className="py-3 px-4 text-emerald-300 font-semibold max-w-[160px] truncate" title={log.updatedValue}>
                        {log.updatedValue || "—"}
                      </td>
                      <td className="py-3 px-4 text-slate-200 whitespace-nowrap">{log.changedByName}</td>
                      <td className="py-3 px-4 text-slate-400 max-w-[180px] truncate" title={log.notes}>
                        {log.notes || log.requestId || "—"}
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}
        </div>
      )}

      {/* Review Correction Modal */}
      {selectedReq && (
        <div className="fixed inset-0 z-[95] flex items-center justify-center p-4 bg-black/80 backdrop-blur-xs">
          <div className="w-full max-w-2xl bg-[#061830] border border-[#C5A059]/45 rounded-2xl p-6 space-y-5 shadow-2xl max-h-[90vh] overflow-y-auto">
            <div className="flex items-start justify-between gap-3 border-b border-white/10 pb-3">
              <div>
                <div className="flex items-center gap-2">
                  <h3 className="text-base font-extrabold text-white">
                    Review Request: {selectedReq.requestId}
                  </h3>
                  <span
                    className={`px-2 py-0.5 rounded border text-[10px] font-bold uppercase ${statusTone(
                      selectedReq.status
                    )}`}
                  >
                    {selectedReq.status}
                  </span>
                </div>
                <p className="text-xs font-mono text-slate-400 mt-1">
                  Cadet: {selectedReq.cadetName} ({selectedReq.cadetNumber}) · User ID:{" "}
                  {selectedReq.permanentUserId || selectedReq.userId}
                </p>
              </div>
              <button
                type="button"
                onClick={() => setSelectedReq(null)}
                className="text-slate-400 hover:text-white cursor-pointer"
              >
                <X size={18} />
              </button>
            </div>

            <div className="grid grid-cols-1 md:grid-cols-2 gap-4 text-xs">
              <div className="p-3.5 rounded-xl bg-[#020B18] border border-white/10 space-y-1">
                <span className="text-[10px] font-bold uppercase text-slate-400 block">
                  Field Name
                </span>
                <p className="font-bold text-white">
                  {selectedReq.fieldLabel}
                  {selectedReq.isSensitiveField && (
                    <span className="ml-2 text-amber-300 text-[10px] uppercase">
                      (Sensitive Identity / Service)
                    </span>
                  )}
                </p>
              </div>
              <div className="p-3.5 rounded-xl bg-[#020B18] border border-white/10 space-y-1">
                <span className="text-[10px] font-bold uppercase text-slate-400 block">
                  Existing Authoritative Information
                </span>
                <p className="font-semibold text-slate-200">
                  {selectedReq.oldValue || "Not Provided"}
                </p>
              </div>
            </div>

            <div className="p-4 rounded-xl bg-[#020B18] border border-[#C5A059]/35 space-y-3 text-xs">
              <div>
                <span className="text-[10px] font-bold uppercase text-[#C5A059] block">
                  Requested New Information (Editable before Approval)
                </span>
                <input
                  type="text"
                  value={editedValue}
                  onChange={(e) => setEditedValue(e.target.value)}
                  className="mt-1.5 w-full px-3.5 py-2.5 rounded-xl bg-[#061830] border border-white/15 text-white font-semibold outline-none focus:border-[#C5A059]"
                />
                {editedValue.trim() !== selectedReq.requestedValue.trim() && (
                  <p className="text-[11px] text-amber-300 mt-1">
                    Original Cadet submission was:{" "}
                    <strong className="text-white">{selectedReq.requestedValue}</strong>
                  </p>
                )}
              </div>

              <div>
                <span className="text-[10px] font-bold uppercase text-slate-400 block">
                  Cadet's Correction Reason
                </span>
                <p className="text-slate-200 mt-1 leading-relaxed">{selectedReq.reason}</p>
              </div>

              {selectedReq.cadetResponseNote && (
                <div className="p-3 rounded-lg bg-sky-500/10 border border-sky-500/30 space-y-1">
                  <span className="text-[10px] font-bold uppercase text-sky-300 block">
                    Cadet's Additional Clarification
                  </span>
                  <p className="text-slate-200">{selectedReq.cadetResponseNote}</p>
                </div>
              )}

              {selectedReq.supportingDocuments?.length > 0 && (
                <div className="space-y-1.5">
                  <span className="text-[10px] font-bold uppercase text-slate-400 block">
                    Supporting Documents ({selectedReq.supportingDocuments.length})
                  </span>
                  <div className="flex flex-wrap gap-2">
                    {selectedReq.supportingDocuments.map((docItem, idx) => (
                      <a
                        key={`${docItem.fileUrl}_${idx}`}
                        href={docItem.fileUrl}
                        target="_blank"
                        rel="noopener noreferrer"
                        className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg bg-white/10 hover:bg-white/20 border border-white/15 text-[11px] font-semibold text-white"
                      >
                        <Paperclip size={12} className="text-[#C5A059]" />
                        <span>{docItem.fileName}</span>
                        <ExternalLink size={11} className="text-slate-400" />
                      </a>
                    ))}
                  </div>
                </div>
              )}
            </div>

            {selectedReq.isSensitiveField && (
              <label className="p-3.5 rounded-xl bg-amber-500/15 border border-amber-500/40 flex items-start gap-2.5 text-xs text-amber-100 cursor-pointer">
                <input
                  type="checkbox"
                  checked={confirmSensitive}
                  onChange={(e) => setConfirmSensitive(e.target.checked)}
                  className="mt-0.5"
                />
                <span>
                  <strong className="text-amber-300 block">
                    Mandatory Sensitive Identity Verification
                  </strong>
                  I confirm I have verified this sensitive change ({selectedReq.fieldLabel}) against supporting documents before updating historical BNCC archives.
                </span>
              </label>
            )}

            <label className="block space-y-1.5 text-xs">
              <span className="font-bold text-slate-200">
                Admin Remarks (Required for Request Info or Reject)
              </span>
              <textarea
                rows={2}
                value={adminRemarks}
                onChange={(e) => setAdminRemarks(e.target.value)}
                placeholder="Enter verification comments, missing document requests, or rejection reason..."
                className="w-full px-3.5 py-2.5 rounded-xl bg-[#020B18] border border-white/15 text-white placeholder-slate-500 outline-none focus:border-[#C5A059]"
              />
            </label>

            <div className="flex flex-wrap items-center justify-end gap-2.5 pt-2 border-t border-white/10">
              <button
                type="button"
                disabled={processing}
                onClick={() => void handleAction("reject")}
                className="min-h-[40px] px-4 py-2 rounded-xl bg-rose-500/15 hover:bg-rose-600 border border-rose-500/35 text-rose-200 hover:text-white text-xs font-bold cursor-pointer disabled:opacity-50"
              >
                Reject
              </button>
              <button
                type="button"
                disabled={processing}
                onClick={() => void handleAction("request_info")}
                className="min-h-[40px] px-4 py-2 rounded-xl bg-amber-500/15 hover:bg-amber-600 border border-amber-500/35 text-amber-200 hover:text-white text-xs font-bold flex items-center gap-1.5 cursor-pointer disabled:opacity-50"
              >
                <MessageSquare size={13} /> Request Additional Info
              </button>
              <button
                type="button"
                disabled={processing}
                onClick={() => void handleAction("edit_and_approve")}
                className="min-h-[40px] px-4 py-2 rounded-xl bg-sky-500/20 hover:bg-sky-600 border border-sky-500/40 text-sky-200 hover:text-white text-xs font-bold flex items-center gap-1.5 cursor-pointer disabled:opacity-50"
              >
                <Edit3 size={13} /> Edit &amp; Approve
              </button>
              <button
                type="button"
                disabled={processing}
                onClick={() => void handleAction("approve")}
                className="min-h-[40px] px-5 py-2 rounded-xl bg-emerald-500 hover:bg-emerald-600 text-slate-950 text-xs font-black flex items-center gap-1.5 cursor-pointer disabled:opacity-50"
              >
                {processing ? <Loader2 size={14} className="animate-spin" /> : <CheckCircle2 size={14} />}
                <span>Approve</span>
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
};
