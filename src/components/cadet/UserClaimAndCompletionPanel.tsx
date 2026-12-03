import { useState, useEffect, useCallback, FormEvent } from "react";
import {
  Database,
  Clock,
  CheckCircle2,
  AlertTriangle,
  Search,
  Send,
  ShieldCheck,
  Edit3,
  Loader2,
  FileText,
  Sparkles,
} from "lucide-react";
import {
  checkExistingAccountCentralMatch,
  getMyClaimStatus,
  respondToClaimInfoRequest,
  submitClaimedProfileCompletionUpdates,
} from "../../services/centralCadetService";
import {
  CadetClaimRequest,
  CentralCadetRecord,
  ExistingAccountMatchResponse,
  MaskedCadetSearchResult,
} from "../../types/centralCadet";
import { CadetClaimWorkflow } from "../auth/CadetClaimWorkflow";

interface UserClaimAndCompletionPanelProps {
  userDisplayName?: string;
  userEmail?: string | null;
  showFinder?: boolean;
  onClaimApprovedOrUpdated?: () => void;
}

const NOT_PROVIDED = (
  <span className="inline-block px-2 py-0.5 rounded bg-slate-100 text-slate-500 font-mono text-[10px]">
    Not Provided
  </span>
);

export function UserClaimAndCompletionPanel({
  userDisplayName = "",
  userEmail = "",
  showFinder = true,
  onClaimApprovedOrUpdated,
}: UserClaimAndCompletionPanelProps) {
  const [loading, setLoading] = useState(true);
  const [claims, setClaims] = useState<CadetClaimRequest[]>([]);
  const [claimedRecord, setClaimedRecord] = useState<CentralCadetRecord | null>(null);
  const [showClaimFinder, setShowClaimFinder] = useState(false);
  const [existingMatchResult, setExistingMatchResult] = useState<ExistingAccountMatchResponse | null>(null);
  const [preselectedMatch, setPreselectedMatch] = useState<MaskedCadetSearchResult | null>(null);

  // Additional info response state
  const [activeRespondClaimId, setActiveRespondClaimId] = useState<string | null>(null);
  const [additionalInfoText, setAdditionalInfoText] = useState("");
  const [responding, setResponding] = useState(false);
  const [feedback, setFeedback] = useState<{ type: "success" | "error"; text: string } | null>(null);

  // Profile completion state (separate from raw imported provenance)
  const [showCompletionForm, setShowCompletionForm] = useState(false);
  const [savingCompletion, setSavingCompletion] = useState(false);
  const [completionForm, setCompletionForm] = useState({
    emailAddress: "",
    mobileNumber: "",
    guardianContact: "",
    dateOfBirth: "",
    bloodGroup: "",
    institution: "",
    departmentOrGroup: "",
    fullAddress: "",
  });

  const loadClaimState = useCallback(async () => {
    setLoading(true);
    try {
      const data = await getMyClaimStatus();
      setClaims(data.claims);
      setClaimedRecord(data.claimedRecord);
      if (data.claimedRecord) {
        setExistingMatchResult(null);
        const rec = data.claimedRecord;
        const approved = rec.userSubmittedUpdates?.approved || {};
        const pending = rec.userSubmittedUpdates?.pending || {};
        setCompletionForm({
          emailAddress: pending.emailAddress || approved.emailAddress || userEmail || "",
          mobileNumber: pending.mobileNumber || approved.mobileNumber || rec.mobileNumber || "",
          guardianContact: pending.guardianContact || approved.guardianContact || rec.guardianContact || "",
          dateOfBirth: pending.dateOfBirth || approved.dateOfBirth || rec.dateOfBirth || "",
          bloodGroup: pending.bloodGroup || approved.bloodGroup || rec.bloodGroup || "",
          institution: pending.institution || approved.institution || rec.institution || "",
          departmentOrGroup: pending.departmentOrGroup || approved.departmentOrGroup || rec.departmentOrGroup || "",
          fullAddress: pending.fullAddress || approved.fullAddress || rec.fullAddress || "",
        });
      } else if (
        !data.claims.some((c) =>
          ["PENDING_VERIFICATION", "ADDITIONAL_INFO_REQUESTED", "MANUAL_VERIFICATION"].includes(c.status)
        )
      ) {
        const matchData = await checkExistingAccountCentralMatch({
          displayName: userDisplayName,
          email: userEmail || "",
        }).catch(() => null);
        setExistingMatchResult(matchData);
      } else {
        setExistingMatchResult(null);
      }
    } catch {
      // Ignore quietly when unauthenticated
    } finally {
      setLoading(false);
    }
  }, [userDisplayName, userEmail]);

  useEffect(() => {
    void loadClaimState();
  }, [loadClaimState]);

  const handleRespondInfo = async (e: FormEvent, claimId: string) => {
    e.preventDefault();
    if (!additionalInfoText.trim()) return;
    setResponding(true);
    setFeedback(null);
    try {
      await respondToClaimInfoRequest(claimId, {
        additionalInfoResponse: additionalInfoText.trim(),
      });
      setFeedback({
        type: "success",
        text: "অতিরিক্ত যাচাইকরণ তথ্য সফলভাবে জমা হয়েছে। অ্যাডমিন পুনরায় যাচাই করবেন।",
      });
      setAdditionalInfoText("");
      setActiveRespondClaimId(null);
      await loadClaimState();
    } catch (err: any) {
      setFeedback({ type: "error", text: err?.message || "Could not submit info." });
    } finally {
      setResponding(false);
    }
  };

  const handleSaveProfileCompletion = async (e: FormEvent) => {
    e.preventDefault();
    setSavingCompletion(true);
    setFeedback(null);
    try {
      const updated = await submitClaimedProfileCompletionUpdates(completionForm);
      setClaimedRecord(updated);
      setShowCompletionForm(false);
      setFeedback({
        type: "success",
        text: "আপনার বর্তমান তথ্য সফলভাবে সংরক্ষণ ও যাচাইয়ের জন্য জমা হয়েছে (মূল ঐতিহাসিক ডেটা অপরিবর্তিত রয়েছে)।",
      });
      onClaimApprovedOrUpdated?.();
    } catch (err: any) {
      setFeedback({ type: "error", text: err?.message || "Failed to update profile." });
    } finally {
      setSavingCompletion(false);
    }
  };

  if (loading) {
    return null;
  }

  // CASE A: Claim Approved -> Display Central Historical Archive Record + Profile Completion
  if (claimedRecord) {
    const rec = claimedRecord;
    const userApproved = rec.userSubmittedUpdates?.approved || {};
    const userPending = rec.userSubmittedUpdates?.pending || {};
    const hasPendingUserUpdates = Object.keys(userPending).length > 0;

    return (
      <div className="max-w-7xl mx-auto px-4 mt-6">
        <div className="bg-white rounded-2xl border border-slate-200 shadow-sm overflow-hidden">
          <div className="bg-[#002147] px-6 py-4 flex flex-wrap items-center justify-between gap-3 text-white">
            <div className="flex items-center gap-3">
              <div className="w-10 h-10 rounded-xl bg-[#C5A059]/20 border border-[#C5A059]/40 flex items-center justify-center text-[#C5A059]">
                <Database size={18} />
              </div>
              <div>
                <h2 className="text-sm font-extrabold flex items-center gap-2">
                  Central Cadet Archive Record &amp; Profile Completion
                  <span className="px-2 py-0.5 rounded bg-emerald-500/20 text-emerald-300 border border-emerald-400/30 text-[10px] font-mono">
                    VERIFIED CLAIM
                  </span>
                </h2>
                <p className="text-[11px] text-slate-300 font-mono">
                  Record ID: {rec.internalRecordId} · Official Cadet No: {rec.officialCadetNumber || rec.cadetNumber} (READ ONLY)
                  {rec.linkedProfileCadetNumber &&
                    rec.linkedProfileCadetNumber !== (rec.officialCadetNumber || rec.cadetNumber) &&
                    ` · Current Profile No: ${rec.linkedProfileCadetNumber}`}{" "}
                  · Source: {rec.dataSource} ({rec.importBatchId})
                </p>
              </div>
            </div>
            <button
              type="button"
              onClick={() => setShowCompletionForm((v) => !v)}
              className="px-3.5 py-2 rounded-xl bg-[#C5A059] hover:bg-[#d4b068] text-[#002147] text-xs font-extrabold flex items-center gap-1.5 cursor-pointer"
            >
              <Edit3 size={14} />
              <span>{showCompletionForm ? "Cancel Edit" : "Update / Complete My Current Info"}</span>
            </button>
          </div>

          {feedback && (
            <div
              className={`mx-6 mt-4 p-3 rounded-xl border text-xs font-semibold ${
                feedback.type === "success"
                  ? "bg-emerald-50 border-emerald-200 text-emerald-900"
                  : "bg-rose-50 border-rose-200 text-rose-900"
              }`}
            >
              {feedback.text}
            </div>
          )}

          {hasPendingUserUpdates && (
            <div className="mx-6 mt-4 p-3 rounded-xl bg-amber-50 border border-amber-200 text-xs text-amber-950 flex items-center gap-2">
              <Clock size={15} className="text-amber-700 shrink-0" />
              <span>
                আপনার জমা দেওয়া সাম্প্রতিক প্রোফাইল আপডেট ({Object.keys(userPending).join(", ")}) অ্যাডমিন অনুমোদনের অপেক্ষায় রয়েছে। মূল সংরক্ষিত রেকর্ড অপরিবর্তিত রাখা হয়েছে।
              </span>
            </div>
          )}

          {showCompletionForm ? (
            <form onSubmit={handleSaveProfileCompletion} className="p-6 space-y-4 bg-slate-50">
              <div className="flex items-start gap-2 text-xs text-slate-600">
                <Sparkles size={15} className="text-[#C5A059] shrink-0 mt-0.5" />
                <span>
                  এখানে আপনার বর্তমান Gmail, মোবাইল, ঠিকানা বা শিক্ষাপ্রতিষ্ঠানের তথ্য সম্পূর্ণ/হালনাগাদ করুন। মূল ঐতিহাসিক ডেটাবেজ প্রমাণ হিসেবে সংরক্ষিত থাকবে।
                </span>
              </div>
              <div className="grid sm:grid-cols-2 lg:grid-cols-4 gap-3 text-xs">
                <div>
                  <label className="block text-[11px] font-bold text-slate-700 mb-1">Current Contact Email</label>
                  <input
                    type="email"
                    value={completionForm.emailAddress}
                    onChange={(e) => setCompletionForm((p) => ({ ...p, emailAddress: e.target.value }))}
                    className="w-full px-3 py-2 rounded-xl border border-slate-300 bg-white outline-none focus:border-[#002147]"
                  />
                </div>
                <div>
                  <label className="block text-[11px] font-bold text-slate-700 mb-1">Current Mobile</label>
                  <input
                    type="text"
                    value={completionForm.mobileNumber}
                    onChange={(e) => setCompletionForm((p) => ({ ...p, mobileNumber: e.target.value }))}
                    className="w-full px-3 py-2 rounded-xl border border-slate-300 bg-white outline-none focus:border-[#002147]"
                  />
                </div>
                <div>
                  <label className="block text-[11px] font-bold text-slate-700 mb-1">Emergency / Guardian Contact</label>
                  <input
                    type="text"
                    value={completionForm.guardianContact}
                    onChange={(e) => setCompletionForm((p) => ({ ...p, guardianContact: e.target.value }))}
                    className="w-full px-3 py-2 rounded-xl border border-slate-300 bg-white outline-none focus:border-[#002147]"
                  />
                </div>
                <div>
                  <label className="block text-[11px] font-bold text-slate-700 mb-1">Blood Group</label>
                  <input
                    type="text"
                    value={completionForm.bloodGroup}
                    onChange={(e) => setCompletionForm((p) => ({ ...p, bloodGroup: e.target.value }))}
                    placeholder="e.g. O+"
                    className="w-full px-3 py-2 rounded-xl border border-slate-300 bg-white outline-none focus:border-[#002147]"
                  />
                </div>
                <div>
                  <label className="block text-[11px] font-bold text-slate-700 mb-1">Date of Birth</label>
                  <input
                    type="text"
                    value={completionForm.dateOfBirth}
                    onChange={(e) => setCompletionForm((p) => ({ ...p, dateOfBirth: e.target.value }))}
                    placeholder="DD/MM/YYYY"
                    className="w-full px-3 py-2 rounded-xl border border-slate-300 bg-white outline-none focus:border-[#002147]"
                  />
                </div>
                <div>
                  <label className="block text-[11px] font-bold text-slate-700 mb-1">Current Institution</label>
                  <input
                    type="text"
                    value={completionForm.institution}
                    onChange={(e) => setCompletionForm((p) => ({ ...p, institution: e.target.value }))}
                    className="w-full px-3 py-2 rounded-xl border border-slate-300 bg-white outline-none focus:border-[#002147]"
                  />
                </div>
                <div>
                  <label className="block text-[11px] font-bold text-slate-700 mb-1">Department / Group</label>
                  <input
                    type="text"
                    value={completionForm.departmentOrGroup}
                    onChange={(e) => setCompletionForm((p) => ({ ...p, departmentOrGroup: e.target.value }))}
                    className="w-full px-3 py-2 rounded-xl border border-slate-300 bg-white outline-none focus:border-[#002147]"
                  />
                </div>
                <div>
                  <label className="block text-[11px] font-bold text-slate-700 mb-1">Current Address</label>
                  <input
                    type="text"
                    value={completionForm.fullAddress}
                    onChange={(e) => setCompletionForm((p) => ({ ...p, fullAddress: e.target.value }))}
                    className="w-full px-3 py-2 rounded-xl border border-slate-300 bg-white outline-none focus:border-[#002147]"
                  />
                </div>
              </div>
              <div className="flex justify-end gap-2">
                <button
                  type="button"
                  onClick={() => setShowCompletionForm(false)}
                  className="px-4 py-2 rounded-xl bg-white border border-slate-300 text-slate-700 text-xs font-bold cursor-pointer"
                >
                  Cancel
                </button>
                <button
                  type="submit"
                  disabled={savingCompletion}
                  className="px-5 py-2 rounded-xl bg-[#002147] text-white text-xs font-bold flex items-center gap-2 cursor-pointer disabled:opacity-60"
                >
                  {savingCompletion && <Loader2 size={14} className="animate-spin" />}
                  <span>Save Profile Completion</span>
                </button>
              </div>
            </form>
          ) : (
            <div className="p-6 grid sm:grid-cols-2 lg:grid-cols-4 gap-4 text-xs">
              <div>
                <p className="text-[10px] font-bold uppercase text-slate-400">Login Gmail (Active)</p>
                <p className="font-semibold text-[#002147] mt-0.5">{userEmail || NOT_PROVIDED}</p>
              </div>
              <div>
                <p className="text-[10px] font-bold uppercase text-slate-400">Historical Dataset Email</p>
                <p className="font-semibold text-slate-800 mt-0.5">{rec.emailAddress || NOT_PROVIDED}</p>
              </div>
              <div>
                <p className="text-[10px] font-bold uppercase text-slate-400">Mobile (Historical / Current)</p>
                <p className="font-semibold text-slate-800 mt-0.5">
                  {userApproved.mobileNumber || rec.mobileNumber || NOT_PROVIDED}
                </p>
              </div>
              <div>
                <p className="text-[10px] font-bold uppercase text-slate-400">Date of Birth</p>
                <p className="font-semibold text-slate-800 mt-0.5">
                  {userApproved.dateOfBirth || rec.dateOfBirth || NOT_PROVIDED}
                </p>
              </div>
              <div>
                <p className="text-[10px] font-bold uppercase text-slate-400">Blood Group</p>
                <p className="font-semibold text-slate-800 mt-0.5">
                  {userApproved.bloodGroup || rec.bloodGroup || NOT_PROVIDED}
                </p>
              </div>
              <div>
                <p className="text-[10px] font-bold uppercase text-slate-400">Father&apos;s Name</p>
                <p className="font-semibold text-slate-800 mt-0.5">{rec.fatherName || NOT_PROVIDED}</p>
              </div>
              <div>
                <p className="text-[10px] font-bold uppercase text-slate-400">Mother&apos;s Name</p>
                <p className="font-semibold text-slate-800 mt-0.5">{rec.motherName || NOT_PROVIDED}</p>
              </div>
              <div>
                <p className="text-[10px] font-bold uppercase text-slate-400">Batch &amp; Ex-Cadet No.</p>
                <p className="font-semibold text-slate-800 mt-0.5">
                  {rec.batch || "N/A"}
                  {rec.exCadetNumber ? ` • Ex: ${rec.exCadetNumber}` : ""}
                </p>
              </div>
              <div className="sm:col-span-2">
                <p className="text-[10px] font-bold uppercase text-slate-400">Address / Location</p>
                <p className="font-semibold text-slate-800 mt-0.5">
                  {userApproved.fullAddress || rec.fullAddress || NOT_PROVIDED}
                </p>
              </div>
              <div className="sm:col-span-2">
                <p className="text-[10px] font-bold uppercase text-slate-400">Preserved Notes &amp; Certificates</p>
                <p className="font-semibold text-slate-800 mt-0.5">
                  {rec.additionalNotes || rec.certificateInfo || NOT_PROVIDED}
                </p>
              </div>
              {rec.sourceFiles && rec.sourceFiles.length > 0 && (
                <div className="sm:col-span-4 pt-2 border-t border-slate-100 flex flex-wrap items-center gap-1.5">
                  <span className="text-[10px] font-bold uppercase text-slate-400 flex items-center gap-1 mr-1">
                    <FileText size={12} /> Archive Source Files:
                  </span>
                  {rec.sourceFiles.map((f) => (
                    <span key={f} className="px-2 py-0.5 rounded bg-slate-100 text-slate-600 font-mono text-[10px]">
                      {f}
                    </span>
                  ))}
                </div>
              )}
            </div>
          )}
        </div>
      </div>
    );
  }

  if (claims.length === 0 && !showFinder) {
    return null;
  }

  // CASE B: Standard User with Pending / Reviewable Claims OR Claim Finder Prompt
  return (
    <div className="max-w-7xl mx-auto px-4 pt-5 space-y-4">
      {feedback && (
        <div
          className={`p-3.5 rounded-xl border text-xs font-semibold ${
            feedback.type === "success"
              ? "bg-emerald-50 border-emerald-200 text-emerald-900"
              : "bg-rose-50 border-rose-200 text-rose-900"
          }`}
        >
          {feedback.text}
        </div>
      )}

      {claims.length > 0 && (
        <div className="bg-white rounded-2xl border border-amber-200 shadow-sm p-5 space-y-3">
          <div className="flex items-center justify-between gap-2">
            <h3 className="text-sm font-extrabold text-[#002147] flex items-center gap-2">
              <ShieldCheck size={17} className="text-[#C5A059]" />
              Cadet Record Claim &amp; Verification Status
            </h3>
            <span className="text-[11px] font-mono text-slate-500">
              {claims.length} Claim{claims.length > 1 ? "s" : ""}
            </span>
          </div>

          <div className="space-y-3">
            {claims.map((claim) => {
              const badgeColor =
                claim.status === "APPROVED"
                  ? "bg-emerald-100 text-emerald-800 border-emerald-200"
                  : claim.status === "REJECTED"
                  ? "bg-rose-100 text-rose-800 border-rose-200"
                  : claim.status === "ADDITIONAL_INFO_REQUESTED"
                  ? "bg-sky-100 text-sky-900 border-sky-200"
                  : "bg-amber-100 text-amber-900 border-amber-200";
              return (
                <div key={claim.id} className="p-4 rounded-xl bg-slate-50 border border-slate-200 space-y-2.5 text-xs">
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <div>
                      <p className="font-extrabold text-[#002147]">
                        Cadet No. {claim.cadetNumber} — {claim.targetFullName}
                      </p>
                      <p className="text-[11px] text-slate-500 font-mono">
                        Claim ID: {claim.id} • Submitted: {new Date(claim.submittedAt).toLocaleString()}
                      </p>
                    </div>
                    <span className={`px-2.5 py-1 rounded-lg border text-[11px] font-bold uppercase ${badgeColor}`}>
                      {claim.status}
                    </span>
                  </div>

                  {claim.infoRequestMessage && (
                    <div className="p-3 rounded-xl bg-sky-50 border border-sky-200 text-sky-950 space-y-2">
                      <p className="font-bold flex items-center gap-1.5">
                        <AlertTriangle size={14} className="text-sky-700" />
                        Admin Requested Additional Verification Details:
                      </p>
                      <p>{claim.infoRequestMessage}</p>

                      {claim.status === "ADDITIONAL_INFO_REQUESTED" && (
                        activeRespondClaimId === claim.id ? (
                          <form onSubmit={(e) => handleRespondInfo(e, claim.id)} className="space-y-2 pt-1">
                            <textarea
                              required
                              rows={2}
                              value={additionalInfoText}
                              onChange={(e) => setAdditionalInfoText(e.target.value)}
                              placeholder="Enter the requested details (e.g. Father's name, batch, camp attended, or ID note)..."
                              className="w-full px-3 py-2 rounded-xl border border-sky-300 bg-white text-xs outline-none"
                            />
                            <div className="flex gap-2">
                              <button
                                type="submit"
                                disabled={responding}
                                className="px-3.5 py-1.5 rounded-lg bg-[#002147] text-white font-bold inline-flex items-center gap-1.5 cursor-pointer"
                              >
                                {responding ? <Loader2 size={13} className="animate-spin" /> : <Send size={13} />}
                                Submit Verification Info
                              </button>
                              <button
                                type="button"
                                onClick={() => setActiveRespondClaimId(null)}
                                className="px-3 py-1.5 rounded-lg bg-white border border-slate-300 text-slate-700 font-bold cursor-pointer"
                              >
                                Cancel
                              </button>
                            </div>
                          </form>
                        ) : (
                          <button
                            type="button"
                            onClick={() => setActiveRespondClaimId(claim.id)}
                            className="px-3 py-1.5 rounded-lg bg-[#002147] text-white font-bold inline-flex items-center gap-1.5 cursor-pointer"
                          >
                            <Send size={13} /> Respond to Admin Request
                          </button>
                        )
                      )}
                    </div>
                  )}

                  {claim.adminNotes && (
                    <p className="text-[11px] text-slate-700 bg-white p-2.5 rounded-lg border border-slate-200">
                      <strong>Admin Note:</strong> {claim.adminNotes}
                    </p>
                  )}

                  {claim.status === "PENDING_VERIFICATION" || claim.status === "MANUAL_VERIFICATION" ? (
                    <p className="text-[11px] text-slate-600 flex items-center gap-1.5">
                      <CheckCircle2 size={13} className="text-[#C5A059]" />
                      <span>
                        আপনার ক্লেইম যাচাইয়ের অপেক্ষায় রয়েছে। অনুমোদন না হওয়া পর্যন্ত সংরক্ষিত প্রাইভেট ক্যাডেট তথ্য সুরক্ষিত থাকবে।
                      </span>
                    </p>
                  ) : null}
                </div>
              );
            })}
          </div>
        </div>
      )}

      {/* Existing Account Automatic Match Suggestions (Masked, Never Auto-Linked) */}
      {showFinder &&
        existingMatchResult &&
        existingMatchResult.matches.length > 0 &&
        !claims.some((c) => ["PENDING_VERIFICATION", "ADDITIONAL_INFO_REQUESTED", "MANUAL_VERIFICATION"].includes(c.status)) && (
          <div className="bg-white rounded-2xl border border-[#C5A059]/60 shadow-sm p-5 space-y-3">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <div>
                <h3 className="text-sm font-extrabold text-[#002147] flex items-center gap-2">
                  <Sparkles size={16} className="text-[#C5A059]" />
                  <span>Possible Historical Cadet Match Found for Your Account</span>
                </h3>
                <p className="text-xs text-slate-600 mt-0.5">
                  We matched your account name/email against unclaimed Central Cadet Database records. For security, no record is ever auto-linked or reveals private data until you verify your identity and an Administrator approves.
                </p>
              </div>
              <span className="px-2.5 py-1 rounded-lg bg-amber-50 border border-amber-200 text-[10px] font-bold uppercase text-amber-900">
                Requires Identity Verification
              </span>
            </div>

            {existingMatchResult.ambiguousMultiple && (
              <div className="p-3 rounded-xl bg-amber-50 border border-amber-300 text-xs text-amber-950 flex items-start gap-2">
                <AlertTriangle size={15} className="text-amber-700 shrink-0 mt-0.5" />
                <span>
                  Multiple historical cadet records share a similar name. Select the matching batch/cadet number below and submit additional verification details for manual Admin approval.
                </span>
              </div>
            )}

            <div className="grid sm:grid-cols-2 gap-3">
              {existingMatchResult.matches.map((m) => (
                <div
                  key={m.internalRecordId}
                  className="p-3.5 rounded-xl bg-slate-50 border border-slate-200 flex flex-col justify-between gap-2.5 text-xs"
                >
                  <div className="space-y-1">
                    <div className="flex items-center justify-between gap-2">
                      <span className="font-extrabold text-[#002147]">{m.fullName}</span>
                      <span className="px-2 py-0.5 rounded bg-slate-200 text-slate-700 font-mono text-[10px]">
                        {m.claimStatus}
                      </span>
                    </div>
                    <p className="font-mono font-bold text-[#002147]">
                      Cadet No: {m.cadetNumber}
                      {m.exCadetNumber ? ` · Ex: ${m.exCadetNumber}` : ""}
                    </p>
                    <p className="text-[11px] text-slate-600">
                      {[m.batch, m.wing, m.rank, m.currentOrFormerStatus].filter(Boolean).join(" · ") || "Central Archive Record"}
                    </p>
                    {m.maskedEmailHint && (
                      <p className="text-[10px] font-mono text-slate-500">
                        Email Hint: {m.maskedEmailHint}
                      </p>
                    )}
                    <p className="text-[10px] font-semibold text-emerald-700">
                      Match Basis: {m.matchReason}
                    </p>
                  </div>
                  <button
                    type="button"
                    onClick={() => {
                      setPreselectedMatch(m);
                      setShowClaimFinder(true);
                    }}
                    className="w-full py-2 rounded-lg bg-[#002147] hover:bg-[#003366] text-white font-bold text-[11px] cursor-pointer"
                  >
                    Verify &amp; Claim This Record
                  </button>
                </div>
              ))}
            </div>
          </div>
        )}

      {/* Allow Standard Users who haven't claimed yet (or rejected) to search & claim */}
      {showFinder &&
        !claims.some((c) => ["PENDING_VERIFICATION", "ADDITIONAL_INFO_REQUESTED", "MANUAL_VERIFICATION"].includes(c.status)) && (
        <div className="bg-white rounded-2xl border border-slate-200 shadow-sm p-5 space-y-4">
          <div className="flex flex-wrap items-center justify-between gap-3">
            <div>
              <h3 className="text-sm font-extrabold text-[#002147] flex items-center gap-2">
                <Database size={16} className="text-[#C5A059]" />
                Are You a Current or Former Cox&apos;s Bazar City College BNCC Cadet?
              </h3>
              <p className="text-xs text-slate-600 mt-0.5">
                কেন্দ্রীয় ডেটাবেজে (২০২৩, ২০২৪ ও ২০২৫ ব্যাচ) আপনার পূর্বের ক্যাডেট রেকর্ড খুঁজে আপনার অ্যাকাউন্টের সাথে সংযুক্ত করুন।
              </p>
            </div>
            <button
              type="button"
              onClick={() => {
                setShowClaimFinder((v) => {
                  if (v) setPreselectedMatch(null);
                  return !v;
                });
              }}
              className="px-4 py-2.5 rounded-xl bg-[#002147] hover:bg-[#003366] text-white text-xs font-bold flex items-center gap-2 cursor-pointer"
            >
              <Search size={14} className="text-[#C5A059]" />
              <span>{showClaimFinder ? "Close Search" : "Find & Claim My Cadet Record"}</span>
            </button>
          </div>

          {showClaimFinder && (
            <CadetClaimWorkflow
              claimType="existing_cadet"
              isAuthenticated={true}
              userDisplayName={userDisplayName}
              userEmail={userEmail}
              initialSelectedRecord={preselectedMatch}
              onClaimSubmitted={() => {
                setShowClaimFinder(false);
                setPreselectedMatch(null);
                void loadClaimState();
              }}
            />
          )}
        </div>
      )}
    </div>
  );
}
