import React, { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { Link } from "react-router-dom";
import {
  AlertTriangle,
  Award,
  CheckCircle2,
  ClipboardList,
  Download,
  ExternalLink,
  Eye,
  FileCheck2,
  FileText,
  History,
  Link2,
  Loader2,
  Plus,
  Printer,
  QrCode,
  RefreshCw,
  RotateCcw,
  Save,
  Search,
  Settings2,
  ShieldAlert,
  ShieldCheck,
  Upload,
  UserPlus,
  X,
  XCircle,
} from "lucide-react";
import { QRCodeSVG } from "qrcode.react";
import {
  CERTIFICATE_PURPOSES,
  CERTIFICATE_RANK_OPTIONS,
  DEFAULT_BNCC_LOGO_PATH,
  DEFAULT_CERTIFICATE_TEMPLATE,
  DEFAULT_COLLEGE_LOGO_PATH,
  buildDefaultCertificateDraft,
  computeMissingCertificateFields,
  isValidCustomQrUrl,
  renderCertificateBodyTemplate,
  resolveCertificateQrUrl,
} from "../../lib/certificateTemplates";
import { listRegisteredUsersAndCadets } from "../../services/cadetSystemService";
import type { CadetProfileRecord, UserAccountRecord } from "../../types/cadetProfile";
import {
  adminApproveAndIssueCertificate,
  adminDirectGenerateCertificate,
  adminReissueCertificate,
  adminRevokeCertificate,
  adminSaveCertificateApplication,
  adminSetDuplicateAllowance,
  adminUpdateCertificateTemplate,
  adminUpdateIssuedCertificateQr,
  DuplicateOverrideEntry,
  fetchStoredCertificatePdfBlob,
  getAdminCadetAutoFillBundle,
  getAdminCertificatesOverview,
  logCertificateAuditEvent,
  storeCertificatePdfPermanent,
} from "../../services/certificateService";
import type {
  CertificateApplication,
  CertificateAuditEntry,
  CertificateDraftData,
  CertificateOverviewStats,
  CertificateStatus,
  CertificateTemplate,
  IssuedCertificate,
  RankUpdateScope,
} from "../../types/certificate";
import {
  CandidatePhotoLoadError,
  printCertificateElement,
  renderCertificateElementToPdf,
  resolveImageToSafePngDataUrl,
  triggerBlobDownload,
} from "../../utils/certificatePdf";
import { CertificateRenderer } from "../certificates/CertificateRenderer";

interface CertificateManagementWorkspaceProps {
  onNotify?: (msg: string, type?: "success" | "error") => void;
}

type WorkspaceTab = "applications" | "issued" | "template" | "audit";

const STATUS_FILTERS: Array<"ALL" | CertificateStatus> = [
  "ALL",
  "Pending",
  "Under Review",
  "Revision Required",
  "Issued",
  "Rejected",
  "Draft",
];

function statusPillClass(status: string): string {
  switch (status) {
    case "Issued":
    case "Approved":
      return "bg-emerald-500/20 text-emerald-300 border-emerald-500/40";
    case "Pending":
      return "bg-amber-500/20 text-amber-300 border-amber-500/40";
    case "Under Review":
      return "bg-sky-500/20 text-sky-300 border-sky-500/40";
    case "Revision Required":
      return "bg-orange-500/20 text-orange-300 border-orange-500/40";
    case "Rejected":
    case "Revoked":
      return "bg-rose-500/20 text-rose-300 border-rose-500/40";
    default:
      return "bg-slate-500/20 text-slate-300 border-slate-500/40";
  }
}

export const CertificateManagementWorkspace: React.FC<
  CertificateManagementWorkspaceProps
> = ({ onNotify }) => {
  const [loading, setLoading] = useState(true);
  const [subTab, setSubTab] = useState<WorkspaceTab>("applications");
  const [stats, setStats] = useState<CertificateOverviewStats>({
    totalApplications: 0,
    draftCount: 0,
    pendingCount: 0,
    underReviewCount: 0,
    revisionRequiredCount: 0,
    approvedCount: 0,
    issuedCount: 0,
    rejectedCount: 0,
    revokedCount: 0,
  });
  const [applications, setApplications] = useState<
    Array<
      CertificateApplication & {
        liveProfileRank?: string;
        liveProfilePhotoUrl?: string;
        liveMissingFields?: string[];
      }
    >
  >([]);
  const [issuedCertificates, setIssuedCertificates] = useState<IssuedCertificate[]>([]);
  const [activeTemplate, setActiveTemplate] = useState<CertificateTemplate>(
    DEFAULT_CERTIFICATE_TEMPLATE
  );
  const [duplicateOverrides, setDuplicateOverrides] = useState<DuplicateOverrideEntry[]>([]);
  const [auditLogs, setAuditLogs] = useState<CertificateAuditEntry[]>([]);

  // Filters
  const [searchQuery, setSearchQuery] = useState("");
  const [statusFilter, setStatusFilter] = useState<"ALL" | CertificateStatus>("ALL");

  // Selected Application & 20-Field Editor
  const [selectedAppId, setSelectedAppId] = useState<string | null>(null);
  const [editDraft, setEditDraft] = useState<CertificateDraftData | null>(null);
  const [editRankScope, setEditRankScope] = useState<RankUpdateScope>("certificate_only");
  const [editReviewNotes, setEditReviewNotes] = useState("");
  const [revisionReason, setRevisionReason] = useState("");
  const [allowMissingPhotoOverride, setAllowMissingPhotoOverride] = useState(false);
  const [directAllowMissingPhoto, setDirectAllowMissingPhoto] = useState(false);
  const [photoErrorState, setPhotoErrorState] = useState<{
    context: "approve" | "direct" | "reissue" | "qr_update";
    message: string;
    sourceUrl: string;
  } | null>(null);
  const [retryingPhoto, setRetryingPhoto] = useState(false);
  const [busyAction, setBusyAction] = useState<string | null>(null);

  // Direct Generate Certificate Modal State
  const [directModalOpen, setDirectModalOpen] = useState(false);
  const [directMode, setDirectMode] = useState<"member" | "manual">("member");
  const [directoryLoading, setDirectoryLoading] = useState(false);
  const [directoryUsers, setDirectoryUsers] = useState<UserAccountRecord[]>([]);
  const [directoryCadets, setDirectoryCadets] = useState<CadetProfileRecord[]>([]);
  const [memberSearch, setMemberSearch] = useState("");
  const [selectedMemberUid, setSelectedMemberUid] = useState("");
  const [directDraft, setDirectDraft] = useState<CertificateDraftData | null>(null);
  const [directRankScope, setDirectRankScope] =
    useState<RankUpdateScope>("certificate_only");
  const [directAdminNotes, setDirectAdminNotes] = useState("");

  // Template Editor State
  const [templateDraft, setTemplateDraft] = useState<CertificateTemplate>(
    DEFAULT_CERTIFICATE_TEMPLATE
  );

  // Issued View / QR Editor / Reissue / Revoke Modals
  const [viewingIssued, setViewingIssued] = useState<IssuedCertificate | null>(null);
  const [qrEditMode, setQrEditMode] = useState<"auto" | "custom">("auto");
  const [qrEditCustomUrl, setQrEditCustomUrl] = useState("");
  const [reissuingCert, setReissuingCert] = useState<IssuedCertificate | null>(null);
  const [reissueDraft, setReissueDraft] = useState<CertificateDraftData | null>(null);
  const [reissueReason, setReissueReason] = useState("");
  const [reissueRankScope, setReissueRankScope] =
    useState<RankUpdateScope>("certificate_only");
  const [revokingCert, setRevokingCert] = useState<IssuedCertificate | null>(null);
  const [revokeReason, setRevokeReason] = useState("");

  // Full-resolution offscreen render target for crisp PDF generation & upload
  const fullPdfExportRef = useRef<HTMLDivElement>(null);
  const [pdfRenderState, setPdfRenderState] = useState<{
    draft: CertificateDraftData;
    certificateId: string;
    isRevoked?: boolean;
  } | null>(null);
  const modalPreviewRef = useRef<HTMLDivElement>(null);
  const appPreviewRef = useRef<HTMLDivElement>(null);

  const notify = (text: string, type: "success" | "error" = "success") => {
    onNotify?.(text, type);
  };

  const loadOverview = useCallback(async (preserveSelection = true) => {
    setLoading(true);
    try {
      const res = await getAdminCertificatesOverview();
      setStats(res.stats);
      setApplications(res.applications);
      setIssuedCertificates(res.issuedCertificates);
      setActiveTemplate(res.activeTemplate);
      setTemplateDraft(res.activeTemplate);
      setDuplicateOverrides(res.duplicateOverrides || []);
      setAuditLogs(res.auditLogs);

      if (!preserveSelection || !selectedAppId) {
        const firstPending =
          res.applications.find((a) => a.status === "Pending") || res.applications[0];
        if (firstPending) {
          setSelectedAppId(firstPending.id);
          setEditDraft({ ...firstPending.draftData });
          setEditRankScope(firstPending.rankScope || "certificate_only");
          setEditReviewNotes(firstPending.adminReviewNotes || "");
          setRevisionReason(firstPending.rejectionOrRevisionReason || "");
          setAllowMissingPhotoOverride(false);
          setPhotoErrorState(null);
        }
      }
    } catch (err: any) {
      notify(err?.message || "Failed to load certificate overview.", "error");
    } finally {
      setLoading(false);
    }
  }, [selectedAppId]);

  useEffect(() => {
    void loadOverview(false);
  }, []);

  const selectedApp = useMemo(
    () => applications.find((a) => a.id === selectedAppId) || null,
    [applications, selectedAppId]
  );

  const handleSelectApplication = (appItem: CertificateApplication) => {
    setSelectedAppId(appItem.id);
    setEditDraft({ ...appItem.draftData });
    setEditRankScope(appItem.rankScope || "certificate_only");
    setEditReviewNotes(appItem.adminReviewNotes || "");
    setRevisionReason(appItem.rejectionOrRevisionReason || "");
    setAllowMissingPhotoOverride(false);
    setPhotoErrorState(null);
  };

  const filteredApplications = useMemo(() => {
    const q = searchQuery.trim().toLowerCase();
    return applications.filter((a) => {
      if (statusFilter !== "ALL" && a.status !== statusFilter) return false;
      if (!q) return true;
      return (
        a.id.toLowerCase().includes(q) ||
        a.cadetNumber.toLowerCase().includes(q) ||
        a.draftData.cadetNameEnglish.toLowerCase().includes(q) ||
        a.purpose.toLowerCase().includes(q)
      );
    });
  }, [applications, searchQuery, statusFilter]);

  const filteredIssued = useMemo(() => {
    const q = searchQuery.trim().toLowerCase();
    return issuedCertificates.filter((c) => {
      if (!q) return true;
      return (
        c.certificateId.toLowerCase().includes(q) ||
        c.serialNumber.toLowerCase().includes(q) ||
        c.cadetNumber.toLowerCase().includes(q) ||
        c.certificateDataSnapshot.cadetNameEnglish.toLowerCase().includes(q)
      );
    });
  }, [issuedCertificates, searchQuery]);

  const missingInEditor = useMemo(
    () => (editDraft ? computeMissingCertificateFields(editDraft) : []),
    [editDraft]
  );

  const updateDraftField = <K extends keyof CertificateDraftData>(
    key: K,
    value: CertificateDraftData[K]
  ) => {
    setEditDraft((prev) => (prev ? { ...prev, [key]: value } : prev));
  };

  const handleRefreshFromLatestProfile = async () => {
    if (!selectedApp || !editDraft) return;
    setBusyAction("refresh_profile");
    try {
      const { bundle, template } = await getAdminCadetAutoFillBundle(selectedApp.userId);
      const updatedFields: CertificateDraftData = {
        ...editDraft,
        cadetNameEnglish: bundle.cadetNameEnglish || editDraft.cadetNameEnglish,
        cadetNameBangla: bundle.cadetNameBangla || editDraft.cadetNameBangla,
        cadetNumber: bundle.cadetNumber || editDraft.cadetNumber,
        cadetRank: bundle.currentRank || editDraft.cadetRank,
        batch: bundle.batch || editDraft.batch,
        platoon: bundle.platoon || editDraft.platoon,
        wing: bundle.wing || editDraft.wing,
        battalion: bundle.battalion || editDraft.battalion,
        regiment: bundle.regiment || editDraft.regiment,
        company: bundle.company || editDraft.company,
        institution: bundle.institution || editDraft.institution,
        cadetPhotoUrl: bundle.cadetPhotoUrl || editDraft.cadetPhotoUrl,
      };
      updatedFields.certificateBody = renderCertificateBodyTemplate(
        template.bodyTemplate,
        updatedFields
      );
      setEditDraft(updatedFields);
      notify("Refreshed draft fields from latest cadet database profile.");
    } catch (err: any) {
      notify(err?.message || "Could not refresh profile data.", "error");
    } finally {
      setBusyAction(null);
    }
  };

  const handleResetBodyTemplate = () => {
    if (!editDraft) return;
    updateDraftField(
      "certificateBody",
      renderCertificateBodyTemplate(activeTemplate.bodyTemplate, editDraft)
    );
    notify("Certificate body re-populated from active template placeholders.");
  };

  const handleSaveApplicationChanges = async (nextStatus?: CertificateStatus) => {
    if (!selectedApp || !editDraft) return;
    if (
      (nextStatus === "Revision Required" || nextStatus === "Rejected") &&
      !revisionReason.trim()
    ) {
      notify(
        `Please enter a reason before marking "${nextStatus}".`,
        "error"
      );
      return;
    }

    setBusyAction(nextStatus || "save");
    try {
      const saved = await adminSaveCertificateApplication({
        applicationId: selectedApp.id,
        draftData: editDraft,
        status: nextStatus || selectedApp.status,
        rankScope: editRankScope,
        adminReviewNotes: editReviewNotes,
        rejectionOrRevisionReason: revisionReason,
        applicationFallback: selectedApp,
      });
      setEditDraft({ ...saved.draftData });
      notify(
        nextStatus
          ? `Application status updated to "${saved.status}".`
          : "Certificate edits saved cleanly."
      );
      await loadOverview(true);
    } catch (err: any) {
      notify(err?.message || "Failed to save changes.", "error");
    } finally {
      setBusyAction(null);
    }
  };

  const validateQrSettings = (draft: CertificateDraftData): string | null => {
    if ((draft.qrMode || "auto") === "custom") {
      const check = isValidCustomQrUrl(draft.customQrUrl || "");
      if (!check.valid) {
        return check.error || "Please enter a valid Custom QR URL starting with https:// or http://.";
      }
    }
    return null;
  };

  const renderAndStoreCanonicalPdf = async (params: {
    draft: CertificateDraftData;
    certificateId: string;
    ownerUid: string;
    serialNumber: string;
    isRevoked?: boolean;
    context: "approve" | "direct" | "reissue" | "qr_update";
  }) => {
    const rawPhotoUrl = String(params.draft.cadetPhotoUrl || "").trim();
    if (rawPhotoUrl) {
      try {
        await resolveImageToSafePngDataUrl(rawPhotoUrl);
      } catch (photoErr: any) {
        const msg =
          photoErr?.message ||
          "Candidate photograph failed to load cleanly. Please retry loading or upload a new photo.";
        setPhotoErrorState({
          context: params.context,
          message: msg,
          sourceUrl: rawPhotoUrl,
        });
        void logCertificateAuditEvent({
          action: "CANDIDATE_PHOTO_LOADING_ERROR",
          targetType: "certificate",
          targetId: params.certificateId,
          userId: params.ownerUid,
          cadetNumber: params.draft.cadetNumber,
          summary: `Candidate photo failed to load for ${params.serialNumber}: ${msg}`,
        });
        throw new CandidatePhotoLoadError(msg, rawPhotoUrl);
      }
    }

    setPdfRenderState({
      draft: params.draft,
      certificateId: params.certificateId,
      isRevoked: params.isRevoked,
    });
    await new Promise((r) => setTimeout(r, 360));
    if (!fullPdfExportRef.current) {
      throw new Error("Certificate PDF renderer element failed to mount.");
    }

    try {
      const rendered = await renderCertificateElementToPdf(
        fullPdfExportRef.current,
        `${params.serialNumber}.pdf`
      );
      const stored = await storeCertificatePdfPermanent({
        certificateId: params.certificateId,
        ownerUid: params.ownerUid,
        pdfBlob: rendered.pdfBlob,
        pdfDataUri: rendered.pdfDataUri,
      });
      return stored;
    } catch (err: any) {
      if (err instanceof CandidatePhotoLoadError || err?.name === "CandidatePhotoLoadError") {
        setPhotoErrorState({
          context: params.context,
          message: err.message,
          sourceUrl: rawPhotoUrl || err.sourceUrl || "",
        });
        void logCertificateAuditEvent({
          action: "CANDIDATE_PHOTO_LOADING_ERROR",
          targetType: "certificate",
          targetId: params.certificateId,
          userId: params.ownerUid,
          cadetNumber: params.draft.cadetNumber,
          summary: `Candidate photo capture failed for ${params.serialNumber}: ${err.message}`,
        });
        throw err;
      }
      const errMsg = err?.message || "Canonical PDF generation or storage failed.";
      void logCertificateAuditEvent({
        action: "PDF_STORAGE_FAILURE",
        targetType: "certificate",
        targetId: params.certificateId,
        userId: params.ownerUid,
        cadetNumber: params.draft.cadetNumber,
        summary: `PDF storage failure for ${params.serialNumber}: ${errMsg}`,
      });
      throw new Error(`Approval blocked: ${errMsg}`);
    }
  };

  const handleRetryCandidatePhoto = async (
    context: "approve" | "direct" | "reissue" | "qr_update"
  ) => {
    const sourceUrl =
      photoErrorState?.sourceUrl ||
      (context === "approve"
        ? editDraft?.cadetPhotoUrl
        : context === "direct"
          ? directDraft?.cadetPhotoUrl
          : context === "reissue"
            ? reissueDraft?.cadetPhotoUrl
            : viewingIssued?.certificateDataSnapshot.cadetPhotoUrl) ||
      "";
    if (!sourceUrl.trim()) {
      notify("No candidate photo URL is set to retry.", "error");
      return;
    }
    setRetryingPhoto(true);
    try {
      const safePngDataUrl = await resolveImageToSafePngDataUrl(sourceUrl.trim());
      if (context === "approve") {
        setEditDraft((prev) => (prev ? { ...prev, cadetPhotoUrl: safePngDataUrl } : prev));
      } else if (context === "direct") {
        setDirectDraft((prev) => (prev ? { ...prev, cadetPhotoUrl: safePngDataUrl } : prev));
      } else if (context === "reissue") {
        setReissueDraft((prev) => (prev ? { ...prev, cadetPhotoUrl: safePngDataUrl } : prev));
      } else if (context === "qr_update" && viewingIssued) {
        setViewingIssued((prev) =>
          prev
            ? {
                ...prev,
                certificateDataSnapshot: {
                  ...prev.certificateDataSnapshot,
                  cadetPhotoUrl: safePngDataUrl,
                },
              }
            : prev
        );
      }
      setPhotoErrorState(null);
      notify("Candidate photo loaded cleanly and converted for safe PDF rendering.");
    } catch (err: any) {
      const msg = err?.message || "Retry failed: candidate photo still could not be loaded.";
      setPhotoErrorState({ context, message: msg, sourceUrl });
      notify(msg, "error");
    } finally {
      setRetryingPhoto(false);
    }
  };

  const handleApproveAndIssue = async () => {
    if (!selectedApp || !editDraft) return;
    if (!editDraft.cadetNameEnglish.trim()) {
      notify("Candidate / Cadet Full Name (English) is required before issuing.", "error");
      return;
    }
    const qrError = validateQrSettings(editDraft);
    if (qrError) {
      notify(qrError, "error");
      return;
    }
    if (!editDraft.cadetPhotoUrl.trim() && !allowMissingPhotoOverride) {
      notify(
        "Candidate photograph is missing. Upload a photo or explicitly confirm missing photo issuance below before approving.",
        "error"
      );
      return;
    }

    setPhotoErrorState(null);
    setBusyAction("issue");
    try {
      const year = new Date().getFullYear();
      const preCertId = `CERT-${year}-${Math.random().toString(16).slice(2, 10).toUpperCase()}`;
      const preSerial =
        !editDraft.serialNumber || editDraft.serialNumber.toUpperCase() === "PENDING APPROVAL"
          ? `CBCC-BNCC-CERT-${year}-${String(1000 + issuedCertificates.length + 1).padStart(4, "0")}`
          : editDraft.serialNumber.toUpperCase();

      const preparedDraft: CertificateDraftData = {
        ...editDraft,
        cadetNumber: editDraft.cadetNumber.trim() || "N/A",
        cadetRank: editDraft.cadetRank.trim() || "Cadet",
        serialNumber: preSerial,
        issueDate: editDraft.issueDate || new Date().toISOString().slice(0, 10),
        qrMode: editDraft.qrMode === "custom" ? "custom" : "auto",
        customQrUrl: editDraft.qrMode === "custom" ? (editDraft.customQrUrl || "").trim() : "",
      };
      if (!preparedDraft.certificateBody.trim()) {
        preparedDraft.certificateBody = renderCertificateBodyTemplate(
          activeTemplate.bodyTemplate,
          preparedDraft
        );
      }

      const storedPdf = await renderAndStoreCanonicalPdf({
        draft: preparedDraft,
        certificateId: preCertId,
        ownerUid: selectedApp.ownerUid || selectedApp.userId,
        serialNumber: preSerial,
        context: "approve",
      });

      const issuedRes = await adminApproveAndIssueCertificate({
        applicationId: selectedApp.id,
        certificateId: preCertId,
        serialNumber: preSerial,
        draftData: preparedDraft,
        rankScope: editRankScope,
        adminReviewNotes: editReviewNotes,
        allowMissingPhotoOverride,
        pdfDataUri: storedPdf.pdfDataUri,
        pdfDownloadUrl: storedPdf.pdfDownloadUrl,
        pdfStoragePath: storedPdf.pdfStoragePath,
        pdfStorageProvider: storedPdf.pdfStorageProvider,
        requireStoredPdf: true,
        applicationFallback: selectedApp,
      });

      setEditDraft({ ...issuedRes.issuedCertificate.certificateDataSnapshot });
      notify(
        `Certificate ${issuedRes.issuedCertificate.serialNumber} approved, stored permanently, and issued!`
      );
      await loadOverview(true);
    } catch (err: any) {
      notify(err?.message || "Failed to approve and issue certificate.", "error");
    } finally {
      setPdfRenderState(null);
      setBusyAction(null);
    }
  };

  const handleOpenDirectGenerate = async () => {
    const emptyBundle = {
      userId: "",
      permanentUserId: "",
      cadetProfileId: "",
      cadetNameEnglish: "",
      cadetNameBangla: "",
      cadetNumber: "",
      officialCadetNumber: "",
      cadetPhotoUrl: "",
      currentRank: "Cadet",
      battalion: "15th BNCC Battalion",
      regiment: "Karnaphuli Regiment",
      company: "E Company",
      wing: "Army",
      platoon: "Cox’s Bazar City College BNCC Platoon (Army Wing)",
      batch: "",
      institution: "Cox’s Bazar City College",
      cadetStatus: "Standard User",
      isEligibleCadet: true,
      allowDuplicateCertificateTypes: [],
      missingFields: [],
    };
    const initialDraft = buildDefaultCertificateDraft(emptyBundle, activeTemplate, {
      certificateType: activeTemplate.certificateType || "Certificate of Endorsement",
      purpose: "Bangladesh Army Recruitment Process",
      additionalNotes: "",
    });
    initialDraft.serialNumber = "AUTO";
    setDirectDraft(initialDraft);
    setDirectMode("member");
    setMemberSearch("");
    setSelectedMemberUid("");
    setDirectRankScope("certificate_only");
    setDirectAdminNotes("");
    setDirectAllowMissingPhoto(false);
    setPhotoErrorState(null);
    setDirectModalOpen(true);

    if (directoryUsers.length === 0) {
      setDirectoryLoading(true);
      try {
        const res = await listRegisteredUsersAndCadets();
        setDirectoryUsers(res.users || []);
        setDirectoryCadets(res.cadetProfiles || []);
      } catch {
        // Keep manual entry ready even if list fails
      } finally {
        setDirectoryLoading(false);
      }
    }
  };

  const handleSelectDirectMember = async (uid: string) => {
    setSelectedMemberUid(uid);
    if (!uid) return;
    setBusyAction("load_member");
    try {
      const { bundle, template } = await getAdminCadetAutoFillBundle(uid);
      const nextDraft = buildDefaultCertificateDraft(bundle, template || activeTemplate, {
        certificateType:
          directDraft?.certificateType ||
          activeTemplate.certificateType ||
          "Certificate of Endorsement",
        purpose: directDraft?.certificatePurpose || "Bangladesh Army Recruitment Process",
        additionalNotes: directDraft?.additionalNotes || "",
        qrMode: directDraft?.qrMode,
        customQrUrl: directDraft?.customQrUrl,
      });
      nextDraft.serialNumber = "AUTO";
      setDirectDraft(nextDraft);
    } catch {
      const u = directoryUsers.find((item) => item.uid === uid);
      const c = directoryCadets.find((item) => item.userId === uid || item.id === uid);
      if (u && directDraft) {
        const updated: CertificateDraftData = {
          ...directDraft,
          cadetNameEnglish: c?.fullNameEnglish || u.displayName || "",
          cadetNameBangla: c?.fullNameBangla || "",
          cadetNumber: c?.currentProfileCadetNumber || c?.cadetNumber || u.cadetNumber || "",
          cadetRank: c?.currentRank || "Cadet",
          cadetPhotoUrl: c?.currentPhotoUrl || c?.photoUrl || u.photoURL || "",
        };
        updated.certificateBody = renderCertificateBodyTemplate(
          activeTemplate.bodyTemplate,
          updated
        );
        setDirectDraft(updated);
      }
    } finally {
      setBusyAction(null);
    }
  };

  const handleSubmitDirectGenerate = async () => {
    if (!directDraft) return;
    if (!directDraft.cadetNameEnglish.trim()) {
      notify("Candidate / Cadet Full Name (English) is required.", "error");
      return;
    }
    const qrError = validateQrSettings(directDraft);
    if (qrError) {
      notify(qrError, "error");
      return;
    }
    if (!directDraft.cadetPhotoUrl.trim() && !directAllowMissingPhoto) {
      notify(
        "Candidate photograph is missing. Upload a photo or explicitly confirm issuance without a candidate photo.",
        "error"
      );
      return;
    }

    setPhotoErrorState(null);
    setBusyAction("direct_issue");
    try {
      const year = new Date().getFullYear();
      const preCertId = `CERT-${year}-${Math.random().toString(16).slice(2, 10).toUpperCase()}`;
      const requestedSerial = directDraft.serialNumber?.trim().toUpperCase();
      const preSerial =
        !requestedSerial || requestedSerial === "AUTO" || requestedSerial === "PENDING APPROVAL"
          ? `CBCC-BNCC-CERT-${year}-${String(1000 + issuedCertificates.length + 1).padStart(4, "0")}`
          : requestedSerial;

      const preparedDraft: CertificateDraftData = {
        ...directDraft,
        cadetNumber: directDraft.cadetNumber.trim() || "N/A",
        cadetRank: directDraft.cadetRank.trim() || "Cadet",
        serialNumber: preSerial,
        issueDate: directDraft.issueDate || new Date().toISOString().slice(0, 10),
        qrMode: directDraft.qrMode === "custom" ? "custom" : "auto",
        customQrUrl: directDraft.qrMode === "custom" ? (directDraft.customQrUrl || "").trim() : "",
      };
      if (!preparedDraft.certificateBody.trim()) {
        preparedDraft.certificateBody = renderCertificateBodyTemplate(
          activeTemplate.bodyTemplate,
          preparedDraft
        );
      }

      const targetOwnerUid =
        directMode === "member" && selectedMemberUid ? selectedMemberUid : "direct-manual";
      const storedPdf = await renderAndStoreCanonicalPdf({
        draft: preparedDraft,
        certificateId: preCertId,
        ownerUid: targetOwnerUid,
        serialNumber: preSerial,
        context: "direct",
      });

      const issuedRes = await adminDirectGenerateCertificate({
        userId: directMode === "member" && selectedMemberUid ? selectedMemberUid : undefined,
        certificateId: preCertId,
        serialNumber: preSerial,
        draftData: preparedDraft,
        rankScope: directMode === "member" && selectedMemberUid ? directRankScope : "certificate_only",
        adminReviewNotes: directAdminNotes || "Directly generated by Administrator.",
        pdfDataUri: storedPdf.pdfDataUri,
        pdfDownloadUrl: storedPdf.pdfDownloadUrl,
        pdfStoragePath: storedPdf.pdfStoragePath,
        pdfStorageProvider: storedPdf.pdfStorageProvider,
        requireStoredPdf: true,
      });

      notify(
        `Certificate ${issuedRes.issuedCertificate.serialNumber} generated, stored, and issued cleanly!`
      );
      setDirectModalOpen(false);
      openViewingIssued(issuedRes.issuedCertificate);
      await loadOverview(true);
    } catch (err: any) {
      notify(err?.message || "Failed to generate certificate.", "error");
    } finally {
      setPdfRenderState(null);
      setBusyAction(null);
    }
  };

  const openViewingIssued = (cert: IssuedCertificate) => {
    setViewingIssued(cert);
    const snap = cert.certificateDataSnapshot;
    const mode =
      cert.qrMode === "custom" || snap?.qrMode === "custom" ? "custom" : "auto";
    setQrEditMode(mode);
    setQrEditCustomUrl(cert.customQrUrl || snap?.customQrUrl || "");
    setPhotoErrorState(null);
  };

  const handleSaveIssuedQrAndRebuildPdf = async () => {
    if (!viewingIssued) return;
    if (qrEditMode === "custom") {
      const check = isValidCustomQrUrl(qrEditCustomUrl);
      if (!check.valid) {
        notify(check.error || "Please enter a valid custom QR URL.", "error");
        return;
      }
    }
    setPhotoErrorState(null);
    setBusyAction("qr_save");
    try {
      const updatedDraft: CertificateDraftData = {
        ...viewingIssued.certificateDataSnapshot,
        qrMode: qrEditMode,
        customQrUrl: qrEditMode === "custom" ? qrEditCustomUrl.trim() : "",
      };
      const storedPdf = await renderAndStoreCanonicalPdf({
        draft: updatedDraft,
        certificateId: viewingIssued.certificateId,
        ownerUid: viewingIssued.ownerUid || viewingIssued.userId,
        serialNumber: viewingIssued.serialNumber,
        isRevoked: viewingIssued.status === "Revoked",
        context: "qr_update",
      });
      const res = await adminUpdateIssuedCertificateQr({
        certificateId: viewingIssued.certificateId,
        qrMode: qrEditMode,
        customQrUrl: qrEditMode === "custom" ? qrEditCustomUrl.trim() : "",
        pdfDataUri: storedPdf.pdfDataUri,
        pdfDownloadUrl: storedPdf.pdfDownloadUrl,
        pdfStoragePath: storedPdf.pdfStoragePath,
        pdfStorageProvider: storedPdf.pdfStorageProvider,
        certificateFallback: viewingIssued,
      });
      if (res.issuedCertificate) {
        openViewingIssued(res.issuedCertificate);
      }
      notify("Certificate QR code updated and canonical stored PDF rebuilt.");
      await loadOverview(true);
    } catch (err: any) {
      notify(err?.message || "Failed to save QR update and rebuild stored PDF.", "error");
    } finally {
      setPdfRenderState(null);
      setBusyAction(null);
    }
  };

  const handleDownloadPdf = async (cert: IssuedCertificate) => {
    setBusyAction(`dl_${cert.certificateId}`);
    try {
      const blob = await fetchStoredCertificatePdfBlob(
        cert.certificateId,
        cert.pdfDownloadUrl || cert.pdfStorageUrl,
        { disposition: "attachment" }
      );
      if (!blob) {
        throw new Error(
          "Stored canonical PDF is unavailable for this certificate. Open View and click 'Save QR & Rebuild Stored PDF' to generate and store it permanently."
        );
      }
      triggerBlobDownload(blob, cert.pdfFileName || `${cert.serialNumber}.pdf`);
    } catch (err: any) {
      notify(err?.message || "PDF download failed.", "error");
    } finally {
      setBusyAction(null);
    }
  };

  const handleSubmitReissue = async () => {
    if (!reissuingCert || !reissueDraft) return;
    const qrError = validateQrSettings(reissueDraft);
    if (qrError) {
      notify(qrError, "error");
      return;
    }
    setPhotoErrorState(null);
    setBusyAction("reissue");
    try {
      const year = new Date().getFullYear();
      const nextCertId = `CERT-${year}-${Math.random().toString(16).slice(2, 10).toUpperCase()}`;
      const nextRev = (reissuingCert.revisionNumber || 1) + 1;
      const previewDraft: CertificateDraftData = {
        ...reissueDraft,
        cadetNumber: reissueDraft.cadetNumber.trim() || "N/A",
        cadetRank: reissueDraft.cadetRank.trim() || "Cadet",
        serialNumber: `${reissuingCert.serialNumber.replace(/-R\d+$/i, "")}-R${nextRev}`,
        qrMode: reissueDraft.qrMode === "custom" ? "custom" : "auto",
        customQrUrl: reissueDraft.qrMode === "custom" ? (reissueDraft.customQrUrl || "").trim() : "",
      };

      const storedPdf = await renderAndStoreCanonicalPdf({
        draft: previewDraft,
        certificateId: nextCertId,
        ownerUid: reissuingCert.ownerUid || reissuingCert.userId,
        serialNumber: previewDraft.serialNumber,
        context: "reissue",
      });

      const res = await adminReissueCertificate({
        previousCertificateId: reissuingCert.certificateId,
        newCertificateId: nextCertId,
        reissueReason: reissueReason || "Official Administrative Revision",
        draftData: previewDraft,
        rankScope: reissueRankScope,
        pdfDataUri: storedPdf.pdfDataUri,
        pdfDownloadUrl: storedPdf.pdfDownloadUrl,
        pdfStoragePath: storedPdf.pdfStoragePath,
        pdfStorageProvider: storedPdf.pdfStorageProvider,
        requireStoredPdf: true,
        certificateFallback: reissuingCert,
      });

      notify(`Reissued as ${res.issuedCertificate.serialNumber} (Rev ${res.issuedCertificate.revisionNumber}).`);
      setReissuingCert(null);
      setReissueDraft(null);
      setReissueReason("");
      await loadOverview(true);
    } catch (err: any) {
      notify(err?.message || "Failed to reissue certificate.", "error");
    } finally {
      setPdfRenderState(null);
      setBusyAction(null);
    }
  };

  const handleConfirmRevoke = async () => {
    if (!revokingCert) return;
    if (!revokeReason.trim()) {
      notify("Revocation reason is required.", "error");
      return;
    }
    setBusyAction("revoke");
    try {
      await adminRevokeCertificate({
        certificateId: revokingCert.certificateId,
        reason: revokeReason,
        certificateFallback: revokingCert,
      });
      notify(`Certificate ${revokingCert.serialNumber} revoked.`);
      setRevokingCert(null);
      setRevokeReason("");
      await loadOverview(true);
    } catch (err: any) {
      notify(err?.message || "Failed to revoke certificate.", "error");
    } finally {
      setBusyAction(null);
    }
  };

  const handleSaveTemplate = async () => {
    setBusyAction("template");
    try {
      const saved = await adminUpdateCertificateTemplate(templateDraft);
      setActiveTemplate(saved);
      setTemplateDraft(saved);
      notify("Certificate template updated! Existing issued certificates remain unchanged.");
      await loadOverview(true);
    } catch (err: any) {
      notify(err?.message || "Failed to update template.", "error");
    } finally {
      setBusyAction(null);
    }
  };

  const handleSignatureFileChange = (
    e: React.ChangeEvent<HTMLInputElement>,
    onLoaded: (dataUrl: string) => void
  ) => {
    const file = e.target.files?.[0];
    if (!file) return;
    if (file.size > 1024 * 1024) {
      notify("Signature image must be under 1MB.", "error");
      return;
    }
    const reader = new FileReader();
    reader.onload = () => {
      if (typeof reader.result === "string") {
        onLoaded(reader.result);
      }
    };
    reader.readAsDataURL(file);
  };

  const rankChangedInEditor = Boolean(
    selectedApp &&
      editDraft &&
      editDraft.cadetRank.trim() &&
      editDraft.cadetRank.trim() !== (selectedApp.originalProfileRank || "").trim()
  );

  return (
    <div className="space-y-6">
      {/* KPI OVERVIEW BAR */}
      <div className="grid grid-cols-2 sm:grid-cols-4 lg:grid-cols-7 gap-3">
        {[
          { label: "Total Requests", val: stats.totalApplications, accent: "text-white" },
          { label: "Pending", val: stats.pendingCount, accent: "text-amber-300" },
          { label: "Under Review", val: stats.underReviewCount, accent: "text-sky-300" },
          { label: "Revision Req.", val: stats.revisionRequiredCount, accent: "text-orange-300" },
          { label: "Issued", val: stats.issuedCount, accent: "text-emerald-300" },
          { label: "Rejected", val: stats.rejectedCount, accent: "text-rose-300" },
          { label: "Revoked", val: stats.revokedCount, accent: "text-rose-400" },
        ].map((kpi) => (
          <div
            key={kpi.label}
            className="bg-[#061830] border border-white/10 rounded-xl p-3.5"
          >
            <p className="text-[10px] font-bold uppercase tracking-wider text-slate-400">
              {kpi.label}
            </p>
            <p className={`text-xl font-black font-mono tabular-nums mt-1 ${kpi.accent}`}>
              {kpi.val}
            </p>
          </div>
        ))}
      </div>

      {/* SUB-NAVIGATION BAR */}
      <div className="bg-[#061830] border border-white/10 rounded-2xl p-2 flex flex-wrap items-center justify-between gap-2">
        <div className="flex flex-wrap items-center gap-1.5">
          {(
            [
              {
                id: "applications",
                label: "Applications & Approval Editor",
                icon: ClipboardList,
              },
              {
                id: "issued",
                label: `Issued Certificates (${issuedCertificates.length})`,
                icon: FileCheck2,
              },
              {
                id: "template",
                label: "Certificate Template & Logos",
                icon: Settings2,
              },
              {
                id: "audit",
                label: `Audit Trail (${auditLogs.length})`,
                icon: History,
              },
            ] as Array<{ id: WorkspaceTab; label: string; icon: any }>
          ).map((t) => {
            const Icon = t.icon;
            const active = subTab === t.id;
            return (
              <button
                key={t.id}
                type="button"
                onClick={() => setSubTab(t.id)}
                className={`px-3.5 py-2 rounded-xl text-xs font-bold flex items-center gap-2 transition-colors cursor-pointer ${
                  active
                    ? "bg-[#C5A059] text-[#002147]"
                    : "text-slate-300 hover:bg-white/10 hover:text-white"
                }`}
              >
                <Icon size={15} />
                <span>{t.label}</span>
              </button>
            );
          })}
        </div>

        <div className="flex flex-wrap items-center gap-2">
          <button
            type="button"
            onClick={() => void handleOpenDirectGenerate()}
            className="px-3.5 py-2 rounded-xl bg-[#C5A059] hover:bg-[#d6b36c] text-[#002147] text-xs font-black flex items-center gap-1.5 cursor-pointer shadow"
          >
            <Plus size={14} />
            <span>Generate Certificate</span>
          </button>
          <button
            type="button"
            onClick={() => void loadOverview(true)}
            disabled={loading}
            className="px-3.5 py-2 rounded-xl bg-white/10 hover:bg-white/15 text-xs font-bold text-white flex items-center gap-1.5 cursor-pointer"
          >
            <RefreshCw size={13} className={loading ? "animate-spin" : ""} />
            <span>Refresh</span>
          </button>
        </div>
      </div>

      {/* TAB 1: APPLICATIONS QUEUE + 20-FIELD EDITOR + LIVE REFERENCE PREVIEW */}
      {subTab === "applications" && (
        <div className="grid grid-cols-1 xl:grid-cols-12 gap-5 items-start">
          {/* LEFT COLUMN: FILTERABLE QUEUE */}
          <div className="xl:col-span-4 bg-[#061830] border border-white/10 rounded-2xl overflow-hidden">
            <div className="p-4 border-b border-white/10 space-y-3">
              <div className="relative">
                <Search
                  size={14}
                  className="absolute left-3 top-1/2 -translate-y-1/2 text-slate-400"
                />
                <input
                  type="text"
                  value={searchQuery}
                  onChange={(e) => setSearchQuery(e.target.value)}
                  placeholder="Search cadet name, number, ID..."
                  className="w-full pl-9 pr-3 py-2 rounded-xl bg-[#020B18] border border-white/15 text-xs text-white placeholder:text-slate-500 focus:outline-none focus:border-[#C5A059]"
                />
              </div>

              <div className="flex flex-wrap gap-1.5">
                {STATUS_FILTERS.map((st) => (
                  <button
                    key={st}
                    type="button"
                    onClick={() => setStatusFilter(st)}
                    className={`px-2.5 py-1 rounded-lg text-[10px] font-bold border transition-colors cursor-pointer ${
                      statusFilter === st
                        ? "bg-[#C5A059] text-[#002147] border-[#C5A059]"
                        : "bg-white/5 text-slate-300 border-white/10 hover:bg-white/10"
                    }`}
                  >
                    {st}
                  </button>
                ))}
              </div>
            </div>

            <div className="max-h-[760px] overflow-y-auto divide-y divide-white/10">
              {filteredApplications.length === 0 ? (
                <div className="p-8 text-center text-xs text-slate-400">
                  No certificate applications match your filter.
                </div>
              ) : (
                filteredApplications.map((item) => {
                  const isSelected = item.id === selectedAppId;
                  const hasMissing = (item.liveMissingFields?.length || item.missingRequiredFields?.length || 0) > 0;
                  return (
                    <button
                      key={item.id}
                      type="button"
                      onClick={() => handleSelectApplication(item)}
                      className={`w-full text-left p-4 transition-colors cursor-pointer ${
                        isSelected ? "bg-[#C5A059]/15 border-l-4 border-[#C5A059]" : "hover:bg-white/[0.04]"
                      }`}
                    >
                      <div className="flex items-start justify-between gap-2">
                        <p className="text-xs font-extrabold text-white truncate">
                          {item.draftData.cadetNameEnglish || "Unnamed Cadet"}
                        </p>
                        <span
                          className={`px-2 py-0.5 rounded border text-[9px] font-extrabold uppercase shrink-0 ${statusPillClass(
                            item.status
                          )}`}
                        >
                          {item.status}
                        </span>
                      </div>
                      <p className="text-[11px] font-mono text-[#C5A059] mt-0.5">
                        {item.draftData.cadetNumber || "No Cadet #"} · {item.draftData.cadetRank}
                      </p>
                      <p className="text-[11px] text-slate-400 truncate mt-1">
                        {item.purpose}
                      </p>
                      {hasMissing && item.status !== "Issued" && (
                        <p className="text-[10px] text-amber-300 font-semibold mt-1 flex items-center gap-1">
                          <AlertTriangle size={11} />
                          Missing fields detected
                        </p>
                      )}
                    </button>
                  );
                })
              )}
            </div>
          </div>

          {/* RIGHT COLUMN: 20-FIELD EDITOR + LIVE REFERENCE PREVIEW */}
          <div className="xl:col-span-8 space-y-5">
            {!selectedApp || !editDraft ? (
              <div className="bg-[#061830] border border-white/10 rounded-2xl p-12 text-center text-xs text-slate-400">
                Select a certificate application from the queue to review, customize, and issue.
              </div>
            ) : (
              <>
                {/* Header Action Strip */}
                <div className="bg-[#061830] border border-white/10 rounded-2xl p-5 space-y-4">
                  <div className="flex flex-wrap items-center justify-between gap-3">
                    <div>
                      <div className="flex items-center gap-2.5 flex-wrap">
                        <h3 className="text-base font-extrabold text-white">
                          {editDraft.cadetNameEnglish || "Certificate Application Editor"}
                        </h3>
                        <span
                          className={`px-2.5 py-0.5 rounded border text-[10px] font-extrabold uppercase ${statusPillClass(
                            selectedApp.status
                          )}`}
                        >
                          {selectedApp.status}
                        </span>
                      </div>
                      <p className="text-[11px] font-mono text-slate-400 mt-1">
                        Application: {selectedApp.id} · User ID: {selectedApp.userId}
                      </p>
                    </div>

                    {selectedApp.status !== "Issued" && (
                      <div className="flex flex-wrap items-center gap-2">
                        {(() => {
                          const hasDupOverride = duplicateOverrides.some(
                            (ov) =>
                              ov.userId === selectedApp.userId &&
                              ov.certificateType.trim().toLowerCase() ===
                                (selectedApp.certificateType || "").trim().toLowerCase()
                          );
                          return (
                            <button
                              type="button"
                              disabled={busyAction !== null}
                              onClick={async () => {
                                setBusyAction("dup_override");
                                try {
                                  const next = await adminSetDuplicateAllowance({
                                    userId: selectedApp.userId,
                                    certificateType:
                                      selectedApp.certificateType || "Certificate of Endorsement",
                                    allow: !hasDupOverride,
                                  });
                                  setDuplicateOverrides(next);
                                  notify(
                                    !hasDupOverride
                                      ? "Permitted cadet to submit one additional application for this certificate type."
                                      : "Revoked duplicate application allowance."
                                  );
                                } catch (err: any) {
                                  notify(err?.message || "Could not update duplicate allowance.", "error");
                                } finally {
                                  setBusyAction(null);
                                }
                              }}
                              className={`px-3 py-2 rounded-xl border text-xs font-bold cursor-pointer ${
                                hasDupOverride
                                  ? "bg-emerald-500/20 border-emerald-400/50 text-emerald-200 hover:bg-emerald-500/30"
                                  : "bg-white/5 border-white/15 text-slate-200 hover:bg-white/10"
                              }`}
                              title="Allow cadet to submit another application for the same certificate type while this one is active"
                            >
                              {hasDupOverride ? "Duplicate Allowed ✓ (Revoke)" : "Allow Duplicate Request"}
                            </button>
                          );
                        })()}
                        <button
                          type="button"
                          disabled={busyAction !== null}
                          onClick={() => void handleRefreshFromLatestProfile()}
                          className="px-3.5 py-2 rounded-xl bg-white/10 hover:bg-white/15 text-xs font-bold text-white flex items-center gap-1.5 cursor-pointer"
                        >
                          <RefreshCw
                            size={13}
                            className={busyAction === "refresh_profile" ? "animate-spin" : ""}
                          />
                          <span>Sync Latest Profile</span>
                        </button>
                      </div>
                    )}
                  </div>

                  {/* Missing Fields / Photo Notice (Non-Blocking for Admin) */}
                  {missingInEditor.length > 0 && selectedApp.status !== "Issued" && (
                    <div className="p-3.5 rounded-xl bg-amber-500/15 border border-amber-500/40 text-amber-200 text-xs space-y-2">
                      <div className="flex items-start gap-2">
                        <AlertTriangle size={16} className="text-amber-400 shrink-0 mt-0.5" />
                        <div>
                          <p className="font-extrabold">
                            Administrator Review — Missing Profile Details:
                          </p>
                          <p className="text-amber-100/90 mt-0.5">
                            {missingInEditor.join(" • ")}. You may fill or override these fields
                            below before issuing, or issue directly (blank Cadet Number defaults to{" "}
                            <span className="font-mono font-bold">N/A</span>).
                          </p>
                        </div>
                      </div>
                      {!editDraft.cadetPhotoUrl.trim() && (
                        <label className="flex items-center gap-2 pt-1 text-[11px] font-bold text-amber-100 cursor-pointer">
                          <input
                            type="checkbox"
                            checked={allowMissingPhotoOverride}
                            onChange={(e) => setAllowMissingPhotoOverride(e.target.checked)}
                            className="rounded border-amber-400"
                          />
                          <span>
                            Confirm issuance without candidate photo (explicit override)
                          </span>
                        </label>
                      )}
                    </div>
                  )}

                  {photoErrorState?.context === "approve" && selectedApp.status !== "Issued" && (
                    <div className="p-3.5 rounded-xl bg-rose-500/15 border border-rose-500/40 text-rose-100 text-xs flex flex-wrap items-center justify-between gap-3">
                      <div className="flex items-start gap-2">
                        <ShieldAlert size={16} className="text-rose-400 shrink-0 mt-0.5" />
                        <div>
                          <p className="font-extrabold">Candidate Photo Loading Error (Approval Blocked)</p>
                          <p className="text-rose-200/90 mt-0.5">{photoErrorState.message}</p>
                        </div>
                      </div>
                      <button
                        type="button"
                        disabled={retryingPhoto}
                        onClick={() => void handleRetryCandidatePhoto("approve")}
                        className="px-3.5 py-1.5 rounded-lg bg-rose-500 hover:bg-rose-400 text-white font-extrabold flex items-center gap-1.5 cursor-pointer disabled:opacity-60"
                      >
                        <RefreshCw size={13} className={retryingPhoto ? "animate-spin" : ""} />
                        <span>Retry Photo Load</span>
                      </button>
                    </div>
                  )}

                  {selectedApp.status === "Issued" && selectedApp.issuedCertificateId && (
                    <div className="p-3.5 rounded-xl bg-emerald-500/15 border border-emerald-500/40 text-emerald-200 text-xs flex flex-wrap items-center justify-between gap-2">
                      <div className="flex items-center gap-2">
                        <CheckCircle2 size={16} className="text-emerald-400 shrink-0" />
                        <span>
                          Issued as{" "}
                          <strong className="font-mono text-white">
                            {editDraft.serialNumber}
                          </strong>{" "}
                          (Immutable Snapshot Locked). To change an issued certificate, use{" "}
                          <strong>Reissue Revision</strong> in the Issued Certificates tab.
                        </span>
                      </div>
                      <div className="flex flex-wrap items-center gap-2">
                        <button
                          type="button"
                          disabled={busyAction === `dl_${selectedApp.issuedCertificateId}`}
                          onClick={() => {
                            const matched =
                              issuedCertificates.find(
                                (c) => c.certificateId === selectedApp.issuedCertificateId
                              ) || {
                                id: selectedApp.issuedCertificateId!,
                                certificateId: selectedApp.issuedCertificateId!,
                                serialNumber: editDraft.serialNumber,
                                applicationId: selectedApp.id,
                                ownerUid: selectedApp.ownerUid,
                                userId: selectedApp.userId,
                                permanentUserId: selectedApp.permanentUserId,
                                cadetProfileId: selectedApp.cadetProfileId,
                                cadetNumber: editDraft.cadetNumber || "N/A",
                                certificateType: editDraft.certificateType,
                                status: "Issued" as const,
                                revisionNumber: 1,
                                issueDate: editDraft.issueDate,
                                issuedAt: selectedApp.approvedAt || selectedApp.updatedAt,
                                issuedByUid: selectedApp.approvedByUid || "admin",
                                issuedByName: selectedApp.approvedByName || "Administrator",
                                pdfFileName: `${selectedApp.issuedCertificateId}.pdf`,
                                verificationUrl: `/verify-certificate/${selectedApp.issuedCertificateId}`,
                                certificateDataSnapshot: editDraft,
                                createdAt: selectedApp.createdAt,
                                updatedAt: selectedApp.updatedAt,
                              };
                            void handleDownloadPdf(matched);
                          }}
                          className="px-3 py-1.5 rounded-lg bg-[#C5A059] text-[#002147] font-extrabold flex items-center gap-1 cursor-pointer"
                        >
                          <Download size={12} />
                          <span>Download PDF</span>
                        </button>
                        <button
                          type="button"
                          onClick={() => {
                            if (appPreviewRef.current) {
                              void printCertificateElement(
                                appPreviewRef.current,
                                editDraft.serialNumber
                              );
                            }
                          }}
                          className="px-3 py-1.5 rounded-lg bg-white/15 hover:bg-white/25 text-white font-bold flex items-center gap-1 cursor-pointer"
                        >
                          <Printer size={12} />
                          <span>Print</span>
                        </button>
                        <Link
                          to={`/verify-certificate/${encodeURIComponent(selectedApp.issuedCertificateId)}`}
                          className="px-3 py-1.5 rounded-lg bg-emerald-500/20 hover:bg-emerald-500/30 text-emerald-100 font-bold flex items-center gap-1"
                        >
                          <ExternalLink size={12} />
                          <span>Public Verify</span>
                        </Link>
                      </div>
                    </div>
                  )}

                  {/* 20-FIELD FORM */}
                  <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 gap-3.5 text-xs">
                    <div>
                      <label className="block text-[10px] font-bold uppercase text-slate-400 mb-1">
                        1. Cadet Name (English)
                      </label>
                      <input
                        type="text"
                        disabled={selectedApp.status === "Issued"}
                        value={editDraft.cadetNameEnglish}
                        onChange={(e) => updateDraftField("cadetNameEnglish", e.target.value)}
                        className="w-full px-3 py-2 rounded-lg bg-[#020B18] border border-white/15 text-white disabled:opacity-60"
                      />
                    </div>
                    <div>
                      <label className="block text-[10px] font-bold uppercase text-slate-400 mb-1">
                        2. Cadet Name (Bangla)
                      </label>
                      <input
                        type="text"
                        disabled={selectedApp.status === "Issued"}
                        value={editDraft.cadetNameBangla}
                        onChange={(e) => updateDraftField("cadetNameBangla", e.target.value)}
                        className="w-full px-3 py-2 rounded-lg bg-[#020B18] border border-white/15 text-white disabled:opacity-60"
                      />
                    </div>
                    <div>
                      <label className="block text-[10px] font-bold uppercase text-slate-400 mb-1">
                        3. Cadet Number
                      </label>
                      <input
                        type="text"
                        disabled={selectedApp.status === "Issued"}
                        value={editDraft.cadetNumber}
                        onChange={(e) => updateDraftField("cadetNumber", e.target.value)}
                        className="w-full px-3 py-2 rounded-lg bg-[#020B18] border border-white/15 text-white font-mono disabled:opacity-60"
                      />
                    </div>
                    <div>
                      <label className="block text-[10px] font-bold uppercase text-slate-400 mb-1">
                        4. Cadet Rank
                      </label>
                      <input
                        list="cert-rank-suggestions"
                        disabled={selectedApp.status === "Issued"}
                        value={editDraft.cadetRank}
                        onChange={(e) => updateDraftField("cadetRank", e.target.value)}
                        className="w-full px-3 py-2 rounded-lg bg-[#020B18] border border-white/15 text-white disabled:opacity-60"
                      />
                      <datalist id="cert-rank-suggestions">
                        {CERTIFICATE_RANK_OPTIONS.map((r) => (
                          <option key={r} value={r} />
                        ))}
                      </datalist>
                    </div>
                    <div>
                      <label className="block text-[10px] font-bold uppercase text-slate-400 mb-1">
                        5. Enrollment Batch
                      </label>
                      <input
                        type="text"
                        disabled={selectedApp.status === "Issued"}
                        value={editDraft.batch}
                        onChange={(e) => updateDraftField("batch", e.target.value)}
                        placeholder="e.g., 2024"
                        className="w-full px-3 py-2 rounded-lg bg-[#020B18] border border-white/15 text-white disabled:opacity-60"
                      />
                    </div>
                    <div>
                      <label className="block text-[10px] font-bold uppercase text-slate-400 mb-1">
                        6. Platoon
                      </label>
                      <input
                        type="text"
                        disabled={selectedApp.status === "Issued"}
                        value={editDraft.platoon}
                        onChange={(e) => updateDraftField("platoon", e.target.value)}
                        className="w-full px-3 py-2 rounded-lg bg-[#020B18] border border-white/15 text-white disabled:opacity-60"
                      />
                    </div>
                    <div>
                      <label className="block text-[10px] font-bold uppercase text-slate-400 mb-1">
                        7. Wing
                      </label>
                      <input
                        type="text"
                        disabled={selectedApp.status === "Issued"}
                        value={editDraft.wing}
                        onChange={(e) => updateDraftField("wing", e.target.value)}
                        className="w-full px-3 py-2 rounded-lg bg-[#020B18] border border-white/15 text-white disabled:opacity-60"
                      />
                    </div>
                    <div>
                      <label className="block text-[10px] font-bold uppercase text-slate-400 mb-1">
                        8. BNCC Battalion
                      </label>
                      <input
                        type="text"
                        disabled={selectedApp.status === "Issued"}
                        value={editDraft.battalion}
                        onChange={(e) => updateDraftField("battalion", e.target.value)}
                        className="w-full px-3 py-2 rounded-lg bg-[#020B18] border border-white/15 text-white disabled:opacity-60"
                      />
                    </div>
                    <div>
                      <label className="block text-[10px] font-bold uppercase text-slate-400 mb-1">
                        9. Regiment
                      </label>
                      <input
                        type="text"
                        disabled={selectedApp.status === "Issued"}
                        value={editDraft.regiment}
                        onChange={(e) => updateDraftField("regiment", e.target.value)}
                        className="w-full px-3 py-2 rounded-lg bg-[#020B18] border border-white/15 text-white disabled:opacity-60"
                      />
                    </div>
                    <div>
                      <label className="block text-[10px] font-bold uppercase text-slate-400 mb-1">
                        10. Company
                      </label>
                      <input
                        type="text"
                        disabled={selectedApp.status === "Issued"}
                        value={editDraft.company}
                        onChange={(e) => updateDraftField("company", e.target.value)}
                        className="w-full px-3 py-2 rounded-lg bg-[#020B18] border border-white/15 text-white disabled:opacity-60"
                      />
                    </div>
                    <div>
                      <label className="block text-[10px] font-bold uppercase text-slate-400 mb-1">
                        11. Institution
                      </label>
                      <input
                        type="text"
                        disabled={selectedApp.status === "Issued"}
                        value={editDraft.institution}
                        onChange={(e) => updateDraftField("institution", e.target.value)}
                        className="w-full px-3 py-2 rounded-lg bg-[#020B18] border border-white/15 text-white disabled:opacity-60"
                      />
                    </div>
                    <div>
                      <label className="block text-[10px] font-bold uppercase text-slate-400 mb-1">
                        12. Profile Photo URL / Upload
                      </label>
                      <div className="flex items-center gap-1.5">
                        <input
                          type="text"
                          disabled={selectedApp.status === "Issued"}
                          value={editDraft.cadetPhotoUrl}
                          onChange={(e) => updateDraftField("cadetPhotoUrl", e.target.value)}
                          placeholder="https://... or upload"
                          className={`flex-1 min-w-0 px-3 py-2 rounded-lg bg-[#020B18] border text-white disabled:opacity-60 ${
                            !editDraft.cadetPhotoUrl.trim() && selectedApp.status !== "Issued"
                              ? "border-amber-500/60"
                              : "border-white/15"
                          }`}
                        />
                        {selectedApp.status !== "Issued" && (
                          <label className="px-2.5 py-2 rounded-lg bg-white/10 hover:bg-white/20 text-white font-bold cursor-pointer inline-flex items-center gap-1 shrink-0">
                            <Upload size={12} />
                            <span>Photo</span>
                            <input
                              type="file"
                              accept="image/*"
                              className="hidden"
                              onChange={(e) =>
                                handleSignatureFileChange(e, (url) =>
                                  updateDraftField("cadetPhotoUrl", url)
                                )
                              }
                            />
                          </label>
                        )}
                      </div>
                    </div>

                    <div>
                      <label className="block text-[10px] font-bold uppercase text-slate-400 mb-1">
                        13. Certificate Type
                      </label>
                      <input
                        type="text"
                        disabled={selectedApp.status === "Issued"}
                        value={editDraft.certificateType}
                        onChange={(e) => updateDraftField("certificateType", e.target.value)}
                        className="w-full px-3 py-2 rounded-lg bg-[#020B18] border border-white/15 text-white disabled:opacity-60"
                      />
                    </div>
                    <div>
                      <label className="block text-[10px] font-bold uppercase text-slate-400 mb-1">
                        14. Purpose
                      </label>
                      <input
                        list="cert-purpose-suggestions"
                        disabled={selectedApp.status === "Issued"}
                        value={editDraft.certificatePurpose}
                        onChange={(e) => updateDraftField("certificatePurpose", e.target.value)}
                        className="w-full px-3 py-2 rounded-lg bg-[#020B18] border border-white/15 text-white disabled:opacity-60"
                      />
                      <datalist id="cert-purpose-suggestions">
                        {CERTIFICATE_PURPOSES.map((p) => (
                          <option key={p} value={p} />
                        ))}
                      </datalist>
                    </div>
                    <div>
                      <label className="block text-[10px] font-bold uppercase text-slate-400 mb-1">
                        15. Issue Date
                      </label>
                      <input
                        type="date"
                        disabled={selectedApp.status === "Issued"}
                        value={editDraft.issueDate}
                        onChange={(e) => updateDraftField("issueDate", e.target.value)}
                        className="w-full px-3 py-2 rounded-lg bg-[#020B18] border border-white/15 text-white disabled:opacity-60"
                      />
                    </div>
                    <div>
                      <label className="block text-[10px] font-bold uppercase text-slate-400 mb-1">
                        16. Serial Number
                      </label>
                      <input
                        type="text"
                        disabled={selectedApp.status === "Issued"}
                        value={editDraft.serialNumber}
                        onChange={(e) => updateDraftField("serialNumber", e.target.value)}
                        placeholder="Auto-generated on issuance"
                        className="w-full px-3 py-2 rounded-lg bg-[#020B18] border border-white/15 text-white font-mono disabled:opacity-60"
                      />
                    </div>
                    <div>
                      <label className="block text-[10px] font-bold uppercase text-slate-400 mb-1">
                        17. Signatory Name (P.U.O.)
                      </label>
                      <input
                        type="text"
                        disabled={selectedApp.status === "Issued"}
                        value={editDraft.authorizedPersonName}
                        onChange={(e) => updateDraftField("authorizedPersonName", e.target.value)}
                        className="w-full px-3 py-2 rounded-lg bg-[#020B18] border border-white/15 text-white disabled:opacity-60"
                      />
                    </div>
                    <div>
                      <label className="block text-[10px] font-bold uppercase text-slate-400 mb-1">
                        18. Signatory Designation
                      </label>
                      <input
                        type="text"
                        disabled={selectedApp.status === "Issued"}
                        value={editDraft.authorizedPersonDesignation}
                        onChange={(e) =>
                          updateDraftField("authorizedPersonDesignation", e.target.value)
                        }
                        className="w-full px-3 py-2 rounded-lg bg-[#020B18] border border-white/15 text-white disabled:opacity-60"
                      />
                    </div>
                  </div>

                  {/* RANK UPDATE SCOPE PANEL (Dual-Option Control) */}
                  {selectedApp.status !== "Issued" && (
                    <div
                      className={`p-4 rounded-xl border space-y-2.5 ${
                        rankChangedInEditor
                          ? "bg-[#C5A059]/10 border-[#C5A059]/50"
                          : "bg-[#020B18] border-white/10"
                      }`}
                    >
                      <div className="flex flex-wrap items-center justify-between gap-2">
                        <p className="text-xs font-extrabold text-white flex items-center gap-2">
                          <ShieldCheck size={15} className="text-[#C5A059]" />
                          <span>Rank Update Scope Control</span>
                        </p>
                        <span className="text-[11px] font-mono text-slate-300">
                          Database Profile Rank:{" "}
                          <strong className="text-[#C5A059]">
                            {selectedApp.liveProfileRank || selectedApp.originalProfileRank}
                          </strong>{" "}
                          → Certificate Rank:{" "}
                          <strong className="text-white">{editDraft.cadetRank}</strong>
                        </span>
                      </div>

                      <div className="grid grid-cols-1 md:grid-cols-2 gap-2.5 text-xs">
                        <label
                          className={`p-3 rounded-xl border flex items-start gap-2.5 cursor-pointer ${
                            editRankScope === "certificate_only"
                              ? "bg-[#061830] border-[#C5A059] text-white"
                              : "bg-[#061830]/40 border-white/10 text-slate-300"
                          }`}
                        >
                          <input
                            type="radio"
                            name="rankScope"
                            checked={editRankScope === "certificate_only"}
                            onChange={() => setEditRankScope("certificate_only")}
                            className="mt-1"
                          />
                          <div>
                            <p className="font-bold">
                              Option A: Certificate Only (Default)
                            </p>
                            <p className="text-[11px] text-slate-400 mt-0.5">
                              Prints this rank on the certificate without modifying the cadet’s
                              permanent database profile.
                            </p>
                          </div>
                        </label>

                        <label
                          className={`p-3 rounded-xl border flex items-start gap-2.5 cursor-pointer ${
                            editRankScope === "update_permanent"
                              ? "bg-amber-500/15 border-amber-400 text-white"
                              : "bg-[#061830]/40 border-white/10 text-slate-300"
                          }`}
                        >
                          <input
                            type="radio"
                            name="rankScope"
                            checked={editRankScope === "update_permanent"}
                            onChange={() => setEditRankScope("update_permanent")}
                            className="mt-1"
                          />
                          <div>
                            <p className="font-bold text-amber-200">
                              Option B: Also Update Permanent Cadet Profile
                            </p>
                            <p className="text-[11px] text-slate-300 mt-0.5">
                              On approval, updates permanent Cadet Rank, Rank History &amp; public
                              record with full audit logging.
                            </p>
                          </div>
                        </label>
                      </div>
                    </div>
                  )}

                  {/* QR CODE MANAGEMENT SYSTEM (Auto Verification URL vs Custom URL) */}
                  <div className="p-4 rounded-xl bg-[#020B18] border border-white/10 space-y-3 text-xs">
                    <div className="flex flex-wrap items-center justify-between gap-2">
                      <p className="font-extrabold text-white flex items-center gap-2">
                        <QrCode size={15} className="text-[#C5A059]" />
                        <span>Certificate QR Code Management</span>
                      </p>
                      <span className="text-[11px] font-mono text-slate-400">
                        Mode: {(editDraft.qrMode || "auto") === "custom" ? "Custom URL" : "Automatic Verification"}
                      </span>
                    </div>

                    <div className="grid grid-cols-1 md:grid-cols-[1fr_auto] gap-4 items-center">
                      <div className="space-y-2.5">
                        <div className="grid grid-cols-1 sm:grid-cols-2 gap-2">
                          <button
                            type="button"
                            disabled={selectedApp.status === "Issued"}
                            onClick={() => updateDraftField("qrMode", "auto")}
                            className={`p-2.5 rounded-xl border text-left transition-colors cursor-pointer disabled:opacity-60 ${
                              (editDraft.qrMode || "auto") === "auto"
                                ? "bg-[#061830] border-[#C5A059] text-white"
                                : "bg-white/5 border-white/10 text-slate-300"
                            }`}
                          >
                            <p className="font-bold">Option A: Automatic QR</p>
                            <p className="text-[10px] text-slate-400 mt-0.5">
                              Unique verification link for this certificate.
                            </p>
                          </button>
                          <button
                            type="button"
                            disabled={selectedApp.status === "Issued"}
                            onClick={() => updateDraftField("qrMode", "custom")}
                            className={`p-2.5 rounded-xl border text-left transition-colors cursor-pointer disabled:opacity-60 ${
                              editDraft.qrMode === "custom"
                                ? "bg-[#061830] border-[#C5A059] text-white"
                                : "bg-white/5 border-white/10 text-slate-300"
                            }`}
                          >
                            <p className="font-bold">Option B: Custom URL QR</p>
                            <p className="text-[10px] text-slate-400 mt-0.5">
                              Encode a custom verification or document URL.
                            </p>
                          </button>
                        </div>

                        {editDraft.qrMode === "custom" && (
                          <div>
                            <label className="block text-[10px] font-bold uppercase text-slate-400 mb-1">
                              Custom QR Destination URL
                            </label>
                            <input
                              type="url"
                              disabled={selectedApp.status === "Issued"}
                              value={editDraft.customQrUrl || ""}
                              onChange={(e) => updateDraftField("customQrUrl", e.target.value)}
                              placeholder="https://example.com/verify/..."
                              className="w-full px-3 py-2 rounded-lg bg-[#061830] border border-white/15 text-white font-mono disabled:opacity-60"
                            />
                            {editDraft.customQrUrl && !isValidCustomQrUrl(editDraft.customQrUrl).valid && (
                              <p className="text-[10px] text-rose-300 mt-1">
                                {isValidCustomQrUrl(editDraft.customQrUrl).error}
                              </p>
                            )}
                          </div>
                        )}

                        <p className="text-[10px] font-mono text-slate-400 break-all">
                          Encoded QR URL:{" "}
                          <span className="text-[#C5A059]">
                            {resolveCertificateQrUrl({
                              draft: editDraft,
                              certificateId: selectedApp.issuedCertificateId || "PREVIEW",
                            })}
                          </span>
                        </p>
                      </div>

                      <div className="bg-white p-2.5 rounded-xl border border-slate-300 flex flex-col items-center gap-1 shrink-0">
                        <QRCodeSVG
                          value={resolveCertificateQrUrl({
                            draft: editDraft,
                            certificateId: selectedApp.issuedCertificateId || "PREVIEW",
                          })}
                          size={88}
                          level="M"
                        />
                        <span className="text-[9px] font-bold uppercase tracking-wider text-slate-600">
                          QR Preview
                        </span>
                      </div>
                    </div>
                  </div>

                  {/* Signatory Signature Upload, Seal Toggle, Additional Notes, Full Body Textarea */}
                  <div className="grid grid-cols-1 md:grid-cols-2 gap-3.5 text-xs">
                    <div>
                      <label className="block text-[10px] font-bold uppercase text-slate-400 mb-1">
                        Signature Image URL or Upload
                      </label>
                      <div className="flex items-center gap-2">
                        <input
                          type="text"
                          disabled={selectedApp.status === "Issued"}
                          value={editDraft.authorizedSignatureUrl}
                          onChange={(e) =>
                            updateDraftField("authorizedSignatureUrl", e.target.value)
                          }
                          placeholder="Optional transparent PNG signature URL"
                          className="flex-1 px-3 py-2 rounded-lg bg-[#020B18] border border-white/15 text-white disabled:opacity-60"
                        />
                        {selectedApp.status !== "Issued" && (
                          <label className="px-3 py-2 rounded-lg bg-white/10 hover:bg-white/20 text-white font-bold cursor-pointer inline-flex items-center gap-1 shrink-0">
                            <Upload size={13} />
                            <span>Upload</span>
                            <input
                              type="file"
                              accept="image/*"
                              className="hidden"
                              onChange={(e) =>
                                handleSignatureFileChange(e, (url) =>
                                  updateDraftField("authorizedSignatureUrl", url)
                                )
                              }
                            />
                          </label>
                        )}
                      </div>
                    </div>

                    <div className="flex items-end justify-between gap-3">
                      <label className="flex items-center gap-2 text-xs font-bold text-slate-200 pb-2 cursor-pointer">
                        <input
                          type="checkbox"
                          disabled={selectedApp.status === "Issued"}
                          checked={editDraft.showOfficialSeal}
                          onChange={(e) =>
                            updateDraftField("showOfficialSeal", e.target.checked)
                          }
                        />
                        <span>Include Official Seal Space</span>
                      </label>
                      <input
                        type="text"
                        disabled={selectedApp.status === "Issued"}
                        value={editDraft.additionalNotes}
                        onChange={(e) => updateDraftField("additionalNotes", e.target.value)}
                        placeholder="19. Cadet/Admin Notes"
                        className="flex-1 px-3 py-2 rounded-lg bg-[#020B18] border border-white/15 text-white disabled:opacity-60"
                      />
                    </div>
                  </div>

                  {/* 20. Full Certificate Body Text */}
                  <div className="space-y-1.5">
                    <div className="flex items-center justify-between gap-2">
                      <label className="text-[10px] font-bold uppercase text-slate-400">
                        20. Full Certificate Body Content (Editable Prior to Approval)
                      </label>
                      {selectedApp.status !== "Issued" && (
                        <button
                          type="button"
                          onClick={handleResetBodyTemplate}
                          className="text-[11px] font-bold text-[#C5A059] hover:underline flex items-center gap-1 cursor-pointer"
                        >
                          <RotateCcw size={12} />
                          <span>Reset Body from Template</span>
                        </button>
                      )}
                    </div>
                    <textarea
                      rows={9}
                      disabled={selectedApp.status === "Issued"}
                      value={editDraft.certificateBody}
                      onChange={(e) => updateDraftField("certificateBody", e.target.value)}
                      className="w-full px-3.5 py-2.5 rounded-xl bg-[#020B18] border border-white/15 text-xs text-slate-100 leading-relaxed font-serif disabled:opacity-60 focus:outline-none focus:border-[#C5A059]"
                    />
                  </div>

                  {/* Admin Review & Revision Reason + Workflow Buttons */}
                  {selectedApp.status !== "Issued" && (
                    <div className="pt-2 border-t border-white/10 space-y-3">
                      <div className="grid grid-cols-1 md:grid-cols-2 gap-3 text-xs">
                        <div>
                          <label className="block text-[10px] font-bold uppercase text-slate-400 mb-1">
                            Internal Admin Review Notes
                          </label>
                          <input
                            type="text"
                            value={editReviewNotes}
                            onChange={(e) => setEditReviewNotes(e.target.value)}
                            placeholder="Review remarks logged with this application..."
                            className="w-full px-3 py-2 rounded-lg bg-[#020B18] border border-white/15 text-white"
                          />
                        </div>
                        <div>
                          <label className="block text-[10px] font-bold uppercase text-slate-400 mb-1">
                            Revision / Rejection Reason (Sent to Cadet if Requested/Rejected)
                          </label>
                          <input
                            type="text"
                            value={revisionReason}
                            onChange={(e) => setRevisionReason(e.target.value)}
                            placeholder="Required when marking Revision Required or Rejected"
                            className="w-full px-3 py-2 rounded-lg bg-[#020B18] border border-white/15 text-white"
                          />
                        </div>
                      </div>

                      <div className="flex flex-wrap items-center justify-between gap-2.5">
                        <div className="flex flex-wrap items-center gap-2">
                          <button
                            type="button"
                            disabled={busyAction !== null}
                            onClick={() => void handleSaveApplicationChanges("Under Review")}
                            className="px-3.5 py-2 rounded-xl bg-sky-500/20 hover:bg-sky-500/30 border border-sky-500/40 text-sky-200 text-xs font-bold cursor-pointer"
                          >
                            Mark Under Review
                          </button>
                          <button
                            type="button"
                            disabled={busyAction !== null}
                            onClick={() =>
                              void handleSaveApplicationChanges("Revision Required")
                            }
                            className="px-3.5 py-2 rounded-xl bg-orange-500/20 hover:bg-orange-500/30 border border-orange-500/40 text-orange-200 text-xs font-bold cursor-pointer"
                          >
                            Request Revision
                          </button>
                          <button
                            type="button"
                            disabled={busyAction !== null}
                            onClick={() => void handleSaveApplicationChanges("Rejected")}
                            className="px-3.5 py-2 rounded-xl bg-rose-500/20 hover:bg-rose-500/30 border border-rose-500/40 text-rose-200 text-xs font-bold cursor-pointer"
                          >
                            Reject
                          </button>
                        </div>

                        <div className="flex flex-wrap items-center gap-2.5">
                          <button
                            type="button"
                            disabled={busyAction !== null}
                            onClick={() => void handleSaveApplicationChanges()}
                            className="px-4 py-2 rounded-xl bg-white/10 hover:bg-white/20 text-white text-xs font-bold flex items-center gap-1.5 cursor-pointer"
                          >
                            {busyAction === "save" ? (
                              <Loader2 size={14} className="animate-spin" />
                            ) : (
                              <Save size={14} />
                            )}
                            <span>Save Draft Changes</span>
                          </button>

                          <button
                            type="button"
                            disabled={busyAction !== null}
                            onClick={() => void handleApproveAndIssue()}
                            className="px-5 py-2.5 rounded-xl bg-[#C5A059] hover:bg-[#d6b36c] text-[#002147] text-xs font-black uppercase tracking-wider flex items-center gap-2 disabled:opacity-50 cursor-pointer shadow-lg"
                          >
                            {busyAction === "issue" ? (
                              <Loader2 size={15} className="animate-spin" />
                            ) : (
                              <CheckCircle2 size={15} />
                            )}
                            <span>Approve &amp; Issue Certificate</span>
                          </button>
                        </div>
                      </div>
                    </div>
                  )}
                </div>

                {/* LIVE SYNCHRONIZED REFERENCE CERTIFICATE PREVIEW */}
                <div className="bg-[#061830] border border-white/10 rounded-2xl p-5 space-y-3">
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <div className="flex items-center gap-2">
                      <Eye size={16} className="text-[#C5A059]" />
                      <h4 className="text-xs font-extrabold uppercase tracking-wider text-white">
                        Live Reference Certificate Preview (Updates in Real Time)
                      </h4>
                    </div>
                    <span className="text-[11px] text-slate-400">
                      A4 Landscape Official Layout
                    </span>
                  </div>
                  <div className="bg-slate-200 rounded-xl p-4 overflow-x-auto flex justify-center">
                    <CertificateRenderer
                      ref={appPreviewRef}
                      draft={editDraft}
                      template={activeTemplate}
                      certificateId={selectedApp.issuedCertificateId || "PREVIEW"}
                      scale={0.72}
                    />
                  </div>
                </div>
              </>
            )}
          </div>
        </div>
      )}

      {/* TAB 2: ISSUED CERTIFICATES & REVOCATION */}
      {subTab === "issued" && (
        <div className="bg-[#061830] border border-white/10 rounded-2xl overflow-hidden">
          <div className="p-4 border-b border-white/10 flex flex-wrap items-center justify-between gap-3">
            <h3 className="text-sm font-extrabold text-white">
              Issued BNCC Certificates Registry ({filteredIssued.length})
            </h3>
            <div className="relative w-full sm:w-72">
              <Search
                size={14}
                className="absolute left-3 top-1/2 -translate-y-1/2 text-slate-400"
              />
              <input
                type="text"
                value={searchQuery}
                onChange={(e) => setSearchQuery(e.target.value)}
                placeholder="Filter by Serial, ID, Cadet..."
                className="w-full pl-9 pr-3 py-2 rounded-xl bg-[#020B18] border border-white/15 text-xs text-white"
              />
            </div>
          </div>

          {filteredIssued.length === 0 ? (
            <div className="p-10 text-center text-xs text-slate-400">
              No issued certificates match your search.
            </div>
          ) : (
            <div className="divide-y divide-white/10">
              {filteredIssued.map((cert) => {
                const isRevoked = cert.status === "Revoked";
                return (
                  <div
                    key={cert.certificateId}
                    className="p-4 flex flex-col lg:flex-row lg:items-center justify-between gap-4 hover:bg-white/[0.03]"
                  >
                    <div className="space-y-1">
                      <div className="flex flex-wrap items-center gap-2">
                        <span className="text-sm font-extrabold text-white">
                          {cert.certificateDataSnapshot.cadetNameEnglish}
                        </span>
                        <span className="text-xs font-mono text-[#C5A059]">
                          {cert.serialNumber}
                        </span>
                        <span
                          className={`px-2 py-0.5 rounded border text-[10px] font-extrabold uppercase ${statusPillClass(
                            cert.status
                          )}`}
                        >
                          {cert.status}
                        </span>
                        <span className="px-2 py-0.5 rounded bg-white/10 text-[10px] font-mono text-slate-200">
                          Rev {cert.revisionNumber}
                        </span>
                      </div>
                      <p className="text-xs text-slate-300">
                        Cadet #: <strong>{cert.cadetNumber}</strong> · Rank:{" "}
                        <strong>{cert.certificateDataSnapshot.cadetRank}</strong> · Issued:{" "}
                        {cert.issueDate}
                      </p>
                      {isRevoked && cert.revocationReason && (
                        <p className="text-xs text-rose-300">
                          Revoked Reason: {cert.revocationReason}
                        </p>
                      )}
                    </div>

                    <div className="flex flex-wrap items-center gap-2 shrink-0">
                      <button
                        type="button"
                        onClick={() => openViewingIssued(cert)}
                        className="px-3 py-1.5 rounded-lg bg-white/10 hover:bg-white/20 text-xs font-bold text-white flex items-center gap-1.5 cursor-pointer"
                      >
                        <Eye size={13} />
                        <span>View / Edit QR</span>
                      </button>
                      <button
                        type="button"
                        disabled={busyAction === `dl_${cert.certificateId}`}
                        onClick={() => void handleDownloadPdf(cert)}
                        className="px-3 py-1.5 rounded-lg bg-[#C5A059] text-[#002147] text-xs font-extrabold flex items-center gap-1.5 cursor-pointer"
                      >
                        {busyAction === `dl_${cert.certificateId}` ? (
                          <Loader2 size={13} className="animate-spin" />
                        ) : (
                          <Download size={13} />
                        )}
                        <span>PDF</span>
                      </button>
                      <button
                        type="button"
                        onClick={() => {
                          setReissuingCert(cert);
                          setReissueDraft({ ...cert.certificateDataSnapshot });
                          setReissueRankScope("certificate_only");
                          setReissueReason("");
                          setPhotoErrorState(null);
                        }}
                        className="px-3 py-1.5 rounded-lg bg-sky-500/20 hover:bg-sky-500/30 border border-sky-500/40 text-sky-200 text-xs font-bold cursor-pointer"
                      >
                        Reissue Revision
                      </button>
                      {!isRevoked && (
                        <button
                          type="button"
                          onClick={() => {
                            setRevokingCert(cert);
                            setRevokeReason("");
                          }}
                          className="px-3 py-1.5 rounded-lg bg-rose-500/20 hover:bg-rose-500/30 border border-rose-500/40 text-rose-200 text-xs font-bold cursor-pointer"
                        >
                          Revoke
                        </button>
                      )}
                    </div>
                  </div>
                );
              })}
            </div>
          )}
        </div>
      )}

      {/* TAB 3: TEMPLATE & SIGNATORY SETTINGS */}
      {subTab === "template" && (
        <div className="grid grid-cols-1 xl:grid-cols-12 gap-5 items-start">
          <div className="xl:col-span-5 bg-[#061830] border border-white/10 rounded-2xl p-5 space-y-4 text-xs">
            <div className="flex items-center justify-between gap-2">
              <h3 className="text-sm font-extrabold text-white">
                Official Certificate Template Manager
              </h3>
              <button
                type="button"
                disabled={busyAction === "template"}
                onClick={() => void handleSaveTemplate()}
                className="px-4 py-2 rounded-xl bg-[#C5A059] text-[#002147] text-xs font-black flex items-center gap-1.5 cursor-pointer"
              >
                {busyAction === "template" ? (
                  <Loader2 size={14} className="animate-spin" />
                ) : (
                  <Save size={14} />
                )}
                <span>Save Template</span>
              </button>
            </div>

            <div className="space-y-3">
              <div>
                <label className="block text-[10px] font-bold uppercase text-slate-400 mb-1">
                  Main Heading
                </label>
                <input
                  type="text"
                  value={templateDraft.headerMainHeading}
                  onChange={(e) =>
                    setTemplateDraft((p) => ({ ...p, headerMainHeading: e.target.value }))
                  }
                  className="w-full px-3 py-2 rounded-lg bg-[#020B18] border border-white/15 text-white"
                />
              </div>
              <div>
                <label className="block text-[10px] font-bold uppercase text-slate-400 mb-1">
                  Institution Name
                </label>
                <input
                  type="text"
                  value={templateDraft.headerInstitutionName}
                  onChange={(e) =>
                    setTemplateDraft((p) => ({ ...p, headerInstitutionName: e.target.value }))
                  }
                  className="w-full px-3 py-2 rounded-lg bg-[#020B18] border border-white/15 text-white"
                />
              </div>
              <div>
                <label className="block text-[10px] font-bold uppercase text-slate-400 mb-1">
                  Unit Information
                </label>
                <input
                  type="text"
                  value={templateDraft.headerUnitInfo}
                  onChange={(e) =>
                    setTemplateDraft((p) => ({ ...p, headerUnitInfo: e.target.value }))
                  }
                  className="w-full px-3 py-2 rounded-lg bg-[#020B18] border border-white/15 text-white"
                />
              </div>
              <div>
                <label className="block text-[10px] font-bold uppercase text-slate-400 mb-1">
                  Certificate Title
                </label>
                <input
                  type="text"
                  value={templateDraft.certificateTitle}
                  onChange={(e) =>
                    setTemplateDraft((p) => ({ ...p, certificateTitle: e.target.value }))
                  }
                  className="w-full px-3 py-2 rounded-lg bg-[#020B18] border border-white/15 text-white"
                />
              </div>
              <div className="grid grid-cols-2 gap-3">
                <div>
                  <label className="block text-[10px] font-bold uppercase text-slate-400 mb-1">
                    Default Signatory Name
                  </label>
                  <input
                    type="text"
                    value={templateDraft.authorizedPersonName}
                    onChange={(e) =>
                      setTemplateDraft((p) => ({
                        ...p,
                        authorizedPersonName: e.target.value,
                      }))
                    }
                    className="w-full px-3 py-2 rounded-lg bg-[#020B18] border border-white/15 text-white"
                  />
                </div>
                <div>
                  <label className="block text-[10px] font-bold uppercase text-slate-400 mb-1">
                    Designation
                  </label>
                  <input
                    type="text"
                    value={templateDraft.authorizedPersonDesignation}
                    onChange={(e) =>
                      setTemplateDraft((p) => ({
                        ...p,
                        authorizedPersonDesignation: e.target.value,
                      }))
                    }
                    className="w-full px-3 py-2 rounded-lg bg-[#020B18] border border-white/15 text-white"
                  />
                </div>
              </div>

              <div className="grid grid-cols-2 gap-3">
                <div>
                  <label className="block text-[10px] font-bold uppercase text-slate-400 mb-1">
                    College Logo URL
                  </label>
                  <input
                    type="text"
                    value={templateDraft.collegeLogoUrl}
                    onChange={(e) =>
                      setTemplateDraft((p) => ({ ...p, collegeLogoUrl: e.target.value }))
                    }
                    placeholder={DEFAULT_COLLEGE_LOGO_PATH}
                    className="w-full px-3 py-2 rounded-lg bg-[#020B18] border border-white/15 text-white"
                  />
                </div>
                <div>
                  <label className="block text-[10px] font-bold uppercase text-slate-400 mb-1">
                    BNCC Logo URL
                  </label>
                  <input
                    type="text"
                    value={templateDraft.bnccLogoUrl}
                    onChange={(e) =>
                      setTemplateDraft((p) => ({ ...p, bnccLogoUrl: e.target.value }))
                    }
                    placeholder={DEFAULT_BNCC_LOGO_PATH}
                    className="w-full px-3 py-2 rounded-lg bg-[#020B18] border border-white/15 text-white"
                  />
                </div>
              </div>

              <div className="flex flex-wrap gap-4 pt-1">
                <label className="flex items-center gap-2 text-slate-200 font-bold cursor-pointer">
                  <input
                    type="checkbox"
                    checked={templateDraft.showQrCode}
                    onChange={(e) =>
                      setTemplateDraft((p) => ({ ...p, showQrCode: e.target.checked }))
                    }
                  />
                  <span>Show QR Code</span>
                </label>
                <label className="flex items-center gap-2 text-slate-200 font-bold cursor-pointer">
                  <input
                    type="checkbox"
                    checked={templateDraft.showSerialNumber}
                    onChange={(e) =>
                      setTemplateDraft((p) => ({
                        ...p,
                        showSerialNumber: e.target.checked,
                      }))
                    }
                  />
                  <span>Show Serial Number</span>
                </label>
                <label className="flex items-center gap-2 text-slate-200 font-bold cursor-pointer">
                  <input
                    type="checkbox"
                    checked={templateDraft.showOfficialSeal}
                    onChange={(e) =>
                      setTemplateDraft((p) => ({
                        ...p,
                        showOfficialSeal: e.target.checked,
                      }))
                    }
                  />
                  <span>Show Official Seal</span>
                </label>
              </div>

              <div>
                <label className="block text-[10px] font-bold uppercase text-slate-400 mb-1">
                  Default Body Template (Placeholders: [CADET NAME], [CADET NUMBER], [BATCH])
                </label>
                <textarea
                  rows={8}
                  value={templateDraft.bodyTemplate}
                  onChange={(e) =>
                    setTemplateDraft((p) => ({ ...p, bodyTemplate: e.target.value }))
                  }
                  className="w-full px-3 py-2 rounded-xl bg-[#020B18] border border-white/15 text-slate-100 font-serif leading-relaxed"
                />
              </div>
            </div>
          </div>

          <div className="xl:col-span-7 bg-[#061830] border border-white/10 rounded-2xl p-5 space-y-3">
            <h4 className="text-xs font-extrabold uppercase tracking-wider text-white">
              Template Live Sample Preview
            </h4>
            <div className="bg-slate-200 rounded-xl p-4 overflow-x-auto flex justify-center">
              <CertificateRenderer
                draft={{
                  cadetNameEnglish: "SAMPLE CADET NAME",
                  cadetNameBangla: "নমুনা ক্যাডেট নাম",
                  cadetNumber: "BD/2024/150001",
                  cadetRank: "Corporal",
                  batch: "2024",
                  platoon: "Cox’s Bazar City College BNCC Platoon (Army Wing)",
                  wing: "Army",
                  battalion: "15th BNCC Battalion",
                  regiment: "Karnaphuli Regiment",
                  company: "E Company",
                  institution: "Cox’s Bazar City College",
                  cadetPhotoUrl: "",
                  certificateType: templateDraft.certificateType,
                  certificatePurpose: "Bangladesh Army Recruitment Process",
                  certificateBody: renderCertificateBodyTemplate(templateDraft.bodyTemplate, {
                    cadetNameEnglish: "SAMPLE CADET NAME",
                    cadetNumber: "BD/2024/150001",
                    batch: "2024",
                  }),
                  authorizedPersonName: templateDraft.authorizedPersonName,
                  authorizedPersonDesignation: templateDraft.authorizedPersonDesignation,
                  authorizedOrganizationLine1: templateDraft.authorizedOrganizationLine1,
                  authorizedOrganizationLine2: templateDraft.authorizedOrganizationLine2,
                  authorizedSignatureUrl: templateDraft.authorizedSignatureUrl,
                  officialSealText: templateDraft.officialSealText,
                  showOfficialSeal: templateDraft.showOfficialSeal,
                  issueDate: new Date().toISOString().slice(0, 10),
                  serialNumber: "CBCC-BNCC-CERT-2026-SAMPLE",
                  additionalNotes: "",
                  collegeLogoUrl: templateDraft.collegeLogoUrl,
                  bnccLogoUrl: templateDraft.bnccLogoUrl,
                  headerMainHeading: templateDraft.headerMainHeading,
                  headerInstitutionName: templateDraft.headerInstitutionName,
                  headerUnitInfo: templateDraft.headerUnitInfo,
                  certificateTitle: templateDraft.certificateTitle,
                }}
                template={templateDraft}
                certificateId="PREVIEW"
                scale={0.68}
              />
            </div>
          </div>
        </div>
      )}

      {/* TAB 4: AUDIT TRAIL */}
      {subTab === "audit" && (
        <div className="bg-[#061830] border border-white/10 rounded-2xl overflow-hidden">
          <div className="p-4 border-b border-white/10">
            <h3 className="text-sm font-extrabold text-white">
              Certificate Governance &amp; Change Audit Trail
            </h3>
          </div>
          {auditLogs.length === 0 ? (
            <div className="p-10 text-center text-xs text-slate-400">
              No certificate audit entries recorded yet.
            </div>
          ) : (
            <div className="divide-y divide-white/10 max-h-[680px] overflow-y-auto">
              {auditLogs.map((log) => (
                <div key={log.id} className="p-4 space-y-1.5 text-xs">
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <div className="flex items-center gap-2">
                      <span className="px-2 py-0.5 rounded bg-[#C5A059]/20 text-[#C5A059] font-mono text-[10px] font-bold">
                        {log.action}
                      </span>
                      <span className="font-bold text-white">{log.actorName}</span>
                      <span className="text-slate-400">({log.actorRole})</span>
                    </div>
                    <span className="font-mono text-[11px] text-slate-400">
                      {new Date(log.timestamp).toLocaleString()}
                    </span>
                  </div>
                  <p className="text-slate-200">{log.summary}</p>
                  {log.diffs && log.diffs.length > 0 && (
                    <div className="mt-1.5 pl-3 border-l border-white/15 space-y-1 text-[11px] text-slate-400">
                      {log.diffs.map((d, i) => (
                        <div key={i}>
                          <strong className="text-slate-200">{d.field}:</strong>{" "}
                          <span className="line-through text-rose-300/80">
                            {d.previousValue || "(empty)"}
                          </span>{" "}
                          →{" "}
                          <span className="text-emerald-300">{d.newValue || "(empty)"}</span>
                        </div>
                      ))}
                    </div>
                  )}
                </div>
              ))}
            </div>
          )}
        </div>
      )}

      {/* VIEW MODAL FOR ISSUED CERTIFICATE + QR CODE MANAGEMENT */}
      {viewingIssued && (
        <div className="fixed inset-0 z-50 bg-slate-950/80 backdrop-blur-xs flex items-center justify-center p-4">
          <div className="bg-white rounded-2xl border border-slate-300 max-w-6xl w-full max-h-[95vh] flex flex-col overflow-hidden shadow-2xl">
            <div className="px-5 py-3.5 bg-[#002147] text-white flex flex-wrap items-center justify-between gap-3">
              <div>
                <p className="text-sm font-extrabold">
                  {viewingIssued.serialNumber} · {viewingIssued.certificateDataSnapshot.cadetNameEnglish}
                </p>
                <p className="text-[11px] text-slate-300">
                  ID: {viewingIssued.certificateId} · Revision {viewingIssued.revisionNumber} · {viewingIssued.status}
                </p>
              </div>
              <div className="flex items-center gap-2">
                <button
                  type="button"
                  disabled={busyAction === `dl_${viewingIssued.certificateId}`}
                  onClick={() => void handleDownloadPdf(viewingIssued)}
                  className="px-3.5 py-1.5 rounded-lg bg-[#C5A059] text-[#002147] text-xs font-extrabold flex items-center gap-1.5 cursor-pointer"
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
                    }
                  }}
                  className="px-3.5 py-1.5 rounded-lg bg-white/15 text-white text-xs font-bold flex items-center gap-1.5 cursor-pointer"
                >
                  <Printer size={14} />
                  <span>Print</span>
                </button>
                <button
                  type="button"
                  onClick={() => setViewingIssued(null)}
                  className="p-1.5 rounded-lg hover:bg-white/15 text-slate-300 cursor-pointer"
                >
                  <XCircle size={18} />
                </button>
              </div>
            </div>

            {/* QR CODE MANAGEMENT STRIP */}
            <div className="px-5 py-3 bg-[#061830] text-white border-b border-white/10 grid grid-cols-1 lg:grid-cols-[1fr_auto] gap-4 items-center text-xs">
              <div className="space-y-2">
                <div className="flex flex-wrap items-center gap-3">
                  <span className="font-extrabold flex items-center gap-1.5 text-[#C5A059]">
                    <QrCode size={14} />
                    <span>QR Code Management:</span>
                  </span>
                  <button
                    type="button"
                    onClick={() => setQrEditMode("auto")}
                    className={`px-3 py-1 rounded-lg border font-bold cursor-pointer ${
                      qrEditMode === "auto"
                        ? "bg-[#C5A059] text-[#002147] border-[#C5A059]"
                        : "bg-white/5 text-slate-200 border-white/15"
                    }`}
                  >
                    Option A: Automatic Verification URL
                  </button>
                  <button
                    type="button"
                    onClick={() => setQrEditMode("custom")}
                    className={`px-3 py-1 rounded-lg border font-bold cursor-pointer ${
                      qrEditMode === "custom"
                        ? "bg-[#C5A059] text-[#002147] border-[#C5A059]"
                        : "bg-white/5 text-slate-200 border-white/15"
                    }`}
                  >
                    Option B: Custom URL
                  </button>
                </div>

                {qrEditMode === "custom" && (
                  <div className="flex flex-wrap items-center gap-2">
                    <Link2 size={13} className="text-[#C5A059] shrink-0" />
                    <input
                      type="url"
                      value={qrEditCustomUrl}
                      onChange={(e) => setQrEditCustomUrl(e.target.value)}
                      placeholder="https://example.com/custom-verification"
                      className="flex-1 min-w-[240px] px-3 py-1.5 rounded-lg bg-[#020B18] border border-white/15 text-white font-mono text-xs"
                    />
                  </div>
                )}

                <p className="text-[11px] font-mono text-slate-300 break-all">
                  Active Target:{" "}
                  <span className="text-[#C5A059]">
                    {resolveCertificateQrUrl({
                      draft: {
                        ...viewingIssued.certificateDataSnapshot,
                        qrMode: qrEditMode,
                        customQrUrl: qrEditCustomUrl,
                      },
                      certificateId: viewingIssued.certificateId,
                    })}
                  </span>
                </p>

                {photoErrorState?.context === "qr_update" && (
                  <div className="p-2.5 rounded-lg bg-rose-500/20 border border-rose-400/50 text-rose-100 flex flex-wrap items-center justify-between gap-2">
                    <span>{photoErrorState.message}</span>
                    <button
                      type="button"
                      disabled={retryingPhoto}
                      onClick={() => void handleRetryCandidatePhoto("qr_update")}
                      className="px-2.5 py-1 rounded bg-rose-500 text-white font-bold flex items-center gap-1 cursor-pointer"
                    >
                      <RefreshCw size={12} className={retryingPhoto ? "animate-spin" : ""} />
                      <span>Retry Photo Load</span>
                    </button>
                  </div>
                )}
              </div>

              <div className="flex items-center gap-3 shrink-0">
                <div className="bg-white p-1.5 rounded-lg border border-slate-300">
                  <QRCodeSVG
                    value={resolveCertificateQrUrl({
                      draft: {
                        ...viewingIssued.certificateDataSnapshot,
                        qrMode: qrEditMode,
                        customQrUrl: qrEditCustomUrl,
                      },
                      certificateId: viewingIssued.certificateId,
                    })}
                    size={64}
                    level="M"
                  />
                </div>
                <button
                  type="button"
                  disabled={busyAction === "qr_save"}
                  onClick={() => void handleSaveIssuedQrAndRebuildPdf()}
                  className="px-4 py-2 rounded-xl bg-[#C5A059] hover:bg-[#d6b36c] text-[#002147] font-black flex items-center gap-1.5 cursor-pointer disabled:opacity-60"
                >
                  {busyAction === "qr_save" ? (
                    <Loader2 size={14} className="animate-spin" />
                  ) : (
                    <Save size={14} />
                  )}
                  <span>Save QR &amp; Rebuild Stored PDF</span>
                </button>
              </div>
            </div>

            <div className="flex-1 overflow-auto p-6 bg-slate-200 flex justify-center">
              <CertificateRenderer
                ref={modalPreviewRef}
                draft={{
                  ...viewingIssued.certificateDataSnapshot,
                  qrMode: qrEditMode,
                  customQrUrl: qrEditCustomUrl,
                }}
                template={activeTemplate}
                certificateId={viewingIssued.certificateId}
                isRevoked={viewingIssued.status === "Revoked"}
                scale={0.76}
              />
            </div>
          </div>
        </div>
      )}

      {/* REISSUE MODAL */}
      {reissuingCert && reissueDraft && (
        <div className="fixed inset-0 z-50 bg-slate-950/80 backdrop-blur-xs flex items-center justify-center p-4">
          <div className="bg-[#061830] border border-white/15 text-white rounded-2xl max-w-2xl w-full p-6 space-y-4 shadow-2xl max-h-[90vh] overflow-y-auto">
            <div className="flex items-center justify-between">
              <h3 className="text-base font-extrabold">
                Reissue Revision — {reissuingCert.serialNumber}
              </h3>
              <button
                type="button"
                onClick={() => setReissuingCert(null)}
                className="text-slate-400 hover:text-white cursor-pointer"
              >
                <X size={18} />
              </button>
            </div>
            <p className="text-xs text-slate-300">
              Reissuing creates Revision {(reissuingCert.revisionNumber || 1) + 1} with a new
              Serial Number and immutable snapshot while preserving the historical audit record.
            </p>
            <div className="grid grid-cols-1 sm:grid-cols-2 gap-3 text-xs">
              <div>
                <label className="block text-[10px] font-bold uppercase text-slate-400 mb-1">
                  Cadet Name (EN)
                </label>
                <input
                  type="text"
                  value={reissueDraft.cadetNameEnglish}
                  onChange={(e) =>
                    setReissueDraft((p) => (p ? { ...p, cadetNameEnglish: e.target.value } : p))
                  }
                  className="w-full px-3 py-2 rounded-lg bg-[#020B18] border border-white/15 text-white"
                />
              </div>
              <div>
                <label className="block text-[10px] font-bold uppercase text-slate-400 mb-1">
                  Rank on Reissued Certificate
                </label>
                <input
                  type="text"
                  value={reissueDraft.cadetRank}
                  onChange={(e) =>
                    setReissueDraft((p) => (p ? { ...p, cadetRank: e.target.value } : p))
                  }
                  className="w-full px-3 py-2 rounded-lg bg-[#020B18] border border-white/15 text-white"
                />
              </div>
            </div>
            <div>
              <label className="block text-[10px] font-bold uppercase text-slate-400 mb-1">
                Certificate Body
              </label>
              <textarea
                rows={6}
                value={reissueDraft.certificateBody}
                onChange={(e) =>
                  setReissueDraft((p) => (p ? { ...p, certificateBody: e.target.value } : p))
                }
                className="w-full px-3 py-2 rounded-lg bg-[#020B18] border border-white/15 text-xs text-white font-serif"
              />
            </div>
            <div>
              <label className="block text-[10px] font-bold uppercase text-slate-400 mb-1">
                Reason for Reissue
              </label>
              <input
                type="text"
                value={reissueReason}
                onChange={(e) => setReissueReason(e.target.value)}
                placeholder="e.g., Updated rank endorsement / spelling correction"
                className="w-full px-3 py-2 rounded-lg bg-[#020B18] border border-white/15 text-xs text-white"
              />
            </div>
            <div className="p-3 rounded-xl bg-[#020B18] border border-white/10 space-y-2.5 text-xs">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <span className="font-bold text-white flex items-center gap-1.5">
                  <QrCode size={14} className="text-[#C5A059]" />
                  <span>QR Code Mode</span>
                </span>
                <div className="flex gap-1.5">
                  <button
                    type="button"
                    onClick={() =>
                      setReissueDraft((p) => (p ? { ...p, qrMode: "auto" } : p))
                    }
                    className={`px-2.5 py-1 rounded-lg border font-bold cursor-pointer ${
                      (reissueDraft.qrMode || "auto") === "auto"
                        ? "bg-[#C5A059] text-[#002147] border-[#C5A059]"
                        : "bg-white/5 text-slate-300 border-white/15"
                    }`}
                  >
                    Auto Verify URL
                  </button>
                  <button
                    type="button"
                    onClick={() =>
                      setReissueDraft((p) => (p ? { ...p, qrMode: "custom" } : p))
                    }
                    className={`px-2.5 py-1 rounded-lg border font-bold cursor-pointer ${
                      reissueDraft.qrMode === "custom"
                        ? "bg-[#C5A059] text-[#002147] border-[#C5A059]"
                        : "bg-white/5 text-slate-300 border-white/15"
                    }`}
                  >
                    Custom URL
                  </button>
                </div>
              </div>
              {reissueDraft.qrMode === "custom" && (
                <input
                  type="url"
                  value={reissueDraft.customQrUrl || ""}
                  onChange={(e) =>
                    setReissueDraft((p) => (p ? { ...p, customQrUrl: e.target.value } : p))
                  }
                  placeholder="https://example.com/verify/..."
                  className="w-full px-3 py-1.5 rounded-lg bg-[#061830] border border-white/15 text-white font-mono text-xs"
                />
              )}
            </div>
            {photoErrorState?.context === "reissue" && (
              <div className="p-3 rounded-xl bg-rose-500/15 border border-rose-400/40 text-rose-100 text-xs flex flex-wrap items-center justify-between gap-2">
                <span>{photoErrorState.message}</span>
                <button
                  type="button"
                  disabled={retryingPhoto}
                  onClick={() => void handleRetryCandidatePhoto("reissue")}
                  className="px-3 py-1 rounded-lg bg-rose-500 text-white font-bold flex items-center gap-1 cursor-pointer"
                >
                  <RefreshCw size={12} className={retryingPhoto ? "animate-spin" : ""} />
                  <span>Retry Photo Load</span>
                </button>
              </div>
            )}
            <label className="flex items-center gap-2 text-xs text-amber-200 cursor-pointer">
              <input
                type="checkbox"
                checked={reissueRankScope === "update_permanent"}
                onChange={(e) =>
                  setReissueRankScope(
                    e.target.checked ? "update_permanent" : "certificate_only"
                  )
                }
              />
              <span>Also update Cadet Profile permanent rank in database</span>
            </label>
            <div className="flex justify-end gap-2 pt-2">
              <button
                type="button"
                onClick={() => setReissuingCert(null)}
                className="px-4 py-2 rounded-xl bg-white/10 text-xs font-bold cursor-pointer"
              >
                Cancel
              </button>
              <button
                type="button"
                disabled={busyAction === "reissue"}
                onClick={() => void handleSubmitReissue()}
                className="px-5 py-2 rounded-xl bg-[#C5A059] text-[#002147] text-xs font-black flex items-center gap-1.5 cursor-pointer"
              >
                {busyAction === "reissue" && <Loader2 size={14} className="animate-spin" />}
                <span>Issue Revision</span>
              </button>
            </div>
          </div>
        </div>
      )}

      {/* REVOKE MODAL */}
      {revokingCert && (
        <div className="fixed inset-0 z-50 bg-slate-950/80 backdrop-blur-xs flex items-center justify-center p-4">
          <div className="bg-[#061830] border border-rose-500/40 text-white rounded-2xl max-w-md w-full p-6 space-y-4 shadow-2xl">
            <div className="flex items-center gap-2.5 text-rose-300">
              <ShieldAlert size={20} />
              <h3 className="text-base font-extrabold">Revoke Certificate</h3>
            </div>
            <p className="text-xs text-slate-300">
              Revoking <strong>{revokingCert.serialNumber}</strong> immediately flags public &amp;
              QR verification as <strong>REVOKED / INVALID</strong>.
            </p>
            <textarea
              rows={3}
              value={revokeReason}
              onChange={(e) => setRevokeReason(e.target.value)}
              placeholder="Enter official revocation reason..."
              className="w-full px-3 py-2 rounded-xl bg-[#020B18] border border-white/15 text-xs text-white"
            />
            <div className="flex justify-end gap-2">
              <button
                type="button"
                onClick={() => setRevokingCert(null)}
                className="px-4 py-2 rounded-xl bg-white/10 text-xs font-bold cursor-pointer"
              >
                Cancel
              </button>
              <button
                type="button"
                disabled={busyAction === "revoke"}
                onClick={() => void handleConfirmRevoke()}
                className="px-4 py-2 rounded-xl bg-rose-600 hover:bg-rose-700 text-white text-xs font-black flex items-center gap-1.5 cursor-pointer"
              >
                {busyAction === "revoke" && <Loader2 size={14} className="animate-spin" />}
                <span>Confirm Revoke</span>
              </button>
            </div>
          </div>
        </div>
      )}

      {/* DIRECT GENERATE & ISSUE CERTIFICATE MODAL */}
      {directModalOpen && directDraft && (
        <div className="fixed inset-0 z-50 bg-slate-950/85 backdrop-blur-xs flex items-center justify-center p-4">
          <div className="bg-[#061830] border border-[#C5A059]/40 text-white rounded-2xl max-w-6xl w-full max-h-[94vh] flex flex-col overflow-hidden shadow-2xl">
            <div className="px-5 py-3.5 bg-[#002147] border-b border-white/10 flex flex-wrap items-center justify-between gap-3">
              <div className="flex items-center gap-2.5">
                <Award size={18} className="text-[#C5A059]" />
                <div>
                  <h3 className="text-sm font-extrabold text-white">
                    Direct Generate &amp; Issue Certificate
                  </h3>
                  <p className="text-[11px] text-slate-300">
                    Select an existing Cadet/Applicant/Member or enter candidate details manually to issue immediately.
                  </p>
                </div>
              </div>
              <button
                type="button"
                onClick={() => setDirectModalOpen(false)}
                className="p-1.5 rounded-lg hover:bg-white/15 text-slate-300 cursor-pointer"
              >
                <X size={18} />
              </button>
            </div>

            <div className="flex-1 overflow-y-auto p-5 grid grid-cols-1 lg:grid-cols-12 gap-5 items-start">
              {/* Left: Member Picker + Core Form */}
              <div className="lg:col-span-6 space-y-4 text-xs">
                <div className="flex items-center gap-2">
                  <button
                    type="button"
                    onClick={() => setDirectMode("member")}
                    className={`flex-1 py-2 px-3 rounded-xl font-bold border text-xs cursor-pointer ${
                      directMode === "member"
                        ? "bg-[#C5A059] text-[#002147] border-[#C5A059]"
                        : "bg-white/5 text-slate-300 border-white/15"
                    }`}
                  >
                    Select Existing Cadet / User
                  </button>
                  <button
                    type="button"
                    onClick={() => {
                      setDirectMode("manual");
                      setSelectedMemberUid("");
                    }}
                    className={`flex-1 py-2 px-3 rounded-xl font-bold border text-xs flex items-center justify-center gap-1.5 cursor-pointer ${
                      directMode === "manual"
                        ? "bg-[#C5A059] text-[#002147] border-[#C5A059]"
                        : "bg-white/5 text-slate-300 border-white/15"
                    }`}
                  >
                    <UserPlus size={13} />
                    <span>Manual Candidate Entry</span>
                  </button>
                </div>

                {directMode === "member" && (
                  <div className="p-3.5 rounded-xl bg-[#020B18] border border-white/10 space-y-2.5">
                    <div className="flex items-center justify-between gap-2">
                      <span className="text-[10px] font-bold uppercase tracking-wider text-slate-400">
                        Pick Registered Member / Cadet / Applicant
                      </span>
                      {directoryLoading && (
                        <span className="text-[10px] text-[#C5A059] flex items-center gap-1">
                          <Loader2 size={11} className="animate-spin" /> Loading...
                        </span>
                      )}
                    </div>
                    <div className="relative">
                      <Search
                        size={13}
                        className="absolute left-3 top-1/2 -translate-y-1/2 text-slate-400"
                      />
                      <input
                        type="text"
                        value={memberSearch}
                        onChange={(e) => setMemberSearch(e.target.value)}
                        placeholder="Search by name, cadet number, or email..."
                        className="w-full pl-8 pr-3 py-1.5 rounded-lg bg-[#061830] border border-white/15 text-white text-xs"
                      />
                    </div>
                    <select
                      value={selectedMemberUid}
                      onChange={(e) => void handleSelectDirectMember(e.target.value)}
                      className="w-full px-3 py-2 rounded-lg bg-[#061830] border border-white/15 text-white text-xs"
                    >
                      <option value="">-- Choose Candidate from System Directory --</option>
                      {directoryUsers
                        .filter((u) => {
                          const q = memberSearch.trim().toLowerCase();
                          if (!q) return true;
                          return (
                            (u.displayName || "").toLowerCase().includes(q) ||
                            (u.email || "").toLowerCase().includes(q) ||
                            (u.cadetNumber || "").toLowerCase().includes(q)
                          );
                        })
                        .slice(0, 120)
                        .map((u) => (
                          <option key={u.uid} value={u.uid}>
                            {u.displayName || u.email || u.uid}
                            {u.cadetNumber ? ` (${u.cadetNumber})` : ""} — {u.cadetStatus || u.role}
                          </option>
                        ))}
                    </select>
                  </div>
                )}

                <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                  <div>
                    <label className="block text-[10px] font-bold uppercase text-slate-400 mb-1">
                      Cadet / Candidate Name (English) *
                    </label>
                    <input
                      type="text"
                      value={directDraft.cadetNameEnglish}
                      onChange={(e) =>
                        setDirectDraft((p) =>
                          p ? { ...p, cadetNameEnglish: e.target.value } : p
                        )
                      }
                      placeholder="Full Name in English"
                      className="w-full px-3 py-2 rounded-lg bg-[#020B18] border border-white/15 text-white"
                    />
                  </div>
                  <div>
                    <label className="block text-[10px] font-bold uppercase text-slate-400 mb-1">
                      Cadet Number (or N/A)
                    </label>
                    <input
                      type="text"
                      value={directDraft.cadetNumber}
                      onChange={(e) =>
                        setDirectDraft((p) => (p ? { ...p, cadetNumber: e.target.value } : p))
                      }
                      placeholder="e.g., BD/2024/150001"
                      className="w-full px-3 py-2 rounded-lg bg-[#020B18] border border-white/15 text-white font-mono"
                    />
                  </div>
                  <div>
                    <label className="block text-[10px] font-bold uppercase text-slate-400 mb-1">
                      Rank
                    </label>
                    <input
                      list="cert-rank-suggestions"
                      value={directDraft.cadetRank}
                      onChange={(e) =>
                        setDirectDraft((p) => (p ? { ...p, cadetRank: e.target.value } : p))
                      }
                      className="w-full px-3 py-2 rounded-lg bg-[#020B18] border border-white/15 text-white"
                    />
                  </div>
                  <div>
                    <label className="block text-[10px] font-bold uppercase text-slate-400 mb-1">
                      Enrollment Batch
                    </label>
                    <input
                      type="text"
                      value={directDraft.batch}
                      onChange={(e) =>
                        setDirectDraft((p) => (p ? { ...p, batch: e.target.value } : p))
                      }
                      placeholder="e.g., 2024"
                      className="w-full px-3 py-2 rounded-lg bg-[#020B18] border border-white/15 text-white"
                    />
                  </div>
                  <div>
                    <label className="block text-[10px] font-bold uppercase text-slate-400 mb-1">
                      Certificate Type
                    </label>
                    <input
                      type="text"
                      value={directDraft.certificateType}
                      onChange={(e) =>
                        setDirectDraft((p) =>
                          p ? { ...p, certificateType: e.target.value } : p
                        )
                      }
                      className="w-full px-3 py-2 rounded-lg bg-[#020B18] border border-white/15 text-white"
                    />
                  </div>
                  <div>
                    <label className="block text-[10px] font-bold uppercase text-slate-400 mb-1">
                      Purpose
                    </label>
                    <input
                      list="cert-purpose-suggestions"
                      value={directDraft.certificatePurpose}
                      onChange={(e) =>
                        setDirectDraft((p) =>
                          p ? { ...p, certificatePurpose: e.target.value } : p
                        )
                      }
                      className="w-full px-3 py-2 rounded-lg bg-[#020B18] border border-white/15 text-white"
                    />
                  </div>
                  <div>
                    <label className="block text-[10px] font-bold uppercase text-slate-400 mb-1">
                      Issue Date
                    </label>
                    <input
                      type="date"
                      value={directDraft.issueDate}
                      onChange={(e) =>
                        setDirectDraft((p) => (p ? { ...p, issueDate: e.target.value } : p))
                      }
                      className="w-full px-3 py-2 rounded-lg bg-[#020B18] border border-white/15 text-white"
                    />
                  </div>
                  <div>
                    <label className="block text-[10px] font-bold uppercase text-slate-400 mb-1">
                      Cadet Photo URL / Upload
                    </label>
                    <div className="flex items-center gap-1.5">
                      <input
                        type="text"
                        value={directDraft.cadetPhotoUrl}
                        onChange={(e) =>
                          setDirectDraft((p) =>
                            p ? { ...p, cadetPhotoUrl: e.target.value } : p
                          )
                        }
                        placeholder="Optional photo URL"
                        className="flex-1 min-w-0 px-3 py-2 rounded-lg bg-[#020B18] border border-white/15 text-white"
                      />
                      <label className="px-2.5 py-2 rounded-lg bg-white/10 hover:bg-white/20 text-white font-bold cursor-pointer inline-flex items-center gap-1 shrink-0">
                        <Upload size={12} />
                        <input
                          type="file"
                          accept="image/*"
                          className="hidden"
                          onChange={(e) =>
                            handleSignatureFileChange(e, (url) =>
                              setDirectDraft((p) => (p ? { ...p, cadetPhotoUrl: url } : p))
                            )
                          }
                        />
                      </label>
                    </div>
                  </div>
                  <div>
                    <label className="block text-[10px] font-bold uppercase text-slate-400 mb-1">
                      Signatory Name
                    </label>
                    <input
                      type="text"
                      value={directDraft.authorizedPersonName}
                      onChange={(e) =>
                        setDirectDraft((p) =>
                          p ? { ...p, authorizedPersonName: e.target.value } : p
                        )
                      }
                      className="w-full px-3 py-2 rounded-lg bg-[#020B18] border border-white/15 text-white"
                    />
                  </div>
                  <div>
                    <label className="block text-[10px] font-bold uppercase text-slate-400 mb-1">
                      Signatory Designation
                    </label>
                    <input
                      type="text"
                      value={directDraft.authorizedPersonDesignation}
                      onChange={(e) =>
                        setDirectDraft((p) =>
                          p ? { ...p, authorizedPersonDesignation: e.target.value } : p
                        )
                      }
                      className="w-full px-3 py-2 rounded-lg bg-[#020B18] border border-white/15 text-white"
                    />
                  </div>
                </div>

                <div>
                  <div className="flex items-center justify-between mb-1">
                    <label className="text-[10px] font-bold uppercase text-slate-400">
                      Certificate Body Content
                    </label>
                    <button
                      type="button"
                      onClick={() =>
                        setDirectDraft((p) =>
                          p
                            ? {
                                ...p,
                                certificateBody: renderCertificateBodyTemplate(
                                  activeTemplate.bodyTemplate,
                                  p
                                ),
                              }
                            : p
                        )
                      }
                      className="text-[11px] font-bold text-[#C5A059] hover:underline flex items-center gap-1 cursor-pointer"
                    >
                      <RotateCcw size={11} />
                      <span>Auto-Fill Body from Template</span>
                    </button>
                  </div>
                  <textarea
                    rows={5}
                    value={directDraft.certificateBody}
                    onChange={(e) =>
                      setDirectDraft((p) => (p ? { ...p, certificateBody: e.target.value } : p))
                    }
                    className="w-full px-3 py-2 rounded-xl bg-[#020B18] border border-white/15 text-xs text-slate-100 font-serif leading-relaxed"
                  />
                </div>

                {/* QR CODE CONFIGURATION FOR DIRECT CERTIFICATE */}
                <div className="p-3.5 rounded-xl bg-[#020B18] border border-white/10 space-y-2.5 text-xs">
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <span className="font-extrabold text-white flex items-center gap-1.5">
                      <QrCode size={14} className="text-[#C5A059]" />
                      <span>QR Code Configuration</span>
                    </span>
                    <div className="flex gap-1.5">
                      <button
                        type="button"
                        onClick={() =>
                          setDirectDraft((p) => (p ? { ...p, qrMode: "auto" } : p))
                        }
                        className={`px-2.5 py-1 rounded-lg border font-bold cursor-pointer ${
                          (directDraft.qrMode || "auto") === "auto"
                            ? "bg-[#C5A059] text-[#002147] border-[#C5A059]"
                            : "bg-white/5 text-slate-300 border-white/15"
                        }`}
                      >
                        Option A: Automatic QR
                      </button>
                      <button
                        type="button"
                        onClick={() =>
                          setDirectDraft((p) => (p ? { ...p, qrMode: "custom" } : p))
                        }
                        className={`px-2.5 py-1 rounded-lg border font-bold cursor-pointer ${
                          directDraft.qrMode === "custom"
                            ? "bg-[#C5A059] text-[#002147] border-[#C5A059]"
                            : "bg-white/5 text-slate-300 border-white/15"
                        }`}
                      >
                        Option B: Custom URL
                      </button>
                    </div>
                  </div>
                  <div className="flex items-center gap-3">
                    <div className="flex-1 space-y-1.5">
                      {directDraft.qrMode === "custom" ? (
                        <input
                          type="url"
                          value={directDraft.customQrUrl || ""}
                          onChange={(e) =>
                            setDirectDraft((p) =>
                              p ? { ...p, customQrUrl: e.target.value } : p
                            )
                          }
                          placeholder="https://example.com/verify/..."
                          className="w-full px-3 py-1.5 rounded-lg bg-[#061830] border border-white/15 text-white font-mono text-xs"
                        />
                      ) : (
                        <p className="text-[11px] text-slate-300">
                          Automatically points QR scan to the certificate verification page.
                        </p>
                      )}
                      <p className="text-[10px] font-mono text-slate-400 break-all">
                        Preview:{" "}
                        {resolveCertificateQrUrl({
                          draft: directDraft,
                          certificateId: "DIRECT-PREVIEW",
                        })}
                      </p>
                    </div>
                    <div className="bg-white p-1.5 rounded-lg border border-slate-300 shrink-0">
                      <QRCodeSVG
                        value={resolveCertificateQrUrl({
                          draft: directDraft,
                          certificateId: "DIRECT-PREVIEW",
                        })}
                        size={58}
                        level="M"
                      />
                    </div>
                  </div>
                </div>

                {!directDraft.cadetPhotoUrl.trim() && (
                  <label className="flex items-center gap-2 text-xs text-amber-200 cursor-pointer">
                    <input
                      type="checkbox"
                      checked={directAllowMissingPhoto}
                      onChange={(e) => setDirectAllowMissingPhoto(e.target.checked)}
                    />
                    <span>Confirm issuance without candidate photograph</span>
                  </label>
                )}

                {photoErrorState?.context === "direct" && (
                  <div className="p-3 rounded-xl bg-rose-500/15 border border-rose-400/40 text-rose-100 text-xs flex flex-wrap items-center justify-between gap-2">
                    <span>{photoErrorState.message}</span>
                    <button
                      type="button"
                      disabled={retryingPhoto}
                      onClick={() => void handleRetryCandidatePhoto("direct")}
                      className="px-3 py-1 rounded-lg bg-rose-500 text-white font-bold flex items-center gap-1 cursor-pointer"
                    >
                      <RefreshCw size={12} className={retryingPhoto ? "animate-spin" : ""} />
                      <span>Retry Photo Load</span>
                    </button>
                  </div>
                )}

                {directMode === "member" && selectedMemberUid && (
                  <label className="flex items-center gap-2 text-xs text-amber-200 cursor-pointer">
                    <input
                      type="checkbox"
                      checked={directRankScope === "update_permanent"}
                      onChange={(e) =>
                        setDirectRankScope(
                          e.target.checked ? "update_permanent" : "certificate_only"
                        )
                      }
                    />
                    <span>Also update candidate&apos;s permanent Cadet Rank in database</span>
                  </label>
                )}

                <div>
                  <label className="block text-[10px] font-bold uppercase text-slate-400 mb-1">
                    Admin Notes (Optional)
                  </label>
                  <input
                    type="text"
                    value={directAdminNotes}
                    onChange={(e) => setDirectAdminNotes(e.target.value)}
                    placeholder="e.g., Issued for recruitment verification"
                    className="w-full px-3 py-2 rounded-lg bg-[#020B18] border border-white/15 text-white"
                  />
                </div>
              </div>

              {/* Right: Live Scaled Preview */}
              <div className="lg:col-span-6 space-y-3">
                <div className="flex items-center justify-between text-xs">
                  <span className="font-bold uppercase tracking-wider text-slate-300 flex items-center gap-1.5">
                    <Eye size={14} className="text-[#C5A059]" />
                    Live Certificate Preview
                  </span>
                  <span className="text-[11px] text-slate-400">
                    Serial auto-assigned upon issuance
                  </span>
                </div>
                <div className="bg-slate-200 rounded-xl p-3 overflow-x-auto flex justify-center">
                  <CertificateRenderer
                    draft={directDraft}
                    template={activeTemplate}
                    certificateId="DIRECT-PREVIEW"
                    scale={0.56}
                  />
                </div>
              </div>
            </div>

            <div className="px-5 py-3.5 bg-[#002147] border-t border-white/10 flex flex-wrap items-center justify-end gap-2.5">
              <button
                type="button"
                onClick={() => setDirectModalOpen(false)}
                className="px-4 py-2 rounded-xl bg-white/10 hover:bg-white/20 text-xs font-bold text-white cursor-pointer"
              >
                Cancel
              </button>
              <button
                type="button"
                disabled={busyAction !== null}
                onClick={() => void handleSubmitDirectGenerate()}
                className="px-5 py-2.5 rounded-xl bg-[#C5A059] hover:bg-[#d6b36c] text-[#002147] text-xs font-black uppercase tracking-wider flex items-center gap-2 disabled:opacity-50 cursor-pointer shadow-lg"
              >
                {busyAction === "direct_issue" ? (
                  <Loader2 size={15} className="animate-spin" />
                ) : (
                  <CheckCircle2 size={15} />
                )}
                <span>Generate &amp; Issue Certificate</span>
              </button>
            </div>
          </div>
        </div>
      )}

      {/* Hidden Full-Resolution Sheets for Canonical PDF Rendering */}
      {pdfRenderState && (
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
            ref={fullPdfExportRef}
            draft={pdfRenderState.draft}
            template={activeTemplate}
            certificateId={pdfRenderState.certificateId}
            isRevoked={pdfRenderState.isRevoked}
            scale={1}
          />
        </div>
      )}
    </div>
  );
};
