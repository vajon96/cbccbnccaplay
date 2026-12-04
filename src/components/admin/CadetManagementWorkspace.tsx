import React, { useEffect, useMemo, useState } from "react";
import { Link } from "react-router-dom";
import {
  ShieldCheck,
  Search,
  UserCheck,
  Award,
  Users,
  Calendar,
  FileText,
  CheckCircle2,
  XCircle,
  Loader2,
  ExternalLink,
  SlidersHorizontal,
  History,
  Upload,
  Plus,
  Medal,
  AlertTriangle,
  ArrowRight,
  Check,
  RefreshCw,
  Camera,
  CreditCard,
  Trash2,
  UserX,
  Edit3,
  X,
} from "lucide-react";
import {
  AdminAuditLogRecord,
  CadetDocumentCategory,
  CadetLifecycleStatus,
  CadetOrgConfig,
  CadetProfileRecord,
  DEFAULT_CADET_ORG_CONFIG,
  DynamicProfileBundle,
  UserAccountRecord,
} from "../../types/cadetProfile";
import type { DeletionOperationMode } from "../../types/centralCadet";
import {
  addCadetAchievement,
  addCadetCertificate,
  addCadetTraining,
  adminUpdateCadetProfileNumber,
  CadetNumberConflictInfo,
  designateUserAsCadet,
  getCadetAdminAuditLogs,
  getCadetOrgConfig,
  getDynamicProfileBundle,
  inspectCadetNumberConflict,
  listRegisteredUsersAndCadets,
  promoteOrAppointCadet,
  recordCadetAttendance,
  reviewCadetDocument,
  reviewProfileUpdateRequest,
  saveCadetOrgConfig,
  updateCadetLifecycleStatus,
  uploadCadetDocument,
  verifyCadetCertificate,
} from "../../services/cadetSystemService";
import { resolveMediaUrl } from "../../lib/api";
import { getSession } from "../../lib/auth";
import { RecordDeletionModal } from "./RecordDeletionModal";
import { IdentityCorrectionTab } from "./IdentityCorrectionTab";

interface CadetManagementWorkspaceProps {
  onNotify?: (type: "success" | "error", text: string) => void;
  canPermanentDelete?: boolean;
  currentActorUid?: string;
}

type WorkspaceSubTab = "designate" | "directory" | "id-correction" | "org-config" | "audit";
type DetailActionTab =
  | "lifecycle"
  | "promote"
  | "training"
  | "attendance"
  | "achievements"
  | "documents";

const CADET_STATUS_OPTIONS: CadetLifecycleStatus[] = [
  "Active Cadet",
  "Pending Cadet Verification",
  "Ex-Cadet",
  "Suspended",
  "Inactive",
];

const DOC_CATEGORIES: CadetDocumentCategory[] = [
  "Cadet ID Documents",
  "Enrollment Documents",
  "Certificates",
  "Training Records",
  "Approval Letters",
  "Release or Discharge Documents",
  "Other Institutional Documents",
];

function statusBadgeClass(status: string) {
  switch (status) {
    case "Active Cadet":
      return "bg-emerald-500/20 text-emerald-300 border-emerald-500/40";
    case "Ex-Cadet":
      return "bg-indigo-500/20 text-indigo-300 border-indigo-500/40";
    case "Pending Cadet Verification":
      return "bg-amber-500/20 text-amber-300 border-amber-500/40";
    case "Suspended":
      return "bg-rose-500/20 text-rose-300 border-rose-500/40";
    case "Inactive":
      return "bg-slate-500/20 text-slate-300 border-slate-500/40";
    default:
      return "bg-sky-500/20 text-sky-300 border-sky-500/40";
  }
}

