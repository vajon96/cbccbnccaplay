import React, { useCallback, useEffect, useMemo, useRef, useState } from "react";
import * as XLSX from "xlsx";
import {
  Database,
  Search,
  RefreshCw,
  Download,
  FileSpreadsheet,
  Plus,
  Eye,
  Edit3,
  CheckCircle2,
  XCircle,
  AlertTriangle,
  Clock,
  Upload,
  ShieldCheck,
  History,
  X,
  Loader2,
  UserCheck,
  MessageSquarePlus,
  Filter,
  Archive,
  FileText,
  Camera,
  RotateCcw,
  Lock,
  Unlink,
  Trash2,
  UserX,
  Image as ImageIcon,
} from "lucide-react";
import {
  CadetClaimRequest,
  CadetImportConflict,
  CadetImportLog,
  CadetNumberHistoryEntry,
  CadetPhotoHistoryEntry,
  CadetProfileLink,
  CadetRecordHistoryEntry,
  CentralCadetOverviewStats,
  CentralCadetRecord,
  CentralDataSource,
  ClaimAccountSnapshot,
  DeletionOperationMode,
} from "../../types/centralCadet";
import {
  STANDARD_CENTRAL_IMPORT_FIELDS,
  autoGuessColumnMapping,
  buildRecordFromMappedRow,
} from "../../lib/centralCadetImport";
import {
  CentralCadetApiError,
  adminCommitCentralImport,
  adminCreateCentralCadet,
  adminDisconnectCentralClaim,
  adminFetchCentralCadetDetail,
  adminFetchCentralCadets,
  adminFetchCentralClaims,
  adminFetchCentralOverview,
  adminFetchPhotoHistory,
  adminPreviewCentralImport,
  adminReviewClaimRequest,
  adminReviewPhotoHistory,
  adminReviewUserProfileCompletion,
  adminUpdateCentralCadet,
  adminUpdateCentralRecordNumbers,
  normalizeSubmittedPhotoUrl,
} from "../../services/centralCadetService";
import { resolveMediaUrl } from "../../lib/api";
import { getSession } from "../../lib/auth";
import { RecordDeletionModal } from "./RecordDeletionModal";
import { LocalSyncManagerCard } from "./LocalSyncManagerCard";
import { CadetPhotoExcelModal, downloadSampleCadetPhotoExcel } from "../cms/CadetPhotoExcelModal";

function CadetThumb({
  photoUrl,
  name,
  sizeClass = "w-10 h-10 rounded-xl",
}: {
  photoUrl?: string;
  name: string;
  sizeClass?: string;
}) {
  const [failed, setFailed] = useState(false);
  useEffect(() => {
    setFailed(false);
  }, [photoUrl]);
  const resolved = photoUrl ? resolveMediaUrl(photoUrl) : "";
  const safeSrc = resolved && /^https?:\/\//i.test(resolved) ? encodeURI(resolved) : resolved;
  const initial = (name || "C").trim().charAt(0).toUpperCase();

  if (!safeSrc || failed) {
    return (
      <div
        className={`${sizeClass} bg-[#020B18] border border-white/15 text-[#C5A059] font-extrabold text-xs flex items-center justify-center shrink-0`}
      >
        {initial}
      </div>
    );
  }

  return (
    <img
      src={safeSrc}
      alt={name}
      loading="lazy"
      referrerPolicy="no-referrer"
      onError={() => setFailed(true)}
      className={`${sizeClass} object-cover border border-[#C5A059]/35 bg-[#020B18] shrink-0`}
    />
  );
}

interface CentralCadetDatabaseWorkspaceProps {
  onNotify?: (type: "success" | "error", text: string) => void;
  onPendingClaimsCountChange?: (count: number) => void;
  onRequireReauth?: () => void;
  refreshTrigger?: number;
  canPermanentDelete?: boolean;
}

type WorkspaceTab = "directory" | "claims" | "photo-history" | "import" | "audit" | "local-sync";
type ClaimFilter =
  | "ALL"
  | "PENDING_VERIFICATION"
  | "MANUAL_VERIFICATION"
  | "ADDITIONAL_INFO_REQUESTED"
  | "APPROVED"
  | "REJECTED"
  | "DUPLICATE_ALERTS";

type PhotoHistoryEntryWithMeta = CadetPhotoHistoryEntry & {
  cadetName: string;
  batch: string;
  permanentUserId: string;
  originalPhotoUrl: string;
  currentActivePhotoUrl: string;
};

const NOT_PROVIDED_BADGE = (
  <span className="inline-block px-2 py-0.5 rounded bg-white/5 border border-white/10 text-slate-400 font-mono text-[10px]">
    Not Provided
  </span>
);

function claimBadgeClass(status: string) {
  switch (status) {
    case "APPROVED":
    case "CLAIMED":
    case "RESTORED":
      return "bg-emerald-500/15 text-emerald-300 border-emerald-500/35";
    case "REJECTED":
      return "bg-rose-500/15 text-rose-300 border-rose-500/35";
    case "ADDITIONAL_INFO_REQUESTED":
      return "bg-sky-500/15 text-sky-300 border-sky-500/35";
    case "MANUAL_VERIFICATION":
      return "bg-purple-500/15 text-purple-300 border-purple-500/35";
    case "PENDING":
    case "PENDING_VERIFICATION":
    case "PENDING_CLAIM":
      return "bg-amber-500/15 text-amber-300 border-amber-500/35";
    default:
      return "bg-slate-500/15 text-slate-300 border-slate-500/30";
  }
}

