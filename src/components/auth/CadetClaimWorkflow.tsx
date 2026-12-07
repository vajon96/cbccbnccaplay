import { useState, useEffect, FormEvent } from "react";
import {
  Search,
  ShieldCheck,
  AlertTriangle,
  CheckCircle2,
  UserCheck,
  Loader2,
  Mail,
  Info,
  Clock,
  Camera,
  Database,
  RefreshCw,
} from "lucide-react";
import { loadLocalCadetStore } from "../../services/cadetLocalStore";
import {
  searchCentralCadetsMasked,
  submitCadetRecordClaim,
  uploadClaimVerificationPhoto,
} from "../../services/centralCadetService";
import {
  CadetClaimRequest,
  ClaimVerificationDetails,
  MaskedCadetSearchResult,
} from "../../types/centralCadet";
import { resolveMediaUrl } from "../../lib/api";
import { ProfilePhotoCropModal } from "../cadet/ProfilePhotoCropModal";

interface CadetClaimWorkflowProps {
  claimType: "existing_cadet" | "ex_cadet";
  isAuthenticated: boolean;
  userDisplayName?: string;
  userEmail?: string | null;
  lang?: "bn" | "en";
  initialSelectedRecord?: MaskedCadetSearchResult | null;
  onRequireAuthFirst?: (selectedRecord: MaskedCadetSearchResult, verification: ClaimVerificationDetails) => void;
  onClaimSubmitted?: (claim: CadetClaimRequest) => void;
}

