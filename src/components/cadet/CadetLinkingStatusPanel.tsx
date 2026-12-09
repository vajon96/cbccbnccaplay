import React, { useState } from "react";
import {
  Clock,
  AlertTriangle,
  ShieldCheck,
  XCircle,
  Send,
  Loader2,
  CheckCircle2,
  Lock,
} from "lucide-react";
import { submitCadetLinkingClarification } from "../../services/cadetLinkingService";
import type { AccountLinkingStatus } from "../../types/cadetProfile";

interface CadetLinkingStatusPanelProps {
  linkingStatus?: AccountLinkingStatus | string;
  linkingRemarks?: string;
  requestedCadetNumber?: string | null;
  additionalInfoResponse?: string;
  initialFatherName?: string;
  initialMotherName?: string;
  initialDob?: string;
  initialPhone?: string;
  initialInstitution?: string;
  onSubmitted?: () => void | Promise<void>;
}

export const CadetLinkingStatusPanel: React.FC<CadetLinkingStatusPanelProps> = ({
  linkingStatus = "Unlinked",
  linkingRemarks = "",
  requestedCadetNumber = null,
  additionalInfoResponse = "",
  initialFatherName = "",
  initialMotherName = "",
  initialDob = "",
  initialPhone = "",
  initialInstitution = "",
  onSubmitted,
}) => {
  const [fatherName, setFatherName] = useState(initialFatherName);
  const [motherName, setMotherName] = useState(initialMotherName);
  const [dob, setDob] = useState(initialDob);
  const [phone, setPhone] = useState(initialPhone);
  const [institution, setInstitution] = useState(initialInstitution);
  const [responseNote, setResponseNote] = useState(additionalInfoResponse || "");
  const [submitting, setSubmitting] = useState(false);
  const [feedback, setFeedback] = useState<{ type: "success" | "error"; text: string } | null>(null);

  if (linkingStatus === "Linked") return null;

  const isInfoRequested = linkingStatus === "Additional Information Required";
  const isRejected = linkingStatus === "Rejected";
  const isUnderReview = linkingStatus === "Under Review";

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!responseNote.trim()) return;
    setSubmitting(true);
    setFeedback(null);
    try {
      await submitCadetLinkingClarification({
        additionalInfoResponse: responseNote.trim(),
        fatherName: fatherName.trim(),
        motherName: motherName.trim(),
        dob: dob.trim(),
        phone: phone.trim(),
        institution: institution.trim(),
      });
      setFeedback({
        type: "success",
        text: "Clarifying details sent to Platoon Administration. Your verification status is now Under Review.",
      });
      await onSubmitted?.();
    } catch (err: any) {
      setFeedback({
        type: "error",
        text: err?.message || "Could not send verification details.",
      });
    } finally {
      setSubmitting(false);
    }
  };

  const bannerTone = isInfoRequested
    ? "bg-amber-50 border-amber-300 text-amber-950"
    : isRejected
    ? "bg-rose-50 border-rose-300 text-rose-950"
    : isUnderReview
    ? "bg-sky-50 border-sky-200 text-sky-950"
    : "bg-white border-slate-200 text-slate-900";

  return (
    <div className="max-w-6xl mx-auto px-4 sm:px-6 pt-6">
      <div className={`rounded-2xl border p-5 sm:p-6 shadow-sm space-y-4 ${bannerTone}`}>
        <div className="flex flex-col sm:flex-row sm:items-start justify-between gap-4">
          <div className="flex items-start gap-3">
            <div className="w-10 h-10 rounded-xl bg-[#002147] text-[#C5A059] flex items-center justify-center shrink-0 mt-0.5">
              {isRejected ? (
                <XCircle size={20} className="text-rose-400" />
              ) : isInfoRequested ? (
                <AlertTriangle size={20} className="text-amber-300" />
              ) : isUnderReview ? (
                <ShieldCheck size={20} className="text-sky-300" />
              ) : (
                <Clock size={20} />
              )}
            </div>
            <div className="space-y-1">
              <div className="flex flex-wrap items-center gap-2">
                <h2 className="text-sm sm:text-base font-extrabold text-[#002147]">
                  Cadet Verification &amp; Historical Record Linking Status
                </h2>
                <span className="px-2.5 py-0.5 rounded-md bg-[#002147] text-[#C5A059] text-[11px] font-bold uppercase tracking-wider">
                  {linkingStatus}
                </span>
              </div>
              <p className="text-xs leading-relaxed opacity-90">
                {isInfoRequested
                  ? "Platoon Administration requested additional identity details before linking your historical BNCC Cadet Record."
                  : isRejected
                  ? "Your Cadet verification request could not be matched to a historical record yet. Please review the Administrator remarks below."
                  : isUnderReview
                  ? "Your submitted details are currently under Administrator review for matching with official Cox's Bazar City College BNCC archives."
                  : "Your Cadet account has been created. An authorized Administrator will verify your details and link your official BNCC Cadet Record & Cadet Number shortly."}
              </p>
              {requestedCadetNumber && (
                <p className="text-xs font-semibold bg-white/90 border border-sky-200 text-[#002147] rounded-xl px-3.5 py-2 mt-2 inline-flex flex-wrap items-center gap-2">
                  <span>Submitted Cadet No.:</span>
                  <span className="font-mono font-extrabold">{requestedCadetNumber}</span>
                  <span className="text-[11px] font-normal text-slate-600">
                    (Pending Admin verification against Central Cadet Database)
                  </span>
                </p>
              )}
              {linkingRemarks && (
                <p className="text-xs font-semibold bg-white/80 border border-black/10 rounded-xl px-3.5 py-2.5 mt-2">
                  Admin Remarks: {linkingRemarks}
                </p>
              )}
            </div>
          </div>

          <div className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-xl bg-slate-100 border border-slate-200 text-[11px] font-bold text-slate-700 shrink-0 self-start">
            <Lock size={12} className="text-[#002147]" />
            <span>Admin-Controlled Linking</span>
          </div>
        </div>

        {feedback && (
          <div
            className={`px-4 py-3 rounded-xl border text-xs font-bold flex items-center gap-2 ${
              feedback.type === "success"
                ? "bg-emerald-50 border-emerald-200 text-emerald-800"
                : "bg-rose-50 border-rose-200 text-rose-800"
            }`}
          >
            <CheckCircle2 size={14} />
            <span>{feedback.text}</span>
          </div>
        )}

        {isInfoRequested && (
          <form
            onSubmit={handleSubmit}
            className="p-4 rounded-xl bg-white border border-amber-200 space-y-3 text-xs text-slate-900"
          >
            <p className="font-extrabold text-[#002147]">
              Submit Requested Verification Information
            </p>
            <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-3">
              <label className="space-y-1">
                <span className="font-bold text-slate-700">Father's Name</span>
                <input
                  type="text"
                  value={fatherName}
                  onChange={(e) => setFatherName(e.target.value)}
                  placeholder="Father's full name"
                  className="w-full px-3 py-2 rounded-lg border border-slate-300"
                />
              </label>
              <label className="space-y-1">
                <span className="font-bold text-slate-700">Mother's Name</span>
                <input
                  type="text"
                  value={motherName}
                  onChange={(e) => setMotherName(e.target.value)}
                  placeholder="Mother's full name"
                  className="w-full px-3 py-2 rounded-lg border border-slate-300"
                />
              </label>
              <label className="space-y-1">
                <span className="font-bold text-slate-700">Date of Birth</span>
                <input
                  type="date"
                  value={dob}
                  onChange={(e) => setDob(e.target.value)}
                  className="w-full px-3 py-2 rounded-lg border border-slate-300"
                />
              </label>
              <label className="space-y-1">
                <span className="font-bold text-slate-700">Mobile Number</span>
                <input
                  type="text"
                  value={phone}
                  onChange={(e) => setPhone(e.target.value)}
                  placeholder="01XXXXXXXXX"
                  className="w-full px-3 py-2 rounded-lg border border-slate-300"
                />
              </label>
              <label className="space-y-1 sm:col-span-2">
                <span className="font-bold text-slate-700">Educational Institution</span>
                <input
                  type="text"
                  value={institution}
                  onChange={(e) => setInstitution(e.target.value)}
                  placeholder="Cox's Bazar City College"
                  className="w-full px-3 py-2 rounded-lg border border-slate-300"
                />
              </label>
            </div>
            <label className="block space-y-1">
              <span className="font-bold text-slate-700">
                Verification Clarification / Service Batch Notes *
              </span>
              <textarea
                required
                rows={3}
                value={responseNote}
                onChange={(e) => setResponseNote(e.target.value)}
                placeholder="Mention your BNCC joining batch, Wing (Army/Navy/Air), camp details, or clarification requested by Administration..."
                className="w-full px-3 py-2 rounded-lg border border-slate-300"
              />
            </label>
            <div className="flex justify-end">
              <button
                type="submit"
                disabled={submitting || !responseNote.trim()}
                className="min-h-[40px] px-5 py-2 rounded-xl bg-[#002147] hover:bg-[#00336b] text-white font-bold flex items-center gap-1.5 cursor-pointer disabled:opacity-50"
              >
                {submitting ? <Loader2 size={14} className="animate-spin" /> : <Send size={14} />}
                <span>Submit to Administration</span>
              </button>
            </div>
          </form>
        )}
      </div>
    </div>
  );
};
