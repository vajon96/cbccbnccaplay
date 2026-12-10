import React, { useCallback, useEffect, useRef, useState } from "react";
import { Link } from "react-router-dom";
import {
  AlertTriangle,
  Award,
  CheckCircle2,
  Clock,
  Download,
  Edit3,
  ExternalLink,
  Eye,
  FileCheck2,
  FileText,
  Loader2,
  Printer,
  RefreshCw,
  Send,
  ShieldAlert,
  X,
  XCircle,
} from "lucide-react";
import {
  CERTIFICATE_PURPOSES,
  DEFAULT_CERTIFICATE_TEMPLATE,
} from "../../lib/certificateTemplates";
import { resolveMediaUrl } from "../../lib/api";
import {
  fetchStoredCertificatePdfBlob,
  getCadetCertificateRecords,
  submitCadetCertificateApplication,
} from "../../services/certificateService";
import type {
  CadetAutoFillBundle,
  CertificateApplication,
  CertificateStatus,
  CertificateTemplate,
  IssuedCertificate,
} from "../../types/certificate";
import {
  printCertificateElement,
  triggerBlobDownload,
} from "../../utils/certificatePdf";
import { CertificateRenderer } from "./CertificateRenderer";

interface CadetCertificatePortalProps {
  userId?: string;
  readOnly?: boolean;
}

const STATUS_BADGE_STYLE: Record<CertificateStatus, string> = {
  Draft: "bg-slate-100 text-slate-700 border-slate-300",
  Pending: "bg-amber-50 text-amber-800 border-amber-300",
  "Under Review": "bg-sky-50 text-sky-800 border-sky-300",
  "Revision Required": "bg-orange-50 text-orange-800 border-orange-300",
  Approved: "bg-emerald-50 text-emerald-800 border-emerald-300",
  Issued: "bg-emerald-100 text-emerald-900 border-emerald-400",
  Rejected: "bg-rose-50 text-rose-800 border-rose-300",
};