export const CadetManagementWorkspace: React.FC<CadetManagementWorkspaceProps> = ({
  onNotify,
  canPermanentDelete,
  currentActorUid,
}) => {
  const sess = getSession();
  const effectiveActorUid = currentActorUid || sess?.uid || sess?.id || "";
  const effectiveCanPermanentDelete =
    typeof canPermanentDelete === "boolean"
      ? canPermanentDelete
      : sess?.role === "super_admin" || Boolean(sess?.permissions?.canDelete);

  const [subTab, setSubTab] = useState<WorkspaceSubTab>("designate");
  const [loading, setLoading] = useState(true);
  const [users, setUsers] = useState<UserAccountRecord[]>([]);
  const [cadets, setCadets] = useState<CadetProfileRecord[]>([]);
  const [orgConfig, setOrgConfig] = useState<CadetOrgConfig>(DEFAULT_CADET_ORG_CONFIG);
  const [auditLogs, setAuditLogs] = useState<AdminAuditLogRecord[]>([]);
  const [deletionTarget, setDeletionTarget] = useState<{
    userId: string;
    initialMode: DeletionOperationMode;
    label: string;
  } | null>(null);

  // Sub-tab 1: Manage Cadet Designation state
  const [userSearch, setUserSearch] = useState("");
  const [onlyNonCadets, setOnlyNonCadets] = useState(false);
  const [selectedUser, setSelectedUser] = useState<UserAccountRecord | null>(null);
  const [markingAsCadet, setMarkingAsCadet] = useState(false);
  const [verifyStep, setVerifyStep] = useState(false);
  const [cadetNumberStatus, setCadetNumberStatus] = useState<
    "idle" | "checking" | "available" | "taken"
  >("idle");
  const [cadetNumberConflict, setCadetNumberConflict] = useState<CadetNumberConflictInfo | null>(null);
  const [allowDuplicateOverride, setAllowDuplicateOverride] = useState(false);
  const [transferFromExisting, setTransferFromExisting] = useState(true);
  const [designating, setDesignating] = useState(false);

  const [desigForm, setDesigForm] = useState({
    cadetNumber: "",
    wing: DEFAULT_CADET_ORG_CONFIG.wings[0] || "Army",
    regiment: DEFAULT_CADET_ORG_CONFIG.regiments[0] || "",
    battalion: DEFAULT_CADET_ORG_CONFIG.battalions[0] || "",
    company: DEFAULT_CADET_ORG_CONFIG.companies[0] || "",
    institution: DEFAULT_CADET_ORG_CONFIG.institutions[0] || "",
    platoon: DEFAULT_CADET_ORG_CONFIG.platoons[0] || "",
    joiningDate: new Date().toISOString().slice(0, 10),
    initialRank: DEFAULT_CADET_ORG_CONFIG.ranks[0] || "Cadet",
    currentAppointment: DEFAULT_CADET_ORG_CONFIG.appointments[0] || "General Cadet",
    cadetStatus: "Active Cadet" as CadetLifecycleStatus,
    publicPhotoApproved: true,
    previousUnitInfo: "",
  });

  // Sub-tab 2: Directory & Filters
  const [dirSearch, setDirSearch] = useState("");
  const [filterWing, setFilterWing] = useState("");
  const [filterRegiment, setFilterRegiment] = useState("");
  const [filterBattalion, setFilterBattalion] = useState("");
  const [filterCompany, setFilterCompany] = useState("");
  const [filterInstitution, setFilterInstitution] = useState("");
  const [filterRank, setFilterRank] = useState("");
  const [filterStatus, setFilterStatus] = useState("");

  // Selected Cadet Management Modal/Drawer
  const [activeBundle, setActiveBundle] = useState<DynamicProfileBundle | null>(null);
  const [loadingBundle, setLoadingBundle] = useState(false);
  const [detailTab, setDetailTab] = useState<DetailActionTab>("lifecycle");
  const [actionBusy, setActionBusy] = useState(false);

  // Detail action forms
  const [statusForm, setStatusForm] = useState<{
    cadetStatus: CadetLifecycleStatus;
    endDate: string;
    reason: string;
  }>({ cadetStatus: "Active Cadet", endDate: "", reason: "" });

  const [numberForm, setNumberForm] = useState({
    officialCadetNumber: "",
    currentProfileCadetNumber: "",
    previousProfileCadetNumber: "",
    changeReason: "",
    editingField: null as null | "all" | "official" | "current" | "previous",
  });

  const [promoteForm, setPromoteForm] = useState({
    rank: "",
    appointmentTitle: "",
    promotionDate: new Date().toISOString().slice(0, 10),
    approvalNotes: "",
  });

  const [trainingForm, setTrainingForm] = useState({
    category: "Battalion Training Camp" as const,
    title: "",
    location: "",
    startDate: new Date().toISOString().slice(0, 10),
    endDate: "",
    remarks: "",
  });

  const [certForm, setCertForm] = useState({
    certificateName: "",
    certificateNumber: "",
    issuingAuthority: "BNCC Regiment Headquarters",
    issueDate: new Date().toISOString().slice(0, 10),
    verificationStatus: "Verified" as "Verified" | "Pending",
  });

  const [attendanceForm, setAttendanceForm] = useState({
    eventType: "Weekly Parade",
    eventTitle: "Weekly Drill & Parade",
    date: new Date().toISOString().slice(0, 10),
    status: "Present" as "Present" | "Late" | "Excused" | "Absent",
    remarks: "",
  });

  const [achievementForm, setAchievementForm] = useState({
    category: "Award" as const,
    title: "",
    awardedBy: "Cox's Bazar City College BNCC Platoon",
    date: new Date().toISOString().slice(0, 10),
    description: "",
  });

  const [docForm, setDocForm] = useState({
    documentType: "Approval Letters" as CadetDocumentCategory,
    title: "",
    fileName: "",
    mimeType: "",
    sizeBytes: 0,
    fileUrl: "",
  });

  // Sub-tab 3: Org Config editor state
  const [orgDraft, setOrgDraft] = useState({
    wings: "",
    regiments: "",
    battalions: "",
    companies: "",
    institutions: "",
    platoons: "",
    ranks: "",
    appointments: "",
  });
  const [savingOrg, setSavingOrg] = useState(false);

  const notify = (type: "success" | "error", text: string) => {
    onNotify?.(type, text);
  };

  const loadAllData = async () => {
    setLoading(true);
    try {
      const [directory, config, logs] = await Promise.all([
        listRegisteredUsersAndCadets(),
        getCadetOrgConfig(),
        getCadetAdminAuditLogs().catch(() => []),
      ]);
      setUsers(directory.users);
      setCadets(directory.cadetProfiles);
      setOrgConfig(config);
      setAuditLogs(logs);
      setOrgDraft({
        wings: config.wings.join("\n"),
        regiments: config.regiments.join("\n"),
        battalions: config.battalions.join("\n"),
        companies: config.companies.join("\n"),
        institutions: config.institutions.join("\n"),
        platoons: config.platoons.join("\n"),
        ranks: config.ranks.join("\n"),
        appointments: config.appointments.join("\n"),
      });
      setDesigForm((prev) => ({
        ...prev,
        wing: prev.wing || config.wings[0] || "Army",
        regiment: prev.regiment || config.regiments[0] || "",
        battalion: prev.battalion || config.battalions[0] || "",
        company: prev.company || config.companies[0] || "",
        institution: prev.institution || config.institutions[0] || "",
        platoon: prev.platoon || config.platoons[0] || "",
        initialRank: prev.initialRank || config.ranks[0] || "Cadet",
        currentAppointment: prev.currentAppointment || config.appointments[0] || "General Cadet",
      }));
    } catch (err: any) {
      notify("error", err?.message || "Failed to load Cadet Management data.");
    } finally {
      setLoading(false);
    }
  };

  useEffect(() => {
    void loadAllData();
  }, []);

  const filteredUsers = useMemo(() => {
    const q = userSearch.trim().toLowerCase();
    return users.filter((u) => {
      if (onlyNonCadets && u.cadetProfileId) return false;
      if (!q) return true;
      return (
        String(u.displayName || "").toLowerCase().includes(q) ||
        String(u.email || "").toLowerCase().includes(q) ||
        String(u.permanentUserId || "").toLowerCase().includes(q) ||
        String(u.uid || "").toLowerCase().includes(q) ||
        String(u.cadetNumber || "").toLowerCase().includes(q) ||
        String(u.registrationNumber || "").toLowerCase().includes(q)
      );
    });
  }, [users, userSearch, onlyNonCadets]);

  const filteredCadets = useMemo(() => {
    const q = dirSearch.trim().toLowerCase();
    return cadets.filter((c) => {
      if (filterWing && c.wing !== filterWing) return false;
      if (filterRegiment && c.regiment !== filterRegiment) return false;
      if (filterBattalion && c.battalion !== filterBattalion) return false;
      if (filterCompany && c.company !== filterCompany) return false;
      if (filterInstitution && c.institution !== filterInstitution) return false;
      if (filterRank && c.currentRank !== filterRank) return false;
      if (filterStatus && c.cadetStatus !== filterStatus) return false;
      if (!q) return true;
      return (
        String(c.fullNameEnglish || "").toLowerCase().includes(q) ||
        String(c.fullNameBangla || "").toLowerCase().includes(q) ||
        String(c.cadetNumber || "").toLowerCase().includes(q) ||
        String(c.currentProfileCadetNumber || "").toLowerCase().includes(q) ||
        String(c.officialCadetNumber || "").toLowerCase().includes(q) ||
        String(c.permanentUserId || "").toLowerCase().includes(q) ||
        String(c.publicVerificationId || "").toLowerCase().includes(q)
      );
    });
  }, [
    cadets,
    dirSearch,
    filterWing,
    filterRegiment,
    filterBattalion,
    filterCompany,
    filterInstitution,
    filterRank,
    filterStatus,
  ]);

  const handleSelectUser = (u: UserAccountRecord) => {
    setSelectedUser(u);
    setMarkingAsCadet(false);
    setVerifyStep(false);
    setCadetNumberStatus("idle");
    setCadetNumberConflict(null);
    setAllowDuplicateOverride(false);
  };

  const checkCadetNumber = async (num: string) => {
    const clean = num.trim();
    if (!clean) {
      setCadetNumberStatus("idle");
      setCadetNumberConflict(null);
      setAllowDuplicateOverride(false);
      return;
    }
    setCadetNumberStatus("checking");
    const info = await inspectCadetNumberConflict(clean, selectedUser?.uid);
    setCadetNumberConflict(info);
    setCadetNumberStatus(info.available ? "available" : "taken");
  };

  const handleConfirmDesignation = async () => {
    if (!selectedUser) return;
    if (!desigForm.cadetNumber.trim()) {
      notify("error", "Official Cadet Number is required.");
      return;
    }
    setDesignating(true);
    try {
      const info = await inspectCadetNumberConflict(desigForm.cadetNumber, selectedUser.uid);
      setCadetNumberConflict(info);
      if (!info.available && !allowDuplicateOverride) {
        setCadetNumberStatus("taken");
        notify(
          "error",
          `Cadet Number "${desigForm.cadetNumber}" is already assigned${
            info.conflictName ? ` to ${info.conflictName}` : ""
          }. Enable Admin Override to assign it anyway.`
        );
        setDesignating(false);
        return;
      }

      const created = await designateUserAsCadet({
        userId: selectedUser.uid,
        permanentUserId: selectedUser.permanentUserId,
        fullNameEnglish: selectedUser.displayName,
        email: selectedUser.email,
        photoUrl: selectedUser.photoURL,
        applicantId: selectedUser.applicantId,
        cadetNumber: desigForm.cadetNumber.trim().toUpperCase(),
        wing: desigForm.wing,
        regiment: desigForm.regiment,
        battalion: desigForm.battalion,
        company: desigForm.company,
        institution: desigForm.institution,
        platoon: desigForm.platoon,
        joiningDate: desigForm.joiningDate,
        initialRank: desigForm.initialRank,
        currentAppointment: desigForm.currentAppointment,
        cadetStatus: desigForm.cadetStatus,
        publicPhotoApproved: desigForm.publicPhotoApproved,
        previousUnitInfo: desigForm.previousUnitInfo,
        forceAssign: !info.available && allowDuplicateOverride,
        transferFromExisting: !info.available && allowDuplicateOverride && transferFromExisting,
      });

      notify(
        "success",
        `${created.fullNameEnglish} officially designated as ${created.cadetStatus} (${created.cadetNumber}).`
      );
      setMarkingAsCadet(false);
      setVerifyStep(false);
      setAllowDuplicateOverride(false);
      setCadetNumberConflict(null);
      setDesigForm((p) => ({ ...p, cadetNumber: "", previousUnitInfo: "" }));
      await loadAllData();
      setSelectedUser((prev) =>
        prev
          ? {
              ...prev,
              cadetProfileId: created.id || prev.uid,
              cadetNumber: created.cadetNumber,
              cadetStatus: created.cadetStatus,
            }
          : null
      );
    } catch (err: any) {
      notify("error", err?.message || "Failed to confirm Cadet designation.");
    } finally {
      setDesignating(false);
    }
  };

  const openCadetDetail = async (userId: string) => {
    setLoadingBundle(true);
    setSubTab("directory");
    try {
      const bundle = await getDynamicProfileBundle(userId);
      setActiveBundle(bundle);
      if (bundle?.cadetProfile) {
        setStatusForm({
          cadetStatus: bundle.cadetProfile.cadetStatus,
          endDate: bundle.cadetProfile.endDate || "",
          reason: bundle.cadetProfile.revocationReason || "",
        });
        setNumberForm({
          officialCadetNumber:
            bundle.cadetProfile.officialCadetNumber ||
            bundle.cadetProfile.cadetNumber ||
            "",
          currentProfileCadetNumber:
            bundle.cadetProfile.currentProfileCadetNumber ||
            bundle.cadetProfile.cadetNumber ||
            "",
          previousProfileCadetNumber:
            bundle.cadetProfile.previousProfileCadetNumber || "",
          changeReason: "",
          editingField: null,
        });
        setPromoteForm({
          rank: bundle.cadetProfile.currentRank || orgConfig.ranks[0] || "Cadet",
          appointmentTitle:
            bundle.cadetProfile.currentAppointment || orgConfig.appointments[0] || "",
          promotionDate: new Date().toISOString().slice(0, 10),
          approvalNotes: "",
        });
      }
    } catch (err: any) {
      notify("error", err?.message || "Could not load cadet profile bundle.");
    } finally {
      setLoadingBundle(false);
    }
  };

  const refreshActiveBundle = async () => {
    if (!activeBundle?.user.uid) return;
    await Promise.all([openCadetDetail(activeBundle.user.uid), loadAllData()]);
  };

  const handleUpdateLifecycleStatus = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!activeBundle?.cadetProfile) return;
    setActionBusy(true);
    try {
      await updateCadetLifecycleStatus(
        activeBundle.user.uid,
        statusForm.cadetStatus,
        statusForm.reason,
        statusForm.endDate
      );
      notify("success", `Cadet status updated to ${statusForm.cadetStatus}. Historical records preserved.`);
      await refreshActiveBundle();
    } catch (err: any) {
      notify("error", err?.message || "Status update failed.");
    } finally {
      setActionBusy(false);
    }
  };

  const handleUpdateCadetProfileNumber = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!activeBundle?.cadetProfile) return;
    setActionBusy(true);
    try {
      const res = await adminUpdateCadetProfileNumber({
        userId: activeBundle.user.uid,
        officialCadetNumber: numberForm.officialCadetNumber.trim(),
        currentProfileCadetNumber: numberForm.currentProfileCadetNumber.trim(),
        previousProfileCadetNumber: numberForm.previousProfileCadetNumber.trim(),
        changeReason: numberForm.changeReason.trim(),
      });
      notify(
        "success",
        `Cadet Numbers updated: Official (${res.cadetProfile.officialCadetNumber}) · Current Profile (${res.cadetProfile.currentProfileCadetNumber}) · Previous (${res.cadetProfile.previousProfileCadetNumber || "None"}).`
      );
      setNumberForm((prev) => ({ ...prev, changeReason: "", editingField: null }));
      await refreshActiveBundle();
    } catch (err: any) {
      notify("error", err?.message || "Cadet Number update failed.");
    } finally {
      setActionBusy(false);
    }
  };

  const handlePromoteCadet = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!activeBundle?.cadetProfile) return;
    setActionBusy(true);
    try {
      await promoteOrAppointCadet(activeBundle.user.uid, promoteForm);
      notify("success", `Updated rank to ${promoteForm.rank}. Previous rank history preserved.`);
      setPromoteForm((p) => ({ ...p, approvalNotes: "" }));
      await refreshActiveBundle();
    } catch (err: any) {
      notify("error", err?.message || "Rank update failed.");
    } finally {
      setActionBusy(false);
    }
  };

  const handleAddTraining = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!activeBundle?.cadetProfile || !trainingForm.title.trim()) return;
    setActionBusy(true);
    try {
      await addCadetTraining(activeBundle.user.uid, {
        ...trainingForm,
        verificationStatus: "Verified",
      });
      notify("success", "Verified training record added.");
      setTrainingForm((p) => ({ ...p, title: "", location: "", remarks: "" }));
      await refreshActiveBundle();
    } catch (err: any) {
      notify("error", err?.message || "Failed to add training.");
    } finally {
      setActionBusy(false);
    }
  };

  const handleAddCertificate = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!activeBundle?.cadetProfile || !certForm.certificateName.trim()) return;
    setActionBusy(true);
    try {
      await addCadetCertificate(activeBundle.user.uid, certForm);
      notify("success", "Certificate added.");
      setCertForm((p) => ({ ...p, certificateName: "", certificateNumber: "" }));
      await refreshActiveBundle();
    } catch (err: any) {
      notify("error", err?.message || "Failed to add certificate.");
    } finally {
      setActionBusy(false);
    }
  };

  const handleRecordAttendance = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!activeBundle?.cadetProfile) return;
    setActionBusy(true);
    try {
      await recordCadetAttendance(activeBundle.user.uid, attendanceForm);
      notify("success", `Attendance (${attendanceForm.status}) recorded.`);
      setAttendanceForm((p) => ({ ...p, remarks: "" }));
      await refreshActiveBundle();
    } catch (err: any) {
      notify("error", err?.message || "Failed to record attendance.");
    } finally {
      setActionBusy(false);
    }
  };

  const handleAddAchievement = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!activeBundle?.cadetProfile || !achievementForm.title.trim()) return;
    setActionBusy(true);
    try {
      await addCadetAchievement(activeBundle.user.uid, {
        ...achievementForm,
        verified: true,
      });
      notify("success", "Achievement added to cadet record.");
      setAchievementForm((p) => ({ ...p, title: "", description: "" }));
      await refreshActiveBundle();
    } catch (err: any) {
      notify("error", err?.message || "Failed to add achievement.");
    } finally {
      setActionBusy(false);
    }
  };

  const handleAdminDocPick = (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (!file) return;
    if (!["application/pdf", "image/jpeg", "image/png", "image/webp"].includes(file.type)) {
      notify("error", "Only PDF, JPG, PNG, and WEBP files are accepted.");
      return;
    }
    if (file.size > 350 * 1024) {
      notify("error", "File size must be 350 KB or smaller.");
      return;
    }
    const reader = new FileReader();
    reader.onload = () => {
      if (typeof reader.result === "string") {
        setDocForm((p) => ({
          ...p,
          fileName: file.name,
          mimeType: file.type,
          sizeBytes: file.size,
          fileUrl: reader.result as string,
          title: p.title || file.name.replace(/\.[^.]+$/, ""),
        }));
      }
    };
    reader.readAsDataURL(file);
  };

  const handleAdminUploadDoc = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!activeBundle?.cadetProfile || !docForm.fileUrl || !docForm.title.trim()) return;
    setActionBusy(true);
    try {
      await uploadCadetDocument(activeBundle.user.uid, {
        ...docForm,
        approvalStatus: "Approved",
      });
      notify("success", "Approved institutional document stored in Cadet Vault.");
      setDocForm({
        documentType: "Approval Letters",
        title: "",
        fileName: "",
        mimeType: "",
        sizeBytes: 0,
        fileUrl: "",
      });
      await refreshActiveBundle();
    } catch (err: any) {
      notify("error", err?.message || "Document upload failed.");
    } finally {
      setActionBusy(false);
    }
  };

  const handleSaveOrgConfig = async (e: React.FormEvent) => {
    e.preventDefault();
    setSavingOrg(true);
    const parseLines = (raw: string) =>
      raw
        .split(/\r?\n|,/)
        .map((s) => s.trim())
        .filter(Boolean);
    try {
      const saved = await saveCadetOrgConfig({
        wings: parseLines(orgDraft.wings),
        regiments: parseLines(orgDraft.regiments),
        battalions: parseLines(orgDraft.battalions),
        companies: parseLines(orgDraft.companies),
        institutions: parseLines(orgDraft.institutions),
        platoons: parseLines(orgDraft.platoons),
        ranks: parseLines(orgDraft.ranks),
        appointments: parseLines(orgDraft.appointments),
      });
      setOrgConfig(saved);
      notify("success", "BNCC organizational lists saved successfully.");
    } catch (err: any) {
      notify("error", err?.message || "Failed to save organizational lists.");
    } finally {
      setSavingOrg(false);
    }
  };

  const activeCount = cadets.filter((c) => c.cadetStatus === "Active Cadet").length;
  const exCadetCount = cadets.filter((c) => c.cadetStatus === "Ex-Cadet").length;
  const pendingCount = cadets.filter(
    (c) => c.cadetStatus === "Pending Cadet Verification"
  ).length;

  return (
    <div className="space-y-6 text-slate-100">
      {/* Header & Institutional Summary Metrics */}
      <div className="bg-[#061830] border border-white/10 rounded-2xl p-6 flex flex-col lg:flex-row lg:items-center justify-between gap-4">
        <div className="space-y-1">
          <div className="flex items-center gap-2 text-[#C5A059] text-xs font-extrabold uppercase tracking-widest">
            <ShieldCheck size={16} />
            <span>BNCC Dynamic Profile & Cadet Lifecycle Engine</span>
          </div>
          <h2 className="text-xl font-extrabold text-white">
            Cadet Designation, Service Records & Verification Control
          </h2>
          <p className="text-xs text-slate-300">
            Every Cadet profile links directly to an immutable Permanent User ID without duplicating authentication accounts.
          </p>
        </div>

        <div className="grid grid-cols-2 sm:grid-cols-4 gap-3 shrink-0">
          <div className="bg-[#020B18] border border-white/10 rounded-xl px-4 py-2.5">
            <p className="text-[10px] font-bold uppercase tracking-wider text-slate-400">Users</p>
            <p className="text-lg font-extrabold text-white tabular-nums">{users.length}</p>
          </div>
          <div className="bg-[#020B18] border border-emerald-500/25 rounded-xl px-4 py-2.5">
            <p className="text-[10px] font-bold uppercase tracking-wider text-emerald-300">Active Cadets</p>
            <p className="text-lg font-extrabold text-emerald-300 tabular-nums">{activeCount}</p>
          </div>
          <div className="bg-[#020B18] border border-indigo-500/25 rounded-xl px-4 py-2.5">
            <p className="text-[10px] font-bold uppercase tracking-wider text-indigo-300">Ex-Cadets</p>
            <p className="text-lg font-extrabold text-indigo-300 tabular-nums">{exCadetCount}</p>
          </div>
          <div className="bg-[#020B18] border border-amber-500/25 rounded-xl px-4 py-2.5">
            <p className="text-[10px] font-bold uppercase tracking-wider text-amber-300">Pending Verif.</p>
            <p className="text-lg font-extrabold text-amber-300 tabular-nums">{pendingCount}</p>
          </div>
        </div>
      </div>

      {/* Sub-navigation Tabs */}
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div className="flex flex-wrap gap-2">
          {[
            { id: "designate", label: "Manage Cadet Designation", icon: UserCheck },
            { id: "directory", label: `Cadet Directory & Records (${cadets.length})`, icon: Users },
            { id: "id-correction", label: "ID & Number Correction", icon: CreditCard },
            { id: "org-config", label: "Organizational Lists", icon: SlidersHorizontal },
            { id: "audit", label: "Admin Audit Logs", icon: History },
          ].map((tab) => {
            const Icon = tab.icon;
            const active = subTab === tab.id;
            return (
              <button
                key={tab.id}
                type="button"
                onClick={() => setSubTab(tab.id as WorkspaceSubTab)}
                className={`min-h-[42px] px-4 py-2 rounded-xl text-xs font-bold flex items-center gap-2 border transition-colors cursor-pointer ${
                  active
                    ? "bg-[#C5A059] text-[#002147] border-[#C5A059]"
                    : "bg-[#061830] text-slate-200 border-white/10 hover:bg-white/10"
                }`}
              >
                <Icon size={15} />
                <span>{tab.label}</span>
              </button>
            );
          })}
        </div>

        <button
          type="button"
          onClick={() => void loadAllData()}
          disabled={loading}
          className="min-h-[40px] px-3.5 py-2 rounded-xl bg-white/5 hover:bg-white/10 border border-white/10 text-xs font-bold text-slate-200 flex items-center gap-1.5 cursor-pointer"
        >
          <RefreshCw size={14} className={loading ? "animate-spin" : ""} />
          <span>Refresh</span>
        </button>
      </div>

      {/* TAB 1: MANAGE CADET DESIGNATION (15-STEP WORKFLOW) */}
      {subTab === "designate" && (
        <div className="grid grid-cols-1 lg:grid-cols-12 gap-6">
          {/* Left: Search Registered Users */}
          <div className="lg:col-span-5 bg-[#061830] border border-white/10 rounded-2xl p-5 space-y-4">
            <div className="flex items-center justify-between gap-2">
              <h3 className="text-sm font-bold text-white">1. Search Registered Users</h3>
              <label className="flex items-center gap-1.5 text-[11px] text-slate-300 cursor-pointer">
                <input
                  type="checkbox"
                  checked={onlyNonCadets}
                  onChange={(e) => setOnlyNonCadets(e.target.checked)}
                  className="accent-[#C5A059]"
                />
                <span>Non-Cadets only</span>
              </label>
            </div>

            <div className="relative">
              <Search size={15} className="absolute left-3.5 top-1/2 -translate-y-1/2 text-slate-400" />
              <input
                type="text"
                value={userSearch}
                onChange={(e) => setUserSearch(e.target.value)}
                placeholder="Search name, email, USR-..., UID, or Cadet No..."
                className="w-full bg-[#020B18] border border-white/15 rounded-xl pl-10 pr-3.5 py-2.5 text-xs text-white outline-none focus:border-[#C5A059]"
              />
            </div>

            <div className="space-y-2 max-h-[540px] overflow-y-auto pr-1">
              {loading ? (
                <div className="py-12 flex flex-col items-center gap-2 text-slate-400 text-xs">
                  <Loader2 className="w-6 h-6 animate-spin text-[#C5A059]" />
                  <span>Loading registered accounts...</span>
                </div>
              ) : filteredUsers.length === 0 ? (
                <p className="text-xs text-slate-400 py-8 text-center">
                  No matching registered users found.
                </p>
              ) : (
                filteredUsers.map((u) => {
                  const selected = selectedUser?.uid === u.uid;
                  return (
                    <button
                      key={u.uid}
                      type="button"
                      onClick={() => handleSelectUser(u)}
                      className={`w-full text-left p-3.5 rounded-xl border transition-all cursor-pointer flex items-center justify-between gap-3 ${
                        selected
                          ? "bg-[#C5A059]/15 border-[#C5A059]"
                          : "bg-[#020B18] border-white/10 hover:border-white/25"
                      }`}
                    >
                      <div className="flex items-center gap-3 min-w-0">
                        <div className="w-10 h-10 rounded-xl bg-white/10 overflow-hidden shrink-0 flex items-center justify-center border border-white/15 text-xs font-bold text-[#C5A059]">
                          {u.photoURL ? (
                            <img
                              src={resolveMediaUrl(u.photoURL)}
                              alt={u.displayName}
                              referrerPolicy="no-referrer"
                              className="w-full h-full object-cover"
                            />
                          ) : (
                            (u.displayName || "U")[0].toUpperCase()
                          )}
                        </div>
                        <div className="min-w-0">
                          <p className="text-xs font-bold text-white truncate">{u.displayName}</p>
                          <p className="text-[11px] text-slate-400 truncate">{u.email || u.phone || u.uid}</p>
                          <p className="text-[10px] font-mono text-[#C5A059] truncate">
                            {u.permanentUserId}
                            {u.cadetNumber ? ` · ${u.cadetNumber}` : ""}
                          </p>
                        </div>
                      </div>
                      <span
                        className={`px-2 py-0.5 rounded text-[10px] font-bold border shrink-0 ${statusBadgeClass(
                          u.cadetStatus
                        )}`}
                      >
                        {u.cadetProfileId ? u.cadetStatus : "User"}
                      </span>
                    </button>
                  );
                })
              )}
            </div>
          </div>

          {/* Right: Open User Profile -> Mark as Cadet -> Verify & Confirm */}
          <div className="lg:col-span-7 bg-[#061830] border border-white/10 rounded-2xl p-6 space-y-5">
            {!selectedUser ? (
              <div className="py-20 text-center space-y-3">
                <UserCheck size={36} className="mx-auto text-[#C5A059]/60" />
                <h3 className="text-base font-bold text-white">Select a Registered User</h3>
                <p className="text-xs text-slate-400 max-w-md mx-auto">
                  Choose an existing user on the left to inspect their profile, mark them as a BNCC Cadet, assign their official Cadet Number, and trigger automatic Cadet Profile transformation.
                </p>
              </div>
            ) : (
              <>
                {/* User Profile Summary Header */}
                <div className="p-4 rounded-2xl bg-[#020B18] border border-white/10 flex flex-col sm:flex-row sm:items-center justify-between gap-4">
                  <div className="flex items-center gap-3.5 min-w-0">
                    <div className="w-14 h-14 rounded-2xl bg-white/10 border border-[#C5A059]/50 overflow-hidden shrink-0 flex items-center justify-center text-lg font-extrabold text-[#C5A059]">
                      {selectedUser.photoURL ? (
                        <img
                          src={resolveMediaUrl(selectedUser.photoURL)}
                          alt={selectedUser.displayName}
                          referrerPolicy="no-referrer"
                          className="w-full h-full object-cover"
                        />
                      ) : (
                        (selectedUser.displayName || "U")[0].toUpperCase()
                      )}
                    </div>
                    <div className="min-w-0 space-y-0.5">
                      <h3 className="text-base font-extrabold text-white truncate">
                        {selectedUser.displayName}
                      </h3>
                      <p className="text-xs text-slate-300 truncate">{selectedUser.email || "No email"}</p>
                      <div className="flex flex-wrap items-center gap-2 text-[11px] font-mono text-[#C5A059]">
                        <span>Permanent ID: {selectedUser.permanentUserId}</span>
                        <span>·</span>
                        <span>Role: {selectedUser.role}</span>
                      </div>
                    </div>
                  </div>

                  <div className="flex flex-wrap items-center gap-2 shrink-0">
                    <Link
                      to={`/profile/${encodeURIComponent(selectedUser.uid)}`}
                      target="_blank"
                      className="min-h-[38px] px-3 py-2 rounded-xl bg-white/10 hover:bg-white/15 text-xs font-bold text-white flex items-center gap-1.5 border border-white/15"
                    >
                      <ExternalLink size={13} />
                      <span>Open User Profile</span>
                    </Link>

                    {selectedUser.cadetProfileId ? (
                      <button
                        type="button"
                        onClick={() => void openCadetDetail(selectedUser.uid)}
                        className="min-h-[38px] px-3.5 py-2 rounded-xl bg-emerald-600 hover:bg-emerald-500 text-xs font-bold text-white flex items-center gap-1.5 cursor-pointer"
                      >
                        <ShieldCheck size={14} />
                        <span>Manage Cadet Record</span>
                      </button>
                    ) : (
                      !markingAsCadet && (
                        <button
                          type="button"
                          onClick={() => setMarkingAsCadet(true)}
                          className="min-h-[38px] px-4 py-2 rounded-xl bg-[#C5A059] hover:bg-[#d6b36c] text-[#002147] text-xs font-extrabold flex items-center gap-1.5 cursor-pointer"
                        >
                          <Award size={15} />
                          <span>Mark as Cadet</span>
                        </button>
                      )
                    )}
                  </div>
                </div>

                {selectedUser.cadetProfileId ? (
                  <div className="p-5 rounded-2xl bg-emerald-500/10 border border-emerald-500/30 space-y-2 text-xs">
                    <p className="font-bold text-emerald-300 flex items-center gap-2">
                      <CheckCircle2 size={16} />
                      Active / Linked Cadet Profile Already Exists ({selectedUser.cadetNumber})
                    </p>
                    <p className="text-slate-300">
                      Duplicate active Cadet Profiles are blocked automatically. Open{" "}
                      <strong>Manage Cadet Record</strong> to update rank, appointments, training, attendance, certificates, documents, or lifecycle status.
                    </p>
                  </div>
                ) : !markingAsCadet ? (
                  <div className="p-5 rounded-2xl bg-[#020B18] border border-white/10 space-y-3 text-xs text-slate-300">
                    <p className="font-bold text-white">Pre-Designation Summary</p>
                    <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                      <div>
                        <span className="text-slate-400">Auth UID:</span>{" "}
                        <span className="font-mono text-white">{selectedUser.uid}</span>
                      </div>
                      <div>
                        <span className="text-slate-400">Account Status:</span>{" "}
                        <span className="text-emerald-300 font-bold">{selectedUser.accountStatus}</span>
                      </div>
                      <div>
                        <span className="text-slate-400">Current State:</span>{" "}
                        <span className="text-amber-300 font-bold">{selectedUser.cadetStatus}</span>
                      </div>
                      <div>
                        <span className="text-slate-400">Linked Applicant ID:</span>{" "}
                        <span className="font-mono text-white">{selectedUser.applicantId || "None"}</span>
                      </div>
                    </div>
                    <p className="text-[11px] text-slate-400 pt-1">
                      Click <strong>&ldquo;Mark as Cadet&rdquo;</strong> above to start official BNCC Cadet designation while preserving this user&rsquo;s Permanent User ID and authentication account.
                    </p>
                  </div>
                ) : !verifyStep ? (
                  <div className="space-y-4">
                    <div className="flex items-center justify-between border-b border-white/10 pb-3">
                      <h4 className="text-sm font-bold text-[#C5A059]">
                        Official BNCC Cadet Designation Form
                      </h4>
                      <button
                        type="button"
                        onClick={() => setMarkingAsCadet(false)}
                        className="text-xs text-slate-400 hover:text-white cursor-pointer"
                      >
                        Cancel
                      </button>
                    </div>

                    <div className="grid grid-cols-1 sm:grid-cols-2 gap-4 text-xs">
                      <div className="sm:col-span-2">
                        <label className="block font-bold text-slate-300 mb-1">
                          Official Cadet Number * (Must be globally unique)
                        </label>
                        <div className="flex gap-2">
                          <input
                            type="text"
                            value={desigForm.cadetNumber}
                            onChange={(e) => {
                              setDesigForm({ ...desigForm, cadetNumber: e.target.value.toUpperCase() });
                              setCadetNumberStatus("idle");
                              setCadetNumberConflict(null);
                              setAllowDuplicateOverride(false);
                            }}
                            placeholder="e.g., BNCC-CBCC-2026-001"
                            className="flex-1 bg-[#020B18] border border-white/15 rounded-xl px-3.5 py-2.5 text-white font-mono uppercase outline-none focus:border-[#C5A059]"
                          />
                          <button
                            type="button"
                            onClick={() => void checkCadetNumber(desigForm.cadetNumber)}
                            className="px-4 py-2.5 rounded-xl bg-white/10 hover:bg-white/15 text-xs font-bold text-white border border-white/15 cursor-pointer"
                          >
                            Check ID
                          </button>
                        </div>
                        {cadetNumberStatus === "checking" && (
                          <p className="text-[11px] text-slate-400 mt-1">Checking uniqueness...</p>
                        )}
                        {cadetNumberStatus === "available" && (
                          <p className="text-[11px] text-emerald-300 mt-1 font-bold">
                            Cadet Number is available.
                            {cadetNumberConflict?.centralMatch
                              ? ` (Matches Central Archive: ${cadetNumberConflict.centralMatch.fullName} · ${cadetNumberConflict.centralMatch.claimStatus})`
                              : ""}
                          </p>
                        )}
                        {cadetNumberStatus === "taken" && (
                          <div className="mt-2 p-2.5 rounded-xl bg-amber-500/10 border border-amber-500/35 text-[11px] text-amber-200 space-y-1.5">
                            <p className="font-bold text-rose-300">
                              Currently assigned to:{" "}
                              {cadetNumberConflict?.conflictName || "Existing Cadet"}
                              {cadetNumberConflict?.conflictStatus
                                ? ` (${cadetNumberConflict.conflictStatus})`
                                : ""}
                            </p>
                            <label className="flex items-center gap-2 cursor-pointer text-amber-100">
                              <input
                                type="checkbox"
                                checked={allowDuplicateOverride}
                                onChange={(e) => setAllowDuplicateOverride(e.target.checked)}
                                className="accent-[#C5A059]"
                              />
                              <span>Admin Override: Assign this Cadet Number anyway</span>
                            </label>
                          </div>
                        )}
                      </div>

                      <div>
                        <label className="block font-bold text-slate-300 mb-1">BNCC Wing *</label>
                        <select
                          value={desigForm.wing}
                          onChange={(e) => setDesigForm({ ...desigForm, wing: e.target.value })}
                          className="w-full bg-[#020B18] border border-white/15 rounded-xl px-3 py-2.5 text-white outline-none focus:border-[#C5A059]"
                        >
                          {orgConfig.wings.map((w) => (
                            <option key={w} value={w}>{w}</option>
                          ))}
                        </select>
                      </div>

                      <div>
                        <label className="block font-bold text-slate-300 mb-1">Regiment *</label>
                        <select
                          value={desigForm.regiment}
                          onChange={(e) => setDesigForm({ ...desigForm, regiment: e.target.value })}
                          className="w-full bg-[#020B18] border border-white/15 rounded-xl px-3 py-2.5 text-white outline-none focus:border-[#C5A059]"
                        >
                          {orgConfig.regiments.map((r) => (
                            <option key={r} value={r}>{r}</option>
                          ))}
                        </select>
                      </div>

                      <div>
                        <label className="block font-bold text-slate-300 mb-1">Battalion *</label>
                        <select
                          value={desigForm.battalion}
                          onChange={(e) => setDesigForm({ ...desigForm, battalion: e.target.value })}
                          className="w-full bg-[#020B18] border border-white/15 rounded-xl px-3 py-2.5 text-white outline-none focus:border-[#C5A059]"
                        >
                          {orgConfig.battalions.map((b) => (
                            <option key={b} value={b}>{b}</option>
                          ))}
                        </select>
                      </div>

                      <div>
                        <label className="block font-bold text-slate-300 mb-1">Company *</label>
                        <select
                          value={desigForm.company}
                          onChange={(e) => setDesigForm({ ...desigForm, company: e.target.value })}
                          className="w-full bg-[#020B18] border border-white/15 rounded-xl px-3 py-2.5 text-white outline-none focus:border-[#C5A059]"
                        >
                          {orgConfig.companies.map((c) => (
                            <option key={c} value={c}>{c}</option>
                          ))}
                        </select>
                      </div>

                      <div>
                        <label className="block font-bold text-slate-300 mb-1">Institution *</label>
                        <select
                          value={desigForm.institution}
                          onChange={(e) => setDesigForm({ ...desigForm, institution: e.target.value })}
                          className="w-full bg-[#020B18] border border-white/15 rounded-xl px-3 py-2.5 text-white outline-none focus:border-[#C5A059]"
                        >
                          {orgConfig.institutions.map((i) => (
                            <option key={i} value={i}>{i}</option>
                          ))}
                        </select>
                      </div>

                      <div>
                        <label className="block font-bold text-slate-300 mb-1">Platoon *</label>
                        <select
                          value={desigForm.platoon}
                          onChange={(e) => setDesigForm({ ...desigForm, platoon: e.target.value })}
                          className="w-full bg-[#020B18] border border-white/15 rounded-xl px-3 py-2.5 text-white outline-none focus:border-[#C5A059]"
                        >
                          {orgConfig.platoons.map((p) => (
                            <option key={p} value={p}>{p}</option>
                          ))}
                        </select>
                      </div>

                      <div>
                        <label className="block font-bold text-slate-300 mb-1">Joining Date *</label>
                        <input
                          type="date"
                          value={desigForm.joiningDate}
                          onChange={(e) => setDesigForm({ ...desigForm, joiningDate: e.target.value })}
                          className="w-full bg-[#020B18] border border-white/15 rounded-xl px-3 py-2.5 text-white outline-none focus:border-[#C5A059]"
                        />
                      </div>

                      <div>
                        <label className="block font-bold text-slate-300 mb-1">Initial Rank *</label>
                        <select
                          value={desigForm.initialRank}
                          onChange={(e) => setDesigForm({ ...desigForm, initialRank: e.target.value })}
                          className="w-full bg-[#020B18] border border-white/15 rounded-xl px-3 py-2.5 text-white outline-none focus:border-[#C5A059]"
                        >
                          {orgConfig.ranks.map((r) => (
                            <option key={r} value={r}>{r}</option>
                          ))}
                        </select>
                      </div>

                      <div>
                        <label className="block font-bold text-slate-300 mb-1">Initial Appointment</label>
                        <select
                          value={desigForm.currentAppointment}
                          onChange={(e) =>
                            setDesigForm({ ...desigForm, currentAppointment: e.target.value })
                          }
                          className="w-full bg-[#020B18] border border-white/15 rounded-xl px-3 py-2.5 text-white outline-none focus:border-[#C5A059]"
                        >
                          {orgConfig.appointments.map((a) => (
                            <option key={a} value={a}>{a}</option>
                          ))}
                        </select>
                      </div>

                      <div>
                        <label className="block font-bold text-slate-300 mb-1">Cadet Status *</label>
                        <select
                          value={desigForm.cadetStatus}
                          onChange={(e) =>
                            setDesigForm({
                              ...desigForm,
                              cadetStatus: e.target.value as CadetLifecycleStatus,
                            })
                          }
                          className="w-full bg-[#020B18] border border-white/15 rounded-xl px-3 py-2.5 text-white outline-none focus:border-[#C5A059]"
                        >
                          {CADET_STATUS_OPTIONS.map((s) => (
                            <option key={s} value={s}>{s}</option>
                          ))}
                        </select>
                      </div>

                      <div className="sm:col-span-2">
                        <label className="block font-bold text-slate-300 mb-1">
                          Previous Unit Information (Optional)
                        </label>
                        <input
                          type="text"
                          value={desigForm.previousUnitInfo}
                          onChange={(e) =>
                            setDesigForm({ ...desigForm, previousUnitInfo: e.target.value })
                          }
                          placeholder="e.g., Junior Division, Cox's Bazar Govt. High School"
                          className="w-full bg-[#020B18] border border-white/15 rounded-xl px-3.5 py-2.5 text-white outline-none focus:border-[#C5A059]"
                        />
                      </div>

                      <div className="sm:col-span-2">
                        <label className="flex items-center gap-2.5 p-3 rounded-xl bg-[#020B18] border border-white/10 cursor-pointer">
                          <input
                            type="checkbox"
                            checked={desigForm.publicPhotoApproved}
                            onChange={(e) =>
                              setDesigForm({ ...desigForm, publicPhotoApproved: e.target.checked })
                            }
                            className="accent-[#C5A059]"
                          />
                          <span>Approve Cadet Photograph for Public Verification Portal display</span>
                        </label>
                      </div>
                    </div>

                    <div className="flex justify-end gap-3 pt-2">
                      <button
                        type="button"
                        onClick={async () => {
                          if (!desigForm.cadetNumber.trim()) {
                            notify("error", "Please enter an Official Cadet Number before verification.");
                            return;
                          }
                          await checkCadetNumber(desigForm.cadetNumber);
                          setVerifyStep(true);
                        }}
                        className="min-h-[42px] px-5 py-2.5 rounded-xl bg-[#C5A059] hover:bg-[#d6b36c] text-[#002147] text-xs font-extrabold flex items-center gap-2 cursor-pointer"
                      >
                        <span>Verify Submitted Information</span>
                        <ArrowRight size={15} />
                      </button>
                    </div>
                  </div>
                ) : (
                  <div className="space-y-4">
                    <div className="p-5 rounded-2xl bg-[#020B18] border border-[#C5A059]/40 space-y-4">
                      <div className="flex items-center justify-between">
                        <h4 className="text-sm font-extrabold text-[#C5A059]">
                          Final Verification Before Designation
                        </h4>
                        <span className="text-[11px] font-mono text-slate-400">
                          {selectedUser.permanentUserId} (Preserved)
                        </span>
                      </div>

                      <div className="grid grid-cols-1 sm:grid-cols-2 gap-3 text-xs">
                        <div>
                          <span className="text-slate-400">User Name:</span>{" "}
                          <strong className="text-white">{selectedUser.displayName}</strong>
                        </div>
                        <div>
                          <span className="text-slate-400">Official Cadet No:</span>{" "}
                          <strong className="text-[#C5A059] font-mono">{desigForm.cadetNumber}</strong>
                        </div>
                        <div>
                          <span className="text-slate-400">Wing / Regiment:</span>{" "}
                          <strong className="text-white">{desigForm.wing} · {desigForm.regiment}</strong>
                        </div>
                        <div>
                          <span className="text-slate-400">Battalion / Company:</span>{" "}
                          <strong className="text-white">{desigForm.battalion} · {desigForm.company}</strong>
                        </div>
                        <div>
                          <span className="text-slate-400">Institution / Platoon:</span>{" "}
                          <strong className="text-white">{desigForm.institution} · {desigForm.platoon}</strong>
                        </div>
                        <div>
                          <span className="text-slate-400">Joining Date:</span>{" "}
                          <strong className="text-white">{desigForm.joiningDate}</strong>
                        </div>
                        <div>
                          <span className="text-slate-400">Initial Rank & Appointment:</span>{" "}
                          <strong className="text-white">
                            {desigForm.initialRank} ({desigForm.currentAppointment})
                          </strong>
                        </div>
                        <div>
                          <span className="text-slate-400">Cadet Status:</span>{" "}
                          <strong className="text-emerald-300">{desigForm.cadetStatus}</strong>
                        </div>
                      </div>

                      {cadetNumberStatus === "taken" && (
                        <div className="p-3.5 rounded-xl bg-rose-500/15 border border-rose-500/40 text-xs text-rose-200 space-y-2.5">
                          <div className="flex items-start gap-2 font-bold text-rose-300">
                            <AlertTriangle size={15} className="shrink-0 mt-0.5" />
                            <div>
                              <p>
                                This Cadet Number is currently assigned to{" "}
                                <span className="text-white">
                                  {cadetNumberConflict?.conflictName || "another record"}
                                </span>
                                {cadetNumberConflict?.conflictStatus
                                  ? ` (${cadetNumberConflict.conflictStatus})`
                                  : ""}
                                .
                              </p>
                              {cadetNumberConflict?.conflictUserId && (
                                <p className="text-[11px] font-mono text-rose-200/80 mt-0.5">
                                  Linked ID: {cadetNumberConflict.conflictUserId}
                                </p>
                              )}
                            </div>
                          </div>

                          <div className="pt-2 border-t border-rose-500/25 space-y-2">
                            <label className="flex items-center gap-2 cursor-pointer font-bold text-amber-200">
                              <input
                                type="checkbox"
                                checked={allowDuplicateOverride}
                                onChange={(e) => setAllowDuplicateOverride(e.target.checked)}
                                className="accent-[#C5A059]"
                              />
                              <span>
                                Admin Override: Give this Cadet Number to {selectedUser.displayName} anyway
                              </span>
                            </label>
                            {allowDuplicateOverride &&
                              cadetNumberConflict?.conflictSource === "cadet_profile" && (
                                <label className="flex items-center gap-2 pl-5 cursor-pointer text-[11px] text-slate-200">
                                  <input
                                    type="checkbox"
                                    checked={transferFromExisting}
                                    onChange={(e) => setTransferFromExisting(e.target.checked)}
                                    className="accent-[#C5A059]"
                                  />
                                  <span>
                                    Transfer / mark previous holder&apos;s active slot as reassigned
                                  </span>
                                </label>
                              )}
                          </div>
                        </div>
                      )}
                    </div>

                    <div className="flex items-center justify-between gap-3">
                      <button
                        type="button"
                        onClick={() => setVerifyStep(false)}
                        className="min-h-[42px] px-4 py-2 rounded-xl bg-white/10 hover:bg-white/15 text-xs font-bold text-white cursor-pointer"
                      >
                        Back to Edit
                      </button>
                      <button
                        type="button"
                        disabled={designating || (cadetNumberStatus === "taken" && !allowDuplicateOverride)}
                        onClick={() => void handleConfirmDesignation()}
                        className="min-h-[42px] px-6 py-2.5 rounded-xl bg-emerald-600 hover:bg-emerald-500 disabled:opacity-50 text-white text-xs font-extrabold flex items-center gap-2 cursor-pointer"
                      >
                        {designating ? (
                          <Loader2 size={15} className="animate-spin" />
                        ) : (
                          <Check size={15} />
                        )}
                        <span>
                          {cadetNumberStatus === "taken" && allowDuplicateOverride
                            ? "Confirm Override & Assign Cadet"
                            : "Confirm Cadet Designation"}
                        </span>
                      </button>
                    </div>
                  </div>
                )}
              </>
            )}
          </div>
        </div>
      )}

      {/* TAB 2: CADET DIRECTORY & RECORDS MANAGEMENT */}
      {subTab === "directory" && (
        <div className="space-y-6">
          {/* Filters */}
          <div className="bg-[#061830] border border-white/10 rounded-2xl p-5 space-y-3">
            <div className="grid grid-cols-1 md:grid-cols-4 gap-3 text-xs">
              <div className="md:col-span-2 relative">
                <Search size={14} className="absolute left-3 top-1/2 -translate-y-1/2 text-slate-400" />
                <input
                  type="text"
                  value={dirSearch}
                  onChange={(e) => setDirSearch(e.target.value)}
                  placeholder="Search Cadet Name, Cadet Number, Permanent User ID..."
                  className="w-full bg-[#020B18] border border-white/15 rounded-xl pl-9 pr-3 py-2.5 text-white outline-none focus:border-[#C5A059]"
                />
              </div>

              <select
                value={filterWing}
                onChange={(e) => setFilterWing(e.target.value)}
                className="bg-[#020B18] border border-white/15 rounded-xl px-3 py-2.5 text-white"
              >
                <option value="">All Wings</option>
                {orgConfig.wings.map((w) => <option key={w} value={w}>{w}</option>)}
              </select>

              <select
                value={filterStatus}
                onChange={(e) => setFilterStatus(e.target.value)}
                className="bg-[#020B18] border border-white/15 rounded-xl px-3 py-2.5 text-white"
              >
                <option value="">All Statuses</option>
                {CADET_STATUS_OPTIONS.map((s) => <option key={s} value={s}>{s}</option>)}
              </select>

              <select
                value={filterRegiment}
                onChange={(e) => setFilterRegiment(e.target.value)}
                className="bg-[#020B18] border border-white/15 rounded-xl px-3 py-2.5 text-white"
              >
                <option value="">All Regiments</option>
                {orgConfig.regiments.map((r) => <option key={r} value={r}>{r}</option>)}
              </select>

              <select
                value={filterBattalion}
                onChange={(e) => setFilterBattalion(e.target.value)}
                className="bg-[#020B18] border border-white/15 rounded-xl px-3 py-2.5 text-white"
              >
                <option value="">All Battalions</option>
                {orgConfig.battalions.map((b) => <option key={b} value={b}>{b}</option>)}
              </select>

              <select
                value={filterCompany}
                onChange={(e) => setFilterCompany(e.target.value)}
                className="bg-[#020B18] border border-white/15 rounded-xl px-3 py-2.5 text-white"
              >
                <option value="">All Companies</option>
                {orgConfig.companies.map((c) => <option key={c} value={c}>{c}</option>)}
              </select>

              <select
                value={filterRank}
                onChange={(e) => setFilterRank(e.target.value)}
                className="bg-[#020B18] border border-white/15 rounded-xl px-3 py-2.5 text-white"
              >
                <option value="">All Ranks</option>
                {orgConfig.ranks.map((r) => <option key={r} value={r}>{r}</option>)}
              </select>
            </div>
            {(filterWing || filterRegiment || filterBattalion || filterCompany || filterInstitution || filterRank || filterStatus || dirSearch) && (
              <div className="flex justify-end">
                <button
                  type="button"
                  onClick={() => {
                    setDirSearch("");
                    setFilterWing("");
                    setFilterRegiment("");
                    setFilterBattalion("");
                    setFilterCompany("");
                    setFilterInstitution("");
                    setFilterRank("");
                    setFilterStatus("");
                  }}
                  className="text-[11px] font-bold text-[#C5A059] hover:underline cursor-pointer"
                >
                  Clear All Filters
                </button>
              </div>
            )}
          </div>

          {/* Directory Table */}
          <div className="bg-[#061830] border border-white/10 rounded-2xl overflow-hidden">
            {filteredCadets.length === 0 ? (
              <div className="p-10 text-center text-xs text-slate-400">
                No Cadet Profiles found matching the selected criteria. Use <strong>Manage Cadet Designation</strong> to designate a registered user.
              </div>
            ) : (
              <div className="overflow-x-auto">
                <table className="w-full text-left text-xs">
                  <thead className="bg-[#020B18] text-[10px] uppercase tracking-wider text-slate-400">
                    <tr>
                      <th className="px-4 py-3">Cadet</th>
                      <th className="px-4 py-3">Cadet No. / User ID</th>
                      <th className="px-4 py-3">Rank & Unit</th>
                      <th className="px-4 py-3">Status</th>
                      <th className="px-4 py-3 text-right">Actions</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-white/10">
                    {filteredCadets.map((c) => {
                      const thumbUrl = c.currentPhotoUrl || c.photoUrl || c.originalPhotoUrl || "";
                      return (
                        <tr key={c.userId} className="hover:bg-white/[0.03]">
                          <td className="px-4 py-3">
                            <div className="flex items-center gap-3">
                              <div className="w-9 h-9 rounded-lg bg-[#020B18] border border-white/15 overflow-hidden flex items-center justify-center shrink-0 text-[11px] font-bold text-[#C5A059]">
                                {thumbUrl ? (
                                  <img
                                    src={resolveMediaUrl(thumbUrl)}
                                    alt={c.fullNameEnglish}
                                    referrerPolicy="no-referrer"
                                    className="w-full h-full object-cover"
                                  />
                                ) : (
                                  (c.fullNameEnglish || "C").trim().charAt(0).toUpperCase()
                                )}
                              </div>
                              <div>
                                <p className="font-bold text-white">{c.fullNameEnglish}</p>
                                <p className="text-[11px] text-slate-400">{c.institution}</p>
                              </div>
                            </div>
                          </td>
                          <td className="px-4 py-3 font-mono">
                            <p className="text-[#C5A059] font-bold">
                              {c.currentProfileCadetNumber || c.cadetNumber}
                            </p>
                            {c.officialCadetNumber &&
                              c.officialCadetNumber !== (c.currentProfileCadetNumber || c.cadetNumber) && (
                                <p className="text-[10px] text-emerald-300">
                                  Official: {c.officialCadetNumber}
                                </p>
                              )}
                            {c.idCardNumber && (
                              <p className="text-[10px] text-sky-300">ID Card: {c.idCardNumber}</p>
                            )}
                            <p className="text-[10px] text-slate-400">{c.permanentUserId}</p>
                          </td>
                          <td className="px-4 py-3">
                            <p className="font-bold text-white">{c.currentRank}</p>
                            <p className="text-[11px] text-slate-400">
                              {c.wing} · {c.battalion}
                            </p>
                          </td>
                          <td className="px-4 py-3">
                            <span
                              className={`px-2.5 py-1 rounded text-[10px] font-bold border ${statusBadgeClass(
                                c.cadetStatus
                              )}`}
                            >
                              {c.cadetStatus}
                            </span>
                          </td>
                          <td className="px-4 py-3 text-right space-x-1.5 whitespace-nowrap">
                            <button
                              type="button"
                              onClick={() => void openCadetDetail(c.userId)}
                              className="px-3 py-1.5 rounded-lg bg-[#C5A059] text-[#002147] font-extrabold text-[11px] cursor-pointer"
                            >
                              Manage
                            </button>
                            <Link
                              to={`/profile/${encodeURIComponent(c.userId)}`}
                              target="_blank"
                              className="inline-flex items-center gap-1 px-2.5 py-1.5 rounded-lg bg-white/10 text-white font-bold text-[11px]"
                            >
                              Profile <ExternalLink size={11} />
                            </Link>
                            <button
                              type="button"
                              onClick={() =>
                                setDeletionTarget({
                                  userId: c.userId,
                                  initialMode: "DELETE_USER_ACCOUNT",
                                  label: `${c.fullNameEnglish} (${c.cadetNumber})`,
                                })
                              }
                              title="Delete User Account"
                              className="inline-flex items-center gap-1 px-2 py-1.5 rounded-lg bg-amber-500/15 hover:bg-amber-500/30 text-amber-300 border border-amber-500/30 font-bold text-[11px] cursor-pointer"
                            >
                              <UserX size={12} />
                            </button>
                            <button
                              type="button"
                              onClick={() =>
                                setDeletionTarget({
                                  userId: c.userId,
                                  initialMode: effectiveCanPermanentDelete
                                    ? "PERMANENT_DELETE_RECORD"
                                    : "DELETE_USER_ACCOUNT",
                                  label: `${c.fullNameEnglish} (${c.cadetNumber})`,
                                })
                              }
                              title="Delete Cadet Record Options"
                              className="inline-flex items-center gap-1 px-2 py-1.5 rounded-lg bg-rose-500/15 hover:bg-rose-600 text-rose-300 hover:text-white border border-rose-500/30 font-bold text-[11px] cursor-pointer"
                            >
                              <Trash2 size={12} />
                            </button>
                          </td>
                        </tr>
                      );
                    })}
                  </tbody>
                </table>
              </div>
            )}
          </div>

          {/* Active Cadet Detail Management Panel */}
          {loadingBundle ? (
            <div className="bg-[#061830] border border-white/10 rounded-2xl p-10 flex items-center justify-center gap-3 text-xs text-slate-300">
              <Loader2 className="w-5 h-5 animate-spin text-[#C5A059]" />
              <span>Loading complete Cadet dossier...</span>
            </div>
          ) : activeBundle?.cadetProfile ? (
            <div className="bg-[#061830] border border-[#C5A059]/40 rounded-2xl p-6 space-y-5">
              <div className="flex flex-col md:flex-row md:items-center justify-between gap-4 border-b border-white/10 pb-4">
                <div>
                  <p className="text-[11px] font-mono text-[#C5A059]">
                    Profile No: {activeBundle.cadetProfile.currentProfileCadetNumber || activeBundle.cadetProfile.cadetNumber} · Official Historical No: {activeBundle.cadetProfile.officialCadetNumber || activeBundle.cadetProfile.cadetNumber} (READ ONLY)
                    {activeBundle.cadetProfile.idCardNumber ? ` · ID Card: ${activeBundle.cadetProfile.idCardNumber}` : ""} · {activeBundle.user.permanentUserId}
                  </p>
                  <h3 className="text-lg font-extrabold text-white">
                    {activeBundle.cadetProfile.fullNameEnglish} ({activeBundle.cadetProfile.currentRank})
                  </h3>
                </div>
                <div className="flex flex-wrap gap-2">
                  <Link
                    to={`/verify-cadet/${encodeURIComponent(activeBundle.cadetProfile.publicVerificationId)}`}
                    target="_blank"
                    className="px-3 py-2 rounded-xl bg-white/10 hover:bg-white/15 text-xs font-bold text-white flex items-center gap-1.5"
                  >
                    <ShieldCheck size={14} className="text-[#C5A059]" /> Public Verification
                  </Link>
                  <Link
                    to={`/profile/${encodeURIComponent(activeBundle.user.uid)}`}
                    target="_blank"
                    className="px-3 py-2 rounded-xl bg-[#C5A059] text-[#002147] text-xs font-extrabold flex items-center gap-1.5"
                  >
                    Open Full Cadet Profile <ExternalLink size={13} />
                  </Link>
                  <button
                    type="button"
                    onClick={() =>
                      setDeletionTarget({
                        userId: activeBundle.user.uid,
                        initialMode: "DELETE_USER_ACCOUNT",
                        label: `${activeBundle.cadetProfile?.fullNameEnglish} (${activeBundle.cadetProfile?.cadetNumber})`,
                      })
                    }
                    className="px-3 py-2 rounded-xl bg-amber-500/20 hover:bg-amber-500/30 border border-amber-500/35 text-xs font-bold text-amber-200 flex items-center gap-1.5 cursor-pointer"
                  >
                    <UserX size={13} /> Delete User Account
                  </button>
                  <button
                    type="button"
                    onClick={() =>
                      setDeletionTarget({
                        userId: activeBundle.user.uid,
                        initialMode: effectiveCanPermanentDelete
                          ? "PERMANENT_DELETE_RECORD"
                          : "DELETE_USER_ACCOUNT",
                        label: `${activeBundle.cadetProfile?.fullNameEnglish} (${activeBundle.cadetProfile?.cadetNumber})`,
                      })
                    }
                    className="px-3 py-2 rounded-xl bg-rose-600/25 hover:bg-rose-600 border border-rose-500/40 text-xs font-bold text-rose-200 hover:text-white flex items-center gap-1.5 cursor-pointer"
                  >
                    <Trash2 size={13} /> Delete Complete Record
                  </button>
                </div>
              </div>

              {/* Dual-Photo Integrity Comparison + Photo Change History Summary */}
              {(() => {
                const origPhoto =
                  activeBundle.cadetProfile.originalPhotoUrl ||
                  activeBundle.historicalRecord?.originalPhotoUrl ||
                  activeBundle.historicalRecord?.profilePhotoUrl ||
                  "";
                const currPhoto =
                  activeBundle.cadetProfile.currentPhotoUrl ||
                  activeBundle.cadetProfile.photoUrl ||
                  origPhoto;
                const photoHist = activeBundle.photoHistory || [];
                return (
                  <div className="bg-[#020B18] border border-white/10 rounded-xl p-4 space-y-3 text-xs">
                    <div className="flex flex-wrap items-center justify-between gap-2">
                      <p className="font-bold text-[#C5A059] flex items-center gap-1.5">
                        <Camera size={14} /> Dual-Photo Integrity: Original Historical vs. Current Profile Photo
                      </p>
                      <span className="text-[10px] font-mono text-slate-400">
                        {photoHist.length} photo version entry(s)
                      </span>
                    </div>
                    <div className="grid sm:grid-cols-2 gap-3">
                      <div className="p-3 rounded-xl bg-[#061830] border border-emerald-500/25 flex items-center gap-3">
                        <div className="w-14 h-14 rounded-xl bg-[#020B18] border border-emerald-400/30 overflow-hidden flex items-center justify-center shrink-0 text-slate-500 text-[10px] font-bold">
                          {origPhoto ? (
                            <img
                              src={resolveMediaUrl(origPhoto)}
                              alt="Original Historical"
                              referrerPolicy="no-referrer"
                              className="w-full h-full object-cover"
                            />
                          ) : (
                            "None"
                          )}
                        </div>
                        <div className="min-w-0">
                          <p className="text-[10px] font-bold uppercase text-emerald-300">
                            Original Historical Photo (Preserved)
                          </p>
                          <p className="text-[11px] text-slate-400 break-all mt-0.5 line-clamp-2">
                            {origPhoto || "No Historical Photo Provided"}
                          </p>
                        </div>
                      </div>
                      <div className="p-3 rounded-xl bg-[#061830] border border-[#C5A059]/30 flex items-center gap-3">
                        <div className="w-14 h-14 rounded-xl bg-[#020B18] border border-[#C5A059]/40 overflow-hidden flex items-center justify-center shrink-0 text-slate-500 text-[10px] font-bold">
                          {currPhoto ? (
                            <img
                              src={resolveMediaUrl(currPhoto)}
                              alt="Current Profile"
                              referrerPolicy="no-referrer"
                              className="w-full h-full object-cover"
                            />
                          ) : (
                            "None"
                          )}
                        </div>
                        <div className="min-w-0">
                          <p className="text-[10px] font-bold uppercase text-[#C5A059]">
                            Current Active User Photo (v{activeBundle.cadetProfile.photoVersion || 1})
                          </p>
                          <p className="text-[11px] text-slate-400 break-all mt-0.5 line-clamp-2">
                            {currPhoto || "No Current Profile Photo"}
                          </p>
                        </div>
                      </div>
                    </div>
                    {photoHist.length > 0 && (
                      <div className="space-y-1 max-h-28 overflow-y-auto pt-1 border-t border-white/10">
                        {photoHist.slice(0, 5).map((ph) => (
                          <div key={ph.id} className="flex flex-wrap justify-between gap-2 text-[10px] text-slate-300">
                            <span>
                              <strong className="text-white">{ph.photoType}</strong> v{ph.versionNumber || 1} · {ph.fileName} by {ph.uploadedByName}
                            </span>
                            <span className="font-mono text-slate-400">
                              {new Date(ph.uploadedAt).toLocaleString()}
                            </span>
                          </div>
                        ))}
                      </div>
                    )}
                  </div>
                );
              })()}

              {/* Detail Action Tabs */}
              <div className="flex flex-wrap gap-2">
                {[
                  { id: "lifecycle", label: "Status & Lifecycle" },
                  { id: "promote", label: "Promote / Appoint" },
                  { id: "training", label: `Training & Certs (${activeBundle.trainingRecords.length + activeBundle.certificates.length})` },
                  { id: "attendance", label: `Attendance (${activeBundle.attendance.length})` },
                  { id: "achievements", label: `Achievements (${activeBundle.achievements.length})` },
                  { id: "documents", label: `Docs & Requests (${activeBundle.documents.length})` },
                ].map((t) => (
                  <button
                    key={t.id}
                    type="button"
                    onClick={() => setDetailTab(t.id as DetailActionTab)}
                    className={`px-3.5 py-2 rounded-xl text-xs font-bold cursor-pointer border ${
                      detailTab === t.id
                        ? "bg-white text-[#002147] border-white"
                        : "bg-[#020B18] text-slate-300 border-white/10 hover:border-white/25"
                    }`}
                  >
                    {t.label}
                  </button>
                ))}
              </div>

              {detailTab === "lifecycle" && (
                <div className="space-y-6">
                  <form onSubmit={handleUpdateLifecycleStatus} className="grid grid-cols-1 md:grid-cols-3 gap-4 text-xs">
                    <div>
                      <label className="block font-bold text-slate-300 mb-1">Official Cadet Status</label>
                      <select
                        value={statusForm.cadetStatus}
                        onChange={(e) =>
                          setStatusForm({ ...statusForm, cadetStatus: e.target.value as CadetLifecycleStatus })
                        }
                        className="w-full bg-[#020B18] border border-white/15 rounded-xl px-3 py-2.5 text-white"
                      >
                        {CADET_STATUS_OPTIONS.map((s) => <option key={s} value={s}>{s}</option>)}
                      </select>
                    </div>
                    <div>
                      <label className="block font-bold text-slate-300 mb-1">Cadetship End Date (for Ex-Cadet)</label>
                      <input
                        type="date"
                        value={statusForm.endDate}
                        onChange={(e) => setStatusForm({ ...statusForm, endDate: e.target.value })}
                        className="w-full bg-[#020B18] border border-white/15 rounded-xl px-3 py-2.5 text-white"
                      />
                    </div>
                    <div>
                      <label className="block font-bold text-slate-300 mb-1">Administrative Note / Reason</label>
                      <input
                        type="text"
                        value={statusForm.reason}
                        onChange={(e) => setStatusForm({ ...statusForm, reason: e.target.value })}
                        placeholder="Optional note or discharge summary"
                        className="w-full bg-[#020B18] border border-white/15 rounded-xl px-3 py-2.5 text-white"
                      />
                    </div>
                    <div className="md:col-span-3 flex items-center justify-between">
                      <p className="text-[11px] text-slate-400">
                        Changing status to Ex-Cadet, Suspended, or Inactive preserves all historical records and the original user account.
                      </p>
                      <button
                        type="submit"
                        disabled={actionBusy}
                        className="px-5 py-2.5 rounded-xl bg-[#C5A059] text-[#002147] font-extrabold cursor-pointer disabled:opacity-50"
                      >
                        Update Cadet Status
                      </button>
                    </div>
                  </form>

                  {/* Dual Cadet Number Management (Admin Only) */}
                  <div className="border-t border-white/10 pt-5 space-y-4">
                    <div className="flex flex-wrap items-start justify-between gap-2">
                      <div>
                        <h4 className="text-xs font-extrabold uppercase tracking-wider text-[#C5A059]">
                          Cadet Number Management (Dual-Number Governance)
                        </h4>
                        <p className="text-[11px] text-slate-400 mt-0.5">
                          Only authorized Administrators can edit Official Historical, Current Profile, and Previous Profile Cadet Numbers. Every update requires an audit reason and preserves full history.
                        </p>
                      </div>
                      {numberForm.editingField === null && (
                        <button
                          type="button"
                          onClick={() =>
                            setNumberForm({
                              officialCadetNumber:
                                activeBundle.cadetProfile!.officialCadetNumber ||
                                activeBundle.cadetProfile!.cadetNumber ||
                                "",
                              currentProfileCadetNumber:
                                activeBundle.cadetProfile!.currentProfileCadetNumber ||
                                activeBundle.cadetProfile!.cadetNumber ||
                                "",
                              previousProfileCadetNumber:
                                activeBundle.cadetProfile!.previousProfileCadetNumber || "",
                              changeReason: "",
                              editingField: "all",
                            })
                          }
                          className="px-3 py-1.5 rounded-lg bg-[#C5A059]/15 hover:bg-[#C5A059]/25 border border-[#C5A059]/40 text-[#C5A059] text-[11px] font-bold flex items-center gap-1.5 cursor-pointer"
                        >
                          <Edit3 size={12} /> Edit Numbers
                        </button>
                      )}
                    </div>

                    <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-3 text-xs">
                      <div
                        className={`p-3 rounded-xl bg-[#020B18] border ${
                          numberForm.editingField === "official"
                            ? "border-[#C5A059] ring-1 ring-[#C5A059]/50"
                            : "border-amber-500/25"
                        }`}
                      >
                        <div className="flex items-center justify-between gap-2">
                          <p className="text-[10px] font-bold uppercase text-amber-300">
                            Official Historical Cadet No.
                          </p>
                          <button
                            type="button"
                            onClick={() =>
                              setNumberForm({
                                officialCadetNumber:
                                  activeBundle.cadetProfile!.officialCadetNumber ||
                                  activeBundle.cadetProfile!.cadetNumber ||
                                  "",
                                currentProfileCadetNumber:
                                  activeBundle.cadetProfile!.currentProfileCadetNumber ||
                                  activeBundle.cadetProfile!.cadetNumber ||
                                  "",
                                previousProfileCadetNumber:
                                  activeBundle.cadetProfile!.previousProfileCadetNumber || "",
                                changeReason: numberForm.changeReason,
                                editingField: "official",
                              })
                            }
                            className="px-2 py-0.5 rounded bg-amber-500/15 hover:bg-amber-500/25 border border-amber-400/30 text-amber-200 text-[10px] font-bold flex items-center gap-1 cursor-pointer shrink-0"
                            title="Edit Official Historical Cadet No."
                          >
                            <Edit3 size={10} /> Edit
                          </button>
                        </div>
                        <p className="font-mono font-extrabold text-white mt-1">
                          {activeBundle.cadetProfile.officialCadetNumber || activeBundle.cadetProfile.cadetNumber}
                        </p>
                      </div>
                      <div
                        className={`p-3 rounded-xl bg-[#020B18] border ${
                          numberForm.editingField === "current"
                            ? "border-[#C5A059] ring-1 ring-[#C5A059]/50"
                            : "border-emerald-500/25"
                        }`}
                      >
                        <div className="flex items-center justify-between gap-2">
                          <p className="text-[10px] font-bold uppercase text-emerald-300">
                            Current Profile Cadet No.
                          </p>
                          <button
                            type="button"
                            onClick={() =>
                              setNumberForm({
                                officialCadetNumber:
                                  activeBundle.cadetProfile!.officialCadetNumber ||
                                  activeBundle.cadetProfile!.cadetNumber ||
                                  "",
                                currentProfileCadetNumber:
                                  activeBundle.cadetProfile!.currentProfileCadetNumber ||
                                  activeBundle.cadetProfile!.cadetNumber ||
                                  "",
                                previousProfileCadetNumber:
                                  activeBundle.cadetProfile!.previousProfileCadetNumber || "",
                                changeReason: numberForm.changeReason,
                                editingField: "current",
                              })
                            }
                            className="px-2 py-0.5 rounded bg-emerald-500/15 hover:bg-emerald-500/25 border border-emerald-400/30 text-emerald-200 text-[10px] font-bold flex items-center gap-1 cursor-pointer shrink-0"
                            title="Edit Current Profile Cadet No."
                          >
                            <Edit3 size={10} /> Edit
                          </button>
                        </div>
                        <p className="font-mono font-extrabold text-white mt-1">
                          {activeBundle.cadetProfile.currentProfileCadetNumber || activeBundle.cadetProfile.cadetNumber}
                        </p>
                      </div>
                      <div
                        className={`p-3 rounded-xl bg-[#020B18] border ${
                          numberForm.editingField === "previous"
                            ? "border-[#C5A059] ring-1 ring-[#C5A059]/50"
                            : "border-white/10"
                        }`}
                      >
                        <div className="flex items-center justify-between gap-2">
                          <p className="text-[10px] font-bold uppercase text-slate-400">
                            Previous Profile Cadet No.
                          </p>
                          <button
                            type="button"
                            onClick={() =>
                              setNumberForm({
                                officialCadetNumber:
                                  activeBundle.cadetProfile!.officialCadetNumber ||
                                  activeBundle.cadetProfile!.cadetNumber ||
                                  "",
                                currentProfileCadetNumber:
                                  activeBundle.cadetProfile!.currentProfileCadetNumber ||
                                  activeBundle.cadetProfile!.cadetNumber ||
                                  "",
                                previousProfileCadetNumber:
                                  activeBundle.cadetProfile!.previousProfileCadetNumber || "",
                                changeReason: numberForm.changeReason,
                                editingField: "previous",
                              })
                            }
                            className="px-2 py-0.5 rounded bg-white/10 hover:bg-white/20 border border-white/15 text-slate-200 text-[10px] font-bold flex items-center gap-1 cursor-pointer shrink-0"
                            title="Edit Previous Profile Cadet No."
                          >
                            <Edit3 size={10} /> Edit
                          </button>
                        </div>
                        <p className="font-mono text-slate-200 mt-1">
                          {activeBundle.cadetProfile.previousProfileCadetNumber || "None"}
                        </p>
                      </div>
                      <div className="p-3 rounded-xl bg-[#020B18] border border-white/10">
                        <p className="text-[10px] font-bold uppercase text-slate-400">
                          Changed By / Date
                        </p>
                        <p className="text-slate-200 mt-1 truncate">
                          {activeBundle.cadetProfile.cadetNumberChangedBy || "Initial Record"}
                        </p>
                      </div>
                    </div>

                    {numberForm.editingField !== null && (
                      <form
                        onSubmit={handleUpdateCadetProfileNumber}
                        className="p-4 rounded-xl bg-[#020B18] border border-[#C5A059]/40 space-y-3 text-xs"
                      >
                        <div className="flex items-center justify-between gap-2">
                          <p className="font-bold text-[#C5A059]">
                            Admin Cadet Number Editor
                          </p>
                          <button
                            type="button"
                            onClick={() => setNumberForm((p) => ({ ...p, editingField: null }))}
                            className="text-slate-400 hover:text-white flex items-center gap-1 text-[11px] cursor-pointer"
                          >
                            <X size={13} /> Cancel
                          </button>
                        </div>
                        <div className="grid grid-cols-1 md:grid-cols-3 gap-3">
                          <div>
                            <label className="block font-bold text-amber-300 mb-1">
                              Official Historical Cadet No. *
                            </label>
                            <input
                              type="text"
                              required
                              autoFocus={numberForm.editingField === "official"}
                              value={numberForm.officialCadetNumber}
                              onChange={(e) =>
                                setNumberForm({ ...numberForm, officialCadetNumber: e.target.value })
                              }
                              placeholder="e.g., 23154352"
                              className={`w-full bg-[#061830] border rounded-xl px-3 py-2.5 text-white font-mono outline-none ${
                                numberForm.editingField === "official"
                                  ? "border-[#C5A059]"
                                  : "border-white/15 focus:border-[#C5A059]"
                              }`}
                            />
                          </div>
                          <div>
                            <label className="block font-bold text-emerald-300 mb-1">
                              Current Profile Cadet No. *
                            </label>
                            <input
                              type="text"
                              required
                              autoFocus={numberForm.editingField === "current"}
                              value={numberForm.currentProfileCadetNumber}
                              onChange={(e) =>
                                setNumberForm({
                                  ...numberForm,
                                  currentProfileCadetNumber: e.target.value,
                                })
                              }
                              placeholder="e.g., 25154352"
                              className={`w-full bg-[#061830] border rounded-xl px-3 py-2.5 text-white font-mono outline-none ${
                                numberForm.editingField === "current"
                                  ? "border-[#C5A059]"
                                  : "border-white/15 focus:border-[#C5A059]"
                              }`}
                            />
                          </div>
                          <div>
                            <label className="block font-bold text-slate-300 mb-1">
                              Previous Profile Cadet No.
                            </label>
                            <input
                              type="text"
                              autoFocus={numberForm.editingField === "previous"}
                              value={numberForm.previousProfileCadetNumber}
                              onChange={(e) =>
                                setNumberForm({
                                  ...numberForm,
                                  previousProfileCadetNumber: e.target.value,
                                })
                              }
                              placeholder="Leave empty or enter previous no."
                              className={`w-full bg-[#061830] border rounded-xl px-3 py-2.5 text-white font-mono outline-none ${
                                numberForm.editingField === "previous"
                                  ? "border-[#C5A059]"
                                  : "border-white/15 focus:border-[#C5A059]"
                              }`}
                            />
                          </div>
                        </div>
                        <div className="grid grid-cols-1 md:grid-cols-12 gap-3 items-end">
                          <div className="md:col-span-8">
                            <label className="block font-bold text-slate-300 mb-1">
                              Reason for Change *
                            </label>
                            <input
                              type="text"
                              required
                              value={numberForm.changeReason}
                              onChange={(e) =>
                                setNumberForm({ ...numberForm, changeReason: e.target.value })
                              }
                              placeholder="Required audit reason for Cadet Number update"
                              className="w-full bg-[#061830] border border-white/15 rounded-xl px-3 py-2.5 text-white outline-none focus:border-[#C5A059]"
                            />
                          </div>
                          <div className="md:col-span-4 flex gap-2">
                            <button
                              type="submit"
                              disabled={actionBusy}
                              className="flex-1 py-2.5 px-4 rounded-xl bg-[#C5A059] hover:bg-[#d4b068] text-[#002147] font-extrabold cursor-pointer disabled:opacity-50"
                            >
                              {actionBusy ? "Saving..." : "Save Changes"}
                            </button>
                          </div>
                        </div>
                      </form>
                    )}

                    {activeBundle.numberHistory && activeBundle.numberHistory.length > 0 && (
                      <div className="space-y-2 pt-2">
                        <p className="text-xs font-bold text-slate-300">
                          Cadet Number Change History ({activeBundle.numberHistory.length})
                        </p>
                        <div className="space-y-1.5 max-h-40 overflow-y-auto text-xs">
                          {activeBundle.numberHistory.map((nh) => (
                            <div
                              key={nh.id}
                              className="p-2.5 rounded-xl bg-[#020B18] border border-white/10 flex flex-wrap justify-between gap-2"
                            >
                              <span>
                                <strong className="font-mono text-[#C5A059]">
                                  {nh.previousProfileCadetNumber} → {nh.newProfileCadetNumber}
                                </strong>{" "}
                                · {nh.changeReason} (Approved by {nh.changedBy})
                              </span>
                              <span className="text-slate-400 font-mono">
                                {new Date(nh.changedAt).toLocaleString()}
                              </span>
                            </div>
                          ))}
                        </div>
                      </div>
                    )}
                  </div>
                </div>
              )}

              {detailTab === "promote" && (
                <div className="space-y-5">
                  <form onSubmit={handlePromoteCadet} className="grid grid-cols-1 md:grid-cols-2 gap-4 text-xs">
                    <div>
                      <label className="block font-bold text-slate-300 mb-1">New Official Rank</label>
                      <select
                        value={promoteForm.rank}
                        onChange={(e) => setPromoteForm({ ...promoteForm, rank: e.target.value })}
                        className="w-full bg-[#020B18] border border-white/15 rounded-xl px-3 py-2.5 text-white"
                      >
                        {orgConfig.ranks.map((r) => <option key={r} value={r}>{r}</option>)}
                      </select>
                    </div>
                    <div>
                      <label className="block font-bold text-slate-300 mb-1">Appointment Title</label>
                      <select
                        value={promoteForm.appointmentTitle}
                        onChange={(e) => setPromoteForm({ ...promoteForm, appointmentTitle: e.target.value })}
                        className="w-full bg-[#020B18] border border-white/15 rounded-xl px-3 py-2.5 text-white"
                      >
                        {orgConfig.appointments.map((a) => <option key={a} value={a}>{a}</option>)}
                      </select>
                    </div>
                    <div>
                      <label className="block font-bold text-slate-300 mb-1">Promotion / Effective Date</label>
                      <input
                        type="date"
                        value={promoteForm.promotionDate}
                        onChange={(e) => setPromoteForm({ ...promoteForm, promotionDate: e.target.value })}
                        className="w-full bg-[#020B18] border border-white/15 rounded-xl px-3 py-2.5 text-white"
                      />
                    </div>
                    <div>
                      <label className="block font-bold text-slate-300 mb-1">Approval Details</label>
                      <input
                        type="text"
                        value={promoteForm.approvalNotes}
                        onChange={(e) => setPromoteForm({ ...promoteForm, approvalNotes: e.target.value })}
                        placeholder="e.g., Battalion Order #2026-12"
                        className="w-full bg-[#020B18] border border-white/15 rounded-xl px-3 py-2.5 text-white"
                      />
                    </div>
                    <div className="md:col-span-2 flex justify-end">
                      <button
                        type="submit"
                        disabled={actionBusy}
                        className="px-5 py-2.5 rounded-xl bg-[#C5A059] text-[#002147] font-extrabold cursor-pointer disabled:opacity-50"
                      >
                        Record Promotion / Appointment
                      </button>
                    </div>
                  </form>

                  <div className="border-t border-white/10 pt-4 space-y-2">
                    <p className="text-xs font-bold text-slate-300">Preserved Rank History</p>
                    {activeBundle.rankHistory.map((rh) => (
                      <div key={rh.id} className="p-3 rounded-xl bg-[#020B18] border border-white/10 flex justify-between text-xs">
                        <span>
                          <strong className="text-white">{rh.rank}</strong>
                          {rh.appointmentTitle ? ` · ${rh.appointmentTitle}` : ""}
                        </span>
                        <span className="text-slate-400 font-mono">{rh.promotionDate}</span>
                      </div>
                    ))}
                  </div>
                </div>
              )}

              {detailTab === "training" && (
                <div className="grid grid-cols-1 lg:grid-cols-2 gap-6 text-xs">
                  <form onSubmit={handleAddTraining} className="p-4 rounded-2xl bg-[#020B18] border border-white/10 space-y-3">
                    <h4 className="font-bold text-[#C5A059]">Add Training Record</h4>
                    <select
                      value={trainingForm.category}
                      onChange={(e) => setTrainingForm({ ...trainingForm, category: e.target.value as any })}
                      className="w-full bg-[#061830] border border-white/15 rounded-xl px-3 py-2 text-white"
                    >
                      {[
                        "Battalion Training Camp",
                        "Regiment Training Camp",
                        "Central Training Camp",
                        "National Training Camp",
                        "Parade Training",
                        "First Aid & CPR",
                        "Other Verified Training",
                      ].map((c) => <option key={c} value={c}>{c}</option>)}
                    </select>
                    <input
                      type="text"
                      required
                      value={trainingForm.title}
                      onChange={(e) => setTrainingForm({ ...trainingForm, title: e.target.value })}
                      placeholder="Training / Camp Title"
                      className="w-full bg-[#061830] border border-white/15 rounded-xl px-3 py-2 text-white"
                    />
                    <div className="grid grid-cols-2 gap-2">
                      <input
                        type="date"
                        value={trainingForm.startDate}
                        onChange={(e) => setTrainingForm({ ...trainingForm, startDate: e.target.value })}
                        className="bg-[#061830] border border-white/15 rounded-xl px-3 py-2 text-white"
                      />
                      <input
                        type="text"
                        value={trainingForm.location}
                        onChange={(e) => setTrainingForm({ ...trainingForm, location: e.target.value })}
                        placeholder="Camp Location"
                        className="bg-[#061830] border border-white/15 rounded-xl px-3 py-2 text-white"
                      />
                    </div>
                    <button
                      type="submit"
                      disabled={actionBusy}
                      className="w-full py-2.5 rounded-xl bg-[#C5A059] text-[#002147] font-extrabold cursor-pointer"
                    >
                      Save Training Record
                    </button>
                  </form>

                  <form onSubmit={handleAddCertificate} className="p-4 rounded-2xl bg-[#020B18] border border-white/10 space-y-3">
                    <h4 className="font-bold text-[#C5A059]">Add & Verify Certificate</h4>
                    <input
                      type="text"
                      required
                      value={certForm.certificateName}
                      onChange={(e) => setCertForm({ ...certForm, certificateName: e.target.value })}
                      placeholder="Certificate Name"
                      className="w-full bg-[#061830] border border-white/15 rounded-xl px-3 py-2 text-white"
                    />
                    <div className="grid grid-cols-2 gap-2">
                      <input
                        type="text"
                        value={certForm.certificateNumber}
                        onChange={(e) => setCertForm({ ...certForm, certificateNumber: e.target.value })}
                        placeholder="Cert. No. (optional)"
                        className="bg-[#061830] border border-white/15 rounded-xl px-3 py-2 text-white"
                      />
                      <input
                        type="date"
                        value={certForm.issueDate}
                        onChange={(e) => setCertForm({ ...certForm, issueDate: e.target.value })}
                        className="bg-[#061830] border border-white/15 rounded-xl px-3 py-2 text-white"
                      />
                    </div>
                    <input
                      type="text"
                      value={certForm.issuingAuthority}
                      onChange={(e) => setCertForm({ ...certForm, issuingAuthority: e.target.value })}
                      placeholder="Issuing Authority"
                      className="w-full bg-[#061830] border border-white/15 rounded-xl px-3 py-2 text-white"
                    />
                    <button
                      type="submit"
                      disabled={actionBusy}
                      className="w-full py-2.5 rounded-xl bg-emerald-600 text-white font-extrabold cursor-pointer"
                    >
                      Issue Verified Certificate
                    </button>
                  </form>

                  {activeBundle.certificates.length > 0 && (
                    <div className="lg:col-span-2 space-y-2">
                      <p className="font-bold text-slate-300">Certificates on File</p>
                      {activeBundle.certificates.map((cert) => (
                        <div key={cert.id} className="p-3 rounded-xl bg-[#020B18] border border-white/10 flex flex-wrap items-center justify-between gap-2">
                          <div>
                            <p className="font-bold text-white">{cert.certificateName}</p>
                            <p className="text-[11px] text-slate-400">
                              {cert.issuingAuthority} · {cert.issueDate}
                            </p>
                          </div>
                          <div className="flex items-center gap-2">
                            <span className="px-2 py-0.5 rounded bg-white/10 text-[10px] font-bold">
                              {cert.verificationStatus}
                            </span>
                            {cert.verificationStatus !== "Verified" && (
                              <button
                                type="button"
                                onClick={async () => {
                                  await verifyCadetCertificate(activeBundle.user.uid, cert.id, "Verified");
                                  notify("success", "Certificate marked Verified.");
                                  await refreshActiveBundle();
                                }}
                                className="px-2.5 py-1 rounded bg-emerald-600 text-white text-[10px] font-bold cursor-pointer"
                              >
                                Verify
                              </button>
                            )}
                          </div>
                        </div>
                      ))}
                    </div>
                  )}
                </div>
              )}

              {detailTab === "attendance" && (
                <div className="space-y-4 text-xs">
                  <form onSubmit={handleRecordAttendance} className="grid grid-cols-1 md:grid-cols-5 gap-3 p-4 rounded-2xl bg-[#020B18] border border-white/10">
                    <select
                      value={attendanceForm.eventType}
                      onChange={(e) => setAttendanceForm({ ...attendanceForm, eventType: e.target.value })}
                      className="bg-[#061830] border border-white/15 rounded-xl px-3 py-2 text-white"
                    >
                      {[
                        "Weekly Parade",
                        "Special Parade",
                        "Training Attendance",
                        "National Day",
                        "Victory Day",
                        "Independence Day",
                        "Volunteer Activity",
                        "Social Service",
                      ].map((t) => <option key={t} value={t}>{t}</option>)}
                    </select>
                    <input
                      type="text"
                      value={attendanceForm.eventTitle}
                      onChange={(e) => setAttendanceForm({ ...attendanceForm, eventTitle: e.target.value })}
                      placeholder="Event / Parade Title"
                      className="md:col-span-2 bg-[#061830] border border-white/15 rounded-xl px-3 py-2 text-white"
                    />
                    <input
                      type="date"
                      value={attendanceForm.date}
                      onChange={(e) => setAttendanceForm({ ...attendanceForm, date: e.target.value })}
                      className="bg-[#061830] border border-white/15 rounded-xl px-3 py-2 text-white"
                    />
                    <select
                      value={attendanceForm.status}
                      onChange={(e) => setAttendanceForm({ ...attendanceForm, status: e.target.value as any })}
                      className="bg-[#061830] border border-white/15 rounded-xl px-3 py-2 text-white"
                    >
                      <option value="Present">Present</option>
                      <option value="Late">Late</option>
                      <option value="Excused">Excused</option>
                      <option value="Absent">Absent</option>
                    </select>
                    <div className="md:col-span-5 flex justify-end">
                      <button
                        type="submit"
                        disabled={actionBusy}
                        className="px-5 py-2 rounded-xl bg-[#C5A059] text-[#002147] font-extrabold cursor-pointer"
                      >
                        Record Attendance
                      </button>
                    </div>
                  </form>

                  <div className="space-y-2 max-h-60 overflow-y-auto">
                    {activeBundle.attendance.map((a) => (
                      <div key={a.id} className="p-3 rounded-xl bg-[#020B18] border border-white/10 flex justify-between">
                        <span>
                          <strong className="text-white">{a.eventTitle}</strong> ({a.eventType})
                        </span>
                        <span className="font-mono text-[#C5A059]">
                          {a.date} · {a.status}
                        </span>
                      </div>
                    ))}
                  </div>
                </div>
              )}

              {detailTab === "achievements" && (
                <div className="space-y-4 text-xs">
                  <form onSubmit={handleAddAchievement} className="grid grid-cols-1 md:grid-cols-2 gap-3 p-4 rounded-2xl bg-[#020B18] border border-white/10">
                    <select
                      value={achievementForm.category}
                      onChange={(e) => setAchievementForm({ ...achievementForm, category: e.target.value as any })}
                      className="bg-[#061830] border border-white/15 rounded-xl px-3 py-2 text-white"
                    >
                      {[
                        "Award",
                        "Recognition",
                        "Competition",
                        "Leadership",
                        "Community Service",
                        "Special Contribution",
                      ].map((c) => <option key={c} value={c}>{c}</option>)}
                    </select>
                    <input
                      type="date"
                      value={achievementForm.date}
                      onChange={(e) => setAchievementForm({ ...achievementForm, date: e.target.value })}
                      className="bg-[#061830] border border-white/15 rounded-xl px-3 py-2 text-white"
                    />
                    <input
                      type="text"
                      required
                      value={achievementForm.title}
                      onChange={(e) => setAchievementForm({ ...achievementForm, title: e.target.value })}
                      placeholder="Achievement / Award Title"
                      className="bg-[#061830] border border-white/15 rounded-xl px-3 py-2 text-white"
                    />
                    <input
                      type="text"
                      value={achievementForm.awardedBy}
                      onChange={(e) => setAchievementForm({ ...achievementForm, awardedBy: e.target.value })}
                      placeholder="Awarded By"
                      className="bg-[#061830] border border-white/15 rounded-xl px-3 py-2 text-white"
                    />
                    <textarea
                      rows={2}
                      value={achievementForm.description}
                      onChange={(e) => setAchievementForm({ ...achievementForm, description: e.target.value })}
                      placeholder="Contribution details"
                      className="md:col-span-2 bg-[#061830] border border-white/15 rounded-xl px-3 py-2 text-white"
                    />
                    <div className="md:col-span-2 flex justify-end">
                      <button
                        type="submit"
                        disabled={actionBusy}
                        className="px-5 py-2 rounded-xl bg-[#C5A059] text-[#002147] font-extrabold cursor-pointer"
                      >
                        Add Verified Achievement
                      </button>
                    </div>
                  </form>
                </div>
              )}

              {detailTab === "documents" && (
                <div className="space-y-5 text-xs">
                  <form onSubmit={handleAdminUploadDoc} className="grid grid-cols-1 md:grid-cols-3 gap-3 p-4 rounded-2xl bg-[#020B18] border border-white/10">
                    <select
                      value={docForm.documentType}
                      onChange={(e) => setDocForm({ ...docForm, documentType: e.target.value as CadetDocumentCategory })}
                      className="bg-[#061830] border border-white/15 rounded-xl px-3 py-2 text-white"
                    >
                      {DOC_CATEGORIES.map((c) => <option key={c} value={c}>{c}</option>)}
                    </select>
                    <input
                      type="text"
                      required
                      value={docForm.title}
                      onChange={(e) => setDocForm({ ...docForm, title: e.target.value })}
                      placeholder="Document Title"
                      className="bg-[#061830] border border-white/15 rounded-xl px-3 py-2 text-white"
                    />
                    <input
                      type="file"
                      accept=".pdf,.jpg,.jpeg,.png,.webp"
                      onChange={handleAdminDocPick}
                      className="bg-[#061830] border border-white/15 rounded-xl px-3 py-2 text-slate-300"
                    />
                    <div className="md:col-span-3 flex justify-end">
                      <button
                        type="submit"
                        disabled={actionBusy || !docForm.fileUrl}
                        className="px-5 py-2 rounded-xl bg-[#C5A059] text-[#002147] font-extrabold cursor-pointer disabled:opacity-50"
                      >
                        Upload Approved Document
                      </button>
                    </div>
                  </form>

                  {activeBundle.documents.length > 0 && (
                    <div className="space-y-2">
                      <p className="font-bold text-slate-300">Vault Documents</p>
                      {activeBundle.documents.map((docItem) => (
                        <div key={docItem.id} className="p-3 rounded-xl bg-[#020B18] border border-white/10 flex flex-wrap items-center justify-between gap-2">
                          <div>
                            <p className="font-bold text-white">{docItem.title}</p>
                            <p className="text-[11px] text-slate-400">
                              {docItem.documentType} · {docItem.fileName}
                            </p>
                          </div>
                          <div className="flex items-center gap-2">
                            <span className="px-2 py-0.5 rounded bg-white/10 text-[10px] font-bold">
                              {docItem.approvalStatus}
                            </span>
                            {docItem.approvalStatus !== "Approved" && (
                              <button
                                type="button"
                                onClick={async () => {
                                  await reviewCadetDocument(activeBundle.user.uid, docItem.id, "Approved");
                                  notify("success", "Document approved.");
                                  await refreshActiveBundle();
                                }}
                                className="px-2.5 py-1 rounded bg-emerald-600 text-white text-[10px] font-bold cursor-pointer"
                              >
                                Approve
                              </button>
                            )}
                            {docItem.approvalStatus !== "Rejected" && (
                              <button
                                type="button"
                                onClick={async () => {
                                  await reviewCadetDocument(activeBundle.user.uid, docItem.id, "Rejected");
                                  notify("success", "Document rejected.");
                                  await refreshActiveBundle();
                                }}
                                className="px-2.5 py-1 rounded bg-rose-600 text-white text-[10px] font-bold cursor-pointer"
                              >
                                Reject
                              </button>
                            )}
                          </div>
                        </div>
                      ))}
                    </div>
                  )}

                  {activeBundle.activities.filter((a) => a.activityType === "profile_update_request").length > 0 && (
                    <div className="space-y-2">
                      <p className="font-bold text-slate-300">Official Update Requests</p>
                      {activeBundle.activities
                        .filter((a) => a.activityType === "profile_update_request")
                        .map((req) => (
                          <div key={req.id} className="p-3 rounded-xl bg-[#020B18] border border-white/10 flex flex-wrap items-center justify-between gap-2">
                            <div>
                              <p className="font-bold text-white">{req.title}</p>
                              <p className="text-[11px] text-slate-400">{req.details}</p>
                            </div>
                            <div className="flex items-center gap-2">
                              <span className="px-2 py-0.5 rounded bg-white/10 text-[10px] font-bold uppercase">
                                {req.status}
                              </span>
                              {req.status === "pending" && (
                                <>
                                  <button
                                    type="button"
                                    onClick={async () => {
                                      await reviewProfileUpdateRequest(req.id, "approved");
                                      notify("success", "Update request approved.");
                                      await refreshActiveBundle();
                                    }}
                                    className="px-2.5 py-1 rounded bg-emerald-600 text-white text-[10px] font-bold cursor-pointer"
                                  >
                                    Approve
                                  </button>
                                  <button
                                    type="button"
                                    onClick={async () => {
                                      await reviewProfileUpdateRequest(req.id, "rejected");
                                      notify("success", "Update request rejected.");
                                      await refreshActiveBundle();
                                    }}
                                    className="px-2.5 py-1 rounded bg-rose-600 text-white text-[10px] font-bold cursor-pointer"
                                  >
                                    Reject
                                  </button>
                                </>
                              )}
                            </div>
                          </div>
                        ))}
                    </div>
                  )}
                </div>
              )}
            </div>
          ) : null}
        </div>
      )}

      {/* TAB 3: CONFIGURABLE ORGANIZATIONAL LISTS */}
      {subTab === "org-config" && (
        <form
          onSubmit={handleSaveOrgConfig}
          className="bg-[#061830] border border-white/10 rounded-2xl p-6 space-y-5 text-xs"
        >
          <div>
            <h3 className="text-base font-extrabold text-white">
              Configurable BNCC Organizational Lists
            </h3>
            <p className="text-slate-400 mt-0.5">
              Enter one item per line. These lists control dropdown options during Cadet Designation, Promotions, and Directory filtering.
            </p>
          </div>

          <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-4 gap-4">
            {[
              { key: "wings", label: "BNCC Wings" },
              { key: "regiments", label: "Regiments" },
              { key: "battalions", label: "Battalions" },
              { key: "companies", label: "Companies" },
              { key: "institutions", label: "Institutions" },
              { key: "platoons", label: "Platoons" },
              { key: "ranks", label: "Official Ranks" },
              { key: "appointments", label: "Appointments" },
            ].map((field) => (
              <div key={field.key}>
                <label className="block font-bold text-[#C5A059] mb-1.5">{field.label}</label>
                <textarea
                  rows={5}
                  value={(orgDraft as any)[field.key]}
                  onChange={(e) =>
                    setOrgDraft((prev) => ({ ...prev, [field.key]: e.target.value }))
                  }
                  className="w-full bg-[#020B18] border border-white/15 rounded-xl p-3 text-white font-mono text-[11px] outline-none focus:border-[#C5A059]"
                />
              </div>
            ))}
          </div>

          <div className="flex justify-end">
            <button
              type="submit"
              disabled={savingOrg}
              className="min-h-[42px] px-6 py-2.5 rounded-xl bg-[#C5A059] hover:bg-[#d6b36c] text-[#002147] font-extrabold flex items-center gap-2 cursor-pointer"
            >
              {savingOrg ? <Loader2 size={15} className="animate-spin" /> : <Check size={15} />}
              <span>Save Organizational Configuration</span>
            </button>
          </div>
        </form>
      )}

      {/* TAB 4: ADMIN AUDIT LOGS */}
      {subTab === "audit" && (
        <div className="bg-[#061830] border border-white/10 rounded-2xl overflow-hidden">
          {auditLogs.length === 0 ? (
            <div className="p-10 text-center text-xs text-slate-400">
              No administrative Cadet audit records logged yet.
            </div>
          ) : (
            <div className="overflow-x-auto">
              <table className="w-full text-left text-xs">
                <thead className="bg-[#020B18] text-[10px] uppercase tracking-wider text-slate-400">
                  <tr>
                    <th className="px-4 py-3">Timestamp</th>
                    <th className="px-4 py-3">Administrator</th>
                    <th className="px-4 py-3">Action</th>
                    <th className="px-4 py-3">Target</th>
                    <th className="px-4 py-3">Details</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-white/10">
                  {auditLogs.map((log) => (
                    <tr key={log.id} className="hover:bg-white/[0.03]">
                      <td className="px-4 py-3 font-mono text-[11px] text-slate-400 whitespace-nowrap">
                        {log.timestamp ? new Date(log.timestamp).toLocaleString() : "—"}
                      </td>
                      <td className="px-4 py-3 font-bold text-white">{log.actorName}</td>
                      <td className="px-4 py-3 font-mono text-[#C5A059]">{log.action}</td>
                      <td className="px-4 py-3 font-mono text-slate-300">
                        {log.targetCadetNumber || log.targetUserId}
                      </td>
                      <td className="px-4 py-3 text-slate-300">{log.details}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}
        </div>
      )}

      {/* TAB 5: ID & NUMBER CORRECTION */}
      {subTab === "id-correction" && (
        <IdentityCorrectionTab
          currentActorUid={effectiveActorUid}
          onNotify={onNotify}
          onChanged={loadAllData}
        />
      )}

      <RecordDeletionModal
        open={Boolean(deletionTarget)}
        targetType="cadet_profile"
        targetId={deletionTarget?.userId || ""}
        initialMode={deletionTarget?.initialMode || "DELETE_USER_ACCOUNT"}
        canPermanentDelete={effectiveCanPermanentDelete}
        targetLabel={deletionTarget?.label}
        onClose={() => setDeletionTarget(null)}
        onDeleted={async (res) => {
          setDeletionTarget(null);
          if (activeBundle?.user?.uid === res.deletedUserId) {
            setActiveBundle(null);
          }
          await loadAllData();
          const msg =
            res.operation === "PERMANENT_DELETE_RECORD"
              ? `Permanently deleted Cadet record & linked account (Ref: ${res.deletionRefId}).`
              : `Deleted Cadet login account while preserving Central historical record (Ref: ${res.deletionRefId}).`;
          notify(
            res.firestoreSyncWarning ? "error" : "success",
            res.firestoreSyncWarning ? `${msg} Warning: ${res.firestoreSyncWarning}` : msg
          );
        }}
      />
    </div>
  );
};
