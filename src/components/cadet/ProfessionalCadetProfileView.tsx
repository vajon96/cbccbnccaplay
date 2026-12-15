import React, { useEffect, useState } from "react";
import { Link } from "react-router-dom";
import { QRCodeSVG } from "qrcode.react";
import {
  ShieldCheck,
  Award,
  Calendar,
  MapPin,
  Phone,
  Mail,
  GraduationCap,
  FileText,
  Upload,
  CheckCircle2,
  Clock,
  AlertTriangle,
  ExternalLink,
  Copy,
  Check,
  Edit3,
  Send,
  Printer,
  User,
  Lock,
  Loader2,
  X,
  Medal,
  Activity,
  History,
  Save,
  Camera,
  Database,
  Trash2,
} from "lucide-react";
import {
  CadetDocumentCategory,
  DynamicProfileBundle,
  UserPersonalProfile,
} from "../../types/cadetProfile";
import { CadetCertificatePortal } from "../certificates/CadetCertificatePortal";
import {
  removeCadetProfilePhoto,
  savePersonalProfile,
  uploadCadetDocument,
  uploadCadetProfilePhoto,
} from "../../services/cadetSystemService";
import { appRouteUrl, resolveMediaUrl } from "../../lib/api";
import { ProfilePhotoCropModal } from "./ProfilePhotoCropModal";
import { CadetProfileCorrectionPanel } from "./CadetProfileCorrectionPanel";
import { AccountSecurityPanel } from "../profile/AccountSecurityPanel";

interface ProfessionalCadetProfileViewProps {
  bundle: DynamicProfileBundle;
  canEditPersonal: boolean;
  isAdminView?: boolean;
  onRefresh: () => void | Promise<void>;
}

const DOC_CATEGORIES: CadetDocumentCategory[] = [
  "Cadet ID Documents",
  "Enrollment Documents",
  "Certificates",
  "Training Records",
  "Approval Letters",
  "Release or Discharge Documents",
  "Other Institutional Documents",
];

type SectionTabId =
  | "overview"
  | "service"
  | "training"
  | "attendance"
  | "certificates"
  | "vault"
  | "timeline"
  | "security";

