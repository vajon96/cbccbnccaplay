import React, { useCallback, useEffect, useState } from "react";
import {
  FileEdit,
  Send,
  Upload,
  Lock,
  AlertTriangle,
  CheckCircle2,
  Clock,
  X,
  Loader2,
  Paperclip,
  MessageSquare,
} from "lucide-react";
import {
  EDITABLE_PROFILE_FIELDS,
  fetchMyProfileCorrectionRequests,
  respondToProfileCorrectionInfoRequest,
  submitProfileCorrectionRequest,
  uploadCorrectionSupportingDoc,
} from "../../services/cadetLinkingService";
import type {
  ProfileCorrectionDocument,
  ProfileCorrectionRequest,
} from "../../types/cadetProfile";

interface CadetProfileCorrectionPanelProps {
  cadetNumber?: string;
  canEdit?: boolean;
  externalOpen?: boolean;
  onCloseExternal?: () => void;
  onUpdated?: () => void | Promise<void>;
}

export const CadetProfileCorrectionPanel: React.FC<CadetProfileCorrectionPanelProps> = ({
  cadetNumber,
  canEdit = true,
  externalOpen = false,
  onCloseExternal,
  onUpdated,
}) => {
  const [requests, setRequests] = useState<ProfileCorrectionRequest[]>([]);
  const [currentFields, setCurrentFields] = useState<Record<string, string>>({});
  const [loading, setLoading] = useState<boolean>(true);
  const [modalOpen, setModalOpen] = useState<boolean>(false);

  // Request Form State
  const [selectedField, setSelectedField] = useState<string>(EDITABLE_PROFILE_FIELDS[0].key);
  const [requestedValue, setRequestedValue] = useState<string>("");
  const [reason, setReason] = useState<string>("");
  const [supportingDocs, setSupportingDocs] = useState<ProfileCorrectionDocument[]>([]);
  const [uploadingDoc, setUploadingDoc] = useState<boolean>(false);
  const [submitting, setSubmitting] = useState<boolean>(false);
  const [feedback, setFeedback] = useState<{ type: "success" | "error"; text: string } | null>(null);

  // Clarification Reply State (when Admin marks Additional Information Required)
  const [replyingId, setReplyingId] = useState<string | null>(null);
  const [replyNote, setReplyNote] = useState<string>("");
  const [replyDocs, setReplyDocs] = useState<ProfileCorrectionDocument[]>([]);
  const [submittingReply, setSubmittingReply] = useState<boolean>(false);

  const loadData = useCallback(async () => {
    setLoading(true);
    try {
      const res = await fetchMyProfileCorrectionRequests();
      setRequests(res.requests || []);
      setCurrentFields(res.currentFields || {});
    } catch {
      // Quietly handle if unauthenticated
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    void loadData();
  }, [loadData]);

  useEffect(() => {
    if (externalOpen) {
      setModalOpen(true);
    }
  }, [externalOpen]);

  const closeModal = () => {
    setModalOpen(false);
    onCloseExternal?.();
  };

  const selectedFieldDef =
    EDITABLE_PROFILE_FIELDS.find((f) => f.key === selectedField) || EDITABLE_PROFILE_FIELDS[0];
  const currentFieldValue = currentFields[selectedField] || "";

  const handleAttachSupportingFile = async (
    e: React.ChangeEvent<HTMLInputElement>,
    target: "new" | "reply"
  ) => {
    const file = e.target.files?.[0];
    e.target.value = "";
    if (!file) return;
    setUploadingDoc(true);
    setFeedback(null);
    try {
      const uploaded = await uploadCorrectionSupportingDoc(file);
      if (target === "new") {
        setSupportingDocs((prev) => [...prev.slice(0, 4), uploaded]);
      } else {
        setReplyDocs((prev) => [...prev.slice(0, 4), uploaded]);
      }
    } catch (err: any) {
      setFeedback({ type: "error", text: err?.message || "Document upload failed." });
    } finally {
      setUploadingDoc(false);
    }
  };

  const handleSubmitCorrection = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!requestedValue.trim() || !reason.trim()) return;
    setSubmitting(true);
    setFeedback(null);
    try {
      await submitProfileCorrectionRequest({
        fieldName: selectedField,
        requestedValue: requestedValue.trim(),
        reason: reason.trim(),
        supportingDocuments: supportingDocs,
      });
      setRequestedValue("");
      setReason("");
      setSupportingDocs([]);
      closeModal();
      setFeedback({
        type: "success",
        text: "Profile information correction request submitted. Platoon Administration will review and update your record.",
      });
      await loadData();
      await onUpdated?.();
    } catch (err: any) {
      setFeedback({ type: "error", text: err?.message || "Could not submit correction request." });
    } finally {
      setSubmitting(false);
    }
  };

  const handleSubmitReply = async (reqItem: ProfileCorrectionRequest) => {
    if (!replyNote.trim()) return;
    setSubmittingReply(true);
    setFeedback(null);
    try {
      const combinedDocs = [...(reqItem.supportingDocuments || []), ...replyDocs].slice(0, 5);
      await respondToProfileCorrectionInfoRequest(reqItem.id, replyNote.trim(), combinedDocs);
      setReplyingId(null);
      setReplyNote("");
      setReplyDocs([]);
      setFeedback({
        type: "success",
        text: `Clarification submitted for ${reqItem.requestId}. Status returned to Pending Review.`,
      });
      await loadData();
    } catch (err: any) {
      setFeedback({ type: "error", text: err?.message || "Failed to submit response." });
    } finally {
      setSubmittingReply(false);
    }
  };

  const statusTone = (status: string) => {
    switch (status) {
      case "Approved":
        return "bg-emerald-50 border-emerald-200 text-emerald-800";
      case "Rejected":
        return "bg-rose-50 border-rose-200 text-rose-800";
      case "Additional Information Required":
        return "bg-amber-50 border-amber-200 text-amber-800";
      default:
        return "bg-sky-50 border-sky-200 text-sky-800";
    }
  };

  return (
    <section className="bg-white rounded-2xl border border-slate-200 shadow-sm p-5 space-y-4">
      <div className="flex flex-wrap items-center justify-between gap-2 border-b border-slate-100 pb-3">
        <div>
          <h2 className="text-xs font-extrabold uppercase tracking-wider text-[#002147] flex items-center gap-1.5">
            <FileEdit size={14} className="text-[#C5A059]" />
            <span>Profile Information Update Requests</span>
          </h2>
          <p className="text-[11px] text-slate-500 mt-0.5">
            Verified historical and personal records are protected. Submit an Admin-reviewed correction request if any record needs updating.
          </p>
        </div>
        {canEdit && (
          <button
            type="button"
            onClick={() => setModalOpen(true)}
            className="min-h-[36px] px-3.5 py-1.5 rounded-lg bg-[#002147] hover:bg-[#00336b] text-white text-[11px] font-extrabold flex items-center gap-1.5 cursor-pointer"
          >
            <FileEdit size={12} className="text-[#C5A059]" />
            <span>REQUEST INFORMATION CORRECTION</span>
          </button>
        )}
      </div>

      {/* Cadet Number Lock Notice */}
      <div className="px-3.5 py-2.5 rounded-xl bg-slate-50 border border-slate-200 text-[11px] text-slate-700 flex items-center gap-2">
        <Lock size={13} className="text-[#C5A059] shrink-0" />
        <span>
          Cadet Number{" "}
          <strong className="font-mono text-[#002147]">{cadetNumber || "Verified"}</strong> is protected and cannot be edited directly. Submit a{" "}
          <strong>Cadet Number Correction Request</strong> above for Administrator review if a correction is needed.
        </span>
      </div>

      {feedback && (
        <div
          className={`px-3.5 py-2.5 rounded-xl border text-xs font-semibold flex items-center justify-between gap-2 ${
            feedback.type === "success"
              ? "bg-emerald-50 border-emerald-200 text-emerald-800"
              : "bg-rose-50 border-rose-200 text-rose-800"
          }`}
        >
          <span>{feedback.text}</span>
          <button type="button" onClick={() => setFeedback(null)} className="cursor-pointer">
            <X size={14} />
          </button>
        </div>
      )}

      {/* Request History List */}
      {loading ? (
        <div className="py-6 flex items-center justify-center gap-2 text-xs text-slate-500">
          <Loader2 size={14} className="animate-spin text-[#002147]" />
          <span>Loading your correction requests...</span>
        </div>
      ) : requests.length === 0 ? (
        <p className="text-xs text-slate-500 py-2">
          No correction requests submitted yet. If any detail (name spelling, parents' names, DOB, rank, batch, or contact info) is inaccurate, click{" "}
          <strong>REQUEST INFORMATION CORRECTION</strong> above.
        </p>
      ) : (
        <div className="space-y-2.5">
          {requests.map((reqItem) => (
            <div
              key={reqItem.id}
              className="p-3.5 rounded-xl bg-slate-50 border border-slate-200 text-xs space-y-2"
            >
              <div className="flex flex-wrap items-center justify-between gap-2">
                <div className="flex items-center gap-2">
                  <span className="font-mono font-bold text-[#002147]">{reqItem.requestId}</span>
                  <span className="font-bold text-slate-800">{reqItem.fieldLabel}</span>
                </div>
                <span
                  className={`px-2 py-0.5 rounded-md border text-[10px] font-bold uppercase ${statusTone(
                    reqItem.status
                  )}`}
                >
                  {reqItem.status}
                </span>
              </div>

              <div className="grid grid-cols-1 sm:grid-cols-2 gap-2 text-[11px] bg-white p-2.5 rounded-lg border border-slate-200/80">
                <div>
                  <span className="text-slate-400 block text-[10px] uppercase">Previous</span>
                  <span className="font-semibold text-slate-700">
                    {reqItem.oldValue || "Not Provided"}
                  </span>
                </div>
                <div>
                  <span className="text-slate-400 block text-[10px] uppercase">
                    {reqItem.approvedValue ? "Approved Value" : "Requested New Value"}
                  </span>
                  <span className="font-bold text-[#002147]">
                    {reqItem.approvedValue || reqItem.requestedValue}
                  </span>
                </div>
              </div>

              <p className="text-[11px] text-slate-600">
                <strong>Reason:</strong> {reqItem.reason}
              </p>

              {(reqItem.adminRemarks || reqItem.additionalInfoMessage) && (
                <p className="text-[11px] text-slate-700 bg-white border border-slate-200 rounded-lg px-2.5 py-1.5">
                  <strong>Admin Remarks:</strong>{" "}
                  {reqItem.additionalInfoMessage || reqItem.adminRemarks}
                </p>
              )}

              {reqItem.status === "Additional Information Required" && canEdit && (
                <div className="pt-1">
                  {replyingId === reqItem.id ? (
                    <div className="p-3 rounded-lg bg-amber-50 border border-amber-200 space-y-2.5">
                      <textarea
                        rows={2}
                        value={replyNote}
                        onChange={(e) => setReplyNote(e.target.value)}
                        placeholder="Provide the clarification requested by Administration..."
                        className="w-full px-3 py-2 rounded-lg border border-amber-300 bg-white text-xs outline-none"
                      />
                      <div className="flex flex-wrap items-center justify-between gap-2">
                        <label className="inline-flex items-center gap-1.5 text-[11px] font-bold text-[#002147] cursor-pointer">
                          <Upload size={12} />
                          <span>Attach Document (optional)</span>
                          <input
                            type="file"
                            accept="application/pdf,image/jpeg,image/png,image/webp"
                            onChange={(e) => void handleAttachSupportingFile(e, "reply")}
                            className="hidden"
                          />
                        </label>
                        <div className="flex items-center gap-2">
                          <button
                            type="button"
                            onClick={() => {
                              setReplyingId(null);
                              setReplyNote("");
                              setReplyDocs([]);
                            }}
                            className="px-3 py-1.5 rounded-lg border border-slate-300 bg-white text-[11px] font-bold cursor-pointer"
                          >
                            Cancel
                          </button>
                          <button
                            type="button"
                            disabled={submittingReply || !replyNote.trim()}
                            onClick={() => void handleSubmitReply(reqItem)}
                            className="px-3 py-1.5 rounded-lg bg-[#002147] text-white text-[11px] font-bold flex items-center gap-1 cursor-pointer disabled:opacity-50"
                          >
                            {submittingReply ? <Loader2 size={12} className="animate-spin" /> : <Send size={12} />}
                            <span>Submit Response</span>
                          </button>
                        </div>
                      </div>
                      {replyDocs.length > 0 && (
                        <p className="text-[10px] text-emerald-700 font-semibold">
                          Attached: {replyDocs.map((d) => d.fileName).join(", ")}
                        </p>
                      )}
                    </div>
                  ) : (
                    <button
                      type="button"
                      onClick={() => setReplyingId(reqItem.id)}
                      className="px-3 py-1.5 rounded-lg bg-amber-600 hover:bg-amber-700 text-white text-[11px] font-bold flex items-center gap-1.5 cursor-pointer"
                    >
                      <MessageSquare size={12} /> Provide Requested Details
                    </button>
                  )}
                </div>
              )}

              <div className="flex items-center justify-between text-[10px] text-slate-400 pt-0.5 font-mono">
                <span>Submitted: {new Date(reqItem.createdAt).toLocaleDateString()}</span>
                {reqItem.supportingDocuments?.length > 0 && (
                  <span className="flex items-center gap-1 text-slate-500">
                    <Paperclip size={10} /> {reqItem.supportingDocuments.length} file(s)
                  </span>
                )}
              </div>
            </div>
          ))}
        </div>
      )}

      {/* Modal: REQUEST INFORMATION CORRECTION */}
      {modalOpen && (
        <div className="fixed inset-0 z-50 bg-black/65 backdrop-blur-xs flex items-center justify-center p-4">
          <div className="bg-white rounded-2xl border border-slate-200 max-w-xl w-full p-6 space-y-4 shadow-2xl max-h-[90vh] overflow-y-auto text-slate-900">
            <div className="flex items-start justify-between gap-3 border-b border-slate-100 pb-3">
              <div>
                <h3 className="text-base font-extrabold text-[#002147]">
                  Profile Information Update Request
                </h3>
                <p className="text-xs text-slate-500 mt-0.5">
                  All changes require Administrator verification before updating central BNCC records.
                </p>
              </div>
              <button
                type="button"
                onClick={closeModal}
                className="text-slate-400 hover:text-slate-700 cursor-pointer"
              >
                <X size={18} />
              </button>
            </div>

            <form onSubmit={handleSubmitCorrection} className="space-y-4 text-xs">
              <label className="block space-y-1.5">
                <span className="font-bold text-slate-700">Field Name to Correct *</span>
                <select
                  value={selectedField}
                  onChange={(e) => {
                    setSelectedField(e.target.value);
                    setRequestedValue("");
                  }}
                  className="w-full min-h-[42px] px-3 py-2 rounded-xl border border-slate-300 bg-white font-semibold text-slate-900 outline-none focus:border-[#002147]"
                >
                  {EDITABLE_PROFILE_FIELDS.map((f) => (
                    <option key={f.key} value={f.key}>
                      {f.label} {f.isSensitive ? "(Sensitive Identity / Service Field)" : ""}
                    </option>
                  ))}
                </select>
              </label>

              {selectedFieldDef.isSensitive && (
                <div className="p-3 rounded-xl bg-amber-50 border border-amber-200 text-[11px] text-amber-900 flex items-start gap-2">
                  <AlertTriangle size={14} className="text-amber-600 shrink-0 mt-0.5" />
                  <span>
                    <strong>Sensitive Record:</strong> Updating {selectedFieldDef.label} requires strict Administrator confirmation. Supporting proof (NID, Birth Certificate, Academic Transcript, or BNCC Document) is strongly recommended.
                  </span>
                </div>
              )}

              <div className="p-3 rounded-xl bg-slate-50 border border-slate-200 space-y-1">
                <span className="text-[10px] font-bold uppercase tracking-wider text-slate-500 block">
                  Current Verified Value
                </span>
                <p className="font-bold text-slate-800">
                  {currentFieldValue || "Not Provided"}
                </p>
              </div>

              <label className="block space-y-1.5">
                <span className="font-bold text-slate-700">Requested New Information *</span>
                {selectedFieldDef.inputType === "select" ? (
                  <select
                    required
                    value={requestedValue}
                    onChange={(e) => setRequestedValue(e.target.value)}
                    className="w-full min-h-[42px] px-3 py-2 rounded-xl border border-slate-300 bg-white outline-none focus:border-[#002147]"
                  >
                    <option value="">Select corrected value...</option>
                    {(selectedFieldDef.options || []).map((opt) => (
                      <option key={opt} value={opt}>
                        {opt}
                      </option>
                    ))}
                  </select>
                ) : (
                  <input
                    required
                    type={selectedFieldDef.inputType || "text"}
                    value={requestedValue}
                    onChange={(e) => setRequestedValue(e.target.value)}
                    placeholder={selectedFieldDef.placeholder || "Enter accurate corrected value"}
                    className="w-full min-h-[42px] px-3.5 py-2.5 rounded-xl border border-slate-300 bg-white outline-none focus:border-[#002147]"
                  />
                )}
              </label>

              <label className="block space-y-1.5">
                <span className="font-bold text-slate-700">Reason for Correction *</span>
                <textarea
                  required
                  rows={3}
                  value={reason}
                  onChange={(e) => setReason(e.target.value)}
                  placeholder="Explain why this information should be updated (e.g., typo during historical import, official document mismatch)..."
                  className="w-full px-3.5 py-2.5 rounded-xl border border-slate-300 bg-white outline-none focus:border-[#002147]"
                />
              </label>

              <div className="space-y-2">
                <div className="flex items-center justify-between">
                  <span className="font-bold text-slate-700">
                    Supporting Documents (Optional · PDF/JPG/PNG/WEBP ≤ 350 KB)
                  </span>
                  <label className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg bg-slate-100 hover:bg-slate-200 text-[#002147] font-bold cursor-pointer">
                    {uploadingDoc ? <Loader2 size={13} className="animate-spin" /> : <Upload size={13} />}
                    <span>{uploadingDoc ? "Uploading..." : "Attach File"}</span>
                    <input
                      type="file"
                      disabled={uploadingDoc}
                      accept="application/pdf,image/jpeg,image/png,image/webp"
                      onChange={(e) => void handleAttachSupportingFile(e, "new")}
                      className="hidden"
                    />
                  </label>
                </div>
                {supportingDocs.length > 0 && (
                  <div className="space-y-1.5">
                    {supportingDocs.map((docItem, idx) => (
                      <div
                        key={`${docItem.fileName}_${idx}`}
                        className="flex items-center justify-between px-3 py-2 rounded-lg bg-emerald-50 border border-emerald-200 text-[11px]"
                      >
                        <span className="font-semibold text-emerald-900 truncate">
                          <CheckCircle2 size={12} className="inline mr-1 text-emerald-600" />
                          {docItem.fileName}
                        </span>
                        <button
                          type="button"
                          onClick={() =>
                            setSupportingDocs((prev) => prev.filter((_, i) => i !== idx))
                          }
                          className="text-rose-600 hover:text-rose-800 cursor-pointer"
                        >
                          <X size={13} />
                        </button>
                      </div>
                    ))}
                  </div>
                )}
              </div>

              <div className="flex justify-end gap-2 pt-2 border-t border-slate-100">
                <button
                  type="button"
                  onClick={closeModal}
                  className="min-h-[40px] px-4 py-2 rounded-xl border border-slate-300 font-bold text-slate-700 cursor-pointer"
                >
                  Cancel
                </button>
                <button
                  type="submit"
                  disabled={submitting || uploadingDoc}
                  className="min-h-[40px] px-5 py-2 rounded-xl bg-[#002147] hover:bg-[#00336b] text-white font-bold flex items-center gap-1.5 cursor-pointer disabled:opacity-50"
                >
                  {submitting ? <Loader2 size={14} className="animate-spin" /> : <Send size={14} />}
                  <span>Submit Request</span>
                </button>
              </div>
            </form>
          </div>
        </div>
      )}
    </section>
  );
};
