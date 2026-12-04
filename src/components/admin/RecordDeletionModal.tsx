import React, { useEffect, useState } from "react";
import {
  AlertTriangle,
  Camera,
  CheckCircle2,
  Database,
  Loader2,
  Lock,
  ShieldAlert,
  Trash2,
  UserX,
  X,
} from "lucide-react";
import type {
  DeletionExecutionResponse,
  DeletionOperationMode,
  DeletionPreviewResponse,
  DeletionTargetType,
} from "../../types/centralCadet";
import {
  adminDeleteUserAccount,
  adminFetchDeletionPreview,
  adminPermanentDeleteRecord,
} from "../../services/centralCadetService";

interface RecordDeletionModalProps {
  open: boolean;
  targetType: DeletionTargetType;
  targetId: string;
  initialMode?: DeletionOperationMode;
  canPermanentDelete: boolean;
  targetLabel?: string;
  onClose: () => void;
  onDeleted: (result: DeletionExecutionResponse) => void | Promise<void>;
}

export const RecordDeletionModal: React.FC<RecordDeletionModalProps> = ({
  open,
  targetType,
  targetId,
  initialMode = "DELETE_USER_ACCOUNT",
  canPermanentDelete,
  targetLabel,
  onClose,
  onDeleted,
}) => {
  const [preview, setPreview] = useState<DeletionPreviewResponse | null>(null);
  const [loadingPreview, setLoadingPreview] = useState(false);
  const [previewError, setPreviewError] = useState<string | null>(null);

  const [mode, setMode] = useState<DeletionOperationMode>(initialMode);
  const [reason, setReason] = useState("");
  const [confirmChecked, setConfirmChecked] = useState(false);
  const [stepTwoConfirmed, setStepTwoConfirmed] = useState(false);

  const [executing, setExecuting] = useState(false);
  const [executeError, setExecuteError] = useState<string | null>(null);

  const loadPreview = async () => {
    if (!targetId) return;
    setLoadingPreview(true);
    setPreviewError(null);
    try {
      const data = await adminFetchDeletionPreview(targetType, targetId);
      setPreview(data);
    } catch (err: any) {
      setPreviewError(err?.message || "Failed to load coordinated deletion preview.");
    } finally {
      setLoadingPreview(false);
    }
  };

  useEffect(() => {
    if (!open) return;
    setMode(
      initialMode === "PERMANENT_DELETE_RECORD" && canPermanentDelete
        ? "PERMANENT_DELETE_RECORD"
        : targetType === "central_record" && canPermanentDelete && initialMode === "PERMANENT_DELETE_RECORD"
        ? "PERMANENT_DELETE_RECORD"
        : initialMode
    );
    setReason("");
    setConfirmChecked(false);
    setStepTwoConfirmed(false);
    setExecuteError(null);
    void loadPreview();
  }, [open, targetType, targetId, initialMode, canPermanentDelete]);

  if (!open) return null;

  const hasLinkedUser = Boolean(preview?.userId);
  const hasHistoricalRecord = Boolean(preview?.centralRecordId);
  const isPermanentMode = mode === "PERMANENT_DELETE_RECORD";

  const activeCategories = preview
    ? isPermanentMode
      ? [
          ...(hasLinkedUser
            ? ["Registered User Account, Auth Session Revocation & Login Access"]
            : []),
          "User Personal Profile & Cadet Service Profile",
          "Historical Central Cadet Database Record (Permanently Erased)",
          "Original Historical Photograph & All User-Uploaded Photo History",
          "Cadet Claim Requests, Profile Links & Number Change History",
          "Service, Rank, Training, Attendance, Certificates, Achievements & Documents",
        ]
      : [
          "Registered User Account, Auth Session Revocation & Login Access",
          "User Personal Profile & Active Cadet Profile",
          "User-Uploaded Profile Photos & User Photo Replacement History",
          "Cadet Claim Requests, Active Profile Links & Number Change History",
          "Service, Rank, Training, Attendance, Certificates, Achievements & Documents",
          ...(hasHistoricalRecord
            ? [
                "Central Historical Record PRESERVED & Reset to UNCLAIMED (Original Photo Kept Intact)",
              ]
            : []),
        ]
    : [];

  const handleDeleteUserAccount = async () => {
    if (!preview?.userId) {
      setExecuteError("No linked user account exists for this record.");
      return;
    }
    setExecuting(true);
    setExecuteError(null);
    try {
      const res = await adminDeleteUserAccount(
        preview.userId,
        reason.trim() || "Administrator user account removal"
      );
      await onDeleted(res);
      onClose();
    } catch (err: any) {
      setExecuteError(err?.message || "Failed to delete user account.");
    } finally {
      setExecuting(false);
    }
  };

  const handlePermanentDelete = async () => {
    if (!canPermanentDelete) {
      setExecuteError("Permanent historical deletion requires Super Admin or canDelete permission.");
      return;
    }
    if (reason.trim().length < 3) {
      setExecuteError("Please provide a deletion reason (minimum 3 characters).");
      return;
    }
    if (!confirmChecked) {
      setExecuteError("Please check the permanent deletion confirmation box first.");
      return;
    }
    if (!stepTwoConfirmed) {
      setStepTwoConfirmed(true);
      setExecuteError(null);
      return;
    }

    setExecuting(true);
    setExecuteError(null);
    try {
      const targetKind: "central_record" | "cadet_profile" =
        preview?.centralRecordId && targetType === "central_record"
          ? "central_record"
          : preview?.centralRecordId && !preview?.userId
          ? "central_record"
          : targetType === "central_record"
          ? "central_record"
          : "cadet_profile";
      const resolvedId =
        targetKind === "central_record"
          ? preview?.centralRecordId || targetId
          : preview?.userId || targetId;

      const res = await adminPermanentDeleteRecord(targetKind, resolvedId, {
        reason: reason.trim(),
        confirmPermanent: true,
        secondConfirmation: true,
      });
      await onDeleted(res);
      onClose();
    } catch (err: any) {
      setExecuteError(err?.message || "Permanent deletion failed; no data was removed.");
      setStepTwoConfirmed(false);
    } finally {
      setExecuting(false);
    }
  };

  return (
    <div className="fixed inset-0 z-[110] bg-black/80 backdrop-blur-xs flex items-center justify-center p-4">
      <div className="bg-[#061830] border border-rose-500/35 rounded-2xl max-w-2xl w-full max-h-[90vh] flex flex-col overflow-hidden shadow-2xl text-slate-100">
        {/* Header */}
        <div className="px-6 py-4 bg-[#020B18] border-b border-white/10 flex items-center justify-between gap-3">
          <div className="flex items-center gap-2.5 min-w-0">
            <div className="w-9 h-9 rounded-xl bg-rose-500/20 border border-rose-500/35 flex items-center justify-center text-rose-300 shrink-0">
              <ShieldAlert size={18} />
            </div>
            <div className="min-w-0">
              <h3 className="text-sm font-extrabold text-white truncate">
                Coordinated Account &amp; Record Deletion
              </h3>
              <p className="text-[11px] text-slate-400 truncate">
                {preview?.cadetName || targetLabel || targetId}
              </p>
            </div>
          </div>
          <button
            type="button"
            disabled={executing}
            onClick={onClose}
            className="p-1.5 rounded-lg text-slate-400 hover:text-white hover:bg-white/10 cursor-pointer disabled:opacity-50"
          >
            <X size={18} />
          </button>
        </div>

        <div className="p-6 overflow-y-auto space-y-5 text-xs">
          {loadingPreview ? (
            <div className="py-12 flex flex-col items-center justify-center gap-3 text-slate-300">
              <Loader2 size={26} className="animate-spin text-[#C5A059]" />
              <span>Inspecting linked account, Central record, photos &amp; dependencies...</span>
            </div>
          ) : previewError ? (
            <div className="p-4 rounded-xl bg-rose-950/50 border border-rose-500/35 space-y-3">
              <p className="font-bold text-rose-200">{previewError}</p>
              <button
                type="button"
                onClick={() => void loadPreview()}
                className="px-3.5 py-2 rounded-lg bg-white/10 hover:bg-white/15 text-white font-bold cursor-pointer"
              >
                Retry Preview
              </button>
            </div>
          ) : preview ? (
            <>
              {/* Identity Summary Grid */}
              <div className="bg-[#020B18] border border-white/10 rounded-xl p-4 space-y-3">
                <p className="text-[10px] font-bold uppercase tracking-wider text-[#C5A059]">
                  Target Record Identity Summary
                </p>
                <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5 text-[11px]">
                  <div className="bg-[#061830] p-2.5 rounded-lg border border-white/5">
                    <span className="text-slate-400 block text-[10px]">Cadet / Account Name</span>
                    <span className="font-bold text-white">{preview.cadetName || "Not Provided"}</span>
                  </div>
                  <div className="bg-[#061830] p-2.5 rounded-lg border border-white/5">
                    <span className="text-slate-400 block text-[10px]">Official Historical Cadet No.</span>
                    <span className="font-mono font-bold text-[#C5A059]">
                      {preview.officialCadetNumber || "Not Linked"}
                    </span>
                  </div>
                  <div className="bg-[#061830] p-2.5 rounded-lg border border-white/5">
                    <span className="text-slate-400 block text-[10px]">Current Profile Cadet No.</span>
                    <span className="font-mono text-white">
                      {preview.currentProfileCadetNumber || "Not Linked"}
                    </span>
                  </div>
                  <div className="bg-[#061830] p-2.5 rounded-lg border border-white/5">
                    <span className="text-slate-400 block text-[10px]">ID Card Number</span>
                    <span className="font-mono text-emerald-300">
                      {preview.idCardNumber || "Not Assigned"}
                    </span>
                  </div>
                  <div className="bg-[#061830] p-2.5 rounded-lg border border-white/5">
                    <span className="text-slate-400 block text-[10px]">Account Status / User ID</span>
                    <span className="text-slate-200 font-mono">
                      {preview.accountStatus || "None"} {preview.permanentUserId ? `· ${preview.permanentUserId}` : ""}
                    </span>
                  </div>
                  <div className="bg-[#061830] p-2.5 rounded-lg border border-white/5">
                    <span className="text-slate-400 block text-[10px]">Linked Profile &amp; Photos</span>
                    <span className="text-slate-200 flex items-center gap-1.5">
                      <Camera size={12} className="text-[#C5A059]" />
                      {preview.linkedProfileStatus} · {preview.associatedPhotoCount} photo ref(s)
                    </span>
                  </div>
                </div>

                {/* Dependent Data Counts */}
                <div className="flex flex-wrap gap-1.5 pt-1">
                  {[
                    { label: "Service", count: preview.dependentCounts.serviceRecords },
                    { label: "Number Logs", count: preview.dependentCounts.numberHistory },
                    { label: "Training", count: preview.dependentCounts.trainingRecords },
                    { label: "Attendance", count: preview.dependentCounts.attendance },
                    { label: "Certificates", count: preview.dependentCounts.certificates },
                    { label: "Achievements", count: preview.dependentCounts.achievements },
                    { label: "Documents", count: preview.dependentCounts.documents },
                    { label: "Photo Logs", count: preview.associatedPhotoCount },
                    { label: "Claims", count: preview.dependentCounts.claimRequests },
                    { label: "Links", count: preview.dependentCounts.profileLinks },
                  ].map((item) => (
                    <span
                      key={item.label}
                      className="px-2 py-0.5 rounded bg-white/5 border border-white/10 text-[10px] font-mono text-slate-300"
                    >
                      {item.label}: {item.count}
                    </span>
                  ))}
                </div>
              </div>

              {/* Operation Selector */}
              <div className="grid sm:grid-cols-2 gap-3">
                <button
                  type="button"
                  disabled={!hasLinkedUser || executing}
                  onClick={() => {
                    setMode("DELETE_USER_ACCOUNT");
                    setStepTwoConfirmed(false);
                    setExecuteError(null);
                  }}
                  className={`p-3.5 rounded-xl border text-left transition-colors cursor-pointer disabled:opacity-45 disabled:cursor-not-allowed ${
                    mode === "DELETE_USER_ACCOUNT"
                      ? "bg-amber-500/15 border-amber-400 text-white"
                      : "bg-[#020B18] border-white/10 text-slate-300 hover:border-white/25"
                  }`}
                >
                  <div className="flex items-center gap-2 font-extrabold text-amber-300">
                    <UserX size={15} />
                    <span>Operation A: Delete User Account</span>
                  </div>
                  <p className="text-[11px] text-slate-300 mt-1 leading-relaxed">
                    Removes login account, profile &amp; user-uploaded photos. Historical Central Cadet archive stays preserved as{" "}
                    <span className="font-mono text-emerald-300">UNCLAIMED</span>.
                  </p>
                  {!hasLinkedUser && (
                    <p className="text-[10px] text-amber-200/80 mt-1 font-semibold">
                      No claimed/linked user account on this record.
                    </p>
                  )}
                </button>

                <button
                  type="button"
                  disabled={!canPermanentDelete || executing}
                  onClick={() => {
                    setMode("PERMANENT_DELETE_RECORD");
                    setStepTwoConfirmed(false);
                    setExecuteError(null);
                  }}
                  className={`p-3.5 rounded-xl border text-left transition-colors cursor-pointer disabled:opacity-45 disabled:cursor-not-allowed ${
                    mode === "PERMANENT_DELETE_RECORD"
                      ? "bg-rose-500/20 border-rose-500 text-white"
                      : "bg-[#020B18] border-white/10 text-slate-300 hover:border-white/25"
                  }`}
                >
                  <div className="flex items-center gap-2 font-extrabold text-rose-300">
                    {canPermanentDelete ? <Trash2 size={15} /> : <Lock size={15} />}
                    <span>Operation B: Permanently Delete Record</span>
                  </div>
                  <p className="text-[11px] text-slate-300 mt-1 leading-relaxed">
                    Permanently erases Central historical archive, linked user account, profiles, history, and exclusively owned photos.
                  </p>
                  {!canPermanentDelete && (
                    <p className="text-[10px] text-rose-200 mt-1 font-semibold">
                      Restricted: Requires Super Admin or Delete Permission.
                    </p>
                  )}
                </button>
              </div>

              {/* Exact Categories To Be Deleted */}
              <div
                className={`p-4 rounded-xl border space-y-2 ${
                  isPermanentMode
                    ? "bg-rose-950/35 border-rose-500/35"
                    : "bg-amber-950/25 border-amber-500/30"
                }`}
              >
                <p className="font-bold text-[11px] uppercase tracking-wider text-white flex items-center gap-1.5">
                  <Database size={13} className={isPermanentMode ? "text-rose-400" : "text-amber-300"} />
                  Exact Data Categories Affected
                </p>
                <ul className="space-y-1 text-[11px] text-slate-200 list-disc pl-4">
                  {activeCategories.map((cat) => (
                    <li key={cat}>{cat}</li>
                  ))}
                </ul>
              </div>

              {/* Reason + Safeguards */}
              <div className="space-y-3">
                <div>
                  <label className="block text-[11px] font-bold text-slate-300 mb-1">
                    Deletion Reason {isPermanentMode ? "*" : "(Optional audit note)"}
                  </label>
                  <input
                    type="text"
                    value={reason}
                    disabled={executing}
                    onChange={(e) => {
                      setReason(e.target.value);
                      if (stepTwoConfirmed) setStepTwoConfirmed(false);
                    }}
                    placeholder={
                      isPermanentMode
                        ? "State official reason for permanent erasure (required)..."
                        : "Reason for account deletion..."
                    }
                    className="w-full px-3 py-2.5 rounded-xl bg-[#020B18] border border-white/15 text-white placeholder-slate-500 outline-none focus:border-[#C5A059]"
                  />
                </div>

                {isPermanentMode && (
                  <label className="flex items-start gap-2.5 p-3 rounded-xl bg-[#020B18] border border-rose-500/30 cursor-pointer">
                    <input
                      type="checkbox"
                      checked={confirmChecked}
                      disabled={executing}
                      onChange={(e) => {
                        setConfirmChecked(e.target.checked);
                        if (!e.target.checked) setStepTwoConfirmed(false);
                      }}
                      className="mt-0.5 rounded border-rose-500/50"
                    />
                    <span className="text-[11px] text-rose-100 leading-relaxed">
                      I confirm permanent deletion of{" "}
                      <strong className="text-white">{preview.cadetName}</strong> (
                      <span className="font-mono">
                        {preview.officialCadetNumber || preview.userId || preview.centralRecordId}
                      </span>
                      ) across the Central Cadet Database, Profile Database, User Account, and local media storage.
                    </span>
                  </label>
                )}

                {isPermanentMode && stepTwoConfirmed && (
                  <div className="p-3.5 rounded-xl bg-rose-600/20 border-2 border-rose-500 text-rose-100 flex items-start gap-2.5">
                    <AlertTriangle size={18} className="text-rose-400 shrink-0 mt-0.5" />
                    <div className="text-[11px] space-y-1">
                      <p className="font-extrabold text-white uppercase tracking-wide">
                        Step 2: Final Irreversible Confirmation
                      </p>
                      <p>
                        Clicking <strong>Confirm Permanent Erase</strong> will execute atomic coordinated deletion across all backend stores and connected databases. Unrelated records will remain untouched.
                      </p>
                    </div>
                  </div>
                )}
              </div>

              {executeError && (
                <div className="p-3 rounded-xl bg-rose-500/20 border border-rose-500/40 text-rose-200 text-[11px] font-semibold">
                  {executeError}
                </div>
              )}
            </>
          ) : null}
        </div>

        {/* Footer */}
        <div className="px-6 py-4 bg-[#020B18] border-t border-white/10 flex flex-wrap items-center justify-end gap-2.5">
          <button
            type="button"
            disabled={executing}
            onClick={onClose}
            className="px-4 py-2 rounded-xl bg-white/10 hover:bg-white/15 text-slate-200 text-xs font-bold cursor-pointer disabled:opacity-50"
          >
            Cancel
          </button>

          {preview && !isPermanentMode && (
            <button
              type="button"
              disabled={!hasLinkedUser || executing}
              onClick={() => void handleDeleteUserAccount()}
              className="px-4 py-2 rounded-xl bg-amber-500 hover:bg-amber-400 text-[#002147] text-xs font-extrabold flex items-center gap-1.5 cursor-pointer disabled:opacity-45"
            >
              {executing ? <Loader2 size={14} className="animate-spin" /> : <UserX size={14} />}
              <span>Delete User Account</span>
            </button>
          )}

          {preview && isPermanentMode && (
            <button
              type="button"
              disabled={!canPermanentDelete || executing}
              onClick={() => void handlePermanentDelete()}
              className={`px-4 py-2 rounded-xl text-xs font-extrabold flex items-center gap-1.5 cursor-pointer disabled:opacity-45 ${
                stepTwoConfirmed
                  ? "bg-rose-600 hover:bg-rose-500 text-white ring-2 ring-rose-300"
                  : "bg-rose-500/80 hover:bg-rose-500 text-white"
              }`}
            >
              {executing ? (
                <Loader2 size={14} className="animate-spin" />
              ) : stepTwoConfirmed ? (
                <CheckCircle2 size={14} />
              ) : (
                <Trash2 size={14} />
              )}
              <span>
                {stepTwoConfirmed
                  ? "Confirm Permanent Erase"
                  : "Proceed to Final Confirmation"}
              </span>
            </button>
          )}
        </div>
      </div>
    </div>
  );
};