export const ProfessionalCadetProfileView: React.FC<ProfessionalCadetProfileViewProps> = ({
  bundle,
  canEditPersonal,
  isAdminView = false,
  onRefresh,
}) => {
  const {
    user,
    userProfile,
    cadetProfile,
    historicalRecord,
    photoHistory = [],
    numberHistory = [],
    serviceRecords,
    rankHistory,
    trainingRecords,
    attendance,
    certificates,
    achievements,
    documents,
    activities,
  } = bundle;

  const [activeTab, setActiveTab] = useState<SectionTabId>("overview");
  const [copiedId, setCopiedId] = useState(false);
  const [feedback, setFeedback] = useState<{ type: "success" | "error"; text: string } | null>(null);

  // Personal + Education/Skills Edit State
  const [editingPersonal, setEditingPersonal] = useState(false);
  const [savingPersonal, setSavingPersonal] = useState(false);
  const [personalForm, setPersonalForm] = useState<UserPersonalProfile>({ ...userProfile });
  const [showPhotoModal, setShowPhotoModal] = useState(false);
  const [removingPhoto, setRemovingPhoto] = useState(false);

  useEffect(() => {
    setPersonalForm({ ...userProfile });
  }, [userProfile]);

  // Structured Profile Information Correction Modal Trigger
  const [showCorrectionModal, setShowCorrectionModal] = useState(false);

  // Digital Document Vault Upload Form
  const [showDocUpload, setShowDocUpload] = useState(false);
  const [docType, setDocType] = useState<CadetDocumentCategory>("Certificates");
  const [docTitle, setDocTitle] = useState("");
  const [docFile, setDocFile] = useState<{
    fileName: string;
    mimeType: string;
    sizeBytes: number;
    fileUrl: string;
  } | null>(null);
  const [uploadingDoc, setUploadingDoc] = useState(false);

  if (!cadetProfile) return null;

  const activeCadetNumber =
    cadetProfile.currentProfileCadetNumber || cadetProfile.cadetNumber;
  const officialCadetNumber =
    cadetProfile.officialCadetNumber ||
    historicalRecord?.officialCadetNumber ||
    historicalRecord?.cadetNumber ||
    cadetProfile.cadetNumber;
  const hasDualCadetNumber = Boolean(
    officialCadetNumber &&
      activeCadetNumber &&
      officialCadetNumber.toUpperCase() !== activeCadetNumber.toUpperCase()
  );

  const verifyPath = `/verify-cadet/${encodeURIComponent(
    cadetProfile.publicVerificationId || activeCadetNumber
  )}`;
  const verifyUrl = appRouteUrl(verifyPath);

  // Attendance statistics calculated strictly from real records
  const totalAttendance = attendance.length;
  const presentCount = attendance.filter((a) => a.status === "Present").length;
  const lateCount = attendance.filter((a) => a.status === "Late").length;
  const excusedCount = attendance.filter((a) => a.status === "Excused").length;
  const absentCount = attendance.filter((a) => a.status === "Absent").length;
  const attendanceRate =
    totalAttendance > 0
      ? Math.round(((presentCount + lateCount) / totalAttendance) * 100)
      : null;

  // Profile completion calculation
  const completionChecks = [
    cadetProfile.photoUrl || personalForm.photoURL,
    personalForm.dob,
    personalForm.bloodGroup,
    personalForm.phone,
    personalForm.emergencyContactPhone,
    personalForm.presentAddress,
    personalForm.educationalQualification,
    personalForm.skills?.leadership || personalForm.skills?.computer,
  ];
  const completionPct = Math.round(
    (completionChecks.filter((v) => Boolean(String(v || "").trim())).length /
      completionChecks.length) *
      100
  );

  const personalPhotoRaw =
    cadetProfile.personalPhotoUrl !== undefined
      ? cadetProfile.personalPhotoUrl
      : personalForm.personalPhotoUrl !== undefined
      ? personalForm.personalPhotoUrl
      : user.personalPhotoUrl || "";
  const originalPhotoRaw =
    cadetProfile.originalPhotoUrl ||
    historicalRecord?.originalPhotoUrl ||
    historicalRecord?.profilePhotoUrl ||
    "";
  // Strict precedence: User Profile Photo -> Central Database Photo -> Default Avatar
  const activePhotoRaw = personalPhotoRaw || originalPhotoRaw || "";
  const photoSrc = resolveMediaUrl(activePhotoRaw);
  const personalPhotoSrc = resolveMediaUrl(personalPhotoRaw);
  const originalPhotoSrc = resolveMediaUrl(originalPhotoRaw);
  const activePhotoSourceLabel = personalPhotoRaw
    ? "Using User Profile Photo"
    : originalPhotoRaw
    ? "Using Central Database Photo"
    : "Default Profile Avatar";
  const orNotProvided = (v?: string | null) =>
    v && String(v).trim() ? String(v).trim() : "Not Provided";

  const handleSaveCroppedPhoto = async (payload: {
    fileName: string;
    mimeType: string;
    dataBase64: string;
  }) => {
    const res = await uploadCadetProfilePhoto(user.uid, payload);
    setPersonalForm((prev) => ({
      ...prev,
      personalPhotoUrl: res.photoUrl,
      photoURL: res.photoUrl,
    }));
    setFeedback({
      type: "success",
      text: "Personal profile photograph updated. Central Database Photo remains permanently preserved.",
    });
    await onRefresh();
  };

  const handleRemovePersonalPhoto = async () => {
    setRemovingPhoto(true);
    setFeedback(null);
    try {
      const res = await removeCadetProfilePhoto(user.uid);
      setPersonalForm((prev) => ({
        ...prev,
        personalPhotoUrl: "",
        photoURL: res.photoUrl || "",
      }));
      setFeedback({
        type: "success",
        text: originalPhotoRaw
          ? "Personal profile photograph removed. Display reverted to Central Database Photo."
          : "Personal profile photograph removed. Default profile avatar restored.",
      });
      await onRefresh();
    } catch (err: any) {
      setFeedback({
        type: "error",
        text: err?.message || "Could not remove personal profile photograph.",
      });
    } finally {
      setRemovingPhoto(false);
    }
  };

  const handleCopyVerifyLink = async () => {
    try {
      await navigator.clipboard.writeText(verifyUrl);
      setCopiedId(true);
      setTimeout(() => setCopiedId(false), 2000);
    } catch {
      // Ignore clipboard failure
    }
  };

  const handleSavePersonal = async (e: React.FormEvent) => {
    e.preventDefault();
    setSavingPersonal(true);
    setFeedback(null);
    try {
      const saved = await savePersonalProfile(user.uid, personalForm);
      setPersonalForm(saved);
      setEditingPersonal(false);
      setFeedback({ type: "success", text: "Personal & educational records saved." });
      await onRefresh();
    } catch (err: any) {
      setFeedback({ type: "error", text: err?.message || "Could not update personal details." });
    } finally {
      setSavingPersonal(false);
    }
  };

  const handleDocumentFileSelect = (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (!file) return;
    const allowed = ["application/pdf", "image/jpeg", "image/png", "image/webp"];
    if (!allowed.includes(file.type)) {
      setFeedback({ type: "error", text: "Only PDF, JPG, PNG, and WEBP files are allowed." });
      return;
    }
    if (file.size > 350 * 1024) {
      setFeedback({ type: "error", text: "Document must be 350 KB or smaller." });
      return;
    }
    const reader = new FileReader();
    reader.onload = () => {
      if (typeof reader.result === "string") {
        setDocFile({
          fileName: file.name,
          mimeType: file.type,
          sizeBytes: file.size,
          fileUrl: reader.result,
        });
      }
    };
    reader.readAsDataURL(file);
  };

  const handleUploadDocument = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!docTitle.trim() || !docFile) return;
    setUploadingDoc(true);
    setFeedback(null);
    try {
      await uploadCadetDocument(user.uid, {
        documentType: docType,
        title: docTitle.trim(),
        ...docFile,
        approvalStatus: isAdminView ? "Approved" : "Pending",
      });
      setDocTitle("");
      setDocFile(null);
      setShowDocUpload(false);
      setFeedback({
        type: "success",
        text: isAdminView
          ? "Document uploaded and approved."
          : "Document uploaded to Digital Vault (Pending Admin approval).",
      });
      await onRefresh();
    } catch (err: any) {
      setFeedback({ type: "error", text: err?.message || "Document upload failed." });
    } finally {
      setUploadingDoc(false);
    }
  };

  const statusTone =
    cadetProfile.cadetStatus === "Active Cadet"
      ? "bg-emerald-500/20 text-emerald-200 border-emerald-400/40"
      : cadetProfile.cadetStatus === "Ex-Cadet"
      ? "bg-[#C5A059]/25 text-[#f7dca1] border-[#C5A059]/50"
      : cadetProfile.cadetStatus === "Suspended" || cadetProfile.cadetStatus === "Inactive"
      ? "bg-rose-500/20 text-rose-200 border-rose-400/40"
      : "bg-amber-500/20 text-amber-200 border-amber-400/40";

  return (
    <div className="max-w-7xl mx-auto px-4 sm:px-6 py-8 space-y-6 text-slate-900">
      {/* Lifecycle Alert Banner when Ex-Cadet / Suspended / Pending */}
      {cadetProfile.cadetStatus !== "Active Cadet" && (
        <div
          className={`rounded-2xl px-5 py-4 border text-xs flex flex-col sm:flex-row sm:items-center justify-between gap-3 ${
            cadetProfile.cadetStatus === "Ex-Cadet"
              ? "bg-amber-50 border-amber-200 text-amber-900"
              : cadetProfile.cadetStatus === "Suspended" || cadetProfile.cadetStatus === "Inactive"
              ? "bg-rose-50 border-rose-200 text-rose-900"
              : "bg-sky-50 border-sky-200 text-sky-900"
          }`}
        >
          <div className="flex items-start gap-2.5">
            <AlertTriangle size={16} className="shrink-0 mt-0.5" />
            <div>
              <p className="font-extrabold">
                Service Lifecycle Status: {cadetProfile.cadetStatus}
              </p>
              <p className="opacity-85 mt-0.5">
                {cadetProfile.cadetStatus === "Ex-Cadet"
                  ? "This Cadet has completed active BNCC service. All rank history, training, attendance, and certificates remain permanently archived."
                  : cadetProfile.cadetStatus === "Pending Cadet Verification"
                  ? "Official Cadet profile is awaiting final verification by Platoon Administration."
                  : "Active Cadet privileges are currently paused. Historical service records and original User ID remain preserved."}
              </p>
            </div>
          </div>
          {cadetProfile.endDate && (
            <span className="font-mono tabular-nums font-bold shrink-0">
              Completed: {cadetProfile.endDate}
            </span>
          )}
        </div>
      )}

      {/* SECTION A: DIGITAL CADET IDENTITY HEADER + IDENTITY CARD */}
      <section className="bg-white rounded-2xl border border-slate-200 shadow-sm overflow-hidden">
        <div className="bg-[#002147] text-white p-6 sm:p-8">
          <div className="flex flex-col lg:flex-row justify-between gap-6">
            {/* Identity Summary */}
            <div className="flex flex-col sm:flex-row items-start sm:items-center gap-5 min-w-0">
              <div className="flex flex-col items-center gap-2 shrink-0">
                <div className="w-24 h-28 rounded-xl bg-white/10 border-2 border-[#C5A059] overflow-hidden flex items-center justify-center shadow-lg">
                  {photoSrc ? (
                    <img
                      src={photoSrc}
                      alt={cadetProfile.fullNameEnglish}
                      className="w-full h-full object-cover"
                      referrerPolicy="no-referrer"
                    />
                  ) : (
                    <User size={36} className="text-[#C5A059]" />
                  )}
                </div>
                {(canEditPersonal || isAdminView) && (
                  <div className="flex flex-col items-center gap-1">
                    <button
                      type="button"
                      onClick={() => setShowPhotoModal(true)}
                      className="px-2.5 py-1 rounded-lg bg-[#C5A059] hover:bg-[#d4b068] text-[#002147] text-[10px] font-extrabold flex items-center gap-1 shadow-sm cursor-pointer whitespace-nowrap"
                    >
                      <Camera size={11} />
                      <span>{personalPhotoRaw ? "Change Profile Photo" : "Upload Profile Photo"}</span>
                    </button>
                    {personalPhotoRaw && (
                      <button
                        type="button"
                        disabled={removingPhoto}
                        onClick={() => void handleRemovePersonalPhoto()}
                        className="px-2 py-0.5 rounded-md bg-rose-500/20 hover:bg-rose-500/35 border border-rose-400/35 text-[10px] font-bold text-rose-200 flex items-center gap-1 cursor-pointer whitespace-nowrap disabled:opacity-50"
                      >
                        {removingPhoto ? <Loader2 size={10} className="animate-spin" /> : <Trash2 size={10} />}
                        <span>{removingPhoto ? "Removing..." : "Remove Photo"}</span>
                      </button>
                    )}
                  </div>
                )}
              </div>

              <div className="min-w-0 space-y-1.5">
                <div className="flex flex-wrap items-center gap-2">
                  <span
                    className={`inline-flex items-center gap-1.5 px-2.5 py-0.5 rounded-md border text-[11px] font-bold uppercase tracking-wider ${statusTone}`}
                  >
                    <ShieldCheck size={12} />
                    <span>{cadetProfile.cadetStatus}</span>
                  </span>
                  <span className="text-xs font-mono tabular-nums text-[#f2d085] font-bold">
                    Current Cadet No: {activeCadetNumber}
                  </span>
                  <span
                    className="inline-flex items-center gap-1 px-2 py-0.5 rounded bg-white/10 border border-white/15 text-[10px] font-mono text-slate-200"
                    title="Official Historical Cadet Number is permanently preserved and read-only for users"
                  >
                    <Lock size={10} className="text-[#C5A059]" />
                    Official Historical No: {officialCadetNumber} (READ ONLY)
                  </span>
                  {(cadetProfile.idCardNumber || historicalRecord?.idCardNumber) && (
                    <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded bg-emerald-500/20 border border-emerald-400/35 text-[10px] font-mono font-bold text-emerald-200">
                      ID Card: {cadetProfile.idCardNumber || historicalRecord?.idCardNumber}
                    </span>
                  )}
                  <span className="text-xs text-slate-300 font-mono tabular-nums">
                    · UID: {cadetProfile.permanentUserId}
                  </span>
                </div>

                <h1 className="text-2xl sm:text-3xl font-extrabold text-white tracking-tight">
                  {cadetProfile.fullNameEnglish}
                </h1>
                {(cadetProfile.fullNameBangla || personalForm.fullNameBangla) && (
                  <p className="text-base text-slate-200 font-bengali">
                    {cadetProfile.fullNameBangla || personalForm.fullNameBangla}
                  </p>
                )}

                <p className="text-xs sm:text-sm text-[#f3d492] font-semibold flex flex-wrap items-center gap-2">
                  <span>{cadetProfile.currentRank}</span>
                  {cadetProfile.currentAppointment && (
                    <>
                      <span>·</span>
                      <span>{cadetProfile.currentAppointment}</span>
                    </>
                  )}
                  <span>·</span>
                  <span>{cadetProfile.wing} Wing</span>
                  <span>·</span>
                  <span>{cadetProfile.battalion}</span>
                </p>

                <p className="text-xs text-slate-300">
                  {cadetProfile.regiment} · {cadetProfile.company} · {cadetProfile.platoon} ·{" "}
                  {cadetProfile.institution}
                </p>
              </div>
            </div>

            {/* Digital Verification QR & Actions */}
            <div className="flex flex-col sm:flex-row lg:flex-col items-start sm:items-center lg:items-end justify-between gap-4 shrink-0">
              <div className="bg-white p-2.5 rounded-xl flex items-center gap-3 text-slate-900 shadow-md">
                <QRCodeSVG value={verifyUrl} size={68} level="M" />
                <div className="pr-1 space-y-0.5 text-[11px]">
                  <p className="font-extrabold uppercase tracking-wider text-[#002147]">
                    {cadetProfile.verificationStatus === "Verified"
                      ? "Verified BNCC ID"
                      : cadetProfile.verificationStatus}
                  </p>
                  <p className="font-mono tabular-nums font-bold text-slate-700">
                    {cadetProfile.publicVerificationId}
                  </p>
                  <p className="text-[10px] text-slate-500">
                    Joined: <span className="font-mono tabular-nums">{cadetProfile.joiningDate}</span>
                  </p>
                </div>
              </div>

              <div className="flex flex-wrap items-center gap-2">
                <button
                  type="button"
                  onClick={() => void handleCopyVerifyLink()}
                  className="min-h-[38px] px-3 py-1.5 rounded-lg bg-white/10 hover:bg-white/20 border border-white/15 text-xs font-semibold text-white flex items-center gap-1.5 cursor-pointer"
                >
                  {copiedId ? <Check size={13} className="text-emerald-300" /> : <Copy size={13} className="text-[#C5A059]" />}
                  <span>{copiedId ? "Copied" : "Verify Link"}</span>
                </button>
                <Link
                  to={verifyPath}
                  className="min-h-[38px] px-3 py-1.5 rounded-lg bg-white/10 hover:bg-white/20 border border-white/15 text-xs font-semibold text-white flex items-center gap-1.5"
                >
                  <ExternalLink size={13} className="text-[#C5A059]" />
                  <span>Public Card</span>
                </Link>
                <button
                  type="button"
                  onClick={() => window.print()}
                  className="min-h-[38px] px-3 py-1.5 rounded-lg bg-[#C5A059] hover:bg-[#b59048] text-[#002147] text-xs font-extrabold flex items-center gap-1.5 cursor-pointer"
                >
                  <Printer size={13} />
                  <span>Print Card</span>
                </button>
              </div>
            </div>
          </div>
        </div>

        {/* Sub-Navigation & Completion Bar */}
        <div className="px-6 py-3 bg-slate-50 border-t border-slate-200 flex flex-col lg:flex-row lg:items-center justify-between gap-3">
          <div className="flex flex-wrap items-center gap-1.5">
            {(
              [
                { id: "overview", label: "Identity & Personal" },
                { id: "service", label: "Service & Ranks" },
                { id: "training", label: "Training & Awards" },
                { id: "attendance", label: "Attendance & Activities" },
                { id: "certificates", label: "Certificates" },
                { id: "vault", label: "Document Vault" },
                { id: "timeline", label: "Service Timeline" },
                { id: "security", label: "Account Security" },
              ] as Array<{ id: SectionTabId; label: string }>
            ).map((tab) => (
              <button
                key={tab.id}
                type="button"
                onClick={() => setActiveTab(tab.id)}
                className={`px-3.5 py-2 rounded-lg text-xs font-bold transition-colors cursor-pointer ${
                  activeTab === tab.id
                    ? "bg-[#002147] text-white"
                    : "text-slate-600 hover:text-[#002147] hover:bg-slate-200/70"
                }`}
              >
                {tab.label}
              </button>
            ))}
          </div>

          <div className="flex flex-wrap items-center gap-4 text-xs">
            <div className="flex items-center gap-2">
              <span className="text-slate-500 font-semibold">Profile Completion</span>
              <span className="font-mono tabular-nums font-extrabold text-[#002147]">
                {completionPct}%
              </span>
            </div>
            {canEditPersonal && !isAdminView && (
              <button
                type="button"
                onClick={() => setShowCorrectionModal(true)}
                className="px-3 py-1.5 rounded-lg border border-[#002147] text-[#002147] hover:bg-[#002147] hover:text-white font-bold transition-colors cursor-pointer"
              >
                Request Information Correction
              </button>
            )}
          </div>
        </div>
      </section>

      {feedback && (
        <div
          className={`px-4 py-3 rounded-xl border text-xs font-semibold flex items-center justify-between ${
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

      {/* TAB 1: IDENTITY, PERSONAL INFO (B), EDUCATION & SKILLS (I) */}
      {activeTab === "overview" && (
        <div className="grid grid-cols-1 lg:grid-cols-3 gap-6">
          {/* Left 2 Columns */}
          <div className="lg:col-span-2 space-y-6">
            {/* Section B: Personal Information (Private) */}
            <section className="bg-white rounded-2xl border border-slate-200 shadow-sm p-6 space-y-4">
              <div className="flex flex-wrap items-center justify-between gap-2 border-b border-slate-100 pb-3">
                <div>
                  <h2 className="text-sm font-extrabold uppercase tracking-wider text-[#002147] flex items-center gap-2">
                    <Lock size={15} className="text-[#C5A059]" />
                    <span>Personal Information (Restricted Access)</span>
                  </h2>
                  <p className="text-[11px] text-slate-500 mt-0.5">
                    Protected private records visible only to the Cadet and authorized Platoon Administrators.
                  </p>
                </div>
                {canEditPersonal && !editingPersonal && (
                  <button
                    type="button"
                    onClick={() => setEditingPersonal(true)}
                    className="px-3 py-1.5 rounded-lg border border-slate-300 hover:border-[#002147] text-xs font-bold text-[#002147] flex items-center gap-1.5 cursor-pointer"
                  >
                    <Edit3 size={13} />
                    <span>Edit Personal Info</span>
                  </button>
                )}
              </div>

              {editingPersonal ? (
                <form onSubmit={handleSavePersonal} className="space-y-4 text-xs">
                  <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
                    <label className="space-y-1">
                      <span className="font-bold text-slate-700">Date of Birth</span>
                      <input
                        type="date"
                        value={personalForm.dob || ""}
                        onChange={(e) => setPersonalForm({ ...personalForm, dob: e.target.value })}
                        className="w-full px-3 py-2 rounded-lg border border-slate-300"
                      />
                    </label>
                    <label className="space-y-1">
                      <span className="font-bold text-slate-700">Blood Group</span>
                      <select
                        value={personalForm.bloodGroup || ""}
                        onChange={(e) =>
                          setPersonalForm({ ...personalForm, bloodGroup: e.target.value })
                        }
                        className="w-full px-3 py-2 rounded-lg border border-slate-300"
                      >
                        <option value="">Select</option>
                        {["A+", "A-", "B+", "B-", "AB+", "AB-", "O+", "O-"].map((bg) => (
                          <option key={bg} value={bg}>
                            {bg}
                          </option>
                        ))}
                      </select>
                    </label>
                    <label className="space-y-1">
                      <span className="font-bold text-slate-700">Phone</span>
                      <input
                        type="text"
                        value={personalForm.phone || ""}
                        onChange={(e) => setPersonalForm({ ...personalForm, phone: e.target.value })}
                        className="w-full px-3 py-2 rounded-lg border border-slate-300"
                      />
                    </label>
                    <label className="space-y-1">
                      <span className="font-bold text-slate-700">Emergency Contact Name</span>
                      <input
                        type="text"
                        value={personalForm.emergencyContactName || ""}
                        onChange={(e) =>
                          setPersonalForm({ ...personalForm, emergencyContactName: e.target.value })
                        }
                        className="w-full px-3 py-2 rounded-lg border border-slate-300"
                      />
                    </label>
                    <label className="space-y-1">
                      <span className="font-bold text-slate-700">Emergency Contact Phone</span>
                      <input
                        type="text"
                        value={personalForm.emergencyContactPhone || ""}
                        onChange={(e) =>
                          setPersonalForm({ ...personalForm, emergencyContactPhone: e.target.value })
                        }
                        className="w-full px-3 py-2 rounded-lg border border-slate-300"
                      />
                    </label>
                    <label className="space-y-1">
                      <span className="font-bold text-slate-700">Educational Qualification</span>
                      <input
                        type="text"
                        value={personalForm.educationalQualification || ""}
                        onChange={(e) =>
                          setPersonalForm({
                            ...personalForm,
                            educationalQualification: e.target.value,
                          })
                        }
                        className="w-full px-3 py-2 rounded-lg border border-slate-300"
                      />
                    </label>
                    <label className="space-y-1">
                      <span className="font-bold text-slate-700">Department</span>
                      <input
                        type="text"
                        value={personalForm.department || ""}
                        onChange={(e) =>
                          setPersonalForm({ ...personalForm, department: e.target.value })
                        }
                        className="w-full px-3 py-2 rounded-lg border border-slate-300"
                      />
                    </label>
                    <label className="space-y-1">
                      <span className="font-bold text-slate-700">Academic Session</span>
                      <input
                        type="text"
                        value={personalForm.academicSession || ""}
                        onChange={(e) =>
                          setPersonalForm({ ...personalForm, academicSession: e.target.value })
                        }
                        className="w-full px-3 py-2 rounded-lg border border-slate-300"
                      />
                    </label>
                    <label className="space-y-1 sm:col-span-2">
                      <span className="font-bold text-slate-700">Present Address</span>
                      <input
                        type="text"
                        value={personalForm.presentAddress || ""}
                        onChange={(e) =>
                          setPersonalForm({ ...personalForm, presentAddress: e.target.value })
                        }
                        className="w-full px-3 py-2 rounded-lg border border-slate-300"
                      />
                    </label>
                    <label className="space-y-1 sm:col-span-2">
                      <span className="font-bold text-slate-700">Permanent Address</span>
                      <input
                        type="text"
                        value={personalForm.permanentAddress || ""}
                        onChange={(e) =>
                          setPersonalForm({ ...personalForm, permanentAddress: e.target.value })
                        }
                        className="w-full px-3 py-2 rounded-lg border border-slate-300"
                      />
                    </label>
                    <label className="space-y-1">
                      <span className="font-bold text-slate-700">Leadership & Drill Skills</span>
                      <input
                        type="text"
                        value={personalForm.skills?.leadership || ""}
                        onChange={(e) =>
                          setPersonalForm({
                            ...personalForm,
                            skills: { ...(personalForm.skills || {}), leadership: e.target.value },
                          })
                        }
                        className="w-full px-3 py-2 rounded-lg border border-slate-300"
                      />
                    </label>
                    <label className="space-y-1">
                      <span className="font-bold text-slate-700">First Aid / Computer Skills</span>
                      <input
                        type="text"
                        value={personalForm.skills?.firstAid || ""}
                        onChange={(e) =>
                          setPersonalForm({
                            ...personalForm,
                            skills: { ...(personalForm.skills || {}), firstAid: e.target.value },
                          })
                        }
                        className="w-full px-3 py-2 rounded-lg border border-slate-300"
                      />
                    </label>
                  </div>
                  <div className="flex justify-end gap-2">
                    <button
                      type="button"
                      onClick={() => setEditingPersonal(false)}
                      className="px-4 py-2 rounded-lg border border-slate-300 font-bold cursor-pointer"
                    >
                      Cancel
                    </button>
                    <button
                      type="submit"
                      disabled={savingPersonal}
                      className="px-4 py-2 rounded-lg bg-[#002147] text-white font-bold flex items-center gap-1.5 cursor-pointer disabled:opacity-50"
                    >
                      {savingPersonal ? <Loader2 size={13} className="animate-spin" /> : <Save size={13} />}
                      <span>Save Changes</span>
                    </button>
                  </div>
                </form>
              ) : (
                <div className="grid grid-cols-1 sm:grid-cols-2 gap-3.5 text-xs">
                  <FieldCard label="Date of Birth" value={orNotProvided(personalForm.dob || cadetProfile.dob || historicalRecord?.dateOfBirth || user.dob)} />
                  <FieldCard label="Gender" value={orNotProvided(personalForm.gender || cadetProfile.gender || historicalRecord?.gender)} />
                  <FieldCard label="Blood Group" value={orNotProvided(personalForm.bloodGroup || cadetProfile.bloodGroup || historicalRecord?.bloodGroup)} />
                  <FieldCard
                    label="Contact Phone"
                    value={orNotProvided(personalForm.phone || cadetProfile.mobileNumber || historicalRecord?.mobileNumber || user.phone)}
                    icon={<Phone size={12} />}
                  />
                  <FieldCard
                    label="Account Email"
                    value={orNotProvided(user.email || personalForm.email || cadetProfile.emailAddress)}
                    icon={<Mail size={12} />}
                  />
                  <FieldCard
                    label="Guardian / Emergency Contact"
                    value={
                      personalForm.emergencyContactPhone || historicalRecord?.guardianContact
                        ? `${personalForm.emergencyContactName ? `${personalForm.emergencyContactName} · ` : ""}${
                            personalForm.emergencyContactPhone || historicalRecord?.guardianContact
                          }`
                        : "Not Provided"
                    }
                  />
                  <FieldCard
                    label="Father's Name"
                    value={orNotProvided(historicalRecord?.fatherName || cadetProfile.fatherName || personalForm.fatherName || user.fatherName)}
                  />
                  <FieldCard
                    label="Mother's Name"
                    value={orNotProvided(historicalRecord?.motherName || cadetProfile.motherName || personalForm.motherName || user.motherName)}
                  />
                  <FieldCard
                    label="Present Address"
                    value={orNotProvided(personalForm.presentAddress || cadetProfile.presentAddress || historicalRecord?.fullAddress)}
                    icon={<MapPin size={12} />}
                  />
                  <FieldCard
                    label="Permanent Address"
                    value={orNotProvided(personalForm.permanentAddress || cadetProfile.permanentAddress || historicalRecord?.fullAddress)}
                    icon={<MapPin size={12} />}
                  />
                </div>
              )}
            </section>

            {/* Synchronized Historical Central Database & Provenance Archive */}
            {historicalRecord && (
              <section className="bg-white rounded-2xl border border-slate-200 shadow-sm p-6 space-y-4">
                <div className="flex flex-wrap items-center justify-between gap-2 border-b border-slate-100 pb-3">
                  <div>
                    <h2 className="text-sm font-extrabold uppercase tracking-wider text-[#002147] flex items-center gap-2">
                      <Database size={15} className="text-[#C5A059]" />
                      <span>Synchronized Historical Central Database Record</span>
                    </h2>
                    <p className="text-[11px] text-slate-500 mt-0.5">
                      Automatically synchronized from verified historical BNCC archives. Original records remain intact until administrator-approved updates.
                    </p>
                  </div>
                  <span className="px-2.5 py-1 rounded-lg bg-emerald-50 border border-emerald-200 text-[10px] font-bold text-emerald-800 uppercase">
                    Linked · {historicalRecord.batch || "Historical"}
                  </span>
                </div>

                <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-3 text-xs">
                  <FieldCard
                    label="Official Historical Cadet No. (Read-Only)"
                    value={orNotProvided(officialCadetNumber)}
                    mono
                    icon={<Lock size={11} className="text-amber-600" />}
                  />
                  <FieldCard
                    label="Current Profile Cadet No. (Admin Controlled)"
                    value={orNotProvided(activeCadetNumber)}
                    mono
                  />
                  <FieldCard label="Previous / Ex-Cadet No." value={orNotProvided(historicalRecord.exCadetNumber)} mono />
                  <FieldCard label="Historical Full Name" value={orNotProvided(historicalRecord.fullName)} />
                  <FieldCard label="Batch" value={orNotProvided(historicalRecord.batch)} />
                  <FieldCard label="Wing" value={orNotProvided(historicalRecord.wing)} />
                  <FieldCard label="Rank" value={orNotProvided(historicalRecord.rank)} />
                  <FieldCard label="Previous BNCC Status" value={orNotProvided(historicalRecord.currentOrFormerStatus)} />
                  <FieldCard label="Platoon Responsibility" value={orNotProvided(historicalRecord.platoonResponsibility)} />
                  <FieldCard label="Previous Designation" value={orNotProvided(historicalRecord.previousDesignation)} />
                  <FieldCard label="Service Period" value={orNotProvided(historicalRecord.servicePeriod)} />
                  <FieldCard label="Historical Email" value={orNotProvided(historicalRecord.emailAddress)} />
                  <FieldCard label="Historical Mobile" value={orNotProvided(historicalRecord.mobileNumber)} mono />
                  <FieldCard label="Division" value={orNotProvided(historicalRecord.division)} />
                  <FieldCard label="District" value={orNotProvided(historicalRecord.district)} />
                  <FieldCard label="Upazila" value={orNotProvided(historicalRecord.upazila)} />
                  <FieldCard label="Certificate Info" value={orNotProvided(historicalRecord.certificateInfo)} />
                  <FieldCard label="Additional Service Records" value={orNotProvided(historicalRecord.additionalServiceRecords)} />
                  <FieldCard label="Additional Notes" value={orNotProvided(historicalRecord.additionalNotes)} />
                </div>
              </section>
            )}

            {/* Section I: Education & Skills */}
            <section className="bg-white rounded-2xl border border-slate-200 shadow-sm p-6 space-y-4">
              <h2 className="text-sm font-extrabold uppercase tracking-wider text-[#002147] flex items-center gap-2">
                <GraduationCap size={16} className="text-[#C5A059]" />
                <span>Education & Skills</span>
              </h2>
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3.5 text-xs">
                <FieldCard
                  label="Current Institution"
                  value={orNotProvided(personalForm.institution || cadetProfile.institution)}
                />
                <FieldCard
                  label="Educational Qualification"
                  value={orNotProvided(personalForm.educationalQualification)}
                />
                <FieldCard label="Department" value={orNotProvided(personalForm.department || historicalRecord?.departmentOrGroup)} />
                <FieldCard
                  label="Academic Session / Batch"
                  value={orNotProvided(personalForm.academicSession || historicalRecord?.batch)}
                />
                <FieldCard
                  label="Leadership & Command"
                  value={orNotProvided(personalForm.skills?.leadership)}
                />
                <FieldCard
                  label="Communication"
                  value={orNotProvided(personalForm.skills?.communication)}
                />
                <FieldCard
                  label="Computer Skills"
                  value={orNotProvided(personalForm.skills?.computer)}
                />
                <FieldCard
                  label="First Aid & Emergency Response"
                  value={orNotProvided(personalForm.skills?.firstAid)}
                />
              </div>
            </section>
          </div>

          {/* Right Column: Quick Summary & Official Update Requests */}
          <div className="space-y-6">
            {/* Digital Institutional ID Preview */}
            <section className="bg-white rounded-2xl border border-slate-200 shadow-sm p-5 space-y-4">
              <div className="flex items-center justify-between gap-2">
                <h2 className="text-xs font-extrabold uppercase tracking-wider text-[#002147]">
                  Official Digital Cadet Card
                </h2>
                {(canEditPersonal || isAdminView) && (
                  <button
                    type="button"
                    onClick={() => setShowPhotoModal(true)}
                    className="text-[11px] font-bold text-[#002147] hover:underline flex items-center gap-1 cursor-pointer"
                  >
                    <Camera size={12} className="text-[#C5A059]" />
                    Change Photo
                  </button>
                )}
              </div>
              <div className="rounded-xl border border-[#C5A059]/60 bg-gradient-to-br from-[#002147] via-[#062952] to-[#001630] p-4 text-white space-y-3">
                <div className="flex items-center justify-between border-b border-white/15 pb-2">
                  <div>
                    <p className="text-[10px] font-bold uppercase tracking-[0.2em] text-[#C5A059]">
                      BANGLADESH NATIONAL CADET CORPS
                    </p>
                    <p className="text-[11px] font-semibold text-slate-200">
                      {cadetProfile.regiment} · {cadetProfile.battalion}
                    </p>
                  </div>
                  <ShieldCheck size={18} className="text-[#C5A059]" />
                </div>
                <div className="flex items-center gap-3">
                  <div className="w-14 h-16 rounded-lg bg-white/10 border border-[#C5A059]/70 overflow-hidden shrink-0">
                    {photoSrc ? (
                      <img
                        src={photoSrc}
                        alt={cadetProfile.fullNameEnglish}
                        className="w-full h-full object-cover"
                        referrerPolicy="no-referrer"
                      />
                    ) : (
                      <div className="w-full h-full flex items-center justify-center">
                        <User size={20} className="text-[#C5A059]" />
                      </div>
                    )}
                  </div>
                  <div className="min-w-0 text-xs space-y-0.5">
                    <p className="font-extrabold text-sm truncate">{cadetProfile.fullNameEnglish}</p>
                    <p className="text-[#f2d085] font-bold">{cadetProfile.currentRank}</p>
                    <p className="font-mono tabular-nums text-[11px] text-slate-200">
                      Current No: {activeCadetNumber}
                    </p>
                    {hasDualCadetNumber && (
                      <p className="font-mono tabular-nums text-[10px] text-slate-300">
                        Historical No: {officialCadetNumber}
                      </p>
                    )}
                  </div>
                </div>
                <div className="flex items-center justify-between pt-2 border-t border-white/15 text-[10px] text-slate-300">
                  <span>{cadetProfile.institution}</span>
                  <span className="font-mono tabular-nums">{cadetProfile.joiningDate}</span>
                </div>
              </div>
            </section>

            {/* Dual Photograph Storage: Central Database Photo (Read-Only) vs User Profile Photo */}
            <section className="bg-white rounded-2xl border border-slate-200 shadow-sm p-5 space-y-3">
              <div className="flex items-center justify-between gap-2">
                <h2 className="text-xs font-extrabold uppercase tracking-wider text-[#002147]">
                  Dual Photograph Storage
                </h2>
                <span className="px-2 py-0.5 rounded-md bg-slate-100 border border-slate-200 text-[10px] font-bold text-[#002147]">
                  {activePhotoSourceLabel}
                </span>
              </div>

              <div className="grid grid-cols-2 gap-3 text-center">
                <div className="p-2.5 rounded-xl bg-amber-50/70 border border-amber-200 space-y-1.5">
                  <p className="text-[10px] font-bold uppercase text-amber-900 flex items-center justify-center gap-1">
                    <Lock size={10} className="text-amber-700" />
                    <span>Central DB Photo</span>
                  </p>
                  {originalPhotoSrc ? (
                    <img
                      src={originalPhotoSrc}
                      alt="Central Database"
                      className="w-16 h-16 rounded-lg object-cover mx-auto border border-amber-300"
                      referrerPolicy="no-referrer"
                    />
                  ) : (
                    <div className="w-16 h-16 rounded-lg bg-amber-100 mx-auto flex items-center justify-center text-[10px] text-amber-700">
                      Not Set
                    </div>
                  )}
                  <p className="text-[9px] text-amber-800 leading-tight">
                    Read-only archive. Preserved permanently.
                  </p>
                </div>

                <div className="p-2.5 rounded-xl bg-slate-50 border border-slate-200 space-y-1.5">
                  <p className="text-[10px] font-bold uppercase text-[#002147]">
                    User Profile Photo
                  </p>
                  {personalPhotoSrc ? (
                    <img
                      src={personalPhotoSrc}
                      alt="Personal Profile"
                      className="w-16 h-16 rounded-lg object-cover mx-auto border border-slate-300"
                      referrerPolicy="no-referrer"
                    />
                  ) : (
                    <div className="w-16 h-16 rounded-lg bg-slate-200 mx-auto flex items-center justify-center text-[10px] text-slate-500">
                      Not Uploaded
                    </div>
                  )}
                  {(canEditPersonal || isAdminView) ? (
                    <div className="flex flex-wrap items-center justify-center gap-1 pt-0.5">
                      <button
                        type="button"
                        onClick={() => setShowPhotoModal(true)}
                        className="px-2 py-0.5 rounded bg-[#002147] text-white text-[9px] font-bold cursor-pointer"
                      >
                        {personalPhotoRaw ? "Change" : "Upload"}
                      </button>
                      {personalPhotoRaw && (
                        <button
                          type="button"
                          disabled={removingPhoto}
                          onClick={() => void handleRemovePersonalPhoto()}
                          className="px-2 py-0.5 rounded bg-rose-50 border border-rose-200 text-rose-700 text-[9px] font-bold cursor-pointer disabled:opacity-50"
                        >
                          Remove
                        </button>
                      )}
                    </div>
                  ) : (
                    <p className="text-[9px] text-slate-500 leading-tight">
                      Personal display photo
                    </p>
                  )}
                </div>
              </div>

              {photoHistory.length > 0 && (
                <div className="space-y-1.5 max-h-44 overflow-y-auto pt-1">
                  {photoHistory.slice(0, 6).map((item) => (
                    <div
                      key={item.id}
                      className="flex items-center justify-between gap-2 p-2 rounded-xl bg-slate-50 border border-slate-200 text-[11px]"
                    >
                      <div className="flex items-center gap-2 min-w-0">
                        {item.photoUrl ? (
                          <img
                            src={resolveMediaUrl(item.photoUrl)}
                            alt={`v${item.versionNumber}`}
                            className="w-7 h-7 rounded object-cover border border-slate-300 shrink-0"
                            referrerPolicy="no-referrer"
                          />
                        ) : (
                          <div className="w-7 h-7 rounded bg-slate-200 flex items-center justify-center text-[9px] text-slate-500 shrink-0">
                            <User size={12} />
                          </div>
                        )}
                        <div className="min-w-0">
                          <p className="font-bold text-slate-800 truncate">
                            v{item.versionNumber} ·{" "}
                            {item.photoType === "ORIGINAL" ? "Central DB Photo" : "User Upload"}
                          </p>
                          <p className="text-[10px] text-slate-500 truncate">
                            {new Date(item.uploadedAt).toLocaleDateString()}
                          </p>
                        </div>
                      </div>
                      <span
                        className={`px-1.5 py-0.5 rounded text-[9px] font-bold uppercase shrink-0 ${
                          item.approvalStatus === "APPROVED"
                            ? "bg-emerald-100 text-emerald-800"
                            : item.approvalStatus === "RESTORED"
                            ? "bg-sky-100 text-sky-800"
                            : item.approvalStatus === "REJECTED" || item.approvalStatus === "REMOVED"
                            ? "bg-rose-100 text-rose-800"
                            : "bg-amber-100 text-amber-800"
                        }`}
                      >
                        {item.approvalStatus}
                      </span>
                    </div>
                  ))}
                </div>
              )}
            </section>

            {/* Structured Profile Information Correction Requests */}
            <CadetProfileCorrectionPanel
              cadetNumber={activeCadetNumber}
              canEdit={canEditPersonal && !isAdminView}
              externalOpen={showCorrectionModal}
              onCloseExternal={() => setShowCorrectionModal(false)}
              onUpdated={onRefresh}
            />
          </div>
        </div>
      )}

      {/* TAB 2: SECTION C (BNCC SERVICE INFO) & SECTION D (RANK & APPOINTMENT HISTORY) */}
      {activeTab === "service" && (
        <div className="space-y-6">
          <section className="bg-white rounded-2xl border border-slate-200 shadow-sm p-6 space-y-4">
            <h2 className="text-sm font-extrabold uppercase tracking-wider text-[#002147] flex items-center gap-2">
              <ShieldCheck size={16} className="text-[#C5A059]" />
              <span>BNCC Service Information</span>
            </h2>
            <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-3.5 text-xs">
              <FieldCard label="BNCC Wing" value={cadetProfile.wing} />
              <FieldCard label="Regiment" value={cadetProfile.regiment} />
              <FieldCard label="Battalion" value={cadetProfile.battalion} />
              <FieldCard label="Company" value={cadetProfile.company} />
              <FieldCard label="Institution" value={cadetProfile.institution} />
              <FieldCard label="Platoon" value={cadetProfile.platoon} />
              <FieldCard
                label="Official Historical Cadet No. (Read-Only)"
                value={officialCadetNumber}
                mono
                icon={<Lock size={11} className="text-amber-600" />}
              />
              <FieldCard
                label="Current Profile Cadet No. (Admin Only)"
                value={activeCadetNumber}
                mono
              />
              {cadetProfile.previousProfileCadetNumber && (
                <FieldCard
                  label="Previous Profile Cadet No."
                  value={cadetProfile.previousProfileCadetNumber}
                  mono
                />
              )}
              <FieldCard label="Joining Date" value={cadetProfile.joiningDate} mono />
              <FieldCard label="Current Service Status" value={cadetProfile.cadetStatus} />
              <FieldCard
                label="Cadetship End Date"
                value={cadetProfile.endDate || "Active Service"}
                mono
              />
              <FieldCard
                label="Previous Unit Info"
                value={cadetProfile.previousUnitInfo || "None"}
              />
              <FieldCard
                label="Designation Approved By"
                value={cadetProfile.approvedByName || "Platoon Commander"}
              />
              <FieldCard
                label="Account Linking Status"
                value={
                  cadetProfile.linkedAt || user.linkingStatus === "Linked"
                    ? "Verified & Linked"
                    : user.linkingStatus || "Linked"
                }
              />
              <FieldCard
                label="Linked By"
                value={cadetProfile.linkedByName || cadetProfile.approvedByName || "Platoon Administration"}
              />
              <FieldCard
                label="Linked Date"
                value={
                  cadetProfile.linkedAt
                    ? new Date(cadetProfile.linkedAt).toLocaleDateString()
                    : cadetProfile.joiningDate || "Not Provided"
                }
                mono
              />
            </div>
          </section>

          {numberHistory.length > 0 && (
            <section className="bg-white rounded-2xl border border-slate-200 shadow-sm p-6 space-y-4">
              <h2 className="text-sm font-extrabold uppercase tracking-wider text-[#002147] flex items-center gap-2">
                <History size={16} className="text-[#C5A059]" />
                <span>Cadet Number Change History</span>
              </h2>
              <div className="space-y-2.5 text-xs">
                {numberHistory.map((nh) => (
                  <div
                    key={nh.id}
                    className="p-3.5 rounded-xl bg-slate-50 border border-slate-200 flex flex-col sm:flex-row sm:items-center justify-between gap-2"
                  >
                    <div className="space-y-0.5">
                      <p className="font-mono font-bold text-[#002147]">
                        {nh.previousProfileCadetNumber} → {nh.newProfileCadetNumber}
                      </p>
                      <p className="text-[11px] text-slate-600">
                        Reason: <strong>{nh.changeReason}</strong> · Preserved Official Historical No:{" "}
                        <span className="font-mono">{nh.officialCadetNumber}</span>
                      </p>
                    </div>
                    <div className="text-[11px] text-slate-500 sm:text-right">
                      <p>Approved by {nh.changedBy}</p>
                      <p className="font-mono tabular-nums">
                        {new Date(nh.changedAt).toLocaleString()}
                      </p>
                    </div>
                  </div>
                ))}
              </div>
            </section>
          )}

          <section className="bg-white rounded-2xl border border-slate-200 shadow-sm p-6 space-y-4">
            <h2 className="text-sm font-extrabold uppercase tracking-wider text-[#002147] flex items-center gap-2">
              <Award size={16} className="text-[#C5A059]" />
              <span>Rank & Appointment History</span>
            </h2>
            {rankHistory.length === 0 ? (
              <p className="text-xs text-slate-500">No rank history records found.</p>
            ) : (
              <div className="overflow-x-auto border border-slate-200 rounded-xl">
                <table className="w-full text-left border-collapse text-xs">
                  <thead>
                    <tr className="bg-slate-50 border-b border-slate-200 text-slate-600">
                      <th className="py-3 px-4 font-bold uppercase">Rank</th>
                      <th className="py-3 px-4 font-bold uppercase">Previous Rank</th>
                      <th className="py-3 px-4 font-bold uppercase">Appointment Title</th>
                      <th className="py-3 px-4 font-bold uppercase">Promotion Date</th>
                      <th className="py-3 px-4 font-bold uppercase">Duration</th>
                      <th className="py-3 px-4 font-bold uppercase">Approved By</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-slate-100">
                    {rankHistory.map((rh) => (
                      <tr key={rh.id} className="hover:bg-slate-50/70">
                        <td className="py-3 px-4 font-extrabold text-[#002147]">{rh.rank}</td>
                        <td className="py-3 px-4 text-slate-600">{rh.previousRank || "Initial"}</td>
                        <td className="py-3 px-4 font-semibold text-slate-800">
                          {rh.appointmentTitle || "General Cadet"}
                        </td>
                        <td className="py-3 px-4 font-mono tabular-nums text-slate-700">
                          {rh.promotionDate}
                        </td>
                        <td className="py-3 px-4 font-mono tabular-nums text-slate-600">
                          {rh.appointmentStartDate || rh.promotionDate} —{" "}
                          {rh.appointmentEndDate || "Present"}
                        </td>
                        <td className="py-3 px-4 text-slate-700">
                          <span className="font-semibold">{rh.approvedByName}</span>
                          {rh.approvalNotes && (
                            <p className="text-[11px] text-slate-500">{rh.approvalNotes}</p>
                          )}
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            )}
          </section>
        </div>
      )}

      {/* TAB 3: SECTION E (TRAINING & CERTIFICATES) & SECTION G (ACHIEVEMENTS & AWARDS) */}
      {activeTab === "training" && (
        <div className="space-y-6">
          <div className="grid grid-cols-1 lg:grid-cols-2 gap-6">
            {/* Training Records */}
            <section className="bg-white rounded-2xl border border-slate-200 shadow-sm p-6 space-y-4">
              <h2 className="text-sm font-extrabold uppercase tracking-wider text-[#002147] flex items-center gap-2">
                <Calendar size={16} className="text-[#C5A059]" />
                <span>Camps & Training Records</span>
              </h2>
              {trainingRecords.length === 0 ? (
                <p className="text-xs text-slate-500 py-4">
                  No official training camps or parade courses recorded yet.
                </p>
              ) : (
                <div className="space-y-3">
                  {trainingRecords.map((tr) => (
                    <div
                      key={tr.id}
                      className="p-4 rounded-xl bg-slate-50 border border-slate-200 text-xs space-y-1"
                    >
                      <div className="flex items-center justify-between gap-2">
                        <span className="font-bold text-[#002147]">{tr.title}</span>
                        <span
                          className={`font-bold uppercase text-[10px] ${
                            tr.verificationStatus === "Verified"
                              ? "text-emerald-700"
                              : "text-amber-700"
                          }`}
                        >
                          {tr.verificationStatus}
                        </span>
                      </div>
                      <p className="text-slate-600">
                        {tr.category} ·{" "}
                        <span className="font-mono tabular-nums">
                          {tr.startDate}
                          {tr.endDate ? ` to ${tr.endDate}` : ""}
                        </span>
                        {tr.location ? ` · ${tr.location}` : ""}
                      </p>
                      {tr.remarks && <p className="text-slate-500 pt-0.5">{tr.remarks}</p>}
                    </div>
                  ))}
                </div>
              )}
            </section>

            {/* Certificates */}
            <section className="bg-white rounded-2xl border border-slate-200 shadow-sm p-6 space-y-4">
              <h2 className="text-sm font-extrabold uppercase tracking-wider text-[#002147] flex items-center gap-2">
                <FileText size={16} className="text-[#C5A059]" />
                <span>Official Certificates</span>
              </h2>
              {certificates.length === 0 ? (
                <p className="text-xs text-slate-500 py-4">
                  No verified certificates issued or uploaded yet.
                </p>
              ) : (
                <div className="space-y-3">
                  {certificates.map((cert) => (
                    <div
                      key={cert.id}
                      className="p-4 rounded-xl bg-slate-50 border border-slate-200 text-xs space-y-1.5"
                    >
                      <div className="flex items-center justify-between gap-2">
                        <span className="font-bold text-[#002147]">{cert.certificateName}</span>
                        <span
                          className={`font-bold uppercase text-[10px] ${
                            cert.verificationStatus === "Verified"
                              ? "text-emerald-700"
                              : cert.verificationStatus === "Rejected"
                              ? "text-rose-700"
                              : "text-amber-700"
                          }`}
                        >
                          {cert.verificationStatus}
                        </span>
                      </div>
                      <p className="text-slate-600">
                        Issuer: {cert.issuingAuthority}
                        {cert.certificateNumber ? ` · No: ${cert.certificateNumber}` : ""} ·{" "}
                        <span className="font-mono tabular-nums">{cert.issueDate}</span>
                      </p>
                      {cert.fileUrl && (
                        <a
                          href={cert.fileUrl}
                          download={cert.fileName || "certificate"}
                          className="inline-flex items-center gap-1 text-[#002147] font-bold underline"
                        >
                          View / Download Certificate File
                        </a>
                      )}
                    </div>
                  ))}
                </div>
              )}
            </section>
          </div>

          {/* Section G: Achievements & Awards */}
          <section className="bg-white rounded-2xl border border-slate-200 shadow-sm p-6 space-y-4">
            <h2 className="text-sm font-extrabold uppercase tracking-wider text-[#002147] flex items-center gap-2">
              <Medal size={16} className="text-[#C5A059]" />
              <span>Achievements & Awards</span>
            </h2>
            {achievements.length === 0 ? (
              <p className="text-xs text-slate-500">
                No official awards or leadership recognitions recorded yet.
              </p>
            ) : (
              <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
                {achievements.map((ach) => (
                  <div
                    key={ach.id}
                    className="p-4 rounded-xl bg-slate-50 border border-slate-200 text-xs space-y-1"
                  >
                    <div className="flex items-center justify-between">
                      <span className="font-bold text-[#002147]">{ach.title}</span>
                      <span className="font-mono tabular-nums text-slate-500">{ach.date}</span>
                    </div>
                    <p className="text-slate-600">
                      {ach.category} · Awarded by {ach.awardedBy || "BNCC Command"}
                    </p>
                    {ach.description && <p className="text-slate-500 pt-1">{ach.description}</p>}
                  </div>
                ))}
              </div>
            )}
          </section>
        </div>
      )}

      {/* TAB 4: SECTION F (ATTENDANCE & ACTIVITIES) */}
      {activeTab === "attendance" && (
        <section className="bg-white rounded-2xl border border-slate-200 shadow-sm p-6 space-y-6">
          <div className="flex flex-wrap items-center justify-between gap-4 border-b border-slate-100 pb-4">
            <div>
              <h2 className="text-sm font-extrabold uppercase tracking-wider text-[#002147] flex items-center gap-2">
                <Activity size={16} className="text-[#C5A059]" />
                <span>Attendance & Institutional Activities</span>
              </h2>
              <p className="text-xs text-slate-500 mt-0.5">
                Statistics reflect verified database attendance logs only.
              </p>
            </div>
            <div className="flex flex-wrap gap-4 text-xs">
              <StatChip label="Recorded Events" value={String(totalAttendance)} />
              <StatChip label="Present" value={String(presentCount)} />
              <StatChip label="Late" value={String(lateCount)} />
              <StatChip label="Excused" value={String(excusedCount)} />
              <StatChip label="Absent" value={String(absentCount)} />
              <StatChip
                label="Attendance Rate"
                value={attendanceRate === null ? "No logs" : `${attendanceRate}%`}
              />
            </div>
          </div>

          {attendance.length === 0 ? (
            <div className="py-10 text-center text-xs text-slate-500">
              No parade, camp, or national day attendance records logged yet.
            </div>
          ) : (
            <div className="overflow-x-auto border border-slate-200 rounded-xl">
              <table className="w-full text-left border-collapse text-xs">
                <thead>
                  <tr className="bg-slate-50 border-b border-slate-200 text-slate-600">
                    <th className="py-3 px-4 font-bold uppercase">Date</th>
                    <th className="py-3 px-4 font-bold uppercase">Category</th>
                    <th className="py-3 px-4 font-bold uppercase">Event / Parade</th>
                    <th className="py-3 px-4 font-bold uppercase">Status</th>
                    <th className="py-3 px-4 font-bold uppercase">Recorded By</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-100">
                  {attendance.map((att) => (
                    <tr key={att.id}>
                      <td className="py-3 px-4 font-mono tabular-nums text-slate-700">{att.date}</td>
                      <td className="py-3 px-4 text-slate-600">{att.eventType}</td>
                      <td className="py-3 px-4 font-bold text-slate-900">
                        {att.eventTitle}
                        {att.remarks && (
                          <span className="block font-normal text-slate-500">{att.remarks}</span>
                        )}
                      </td>
                      <td className="py-3 px-4">
                        <span
                          className={`font-bold ${
                            att.status === "Present"
                              ? "text-emerald-700"
                              : att.status === "Absent"
                              ? "text-rose-700"
                              : "text-amber-700"
                          }`}
                        >
                          {att.status}
                        </span>
                      </td>
                      <td className="py-3 px-4 text-slate-600">{att.recordedByName}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}
        </section>
      )}

      {/* TAB 5: SECTION H (DIGITAL DOCUMENT VAULT) */}
      {activeTab === "vault" && (
        <section className="bg-white rounded-2xl border border-slate-200 shadow-sm p-6 space-y-5">
          <div className="flex flex-wrap items-center justify-between gap-3 border-b border-slate-100 pb-4">
            <div>
              <h2 className="text-sm font-extrabold uppercase tracking-wider text-[#002147] flex items-center gap-2">
                <FileText size={16} className="text-[#C5A059]" />
                <span>Digital Document Vault</span>
              </h2>
              <p className="text-xs text-slate-500 mt-0.5">
                Authorized institutional documents (PDF, JPG, PNG, WEBP · Max 350 KB per record).
              </p>
            </div>
            {canEditPersonal && (
              <button
                type="button"
                onClick={() => setShowDocUpload((prev) => !prev)}
                className="px-4 py-2 rounded-xl bg-[#002147] hover:bg-[#00336b] text-white text-xs font-bold flex items-center gap-1.5 cursor-pointer"
              >
                <Upload size={14} className="text-[#C5A059]" />
                <span>Upload Document</span>
              </button>
            )}
          </div>

          {showDocUpload && (
            <form
              onSubmit={handleUploadDocument}
              className="p-4 rounded-xl bg-slate-50 border border-slate-200 grid grid-cols-1 sm:grid-cols-3 gap-3 text-xs"
            >
              <label className="space-y-1">
                <span className="font-bold text-slate-700">Document Category</span>
                <select
                  value={docType}
                  onChange={(e) => setDocType(e.target.value as CadetDocumentCategory)}
                  className="w-full px-3 py-2 rounded-lg border border-slate-300 bg-white"
                >
                  {DOC_CATEGORIES.map((cat) => (
                    <option key={cat} value={cat}>
                      {cat}
                    </option>
                  ))}
                </select>
              </label>
              <label className="space-y-1">
                <span className="font-bold text-slate-700">Document Title *</span>
                <input
                  required
                  type="text"
                  value={docTitle}
                  onChange={(e) => setDocTitle(e.target.value)}
                  placeholder="e.g., Battalion Camp Clearance"
                  className="w-full px-3 py-2 rounded-lg border border-slate-300 bg-white"
                />
              </label>
              <label className="space-y-1">
                <span className="font-bold text-slate-700">Select File *</span>
                <input
                  required
                  type="file"
                  accept="application/pdf,image/jpeg,image/png,image/webp"
                  onChange={handleDocumentFileSelect}
                  className="w-full text-xs text-slate-700"
                />
              </label>
              <div className="sm:col-span-3 flex justify-end gap-2">
                <button
                  type="button"
                  onClick={() => setShowDocUpload(false)}
                  className="px-3 py-2 rounded-lg border border-slate-300 font-bold cursor-pointer"
                >
                  Cancel
                </button>
                <button
                  type="submit"
                  disabled={uploadingDoc || !docFile}
                  className="px-4 py-2 rounded-lg bg-[#002147] text-white font-bold flex items-center gap-1.5 cursor-pointer disabled:opacity-50"
                >
                  {uploadingDoc ? <Loader2 size={13} className="animate-spin" /> : <CheckCircle2 size={13} />}
                  <span>Submit to Vault</span>
                </button>
              </div>
            </form>
          )}

          {documents.length === 0 ? (
            <p className="text-xs text-slate-500 py-6 text-center">
              No institutional documents uploaded to this Cadet Vault yet.
            </p>
          ) : (
            <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
              {documents.map((docItem) => (
                <div
                  key={docItem.id}
                  className="p-4 rounded-xl bg-slate-50 border border-slate-200 text-xs flex items-start justify-between gap-3"
                >
                  <div className="space-y-1 min-w-0">
                    <p className="font-bold text-[#002147] truncate">{docItem.title}</p>
                    <p className="text-slate-600">
                      {docItem.documentType} · {docItem.fileName}
                    </p>
                    <p className="text-[11px] text-slate-500">
                      Status:{" "}
                      <strong
                        className={
                          docItem.approvalStatus === "Approved"
                            ? "text-emerald-700"
                            : docItem.approvalStatus === "Rejected"
                            ? "text-rose-700"
                            : "text-amber-700"
                        }
                      >
                        {docItem.approvalStatus}
                      </strong>
                    </p>
                  </div>
                  {docItem.fileUrl && (
                    <a
                      href={docItem.fileUrl}
                      download={docItem.fileName}
                      className="px-3 py-1.5 rounded-lg border border-slate-300 hover:border-[#002147] font-bold text-[#002147] shrink-0"
                    >
                      Open
                    </a>
                  )}
                </div>
              ))}
            </div>
          )}
        </section>
      )}

      {/* TAB 6: SECTION J (VISUAL SERVICE TIMELINE) */}
      {activeTab === "timeline" && (
        <section className="bg-white rounded-2xl border border-slate-200 shadow-sm p-6 space-y-5">
          <h2 className="text-sm font-extrabold uppercase tracking-wider text-[#002147] flex items-center gap-2">
            <History size={16} className="text-[#C5A059]" />
            <span>Chronological BNCC Service Timeline</span>
          </h2>
          {serviceRecords.length === 0 ? (
            <p className="text-xs text-slate-500">No service timeline events recorded yet.</p>
          ) : (
            <ol className="relative border-s border-slate-200 ml-3 space-y-6">
              {serviceRecords.map((srv) => (
                <li key={srv.id} className="ms-6">
                  <span className="absolute -start-2.5 flex items-center justify-center w-5 h-5 bg-[#002147] rounded-full ring-4 ring-white text-[#C5A059]">
                    <Clock size={11} />
                  </span>
                  <div className="p-4 rounded-xl bg-slate-50 border border-slate-200 text-xs space-y-1">
                    <div className="flex flex-wrap items-center justify-between gap-2">
                      <span className="font-extrabold text-[#002147]">{srv.title}</span>
                      <span className="font-mono tabular-nums text-slate-500">
                        {srv.effectiveDate}
                      </span>
                    </div>
                    <p className="text-slate-700">{srv.description}</p>
                    <p className="text-[11px] text-slate-500">
                      {srv.eventType} · Recorded by {srv.recordedByName}
                    </p>
                  </div>
                </li>
              ))}
            </ol>
          )}
        </section>
      )}

      {/* TAB 7: OFFICIAL BNCC CERTIFICATES */}
      {activeTab === "certificates" && (
        <CadetCertificatePortal
          userId={userProfile.uid || cadetProfile?.userId || user.uid}
          readOnly={isAdminView}
        />
      )}

      {/* TAB 8: ACCOUNT SECURITY */}
      {activeTab === "security" && (
        <AccountSecurityPanel
          userUid={userProfile.uid || cadetProfile?.userId || user.uid}
          fallbackName={cadetProfile?.fullNameEnglish || userProfile.fullNameEnglish || user.displayName}
          fallbackUserId={user.permanentUserId || userProfile.permanentUserId}
          fallbackCadetNumber={
            cadetProfile?.currentProfileCadetNumber || cadetProfile?.cadetNumber || ""
          }
          fallbackPhotoUrl={
            cadetProfile?.personalPhotoUrl ||
            cadetProfile?.currentPhotoUrl ||
            cadetProfile?.photoUrl ||
            userProfile.personalPhotoUrl ||
            user.photoURL ||
            ""
          }
          fallbackEmail={userProfile.email || user.email || ""}
          readOnly={isAdminView || !canEditPersonal}
        />
      )}

      <ProfilePhotoCropModal
        open={showPhotoModal}
        onClose={() => setShowPhotoModal(false)}
        currentPhotoUrl={personalPhotoRaw || activePhotoRaw}
        originalPhotoUrl={originalPhotoRaw}
        hasPersonalPhoto={Boolean(personalPhotoRaw)}
        subjectName={`${cadetProfile.fullNameEnglish} (${activeCadetNumber})`}
        onSaveCroppedPhoto={handleSaveCroppedPhoto}
        onRemovePersonalPhoto={handleRemovePersonalPhoto}
      />
    </div>
  );
};

function FieldCard({
  label,
  value,
  mono,
  icon,
}: {
  label: string;
  value: string;
  mono?: boolean;
  icon?: React.ReactNode;
}) {
  return (
    <div className="p-3.5 rounded-xl bg-slate-50 border border-slate-100">
      <p className="text-[11px] font-semibold uppercase tracking-wider text-slate-500 flex items-center gap-1">
        {icon}
        <span>{label}</span>
      </p>
      <p className={`mt-1 font-bold text-slate-900 break-words ${mono ? "font-mono tabular-nums" : ""}`}>
        {value}
      </p>
    </div>
  );
}

function StatChip({ label, value }: { label: string; value: string }) {
  return (
    <div className="text-right">
      <p className="text-[10px] font-semibold uppercase tracking-wider text-slate-500">{label}</p>
      <p className="font-mono tabular-nums font-extrabold text-[#002147] text-sm">{value}</p>
    </div>
  );
}
