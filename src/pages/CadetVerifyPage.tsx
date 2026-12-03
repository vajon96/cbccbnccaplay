import React, { useEffect, useState } from "react";
import { Link, useNavigate, useParams } from "react-router-dom";
import { QRCodeSVG } from "qrcode.react";
import {
  ShieldCheck,
  ShieldAlert,
  Search,
  Award,
  Building2,
  User,
  Copy,
  Check,
  Loader2,
  QrCode,
  ArrowLeft,
  Calendar,
  Lock,
} from "lucide-react";
import { verifyPublicCadet } from "../services/cadetSystemService";
import { PublicCadetVerificationRecord } from "../types/cadetProfile";
import { appRouteUrl, resolveMediaUrl } from "../lib/api";
import { useDocumentMeta } from "../hooks/useDocumentMeta";

export function CadetVerifyPage() {
  const { queryId } = useParams<{ queryId?: string }>();
  const navigate = useNavigate();
  const [searchInput, setSearchInput] = useState(queryId || "");
  const [loading, setLoading] = useState(Boolean(queryId));
  const [searched, setSearched] = useState(Boolean(queryId));
  const [cadet, setCadet] = useState<PublicCadetVerificationRecord | null>(null);
  const [copied, setCopied] = useState(false);
  const [photoLoadFailed, setPhotoLoadFailed] = useState(false);

  useDocumentMeta({
    title: cadet
      ? `${cadet.fullNameEnglish} (${cadet.cadetNumber}) | Official BNCC Verification`
      : "Official BNCC Cadet Verification | Cox's Bazar City College",
    description:
      "Public verification portal for authorized Cox's Bazar City College BNCC Cadet credentials.",
  });

  const runSearch = async (q: string) => {
    const clean = q.trim();
    if (!clean) return;
    setLoading(true);
    setSearched(true);
    setPhotoLoadFailed(false);
    try {
      const result = await verifyPublicCadet(clean);
      setCadet(result);
    } finally {
      setLoading(false);
    }
  };

  useEffect(() => {
    if (queryId) {
      setSearchInput(queryId);
      void runSearch(queryId);
    }
  }, [queryId]);

  const handleSubmit = (e: React.FormEvent) => {
    e.preventDefault();
    const clean = searchInput.trim();
    if (!clean) return;
    if (clean === queryId) {
      void runSearch(clean);
      return;
    }
    navigate(`/verify-cadet/${encodeURIComponent(clean)}`);
  };

  const verificationUrl = cadet
    ? appRouteUrl(`/verify-cadet/${encodeURIComponent(cadet.publicVerificationId || cadet.cadetNumber)}`)
    : "";

  const handleCopyLink = async () => {
    if (!verificationUrl) return;
    try {
      await navigator.clipboard.writeText(verificationUrl);
      setCopied(true);
      setTimeout(() => setCopied(false), 2000);
    } catch {
      // Ignore clipboard failures
    }
  };

  const isRevoked =
    cadet?.verificationStatus === "Revoked" ||
    cadet?.cadetStatus === "Suspended" ||
    cadet?.cadetStatus === "Inactive";
  const isVerified =
    !isRevoked &&
    cadet?.verificationStatus === "Verified" &&
    (cadet?.cadetStatus === "Active Cadet" || cadet?.cadetStatus === "Ex-Cadet");

  return (
    <div className="min-h-screen bg-[#F5F7FA] py-10 px-4 sm:px-6 text-slate-900">
      <div className="max-w-3xl mx-auto space-y-6">
        {/* Institutional Header Card */}
        <section className="bg-[#002147] text-white rounded-2xl p-6 sm:p-8 shadow-lg border-b-4 border-[#C5A059] space-y-5">
          <div className="flex flex-wrap items-center justify-between gap-3">
            <Link
              to="/"
              className="inline-flex items-center gap-1.5 text-xs font-bold text-slate-300 hover:text-white"
            >
              <ArrowLeft size={14} /> Return Home
            </Link>
            <Link
              to="/qr-scan"
              className="inline-flex items-center gap-1.5 text-xs font-bold text-[#C5A059] hover:underline"
            >
              <QrCode size={14} /> Open Camera QR Scanner
            </Link>
          </div>

          <div className="space-y-2">
            <div className="flex items-center gap-2 text-[#C5A059] text-xs font-extrabold uppercase tracking-[0.18em]">
              <ShieldCheck size={16} />
              <span>Official Public Verification Registry</span>
            </div>
            <h1 className="text-2xl sm:text-3xl font-extrabold tracking-tight">
              Verify BNCC Cadet Credential
            </h1>
            <p className="text-xs sm:text-sm text-slate-300 max-w-2xl">
              Enter an Official Cadet Number (e.g., <span className="font-mono text-[#C5A059]">23154352</span>) or Public Verification ID to confirm institutional status. Private personal details are strictly protected.
            </p>
          </div>

          <form onSubmit={handleSubmit} className="flex flex-col sm:flex-row gap-3">
            <div className="relative flex-1">
              <Search
                size={16}
                className="absolute left-4 top-1/2 -translate-y-1/2 text-slate-400"
              />
              <input
                type="text"
                value={searchInput}
                onChange={(e) => setSearchInput(e.target.value)}
                placeholder="Enter Cadet Number or Verification ID (e.g., 23154352 or BNCC-VRF-...)"
                className="w-full min-h-[48px] bg-white text-slate-900 rounded-xl pl-11 pr-4 text-sm font-mono font-bold outline-none focus:ring-2 focus:ring-[#C5A059]"
              />
            </div>
            <button
              type="submit"
              disabled={loading}
              className="min-h-[48px] px-6 rounded-xl bg-[#C5A059] hover:bg-[#b59048] text-[#002147] font-extrabold text-sm flex items-center justify-center gap-2 cursor-pointer shrink-0"
            >
              {loading ? <Loader2 size={16} className="animate-spin" /> : <Search size={16} />}
              <span>Verify Record</span>
            </button>
          </form>
        </section>

        {/* Results */}
        {loading ? (
          <div className="bg-white rounded-2xl border border-slate-200 p-12 flex flex-col items-center justify-center gap-3">
            <Loader2 className="w-8 h-8 text-[#002147] animate-spin" />
            <p className="text-xs font-bold uppercase tracking-widest text-slate-500">
              Querying Official BNCC Registry...
            </p>
          </div>
        ) : searched && !cadet ? (
          <div className="bg-white rounded-2xl border border-rose-200 p-8 text-center space-y-3 shadow-sm">
            <div className="w-14 h-14 mx-auto rounded-2xl bg-rose-50 text-rose-600 flex items-center justify-center">
              <ShieldAlert size={28} />
            </div>
            <h2 className="text-lg font-extrabold text-slate-900">No Cadet Record Found</h2>
            <p className="text-sm text-slate-600 max-w-md mx-auto">
              No verified Cadet Profile matched <span className="font-mono font-bold">{searchInput}</span>. Check the Official Cadet Number or Verification ID and try again.
            </p>
          </div>
        ) : cadet ? (
          <section className="bg-white rounded-2xl border border-slate-200 shadow-sm overflow-hidden">
            {/* Verification Status Strip */}
            <div
              className={`px-6 py-4 flex flex-wrap items-center justify-between gap-3 border-b ${
                isRevoked
                  ? "bg-rose-50 border-rose-200 text-rose-800"
                  : isVerified
                  ? "bg-emerald-50 border-emerald-200 text-emerald-900"
                  : "bg-amber-50 border-amber-200 text-amber-900"
              }`}
            >
              <div className="flex items-center gap-2.5">
                {isRevoked ? (
                  <ShieldAlert size={20} className="text-rose-600" />
                ) : (
                  <ShieldCheck
                    size={20}
                    className={isVerified ? "text-emerald-600" : "text-amber-600"}
                  />
                )}
                <div>
                  <p className="text-xs font-extrabold uppercase tracking-wider">
                    {isRevoked
                      ? "Credential Inactive / Revoked"
                      : isVerified
                      ? "Officially Verified BNCC Cadet Credential"
                      : "Pending Verification Status"}
                  </p>
                  <p className="text-[11px] opacity-80">
                    Verification ID: <span className="font-mono font-bold">{cadet.publicVerificationId}</span>
                  </p>
                </div>
              </div>

              <span
                className={`px-3 py-1 rounded text-xs font-extrabold uppercase tracking-wider ${
                  isRevoked
                    ? "bg-rose-600 text-white"
                    : isVerified
                    ? "bg-emerald-700 text-white"
                    : "bg-amber-600 text-white"
                }`}
              >
                {cadet.cadetStatus}
              </span>
            </div>

            {/* Authorized Public Identity Details Only */}
            <div className="p-6 sm:p-8 grid grid-cols-1 md:grid-cols-12 gap-6 items-start">
              <div className="md:col-span-4 flex flex-col items-center text-center space-y-4">
                <div className="w-32 h-36 rounded-2xl overflow-hidden border-2 border-[#C5A059] bg-slate-100 flex items-center justify-center shadow-sm">
                  {cadet.publicPhotoApproved && cadet.photoUrl && !photoLoadFailed ? (
                    <img
                      src={resolveMediaUrl(cadet.photoUrl)}
                      alt={cadet.fullNameEnglish}
                      referrerPolicy="no-referrer"
                      onError={() => setPhotoLoadFailed(true)}
                      className="w-full h-full object-cover"
                    />
                  ) : (
                    <div className="p-3 text-center space-y-1 text-slate-500">
                      <User size={32} className="mx-auto text-slate-400" />
                      <p className="text-[10px] font-semibold">
                        {photoLoadFailed ? "Photo unavailable" : "Photo restricted by privacy policy"}
                      </p>
                    </div>
                  )}
                </div>

                <div className="p-3 rounded-xl bg-slate-50 border border-slate-200 flex flex-col items-center gap-2">
                  <QRCodeSVG value={verificationUrl} size={96} bgColor="#ffffff" fgColor="#002147" />
                  <span className="text-[10px] font-bold uppercase tracking-wider text-slate-500">
                    Scan to Re-Verify
                  </span>
                </div>
              </div>

              <div className="md:col-span-8 space-y-5">
                <div>
                  <p className="text-xs font-mono font-bold text-[#C5A059]">
                    CURRENT CADET NO: {cadet.currentProfileCadetNumber || cadet.cadetNumber}
                  </p>
                  {cadet.officialCadetNumber &&
                    cadet.officialCadetNumber !== (cadet.currentProfileCadetNumber || cadet.cadetNumber) && (
                      <p className="text-[11px] font-mono font-semibold text-slate-600 mt-0.5">
                        OFFICIAL HISTORICAL CADET NO: {cadet.officialCadetNumber}
                      </p>
                    )}
                  <h2 className="text-2xl font-extrabold text-[#002147] mt-0.5">
                    {cadet.fullNameEnglish}
                  </h2>
                  {cadet.fullNameBangla && (
                    <p className="text-base font-bold text-slate-600 font-bengali">
                      {cadet.fullNameBangla}
                    </p>
                  )}
                </div>

                <div className="grid grid-cols-1 sm:grid-cols-2 gap-4 text-sm">
                  <div className="p-3.5 rounded-xl bg-slate-50 border border-slate-200">
                    <p className="text-[10px] font-bold uppercase tracking-wider text-slate-500 flex items-center gap-1">
                      <Award size={12} className="text-[#C5A059]" /> Verified Rank & Appointment
                    </p>
                    <p className="font-bold text-[#002147] mt-1">{cadet.currentRank}</p>
                    {cadet.currentAppointment && (
                      <p className="text-xs text-slate-600">{cadet.currentAppointment}</p>
                    )}
                  </div>

                  <div className="p-3.5 rounded-xl bg-slate-50 border border-slate-200">
                    <p className="text-[10px] font-bold uppercase tracking-wider text-slate-500 flex items-center gap-1">
                      <Building2 size={12} className="text-[#C5A059]" /> BNCC Wing & Regiment
                    </p>
                    <p className="font-bold text-[#002147] mt-1">{cadet.wing} Wing</p>
                    <p className="text-xs text-slate-600">{cadet.regiment}</p>
                  </div>

                  <div className="p-3.5 rounded-xl bg-slate-50 border border-slate-200 sm:col-span-2">
                    <p className="text-[10px] font-bold uppercase tracking-wider text-slate-500">
                      Unit & Institution
                    </p>
                    <p className="font-bold text-[#002147] mt-1">{cadet.institution}</p>
                    <p className="text-xs text-slate-600">
                      {cadet.battalion} · {cadet.company} · {cadet.platoon}
                    </p>
                  </div>

                  <div className="p-3.5 rounded-xl bg-slate-50 border border-slate-200 sm:col-span-2 flex flex-wrap items-center justify-between gap-2">
                    <div className="text-xs text-slate-600 flex items-center gap-1.5">
                      <Calendar size={13} className="text-[#C5A059]" />
                      <span>
                        Batch / Joined: <strong className="text-slate-900">{cadet.joiningDate || "Historical Record"}</strong>
                        {cadet.endDate ? ` · Status: ${cadet.endDate}` : ""}
                      </span>
                    </div>

                    <button
                      type="button"
                      onClick={() => void handleCopyLink()}
                      className="px-3 py-1.5 rounded-lg bg-[#002147] text-white text-xs font-bold flex items-center gap-1.5 cursor-pointer"
                    >
                      {copied ? <Check size={13} /> : <Copy size={13} />}
                      <span>{copied ? "Copied Link" : "Copy Verification URL"}</span>
                    </button>
                  </div>
                </div>

                <div className="p-3 rounded-xl bg-slate-100 border border-slate-200 flex items-center gap-2 text-[11px] text-slate-600">
                  <Lock size={13} className="text-[#002147] shrink-0" />
                  <span>
                    Public verification protects Cadet privacy. Phone numbers, residential addresses, guardian details, and private documents are never exposed.
                  </span>
                </div>
              </div>
            </div>
          </section>
        ) : null}
      </div>
    </div>
  );
}