export const CadetCertificatePortal: React.FC<CadetCertificatePortalProps> = ({
  userId,
  readOnly = false,
}) => {
  const [loading, setLoading] = useState(true);
  const [bundle, setBundle] = useState<CadetAutoFillBundle | null>(null);
  const [applications, setApplications] = useState<CertificateApplication[]>([]);
  const [issuedCertificates, setIssuedCertificates] = useState<IssuedCertificate[]>([]);
  const [template, setTemplate] = useState<CertificateTemplate>(DEFAULT_CERTIFICATE_TEMPLATE);

  // Request Form State
  const [certificateType, setCertificateType] = useState("Certificate of Endorsement");
  const [purpose, setPurpose] = useState<string>(CERTIFICATE_PURPOSES[0]);
  const [additionalNotes, setAdditionalNotes] = useState("");
  const [overrideNameEn, setOverrideNameEn] = useState("");
  const [overrideCadetNumber, setOverrideCadetNumber] = useState("");
  const [overrideBatch, setOverrideBatch] = useState("");
  const [editingAppId, setEditingAppId] = useState<string | null>(null);
  const [submitting, setSubmitting] = useState(false);
  const [confirmOpen, setConfirmOpen] = useState(false);
  const [submittedConfirmation, setSubmittedConfirmation] =
    useState<CertificateApplication | null>(null);
  const [feedback, setFeedback] = useState<{ type: "success" | "error"; text: string } | null>(
    null
  );

  // Preview / PDF / Print Modal
  const [viewingIssued, setViewingIssued] = useState<IssuedCertificate | null>(null);
  const [pdfPreviewUrl, setPdfPreviewUrl] = useState<string | null>(null);
  const [pdfPreviewLoading, setPdfPreviewLoading] = useState(false);
  const [pdfPreviewError, setPdfPreviewError] = useState<string | null>(null);
  const [pdfPreviewMode, setPdfPreviewMode] = useState<"pdf" | "sheet">("pdf");
  const [downloadingCertId, setDownloadingCertId] = useState<string | null>(null);
  const modalPreviewRef = useRef<HTMLDivElement>(null);
  const hiddenExportRef = useRef<HTMLDivElement>(null);
  const [exportTargetCert, setExportTargetCert] = useState<IssuedCertificate | null>(null);

  const loadData = useCallback(async () => {
    setLoading(true);
    try {
      const data = await getCadetCertificateRecords(userId);
      setBundle(data.bundle);
      setOverrideNameEn((prev) => prev || data.bundle.cadetNameEnglish || "");
      setOverrideCadetNumber((prev) => prev || data.bundle.cadetNumber || "");
      setOverrideBatch((prev) => prev || data.bundle.batch || "");
      setApplications(data.applications);
      setIssuedCertificates(data.issuedCertificates);
      setTemplate(data.template);
      if (data.template?.certificateType) {
        setCertificateType(data.template.certificateType);
      }
    } catch (err: any) {
      setFeedback({
        type: "error",
        text: err?.message || "Failed to load certificate records.",
      });
    } finally {
      setLoading(false);
    }
  }, [userId]);

  useEffect(() => {
    void loadData();
  }, [loadData]);

  useEffect(() => {
    return () => {
      if (pdfPreviewUrl) {
        URL.revokeObjectURL(pdfPreviewUrl);
      }
    };
  }, [pdfPreviewUrl]);

  const handleSaveOrSubmit = async (targetStatus: "Draft" | "Pending") => {
    setSubmitting(true);
    setFeedback(null);
    setSubmittedConfirmation(null);
    try {
      const saved = await submitCadetCertificateApplication({
        certificateType,
        purpose,
        additionalNotes,
        status: targetStatus,
        applicationId: editingAppId || undefined,
        profileOverrides: {
          cadetNameEnglish: overrideNameEn,
          cadetNumber: overrideCadetNumber,
          batch: overrideBatch,
        },
      });
      setConfirmOpen(false);
      setEditingAppId(null);
      setAdditionalNotes("");
      if (targetStatus === "Pending") {
        setSubmittedConfirmation(saved);
      }
      setFeedback({
        type: "success",
        text:
          targetStatus === "Draft"
            ? `Certificate draft saved (Ref: ${saved.id}).`
            : `Certificate request submitted successfully! Reference Number: ${saved.id}`,
      });
      await loadData();
    } catch (err: any) {
      setConfirmOpen(false);
      setFeedback({
        type: "error",
        text: err?.message || "Could not submit certificate application.",
      });
    } finally {
      setSubmitting(false);
    }
  };

  const handleStartEditRevision = (appItem: CertificateApplication) => {
    setEditingAppId(appItem.id);
    setCertificateType(appItem.certificateType || "Certificate of Endorsement");
    setPurpose(appItem.purpose || CERTIFICATE_PURPOSES[0]);
    setAdditionalNotes(appItem.additionalNotes || "");
    setFeedback(null);
    window.scrollTo({ top: 0, behavior: "smooth" });
  };

  const closeViewingModal = () => {
    if (pdfPreviewUrl) {
      URL.revokeObjectURL(pdfPreviewUrl);
    }
    setPdfPreviewUrl(null);
    setPdfPreviewError(null);
    setPdfPreviewLoading(false);
    setViewingIssued(null);
  };

  const handleOpenViewCertificate = async (cert: IssuedCertificate) => {
    if (pdfPreviewUrl) {
      URL.revokeObjectURL(pdfPreviewUrl);
      setPdfPreviewUrl(null);
    }
    setViewingIssued(cert);
    setPdfPreviewError(null);
    setPdfPreviewMode("pdf");
    if (cert.status !== "Issued") {
      setPdfPreviewMode("sheet");
      setPdfPreviewError("Inline stored PDF preview is restricted to currently valid Issued certificates.");
      return;
    }
    setPdfPreviewLoading(true);
    try {
      const blob = await fetchStoredCertificatePdfBlob(
        cert.certificateId,
        cert.pdfDownloadUrl || cert.pdfStorageUrl,
        { disposition: "inline" }
      );
      if (!blob) {
        setPdfPreviewMode("sheet");
        setPdfPreviewError("Canonical stored PDF is not available yet; showing official sheet view.");
        return;
      }
      const nextObjectUrl = URL.createObjectURL(blob);
      setPdfPreviewUrl(nextObjectUrl);
    } catch {
      setPdfPreviewMode("sheet");
      setPdfPreviewError("Unable to load stored PDF preview; showing official sheet view.");
    } finally {
      setPdfPreviewLoading(false);
    }
  };

  const handleDownloadIssuedPdf = async (cert: IssuedCertificate) => {
    if (cert.status !== "Issued") {
      setFeedback({
        type: "error",
        text: "PDF download is only available for currently valid, issued certificates.",
      });
      return;
    }
    setDownloadingCertId(cert.certificateId);
    setFeedback(null);
    try {
      const serverBlob = await fetchStoredCertificatePdfBlob(
        cert.certificateId,
        cert.pdfDownloadUrl || cert.pdfStorageUrl,
        { disposition: "attachment" }
      );
      if (!serverBlob) {
        throw new Error(
          "Stored canonical PDF is not yet available for this certificate. Please contact the BNCC administration."
        );
      }
      triggerBlobDownload(serverBlob, cert.pdfFileName || `${cert.serialNumber}.pdf`);
    } catch (err: any) {
      setFeedback({
        type: "error",
        text: err?.message || "Unable to download certificate PDF right now.",
      });
    } finally {
      setDownloadingCertId(null);
    }
  };

  const handlePrintIssued = async (cert: IssuedCertificate) => {
    setExportTargetCert(cert);
    await new Promise((r) => setTimeout(r, 220));
    if (hiddenExportRef.current) {
      await printCertificateElement(
        hiddenExportRef.current,
        `${cert.serialNumber} - ${cert.certificateDataSnapshot.cadetNameEnglish}`
      );
    }
    setExportTargetCert(null);
  };

  if (loading) {
    return (
      <div className="bg-white rounded-2xl border border-slate-200 p-10 flex items-center justify-center gap-3 text-slate-600 text-xs font-bold">
        <Loader2 className="w-5 h-5 animate-spin text-[#002147]" />
        <span>Retrieving profile details &amp; certificate records...</span>
      </div>
    );
  }

  const availableTypes =
    Array.isArray(template.enabledCertificateTypes) &&
    template.enabledCertificateTypes.length > 0
      ? template.enabledCertificateTypes
      : ["Certificate of Endorsement"];

  const activeStatuses = new Set<CertificateStatus>([
    "Draft",
    "Pending",
    "Under Review",
    "Revision Required",
    "Approved",
  ]);
  const existingActiveForType = applications.find(
    (a) =>
      activeStatuses.has(a.status) &&
      a.certificateType.trim().toLowerCase() === certificateType.trim().toLowerCase()
  );
  const isDuplicateAllowed = (bundle?.allowDuplicateCertificateTypes || []).some(
    (t) => t.trim().toLowerCase() === certificateType.trim().toLowerCase()
  );
  const blockedByDuplicate = Boolean(
    !editingAppId && existingActiveForType && !isDuplicateAllowed
  );

  return (
    <div className="space-y-6">
      {/* Submission Confirmation & Reference Number Card */}
      {submittedConfirmation && (
        <div className="bg-emerald-50 border-2 border-emerald-400 rounded-2xl p-5 shadow-sm flex flex-col sm:flex-row sm:items-center justify-between gap-4">
          <div className="flex items-start gap-3">
            <div className="w-10 h-10 rounded-xl bg-emerald-600 text-white flex items-center justify-center shrink-0">
              <CheckCircle2 size={20} />
            </div>
            <div className="space-y-1">
              <p className="text-sm font-extrabold text-emerald-950">
                Certificate Application Submitted Successfully
              </p>
              <p className="text-xs text-emerald-900">
                Your application for{" "}
                <strong>{submittedConfirmation.certificateType}</strong> has been forwarded to the
                BNCC Platoon Administration for review and issuance.
              </p>
              <div className="flex flex-wrap items-center gap-3 pt-1 text-xs">
                <span className="px-2.5 py-1 rounded-lg bg-white border border-emerald-300 font-mono font-extrabold text-[#002147]">
                  Reference No: {submittedConfirmation.id}
                </span>
                <span className="px-2.5 py-1 rounded-lg bg-amber-100 border border-amber-300 text-amber-900 font-bold uppercase text-[10px]">
                  Status: {submittedConfirmation.status}
                </span>
              </div>
            </div>
          </div>
          <button
            type="button"
            onClick={() => setSubmittedConfirmation(null)}
            className="self-end sm:self-center text-emerald-800 hover:text-emerald-950 cursor-pointer"
            aria-label="Dismiss confirmation"
          >
            <X size={16} />
          </button>
        </div>
      )}

      {/* Feedback Banner */}
      {feedback && (
        <div
          className={`p-4 rounded-xl border flex items-start justify-between gap-3 text-xs font-semibold ${
            feedback.type === "success"
              ? "bg-emerald-50 border-emerald-300 text-emerald-900"
              : "bg-rose-50 border-rose-300 text-rose-900"
          }`}
        >
          <div className="flex items-center gap-2">
            {feedback.type === "success" ? (
              <CheckCircle2 size={16} className="shrink-0" />
            ) : (
              <AlertTriangle size={16} className="shrink-0" />
            )}
            <span>{feedback.text}</span>
          </div>
          <button
            type="button"
            onClick={() => setFeedback(null)}
            className="text-current opacity-70 hover:opacity-100 cursor-pointer"
          >
            <X size={15} />
          </button>
        </div>
      )}

      {/* SUSPENDED ACCOUNT NOTICE ONLY */}
      {!readOnly && bundle && !bundle.isEligibleCadet && (
        <div className="bg-white rounded-2xl border border-rose-300 shadow-sm overflow-hidden">
          <div className="px-6 py-4 bg-[#002147] text-white flex items-center gap-3">
            <div className="w-10 h-10 rounded-xl bg-rose-500/20 border border-rose-400/40 text-rose-200 flex items-center justify-center">
              <ShieldAlert size={20} />
            </div>
            <div>
              <h2 className="text-sm sm:text-base font-extrabold tracking-tight">
                Account Suspended
              </h2>
              <p className="text-[11px] text-slate-300">
                BNCC Official Certificate Application Portal
              </p>
            </div>
          </div>
          <div className="p-6 space-y-4">
            <div className="p-4 rounded-xl bg-rose-50 border border-rose-200 text-rose-900 text-xs sm:text-sm font-semibold flex items-start gap-3">
              <AlertTriangle size={18} className="shrink-0 mt-0.5 text-rose-600" />
              <div className="space-y-1">
                <p>
                  {bundle.eligibilityReason ||
                    "Your account is currently suspended. Please contact the BNCC administration."}
                </p>
              </div>
            </div>
            <div className="flex flex-wrap items-center gap-3 text-xs">
              <Link
                to="/contact"
                className="px-4 py-2.5 rounded-xl border border-slate-300 text-slate-800 font-bold hover:bg-slate-50"
              >
                Contact BNCC Administration
              </Link>
            </div>
          </div>
        </div>
      )}

      {/* APPLY FOR CERTIFICATE PANEL (Open to all authenticated candidates/cadets) */}
      {!readOnly && bundle && bundle.isEligibleCadet && (
        <div className="bg-white rounded-2xl border border-slate-200 shadow-sm overflow-hidden">
          <div className="px-6 py-4 bg-[#002147] text-white flex flex-wrap items-center justify-between gap-3">
            <div className="flex items-center gap-3">
              <div className="w-10 h-10 rounded-xl bg-[#C5A059]/20 border border-[#C5A059]/40 text-[#C5A059] flex items-center justify-center">
                <Award size={20} />
              </div>
              <div>
                <h2 className="text-sm sm:text-base font-extrabold tracking-tight">
                  {editingAppId
                    ? "Update & Resubmit Certificate Request"
                    : "Apply for Official BNCC Certificate"}
                </h2>
                <p className="text-[11px] text-slate-300">
                  Your cadet details are automatically retrieved from the central portal database.
                </p>
              </div>
            </div>
            <button
              type="button"
              onClick={() => void loadData()}
              className="px-3 py-1.5 rounded-lg bg-white/10 hover:bg-white/20 text-xs font-bold flex items-center gap-1.5 cursor-pointer"
            >
              <RefreshCw size={13} />
              <span>Sync Profile Data</span>
            </button>
          </div>

          <div className="p-6 space-y-6">
            {/* Auto-Retrieved Read-Only Database Snapshot */}
            <div className="bg-slate-50 border border-slate-200 rounded-xl p-4 space-y-3">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <span className="text-[11px] font-extrabold uppercase tracking-wider text-[#002147]">
                  Auto-Retrieved Profile Data (Read-Only)
                </span>
                <span className="text-[10px] font-mono text-slate-500">
                  ID: {bundle.permanentUserId}
                </span>
              </div>

              {bundle.missingFields.length > 0 && (
                <div className="p-3 rounded-lg bg-amber-50 border border-amber-300 text-amber-900 text-xs flex items-start gap-2">
                  <AlertTriangle size={15} className="shrink-0 mt-0.5 text-amber-600" />
                  <div>
                    <span className="font-bold">Missing Profile Information: </span>
                    <span>
                      {bundle.missingFields.join(", ")}. You can still submit your request — the
                      administrator will review and complete any missing details before issuance.
                    </span>
                  </div>
                </div>
              )}

              <div className="flex flex-col md:flex-row gap-4 items-start">
                <div className="w-24 h-28 rounded-lg border border-slate-300 bg-white overflow-hidden shrink-0 flex items-center justify-center">
                  {bundle.cadetPhotoUrl ? (
                    <img
                      src={resolveMediaUrl(bundle.cadetPhotoUrl)}
                      alt={bundle.cadetNameEnglish}
                      className="w-full h-full object-cover object-top"
                    />
                  ) : (
                    <span className="text-[10px] font-bold text-slate-400 text-center px-2">
                      No Profile Photo
                    </span>
                  )}
                </div>

                <div className="flex-1 grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-x-4 gap-y-2.5 text-xs">
                  <div>
                    <p className="text-[10px] font-bold uppercase text-slate-500">
                      Cadet Name (EN)
                    </p>
                    <p className="font-bold text-slate-900">
                      {bundle.cadetNameEnglish || "Not Available"}
                    </p>
                  </div>
                  <div>
                    <p className="text-[10px] font-bold uppercase text-slate-500">
                      Cadet Name (BN)
                    </p>
                    <p className="font-bold text-slate-900">
                      {bundle.cadetNameBangla || "—"}
                    </p>
                  </div>
                  <div>
                    <p className="text-[10px] font-bold uppercase text-slate-500">
                      Cadet Number
                    </p>
                    <p className="font-mono font-bold text-[#002147]">
                      {bundle.cadetNumber || "Pending"}
                    </p>
                  </div>
                  <div>
                    <p className="text-[10px] font-bold uppercase text-slate-500">Current Rank</p>
                    <p className="font-bold text-slate-900">{bundle.currentRank || "Cadet"}</p>
                  </div>
                  <div>
                    <p className="text-[10px] font-bold uppercase text-slate-500">
                      Enrollment Batch
                    </p>
                    <p className="font-bold text-slate-900">{bundle.batch || "Missing"}</p>
                  </div>
                  <div>
                    <p className="text-[10px] font-bold uppercase text-slate-500">
                      Wing &amp; Company
                    </p>
                    <p className="font-bold text-slate-900">
                      {bundle.wing} • {bundle.company}
                    </p>
                  </div>
                  <div>
                    <p className="text-[10px] font-bold uppercase text-slate-500">Battalion</p>
                    <p className="font-bold text-slate-900">{bundle.battalion}</p>
                  </div>
                  <div>
                    <p className="text-[10px] font-bold uppercase text-slate-500">Regiment</p>
                    <p className="font-bold text-slate-900">{bundle.regiment}</p>
                  </div>
                  <div>
                    <p className="text-[10px] font-bold uppercase text-slate-500">Institution</p>
                    <p className="font-bold text-slate-900">{bundle.institution}</p>
                  </div>
                </div>
              </div>
            </div>

            {/* Optional Candidate Basic Info (only needed if missing in profile; Admin will verify & complete) */}
            <div className="grid grid-cols-1 md:grid-cols-3 gap-4">
              <div>
                <label className="block text-xs font-bold text-slate-700 mb-1.5">
                  Candidate / Cadet Full Name (Optional)
                </label>
                <input
                  type="text"
                  value={overrideNameEn}
                  onChange={(e) => setOverrideNameEn(e.target.value)}
                  placeholder="Auto-filled from profile if available"
                  className="w-full px-3.5 py-2.5 rounded-xl border border-slate-300 bg-white text-xs font-semibold text-slate-900 focus:outline-none focus:ring-2 focus:ring-[#002147]"
                />
              </div>
              <div>
                <label className="block text-xs font-bold text-slate-700 mb-1.5">
                  Cadet Number (Optional)
                </label>
                <input
                  type="text"
                  value={overrideCadetNumber}
                  onChange={(e) => setOverrideCadetNumber(e.target.value)}
                  placeholder="Leave blank if unknown — Admin handles"
                  className="w-full px-3.5 py-2.5 rounded-xl border border-slate-300 bg-white text-xs font-mono font-semibold text-slate-900 focus:outline-none focus:ring-2 focus:ring-[#002147]"
                />
              </div>
              <div>
                <label className="block text-xs font-bold text-slate-700 mb-1.5">
                  Enrollment Batch (Optional)
                </label>
                <input
                  type="text"
                  value={overrideBatch}
                  onChange={(e) => setOverrideBatch(e.target.value)}
                  placeholder="e.g., 2024 (Leave blank if unknown)"
                  className="w-full px-3.5 py-2.5 rounded-xl border border-slate-300 bg-white text-xs font-semibold text-slate-900 focus:outline-none focus:ring-2 focus:ring-[#002147]"
                />
              </div>
            </div>

            {/* Minimal Cadet Application Inputs */}
            <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
              <div>
                <label className="block text-xs font-bold text-slate-700 mb-1.5">
                  Certificate Type
                </label>
                <select
                  value={certificateType}
                  onChange={(e) => setCertificateType(e.target.value)}
                  className="w-full px-3.5 py-2.5 rounded-xl border border-slate-300 bg-white text-xs font-semibold text-slate-900 focus:outline-none focus:ring-2 focus:ring-[#002147]"
                >
                  {availableTypes.map((typeOpt) => (
                    <option key={typeOpt} value={typeOpt}>
                      {typeOpt}
                    </option>
                  ))}
                </select>
              </div>

              <div>
                <label className="block text-xs font-bold text-slate-700 mb-1.5">
                  Purpose of Certificate
                </label>
                <select
                  value={purpose}
                  onChange={(e) => setPurpose(e.target.value)}
                  className="w-full px-3.5 py-2.5 rounded-xl border border-slate-300 bg-white text-xs font-semibold text-slate-900 focus:outline-none focus:ring-2 focus:ring-[#002147]"
                >
                  {CERTIFICATE_PURPOSES.map((pOpt) => (
                    <option key={pOpt} value={pOpt}>
                      {pOpt}
                    </option>
                  ))}
                </select>
              </div>
            </div>

            <div>
              <label className="block text-xs font-bold text-slate-700 mb-1.5">
                Additional Notes for Administrator (Optional)
              </label>
              <textarea
                rows={2}
                value={additionalNotes}
                onChange={(e) => setAdditionalNotes(e.target.value)}
                placeholder="Example: Needed for upcoming Bangladesh Army officer recruitment board submission..."
                className="w-full px-3.5 py-2.5 rounded-xl border border-slate-300 bg-white text-xs text-slate-900 focus:outline-none focus:ring-2 focus:ring-[#002147]"
              />
            </div>

            {blockedByDuplicate && existingActiveForType && (
              <div className="p-4 rounded-xl bg-amber-50 border border-amber-300 text-amber-950 text-xs flex flex-col sm:flex-row sm:items-center justify-between gap-3">
                <div className="flex items-start gap-2.5">
                  <AlertTriangle size={16} className="shrink-0 mt-0.5 text-amber-600" />
                  <div>
                    <p className="font-extrabold">
                      Active Application Already Exists ({existingActiveForType.status})
                    </p>
                    <p className="mt-0.5">
                      You already have an active <strong>{certificateType}</strong> request
                      (Reference: <strong className="font-mono">{existingActiveForType.id}</strong>).
                      Duplicate applications for the same certificate type are blocked unless an
                      administrator permits another request.
                    </p>
                  </div>
                </div>
                {(existingActiveForType.status === "Draft" ||
                  existingActiveForType.status === "Revision Required") && (
                  <button
                    type="button"
                    onClick={() => handleStartEditRevision(existingActiveForType)}
                    className="px-3.5 py-2 rounded-xl bg-[#002147] text-white font-bold shrink-0 cursor-pointer"
                  >
                    Continue Existing Request
                  </button>
                )}
              </div>
            )}

            <div className="flex flex-wrap items-center justify-between gap-3 pt-1">
              <div className="text-[11px] text-slate-500 flex items-center gap-1.5">
                <Clock size={14} className="text-[#002147]" />
                <span>
                  Certificates require formal approval &amp; verification by the Platoon
                  Administrator before issuance.
                </span>
              </div>

              <div className="flex flex-wrap items-center gap-2.5">
                {editingAppId && (
                  <button
                    type="button"
                    onClick={() => {
                      setEditingAppId(null);
                      setAdditionalNotes("");
                    }}
                    className="px-4 py-2.5 rounded-xl border border-slate-300 text-xs font-bold text-slate-700 hover:bg-slate-100 cursor-pointer"
                  >
                    Cancel Edit
                  </button>
                )}
                <button
                  type="button"
                  disabled={submitting || blockedByDuplicate}
                  onClick={() => void handleSaveOrSubmit("Draft")}
                  className="px-4 py-2.5 rounded-xl border border-[#002147] text-[#002147] hover:bg-slate-50 text-xs font-bold disabled:opacity-50 cursor-pointer"
                >
                  Save as Draft
                </button>
                <button
                  type="button"
                  disabled={submitting || blockedByDuplicate}
                  onClick={() => setConfirmOpen(true)}
                  className="px-5 py-2.5 rounded-xl bg-[#002147] hover:bg-[#001836] text-white text-xs font-extrabold flex items-center gap-2 disabled:opacity-50 cursor-pointer"
                >
                  <Send size={14} className="text-[#C5A059]" />
                  <span>{editingAppId ? "Resubmit Request" : "Submit Request"}</span>
                </button>
              </div>
            </div>
          </div>
        </div>
      )}

      {/* MY ISSUED CERTIFICATES */}
      <div className="bg-white rounded-2xl border border-slate-200 shadow-sm overflow-hidden">
        <div className="px-6 py-4 border-b border-slate-200 flex items-center justify-between gap-3">
          <div className="flex items-center gap-2.5">
            <FileCheck2 size={18} className="text-emerald-700" />
            <h3 className="text-sm font-extrabold text-[#002147]">
              Official Issued Certificates ({issuedCertificates.length})
            </h3>
          </div>
          <Link
            to="/verify-certificate"
            className="text-xs font-bold text-[#002147] hover:text-[#C5A059] inline-flex items-center gap-1"
          >
            <span>Public Certificate Verification</span>
            <ExternalLink size={13} />
          </Link>
        </div>

        {issuedCertificates.length === 0 ? (
          <div className="p-8 text-center text-xs text-slate-500">
            No official BNCC certificates have been issued to this profile yet.
          </div>
        ) : (
          <div className="divide-y divide-slate-200">
            {issuedCertificates.map((cert) => {
              const isRevoked = cert.status === "Revoked";
              return (
                <div
                  key={cert.certificateId}
                  className="p-5 flex flex-col lg:flex-row lg:items-center justify-between gap-4 hover:bg-slate-50/70"
                >
                  <div className="space-y-1.5 min-w-0">
                    <div className="flex flex-wrap items-center gap-2">
                      <span className="text-sm font-extrabold text-[#002147]">
                        {cert.certificateDataSnapshot?.certificateTitle || cert.certificateType}
                      </span>
                      <span
                        className={`px-2 py-0.5 rounded-md border text-[10px] font-extrabold uppercase ${
                          isRevoked
                            ? "bg-rose-50 text-rose-800 border-rose-300"
                            : "bg-emerald-50 text-emerald-800 border-emerald-300"
                        }`}
                      >
                        {isRevoked ? "REVOKED" : "ISSUED • APPROVED"}
                      </span>
                      <span className="px-2 py-0.5 rounded bg-slate-100 text-slate-700 text-[10px] font-mono font-bold">
                        Rev {cert.revisionNumber || 1}
                      </span>
                    </div>

                    <div className="flex flex-wrap items-center gap-x-4 gap-y-1 text-xs text-slate-600">
                      <span>
                        Certificate ID:{" "}
                        <strong className="font-mono text-slate-900">
                          {cert.certificateId}
                        </strong>
                      </span>
                      <span>
                        Serial:{" "}
                        <strong className="font-mono text-slate-900">
                          {cert.serialNumber}
                        </strong>
                      </span>
                      <span>
                        Rank:{" "}
                        <strong className="text-slate-900">
                          {cert.certificateDataSnapshot.cadetRank}
                        </strong>
                      </span>
                      <span>
                        Issue Date: <strong>{cert.issueDate}</strong>
                      </span>
                    </div>

                    {isRevoked && cert.revocationReason && (
                      <p className="text-xs text-rose-700 font-semibold flex items-center gap-1.5">
                        <ShieldAlert size={14} />
                        Revocation Reason: {cert.revocationReason}
                      </p>
                    )}
                  </div>

                  <div className="flex flex-wrap items-center gap-2 shrink-0">
                    <button
                      type="button"
                      onClick={() => void handleOpenViewCertificate(cert)}
                      className="px-3 py-2 rounded-xl border border-slate-300 bg-white hover:bg-slate-100 text-xs font-bold text-slate-800 flex items-center gap-1.5 cursor-pointer"
                    >
                      <Eye size={14} />
                      <span>View</span>
                    </button>
                    <button
                      type="button"
                      disabled={isRevoked || downloadingCertId === cert.certificateId}
                      onClick={() => void handleDownloadIssuedPdf(cert)}
                      title={
                        isRevoked
                          ? "Download disabled for revoked certificates"
                          : "Download official stored PDF"
                      }
                      className="px-3.5 py-2 rounded-xl bg-[#002147] hover:bg-[#001836] text-white text-xs font-bold flex items-center gap-1.5 disabled:opacity-50 cursor-pointer"
                    >
                      {downloadingCertId === cert.certificateId ? (
                        <Loader2 size={14} className="animate-spin" />
                      ) : (
                        <Download size={14} className="text-[#C5A059]" />
                      )}
                      <span>Download PDF</span>
                    </button>
                    <button
                      type="button"
                      onClick={() => void handlePrintIssued(cert)}
                      className="px-3 py-2 rounded-xl border border-slate-300 bg-white hover:bg-slate-100 text-xs font-bold text-slate-800 flex items-center gap-1.5 cursor-pointer"
                    >
                      <Printer size={14} />
                      <span>Print</span>
                    </button>
                    <Link
                      to={`/verify-certificate/${encodeURIComponent(cert.certificateId)}`}
                      className="px-3 py-2 rounded-xl border border-emerald-300 bg-emerald-50 hover:bg-emerald-100 text-xs font-bold text-emerald-800 flex items-center gap-1.5"
                    >
                      <ExternalLink size={13} />
                      <span>Verify</span>
                    </Link>
                  </div>
                </div>
              );
            })}
          </div>
        )}
      </div>

      {/* MY APPLICATIONS HISTORY */}
      <div className="bg-white rounded-2xl border border-slate-200 shadow-sm overflow-hidden">
        <div className="px-6 py-4 border-b border-slate-200 flex items-center gap-2.5">
          <FileText size={18} className="text-[#002147]" />
          <h3 className="text-sm font-extrabold text-[#002147]">
            My Certificate Applications ({applications.length})
          </h3>
        </div>

        {applications.length === 0 ? (
          <div className="p-8 text-center text-xs text-slate-500">
            No certificate applications submitted yet.
          </div>
        ) : (
          <div className="divide-y divide-slate-200">
            {applications.map((appItem) => (
              <div
                key={appItem.id}
                className="p-5 flex flex-col sm:flex-row sm:items-center justify-between gap-3"
              >
                <div className="space-y-1">
                  <div className="flex flex-wrap items-center gap-2">
                    <span className="text-xs font-extrabold text-slate-900">
                      {appItem.certificateType}
                    </span>
                    <span
                      className={`px-2 py-0.5 rounded-md border text-[10px] font-extrabold uppercase ${
                        STATUS_BADGE_STYLE[appItem.status] || STATUS_BADGE_STYLE.Pending
                      }`}
                    >
                      {appItem.status}
                    </span>
                  </div>
                  <p className="text-xs text-slate-600">
                    Purpose: <strong className="text-slate-800">{appItem.purpose}</strong>
                  </p>
                  <p className="text-[11px] font-mono text-slate-400">
                    Application ID: {appItem.id} · Updated:{" "}
                    {new Date(appItem.updatedAt).toLocaleDateString("en-GB")}
                  </p>
                  {(appItem.rejectionOrRevisionReason || appItem.adminReviewNotes) && (
                    <div className="mt-2 p-2.5 rounded-lg bg-amber-50 border border-amber-200 text-xs text-amber-900">
                      <strong>Administrator Note: </strong>
                      {appItem.rejectionOrRevisionReason || appItem.adminReviewNotes}
                    </div>
                  )}
                </div>

                {!readOnly &&
                  (appItem.status === "Draft" || appItem.status === "Revision Required") && (
                    <button
                      type="button"
                      onClick={() => handleStartEditRevision(appItem)}
                      className="px-3.5 py-2 rounded-xl border border-[#002147] text-[#002147] hover:bg-[#002147] hover:text-white text-xs font-bold flex items-center gap-1.5 self-start cursor-pointer"
                    >
                      <Edit3 size={13} />
                      <span>Edit &amp; Resubmit</span>
                    </button>
                  )}
              </div>
            ))}
          </div>
        )}
      </div>

      {/* CONFIRM SUBMISSION MODAL */}
      {confirmOpen && (
        <div className="fixed inset-0 z-50 bg-slate-950/60 backdrop-blur-xs flex items-center justify-center p-4">
          <div className="bg-white rounded-2xl border border-slate-200 max-w-md w-full p-6 space-y-4 shadow-2xl">
            <div className="flex items-center gap-3">
              <div className="w-10 h-10 rounded-xl bg-[#002147] text-[#C5A059] flex items-center justify-center">
                <Award size={20} />
              </div>
              <div>
                <h3 className="text-base font-extrabold text-[#002147]">
                  Confirm Certificate Request
                </h3>
                <p className="text-xs text-slate-500">
                  Cox’s Bazar City College BNCC Platoon (Army Wing)
                </p>
              </div>
            </div>
            <p className="text-xs text-slate-700 leading-relaxed">
              You are submitting a request for <strong>{certificateType}</strong> for the purpose
              of <strong>{purpose}</strong>. An authorized Platoon Administrator will review your
              profile information and approve the official certificate before issuance.
            </p>
            <div className="flex justify-end gap-2.5 pt-2">
              <button
                type="button"
                onClick={() => setConfirmOpen(false)}
                className="px-4 py-2 rounded-xl border border-slate-300 text-xs font-bold text-slate-700 cursor-pointer"
              >
                Cancel
              </button>
              <button
                type="button"
                disabled={submitting}
                onClick={() => void handleSaveOrSubmit("Pending")}
                className="px-5 py-2 rounded-xl bg-[#002147] text-white text-xs font-extrabold flex items-center gap-2 disabled:opacity-50 cursor-pointer"
              >
                {submitting && <Loader2 size={14} className="animate-spin" />}
                <span>Confirm &amp; Submit</span>
              </button>
            </div>
          </div>
        </div>
      )}

      {/* VIEW ISSUED CERTIFICATE MODAL (Stored Canonical PDF + Official Sheet Toggle) */}
      {viewingIssued && (
        <div className="fixed inset-0 z-50 bg-slate-950/80 backdrop-blur-xs flex items-center justify-center p-3 sm:p-6">
          <div className="bg-white rounded-2xl border border-slate-300 max-w-6xl w-full max-h-[95vh] flex flex-col overflow-hidden shadow-2xl">
            <div className="px-5 py-3.5 bg-[#002147] text-white flex flex-wrap items-center justify-between gap-3">
              <div>
                <p className="text-sm font-extrabold">
                  {viewingIssued.certificateDataSnapshot?.certificateTitle || viewingIssued.certificateType} · {viewingIssued.serialNumber}
                </p>
                <p className="text-[11px] text-slate-300">
                  ID: {viewingIssued.certificateId} · Status: {viewingIssued.status} · Issued: {viewingIssued.issueDate}
                </p>
              </div>
              <div className="flex flex-wrap items-center gap-2">
                <div className="inline-flex rounded-lg bg-white/10 p-0.5 text-[11px] font-bold">
                  <button
                    type="button"
                    disabled={!pdfPreviewUrl}
                    onClick={() => setPdfPreviewMode("pdf")}
                    className={`px-2.5 py-1 rounded-md cursor-pointer disabled:opacity-40 ${
                      pdfPreviewMode === "pdf" ? "bg-[#C5A059] text-[#002147]" : "text-white"
                    }`}
                  >
                    Stored PDF
                  </button>
                  <button
                    type="button"
                    onClick={() => setPdfPreviewMode("sheet")}
                    className={`px-2.5 py-1 rounded-md cursor-pointer ${
                      pdfPreviewMode === "sheet" ? "bg-[#C5A059] text-[#002147]" : "text-white"
                    }`}
                  >
                    Sheet View
                  </button>
                </div>
                <button
                  type="button"
                  disabled={viewingIssued.status !== "Issued" || downloadingCertId === viewingIssued.certificateId}
                  onClick={() => void handleDownloadIssuedPdf(viewingIssued)}
                  className="px-3.5 py-1.5 rounded-lg bg-[#C5A059] text-[#002147] text-xs font-extrabold flex items-center gap-1.5 disabled:opacity-50 cursor-pointer"
                >
                  <Download size={14} />
                  <span>Download PDF</span>
                </button>
                <button
                  type="button"
                  onClick={() => {
                    if (modalPreviewRef.current) {
                      void printCertificateElement(
                        modalPreviewRef.current,
                        viewingIssued.serialNumber
                      );
                    } else {
                      void handlePrintIssued(viewingIssued);
                    }
                  }}
                  className="px-3.5 py-1.5 rounded-lg bg-white/10 hover:bg-white/20 text-white text-xs font-bold flex items-center gap-1.5 cursor-pointer"
                >
                  <Printer size={14} />
                  <span>Print</span>
                </button>
                <button
                  type="button"
                  onClick={closeViewingModal}
                  className="p-1.5 rounded-lg hover:bg-white/15 text-slate-300 hover:text-white cursor-pointer"
                >
                  <XCircle size={18} />
                </button>
              </div>
            </div>

            {pdfPreviewError && (
              <div className="px-5 py-2 bg-amber-50 border-b border-amber-200 text-amber-900 text-xs font-semibold">
                {pdfPreviewError}
              </div>
            )}

            <div className="flex-1 overflow-auto p-4 sm:p-6 bg-slate-200 flex items-center justify-center min-h-[65vh]">
              {pdfPreviewLoading ? (
                <div className="flex items-center gap-2.5 text-slate-700 text-xs font-bold">
                  <Loader2 size={18} className="animate-spin text-[#002147]" />
                  <span>Loading stored official PDF...</span>
                </div>
              ) : pdfPreviewMode === "pdf" && pdfPreviewUrl ? (
                <iframe
                  src={pdfPreviewUrl}
                  title={`Stored PDF ${viewingIssued.serialNumber}`}
                  className="w-full h-[74vh] rounded-xl border border-slate-300 bg-white shadow-xl"
                />
              ) : (
                <div className="shadow-2xl overflow-x-auto max-w-full">
                  <CertificateRenderer
                    ref={modalPreviewRef}
                    draft={viewingIssued.certificateDataSnapshot}
                    template={template}
                    certificateId={viewingIssued.certificateId}
                    isRevoked={viewingIssued.status === "Revoked"}
                    scale={0.78}
                  />
                </div>
              )}
            </div>
          </div>
        </div>
      )}

      {/* Hidden Full-Resolution Sheet for Exact Snapshot PDF Export / Print */}
      {exportTargetCert && (
        <div
          aria-hidden="true"
          style={{
            position: "fixed",
            left: "-99999px",
            top: 0,
            pointerEvents: "none",
            zIndex: -1,
          }}
        >
          <CertificateRenderer
            ref={hiddenExportRef}
            draft={exportTargetCert.certificateDataSnapshot}
            template={template}
            certificateId={exportTargetCert.certificateId}
            isRevoked={exportTargetCert.status === "Revoked"}
            scale={1}
          />
        </div>
      )}
    </div>
  );
};