export const CentralCadetDatabaseWorkspace: React.FC<CentralCadetDatabaseWorkspaceProps> = ({
  onNotify,
  onPendingClaimsCountChange,
  onRequireReauth,
  refreshTrigger = 0,
  canPermanentDelete,
}) => {
  const sessionInfo = getSession();
  const effectiveCanPermanentDelete =
    typeof canPermanentDelete === "boolean"
      ? canPermanentDelete
      : sessionInfo?.role === "super_admin" || Boolean(sessionInfo?.permissions?.canDelete);

  const [activeTab, setActiveTab] = useState<WorkspaceTab>("directory");
  const [loading, setLoading] = useState(true);
  const [loadError, setLoadError] = useState<{ message: string; isAuthError: boolean } | null>(null);
  const [deletionTarget, setDeletionTarget] = useState<{
    recordId: string;
    initialMode: DeletionOperationMode;
    label: string;
  } | null>(null);
  const [showPhotoExcelModal, setShowPhotoExcelModal] = useState(false);

  const onNotifyRef = useRef(onNotify);
  const onPendingClaimsRef = useRef(onPendingClaimsCountChange);
  const onRequireReauthRef = useRef(onRequireReauth);
  const lastErrorToastRef = useRef<string>("");

  onNotifyRef.current = onNotify;
  onPendingClaimsRef.current = onPendingClaimsCountChange;
  onRequireReauthRef.current = onRequireReauth;

  const [stats, setStats] = useState<CentralCadetOverviewStats | null>(null);
  const [records, setRecords] = useState<CentralCadetRecord[]>([]);
  const [claims, setClaims] = useState<
    Array<
      CadetClaimRequest & {
        historicalRecord: CentralCadetRecord | null;
        accountSnapshot?: ClaimAccountSnapshot;
      }
    >
  >([]);
  const [importLogs, setImportLogs] = useState<CadetImportLog[]>([]);
  const [backups, setBackups] = useState<
    Array<{ id: string; createdAt: string; createdBy: string; reason: string; recordCount: number }>
  >([]);

  // Photo History & Moderation State
  const [photoHistoryEntries, setPhotoHistoryEntries] = useState<PhotoHistoryEntryWithMeta[]>([]);
  const [photoHistorySummary, setPhotoHistorySummary] = useState<{
    total: number;
    originalCount: number;
    userUploadedCount: number;
    pendingCount: number;
    restoredCount: number;
  } | null>(null);
  const [photoSearchQuery, setPhotoSearchQuery] = useState("");
  const [photoStatusFilter, setPhotoStatusFilter] = useState("");
  const [photoTypeFilter, setPhotoTypeFilter] = useState("");
  const [processingPhotoId, setProcessingPhotoId] = useState<string | null>(null);

  // Directory filters
  const [searchQuery, setSearchQuery] = useState("");
  const [filterBatch, setFilterBatch] = useState("");
  const [filterWing, setFilterWing] = useState("");
  const [filterRank, setFilterRank] = useState("");
  const [filterStatus, setFilterStatus] = useState("");
  const [filterClaimStatus, setFilterClaimStatus] = useState("");
  const [missingOnly, setMissingOnly] = useState(false);
  const [duplicatesOnly, setDuplicatesOnly] = useState(false);

  // Claim Console filters & review notes
  const [claimFilter, setClaimFilter] = useState<ClaimFilter>("ALL");
  const [claimNoteDrafts, setClaimNoteDrafts] = useState<Record<string, string>>({});
  const [infoPromptDrafts, setInfoPromptDrafts] = useState<Record<string, string>>({});
  const [claimPhotoChoices, setClaimPhotoChoices] = useState<Record<string, "historical" | "submitted">>({});
  const [processingClaimId, setProcessingClaimId] = useState<string | null>(null);

  // Dossier Inspect Modal
  const [inspectingId, setInspectingId] = useState<string | null>(null);
  const [inspectLoading, setInspectLoading] = useState(false);
  const [inspectDetail, setInspectDetail] = useState<{
    record: CentralCadetRecord;
    claims: CadetClaimRequest[];
    history: CadetRecordHistoryEntry[];
    profileLink?: CadetProfileLink | null;
    photoHistory?: CadetPhotoHistoryEntry[];
    numberHistory?: CadetNumberHistoryEntry[];
    linkedUser?: any;
    linkedUserProfile?: any;
    linkedCadetProfile?: any;
  } | null>(null);
  const [reviewingUserUpdate, setReviewingUserUpdate] = useState(false);

  // Dual Cadet Number & Unlink State in Inspect Modal
  const [officialNumDraft, setOfficialNumDraft] = useState("");
  const [profileNumDraft, setProfileNumDraft] = useState("");
  const [prevProfileNumDraft, setPrevProfileNumDraft] = useState("");
  const [editingNumberField, setEditingNumberField] = useState<
    null | "all" | "official" | "current" | "previous"
  >(null);
  const [profileNumReason, setProfileNumReason] = useState("");
  const [updatingProfileNum, setUpdatingProfileNum] = useState(false);
  const [confirmUnlink, setConfirmUnlink] = useState(false);
  const [unlinkReasonDraft, setUnlinkReasonDraft] = useState("");
  const [disconnectingClaim, setDisconnectingClaim] = useState(false);

  // Add / Edit Modal
  const [showRecordModal, setShowRecordModal] = useState(false);
  const [editingRecord, setEditingRecord] = useState<CentralCadetRecord | null>(null);
  const [savingRecord, setSavingRecord] = useState(false);
  const [recordForm, setRecordForm] = useState<Record<string, string>>({});

  // Import Wizard State
  const [importFileName, setImportFileName] = useState("");
  const [importSourceType, setImportSourceType] = useState<CentralDataSource>("excel_import");
  const [importHeaders, setImportHeaders] = useState<string[]>([]);
  const [importRawRows, setImportRawRows] = useState<Array<Record<string, unknown>>>([]);
  const [columnMapping, setColumnMapping] = useState<Record<string, string>>({});
  const [previewResult, setPreviewResult] = useState<{
    totalRows: number;
    insertableCount: number;
    conflictCount: number;
    newRecordsPreview: CentralCadetRecord[];
    conflicts: CadetImportConflict[];
  } | null>(null);
  const [builtImportRecords, setBuiltImportRecords] = useState<CentralCadetRecord[]>([]);
  const [importingBusy, setImportingBusy] = useState(false);

  const loadAllData = useCallback(async () => {
    setLoading(true);
    setLoadError(null);
    try {
      const [overviewRes, recordsRes, claimsRes, photoHistoryRes] = await Promise.all([
        adminFetchCentralOverview(),
        adminFetchCentralCadets({
          q: searchQuery || undefined,
          batch: filterBatch || undefined,
          wing: filterWing || undefined,
          rank: filterRank || undefined,
          status: filterStatus || undefined,
          claimStatus: filterClaimStatus || undefined,
          missingOnly,
          duplicatesOnly,
        }),
        adminFetchCentralClaims(),
        adminFetchPhotoHistory({
          q: photoSearchQuery || undefined,
          status: photoStatusFilter || undefined,
          photoType: photoTypeFilter || undefined,
        }).catch(() => null),
      ]);
      lastErrorToastRef.current = "";
      setStats(overviewRes.stats);
      setImportLogs(overviewRes.importLogs || []);
      setBackups(overviewRes.backups || []);
      setRecords(recordsRes.records || []);
      setClaims(claimsRes.claims || []);
      if (photoHistoryRes) {
        setPhotoHistoryEntries(photoHistoryRes.entries || []);
        setPhotoHistorySummary(photoHistoryRes.summary || null);
      }
      const pendingTotal =
        (overviewRes.stats.pendingVerificationClaims || 0) +
        (overviewRes.stats.manualVerificationClaims || 0) +
        (overviewRes.stats.infoRequestedClaims || 0);
      onPendingClaimsRef.current?.(pendingTotal);
    } catch (err: any) {
      const status = err instanceof CentralCadetApiError ? err.status : Number(err?.status || 0);
      const isAuthError = status === 401 || status === 403;
      const message = err?.message || "Failed to load Central Cadet Database.";
      setLoadError({ message, isAuthError });
      if (lastErrorToastRef.current !== message) {
        lastErrorToastRef.current = message;
        onNotifyRef.current?.("error", message);
      }
    } finally {
      setLoading(false);
    }
  }, [
    searchQuery,
    filterBatch,
    filterWing,
    filterRank,
    filterStatus,
    filterClaimStatus,
    missingOnly,
    duplicatesOnly,
    photoSearchQuery,
    photoStatusFilter,
    photoTypeFilter,
  ]);

  useEffect(() => {
    void loadAllData();
  }, [loadAllData, refreshTrigger]);

  const openInspectModal = async (recordId: string) => {
    setInspectingId(recordId);
    setInspectLoading(true);
    setInspectDetail(null);
    setConfirmUnlink(false);
    setUnlinkReasonDraft("");
    setProfileNumReason("");
    setEditingNumberField(null);
    try {
      const detail = await adminFetchCentralCadetDetail(recordId);
      setInspectDetail(detail);
      setOfficialNumDraft(
        detail.record.officialCadetNumber || detail.record.cadetNumber || ""
      );
      setProfileNumDraft(
        detail.linkedCadetProfile?.currentProfileCadetNumber ||
          detail.record.linkedProfileCadetNumber ||
          detail.record.cadetNumber ||
          ""
      );
      setPrevProfileNumDraft(
        detail.linkedCadetProfile?.previousProfileCadetNumber ||
          detail.record.previousProfileCadetNumber ||
          detail.numberHistory?.[0]?.previousProfileCadetNumber ||
          ""
      );
    } catch (err: any) {
      onNotify?.("error", err?.message || "Failed to load cadet record dossier.");
      setInspectingId(null);
    } finally {
      setInspectLoading(false);
    }
  };

  const handleAdminUpdateProfileNumber = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!inspectDetail) return;
    setUpdatingProfileNum(true);
    try {
      const res = await adminUpdateCentralRecordNumbers(
        inspectDetail.record.internalRecordId,
        {
          officialCadetNumber: officialNumDraft.trim(),
          currentProfileCadetNumber: profileNumDraft.trim(),
          previousProfileCadetNumber: prevProfileNumDraft.trim(),
          changeReason: profileNumReason.trim(),
        }
      );
      onNotify?.(
        "success",
        `Updated Cadet Numbers: Official (${res.record.officialCadetNumber || res.record.cadetNumber}) · Current Profile (${res.record.linkedProfileCadetNumber || res.record.cadetNumber}) · Previous (${res.record.previousProfileCadetNumber || "None"}).`
      );
      setProfileNumReason("");
      setEditingNumberField(null);
      await Promise.all([
        openInspectModal(inspectDetail.record.internalRecordId),
        loadAllData(),
      ]);
    } catch (err: any) {
      onNotify?.("error", err?.message || "Failed to update Cadet Numbers.");
    } finally {
      setUpdatingProfileNum(false);
    }
  };

  const handleDisconnectLinkedAccount = async () => {
    if (!inspectDetail) return;
    const reason = unlinkReasonDraft.trim() || "Admin disconnected linked user account";
    setDisconnectingClaim(true);
    try {
      await adminDisconnectCentralClaim(inspectDetail.record.internalRecordId, reason);
      onNotify?.(
        "success",
        `Disconnected linked account from Official Cadet Record ${inspectDetail.record.officialCadetNumber || inspectDetail.record.cadetNumber}. Record restored to UNCLAIMED.`
      );
      setConfirmUnlink(false);
      setUnlinkReasonDraft("");
      await Promise.all([
        openInspectModal(inspectDetail.record.internalRecordId),
        loadAllData(),
      ]);
    } catch (err: any) {
      onNotify?.("error", err?.message || "Failed to disconnect linked account.");
    } finally {
      setDisconnectingClaim(false);
    }
  };

  const openCreateModal = () => {
    setEditingRecord(null);
    setRecordForm({
      cadetNumber: "",
      exCadetNumber: "",
      fullName: "",
      alternativeName: "",
      banglaName: "",
      fatherName: "",
      motherName: "",
      gender: "",
      dateOfBirth: "",
      bloodGroup: "",
      mobileNumber: "",
      guardianContact: "",
      nidOrBirthCert: "",
      emailAddress: "",
      batch: "",
      wing: "",
      rank: "",
      currentOrFormerStatus: "",
      platoonResponsibility: "",
      servicePeriod: "",
      previousDesignation: "",
      certificateInfo: "",
      institution: "Cox's Bazar City College",
      division: "",
      district: "",
      upazila: "",
      fullAddress: "",
      departmentOrGroup: "",
      profilePhotoUrl: "",
      additionalNotes: "",
      editReason: "",
    });
    setShowRecordModal(true);
  };

  const openEditModal = (rec: CentralCadetRecord) => {
    setEditingRecord(rec);
    setRecordForm({
      cadetNumber: rec.cadetNumber || "",
      exCadetNumber: rec.exCadetNumber || "",
      fullName: rec.fullName || "",
      alternativeName: rec.alternativeName || "",
      banglaName: rec.banglaName || "",
      fatherName: rec.fatherName || "",
      motherName: rec.motherName || "",
      gender: rec.gender || "",
      dateOfBirth: rec.dateOfBirth || "",
      bloodGroup: rec.bloodGroup || "",
      mobileNumber: rec.mobileNumber || "",
      guardianContact: rec.guardianContact || "",
      nidOrBirthCert: rec.nidOrBirthCert || "",
      emailAddress: rec.emailAddress || "",
      batch: rec.batch || "",
      wing: rec.wing || "",
      rank: rec.rank || "",
      currentOrFormerStatus: rec.currentOrFormerStatus || "",
      platoonResponsibility: rec.platoonResponsibility || "",
      servicePeriod: rec.servicePeriod || "",
      previousDesignation: rec.previousDesignation || "",
      certificateInfo: rec.certificateInfo || "",
      institution: rec.institution || "",
      division: rec.division || "",
      district: rec.district || "",
      upazila: rec.upazila || "",
      fullAddress: rec.fullAddress || "",
      departmentOrGroup: rec.departmentOrGroup || "",
      profilePhotoUrl: rec.currentPhotoUrl || rec.originalPhotoUrl || rec.profilePhotoUrl || "",
      additionalNotes: rec.additionalNotes || "",
      editReason: "",
    });
    setShowRecordModal(true);
  };

  const handleSaveRecord = async (e: React.FormEvent) => {
    e.preventDefault();
    setSavingRecord(true);
    try {
      const payload: Record<string, any> = { ...recordForm };
      const rawPhoto = String(payload.profilePhotoUrl || "").trim();
      if (rawPhoto) {
        const normalizedPhoto = normalizeSubmittedPhotoUrl(rawPhoto) || rawPhoto;
        payload.profilePhotoUrl = normalizedPhoto;
        payload.currentPhotoUrl = normalizedPhoto;
      }
      if (editingRecord) {
        await adminUpdateCentralCadet(editingRecord.internalRecordId, payload);
        onNotify?.("success", `Updated Central Record ${editingRecord.cadetNumber}`);
      } else {
        await adminCreateCentralCadet(payload);
        onNotify?.("success", `Added Central Record ${payload.cadetNumber}`);
      }
      setShowRecordModal(false);
      await loadAllData();
      if (inspectingId && editingRecord?.internalRecordId === inspectingId) {
        void openInspectModal(inspectingId);
      }
    } catch (err: any) {
      onNotify?.("error", err?.message || "Failed to save record.");
    } finally {
      setSavingRecord(false);
    }
  };

  const handleExportExcel = () => {
    const rows = records.map((r) => ({
      InternalRecordID: r.internalRecordId,
      CadetNumber: r.cadetNumber,
      ExCadetNumber: r.exCadetNumber || "",
      FullName: r.fullName,
      AlternativeName: r.alternativeName || "",
      BanglaName: r.banglaName || "",
      Batch: r.batch || "",
      Wing: r.wing || "",
      Rank: r.rank || "",
      Status: r.currentOrFormerStatus || "",
      IsFormerCadet: r.isFormerCadet ? "Former" : "Current",
      ClaimStatus: r.claimStatus,
      ClaimedByUserID: r.claimedByPermanentUserId || r.claimedByUserId || "",
      FatherName: r.fatherName || "",
      MotherName: r.motherName || "",
      Gender: r.gender || "",
      DateOfBirth: r.dateOfBirth || "",
      BloodGroup: r.bloodGroup || "",
      MobileNumber: r.mobileNumber || "",
      GuardianContact: r.guardianContact || "",
      EmailAddress: r.emailAddress || "",
      Institution: r.institution || "",
      District: r.district || "",
      FullAddress: r.fullAddress || "",
      CertificateInfo: r.certificateInfo || "",
      AdditionalNotes: r.additionalNotes || "",
      DataSource: r.dataSource,
      DuplicateFlags: (r.duplicateFlags || []).join("; "),
    }));
    const ws = XLSX.utils.json_to_sheet(rows);
    const wb = XLSX.utils.book_new();
    XLSX.utils.book_append_sheet(wb, ws, "CentralCadets");
    XLSX.writeFile(wb, `cbcc-central-cadets-${new Date().toISOString().slice(0, 10)}.xlsx`);
    onNotify?.("success", `Exported ${rows.length} cadet records to Excel.`);
  };

  const handleExportJson = () => {
    const blob = new Blob([JSON.stringify({ exportedAt: new Date().toISOString(), records }, null, 2)], {
      type: "application/json",
    });
    const url = URL.createObjectURL(blob);
    const a = document.createElement("a");
    a.href = url;
    a.download = `cbcc-central-cadets-${new Date().toISOString().slice(0, 10)}.json`;
    a.click();
    URL.revokeObjectURL(url);
    onNotify?.("success", `Exported ${records.length} cadet records to JSON.`);
  };

  const handleReviewClaim = async (
    claim: CadetClaimRequest,
    action: "approve" | "reject" | "request_info" | "manual_verification"
  ) => {
    const infoMsg = (infoPromptDrafts[claim.id] || "").trim();
    if (action === "request_info" && !infoMsg) {
      onNotify?.("error", "Please type the additional verification question/message before requesting info.");
      return;
    }
    setProcessingClaimId(claim.id);
    try {
      await adminReviewClaimRequest(claim.id, {
        action,
        adminNotes: (claimNoteDrafts[claim.id] || "").trim() || undefined,
        infoRequestMessage: action === "request_info" ? infoMsg : undefined,
        selectedInitialPhotoSource:
          action === "approve" ? claimPhotoChoices[claim.id] || "historical" : undefined,
      });
      onNotify?.(
        "success",
        action === "approve"
          ? `Approved claim & linked Cadet ${claim.cadetNumber} to ${claim.submittedFullName}.`
          : `Updated claim ${claim.id} (${action}).`
      );
      await loadAllData();
    } catch (err: any) {
      onNotify?.("error", err?.message || "Failed to process claim action.");
    } finally {
      setProcessingClaimId(null);
    }
  };

  const handleReviewPhoto = async (
    photoId: string,
    action: "approve" | "reject" | "restore",
    reviewNote?: string
  ) => {
    setProcessingPhotoId(photoId);
    try {
      await adminReviewPhotoHistory(photoId, { action, reviewNote });
      onNotify?.(
        "success",
        action === "approve"
          ? "Photograph version approved and verified."
          : action === "reject"
          ? "Photograph version rejected and active profile reverted cleanly."
          : "Photograph restored as the active profile photograph (original archive preserved)."
      );
      await loadAllData();
      if (inspectingId) {
        void openInspectModal(inspectingId);
      }
    } catch (err: any) {
      onNotify?.("error", err?.message || "Failed to update photograph version.");
    } finally {
      setProcessingPhotoId(null);
    }
  };

  const handleReviewPendingUserUpdates = async (
    recordId: string,
    decision: "approve" | "reject"
  ) => {
    setReviewingUserUpdate(true);
    try {
      await adminReviewUserProfileCompletion(recordId, decision);
      onNotify?.(
        "success",
        decision === "approve"
          ? "Approved user-submitted profile completion updates (historical archive preserved)."
          : "Rejected pending user profile completion updates."
      );
      await openInspectModal(recordId);
      await loadAllData();
    } catch (err: any) {
      onNotify?.("error", err?.message || "Failed to review user updates.");
    } finally {
      setReviewingUserUpdate(false);
    }
  };

  const handleImportFileSelected = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (!file) return;
    setPreviewResult(null);
    setBuiltImportRecords([]);
    setImportFileName(file.name);

    try {
      const lower = file.name.toLowerCase();
      if (lower.endsWith(".json")) {
        setImportSourceType("json_import");
        const text = await file.text();
        const parsed = JSON.parse(text);
        const rows: Array<Record<string, unknown>> = Array.isArray(parsed)
          ? parsed
          : Array.isArray(parsed?.records)
          ? parsed.records
          : [];
        if (rows.length === 0) {
          onNotify?.("error", "JSON file contains no array rows.");
          return;
        }
        const headers = Array.from(new Set(rows.flatMap((r) => Object.keys(r))));
        setImportHeaders(headers);
        setImportRawRows(rows);
        setColumnMapping(autoGuessColumnMapping(headers));
      } else {
        setImportSourceType(lower.endsWith(".csv") || lower.endsWith(".tsv") ? "csv_import" : "excel_import");
        const buf = await file.arrayBuffer();
        const wb = XLSX.read(buf, { type: "array" });
        const firstSheet = wb.SheetNames[0];
        if (!firstSheet) {
          onNotify?.("error", "Uploaded spreadsheet contains no sheets.");
          return;
        }
        const rows = XLSX.utils.sheet_to_json<Record<string, unknown>>(wb.Sheets[firstSheet], {
          defval: "",
        });
        if (rows.length === 0) {
          onNotify?.("error", "Uploaded sheet has 0 data rows.");
          return;
        }
        const headers = Object.keys(rows[0] || {});
        setImportHeaders(headers);
        setImportRawRows(rows);
        setColumnMapping(autoGuessColumnMapping(headers));
      }
      onNotify?.("success", `Loaded ${file.name}. Review column mapping and click Preview Import.`);
    } catch (err: any) {
      onNotify?.("error", err?.message || "Could not parse uploaded file.");
    }
  };

  const handlePreviewImport = async () => {
    if (importRawRows.length === 0) return;
    setImportingBusy(true);
    try {
      const batchId = `IMP-${Date.now().toString(36).toUpperCase()}`;
      const built: CentralCadetRecord[] = [];
      const rowErrors: string[] = [];
      importRawRows.forEach((rawRow, idx) => {
        const res = buildRecordFromMappedRow({
          rawRow,
          columnMapping,
          dataSource: importSourceType,
          importBatchId: batchId,
          importedBy: "admin",
          rowIndex: idx,
        });
        if (res.record) built.push(res.record);
        else if (res.error) rowErrors.push(res.error);
      });

      if (built.length === 0) {
        onNotify?.("error", rowErrors[0] || "No valid cadet rows produced. Check column mapping.");
        return;
      }

      const preview = await adminPreviewCentralImport(built);
      setBuiltImportRecords(built);
      setPreviewResult(preview);
    } catch (err: any) {
      onNotify?.("error", err?.message || "Import preview failed.");
    } finally {
      setImportingBusy(false);
    }
  };

  const handleCommitImport = async () => {
    if (!previewResult || builtImportRecords.length === 0) return;
    setImportingBusy(true);
    try {
      const res = await adminCommitCentralImport({
        records: builtImportRecords,
        sourceType: importSourceType,
        fileName: importFileName || "upload",
      });
      onNotify?.(
        "success",
        `Imported ${res.importLog.insertedCount} new records (${res.importLog.conflictCount} conflicts skipped without overwriting).`
      );
      setPreviewResult(null);
      setBuiltImportRecords([]);
      setImportRawRows([]);
      setImportHeaders([]);
      setImportFileName("");
      await loadAllData();
      setActiveTab("directory");
    } catch (err: any) {
      onNotify?.("error", err?.message || "Import commit failed.");
    } finally {
      setImportingBusy(false);
    }
  };

  const distinctWings = useMemo(
    () => Array.from(new Set(records.map((r) => r.wing).filter(Boolean))).sort(),
    [records]
  );
  const distinctRanks = useMemo(
    () => Array.from(new Set(records.map((r) => r.rank).filter(Boolean))).sort(),
    [records]
  );

  const filteredClaims = useMemo(() => {
    return claims.filter((c) => {
      if (claimFilter === "ALL") return true;
      if (claimFilter === "DUPLICATE_ALERTS") {
        return (
          c.flags?.includes("DUPLICATE_CLAIM") ||
          c.flags?.includes("ALREADY_CLAIMED") ||
          c.flags?.includes("SOURCE_DUPLICATE_FLAG")
        );
      }
      return c.status === claimFilter;
    });
  }, [claims, claimFilter]);

  const duplicateAuditRecords = useMemo(
    () => records.filter((r) => (r.duplicateFlags || []).length > 0),
    [records]
  );

  const pendingClaimsTotal =
    (stats?.pendingVerificationClaims || 0) +
    (stats?.manualVerificationClaims || 0) +
    (stats?.infoRequestedClaims || 0);

  return (
    <div className="space-y-6 text-slate-100">
      {/* KPI Overview Strip */}
      <div className="grid grid-cols-2 sm:grid-cols-4 xl:grid-cols-8 gap-3">
        <div className="bg-[#061830] border border-white/10 rounded-2xl p-4">
          <p className="text-[10px] font-bold uppercase tracking-wider text-slate-400">
            Total Cadets
          </p>
          <p className="text-2xl font-black text-white mt-1 tabular-nums">
            {stats?.totalImportedRecords ?? 0}
          </p>
        </div>
        <div className="bg-[#061830] border border-white/10 rounded-2xl p-4">
          <p className="text-[10px] font-bold uppercase tracking-wider text-emerald-300">
            Current Cadets
          </p>
          <p className="text-2xl font-black text-emerald-400 mt-1 tabular-nums">
            {stats?.currentCadets ?? 0}
          </p>
        </div>
        <div className="bg-[#061830] border border-white/10 rounded-2xl p-4">
          <p className="text-[10px] font-bold uppercase tracking-wider text-indigo-300">
            Former / Ex-Cadets
          </p>
          <p className="text-2xl font-black text-indigo-300 mt-1 tabular-nums">
            {stats?.formerCadets ?? 0}
          </p>
        </div>
        <div className="bg-[#061830] border border-white/10 rounded-2xl p-4">
          <p className="text-[10px] font-bold uppercase tracking-wider text-slate-400">
            Unclaimed
          </p>
          <p className="text-2xl font-black text-slate-200 mt-1 tabular-nums">
            {stats?.unclaimedRecords ?? 0}
          </p>
        </div>
        <div className="bg-[#061830] border border-white/10 rounded-2xl p-4">
          <p className="text-[10px] font-bold uppercase tracking-wider text-[#C5A059]">
            Claimed / Linked
          </p>
          <p className="text-2xl font-black text-[#C5A059] mt-1 tabular-nums">
            {stats?.claimedRecords ?? 0}
          </p>
        </div>
        <div className="bg-[#061830] border border-amber-500/25 rounded-2xl p-4">
          <p className="text-[10px] font-bold uppercase tracking-wider text-amber-300">
            Pending Claims
          </p>
          <p className="text-2xl font-black text-amber-400 mt-1 tabular-nums">
            {pendingClaimsTotal}
          </p>
        </div>
        <div className="bg-[#061830] border border-rose-500/25 rounded-2xl p-4">
          <p className="text-[10px] font-bold uppercase tracking-wider text-rose-300">
            Duplicate Alerts
          </p>
          <p className="text-2xl font-black text-rose-400 mt-1 tabular-nums">
            {stats?.duplicateAlertCount ?? 0}
          </p>
        </div>
        <div className="bg-[#061830] border border-white/10 rounded-2xl p-4">
          <p className="text-[10px] font-bold uppercase tracking-wider text-sky-300">
            Incomplete Fields
          </p>
          <p className="text-2xl font-black text-sky-300 mt-1 tabular-nums">
            {stats?.recordsWithMissingFields ?? 0}
          </p>
        </div>
      </div>

      {/* Photo Replacement Admin Alert Banner */}
      {((stats?.photoReplacementAlerts || 0) > 0 || (photoHistorySummary?.pendingCount || 0) > 0) && (
        <div className="bg-amber-950/40 border border-amber-500/35 rounded-2xl px-4 py-3 flex flex-wrap items-center justify-between gap-3 text-xs">
          <div className="flex items-center gap-2.5 text-amber-200">
            <Camera size={16} className="text-amber-400 shrink-0" />
            <span>
              <strong>
                {Math.max(stats?.photoReplacementAlerts || 0, photoHistorySummary?.pendingCount || 0)}
              </strong>{" "}
              cadet profile photo replacement(s) submitted by users are flagged for Admin awareness/review (original database photographs remain preserved).
            </span>
          </div>
          <button
            type="button"
            onClick={() => setActiveTab("photo-history")}
            className="px-3 py-1.5 rounded-xl bg-amber-500/20 hover:bg-amber-500/30 border border-amber-400/40 text-amber-200 font-bold cursor-pointer"
          >
            Review Photo Archive
          </button>
        </div>
      )}

      {/* Sub-navigation Tabs & Quick Actions */}
      <div className="bg-[#061830] border border-white/10 rounded-2xl p-3 flex flex-wrap items-center justify-between gap-3">
        <div className="flex flex-wrap gap-2">
          <button
            type="button"
            onClick={() => setActiveTab("directory")}
            className={`px-4 py-2 rounded-xl text-xs font-bold flex items-center gap-2 cursor-pointer transition-colors ${
              activeTab === "directory"
                ? "bg-[#C5A059] text-[#002147]"
                : "bg-[#020B18] text-slate-300 hover:text-white border border-white/10"
            }`}
          >
            <Database size={14} />
            <span>Database Directory ({records.length})</span>
          </button>
          <button
            type="button"
            onClick={() => setActiveTab("claims")}
            className={`px-4 py-2 rounded-xl text-xs font-bold flex items-center gap-2 cursor-pointer transition-colors ${
              activeTab === "claims"
                ? "bg-[#C5A059] text-[#002147]"
                : "bg-[#020B18] text-slate-300 hover:text-white border border-white/10"
            }`}
          >
            <ShieldCheck size={14} />
            <span>Claim Verification Console</span>
            {pendingClaimsTotal > 0 && (
              <span className="px-1.5 py-0.5 rounded bg-amber-500/20 text-amber-200 font-mono text-[10px]">
                {pendingClaimsTotal}
              </span>
            )}
          </button>
          <button
            type="button"
            onClick={() => setActiveTab("photo-history")}
            className={`px-4 py-2 rounded-xl text-xs font-bold flex items-center gap-2 cursor-pointer transition-colors ${
              activeTab === "photo-history"
                ? "bg-[#C5A059] text-[#002147]"
                : "bg-[#020B18] text-slate-300 hover:text-white border border-white/10"
            }`}
          >
            <Camera size={14} />
            <span>Photo History &amp; Review</span>
            {photoHistorySummary && photoHistorySummary.pendingCount > 0 && (
              <span className="px-1.5 py-0.5 rounded bg-amber-500/20 text-amber-200 font-mono text-[10px]">
                {photoHistorySummary.pendingCount}
              </span>
            )}
          </button>
          <button
            type="button"
            onClick={() => setActiveTab("import")}
            className={`px-4 py-2 rounded-xl text-xs font-bold flex items-center gap-2 cursor-pointer transition-colors ${
              activeTab === "import"
                ? "bg-[#C5A059] text-[#002147]"
                : "bg-[#020B18] text-slate-300 hover:text-white border border-white/10"
            }`}
          >
            <Upload size={14} />
            <span>Import &amp; Backups</span>
          </button>
          <button
            type="button"
            onClick={() => setActiveTab("audit")}
            className={`px-4 py-2 rounded-xl text-xs font-bold flex items-center gap-2 cursor-pointer transition-colors ${
              activeTab === "audit"
                ? "bg-[#C5A059] text-[#002147]"
                : "bg-[#020B18] text-slate-300 hover:text-white border border-white/10"
            }`}
          >
            <AlertTriangle size={14} />
            <span>Duplicate &amp; Integrity Audit</span>
          </button>
          <button
            type="button"
            onClick={() => setActiveTab("local-sync")}
            className={`px-4 py-2 rounded-xl text-xs font-bold flex items-center gap-2 cursor-pointer transition-colors ${
              activeTab === "local-sync"
                ? "bg-[#C5A059] text-[#002147]"
                : "bg-[#020B18] text-slate-300 hover:text-white border border-white/10"
            }`}
          >
            <RefreshCw size={14} />
            <span>Local Store &amp; Sync</span>
          </button>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          <button
            type="button"
            onClick={() => downloadSampleCadetPhotoExcel(records)}
            className="px-3.5 py-2 rounded-xl bg-amber-500/15 hover:bg-amber-500/25 text-amber-300 border border-amber-400/30 text-xs font-bold flex items-center gap-1.5 cursor-pointer"
            title="Download Sample Excel template for Cadet Image Links"
          >
            <Download size={14} /> Sample Photo Excel
          </button>
          <button
            type="button"
            onClick={() => setShowPhotoExcelModal(true)}
            className="px-3.5 py-2 rounded-xl bg-sky-500/15 hover:bg-sky-500/25 text-sky-200 border border-sky-400/35 text-xs font-bold flex items-center gap-1.5 cursor-pointer"
            title="Upload an Excel file containing Cadet Image URLs"
          >
            <ImageIcon size={14} /> Upload Photo Excel
          </button>
          <button
            type="button"
            onClick={openCreateModal}
            className="px-3.5 py-2 rounded-xl bg-emerald-500/15 hover:bg-emerald-500/25 text-emerald-300 border border-emerald-500/30 text-xs font-bold flex items-center gap-1.5 cursor-pointer"
          >
            <Plus size={14} /> Add Record
          </button>
          <button
            type="button"
            onClick={handleExportExcel}
            className="px-3.5 py-2 rounded-xl bg-white/5 hover:bg-white/10 text-slate-200 border border-white/10 text-xs font-bold flex items-center gap-1.5 cursor-pointer"
          >
            <FileSpreadsheet size={14} className="text-[#C5A059]" /> Excel
          </button>
          <button
            type="button"
            onClick={handleExportJson}
            className="px-3.5 py-2 rounded-xl bg-white/5 hover:bg-white/10 text-slate-200 border border-white/10 text-xs font-bold flex items-center gap-1.5 cursor-pointer"
          >
            <Download size={14} className="text-[#C5A059]" /> JSON
          </button>
          <button
            type="button"
            onClick={() => void loadAllData()}
            disabled={loading}
            className="px-3 py-2 rounded-xl bg-white/5 hover:bg-white/10 text-slate-200 border border-white/10 text-xs font-bold flex items-center gap-1.5 cursor-pointer disabled:opacity-50"
          >
            <RefreshCw size={14} className={loading ? "animate-spin" : ""} />
          </button>
        </div>
      </div>

      {loadError && (
        <div className="bg-rose-950/50 border border-rose-500/40 rounded-2xl p-4 flex flex-col sm:flex-row sm:items-center justify-between gap-3">
          <div className="flex items-start gap-3">
            <AlertTriangle size={18} className="text-rose-400 shrink-0 mt-0.5" />
            <div className="text-xs space-y-1">
              <p className="font-bold text-rose-200">
                Central Cadet Database could not load
              </p>
              <p className="text-rose-200/85">{loadError.message}</p>
            </div>
          </div>
          <div className="flex flex-wrap items-center gap-2 shrink-0">
            {loadError.isAuthError && onRequireReauth && (
              <button
                type="button"
                onClick={() => onRequireReauthRef.current?.()}
                className="px-3.5 py-2 rounded-xl bg-[#C5A059] hover:bg-[#d4af66] text-[#002147] text-xs font-extrabold flex items-center gap-1.5 cursor-pointer"
              >
                <ShieldCheck size={14} /> Re-Verify Admin Session
              </button>
            )}
            <button
              type="button"
              onClick={() => void loadAllData()}
              disabled={loading}
              className="px-3.5 py-2 rounded-xl bg-white/10 hover:bg-white/15 text-white border border-white/15 text-xs font-bold flex items-center gap-1.5 cursor-pointer disabled:opacity-50"
            >
              <RefreshCw size={14} className={loading ? "animate-spin" : ""} /> Retry
            </button>
          </div>
        </div>
      )}

      {/* TAB 1: DATABASE DIRECTORY */}
      {activeTab === "directory" && (
        <div className="space-y-4">
          {/* Search & Multi-Facet Filter Bar */}
          <div className="bg-[#061830] border border-white/10 rounded-2xl p-4 space-y-3">
            <div className="grid grid-cols-1 md:grid-cols-12 gap-3 text-xs">
              <div className="md:col-span-4 relative">
                <Search size={15} className="absolute left-3 top-2.5 text-slate-400" />
                <input
                  type="text"
                  value={searchQuery}
                  onChange={(e) => setSearchQuery(e.target.value)}
                  placeholder="Search Cadet No, Ex-Cadet No, Name, Father, Mobile, Email..."
                  className="w-full pl-9 pr-3 py-2 rounded-xl bg-[#020B18] border border-white/15 text-white placeholder-slate-500 outline-none focus:border-[#C5A059]"
                />
              </div>
              <select
                value={filterBatch}
                onChange={(e) => setFilterBatch(e.target.value)}
                className="md:col-span-2 px-3 py-2 rounded-xl bg-[#020B18] border border-white/15 text-slate-200 outline-none focus:border-[#C5A059]"
              >
                <option value="">All Batches</option>
                {(stats?.batches || []).map((b) => (
                  <option key={b} value={b}>
                    {b}
                  </option>
                ))}
              </select>
              <select
                value={filterStatus}
                onChange={(e) => setFilterStatus(e.target.value)}
                className="md:col-span-2 px-3 py-2 rounded-xl bg-[#020B18] border border-white/15 text-slate-200 outline-none focus:border-[#C5A059]"
              >
                <option value="">Current &amp; Former</option>
                <option value="current">Current Cadets</option>
                <option value="former">Former / Ex-Cadets</option>
              </select>
              <select
                value={filterClaimStatus}
                onChange={(e) => setFilterClaimStatus(e.target.value)}
                className="md:col-span-2 px-3 py-2 rounded-xl bg-[#020B18] border border-white/15 text-slate-200 outline-none focus:border-[#C5A059]"
              >
                <option value="">All Claim Statuses</option>
                <option value="UNCLAIMED">Unclaimed</option>
                <option value="PENDING_CLAIM">Pending Claim</option>
                <option value="CLAIMED">Claimed / Linked</option>
              </select>
              <select
                value={filterWing}
                onChange={(e) => setFilterWing(e.target.value)}
                className="md:col-span-2 px-3 py-2 rounded-xl bg-[#020B18] border border-white/15 text-slate-200 outline-none focus:border-[#C5A059]"
              >
                <option value="">All Wings</option>
                {distinctWings.map((w) => (
                  <option key={w} value={w}>
                    {w}
                  </option>
                ))}
              </select>
            </div>

            <div className="flex flex-wrap items-center justify-between gap-3 text-xs pt-1">
              <div className="flex flex-wrap items-center gap-4">
                <select
                  value={filterRank}
                  onChange={(e) => setFilterRank(e.target.value)}
                  className="px-3 py-1.5 rounded-lg bg-[#020B18] border border-white/15 text-slate-200 outline-none focus:border-[#C5A059]"
                >
                  <option value="">All Ranks</option>
                  {distinctRanks.map((r) => (
                    <option key={r} value={r}>
                      {r}
                    </option>
                  ))}
                </select>
                <label className="inline-flex items-center gap-2 text-slate-300 cursor-pointer">
                  <input
                    type="checkbox"
                    checked={missingOnly}
                    onChange={(e) => setMissingOnly(e.target.checked)}
                    className="rounded border-white/20"
                  />
                  <span>Missing Fields Only</span>
                </label>
                <label className="inline-flex items-center gap-2 text-slate-300 cursor-pointer">
                  <input
                    type="checkbox"
                    checked={duplicatesOnly}
                    onChange={(e) => setDuplicatesOnly(e.target.checked)}
                    className="rounded border-white/20"
                  />
                  <span>Duplicate Alerts Only</span>
                </label>
              </div>

              {(searchQuery ||
                filterBatch ||
                filterWing ||
                filterRank ||
                filterStatus ||
                filterClaimStatus ||
                missingOnly ||
                duplicatesOnly) && (
                <button
                  type="button"
                  onClick={() => {
                    setSearchQuery("");
                    setFilterBatch("");
                    setFilterWing("");
                    setFilterRank("");
                    setFilterStatus("");
                    setFilterClaimStatus("");
                    setMissingOnly(false);
                    setDuplicatesOnly(false);
                  }}
                  className="px-3 py-1 rounded-lg bg-white/5 hover:bg-white/10 text-[#C5A059] font-semibold flex items-center gap-1 cursor-pointer"
                >
                  <Filter size={12} /> Clear Filters
                </button>
              )}
            </div>
          </div>

          {/* Records Table */}
          <div className="bg-[#061830] border border-white/10 rounded-2xl overflow-hidden">
            {loading ? (
              <div className="py-14 flex flex-col items-center justify-center gap-3">
                <Loader2 size={28} className="animate-spin text-[#C5A059]" />
                <p className="text-xs text-slate-400">Loading Central Cadet Database...</p>
              </div>
            ) : loadError && records.length === 0 ? (
              <div className="py-12 px-4 text-center space-y-3">
                <p className="text-xs text-rose-300 font-semibold">{loadError.message}</p>
                <div className="flex items-center justify-center gap-2">
                  {loadError.isAuthError && onRequireReauth && (
                    <button
                      type="button"
                      onClick={() => onRequireReauthRef.current?.()}
                      className="px-4 py-2 rounded-xl bg-[#C5A059] text-[#002147] text-xs font-extrabold cursor-pointer"
                    >
                      Re-Verify Admin Session
                    </button>
                  )}
                  <button
                    type="button"
                    onClick={() => void loadAllData()}
                    className="px-4 py-2 rounded-xl bg-white/10 hover:bg-white/15 text-white text-xs font-bold cursor-pointer"
                  >
                    Retry Loading
                  </button>
                </div>
              </div>
            ) : records.length === 0 ? (
              <div className="py-12 text-center text-xs text-slate-400">
                No central cadet records match the active filters.
              </div>
            ) : (
              <div className="overflow-x-auto">
                <table className="w-full text-left border-collapse text-xs">
                  <thead>
                    <tr className="bg-[#020B18] border-b border-white/10 text-[10px] uppercase tracking-wider text-slate-400">
                      <th className="py-3 px-4">Cadet No. &amp; ID</th>
                      <th className="py-3 px-4">Cadet Name</th>
                      <th className="py-3 px-4">Batch / Rank / Status</th>
                      <th className="py-3 px-4">Available Contact</th>
                      <th className="py-3 px-4">Integrity</th>
                      <th className="py-3 px-4">Claim Status</th>
                      <th className="py-3 px-4 text-right">Actions</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-white/5">
                    {records.map((rec) => (
                      <tr key={rec.internalRecordId} className="hover:bg-white/[0.03]">
                        <td className="py-3 px-4 align-top">
                          <p className="font-mono font-bold text-[#C5A059]">
                            {rec.officialCadetNumber || rec.cadetNumber}
                          </p>
                          {rec.linkedProfileCadetNumber &&
                            rec.linkedProfileCadetNumber !== (rec.officialCadetNumber || rec.cadetNumber) && (
                              <p className="font-mono text-[10px] text-emerald-300">
                                Profile: {rec.linkedProfileCadetNumber}
                              </p>
                            )}
                          {rec.exCadetNumber && (
                            <p className="font-mono text-[10px] text-indigo-300">
                              Ex: {rec.exCadetNumber}
                            </p>
                          )}
                          {rec.idCardNumber && (
                            <p className="font-mono text-[10px] text-sky-300">
                              ID Card: {rec.idCardNumber}
                            </p>
                          )}
                          <p className="font-mono text-[10px] text-slate-500">
                            {rec.internalRecordId}
                          </p>
                        </td>
                        <td className="py-3 px-4 align-top">
                          <div className="flex items-start gap-3">
                            <CadetThumb
                              photoUrl={rec.currentPhotoUrl || rec.originalPhotoUrl || rec.profilePhotoUrl}
                              name={rec.fullName}
                            />
                            <div className="min-w-0">
                              <p className="font-bold text-white">{rec.fullName}</p>
                              {rec.alternativeName && (
                                <p className="text-[11px] text-sky-300">AKA: {rec.alternativeName}</p>
                              )}
                              {rec.banglaName && (
                                <p className="text-[11px] text-slate-400">{rec.banglaName}</p>
                              )}
                              {rec.currentPhotoUrl &&
                                rec.originalPhotoUrl &&
                                rec.currentPhotoUrl !== rec.originalPhotoUrl && (
                                  <span className="inline-block mt-1 px-1.5 py-0.5 rounded bg-sky-500/15 text-sky-300 border border-sky-500/30 text-[9px] font-bold">
                                    Photo Updated v{rec.photoVersion || 2}
                                  </span>
                                )}
                            </div>
                          </div>
                        </td>
                        <td className="py-3 px-4 align-top space-y-1">
                          <p className="text-slate-200 font-semibold">{rec.batch || "—"}</p>
                          <p className="text-[11px] text-slate-400">
                            {rec.rank || "Not Provided"} · {rec.wing || "No Wing"}
                          </p>
                          <span
                            className={`inline-block px-2 py-0.5 rounded text-[10px] font-bold border ${
                              rec.isFormerCadet
                                ? "bg-indigo-500/15 text-indigo-300 border-indigo-500/30"
                                : "bg-emerald-500/15 text-emerald-300 border-emerald-500/30"
                            }`}
                          >
                            {rec.currentOrFormerStatus || (rec.isFormerCadet ? "Former" : "Current")}
                          </span>
                        </td>
                        <td className="py-3 px-4 align-top space-y-1">
                          <div>
                            <span className="text-[10px] text-slate-500 mr-1">Tel:</span>
                            {rec.mobileNumber ? (
                              <span className="font-mono text-slate-200">{rec.mobileNumber}</span>
                            ) : (
                              NOT_PROVIDED_BADGE
                            )}
                          </div>
                          <div>
                            <span className="text-[10px] text-slate-500 mr-1">Mail:</span>
                            {rec.emailAddress ? (
                              <span className="font-mono text-slate-300 break-all">
                                {rec.emailAddress}
                              </span>
                            ) : (
                              NOT_PROVIDED_BADGE
                            )}
                          </div>
                        </td>
                        <td className="py-3 px-4 align-top space-y-1">
                          {rec.duplicateFlags?.length > 0 && (
                            <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded bg-rose-500/15 text-rose-300 border border-rose-500/30 text-[10px] font-bold">
                              <AlertTriangle size={10} /> {rec.duplicateFlags.length} Alert
                            </span>
                          )}
                          {rec.missingFields?.length > 0 && (
                            <p className="text-[10px] text-slate-400 font-mono">
                              {rec.missingFields.length} missing fields
                            </p>
                          )}
                          {rec.userSubmittedUpdates?.status === "PENDING" && (
                            <span className="inline-block px-2 py-0.5 rounded bg-amber-500/20 text-amber-300 border border-amber-500/30 text-[10px] font-bold">
                              User Update Pending
                            </span>
                          )}
                        </td>
                        <td className="py-3 px-4 align-top space-y-1">
                          <span
                            className={`inline-block px-2 py-0.5 rounded border text-[10px] font-bold uppercase ${claimBadgeClass(
                              rec.claimStatus
                            )}`}
                          >
                            {rec.claimStatus}
                          </span>
                          {rec.claimedByPermanentUserId && (
                            <p className="font-mono text-[10px] text-slate-400">
                              {rec.claimedByPermanentUserId}
                            </p>
                          )}
                        </td>
                        <td className="py-3 px-4 align-top text-right whitespace-nowrap">
                          <div className="inline-flex flex-wrap justify-end gap-1.5">
                            <button
                              type="button"
                              onClick={() => void openInspectModal(rec.internalRecordId)}
                              className="px-2.5 py-1.5 rounded-lg bg-[#C5A059]/15 hover:bg-[#C5A059] text-[#C5A059] hover:text-[#002147] border border-[#C5A059]/30 text-[11px] font-bold inline-flex items-center gap-1 cursor-pointer"
                            >
                              <Eye size={12} /> Inspect
                            </button>
                            <button
                              type="button"
                              onClick={() => openEditModal(rec)}
                              className="px-2.5 py-1.5 rounded-lg bg-white/5 hover:bg-white/15 text-slate-200 border border-white/10 text-[11px] font-bold inline-flex items-center gap-1 cursor-pointer"
                            >
                              <Edit3 size={12} /> Edit
                            </button>
                            <button
                              type="button"
                              onClick={() => {
                                setPhotoSearchQuery(rec.officialCadetNumber || rec.cadetNumber || rec.fullName);
                                setActiveTab("photo-history");
                              }}
                              title="View Photo History"
                              className="px-2 py-1.5 rounded-lg bg-sky-500/10 hover:bg-sky-500/20 text-sky-300 border border-sky-500/25 text-[11px] font-bold inline-flex items-center gap-1 cursor-pointer"
                            >
                              <Camera size={12} />
                            </button>
                            {rec.claimedByUserId && (
                              <button
                                type="button"
                                onClick={() =>
                                  setDeletionTarget({
                                    recordId: rec.internalRecordId,
                                    initialMode: "DELETE_USER_ACCOUNT",
                                    label: `${rec.fullName} (${rec.cadetNumber})`,
                                  })
                                }
                                title="Delete Linked User Account (Preserve Historical Record)"
                                className="px-2 py-1.5 rounded-lg bg-amber-500/15 hover:bg-amber-500/30 text-amber-300 border border-amber-500/30 text-[11px] font-bold inline-flex items-center gap-1 cursor-pointer"
                              >
                                <UserX size={12} />
                              </button>
                            )}
                            <button
                              type="button"
                              onClick={() =>
                                setDeletionTarget({
                                  recordId: rec.internalRecordId,
                                  initialMode: effectiveCanPermanentDelete
                                    ? "PERMANENT_DELETE_RECORD"
                                    : "DELETE_USER_ACCOUNT",
                                  label: `${rec.fullName} (${rec.cadetNumber})`,
                                })
                              }
                              title="Coordinated Deletion Options"
                              className="px-2 py-1.5 rounded-lg bg-rose-500/15 hover:bg-rose-600 text-rose-300 hover:text-white border border-rose-500/30 text-[11px] font-bold inline-flex items-center gap-1 cursor-pointer"
                            >
                              <Trash2 size={12} /> Delete
                            </button>
                          </div>
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            )}
          </div>
        </div>
      )}

      {/* TAB 2: CLAIM VERIFICATION CONSOLE */}
      {activeTab === "claims" && (
        <div className="space-y-4">
          <div className="bg-[#061830] border border-white/10 rounded-2xl p-3 flex flex-wrap gap-2">
            {(
              [
                { id: "ALL", label: `All Claims (${claims.length})` },
                { id: "PENDING_VERIFICATION", label: "Pending Verification" },
                { id: "MANUAL_VERIFICATION", label: "Manual Verification" },
                { id: "ADDITIONAL_INFO_REQUESTED", label: "Info Requested" },
                { id: "APPROVED", label: "Approved" },
                { id: "REJECTED", label: "Rejected" },
                { id: "DUPLICATE_ALERTS", label: "Duplicate / Conflict Alerts" },
              ] as Array<{ id: ClaimFilter; label: string }>
            ).map((f) => (
              <button
                key={f.id}
                type="button"
                onClick={() => setClaimFilter(f.id)}
                className={`px-3.5 py-1.5 rounded-xl text-xs font-bold cursor-pointer ${
                  claimFilter === f.id
                    ? "bg-[#C5A059] text-[#002147]"
                    : "bg-[#020B18] text-slate-300 hover:text-white border border-white/10"
                }`}
              >
                {f.label}
              </button>
            ))}
          </div>

          {filteredClaims.length === 0 ? (
            <div className="bg-[#061830] border border-white/10 rounded-2xl p-12 text-center text-xs text-slate-400">
              No claim requests in this queue.
            </div>
          ) : (
            <div className="space-y-4">
              {filteredClaims.map((claim) => {
                const hist = claim.historicalRecord;
                const snap = claim.accountSnapshot;
                const isFinalApproved = claim.status === "APPROVED";
                const isBusy = processingClaimId === claim.id;
                const histOriginalPhoto = hist?.originalPhotoUrl || hist?.profilePhotoUrl || "";
                const claimantPhoto =
                  claim.verificationDetails.submittedPhotoUrl || snap?.currentPhotoUrl || "";
                const photoChoice = claimPhotoChoices[claim.id] || "historical";

                return (
                  <div
                    key={claim.id}
                    className="bg-[#061830] border border-white/10 rounded-2xl p-5 space-y-4 text-xs"
                  >
                    {/* Header */}
                    <div className="flex flex-wrap items-start justify-between gap-3 border-b border-white/10 pb-3">
                      <div>
                        <div className="flex flex-wrap items-center gap-2">
                          <span className="font-mono font-bold text-[#C5A059]">{claim.id}</span>
                          <span
                            className={`px-2.5 py-0.5 rounded border text-[10px] font-bold uppercase ${claimBadgeClass(
                              claim.status
                            )}`}
                          >
                            {claim.status}
                          </span>
                          {claim.serverMatchSummary?.scoreLabel && (
                            <span className="px-2.5 py-0.5 rounded bg-sky-500/15 text-sky-300 border border-sky-500/30 text-[10px] font-bold">
                              Match: {claim.serverMatchSummary.scoreLabel}
                            </span>
                          )}
                        </div>
                        <p className="text-sm font-extrabold text-white mt-1">
                          Claimant: {claim.submittedFullName} &rarr; Target Cadet No. {claim.cadetNumber} (
                          {claim.targetFullName})
                        </p>
                        <p className="text-[11px] text-slate-400 font-mono">
                          Account Email: {snap?.email || claim.registeredEmail} · Permanent ID:{" "}
                          {snap?.permanentUserId || claim.submittedPermanentUserId || claim.submittedUserId} ·
                          Claim Submitted: {new Date(claim.submittedAt).toLocaleString()}
                        </p>
                      </div>
                      {hist && (
                        <button
                          type="button"
                          onClick={() => void openInspectModal(hist.internalRecordId)}
                          className="px-3 py-1.5 rounded-xl bg-white/5 hover:bg-white/10 text-slate-200 border border-white/10 font-bold flex items-center gap-1.5 cursor-pointer"
                        >
                          <Eye size={13} className="text-[#C5A059]" /> Full Dossier
                        </button>
                      )}
                    </div>

                    {/* Risk / Conflict Flags */}
                    {claim.flags && claim.flags.length > 0 && (
                      <div className="flex flex-wrap gap-1.5">
                        {claim.flags.map((flag) => (
                          <span
                            key={flag}
                            className="inline-flex items-center gap-1 px-2.5 py-1 rounded-lg bg-amber-500/15 text-amber-200 border border-amber-500/30 font-mono text-[10px] font-bold"
                          >
                            <AlertTriangle size={11} /> {flag}
                          </span>
                        ))}
                      </div>
                    )}

                    {/* Explicit Side-by-Side Comparison: Panel A (Historical DB) vs Panel B (New Account Submission) */}
                    <div className="grid lg:grid-cols-2 gap-4">
                      {/* PANEL A: ORIGINAL CENTRAL DATABASE INFORMATION */}
                      <div className="bg-[#020B18] border border-emerald-500/25 rounded-xl p-4 space-y-3">
                        <div className="flex items-center justify-between gap-2 border-b border-white/10 pb-2">
                          <p className="text-[11px] font-extrabold uppercase tracking-wider text-emerald-300">
                            Panel A: Original Central Database Information
                          </p>
                          <span className="text-[10px] font-mono text-slate-400">Immutable Source</span>
                        </div>
                        {hist ? (
                          <>
                            <div className="flex items-center gap-3">
                              <CadetThumb
                                photoUrl={histOriginalPhoto}
                                name={hist.fullName}
                                sizeClass="w-16 h-16 rounded-xl"
                              />
                              <div className="min-w-0 space-y-0.5">
                                <p className="text-[10px] uppercase text-slate-400 font-bold">
                                  Original Archive Photograph
                                </p>
                                <p className="font-bold text-white text-sm truncate">{hist.fullName}</p>
                                <p className="font-mono text-[11px] text-[#C5A059]">
                                  Cadet {hist.cadetNumber}
                                  {hist.exCadetNumber ? ` · Ex: ${hist.exCadetNumber}` : ""}
                                </p>
                              </div>
                            </div>
                            <div className="grid grid-cols-2 gap-2 text-[11px]">
                              <div>
                                <span className="text-slate-500">Record Claim State:</span>{" "}
                                <span className="text-[#C5A059] font-bold">{hist.claimStatus}</span>
                              </div>
                              <div>
                                <span className="text-slate-500">Batch / Wing:</span>{" "}
                                <span className="text-white font-semibold">
                                  {hist.batch || "Not Provided"} · {hist.wing || "Not Provided"}
                                </span>
                              </div>
                              <div>
                                <span className="text-slate-500">Rank / Status:</span>{" "}
                                <span className="text-white font-semibold">
                                  {hist.rank || "Not Provided"} ({hist.currentOrFormerStatus || "Not Provided"})
                                </span>
                              </div>
                              <div>
                                <span className="text-slate-500">Source Batch:</span>{" "}
                                <span className="text-slate-300 font-mono">
                                  {hist.dataSource} ({hist.importBatchId})
                                </span>
                              </div>
                              <div>
                                <span className="text-slate-500">Father&apos;s Name:</span>{" "}
                                <span className="text-white font-semibold">
                                  {hist.fatherName || NOT_PROVIDED_BADGE}
                                </span>
                              </div>
                              <div>
                                <span className="text-slate-500">Mother&apos;s Name:</span>{" "}
                                <span className="text-white font-semibold">
                                  {hist.motherName || NOT_PROVIDED_BADGE}
                                </span>
                              </div>
                              <div>
                                <span className="text-slate-500">DOB / Gender / Blood:</span>{" "}
                                <span className="text-white font-semibold">
                                  {[
                                    hist.dateOfBirth || "No DOB",
                                    hist.gender || "No Gender",
                                    hist.bloodGroup || "No Blood",
                                  ].join(" · ")}
                                </span>
                              </div>
                              <div>
                                <span className="text-slate-500">Historical Mobile:</span>{" "}
                                <span className="text-slate-200 font-mono">
                                  {hist.mobileNumber || NOT_PROVIDED_BADGE}
                                </span>
                              </div>
                              <div>
                                <span className="text-slate-500">Historical Email:</span>{" "}
                                <span className="text-slate-200 font-mono break-all">
                                  {hist.emailAddress || NOT_PROVIDED_BADGE}
                                </span>
                              </div>
                              <div>
                                <span className="text-slate-500">Guardian Contact:</span>{" "}
                                <span className="text-slate-200 font-mono">
                                  {hist.guardianContact || NOT_PROVIDED_BADGE}
                                </span>
                              </div>
                              <div className="col-span-2">
                                <span className="text-slate-500">Institution &amp; Address:</span>{" "}
                                <span className="text-slate-200">
                                  {[hist.institution, hist.fullAddress].filter(Boolean).join(" · ") ||
                                    NOT_PROVIDED_BADGE}
                                </span>
                              </div>
                              {(hist.servicePeriod ||
                                hist.previousDesignation ||
                                hist.platoonResponsibility ||
                                hist.certificateInfo ||
                                hist.additionalNotes) && (
                                <div className="col-span-2">
                                  <span className="text-slate-500">Service / Notes:</span>{" "}
                                  <span className="text-slate-300">
                                    {[
                                      hist.platoonResponsibility,
                                      hist.servicePeriod,
                                      hist.previousDesignation,
                                      hist.certificateInfo,
                                      hist.additionalNotes,
                                    ]
                                      .filter(Boolean)
                                      .join(" · ")}
                                  </span>
                                </div>
                              )}
                            </div>
                          </>
                        ) : (
                          <p className="text-rose-300">Historical record not found.</p>
                        )}
                      </div>

                      {/* PANEL B: NEW ACCOUNT SUBMISSION */}
                      <div className="bg-[#020B18] border border-[#C5A059]/30 rounded-xl p-4 space-y-3">
                        <div className="flex items-center justify-between gap-2 border-b border-white/10 pb-2">
                          <p className="text-[11px] font-extrabold uppercase tracking-wider text-[#C5A059]">
                            Panel B: New Account Submission
                          </p>
                          <span className="text-[10px] font-mono text-slate-400">
                            {claim.claimType} ({claim.searchMethod})
                          </span>
                        </div>
                        <div className="flex items-center gap-3">
                          <CadetThumb
                            photoUrl={claimantPhoto}
                            name={claim.submittedFullName}
                            sizeClass="w-16 h-16 rounded-xl"
                          />
                          <div className="min-w-0 space-y-0.5">
                            <p className="text-[10px] uppercase text-slate-400 font-bold">
                              {claim.verificationDetails.submittedPhotoUrl
                                ? "Submitted Verification Photo"
                                : "Current Account Avatar"}
                            </p>
                            <p className="font-bold text-white text-sm truncate">
                              {claim.submittedFullName}
                            </p>
                            <p className="font-mono text-[11px] text-sky-300 truncate">
                              Permanent ID: {snap?.permanentUserId || claim.submittedPermanentUserId || claim.submittedUserId}
                            </p>
                          </div>
                        </div>

                        <div className="grid grid-cols-2 gap-2 text-[11px]">
                          <div className="col-span-2">
                            <span className="text-slate-500">Registered Account Email:</span>{" "}
                            <span className="text-white font-mono break-all">
                              {snap?.email || claim.registeredEmail || "Not Provided"}
                            </span>
                          </div>
                          <div>
                            <span className="text-slate-500">Account Created:</span>{" "}
                            <span className="text-slate-200">
                              {snap?.createdAt
                                ? new Date(snap.createdAt).toLocaleDateString()
                                : "Not Provided"}
                            </span>
                          </div>
                          <div>
                            <span className="text-slate-500">Claim Submitted:</span>{" "}
                            <span className="text-slate-200">
                              {new Date(claim.submittedAt).toLocaleString()}
                            </span>
                          </div>
                          <div>
                            <span className="text-slate-500">Submitted Father:</span>{" "}
                            <span className="text-white font-semibold">
                              {claim.verificationDetails.fatherName || NOT_PROVIDED_BADGE}
                            </span>
                          </div>
                          <div>
                            <span className="text-slate-500">Submitted Mother:</span>{" "}
                            <span className="text-white font-semibold">
                              {claim.verificationDetails.motherName || NOT_PROVIDED_BADGE}
                            </span>
                          </div>
                          <div>
                            <span className="text-slate-500">Submitted DOB:</span>{" "}
                            <span className="text-white font-semibold">
                              {claim.verificationDetails.dateOfBirth || NOT_PROVIDED_BADGE}
                            </span>
                          </div>
                          <div>
                            <span className="text-slate-500">Submitted Batch / Ex:</span>{" "}
                            <span className="text-white font-semibold">
                              {claim.verificationDetails.batch || "—"}{" "}
                              {claim.verificationDetails.exCadetNumber
                                ? `(${claim.verificationDetails.exCadetNumber})`
                                : ""}
                            </span>
                          </div>
                          <div className="col-span-2">
                            <span className="text-slate-500">Phone Hint / Verification Note:</span>{" "}
                            <span className="text-slate-200">
                              {[claim.verificationDetails.mobileHint, claim.verificationDetails.verificationNote]
                                .filter(Boolean)
                                .join(" — ") || NOT_PROVIDED_BADGE}
                            </span>
                          </div>
                          {claim.verificationDetails.additionalInfoResponse && (
                            <div className="col-span-2 p-2.5 rounded-lg bg-sky-500/10 border border-sky-500/30 text-sky-200">
                              <strong>Follow-up Response:</strong>{" "}
                              {claim.verificationDetails.additionalInfoResponse}
                            </div>
                          )}
                        </div>
                      </div>
                    </div>

                    {/* Initial Active Photo Selection if Claimant Uploaded a Photo */}
                    {!isFinalApproved && claim.verificationDetails.submittedPhotoUrl && histOriginalPhoto && (
                      <div className="bg-[#020B18] border border-sky-500/25 rounded-xl p-3.5 flex flex-wrap items-center justify-between gap-3">
                        <span className="text-[11px] font-bold text-sky-200">
                          Initial Active Photograph Upon Approval (Original DB photo always stays archived):
                        </span>
                        <div className="flex flex-wrap gap-2">
                          <button
                            type="button"
                            onClick={() =>
                              setClaimPhotoChoices((p) => ({ ...p, [claim.id]: "historical" }))
                            }
                            className={`px-3 py-1.5 rounded-lg text-[11px] font-bold border cursor-pointer ${
                              photoChoice === "historical"
                                ? "bg-emerald-600 text-white border-emerald-500"
                                : "bg-[#061830] text-slate-300 border-white/15"
                            }`}
                          >
                            Keep Historical DB Photo (Recommended)
                          </button>
                          <button
                            type="button"
                            onClick={() =>
                              setClaimPhotoChoices((p) => ({ ...p, [claim.id]: "submitted" }))
                            }
                            className={`px-3 py-1.5 rounded-lg text-[11px] font-bold border cursor-pointer ${
                              photoChoice === "submitted"
                                ? "bg-[#C5A059] text-[#002147] border-[#C5A059]"
                                : "bg-[#061830] text-slate-300 border-white/15"
                            }`}
                          >
                            Use Claimant&apos;s Submitted Photo
                          </button>
                        </div>
                      </div>
                    )}

                    {/* Admin Controls */}
                    {!isFinalApproved ? (
                      <div className="bg-[#020B18] border border-white/10 rounded-xl p-4 space-y-3">
                        <div className="grid md:grid-cols-2 gap-3">
                          <input
                            type="text"
                            value={claimNoteDrafts[claim.id] || ""}
                            onChange={(e) =>
                              setClaimNoteDrafts((p) => ({ ...p, [claim.id]: e.target.value }))
                            }
                            placeholder="Optional Admin verification note / rejection reason..."
                            className="px-3 py-2 rounded-xl bg-[#061830] border border-white/15 text-white placeholder-slate-500 outline-none focus:border-[#C5A059]"
                          />
                          <input
                            type="text"
                            value={infoPromptDrafts[claim.id] || ""}
                            onChange={(e) =>
                              setInfoPromptDrafts((p) => ({ ...p, [claim.id]: e.target.value }))
                            }
                            placeholder="Message for 'Request Additional Information'..."
                            className="px-3 py-2 rounded-xl bg-[#061830] border border-white/15 text-white placeholder-slate-500 outline-none focus:border-sky-400"
                          />
                        </div>
                        <div className="flex flex-wrap gap-2">
                          <button
                            type="button"
                            disabled={isBusy}
                            onClick={() => void handleReviewClaim(claim, "approve")}
                            className="px-4 py-2 rounded-xl bg-emerald-600 hover:bg-emerald-500 text-white font-bold inline-flex items-center gap-1.5 cursor-pointer disabled:opacity-50"
                          >
                            {isBusy ? <Loader2 size={14} className="animate-spin" /> : <UserCheck size={14} />}
                            Approve &amp; Link Account
                          </button>
                          <button
                            type="button"
                            disabled={isBusy}
                            onClick={() => void handleReviewClaim(claim, "request_info")}
                            className="px-4 py-2 rounded-xl bg-sky-600/25 hover:bg-sky-600/40 text-sky-200 border border-sky-500/35 font-bold inline-flex items-center gap-1.5 cursor-pointer disabled:opacity-50"
                          >
                            <MessageSquarePlus size={14} /> Request Additional Information
                          </button>
                          <button
                            type="button"
                            disabled={isBusy}
                            onClick={() => void handleReviewClaim(claim, "manual_verification")}
                            className="px-4 py-2 rounded-xl bg-purple-600/25 hover:bg-purple-600/40 text-purple-200 border border-purple-500/35 font-bold inline-flex items-center gap-1.5 cursor-pointer disabled:opacity-50"
                          >
                            <Clock size={14} /> Manual Verification
                          </button>
                          <button
                            type="button"
                            disabled={isBusy}
                            onClick={() => void handleReviewClaim(claim, "reject")}
                            className="px-4 py-2 rounded-xl bg-rose-600/25 hover:bg-rose-600 text-rose-200 hover:text-white border border-rose-500/35 font-bold inline-flex items-center gap-1.5 cursor-pointer disabled:opacity-50"
                          >
                            <XCircle size={14} /> Reject Claim
                          </button>
                        </div>
                      </div>
                    ) : (
                      <div className="p-3 rounded-xl bg-emerald-500/10 border border-emerald-500/25 text-emerald-200 flex flex-wrap items-center justify-between gap-2">
                        <span className="flex items-center gap-1.5 font-bold">
                          <CheckCircle2 size={15} /> Approved &amp; Linked 1-to-1 by{" "}
                          {claim.reviewedByName || "Admin"} on{" "}
                          {claim.reviewedAt ? new Date(claim.reviewedAt).toLocaleString() : "—"}
                        </span>
                        {claim.adminNotes && <span>Note: {claim.adminNotes}</span>}
                      </div>
                    )}
                  </div>
                );
              })}
            </div>
          )}
        </div>
      )}

      {/* TAB 2B: PHOTO HISTORY & MODERATION */}
      {activeTab === "photo-history" && (
        <div className="space-y-4">
          {photoHistorySummary && (
            <div className="grid grid-cols-2 sm:grid-cols-5 gap-3">
              <div className="bg-[#061830] border border-white/10 rounded-xl p-3.5">
                <p className="text-[10px] font-bold uppercase text-slate-400">Total Archive Versions</p>
                <p className="text-xl font-black text-white mt-1 tabular-nums">
                  {photoHistorySummary.total}
                </p>
              </div>
              <div className="bg-[#061830] border border-emerald-500/20 rounded-xl p-3.5">
                <p className="text-[10px] font-bold uppercase text-emerald-300">Original DB Photos</p>
                <p className="text-xl font-black text-emerald-400 mt-1 tabular-nums">
                  {photoHistorySummary.originalCount}
                </p>
              </div>
              <div className="bg-[#061830] border border-sky-500/20 rounded-xl p-3.5">
                <p className="text-[10px] font-bold uppercase text-sky-300">User Replacements</p>
                <p className="text-xl font-black text-sky-300 mt-1 tabular-nums">
                  {photoHistorySummary.userUploadedCount}
                </p>
              </div>
              <div className="bg-[#061830] border border-amber-500/20 rounded-xl p-3.5">
                <p className="text-[10px] font-bold uppercase text-amber-300">Pending Review</p>
                <p className="text-xl font-black text-amber-400 mt-1 tabular-nums">
                  {photoHistorySummary.pendingCount}
                </p>
              </div>
              <div className="bg-[#061830] border border-purple-500/20 rounded-xl p-3.5">
                <p className="text-[10px] font-bold uppercase text-purple-300">Restored Events</p>
                <p className="text-xl font-black text-purple-300 mt-1 tabular-nums">
                  {photoHistorySummary.restoredCount}
                </p>
              </div>
            </div>
          )}

          {/* Filter Bar */}
          <div className="bg-[#061830] border border-white/10 rounded-2xl p-4 grid grid-cols-1 md:grid-cols-12 gap-3 text-xs">
            <div className="md:col-span-6 relative">
              <Search size={15} className="absolute left-3 top-2.5 text-slate-400" />
              <input
                type="text"
                value={photoSearchQuery}
                onChange={(e) => setPhotoSearchQuery(e.target.value)}
                placeholder="Search by Cadet No, Name, File Name, or User ID..."
                className="w-full pl-9 pr-3 py-2 rounded-xl bg-[#020B18] border border-white/15 text-white placeholder-slate-500 outline-none focus:border-[#C5A059]"
              />
            </div>
            <select
              value={photoTypeFilter}
              onChange={(e) => setPhotoTypeFilter(e.target.value)}
              className="md:col-span-3 px-3 py-2 rounded-xl bg-[#020B18] border border-white/15 text-slate-200 outline-none focus:border-[#C5A059]"
            >
              <option value="">All Photo Types</option>
              <option value="ORIGINAL">ORIGINAL (Historical)</option>
              <option value="USER_UPLOADED">USER_UPLOADED (Replacement)</option>
            </select>
            <select
              value={photoStatusFilter}
              onChange={(e) => setPhotoStatusFilter(e.target.value)}
              className="md:col-span-3 px-3 py-2 rounded-xl bg-[#020B18] border border-white/15 text-slate-200 outline-none focus:border-[#C5A059]"
            >
              <option value="">All Approval States</option>
              <option value="APPROVED">Approved</option>
              <option value="PENDING">Pending Review</option>
              <option value="REJECTED">Rejected</option>
              <option value="RESTORED">Restored</option>
            </select>
          </div>

          {/* Photo History Archive List */}
          <div className="space-y-3">
            {photoHistoryEntries.length === 0 ? (
              <div className="bg-[#061830] border border-white/10 rounded-2xl p-12 text-center text-xs text-slate-400">
                No photograph archive entries match the active filters.
              </div>
            ) : (
              photoHistoryEntries.map((entry) => {
                const isBusy = processingPhotoId === entry.id;
                const isActiveNow =
                  Boolean(entry.photoUrl) && entry.photoUrl === entry.currentActivePhotoUrl;
                return (
                  <div
                    key={entry.id}
                    className="bg-[#061830] border border-white/10 rounded-2xl p-4 flex flex-col lg:flex-row lg:items-center justify-between gap-4 text-xs"
                  >
                    <div className="flex flex-wrap items-center gap-4">
                      {/* Visual Comparison Strip */}
                      <div className="flex items-center gap-2">
                        <div className="text-center space-y-1">
                          <CadetThumb
                            photoUrl={entry.originalPhotoUrl}
                            name={entry.cadetName}
                            sizeClass="w-12 h-12 rounded-xl"
                          />
                          <p className="text-[9px] text-slate-400 uppercase font-bold">Original DB</p>
                        </div>
                        {entry.previousPhotoUrl && (
                          <div className="text-center space-y-1">
                            <CadetThumb
                              photoUrl={entry.previousPhotoUrl}
                              name="Previous"
                              sizeClass="w-12 h-12 rounded-xl opacity-80"
                            />
                            <p className="text-[9px] text-slate-400 uppercase font-bold">Previous</p>
                          </div>
                        )}
                        <div className="text-center space-y-1">
                          <CadetThumb
                            photoUrl={entry.photoUrl}
                            name={entry.cadetName}
                            sizeClass="w-14 h-14 rounded-xl ring-2 ring-[#C5A059]/60"
                          />
                          <p className="text-[9px] text-[#C5A059] uppercase font-bold">
                            v{entry.versionNumber}
                          </p>
                        </div>
                      </div>

                      <div className="space-y-1 min-w-[240px]">
                        <div className="flex flex-wrap items-center gap-2">
                          <span className="font-bold text-white text-sm">{entry.cadetName}</span>
                          <span className="font-mono text-[#C5A059] font-bold">
                            Cadet {entry.cadetNumber}
                          </span>
                          <span
                            className={`px-2 py-0.5 rounded border text-[10px] font-bold uppercase ${claimBadgeClass(
                              entry.approvalStatus
                            )}`}
                          >
                            {entry.approvalStatus}
                          </span>
                          <span className="px-2 py-0.5 rounded bg-white/5 border border-white/10 font-mono text-[10px] text-slate-300">
                            {entry.photoType}
                          </span>
                          {isActiveNow && (
                            <span className="px-2 py-0.5 rounded bg-emerald-500/20 text-emerald-300 border border-emerald-500/30 text-[10px] font-bold">
                              ACTIVE NOW
                            </span>
                          )}
                        </div>
                        <p className="text-[11px] text-slate-300 font-mono">
                          By {entry.uploadedByName || entry.uploadedBy} ({entry.uploadedBy}) ·{" "}
                          {new Date(entry.uploadedAt).toLocaleString()}
                        </p>
                        <p className="text-[11px] text-slate-400 font-mono">
                          File: {entry.fileName || "Archived URL"} · {entry.imageType || "image"}
                          {entry.fileSize ? ` · ${Math.round(entry.fileSize / 1024)} KB` : ""}
                        </p>
                        {entry.reviewNote && (
                          <p className="text-[11px] text-sky-300">Review Note: {entry.reviewNote}</p>
                        )}
                      </div>
                    </div>

                    <div className="flex flex-wrap items-center gap-2 shrink-0">
                      <button
                        type="button"
                        onClick={() => void openInspectModal(entry.cadetRecordId)}
                        className="px-3 py-1.5 rounded-xl bg-white/5 hover:bg-white/10 text-slate-200 border border-white/10 font-bold inline-flex items-center gap-1 cursor-pointer"
                      >
                        <Eye size={13} className="text-[#C5A059]" /> Dossier
                      </button>

                      {entry.photoType !== "ORIGINAL" && entry.approvalStatus !== "APPROVED" && (
                        <button
                          type="button"
                          disabled={isBusy}
                          onClick={() => void handleReviewPhoto(entry.id, "approve")}
                          className="px-3 py-1.5 rounded-xl bg-emerald-600 hover:bg-emerald-500 text-white font-bold inline-flex items-center gap-1 cursor-pointer disabled:opacity-50"
                        >
                          {isBusy ? (
                            <Loader2 size={13} className="animate-spin" />
                          ) : (
                            <CheckCircle2 size={13} />
                          )}
                          Approve
                        </button>
                      )}

                      {entry.photoType !== "ORIGINAL" && entry.approvalStatus !== "REJECTED" && (
                        <button
                          type="button"
                          disabled={isBusy}
                          onClick={() => void handleReviewPhoto(entry.id, "reject")}
                          className="px-3 py-1.5 rounded-xl bg-rose-600/25 hover:bg-rose-600 text-rose-200 hover:text-white border border-rose-500/35 font-bold inline-flex items-center gap-1 cursor-pointer disabled:opacity-50"
                        >
                          <XCircle size={13} /> Reject
                        </button>
                      )}

                      {!isActiveNow && entry.approvalStatus !== "REJECTED" && (
                        <button
                          type="button"
                          disabled={isBusy}
                          onClick={() => void handleReviewPhoto(entry.id, "restore")}
                          className="px-3 py-1.5 rounded-xl bg-[#C5A059] hover:bg-[#d5b16a] text-[#002147] font-extrabold inline-flex items-center gap-1 cursor-pointer disabled:opacity-50"
                        >
                          <RotateCcw size={13} /> Restore This Photo
                        </button>
                      )}
                    </div>
                  </div>
                );
              })
            )}
          </div>
        </div>
      )}

      {/* TAB 3: DATA IMPORT & BACKUPS */}
      {activeTab === "import" && (
        <div className="space-y-6">
          {/* Bulk Cadet Photo Links Upload (Excel / CSV) */}
          <div className="bg-[#061830] border border-sky-500/30 rounded-2xl p-6 flex flex-col md:flex-row md:items-center justify-between gap-4">
            <div className="space-y-1">
              <h3 className="text-base font-extrabold text-white flex items-center gap-2">
                <ImageIcon size={18} className="text-sky-400" />
                Bulk Cadet Photo Links Upload (Excel / CSV)
              </h3>
              <p className="text-xs text-slate-300">
                Download the pre-filled Sample Excel template, paste each cadet&apos;s image URL (or Google Drive share link / Excel hyperlink) in the{" "}
                <span className="font-mono text-amber-300">Image URL</span> column, and upload to update Central Cadet Database photos with live preview.
              </p>
            </div>
            <div className="flex flex-wrap items-center gap-2.5 shrink-0">
              <button
                type="button"
                onClick={() => downloadSampleCadetPhotoExcel(records)}
                className="px-4 py-2.5 rounded-xl bg-amber-500/15 hover:bg-amber-500/25 border border-amber-400/35 text-amber-200 text-xs font-bold inline-flex items-center gap-2 cursor-pointer"
              >
                <Download size={14} /> Download Sample Photo Excel (.xlsx)
              </button>
              <button
                type="button"
                onClick={() => setShowPhotoExcelModal(true)}
                className="px-4 py-2.5 rounded-xl bg-sky-500 hover:bg-sky-400 text-slate-950 text-xs font-extrabold inline-flex items-center gap-2 cursor-pointer"
              >
                <FileSpreadsheet size={14} /> Upload Image Links Excel
              </button>
            </div>
          </div>

          <div className="bg-[#061830] border border-white/10 rounded-2xl p-6 space-y-5">
            <div className="flex flex-wrap items-start justify-between gap-4">
              <div>
                <h3 className="text-base font-extrabold text-white flex items-center gap-2">
                  <Upload size={18} className="text-[#C5A059]" />
                  Safe Incremental Import (CSV / TSV / Excel / JSON)
                </h3>
                <p className="text-xs text-slate-400 mt-1">
                  Existing records are never silently overwritten. Every import runs conflict detection first and saves an automatic pre-import backup snapshot.
                </p>
              </div>
              <label className="px-4 py-2.5 rounded-xl bg-[#C5A059] hover:bg-[#d5b16a] text-[#002147] text-xs font-extrabold cursor-pointer inline-flex items-center gap-2">
                <Upload size={14} />
                <span>{importFileName ? `Selected: ${importFileName}` : "Choose CSV / XLSX / JSON File"}</span>
                <input
                  type="file"
                  accept=".csv,.tsv,.xlsx,.xls,.json"
                  onChange={handleImportFileSelected}
                  className="hidden"
                />
              </label>
            </div>

            {importHeaders.length > 0 && (
              <div className="space-y-4 bg-[#020B18] border border-white/10 rounded-xl p-4">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <p className="text-xs font-bold text-[#C5A059]">
                    Column Mapping ({importRawRows.length} rows detected)
                  </p>
                  <button
                    type="button"
                    onClick={() => void handlePreviewImport()}
                    disabled={importingBusy}
                    className="px-4 py-2 rounded-xl bg-sky-600 hover:bg-sky-500 text-white text-xs font-bold inline-flex items-center gap-1.5 cursor-pointer disabled:opacity-50"
                  >
                    {importingBusy ? <Loader2 size={14} className="animate-spin" /> : <Eye size={14} />}
                    Preview Import &amp; Check Conflicts
                  </button>
                </div>

                <div className="grid sm:grid-cols-2 lg:grid-cols-3 gap-3 text-xs">
                  {importHeaders.map((col) => (
                    <div key={col} className="flex flex-col gap-1 bg-[#061830] p-2.5 rounded-lg border border-white/10">
                      <span className="font-mono text-[11px] text-slate-300 truncate" title={col}>
                        Source: {col}
                      </span>
                      <select
                        value={columnMapping[col] || ""}
                        onChange={(e) =>
                          setColumnMapping((prev) => ({ ...prev, [col]: e.target.value }))
                        }
                        className="px-2.5 py-1.5 rounded bg-[#020B18] border border-white/15 text-white outline-none focus:border-[#C5A059]"
                      >
                        <option value="">-- Ignore (Keep in rawImportedFields) --</option>
                        {STANDARD_CENTRAL_IMPORT_FIELDS.map((f) => (
                          <option key={f.key} value={f.key}>
                            {f.label} {f.required ? "*" : ""}
                          </option>
                        ))}
                      </select>
                    </div>
                  ))}
                </div>
              </div>
            )}

            {previewResult && (
              <div className="bg-[#020B18] border border-amber-500/30 rounded-xl p-4 space-y-4 text-xs">
                <div className="flex flex-wrap items-center justify-between gap-3">
                  <div className="space-y-1">
                    <p className="font-extrabold text-white">
                      Import Preview Ready: {previewResult.totalRows} Total Rows
                    </p>
                    <p className="text-slate-300">
                      <span className="text-emerald-300 font-bold">
                        {previewResult.insertableCount} Safe New Records
                      </span>{" "}
                      ·{" "}
                      <span className="text-amber-300 font-bold">
                        {previewResult.conflictCount} Conflicts Flagged (Will NOT Overwrite)
                      </span>
                    </p>
                  </div>
                  <button
                    type="button"
                    disabled={importingBusy || previewResult.insertableCount === 0}
                    onClick={() => void handleCommitImport()}
                    className="px-5 py-2.5 rounded-xl bg-emerald-600 hover:bg-emerald-500 text-white font-extrabold inline-flex items-center gap-2 cursor-pointer disabled:opacity-50"
                  >
                    {importingBusy ? <Loader2 size={14} className="animate-spin" /> : <CheckCircle2 size={14} />}
                    Confirm &amp; Commit ({previewResult.insertableCount} New)
                  </button>
                </div>

                {previewResult.conflicts.length > 0 && (
                  <div className="max-h-52 overflow-y-auto space-y-1.5 border-t border-white/10 pt-3">
                    <p className="font-bold text-amber-300">Flagged Conflicts:</p>
                    {previewResult.conflicts.map((c, idx) => (
                      <div
                        key={idx}
                        className="p-2 rounded-lg bg-amber-500/10 border border-amber-500/20 text-amber-100"
                      >
                        Row #{c.rowIndex} ({c.cadetNumber} · {c.fullName}): {c.reason}
                      </div>
                    ))}
                  </div>
                )}
              </div>
            )}
          </div>

          {/* Import History & Automatic Backups */}
          <div className="grid lg:grid-cols-2 gap-6">
            <div className="bg-[#061830] border border-white/10 rounded-2xl p-5 space-y-3">
              <h3 className="text-sm font-extrabold text-white flex items-center gap-2">
                <History size={16} className="text-[#C5A059]" /> Import Batch History
              </h3>
              <div className="space-y-2 max-h-80 overflow-y-auto text-xs">
                {importLogs.map((log) => (
                  <div key={log.id} className="p-3 rounded-xl bg-[#020B18] border border-white/10 space-y-1">
                    <div className="flex justify-between items-center">
                      <span className="font-mono font-bold text-[#C5A059]">{log.batchId}</span>
                      <span className="text-[10px] text-slate-400">
                        {new Date(log.importedAt).toLocaleString()}
                      </span>
                    </div>
                    <p className="text-slate-200 font-semibold">
                      {log.fileName || log.sourceType} · By {log.importedBy}
                    </p>
                    <p className="text-[11px] text-slate-400">
                      Inserted: {log.insertedCount} / {log.totalRows} · Conflicts: {log.conflictCount}
                    </p>
                  </div>
                ))}
              </div>
            </div>

            <div className="bg-[#061830] border border-white/10 rounded-2xl p-5 space-y-3">
              <h3 className="text-sm font-extrabold text-white flex items-center gap-2">
                <Archive size={16} className="text-[#C5A059]" /> Pre-Import Backup Snapshots
              </h3>
              {backups.length === 0 ? (
                <p className="text-xs text-slate-400">
                  Automatic snapshots are created immediately before every new import commit.
                </p>
              ) : (
                <div className="space-y-2 max-h-80 overflow-y-auto text-xs">
                  {backups.map((b) => (
                    <div key={b.id} className="p-3 rounded-xl bg-[#020B18] border border-white/10">
                      <div className="flex justify-between">
                        <span className="font-mono font-bold text-emerald-300">{b.id}</span>
                        <span className="font-mono text-slate-400">{b.recordCount} records</span>
                      </div>
                      <p className="text-slate-300 mt-0.5">{b.reason}</p>
                      <p className="text-[10px] text-slate-500 mt-0.5">
                        {new Date(b.createdAt).toLocaleString()} · {b.createdBy}
                      </p>
                    </div>
                  ))}
                </div>
              )}
            </div>
          </div>
        </div>
      )}

      {/* TAB 4: DUPLICATE & DATA INTEGRITY AUDIT */}
      {activeTab === "audit" && (
        <div className="space-y-4">
          <div className="bg-[#061830] border border-white/10 rounded-2xl p-5 space-y-3">
            <h3 className="text-sm font-extrabold text-white flex items-center gap-2">
              <AlertTriangle size={16} className="text-rose-400" />
              Source Duplicate &amp; Conflict Alerts ({duplicateAuditRecords.length})
            </h3>
            <p className="text-xs text-slate-400">
              Historical anomalies (such as shared Ex-Cadet numbers or duplicate identifiers in original records) are preserved verbatim and flagged here for manual admin verification.
            </p>
            <div className="space-y-2 text-xs">
              {duplicateAuditRecords.map((rec) => (
                <div
                  key={rec.internalRecordId}
                  className="p-3.5 rounded-xl bg-[#020B18] border border-rose-500/25 flex flex-wrap items-center justify-between gap-3"
                >
                  <div>
                    <p className="font-bold text-white">
                      {rec.cadetNumber} — {rec.fullName}{" "}
                      <span className="text-slate-400 font-normal">({rec.batch})</span>
                    </p>
                    <div className="flex flex-wrap gap-1.5 mt-1">
                      {rec.duplicateFlags.map((f) => (
                        <span
                          key={f}
                          className="px-2 py-0.5 rounded bg-rose-500/15 text-rose-300 border border-rose-500/30 font-mono text-[10px]"
                        >
                          {f}
                        </span>
                      ))}
                    </div>
                  </div>
                  <button
                    type="button"
                    onClick={() => void openInspectModal(rec.internalRecordId)}
                    className="px-3 py-1.5 rounded-xl bg-white/5 hover:bg-white/10 text-[#C5A059] border border-white/10 font-bold cursor-pointer"
                  >
                    Inspect Record
                  </button>
                </div>
              ))}
            </div>
          </div>
        </div>
      )}

      {/* TAB 5: LOCAL JSON DATA STORE & FIRESTORE SYNC */}
      {activeTab === "local-sync" && (
        <LocalSyncManagerCard onNotify={onNotify} />
      )}

      {/* FULL DOSSIER INSPECTION MODAL */}
      {inspectingId && (
        <div className="fixed inset-0 z-[90] bg-black/75 backdrop-blur-xs flex items-center justify-center p-4">
          <div className="bg-[#061830] border border-white/15 rounded-2xl max-w-4xl w-full max-h-[90vh] flex flex-col overflow-hidden shadow-2xl">
            <div className="px-6 py-4 bg-[#020B18] border-b border-white/10 flex items-center justify-between">
              <div>
                <h3 className="text-sm font-extrabold text-white">
                  Central Cadet Dossier &amp; Provenance
                </h3>
                <p className="text-[11px] font-mono text-[#C5A059]">{inspectingId}</p>
              </div>
              <button
                type="button"
                onClick={() => setInspectingId(null)}
                className="p-1.5 rounded-lg text-slate-400 hover:text-white hover:bg-white/10 cursor-pointer"
              >
                <X size={18} />
              </button>
            </div>

            <div className="p-6 overflow-y-auto space-y-5 text-xs">
              {inspectLoading || !inspectDetail ? (
                <div className="py-12 flex items-center justify-center">
                  <Loader2 size={28} className="animate-spin text-[#C5A059]" />
                </div>
              ) : (
                <>
                  {/* Pending User Completion Updates Review */}
                  {inspectDetail.record.userSubmittedUpdates?.status === "PENDING" && (
                    <div className="p-4 rounded-xl bg-amber-500/15 border border-amber-500/35 space-y-3">
                      <div className="flex flex-wrap items-center justify-between gap-2">
                        <p className="font-extrabold text-amber-200">
                          User-Submitted Profile Completion Updates (Pending Admin Review)
                        </p>
                        <div className="flex gap-2">
                          <button
                            type="button"
                            disabled={reviewingUserUpdate}
                            onClick={() =>
                              void handleReviewPendingUserUpdates(
                                inspectDetail.record.internalRecordId,
                                "approve"
                              )
                            }
                            className="px-3 py-1.5 rounded-lg bg-emerald-600 text-white font-bold cursor-pointer disabled:opacity-50"
                          >
                            Approve Updates
                          </button>
                          <button
                            type="button"
                            disabled={reviewingUserUpdate}
                            onClick={() =>
                              void handleReviewPendingUserUpdates(
                                inspectDetail.record.internalRecordId,
                                "reject"
                              )
                            }
                            className="px-3 py-1.5 rounded-lg bg-rose-600/40 text-rose-200 font-bold cursor-pointer disabled:opacity-50"
                          >
                            Reject
                          </button>
                        </div>
                      </div>
                      <div className="grid sm:grid-cols-2 gap-2">
                        {Object.entries(inspectDetail.record.userSubmittedUpdates.pending || {}).map(
                          ([k, v]) => (
                            <div key={k} className="bg-[#020B18] p-2 rounded border border-white/10">
                              <span className="text-slate-400 font-mono">{k}:</span>{" "}
                              <span className="text-white font-bold">{v}</span>
                            </div>
                          )
                        )}
                      </div>
                    </div>
                  )}

                  {/* Photograph Comparison: Original DB Photo vs Current Active Photo */}
                  <div className="bg-[#020B18] p-4 rounded-xl border border-white/10 space-y-3">
                    <div className="flex flex-wrap items-center justify-between gap-2">
                      <p className="font-bold text-[#C5A059] flex items-center gap-1.5">
                        <Camera size={14} /> Original vs. Current Active Photograph
                      </p>
                      {(() => {
                        const originalEntry = (inspectDetail.photoHistory || []).find(
                          (p) => p.photoType === "ORIGINAL"
                        );
                        const origUrl =
                          inspectDetail.record.originalPhotoUrl ||
                          inspectDetail.record.profilePhotoUrl ||
                          "";
                        const curUrl = inspectDetail.record.currentPhotoUrl || origUrl;
                        if (originalEntry && origUrl && curUrl !== origUrl) {
                          return (
                            <button
                              type="button"
                              disabled={processingPhotoId === originalEntry.id}
                              onClick={() => void handleReviewPhoto(originalEntry.id, "restore")}
                              className="px-3 py-1 rounded-lg bg-[#C5A059] hover:bg-[#d5b16a] text-[#002147] text-[11px] font-extrabold inline-flex items-center gap-1 cursor-pointer disabled:opacity-50"
                            >
                              <RotateCcw size={12} /> Restore Original Photo
                            </button>
                          );
                        }
                        return null;
                      })()}
                    </div>
                    <div className="grid sm:grid-cols-2 gap-3">
                      <div className="p-3 rounded-xl bg-[#061830] border border-emerald-500/20 flex items-center gap-3">
                        <CadetThumb
                          photoUrl={
                            inspectDetail.record.originalPhotoUrl ||
                            inspectDetail.record.profilePhotoUrl
                          }
                          name={inspectDetail.record.fullName}
                          sizeClass="w-16 h-16 rounded-xl"
                        />
                        <div className="min-w-0">
                          <p className="text-[10px] font-bold uppercase text-emerald-300">
                            Original Historical Photo
                          </p>
                          <p className="text-[11px] text-slate-400 break-all mt-0.5">
                            {inspectDetail.record.originalPhotoUrl ||
                              inspectDetail.record.profilePhotoUrl ||
                              "Not Provided"}
                          </p>
                        </div>
                      </div>
                      <div className="p-3 rounded-xl bg-[#061830] border border-[#C5A059]/25 flex items-center gap-3">
                        <CadetThumb
                          photoUrl={
                            inspectDetail.record.currentPhotoUrl ||
                            inspectDetail.record.originalPhotoUrl ||
                            inspectDetail.record.profilePhotoUrl
                          }
                          name={inspectDetail.record.fullName}
                          sizeClass="w-16 h-16 rounded-xl"
                        />
                        <div className="min-w-0">
                          <p className="text-[10px] font-bold uppercase text-[#C5A059]">
                            Current Active Photo (v{inspectDetail.record.photoVersion || 1})
                          </p>
                          <p className="text-[11px] text-slate-300">
                            Status: {inspectDetail.record.photoApprovalStatus || "APPROVED"}
                          </p>
                          {inspectDetail.record.photoUpdatedAt && (
                            <p className="text-[10px] text-slate-500">
                              Updated: {new Date(inspectDetail.record.photoUpdatedAt).toLocaleString()}
                            </p>
                          )}
                        </div>
                      </div>
                    </div>
                  </div>

                  {/* Original Historical Profile vs Linked User Account Comparison */}
                  {(inspectDetail.profileLink ||
                    inspectDetail.linkedUser ||
                    inspectDetail.linkedUserProfile ||
                    inspectDetail.linkedCadetProfile) && (
                    <div className="bg-[#020B18] p-4 rounded-xl border border-sky-500/25 space-y-3">
                      <div className="flex flex-wrap items-center justify-between gap-2">
                        <p className="font-bold text-sky-300 flex items-center gap-1.5">
                          <UserCheck size={14} /> Linked 1-to-1 Account vs. Original Historical Record
                        </p>
                        {inspectDetail.profileLink && (
                          <span className="font-mono text-[10px] text-slate-400">
                            Link: {inspectDetail.profileLink.id} ·{" "}
                            {inspectDetail.profileLink.permanentUserId}
                          </span>
                        )}
                      </div>
                      <div className="grid sm:grid-cols-2 gap-3 text-[11px]">
                        <div className="bg-[#061830] p-3 rounded-lg border border-white/10 space-y-1">
                          <p className="font-bold text-emerald-300 uppercase text-[10px]">
                            Original Historical Record
                          </p>
                          <p>Name: {inspectDetail.record.fullName}</p>
                          <p>Email: {inspectDetail.record.emailAddress || "Not Provided"}</p>
                          <p>Mobile: {inspectDetail.record.mobileNumber || "Not Provided"}</p>
                          <p>DOB: {inspectDetail.record.dateOfBirth || "Not Provided"}</p>
                          <p>Blood: {inspectDetail.record.bloodGroup || "Not Provided"}</p>
                          <p>Institution: {inspectDetail.record.institution || "Not Provided"}</p>
                        </div>
                        <div className="bg-[#061830] p-3 rounded-lg border border-[#C5A059]/25 space-y-1">
                          <p className="font-bold text-[#C5A059] uppercase text-[10px]">
                            Current Linked User &amp; Profile
                          </p>
                          <p>
                            Name:{" "}
                            {inspectDetail.linkedCadetProfile?.fullNameEnglish ||
                              inspectDetail.linkedUserProfile?.fullNameEnglish ||
                              inspectDetail.linkedUser?.displayName ||
                              "Not Provided"}
                          </p>
                          <p className="font-mono break-all">
                            Email:{" "}
                            {inspectDetail.linkedUser?.email ||
                              inspectDetail.linkedUserProfile?.email ||
                              "Not Provided"}
                          </p>
                          <p>
                            Mobile:{" "}
                            {inspectDetail.linkedCadetProfile?.phone ||
                              inspectDetail.linkedUserProfile?.phone ||
                              "Not Provided"}
                          </p>
                          <p>
                            DOB:{" "}
                            {inspectDetail.linkedCadetProfile?.dob ||
                              inspectDetail.linkedUserProfile?.dob ||
                              "Not Provided"}
                          </p>
                          <p>
                            Blood:{" "}
                            {inspectDetail.linkedCadetProfile?.bloodGroup ||
                              inspectDetail.linkedUserProfile?.bloodGroup ||
                              "Not Provided"}
                          </p>
                          <p>
                            Institution:{" "}
                            {inspectDetail.linkedCadetProfile?.institution ||
                              inspectDetail.linkedUserProfile?.institution ||
                              "Not Provided"}
                          </p>
                        </div>
                      </div>
                    </div>
                  )}

                  {/* Dual Cadet Number Governance & Linked Account Disconnect Controls */}
                  <div className="bg-[#020B18] p-4 rounded-xl border border-[#C5A059]/30 space-y-4">
                    <div className="flex flex-wrap items-center justify-between gap-2">
                      <div>
                        <p className="font-bold text-[#C5A059] flex items-center gap-1.5">
                          <Lock size={14} /> Dual Cadet Number Governance &amp; Account Link Controls
                        </p>
                        <span className="text-[10px] text-slate-400">
                          Only authorized Administrators can edit Official Historical, Current Profile, and Previous Profile Cadet Numbers; all updates log audit history
                        </span>
                      </div>
                      {editingNumberField === null && (
                        <button
                          type="button"
                          onClick={() => {
                            setOfficialNumDraft(
                              inspectDetail.record.officialCadetNumber ||
                                inspectDetail.record.cadetNumber ||
                                ""
                            );
                            setProfileNumDraft(
                              inspectDetail.linkedCadetProfile?.currentProfileCadetNumber ||
                                inspectDetail.record.linkedProfileCadetNumber ||
                                inspectDetail.record.cadetNumber ||
                                ""
                            );
                            setPrevProfileNumDraft(
                              inspectDetail.linkedCadetProfile?.previousProfileCadetNumber ||
                                inspectDetail.record.previousProfileCadetNumber ||
                                inspectDetail.numberHistory?.[0]?.previousProfileCadetNumber ||
                                ""
                            );
                            setEditingNumberField("all");
                          }}
                          className="px-2.5 py-1 rounded-lg bg-[#C5A059]/15 hover:bg-[#C5A059]/25 border border-[#C5A059]/40 text-[#C5A059] text-[10px] font-bold flex items-center gap-1 cursor-pointer"
                        >
                          <Edit3 size={11} /> Edit Numbers
                        </button>
                      )}
                    </div>

                    <div className="grid sm:grid-cols-2 lg:grid-cols-4 gap-3 text-[11px]">
                      <div
                        className={`bg-[#061830] p-2.5 rounded-lg border ${
                          editingNumberField === "official"
                            ? "border-[#C5A059] ring-1 ring-[#C5A059]/50"
                            : "border-amber-500/25"
                        }`}
                      >
                        <div className="flex items-center justify-between gap-1.5">
                          <p className="text-[9px] font-bold uppercase text-amber-300">
                            Official Historical Cadet No.
                          </p>
                          <button
                            type="button"
                            onClick={() => {
                              setOfficialNumDraft(
                                inspectDetail.record.officialCadetNumber ||
                                  inspectDetail.record.cadetNumber ||
                                  ""
                              );
                              setProfileNumDraft(
                                inspectDetail.linkedCadetProfile?.currentProfileCadetNumber ||
                                  inspectDetail.record.linkedProfileCadetNumber ||
                                  inspectDetail.record.cadetNumber ||
                                  ""
                              );
                              setPrevProfileNumDraft(
                                inspectDetail.linkedCadetProfile?.previousProfileCadetNumber ||
                                  inspectDetail.record.previousProfileCadetNumber ||
                                  inspectDetail.numberHistory?.[0]?.previousProfileCadetNumber ||
                                  ""
                              );
                              setEditingNumberField("official");
                            }}
                            className="px-1.5 py-0.5 rounded bg-amber-500/15 hover:bg-amber-500/25 border border-amber-400/30 text-amber-200 text-[9px] font-bold flex items-center gap-1 cursor-pointer shrink-0"
                            title="Edit Official Historical Cadet No."
                          >
                            <Edit3 size={9} /> Edit
                          </button>
                        </div>
                        <p className="font-mono font-extrabold text-white mt-1">
                          {inspectDetail.record.officialCadetNumber || inspectDetail.record.cadetNumber}
                        </p>
                      </div>
                      <div
                        className={`bg-[#061830] p-2.5 rounded-lg border ${
                          editingNumberField === "current"
                            ? "border-[#C5A059] ring-1 ring-[#C5A059]/50"
                            : "border-emerald-500/25"
                        }`}
                      >
                        <div className="flex items-center justify-between gap-1.5">
                          <p className="text-[9px] font-bold uppercase text-emerald-300">
                            Current Profile Cadet No.
                          </p>
                          <button
                            type="button"
                            onClick={() => {
                              setOfficialNumDraft(
                                inspectDetail.record.officialCadetNumber ||
                                  inspectDetail.record.cadetNumber ||
                                  ""
                              );
                              setProfileNumDraft(
                                inspectDetail.linkedCadetProfile?.currentProfileCadetNumber ||
                                  inspectDetail.record.linkedProfileCadetNumber ||
                                  inspectDetail.record.cadetNumber ||
                                  ""
                              );
                              setPrevProfileNumDraft(
                                inspectDetail.linkedCadetProfile?.previousProfileCadetNumber ||
                                  inspectDetail.record.previousProfileCadetNumber ||
                                  inspectDetail.numberHistory?.[0]?.previousProfileCadetNumber ||
                                  ""
                              );
                              setEditingNumberField("current");
                            }}
                            className="px-1.5 py-0.5 rounded bg-emerald-500/15 hover:bg-emerald-500/25 border border-emerald-400/30 text-emerald-200 text-[9px] font-bold flex items-center gap-1 cursor-pointer shrink-0"
                            title="Edit Current Profile Cadet No."
                          >
                            <Edit3 size={9} /> Edit
                          </button>
                        </div>
                        <p className="font-mono font-extrabold text-white mt-1">
                          {inspectDetail.linkedCadetProfile?.currentProfileCadetNumber ||
                            inspectDetail.record.linkedProfileCadetNumber ||
                            inspectDetail.record.cadetNumber}
                        </p>
                      </div>
                      <div
                        className={`bg-[#061830] p-2.5 rounded-lg border ${
                          editingNumberField === "previous"
                            ? "border-[#C5A059] ring-1 ring-[#C5A059]/50"
                            : "border-white/10"
                        }`}
                      >
                        <div className="flex items-center justify-between gap-1.5">
                          <p className="text-[9px] font-bold uppercase text-slate-400">
                            Previous Profile Cadet No.
                          </p>
                          <button
                            type="button"
                            onClick={() => {
                              setOfficialNumDraft(
                                inspectDetail.record.officialCadetNumber ||
                                  inspectDetail.record.cadetNumber ||
                                  ""
                              );
                              setProfileNumDraft(
                                inspectDetail.linkedCadetProfile?.currentProfileCadetNumber ||
                                  inspectDetail.record.linkedProfileCadetNumber ||
                                  inspectDetail.record.cadetNumber ||
                                  ""
                              );
                              setPrevProfileNumDraft(
                                inspectDetail.linkedCadetProfile?.previousProfileCadetNumber ||
                                  inspectDetail.record.previousProfileCadetNumber ||
                                  inspectDetail.numberHistory?.[0]?.previousProfileCadetNumber ||
                                  ""
                              );
                              setEditingNumberField("previous");
                            }}
                            className="px-1.5 py-0.5 rounded bg-white/10 hover:bg-white/20 border border-white/15 text-slate-200 text-[9px] font-bold flex items-center gap-1 cursor-pointer shrink-0"
                            title="Edit Previous Profile Cadet No."
                          >
                            <Edit3 size={9} /> Edit
                          </button>
                        </div>
                        <p className="font-mono text-slate-200 mt-1">
                          {inspectDetail.linkedCadetProfile?.previousProfileCadetNumber ||
                            inspectDetail.record.previousProfileCadetNumber ||
                            inspectDetail.numberHistory?.[0]?.previousProfileCadetNumber ||
                            "None"}
                        </p>
                      </div>
                      <div className="bg-[#061830] p-2.5 rounded-lg border border-white/10">
                        <p className="text-[9px] font-bold uppercase text-slate-400">
                          Last Change Reason / Admin
                        </p>
                        <p className="text-slate-200 mt-1 truncate">
                          {inspectDetail.linkedCadetProfile?.cadetNumberChangeReason ||
                            inspectDetail.numberHistory?.[0]?.changeReason ||
                            "Original Record"}
                        </p>
                      </div>
                    </div>

                    {editingNumberField !== null && (
                      <form
                        onSubmit={handleAdminUpdateProfileNumber}
                        className="p-3 rounded-lg bg-[#061830] border border-[#C5A059]/40 space-y-2.5 text-[11px]"
                      >
                        <div className="flex items-center justify-between gap-2">
                          <span className="font-bold text-[#C5A059]">
                            Admin Dual-Number Editor
                          </span>
                          <button
                            type="button"
                            onClick={() => setEditingNumberField(null)}
                            className="text-slate-400 hover:text-white flex items-center gap-1 text-[10px] cursor-pointer"
                          >
                            <X size={12} /> Cancel
                          </button>
                        </div>
                        <div className="grid sm:grid-cols-3 gap-2.5">
                          <div>
                            <label className="block text-[10px] font-bold text-amber-300 mb-1">
                              Official Historical Cadet No. *
                            </label>
                            <input
                              type="text"
                              required
                              autoFocus={editingNumberField === "official"}
                              value={officialNumDraft}
                              onChange={(e) => setOfficialNumDraft(e.target.value)}
                              placeholder="e.g., 23154352"
                              className={`w-full px-3 py-2 rounded-lg bg-[#020B18] border text-white font-mono outline-none ${
                                editingNumberField === "official"
                                  ? "border-[#C5A059]"
                                  : "border-white/15 focus:border-[#C5A059]"
                              }`}
                            />
                          </div>
                          <div>
                            <label className="block text-[10px] font-bold text-emerald-300 mb-1">
                              Current Profile Cadet No. *
                            </label>
                            <input
                              type="text"
                              required
                              autoFocus={editingNumberField === "current"}
                              value={profileNumDraft}
                              onChange={(e) => setProfileNumDraft(e.target.value)}
                              placeholder="e.g., 25154352"
                              className={`w-full px-3 py-2 rounded-lg bg-[#020B18] border text-white font-mono outline-none ${
                                editingNumberField === "current"
                                  ? "border-[#C5A059]"
                                  : "border-white/15 focus:border-[#C5A059]"
                              }`}
                            />
                          </div>
                          <div>
                            <label className="block text-[10px] font-bold text-slate-300 mb-1">
                              Previous Profile Cadet No.
                            </label>
                            <input
                              type="text"
                              autoFocus={editingNumberField === "previous"}
                              value={prevProfileNumDraft}
                              onChange={(e) => setPrevProfileNumDraft(e.target.value)}
                              placeholder="Leave empty or enter previous no."
                              className={`w-full px-3 py-2 rounded-lg bg-[#020B18] border text-white font-mono outline-none ${
                                editingNumberField === "previous"
                                  ? "border-[#C5A059]"
                                  : "border-white/15 focus:border-[#C5A059]"
                              }`}
                            />
                          </div>
                        </div>
                        <div className="grid sm:grid-cols-12 gap-2.5 items-end">
                          <div className="sm:col-span-8">
                            <label className="block text-[10px] font-bold text-slate-300 mb-1">
                              Reason for Cadet Number Change *
                            </label>
                            <input
                              type="text"
                              required
                              value={profileNumReason}
                              onChange={(e) => setProfileNumReason(e.target.value)}
                              placeholder="e.g., Re-enrolled / corrected historical or profile number"
                              className="w-full px-3 py-2 rounded-lg bg-[#020B18] border border-white/15 text-white outline-none focus:border-[#C5A059]"
                            />
                          </div>
                          <div className="sm:col-span-4">
                            <button
                              type="submit"
                              disabled={updatingProfileNum}
                              className="w-full py-2 px-3 rounded-lg bg-[#C5A059] hover:bg-[#d4b068] text-[#002147] font-extrabold flex items-center justify-center gap-1.5 cursor-pointer disabled:opacity-50"
                            >
                              {updatingProfileNum && <Loader2 size={12} className="animate-spin" />}
                              <span>Save Changes</span>
                            </button>
                          </div>
                        </div>
                      </form>
                    )}

                    {inspectDetail.numberHistory && inspectDetail.numberHistory.length > 0 && (
                      <div className="space-y-1.5 pt-2 border-t border-white/10">
                        <p className="text-[10px] font-bold uppercase text-slate-400">
                          Cadet Number Change History ({inspectDetail.numberHistory.length})
                        </p>
                        <div className="space-y-1 max-h-32 overflow-y-auto text-[11px]">
                          {inspectDetail.numberHistory.map((nh) => (
                            <div
                              key={nh.id}
                              className="p-2 rounded bg-[#061830] border border-white/5 flex flex-wrap justify-between gap-2"
                            >
                              <span>
                                <strong className="font-mono text-[#C5A059]">
                                  {nh.previousProfileCadetNumber} → {nh.newProfileCadetNumber}
                                </strong>{" "}
                                · {nh.changeReason} (by {nh.changedBy})
                              </span>
                              <span className="font-mono text-slate-400">
                                {new Date(nh.changedAt).toLocaleString()}
                              </span>
                            </div>
                          ))}
                        </div>
                      </div>
                    )}

                    {inspectDetail.record.claimStatus === "CLAIMED" && (
                      <div className="pt-2 border-t border-rose-500/20 flex flex-wrap items-center justify-between gap-2">
                        {!confirmUnlink ? (
                          <>
                            <span className="text-[11px] text-slate-400">
                              Linked to UID{" "}
                              <strong className="font-mono text-slate-200">
                                {inspectDetail.record.claimedByPermanentUserId ||
                                  inspectDetail.record.claimedByUserId}
                              </strong>
                            </span>
                            <button
                              type="button"
                              onClick={() => setConfirmUnlink(true)}
                              className="px-3 py-1.5 rounded-lg bg-rose-600/20 hover:bg-rose-600/35 text-rose-200 border border-rose-500/40 text-[11px] font-bold flex items-center gap-1.5 cursor-pointer"
                            >
                              <Unlink size={12} /> Disconnect / Unlink Wrong Account
                            </button>
                          </>
                        ) : (
                          <div className="w-full flex flex-wrap items-center gap-2 text-[11px]">
                            <input
                              type="text"
                              value={unlinkReasonDraft}
                              onChange={(e) => setUnlinkReasonDraft(e.target.value)}
                              placeholder="Reason for disconnecting wrongly linked account..."
                              className="flex-1 min-w-[200px] px-3 py-1.5 rounded-lg bg-[#061830] border border-rose-500/40 text-white outline-none"
                            />
                            <button
                              type="button"
                              disabled={disconnectingClaim}
                              onClick={() => void handleDisconnectLinkedAccount()}
                              className="px-3 py-1.5 rounded-lg bg-rose-600 hover:bg-rose-700 text-white font-bold cursor-pointer disabled:opacity-50"
                            >
                              {disconnectingClaim ? "Disconnecting..." : "Confirm Disconnect"}
                            </button>
                            <button
                              type="button"
                              onClick={() => setConfirmUnlink(false)}
                              className="px-2.5 py-1.5 rounded-lg bg-white/10 text-slate-300 font-bold cursor-pointer"
                            >
                              Cancel
                            </button>
                          </div>
                        )}
                      </div>
                    )}

                    <div className="pt-2 border-t border-rose-500/20 flex flex-wrap items-center justify-between gap-2">
                      <span className="text-[11px] text-slate-400">
                        Lifecycle Deletion Actions (Coordinated Backend + Photo + Database Cleanup)
                      </span>
                      <div className="flex flex-wrap gap-2">
                        {inspectDetail.record.claimedByUserId && (
                          <button
                            type="button"
                            onClick={() =>
                              setDeletionTarget({
                                recordId: inspectDetail.record.internalRecordId,
                                initialMode: "DELETE_USER_ACCOUNT",
                                label: `${inspectDetail.record.fullName} (${inspectDetail.record.cadetNumber})`,
                              })
                            }
                            className="px-3 py-1.5 rounded-lg bg-amber-500/20 hover:bg-amber-500/30 text-amber-200 border border-amber-500/35 text-[11px] font-bold flex items-center gap-1.5 cursor-pointer"
                          >
                            <UserX size={12} /> Delete Linked User Account
                          </button>
                        )}
                        <button
                          type="button"
                          onClick={() =>
                            setDeletionTarget({
                              recordId: inspectDetail.record.internalRecordId,
                              initialMode: effectiveCanPermanentDelete
                                ? "PERMANENT_DELETE_RECORD"
                                : "DELETE_USER_ACCOUNT",
                              label: `${inspectDetail.record.fullName} (${inspectDetail.record.cadetNumber})`,
                            })
                          }
                          className="px-3 py-1.5 rounded-lg bg-rose-600/25 hover:bg-rose-600 text-rose-200 hover:text-white border border-rose-500/40 text-[11px] font-bold flex items-center gap-1.5 cursor-pointer"
                        >
                          <Trash2 size={12} /> Permanently Delete Record
                        </button>
                      </div>
                    </div>
                  </div>

                  {/* Per-Cadet Photograph Change History */}
                  {inspectDetail.photoHistory && inspectDetail.photoHistory.length > 0 && (
                    <div className="bg-[#020B18] p-4 rounded-xl border border-white/10 space-y-2.5">
                      <p className="font-bold text-[#C5A059] flex items-center gap-1.5">
                        <Camera size={14} /> Photograph Change Archive ({inspectDetail.photoHistory.length})
                      </p>
                      <div className="space-y-2 max-h-64 overflow-y-auto">
                        {inspectDetail.photoHistory.map((ph) => {
                          const isBusy = processingPhotoId === ph.id;
                          const isCurrent =
                            ph.photoUrl ===
                            (inspectDetail.record.currentPhotoUrl ||
                              inspectDetail.record.originalPhotoUrl ||
                              inspectDetail.record.profilePhotoUrl);
                          return (
                            <div
                              key={ph.id}
                              className="p-2.5 rounded-lg bg-[#061830] border border-white/10 flex flex-wrap items-center justify-between gap-2 text-[11px]"
                            >
                              <div className="flex items-center gap-2.5 min-w-0">
                                <CadetThumb
                                  photoUrl={ph.photoUrl}
                                  name={`v${ph.versionNumber}`}
                                  sizeClass="w-10 h-10 rounded-lg"
                                />
                                <div className="min-w-0">
                                  <p className="font-bold text-white flex flex-wrap items-center gap-1.5">
                                    <span>
                                      v{ph.versionNumber} · {ph.photoType}
                                    </span>
                                    <span
                                      className={`px-1.5 py-0.5 rounded border text-[9px] uppercase ${claimBadgeClass(
                                        ph.approvalStatus
                                      )}`}
                                    >
                                      {ph.approvalStatus}
                                    </span>
                                    {isCurrent && (
                                      <span className="px-1.5 py-0.5 rounded bg-emerald-500/20 text-emerald-300 text-[9px]">
                                        ACTIVE
                                      </span>
                                    )}
                                  </p>
                                  <p className="text-slate-400 font-mono truncate">
                                    {ph.uploadedByName || ph.uploadedBy} ·{" "}
                                    {new Date(ph.uploadedAt).toLocaleString()}
                                  </p>
                                </div>
                              </div>
                              <div className="flex items-center gap-1.5 shrink-0">
                                {ph.photoType !== "ORIGINAL" && ph.approvalStatus !== "APPROVED" && (
                                  <button
                                    type="button"
                                    disabled={isBusy}
                                    onClick={() => void handleReviewPhoto(ph.id, "approve")}
                                    className="px-2.5 py-1 rounded bg-emerald-600 text-white font-bold cursor-pointer disabled:opacity-50"
                                  >
                                    Approve
                                  </button>
                                )}
                                {ph.photoType !== "ORIGINAL" && ph.approvalStatus !== "REJECTED" && (
                                  <button
                                    type="button"
                                    disabled={isBusy}
                                    onClick={() => void handleReviewPhoto(ph.id, "reject")}
                                    className="px-2.5 py-1 rounded bg-rose-600/40 text-rose-200 font-bold cursor-pointer disabled:opacity-50"
                                  >
                                    Reject
                                  </button>
                                )}
                                {!isCurrent && ph.approvalStatus !== "REJECTED" && (
                                  <button
                                    type="button"
                                    disabled={isBusy}
                                    onClick={() => void handleReviewPhoto(ph.id, "restore")}
                                    className="px-2.5 py-1 rounded bg-[#C5A059] text-[#002147] font-bold cursor-pointer disabled:opacity-50"
                                  >
                                    Restore
                                  </button>
                                )}
                              </div>
                            </div>
                          );
                        })}
                      </div>
                    </div>
                  )}

                  {/* Main Details */}
                  <div className="grid sm:grid-cols-3 gap-3 bg-[#020B18] p-4 rounded-xl border border-white/10">
                    <div className="sm:col-span-3 flex flex-wrap items-center gap-4 pb-3 border-b border-white/10">
                      <CadetThumb
                        photoUrl={
                          inspectDetail.record.currentPhotoUrl ||
                          inspectDetail.record.originalPhotoUrl ||
                          inspectDetail.record.profilePhotoUrl
                        }
                        name={inspectDetail.record.fullName}
                        sizeClass="w-20 h-20 rounded-xl"
                      />
                      <div className="min-w-0 flex-1 space-y-1">
                        <p className="text-base font-extrabold text-white truncate">
                          {inspectDetail.record.fullName}
                        </p>
                        {(inspectDetail.record.alternativeName || inspectDetail.record.banglaName) && (
                          <p className="text-xs text-sky-300 truncate">
                            {[inspectDetail.record.alternativeName, inspectDetail.record.banglaName]
                              .filter(Boolean)
                              .join(" · ")}
                          </p>
                        )}
                        <p className="text-[11px] font-mono text-[#C5A059]">
                          {inspectDetail.record.batch || "No Batch"} ·{" "}
                          {inspectDetail.record.rank || "Rank Not Provided"} ·{" "}
                          {inspectDetail.record.currentOrFormerStatus || "Status Not Provided"}
                        </p>
                      </div>
                    </div>
                    <div>
                      <p className="text-[10px] text-slate-500 uppercase">Full Name</p>
                      <p className="font-bold text-white">{inspectDetail.record.fullName}</p>
                    </div>
                    <div>
                      <p className="text-[10px] text-slate-500 uppercase">Cadet / Ex-Cadet No.</p>
                      <p className="font-mono text-[#C5A059] font-bold">
                        {inspectDetail.record.cadetNumber}{" "}
                        {inspectDetail.record.exCadetNumber
                          ? `(Ex: ${inspectDetail.record.exCadetNumber})`
                          : ""}
                      </p>
                    </div>
                    <div>
                      <p className="text-[10px] text-slate-500 uppercase">Claim Status &amp; User</p>
                      <p className="font-bold text-white">
                        {inspectDetail.record.claimStatus}{" "}
                        {inspectDetail.record.claimedByPermanentUserId
                          ? `(${inspectDetail.record.claimedByPermanentUserId})`
                          : ""}
                      </p>
                    </div>
                    <div>
                      <p className="text-[10px] text-slate-500 uppercase">Father&apos;s Name</p>
                      <p>{inspectDetail.record.fatherName || NOT_PROVIDED_BADGE}</p>
                    </div>
                    <div>
                      <p className="text-[10px] text-slate-500 uppercase">Mother&apos;s Name</p>
                      <p>{inspectDetail.record.motherName || NOT_PROVIDED_BADGE}</p>
                    </div>
                    <div>
                      <p className="text-[10px] text-slate-500 uppercase">DOB / Gender / Blood</p>
                      <p>
                        {[
                          inspectDetail.record.dateOfBirth || "No DOB",
                          inspectDetail.record.gender || "No Gender",
                          inspectDetail.record.bloodGroup || "No Blood",
                        ].join(" · ")}
                      </p>
                    </div>
                    <div>
                      <p className="text-[10px] text-slate-500 uppercase">Mobile &amp; Guardian</p>
                      <p className="font-mono">
                        {inspectDetail.record.mobileNumber || "Not Provided"} /{" "}
                        {inspectDetail.record.guardianContact || "Not Provided"}
                      </p>
                    </div>
                    <div>
                      <p className="text-[10px] text-slate-500 uppercase">Historical Email</p>
                      <p className="font-mono">
                        {inspectDetail.record.emailAddress || NOT_PROVIDED_BADGE}
                      </p>
                    </div>
                    <div>
                      <p className="text-[10px] text-slate-500 uppercase">Institution &amp; Dept</p>
                      <p>
                        {inspectDetail.record.institution || "Not Provided"}{" "}
                        {inspectDetail.record.departmentOrGroup
                          ? `(${inspectDetail.record.departmentOrGroup})`
                          : ""}
                      </p>
                    </div>
                    <div className="sm:col-span-3">
                      <p className="text-[10px] text-slate-500 uppercase">Full Address</p>
                      <p>{inspectDetail.record.fullAddress || NOT_PROVIDED_BADGE}</p>
                    </div>
                    <div className="sm:col-span-3">
                      <p className="text-[10px] text-slate-500 uppercase">
                        Certificates / Notes / Service Records
                      </p>
                      <p className="text-slate-200">
                        {[
                          inspectDetail.record.certificateInfo,
                          inspectDetail.record.servicePeriod,
                          inspectDetail.record.additionalNotes,
                        ]
                          .filter(Boolean)
                          .join(" | ") || NOT_PROVIDED_BADGE}
                      </p>
                    </div>
                  </div>

                  {/* Original Raw Provenance Fields */}
                  <div className="bg-[#020B18] p-4 rounded-xl border border-white/10 space-y-2">
                    <p className="font-bold text-[#C5A059] flex items-center gap-1.5">
                      <FileText size={14} /> Original Imported Provenance (
                      {inspectDetail.record.dataSource} · {inspectDetail.record.importBatchId})
                    </p>
                    <div className="grid sm:grid-cols-2 gap-2 text-[11px]">
                      {Object.entries(inspectDetail.record.rawImportedFields || {}).map(([k, v]) => (
                        <div key={k} className="bg-[#061830] p-2 rounded border border-white/5">
                          <span className="text-slate-400 font-mono">{k}:</span>{" "}
                          <span className="text-slate-200 break-all">{v}</span>
                        </div>
                      ))}
                    </div>
                  </div>

                  {/* Audit Trail */}
                  <div className="bg-[#020B18] p-4 rounded-xl border border-white/10 space-y-2">
                    <p className="font-bold text-white flex items-center gap-1.5">
                      <History size={14} className="text-[#C5A059]" /> Record Provenance History
                    </p>
                    <div className="space-y-1.5 max-h-48 overflow-y-auto">
                      {inspectDetail.history.map((h) => (
                        <div
                          key={h.id}
                          className="p-2 rounded bg-[#061830] border border-white/5 flex flex-wrap justify-between gap-2 text-[11px]"
                        >
                          <span>
                            <strong className="text-[#C5A059]">{h.action}</strong> — {h.details} (by{" "}
                            {h.actorName})
                          </span>
                          <span className="text-slate-500 font-mono">
                            {new Date(h.timestamp).toLocaleString()}
                          </span>
                        </div>
                      ))}
                    </div>
                  </div>
                </>
              )}
            </div>
          </div>
        </div>
      )}

      {/* ADD / EDIT CENTRAL CADET RECORD MODAL */}
      {showRecordModal && (
        <div className="fixed inset-0 z-[90] bg-black/75 backdrop-blur-xs flex items-center justify-center p-4">
          <form
            onSubmit={handleSaveRecord}
            className="bg-[#061830] border border-white/15 rounded-2xl max-w-3xl w-full max-h-[90vh] flex flex-col overflow-hidden shadow-2xl"
          >
            <div className="px-6 py-4 bg-[#020B18] border-b border-white/10 flex items-center justify-between">
              <h3 className="text-sm font-extrabold text-white">
                {editingRecord
                  ? `Edit Central Record — ${editingRecord.cadetNumber}`
                  : "Add Central Cadet Record"}
              </h3>
              <button
                type="button"
                onClick={() => setShowRecordModal(false)}
                className="p-1.5 rounded-lg text-slate-400 hover:text-white cursor-pointer"
              >
                <X size={18} />
              </button>
            </div>
            <div className="p-6 overflow-y-auto grid sm:grid-cols-2 lg:grid-cols-3 gap-3 text-xs">
              {[
                { key: "cadetNumber", label: "Cadet Number *", required: true },
                { key: "exCadetNumber", label: "Ex-Cadet Number" },
                { key: "fullName", label: "Full Name *", required: true },
                { key: "alternativeName", label: "Alternative Name" },
                { key: "banglaName", label: "Bangla Name" },
                { key: "batch", label: "Batch" },
                { key: "wing", label: "BNCC Wing" },
                { key: "rank", label: "Rank" },
                { key: "currentOrFormerStatus", label: "Current / Former Status" },
                { key: "fatherName", label: "Father's Name" },
                { key: "motherName", label: "Mother's Name" },
                { key: "gender", label: "Gender" },
                { key: "dateOfBirth", label: "Date of Birth" },
                { key: "bloodGroup", label: "Blood Group" },
                { key: "mobileNumber", label: "Mobile Number" },
                { key: "guardianContact", label: "Guardian Contact" },
                { key: "emailAddress", label: "Email Address" },
                { key: "institution", label: "Institution" },
                { key: "departmentOrGroup", label: "Department / Group" },
                { key: "district", label: "District" },
                { key: "fullAddress", label: "Full Address" },
                { key: "certificateInfo", label: "Certificate Info" },
                { key: "profilePhotoUrl", label: "Profile Photo URL" },
                { key: "additionalNotes", label: "Additional Notes" },
              ].map((field) => {
                const isLockedHistoricalId = Boolean(editingRecord && field.key === "cadetNumber");
                return (
                  <div key={field.key}>
                    <label className="block text-[11px] font-bold text-slate-300 mb-1">
                      {field.label}
                      {isLockedHistoricalId && (
                        <span className="ml-1.5 text-[9px] text-amber-300 font-mono">
                          [READ ONLY HISTORICAL]
                        </span>
                      )}
                    </label>
                    <input
                      type="text"
                      required={field.required}
                      disabled={isLockedHistoricalId}
                      value={recordForm[field.key] || ""}
                      onChange={(e) =>
                        setRecordForm((prev) => ({ ...prev, [field.key]: e.target.value }))
                      }
                      className={`w-full px-3 py-2 rounded-xl bg-[#020B18] border border-white/15 text-white outline-none focus:border-[#C5A059] ${
                        isLockedHistoricalId ? "opacity-60 cursor-not-allowed" : ""
                      }`}
                    />
                  </div>
                );
              })}
              {editingRecord && (
                <div className="sm:col-span-2 lg:col-span-3">
                  <label className="block text-[11px] font-bold text-[#C5A059] mb-1">
                    Edit Reason (Logged in Audit History)
                  </label>
                  <input
                    type="text"
                    value={recordForm.editReason || ""}
                    onChange={(e) =>
                      setRecordForm((prev) => ({ ...prev, editReason: e.target.value }))
                    }
                    placeholder="Reason for admin correction..."
                    className="w-full px-3 py-2 rounded-xl bg-[#020B18] border border-[#C5A059]/30 text-white outline-none focus:border-[#C5A059]"
                  />
                </div>
              )}
            </div>
            <div className="px-6 py-4 bg-[#020B18] border-t border-white/10 flex justify-end gap-2">
              <button
                type="button"
                onClick={() => setShowRecordModal(false)}
                className="px-4 py-2 rounded-xl bg-white/5 text-slate-300 text-xs font-bold cursor-pointer"
              >
                Cancel
              </button>
              <button
                type="submit"
                disabled={savingRecord}
                className="px-5 py-2 rounded-xl bg-[#C5A059] text-[#002147] text-xs font-extrabold flex items-center gap-1.5 cursor-pointer disabled:opacity-50"
              >
                {savingRecord && <Loader2 size={14} className="animate-spin" />}
                <span>{editingRecord ? "Save Changes" : "Add Cadet Record"}</span>
              </button>
            </div>
          </form>
        </div>
      )}

      <RecordDeletionModal
        open={Boolean(deletionTarget)}
        targetType="central_record"
        targetId={deletionTarget?.recordId || ""}
        initialMode={deletionTarget?.initialMode || "DELETE_USER_ACCOUNT"}
        canPermanentDelete={effectiveCanPermanentDelete}
        targetLabel={deletionTarget?.label}
        onClose={() => setDeletionTarget(null)}
        onDeleted={async (res) => {
          setInspectingId(null);
          setDeletionTarget(null);
          await loadAllData();
          const baseMsg =
            res.operation === "PERMANENT_DELETE_RECORD"
              ? `Permanently deleted complete Cadet record (Ref: ${res.deletionRefId}).`
              : `Deleted user account cleanly while preserving historical Cadet record (Ref: ${res.deletionRefId}).`;
          onNotify?.(
            res.firestoreSyncWarning ? "error" : "success",
            res.firestoreSyncWarning ? `${baseMsg} Warning: ${res.firestoreSyncWarning}` : baseMsg
          );
        }}
      />

      <CadetPhotoExcelModal
        open={showPhotoExcelModal}
        onClose={() => setShowPhotoExcelModal(false)}
        centralCadets={records}
        showNotification={(msg, type) =>
          onNotifyRef.current?.(type === "error" ? "error" : "success", msg)
        }
        onCompleted={async () => {
          await loadAllData();
        }}
      />
    </div>
  );
};