export function CadetClaimWorkflow({
  claimType,
  isAuthenticated,
  userDisplayName = "",
  userEmail = "",
  lang = "bn",
  initialSelectedRecord = null,
  onRequireAuthFirst,
  onClaimSubmitted,
}: CadetClaimWorkflowProps) {
  const [searchBy, setSearchBy] = useState<"cadet_number" | "full_name" | "ex_cadet_number">("cadet_number");
  const [queryText, setQueryText] = useState("");
  const [batchFilter, setBatchFilter] = useState("");
  const [searching, setSearching] = useState(false);
  const [searchError, setSearchError] = useState("");
  const [results, setResults] = useState<MaskedCadetSearchResult[] | null>(
    initialSelectedRecord ? [initialSelectedRecord] : null
  );
  const [ambiguousMultiple, setAmbiguousMultiple] = useState(false);
  const [selectedRecord, setSelectedRecord] = useState<MaskedCadetSearchResult | null>(
    initialSelectedRecord
  );
  const [searchSource, setSearchSource] = useState<"local_store" | "live_api">("local_store");
  const [lastSyncedAt, setLastSyncedAt] = useState<string | null>(null);
  const [localRecordCount, setLocalRecordCount] = useState<number | null>(null);
  const [isOutdated, setIsOutdated] = useState(false);

  useEffect(() => {
    void loadLocalCadetStore(false)
      .then((store) => {
        setLastSyncedAt(store.metadata.lastSyncedAt);
        setLocalRecordCount(store.metadata.recordCount ?? store.records.length);
        setIsOutdated(store.isOutdated);
      })
      .catch(() => {});
  }, []);

  useEffect(() => {
    if (initialSelectedRecord) {
      setSelectedRecord(initialSelectedRecord);
      setResults([initialSelectedRecord]);
    }
  }, [initialSelectedRecord]);

  // Verification details submitted by claimant
  const [submittedFullName, setSubmittedFullName] = useState(userDisplayName || "");
  const [fatherName, setFatherName] = useState("");
  const [motherName, setMotherName] = useState("");
  const [dateOfBirth, setDateOfBirth] = useState("");
  const [batchInput, setBatchInput] = useState("");
  const [exCadetNoInput, setExCadetNoInput] = useState("");
  const [mobileHint, setMobileHint] = useState("");
  const [verificationNote, setVerificationNote] = useState("");
  const [submittedPhotoUrl, setSubmittedPhotoUrl] = useState("");
  const [submittedPhotoRef, setSubmittedPhotoRef] = useState("");
  const [submittedPhotoFileName, setSubmittedPhotoFileName] = useState("");
  const [showClaimPhotoModal, setShowClaimPhotoModal] = useState(false);

  const [submitting, setSubmitting] = useState(false);
  const [submitError, setSubmitError] = useState("");
  const [submittedClaim, setSubmittedClaim] = useState<CadetClaimRequest | null>(null);

  const executeSearch = async (preferLive = false) => {
    const cleanQ = queryText.trim();
    const cleanBatch = batchFilter.trim();

    if (preferLive && !cleanQ && !cleanBatch) {
      setSearching(true);
      setSearchError("");
      try {
        const refreshed = await loadLocalCadetStore(true);
        setLastSyncedAt(refreshed.metadata.lastSyncedAt);
        setLocalRecordCount(refreshed.metadata.recordCount ?? refreshed.records.length);
        setIsOutdated(refreshed.isOutdated);
      } catch (err: any) {
        setSearchError(err?.message || "Refresh failed.");
      } finally {
        setSearching(false);
      }
      return;
    }

    if (cleanQ.length < 2 && cleanBatch.length < 2) {
      setSearchError(
        lang === "bn"
          ? "কমপক্ষে ২ অক্ষরের Cadet Number, পূর্ণ নাম বা ব্যাচ (যেমন 2026) লিখুন।"
          : "Enter at least 2 characters (Cadet Number, Full Name, or Batch such as 2026)."
      );
      return;
    }
    setSearching(true);
    setSearchError("");
    setSelectedRecord(null);
    setSubmittedClaim(null);
    try {
      const res = await searchCentralCadetsMasked({
        query: cleanQ,
        searchBy,
        batch: cleanBatch || undefined,
        accountType: claimType,
        preferLive,
      });
      setResults(res.results);
      setAmbiguousMultiple(res.ambiguousMultiple);
      if (res.source) setSearchSource(res.source);
      if (res.lastSyncedAt) setLastSyncedAt(res.lastSyncedAt);
      if (typeof res.isOutdated === "boolean") setIsOutdated(res.isOutdated);
      if (res.results.length === 1) {
        setSelectedRecord(res.results[0]);
      }
    } catch (err: any) {
      setSearchError(err?.message || "Search failed.");
    } finally {
      setSearching(false);
    }
  };

  const handleSearch = async (e?: FormEvent) => {
    e?.preventDefault();
    await executeSearch(false);
  };

  const handleSubmitClaim = async (e: FormEvent) => {
    e.preventDefault();
    if (!selectedRecord) return;
    setSubmitError("");

    const verificationDetails: ClaimVerificationDetails = {
      fatherName: fatherName.trim(),
      motherName: motherName.trim(),
      dateOfBirth: dateOfBirth.trim(),
      batch: batchInput.trim(),
      exCadetNumber: exCadetNoInput.trim(),
      mobileHint: mobileHint.trim(),
      verificationNote: verificationNote.trim(),
      submittedPhotoUrl: submittedPhotoUrl || undefined,
      submittedPhotoRef: submittedPhotoRef || undefined,
      submittedPhotoFileName: submittedPhotoFileName || undefined,
    };

    if (!isAuthenticated) {
      onRequireAuthFirst?.(selectedRecord, verificationDetails);
      return;
    }

    setSubmitting(true);
    try {
      const claim = await submitCadetRecordClaim({
        cadetRecordId: selectedRecord.internalRecordId,
        claimType,
        searchMethod: searchBy,
        submittedFullName: submittedFullName.trim() || userDisplayName || selectedRecord.fullName,
        verificationDetails,
      });
      setSubmittedClaim(claim);
      onClaimSubmitted?.(claim);
    } catch (err: any) {
      setSubmitError(err?.message || "Could not submit claim request.");
    } finally {
      setSubmitting(false);
    }
  };

  if (submittedClaim) {
    return (
      <div className="p-5 rounded-2xl bg-emerald-50 border border-emerald-200 space-y-3">
        <div className="flex items-start gap-3">
          <CheckCircle2 className="w-6 h-6 text-emerald-600 shrink-0 mt-0.5" />
          <div className="space-y-1 text-xs text-emerald-950">
            <h4 className="text-sm font-extrabold text-[#002147]">
              {lang === "bn"
                ? "রেকর্ড ক্লেইম অনুরোধ সফলভাবে জমা হয়েছে!"
                : "Cadet Record Claim Submitted!"}
            </h4>
            <p className="leading-relaxed">
              {lang === "bn"
                ? `আপনার ক্লেইম (${submittedClaim.cadetNumber} — ${submittedClaim.targetFullName}) বর্তমানে অ্যাডমিন যাচাইয়ের অপেক্ষায় রয়েছে।`
                : `Your claim for Cadet ${submittedClaim.cadetNumber} (${submittedClaim.targetFullName}) has been queued for admin verification.`}
            </p>
            <div className="pt-2 flex flex-wrap gap-2">
              <span className="px-2.5 py-1 rounded-lg bg-amber-100 text-amber-900 font-mono font-bold text-[11px] inline-flex items-center gap-1">
                <Clock size={12} /> {submittedClaim.status}
              </span>
              <span className="px-2.5 py-1 rounded-lg bg-white border border-emerald-200 text-slate-700 font-mono text-[11px]">
                Claim ID: {submittedClaim.id}
              </span>
            </div>
            <p className="text-[11px] text-slate-600 pt-1">
              {lang === "bn"
                ? "অ্যাডমিন অনুমোদনের আগ পর্যন্ত ব্যক্তিগত গোপন তথ্য সুরক্ষিত থাকবে। অনুমোদনের সাথে সাথেই আপনার ড্যাশবোর্ড পূর্ণাঙ্গ ক্যাডেট প্রোফাইলে রূপান্তরিত হবে।"
                : "Private historical details remain protected until admin approval. Once approved, your dashboard will automatically unlock your full BNCC Cadet Profile."}
            </p>
          </div>
        </div>
      </div>
    );
  }

  return (
    <div className="space-y-4">
      {/* Different Gmail Allowed Notice */}
      <div className="p-3.5 rounded-xl bg-sky-50 border border-sky-200 flex items-start gap-2.5 text-xs text-sky-950">
        <Mail size={16} className="text-[#002147] shrink-0 mt-0.5" />
        <div className="space-y-0.5 leading-relaxed">
          <p className="font-bold text-[#002147]">
            {lang === "bn"
              ? "নতুন বা ভিন্ন Gmail দিয়েও নিবন্ধন ও যাচাই করা যাবে"
              : "Different Gmail / Email Address Supported"}
          </p>
          <p className="text-[11px] text-sky-900">
            {lang === "bn"
              ? "পুরনো ডেটাবেজে থাকা ইমেইল হারিয়ে গেলে বা না থাকলেও আপনি যেকোনো সক্রিয় Gmail দিয়ে অ্যাকাউন্ট খুলে নিচের ফর্মে আপনার পূর্বের ক্যাডেট রেকর্ড খুঁজে ক্লেইম করতে পারবেন।"
              : "Your current login email does NOT need to match an older historical email. Search your Cadet record below and submit identity verification for Admin approval."}
          </p>
        </div>
      </div>

      {/* Search Form */}
      <form onSubmit={handleSearch} className="p-4 rounded-2xl bg-slate-50 border border-slate-200 space-y-3">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <h3 className="text-xs font-extrabold uppercase tracking-wider text-[#002147] flex items-center gap-1.5">
            <Search size={14} className="text-[#C5A059]" />
            Find My Existing Cadet Record
          </h3>
          <div className="flex flex-wrap items-center gap-2 text-[10px]">
            <span className="font-mono text-slate-600 flex items-center gap-1">
              <Database size={11} className="text-[#C5A059]" />
              {searchSource === "live_api" ? "Live Refresh" : "Local Store"}
              {localRecordCount !== null ? ` • ${localRecordCount} records` : ""}
              {lastSyncedAt ? ` (${new Date(lastSyncedAt).toLocaleDateString()})` : ""}
            </span>
            {isOutdated && (
              <span className="px-1.5 py-0.5 rounded bg-amber-100 text-amber-800 font-bold">
                Stale Snapshot
              </span>
            )}
            <button
              type="button"
              onClick={() => void executeSearch(true)}
              disabled={searching}
              title="Authorized manual refresh from live database"
              className="px-2 py-0.5 rounded bg-white border border-slate-300 hover:border-[#002147] text-[#002147] font-bold inline-flex items-center gap-1 cursor-pointer disabled:opacity-50"
            >
              <RefreshCw size={10} className={searching ? "animate-spin" : ""} />
              Refresh
            </button>
          </div>
        </div>

        <div className="grid grid-cols-3 gap-1.5 p-1 bg-white rounded-xl border border-slate-200">
          {[
            { id: "cadet_number", label: "Cadet No." },
            { id: "full_name", label: "Full Name" },
            { id: "ex_cadet_number", label: "Ex-Cadet No." },
          ].map((opt) => (
            <button
              key={opt.id}
              type="button"
              onClick={() => setSearchBy(opt.id as any)}
              className={`py-1.5 px-2 rounded-lg text-[11px] font-bold transition-colors cursor-pointer ${
                searchBy === opt.id
                  ? "bg-[#002147] text-white"
                  : "text-slate-600 hover:bg-slate-100"
              }`}
            >
              {opt.label}
            </button>
          ))}
        </div>

        <div className="grid sm:grid-cols-3 gap-2.5">
          <div className="sm:col-span-2">
            <input
              type="text"
              value={queryText}
              onChange={(e) => setQueryText(e.target.value)}
              placeholder={
                searchBy === "cadet_number"
                  ? "e.g. 23154352, 24154353, 25154351, 26154351"
                  : searchBy === "ex_cadet_number"
                  ? "e.g. 22154351, 23153917"
                  : "Enter Full Name (e.g. Sajon Dey, Orpi Dev)"
              }
              className="w-full px-3.5 py-2.5 rounded-xl bg-white border border-slate-300 text-xs text-slate-900 focus:border-[#002147] outline-none"
            />
          </div>
          <input
            type="text"
            value={batchFilter}
            onChange={(e) => setBatchFilter(e.target.value)}
            placeholder="Batch (optional: 2023/2024/2025/2026)"
            className="w-full px-3 py-2.5 rounded-xl bg-white border border-slate-300 text-xs text-slate-900 focus:border-[#002147] outline-none"
          />
        </div>

        {searchError && (
          <p className="text-xs font-semibold text-rose-600 flex items-center gap-1.5">
            <AlertTriangle size={14} /> {searchError}
          </p>
        )}

        <button
          type="submit"
          disabled={searching}
          className="w-full py-2.5 px-4 rounded-xl bg-[#002147] hover:bg-[#003366] text-white text-xs font-bold flex items-center justify-center gap-2 cursor-pointer disabled:opacity-60"
        >
          {searching ? <Loader2 size={15} className="animate-spin" /> : <Search size={15} />}
          <span>
            {searching
              ? lang === "bn"
                ? "কেন্দ্রীয় ডেটাবেজে খোঁজা হচ্ছে..."
                : "Searching Central Cadet Database..."
              : lang === "bn"
              ? "আমার ক্যাডেট রেকর্ড খুঁজুন"
              : "Search Central Cadet Records"}
          </span>
        </button>
      </form>

      {/* Search Results */}
      {results !== null && (
        <div className="space-y-2.5">
          {results.length === 0 ? (
            <div className="p-4 rounded-xl bg-amber-50 border border-amber-200 text-xs text-amber-950 space-y-1">
              <p className="font-bold">কোনো ম্যাচিং রেকর্ড পাওয়া যায়নি।</p>
              <p className="text-[11px]">
                সঠিক Cadet Number অথবা পূর্ণ নাম দিয়ে আবার চেষ্টা করুন। নাম খুঁজে না পেলে ড্যাশবোর্ডে গিয়ে ম্যানুয়াল সহায়তার জন্য প্লাটুন অ্যাডমিনের সাথে যোগাযোগ করুন।
              </p>
            </div>
          ) : (
            <>
              {ambiguousMultiple && (
                <div className="p-3 rounded-xl bg-amber-50 border border-amber-200 text-[11px] text-amber-950 flex items-start gap-2">
                  <Info size={14} className="shrink-0 mt-0.5 text-amber-700" />
                  <span>
                    একাধিক সম্ভাব্য রেকর্ড পাওয়া গেছে। আপনার সঠিক রেকর্ডটি নির্বাচন করে নিচের যাচাইকরণ তথ্য পূরণ করুন (অ্যাডমিন ম্যানুয়াল রিভিউ করবেন)।
                  </span>
                </div>
              )}

              <div className="space-y-2 max-h-64 overflow-y-auto pr-1">
                {results.map((rec) => {
                  const isSelected = selectedRecord?.internalRecordId === rec.internalRecordId;
                  return (
                    <button
                      key={rec.internalRecordId}
                      type="button"
                      onClick={() => setSelectedRecord(rec)}
                      className={`w-full text-left p-3.5 rounded-xl border transition-all cursor-pointer ${
                        isSelected
                          ? "bg-[#002147] text-white border-[#C5A059] shadow-sm"
                          : "bg-white hover:bg-slate-50 text-slate-900 border-slate-200"
                      }`}
                    >
                      <div className="flex items-start justify-between gap-2">
                        <div className="min-w-0">
                          <p className="text-xs font-extrabold truncate">
                            {rec.fullName}
                            {rec.banglaName ? ` (${rec.banglaName})` : ""}
                          </p>
                          <p
                            className={`text-[11px] font-mono mt-0.5 ${
                              isSelected ? "text-[#C5A059]" : "text-slate-600"
                            }`}
                          >
                            Cadet No: {rec.cadetNumber}
                            {rec.exCadetNumber ? ` • Ex-Cadet No: ${rec.exCadetNumber}` : ""}
                          </p>
                        </div>
                        <span
                          className={`px-2 py-0.5 rounded text-[10px] font-bold uppercase shrink-0 ${
                            rec.claimStatus === "CLAIMED"
                              ? "bg-rose-500/20 text-rose-300 border border-rose-500/30"
                              : rec.claimStatus === "PENDING_CLAIM"
                              ? "bg-amber-500/20 text-amber-400 border border-amber-500/30"
                              : isSelected
                              ? "bg-[#C5A059] text-[#002147]"
                              : "bg-emerald-100 text-emerald-800"
                          }`}
                        >
                          {rec.claimStatus}
                        </span>
                      </div>

                      <div
                        className={`mt-2 flex flex-wrap gap-x-3 gap-y-1 text-[10px] ${
                          isSelected ? "text-slate-300" : "text-slate-500"
                        }`}
                      >
                        {rec.batch && <span>Batch: {rec.batch}</span>}
                        {rec.wing && <span>Wing: {rec.wing}</span>}
                        {rec.rank && <span>Rank: {rec.rank}</span>}
                        {rec.currentOrFormerStatus && <span>Status: {rec.currentOrFormerStatus}</span>}
                        {rec.maskedEmailHint && <span>Historical Email: {rec.maskedEmailHint}</span>}
                      </div>
                    </button>
                  );
                })}
              </div>
            </>
          )}
        </div>
      )}

      {/* Selected Record Ownership Verification Form */}
      {selectedRecord && (
        <form
          onSubmit={handleSubmitClaim}
          className="p-4 rounded-2xl bg-white border-2 border-[#002147]/20 space-y-3"
        >
          <div className="flex items-start justify-between gap-2 pb-2 border-b border-slate-100">
            <div>
              <p className="text-xs font-extrabold text-[#002147] flex items-center gap-1.5">
                <UserCheck size={15} className="text-[#C5A059]" />
                Ownership Verification for Cadet {selectedRecord.cadetNumber}
              </p>
              <p className="text-[11px] text-slate-500">
                {selectedRecord.fullName} • {selectedRecord.batch || "Historical Record"}
              </p>
            </div>
          </div>

          {selectedRecord.claimStatus === "CLAIMED" && (
            <div className="p-3 rounded-xl bg-rose-50 border border-rose-200 text-[11px] text-rose-900 flex items-start gap-2">
              <AlertTriangle size={15} className="shrink-0 mt-0.5 text-rose-600" />
              <span>
                সতর্কতা: এই রেকর্ডটি ইতিমধ্যেই অন্য একটি অ্যাকাউন্টের সাথে সংযুক্ত (CLAIMED) রয়েছে। তবুও দাবি করলে এটি ডুপ্লিকেট/কনফ্লিক্ট রিভিউ হিসেবে অ্যাডমিনের কাছে পাঠানো হবে।
              </span>
            </div>
          )}

          {isAuthenticated && userEmail && (
            <div className="p-2.5 rounded-xl bg-slate-50 border border-slate-200 text-[11px] text-slate-700">
              Active Login Email: <strong className="text-[#002147]">{userEmail}</strong>
            </div>
          )}

          <div className="grid sm:grid-cols-2 gap-2.5 text-xs">
            <div className="sm:col-span-2">
              <label className="block text-[11px] font-bold text-slate-700 mb-1">
                Your Full Name (আপনার পূর্ণ নাম) *
              </label>
              <input
                type="text"
                required
                value={submittedFullName}
                onChange={(e) => setSubmittedFullName(e.target.value)}
                placeholder={selectedRecord.fullName}
                className="w-full px-3 py-2 rounded-xl border border-slate-300 text-xs outline-none focus:border-[#002147]"
              />
            </div>

            <div>
              <label className="block text-[11px] font-bold text-slate-700 mb-1">
                Father&apos;s Name {selectedRecord.hasFatherName ? "*" : "(Optional)"}
              </label>
              <input
                type="text"
                required={selectedRecord.hasFatherName}
                value={fatherName}
                onChange={(e) => setFatherName(e.target.value)}
                placeholder="Father's Name"
                className="w-full px-3 py-2 rounded-xl border border-slate-300 text-xs outline-none focus:border-[#002147]"
              />
            </div>

            <div>
              <label className="block text-[11px] font-bold text-slate-700 mb-1">
                Mother&apos;s Name {selectedRecord.hasMotherName ? "*" : "(Optional)"}
              </label>
              <input
                type="text"
                required={selectedRecord.hasMotherName}
                value={motherName}
                onChange={(e) => setMotherName(e.target.value)}
                placeholder="Mother's Name"
                className="w-full px-3 py-2 rounded-xl border border-slate-300 text-xs outline-none focus:border-[#002147]"
              />
            </div>

            <div>
              <label className="block text-[11px] font-bold text-slate-700 mb-1">
                Date of Birth {selectedRecord.hasDateOfBirth ? "*" : "(Optional)"}
              </label>
              <input
                type="text"
                required={selectedRecord.hasDateOfBirth}
                value={dateOfBirth}
                onChange={(e) => setDateOfBirth(e.target.value)}
                placeholder="DD/MM/YYYY"
                className="w-full px-3 py-2 rounded-xl border border-slate-300 text-xs outline-none focus:border-[#002147]"
              />
            </div>

            <div>
              <label className="block text-[11px] font-bold text-slate-700 mb-1">
                Batch / Session (ব্যাচ)
              </label>
              <input
                type="text"
                value={batchInput}
                onChange={(e) => setBatchInput(e.target.value)}
                placeholder="e.g. 2023, 2024, 2025, 2026"
                className="w-full px-3 py-2 rounded-xl border border-slate-300 text-xs outline-none focus:border-[#002147]"
              />
            </div>

            <div>
              <label className="block text-[11px] font-bold text-slate-700 mb-1">
                Ex-Cadet No. (যদি থাকে)
              </label>
              <input
                type="text"
                value={exCadetNoInput}
                onChange={(e) => setExCadetNoInput(e.target.value)}
                placeholder="Optional Ex-Cadet No."
                className="w-full px-3 py-2 rounded-xl border border-slate-300 text-xs outline-none focus:border-[#002147]"
              />
            </div>

            <div>
              <label className="block text-[11px] font-bold text-slate-700 mb-1">
                Previous / Current Mobile (যদি মনে থাকে)
              </label>
              <input
                type="text"
                value={mobileHint}
                onChange={(e) => setMobileHint(e.target.value)}
                placeholder="01XXXXXXXXX"
                className="w-full px-3 py-2 rounded-xl border border-slate-300 text-xs outline-none focus:border-[#002147]"
              />
            </div>

            <div className="sm:col-span-2">
              <label className="block text-[11px] font-bold text-slate-700 mb-1">
                Verification Note (ক্যাম্প/প্লাটুন সংক্রান্ত অতিরিক্ত তথ্য)
              </label>
              <textarea
                rows={2}
                value={verificationNote}
                onChange={(e) => setVerificationNote(e.target.value)}
                placeholder="Optional note to assist Admin verification..."
                className="w-full px-3 py-2 rounded-xl border border-slate-300 text-xs outline-none focus:border-[#002147]"
              />
            </div>

            {isAuthenticated && (
              <div className="sm:col-span-2 p-3 rounded-xl bg-slate-50 border border-slate-200 flex flex-wrap items-center justify-between gap-3">
                <div className="flex items-center gap-3 min-w-0">
                  {submittedPhotoUrl ? (
                    <img
                      src={resolveMediaUrl(submittedPhotoUrl)}
                      alt="Submitted verification photo"
                      className="w-11 h-11 rounded-lg object-cover border border-slate-300 shrink-0"
                      referrerPolicy="no-referrer"
                    />
                  ) : (
                    <div className="w-11 h-11 rounded-lg bg-white border border-slate-300 flex items-center justify-center shrink-0 text-slate-400">
                      <Camera size={18} />
                    </div>
                  )}
                  <div className="min-w-0">
                    <p className="text-[11px] font-bold text-slate-800">
                      Current Photograph for Verification (Optional)
                    </p>
                    <p className="text-[10px] text-slate-500">
                      If historical record already has a photo, it will be reused automatically unless replaced later.
                    </p>
                  </div>
                </div>
                <button
                  type="button"
                  onClick={() => setShowClaimPhotoModal(true)}
                  className="px-3 py-1.5 rounded-lg bg-white border border-slate-300 hover:border-[#002147] text-[11px] font-bold text-[#002147] flex items-center gap-1.5 cursor-pointer shrink-0"
                >
                  <Camera size={13} />
                  <span>{submittedPhotoUrl ? "Replace Photo" : "Upload Photo"}</span>
                </button>
              </div>
            )}
          </div>

          {submitError && (
            <p className="text-xs font-semibold text-rose-600 flex items-center gap-1.5">
              <AlertTriangle size={14} /> {submitError}
            </p>
          )}

          <button
            type="submit"
            disabled={submitting}
            className="w-full py-2.5 px-4 rounded-xl bg-[#C5A059] hover:bg-[#d4b068] text-[#002147] text-xs font-extrabold flex items-center justify-center gap-2 cursor-pointer disabled:opacity-60"
          >
            {submitting ? (
              <Loader2 size={15} className="animate-spin" />
            ) : (
              <ShieldCheck size={15} />
            )}
            <span>
              {!isAuthenticated
                ? lang === "bn"
                  ? "অ্যাকাউন্ট তৈরি / সাইন-ইন করে ক্লেইম জমা দিন →"
                  : "Continue to Create Account & Submit Claim →"
                : submitting
                ? lang === "bn"
                  ? "জমা দেওয়া হচ্ছে..."
                  : "Submitting Claim..."
                : lang === "bn"
                ? "যাচাইয়ের জন্য ক্লেইম অনুরোধ জমা দিন"
                : "Submit Record Claim for Admin Verification"}
            </span>
          </button>
        </form>
      )}

      <ProfilePhotoCropModal
        open={showClaimPhotoModal}
        onClose={() => setShowClaimPhotoModal(false)}
        currentPhotoUrl={submittedPhotoUrl}
        subjectName={submittedFullName || selectedRecord?.fullName || "Cadet Claimant"}
        title="Upload Verification Photograph"
        subtitle="Crop a clear photo to assist Admin side-by-side identity comparison."
        onSaveCroppedPhoto={async (payload) => {
          const uploaded = await uploadClaimVerificationPhoto(payload);
          setSubmittedPhotoUrl(uploaded.photoUrl);
          setSubmittedPhotoRef(uploaded.storageReference);
          setSubmittedPhotoFileName(uploaded.fileName);
        }}
      />
    </div>
  );
}
