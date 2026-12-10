import React, { useEffect, useState } from "react";
import { Link, useNavigate, useParams } from "react-router-dom";
import { QRCodeSVG } from "qrcode.react";
import {
  ArrowLeft,
  Award,
  Building2,
  Calendar,
  Check,
  Copy,
  Loader2,
  Lock,
  QrCode,
  Search,
  ShieldAlert,
  ShieldCheck,
} from "lucide-react";
import { verifyPublicCertificate } from "../services/certificateService";
import type { PublicCertificateVerification } from "../types/certificate";
import { appRouteUrl } from "../lib/api";
import { useDocumentMeta } from "../hooks/useDocumentMeta";

export function CertificateVerifyPage() {
  const { certificateId } = useParams<{ certificateId?: string }>();
  const navigate = useNavigate();
  const [searchInput, setSearchInput] = useState(certificateId || "");
  const [loading, setLoading] = useState(Boolean(certificateId));
  const [searched, setSearched] = useState(Boolean(certificateId));
  const [verification, setVerification] = useState<PublicCertificateVerification | null>(null);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);
  const [copied, setCopied] = useState(false);

  useDocumentMeta({
    title: verification
      ? `${verification.serialNumber} (${verification.cadetName}) | BNCC Certificate Verification`
      : "Verify Official BNCC Certificate | Cox's Bazar City College",
    description:
      "Public verification portal for official Cox's Bazar City College BNCC Certificates of Endorsement.",
  });

  const runLookup = async (rawQuery: string) => {
    const clean = rawQuery.trim();
    if (!clean) return;
    setLoading(true);
    setSearched(true);
    setErrorMsg(null);
    try {
      const res = await verifyPublicCertificate(clean);
      if (res.found && res.verification) {
        setVerification(res.verification);
      } else {
        setVerification(null);
        setErrorMsg(res.error || "No matching official BNCC Certificate record found.");
      }
    } finally {
      setLoading(false);
    }
  };

  useEffect(() => {
    if (certificateId) {
      setSearchInput(certificateId);
      void runLookup(certificateId);
    }
  }, [certificateId]);

  const handleSubmit = (e: React.FormEvent) => {
    e.preventDefault();
    const clean = searchInput.trim();
    if (!clean) return;
    if (clean === certificateId) {
      void runLookup(clean);
      return;
    }
    navigate(`/verify-certificate/${encodeURIComponent(clean)}`);
  };

  const verifyUrl = verification
    ? verification.resolvedQrUrl ||
      appRouteUrl(`/verify-certificate/${encodeURIComponent(verification.certificateId)}`)
    : "";

  const handleCopy = async () => {
    if (!verifyUrl) return;
    try {
      await navigator.clipboard.writeText(verifyUrl);
      setCopied(true);
      setTimeout(() => setCopied(false), 2000);
    } catch {
      // Ignore clipboard failure
    }
  };

  const isRevoked = verification?.status === "Revoked";

  return (
    <div className="min-h-screen bg-[#020B18] text-slate-100 py-10 px-4">
      <div className="max-w-3xl mx-auto space-y-6">
        <div className="flex items-center justify-between flex-wrap gap-3">
          <Link
            to="/"
            className="inline-flex items-center gap-2 text-xs font-bold text-[#C5A059] hover:text-white"
          >
            <ArrowLeft size={15} />
            <span>Back to BNCC Portal</span>
          </Link>
          <div className="flex items-center gap-3">
            <Link
              to="/verify-cadet"
              className="text-xs font-bold text-slate-300 hover:text-[#C5A059] underline"
            >
              Verify Cadet Credential
            </Link>
            <div className="inline-flex items-center gap-2 px-3 py-1 rounded-full bg-white/5 border border-white/10 text-[11px] font-mono text-slate-300">
              <QrCode size={13} className="text-[#C5A059]" />
              <span>Certificate Authenticity Portal</span>
            </div>
          </div>
        </div>

        {/* Search Box */}
        <div className="bg-[#061830] border border-[#C5A059]/30 rounded-2xl p-6 sm:p-8 shadow-2xl space-y-4">
          <div className="flex items-start gap-3">
            <div className="w-12 h-12 rounded-2xl bg-[#C5A059]/15 border border-[#C5A059]/40 text-[#C5A059] flex items-center justify-center shrink-0">
              <Award size={24} />
            </div>
            <div>
              <h1 className="text-xl sm:text-2xl font-black tracking-tight text-white">
                Verify BNCC Certificate
              </h1>
              <p className="text-xs text-slate-300 mt-1">
                Enter an official Certificate ID (e.g., CERT-2026-...) or Serial Number (e.g.,
                CBCC-BNCC-CERT-2026-1001) to confirm institutional authenticity.
              </p>
            </div>
          </div>

          <form onSubmit={handleSubmit} className="flex flex-col sm:flex-row gap-2.5 pt-1">
            <div className="relative flex-1">
              <Search
                size={16}
                className="absolute left-3.5 top-1/2 -translate-y-1/2 text-slate-400"
              />
              <input
                type="text"
                value={searchInput}
                onChange={(e) => setSearchInput(e.target.value)}
                placeholder="Certificate ID or Serial Number..."
                className="w-full pl-10 pr-4 py-3 rounded-xl bg-[#020B18] border border-white/15 text-sm font-mono text-white placeholder:text-slate-500 focus:outline-none focus:border-[#C5A059]"
              />
            </div>
            <button
              type="submit"
              disabled={loading || !searchInput.trim()}
              className="px-6 py-3 rounded-xl bg-[#C5A059] hover:bg-[#d8b56e] text-[#002147] text-xs font-black uppercase tracking-wider disabled:opacity-50 flex items-center justify-center gap-2 cursor-pointer"
            >
              {loading ? <Loader2 size={15} className="animate-spin" /> : <ShieldCheck size={16} />}
              <span>Verify</span>
            </button>
          </form>
        </div>

        {/* Result Panel */}
        {loading && (
          <div className="bg-[#061830] border border-white/10 rounded-2xl p-10 flex items-center justify-center gap-3 text-slate-300 text-xs font-bold">
            <Loader2 className="w-5 h-5 animate-spin text-[#C5A059]" />
            <span>Authenticating official certificate registry...</span>
          </div>
        )}

        {!loading && searched && !verification && (
          <div className="bg-rose-950/30 border border-rose-500/40 rounded-2xl p-6 flex items-start gap-3">
            <ShieldAlert size={22} className="text-rose-400 shrink-0 mt-0.5" />
            <div>
              <h2 className="text-sm font-extrabold text-rose-200">Certificate Not Verified</h2>
              <p className="text-xs text-rose-300/90 mt-1">
                {errorMsg || "No official issued BNCC certificate matches this identifier."}
              </p>
            </div>
          </div>
        )}

        {!loading && verification && (
          <div className="bg-white text-slate-900 rounded-2xl border border-slate-200 overflow-hidden shadow-2xl">
            <div
              className={`px-6 py-4 flex flex-wrap items-center justify-between gap-3 ${
                isRevoked ? "bg-rose-700 text-white" : "bg-emerald-700 text-white"
              }`}
            >
              <div className="flex items-center gap-2.5">
                {isRevoked ? <ShieldAlert size={22} /> : <ShieldCheck size={22} />}
                <div>
                  <p className="text-sm font-black uppercase tracking-wider">
                    {isRevoked
                      ? "REVOKED / INVALID CERTIFICATE"
                      : "OFFICIALLY VERIFIED BNCC CERTIFICATE"}
                  </p>
                  <p className="text-[11px] opacity-90">
                    {verification.issuingInstitution} · Revision {verification.revisionNumber || 1}
                  </p>
                </div>
              </div>
              <span className="px-3 py-1 rounded-full bg-white/15 font-mono text-xs font-bold">
                {verification.serialNumber}
              </span>
            </div>

            <div className="p-6 grid grid-cols-1 md:grid-cols-[1fr_auto] gap-6 items-start">
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-4 text-xs">
                <div>
                  <p className="text-[10px] font-bold uppercase text-slate-500">Cadet Name</p>
                  <p className="text-sm font-extrabold text-[#002147]">
                    {verification.cadetName}
                  </p>
                </div>
                <div>
                  <p className="text-[10px] font-bold uppercase text-slate-500">Cadet Number</p>
                  <p className="text-sm font-mono font-extrabold text-slate-900">
                    {verification.cadetNumber}
                  </p>
                </div>
                <div>
                  <p className="text-[10px] font-bold uppercase text-slate-500">Rank</p>
                  <p className="font-bold text-slate-900">{verification.cadetRank}</p>
                </div>
                <div>
                  <p className="text-[10px] font-bold uppercase text-slate-500">
                    Certificate Type
                  </p>
                  <p className="font-bold text-slate-900">{verification.certificateType}</p>
                </div>
                <div>
                  <p className="text-[10px] font-bold uppercase text-slate-500 flex items-center gap-1">
                    <Calendar size={11} /> Issue Date
                  </p>
                  <p className="font-bold text-slate-900">{verification.issueDate}</p>
                </div>
                <div>
                  <p className="text-[10px] font-bold uppercase text-slate-500 flex items-center gap-1">
                    <Building2 size={11} /> Issuing Institution
                  </p>
                  <p className="font-bold text-slate-900">{verification.issuingInstitution}</p>
                </div>
                <div>
                  <p className="text-[10px] font-bold uppercase text-slate-500">Unit</p>
                  <p className="font-semibold text-slate-800">
                    {verification.battalion} | {verification.regiment}
                  </p>
                </div>
                <div>
                  <p className="text-[10px] font-bold uppercase text-slate-500">Certificate ID</p>
                  <p className="font-mono font-bold text-slate-800">{verification.certificateId}</p>
                </div>
                <div>
                  <p className="text-[10px] font-bold uppercase text-slate-500">
                    Verification Status
                  </p>
                  <p
                    className={`font-extrabold ${
                      isRevoked ? "text-rose-700" : "text-emerald-700"
                    }`}
                  >
                    {isRevoked ? "Revoked / Invalid" : "Valid & Verified"}
                  </p>
                </div>
              </div>

              <div className="flex flex-col items-center gap-2 p-3 rounded-xl bg-slate-50 border border-slate-200">
                <QRCodeSVG value={verifyUrl} size={108} level="M" />
                <button
                  type="button"
                  onClick={() => void handleCopy()}
                  className="text-[11px] font-bold text-[#002147] hover:underline flex items-center gap-1 cursor-pointer"
                >
                  {copied ? <Check size={12} /> : <Copy size={12} />}
                  <span>{copied ? "Copied Link" : "Copy Verify URL"}</span>
                </button>
              </div>
            </div>

            {isRevoked && verification.revocationReason && (
              <div className="mx-6 mb-5 p-3 rounded-xl bg-rose-50 border border-rose-200 text-xs text-rose-800">
                <strong>Revocation Notice: </strong>
                {verification.revocationReason}
                {verification.revokedAt ? ` (Revoked: ${verification.revokedAt.slice(0, 10)})` : ""}
              </div>
            )}

            <div className="px-6 py-3 bg-slate-50 border-t border-slate-200 text-[11px] text-slate-500 flex items-center gap-2">
              <Lock size={12} className="shrink-0" />
              <span>
                Privacy Protected: Public certificate verification exposes only non-sensitive
                endorsement verification metadata.
              </span>
            </div>
          </div>
        )}
      </div>
    </div>
  );
}
