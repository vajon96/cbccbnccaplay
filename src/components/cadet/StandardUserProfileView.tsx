import React, { useEffect, useState } from "react";
import { Link } from "react-router-dom";
import {
  User,
  Mail,
  Phone,
  MapPin,
  Shield,
  GraduationCap,
  Save,
  Edit3,
  Copy,
  Check,
  UserPlus,
  BookOpen,
  Bell,
  Clock,
  Camera,
  Loader2,
  X,
  Trash2,
} from "lucide-react";
import { DynamicProfileBundle, UserPersonalProfile } from "../../types/cadetProfile";
import {
  removeCadetProfilePhoto,
  savePersonalProfile,
  uploadCadetProfilePhoto,
} from "../../services/cadetSystemService";
import { resolveMediaUrl, appRouteUrl } from "../../lib/api";
import { ProfilePhotoCropModal } from "./ProfilePhotoCropModal";
import { AccountSecurityPanel } from "../profile/AccountSecurityPanel";

interface StandardUserProfileViewProps {
  bundle: DynamicProfileBundle;
  canEdit: boolean;
  onUpdated: (nextProfile: UserPersonalProfile) => void;
}

export const StandardUserProfileView: React.FC<StandardUserProfileViewProps> = ({
  bundle,
  canEdit,
  onUpdated,
}) => {
  const { user, userProfile, activities } = bundle;
  const [editing, setEditing] = useState(false);
  const [saving, setSaving] = useState(false);
  const [copiedUrl, setCopiedUrl] = useState(false);
  const [feedback, setFeedback] = useState<{ type: "success" | "error"; text: string } | null>(null);
  const [form, setForm] = useState<UserPersonalProfile>({ ...userProfile });
  const [showPhotoModal, setShowPhotoModal] = useState(false);
  const [removingPhoto, setRemovingPhoto] = useState(false);
  const [activeSection, setActiveSection] = useState<"profile" | "security">("profile");

  useEffect(() => {
    setForm({ ...userProfile });
  }, [userProfile]);

  const profilePath = user.profileUrl || `/profile/${user.uid}`;
  const fullProfileUrl =
    typeof window !== "undefined" ? appRouteUrl(profilePath) : profilePath;

  const completionFields = [
    form.fullNameEnglish,
    form.phone,
    form.email,
    form.dob,
    form.bloodGroup,
    form.presentAddress,
    form.institution,
    form.educationalQualification,
    form.emergencyContactPhone,
  ];
  const filledCount = completionFields.filter((v) => Boolean(String(v || "").trim())).length;
  const completionPct = Math.round((filledCount / completionFields.length) * 100);

  const handleCopyUrl = async () => {
    try {
      await navigator.clipboard.writeText(fullProfileUrl);
      setCopiedUrl(true);
      setTimeout(() => setCopiedUrl(false), 2000);
    } catch {
      // Ignore clipboard failures
    }
  };

  const handleSaveCroppedPhoto = async (payload: {
    fileName: string;
    mimeType: string;
    dataBase64: string;
  }) => {
    const res = await uploadCadetProfilePhoto(user.uid, payload);
    const updatedProfile = {
      ...form,
      personalPhotoUrl: res.photoUrl,
      photoURL: res.photoUrl,
    };
    setForm(updatedProfile);
    onUpdated(updatedProfile);
    setFeedback({ type: "success", text: "Personal profile photograph updated and synced cleanly." });
  };

  const handleRemovePersonalPhoto = async () => {
    setRemovingPhoto(true);
    setFeedback(null);
    try {
      const res = await removeCadetProfilePhoto(user.uid);
      const updatedProfile = {
        ...form,
        personalPhotoUrl: "",
        photoURL: res.photoUrl || "",
      };
      setForm(updatedProfile);
      onUpdated(updatedProfile);
      setFeedback({
        type: "success",
        text: res.photoUrl
          ? "Personal profile photograph removed. Display reverted cleanly."
          : "Personal profile photograph removed. Default avatar restored.",
      });
    } catch (err: any) {
      setFeedback({
        type: "error",
        text: err?.message || "Failed to remove personal profile photograph.",
      });
    } finally {
      setRemovingPhoto(false);
    }
  };

  const handleSave = async (e: React.FormEvent) => {
    e.preventDefault();
    setSaving(true);
    setFeedback(null);
    try {
      const saved = await savePersonalProfile(user.uid, form);
      setForm(saved);
      onUpdated(saved);
      setEditing(false);
      setFeedback({ type: "success", text: "Personal profile updated successfully." });
    } catch (err: any) {
      setFeedback({ type: "error", text: err?.message || "Failed to save profile." });
    } finally {
      setSaving(false);
    }
  };

  const personalPhotoRaw =
    form.personalPhotoUrl !== undefined
      ? form.personalPhotoUrl
      : userProfile.personalPhotoUrl ?? user.personalPhotoUrl ?? "";
  const avatarSrc = resolveMediaUrl(personalPhotoRaw || form.photoURL || user.photoURL || "");

  return (
    <div className="max-w-6xl mx-auto px-4 sm:px-6 py-8 space-y-6 text-slate-900">
      {/* Identity Header Card */}
      <section className="bg-white rounded-2xl border border-slate-200 shadow-sm overflow-hidden">
        <div className="bg-[#002147] px-6 py-6 text-white flex flex-col md:flex-row md:items-center justify-between gap-5">
          <div className="flex items-center gap-4 min-w-0">
            <div className="flex flex-col items-center gap-1.5 shrink-0">
              <div className="relative w-20 h-20 rounded-2xl bg-white/10 border-2 border-[#C5A059] overflow-hidden flex items-center justify-center">
                {avatarSrc ? (
                  <img
                    src={avatarSrc}
                    alt={form.fullNameEnglish}
                    className="w-full h-full object-cover"
                    referrerPolicy="no-referrer"
                  />
                ) : (
                  <User size={34} className="text-[#C5A059]" />
                )}
              </div>
              {canEdit && (
                <div className="flex flex-col items-center gap-1">
                  <button
                    type="button"
                    onClick={() => setShowPhotoModal(true)}
                    className="px-2 py-1 rounded-md bg-white/15 hover:bg-white/25 border border-white/20 text-[10px] font-bold text-[#f2d085] flex items-center gap-1 cursor-pointer whitespace-nowrap"
                  >
                    <Camera size={10} /> Change Profile Photo
                  </button>
                  {personalPhotoRaw && (
                    <button
                      type="button"
                      disabled={removingPhoto}
                      onClick={() => void handleRemovePersonalPhoto()}
                      className="px-2 py-0.5 rounded-md bg-rose-500/20 hover:bg-rose-500/35 border border-rose-400/30 text-[10px] font-semibold text-rose-200 flex items-center gap-1 cursor-pointer whitespace-nowrap disabled:opacity-50"
                    >
                      {removingPhoto ? <Loader2 size={10} className="animate-spin" /> : <Trash2 size={10} />}
                      <span>{removingPhoto ? "Removing..." : "Remove Photo"}</span>
                    </button>
                  )}
                </div>
              )}
            </div>

            <div className="min-w-0 space-y-1">
              <div className="flex flex-wrap items-center gap-2.5">
                <span className="px-2.5 py-0.5 text-[11px] font-bold uppercase tracking-wider bg-[#C5A059]/20 text-[#f2d085] border border-[#C5A059]/40 rounded-md">
                  {user.cadetStatus || "Standard User"}
                </span>
                <span className="text-xs font-mono tabular-nums text-slate-300">
                  ID: {user.permanentUserId}
                </span>
              </div>
              <h1 className="text-xl sm:text-2xl font-extrabold text-white truncate">
                {form.fullNameEnglish || user.displayName}
              </h1>
              {form.fullNameBangla && (
                <p className="text-sm text-slate-300 font-bengali truncate">{form.fullNameBangla}</p>
              )}
              <p className="text-xs text-slate-300 flex flex-wrap items-center gap-2 pt-0.5">
                <span>Role: {user.role}</span>
                <span>·</span>
                <span>Account: {user.accountStatus}</span>
                {user.email && (
                  <>
                    <span>·</span>
                    <span className="truncate">{user.email}</span>
                  </>
                )}
              </p>
            </div>
          </div>

          <div className="flex flex-wrap items-center gap-2.5 shrink-0">
            <button
              type="button"
              onClick={() => void handleCopyUrl()}
              className="min-h-[40px] px-3.5 py-2 rounded-xl bg-white/10 hover:bg-white/20 border border-white/15 text-xs font-semibold text-white flex items-center gap-1.5 cursor-pointer"
            >
              {copiedUrl ? <Check size={14} className="text-emerald-300" /> : <Copy size={14} className="text-[#C5A059]" />}
              <span>{copiedUrl ? "Profile Link Copied" : "Copy Profile URL"}</span>
            </button>

            {canEdit && !editing && (
              <button
                type="button"
                onClick={() => setEditing(true)}
                className="min-h-[40px] px-4 py-2 rounded-xl bg-[#C5A059] hover:bg-[#b59048] text-[#002147] text-xs font-extrabold flex items-center gap-1.5 cursor-pointer"
              >
                <Edit3 size={14} />
                <span>Edit Profile</span>
              </button>
            )}
          </div>
        </div>

        {/* Profile Completion & Pathway Status Bar */}
        <div className="px-6 py-4 bg-slate-50 border-t border-slate-200 flex flex-col sm:flex-row sm:items-center justify-between gap-4">
          <div className="flex-1 max-w-md space-y-1.5">
            <div className="flex items-center justify-between text-xs font-semibold text-slate-700">
              <span>Standard Profile Completion</span>
              <span className="font-mono tabular-nums text-[#002147]">{completionPct}%</span>
            </div>
            <div className="w-full h-2 bg-slate-200 rounded-full overflow-hidden">
              <div
                className="h-full bg-[#002147] transition-all duration-300"
                style={{ width: `${completionPct}%` }}
              />
            </div>
          </div>

          <div className="text-xs text-slate-600 flex flex-wrap items-center gap-3">
            <span>
              Official Cadet Designation:{" "}
              <strong className="text-[#002147]">Managed by Platoon Administration</strong>
            </span>
            {!user.applicantId && (
              <Link
                to="/enroll"
                className="inline-flex items-center gap-1.5 px-3.5 py-2 rounded-lg bg-[#002147] hover:bg-[#00336b] text-white font-bold text-xs"
              >
                <UserPlus size={14} className="text-[#C5A059]" />
                <span>Apply for BNCC Enrollment</span>
              </Link>
            )}
          </div>
        </div>

        {/* Sub-Navigation Tabs: Profile Information & Account Security */}
        <div className="px-6 py-3 bg-white border-t border-slate-200 flex flex-wrap items-center gap-2">
          <button
            type="button"
            onClick={() => setActiveSection("profile")}
            className={`px-3.5 py-2 rounded-lg text-xs font-bold flex items-center gap-1.5 transition-colors cursor-pointer ${
              activeSection === "profile"
                ? "bg-[#002147] text-white"
                : "text-slate-600 hover:text-[#002147] hover:bg-slate-100"
            }`}
          >
            <User size={14} className={activeSection === "profile" ? "text-[#C5A059]" : ""} />
            <span>Profile Information</span>
          </button>
          <button
            type="button"
            onClick={() => {
              setEditing(false);
              setActiveSection("security");
            }}
            className={`px-3.5 py-2 rounded-lg text-xs font-bold flex items-center gap-1.5 transition-colors cursor-pointer ${
              activeSection === "security"
                ? "bg-[#002147] text-white"
                : "text-slate-600 hover:text-[#002147] hover:bg-slate-100"
            }`}
          >
            <Shield size={14} className={activeSection === "security" ? "text-[#C5A059]" : ""} />
            <span>Account Security</span>
          </button>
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

      {/* Main Content Grid */}
      {activeSection === "security" ? (
        <AccountSecurityPanel
          userUid={user.uid}
          fallbackName={form.fullNameEnglish || user.displayName}
          fallbackUserId={user.permanentUserId}
          fallbackCadetNumber={user.cadetNumber || user.requestedCadetNumber || ""}
          fallbackPhotoUrl={personalPhotoRaw || form.photoURL || user.photoURL || ""}
          fallbackEmail={form.email || user.email || ""}
          readOnly={!canEdit}
        />
      ) : editing ? (
        <form onSubmit={handleSave} className="bg-white rounded-2xl border border-slate-200 shadow-sm p-6 space-y-6">
          <div className="flex items-center justify-between border-b border-slate-200 pb-4">
            <h2 className="text-base font-extrabold text-[#002147]">Edit Standard Personal Information</h2>
            <button
              type="button"
              onClick={() => {
                setForm({ ...userProfile });
                setEditing(false);
              }}
              className="text-xs font-semibold text-slate-500 hover:text-slate-900 cursor-pointer"
            >
              Cancel
            </button>
          </div>

          <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-4 text-xs">
            <label className="space-y-1">
              <span className="font-bold text-slate-700">Full Name (English) *</span>
              <input
                required
                type="text"
                value={form.fullNameEnglish || ""}
                onChange={(e) => setForm({ ...form, fullNameEnglish: e.target.value })}
                className="w-full px-3 py-2.5 rounded-lg border border-slate-300 bg-white text-slate-900 outline-none focus:border-[#002147]"
              />
            </label>
            <label className="space-y-1">
              <span className="font-bold text-slate-700">Full Name (Bengali)</span>
              <input
                type="text"
                value={form.fullNameBangla || ""}
                onChange={(e) => setForm({ ...form, fullNameBangla: e.target.value })}
                className="w-full px-3 py-2.5 rounded-lg border border-slate-300 bg-white text-slate-900 outline-none focus:border-[#002147]"
              />
            </label>
            <label className="space-y-1">
              <span className="font-bold text-slate-700">Phone Number</span>
              <input
                type="text"
                value={form.phone || ""}
                onChange={(e) => setForm({ ...form, phone: e.target.value })}
                className="w-full px-3 py-2.5 rounded-lg border border-slate-300 bg-white text-slate-900 outline-none focus:border-[#002147]"
              />
            </label>
            <label className="space-y-1">
              <span className="font-bold text-slate-700">Date of Birth</span>
              <input
                type="date"
                value={form.dob || ""}
                onChange={(e) => setForm({ ...form, dob: e.target.value })}
                className="w-full px-3 py-2.5 rounded-lg border border-slate-300 bg-white text-slate-900 outline-none focus:border-[#002147]"
              />
            </label>
            <label className="space-y-1">
              <span className="font-bold text-slate-700">Gender</span>
              <select
                value={form.gender || ""}
                onChange={(e) => setForm({ ...form, gender: e.target.value })}
                className="w-full px-3 py-2.5 rounded-lg border border-slate-300 bg-white text-slate-900 outline-none focus:border-[#002147]"
              >
                <option value="">Select</option>
                <option value="Male">Male</option>
                <option value="Female">Female</option>
                <option value="Other">Other</option>
              </select>
            </label>
            <label className="space-y-1">
              <span className="font-bold text-slate-700">Blood Group</span>
              <select
                value={form.bloodGroup || ""}
                onChange={(e) => setForm({ ...form, bloodGroup: e.target.value })}
                className="w-full px-3 py-2.5 rounded-lg border border-slate-300 bg-white text-slate-900 outline-none focus:border-[#002147]"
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
              <span className="font-bold text-slate-700">Emergency Contact Name</span>
              <input
                type="text"
                value={form.emergencyContactName || ""}
                onChange={(e) => setForm({ ...form, emergencyContactName: e.target.value })}
                className="w-full px-3 py-2.5 rounded-lg border border-slate-300 bg-white text-slate-900 outline-none focus:border-[#002147]"
              />
            </label>
            <label className="space-y-1">
              <span className="font-bold text-slate-700">Emergency Contact Phone</span>
              <input
                type="text"
                value={form.emergencyContactPhone || ""}
                onChange={(e) => setForm({ ...form, emergencyContactPhone: e.target.value })}
                className="w-full px-3 py-2.5 rounded-lg border border-slate-300 bg-white text-slate-900 outline-none focus:border-[#002147]"
              />
            </label>
            <label className="space-y-1">
              <span className="font-bold text-slate-700">Institution</span>
              <input
                type="text"
                value={form.institution || ""}
                onChange={(e) => setForm({ ...form, institution: e.target.value })}
                className="w-full px-3 py-2.5 rounded-lg border border-slate-300 bg-white text-slate-900 outline-none focus:border-[#002147]"
              />
            </label>
            <label className="space-y-1">
              <span className="font-bold text-slate-700">Educational Qualification</span>
              <input
                type="text"
                placeholder="e.g., HSC Science / Honours"
                value={form.educationalQualification || ""}
                onChange={(e) => setForm({ ...form, educationalQualification: e.target.value })}
                className="w-full px-3 py-2.5 rounded-lg border border-slate-300 bg-white text-slate-900 outline-none focus:border-[#002147]"
              />
            </label>
            <label className="space-y-1">
              <span className="font-bold text-slate-700">Department</span>
              <input
                type="text"
                value={form.department || ""}
                onChange={(e) => setForm({ ...form, department: e.target.value })}
                className="w-full px-3 py-2.5 rounded-lg border border-slate-300 bg-white text-slate-900 outline-none focus:border-[#002147]"
              />
            </label>
            <label className="space-y-1">
              <span className="font-bold text-slate-700">Academic Session</span>
              <input
                type="text"
                value={form.academicSession || ""}
                onChange={(e) => setForm({ ...form, academicSession: e.target.value })}
                className="w-full px-3 py-2.5 rounded-lg border border-slate-300 bg-white text-slate-900 outline-none focus:border-[#002147]"
              />
            </label>
            <label className="space-y-1 sm:col-span-2">
              <span className="font-bold text-slate-700">Present Address</span>
              <input
                type="text"
                value={form.presentAddress || ""}
                onChange={(e) => setForm({ ...form, presentAddress: e.target.value })}
                className="w-full px-3 py-2.5 rounded-lg border border-slate-300 bg-white text-slate-900 outline-none focus:border-[#002147]"
              />
            </label>
            <label className="space-y-1">
              <span className="font-bold text-slate-700">Permanent Address</span>
              <input
                type="text"
                value={form.permanentAddress || ""}
                onChange={(e) => setForm({ ...form, permanentAddress: e.target.value })}
                className="w-full px-3 py-2.5 rounded-lg border border-slate-300 bg-white text-slate-900 outline-none focus:border-[#002147]"
              />
            </label>
          </div>

          <div className="grid grid-cols-1 sm:grid-cols-2 gap-4 text-xs pt-2 border-t border-slate-200">
            <label className="space-y-1">
              <span className="font-bold text-slate-700">Leadership Skills</span>
              <input
                type="text"
                value={form.skills?.leadership || ""}
                onChange={(e) =>
                  setForm({ ...form, skills: { ...(form.skills || {}), leadership: e.target.value } })
                }
                className="w-full px-3 py-2.5 rounded-lg border border-slate-300 bg-white text-slate-900 outline-none focus:border-[#002147]"
              />
            </label>
            <label className="space-y-1">
              <span className="font-bold text-slate-700">Communication & Computer Skills</span>
              <input
                type="text"
                value={form.skills?.computer || ""}
                onChange={(e) =>
                  setForm({ ...form, skills: { ...(form.skills || {}), computer: e.target.value } })
                }
                className="w-full px-3 py-2.5 rounded-lg border border-slate-300 bg-white text-slate-900 outline-none focus:border-[#002147]"
              />
            </label>
          </div>

          <div className="flex justify-end gap-3 pt-2">
            <button
              type="button"
              onClick={() => setEditing(false)}
              className="px-4 py-2.5 rounded-xl border border-slate-300 text-xs font-bold text-slate-700 cursor-pointer"
            >
              Cancel
            </button>
            <button
              type="submit"
              disabled={saving}
              className="px-5 py-2.5 rounded-xl bg-[#002147] hover:bg-[#00336b] text-white text-xs font-bold flex items-center gap-2 cursor-pointer disabled:opacity-50"
            >
              {saving ? <Loader2 size={14} className="animate-spin" /> : <Save size={14} />}
              <span>{saving ? "Saving..." : "Save Profile"}</span>
            </button>
          </div>
        </form>
      ) : (
        <div className="grid grid-cols-1 lg:grid-cols-3 gap-6">
          {/* Left 2 Columns */}
          <div className="lg:col-span-2 space-y-6">
            <section className="bg-white rounded-2xl border border-slate-200 shadow-sm p-6 space-y-4">
              <h2 className="text-sm font-extrabold uppercase tracking-wider text-[#002147] flex items-center gap-2">
                <User size={16} className="text-[#C5A059]" />
                <span>Personal & Contact Information</span>
              </h2>
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-4 text-xs">
                <InfoRow label="Permanent User ID" value={user.permanentUserId || "Not Provided"} mono />
                <InfoRow label="Date of Birth" value={form.dob || "Not Provided"} />
                <InfoRow label="Gender" value={form.gender || "Not Provided"} />
                <InfoRow label="Blood Group" value={form.bloodGroup || "Not Provided"} />
                <InfoRow label="Email" value={form.email || user.email || "Not Provided"} icon={<Mail size={13} />} />
                <InfoRow label="Phone" value={form.phone || "Not Provided"} icon={<Phone size={13} />} />
                <InfoRow
                  label="Emergency Contact"
                  value={
                    form.emergencyContactPhone
                      ? `${form.emergencyContactName || "Guardian"} · ${form.emergencyContactPhone}`
                      : "Not Provided"
                  }
                />
                <InfoRow label="Present Address" value={form.presentAddress || "Not Provided"} icon={<MapPin size={13} />} />
              </div>
            </section>

            <section className="bg-white rounded-2xl border border-slate-200 shadow-sm p-6 space-y-4">
              <h2 className="text-sm font-extrabold uppercase tracking-wider text-[#002147] flex items-center gap-2">
                <GraduationCap size={16} className="text-[#C5A059]" />
                <span>Education & Skills</span>
              </h2>
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-4 text-xs">
                <InfoRow label="Current Institution" value={form.institution || "Not Provided"} />
                <InfoRow label="Qualification" value={form.educationalQualification || "Not Provided"} />
                <InfoRow label="Department" value={form.department || "Not Provided"} />
                <InfoRow label="Academic Session" value={form.academicSession || "Not Provided"} />
                <InfoRow label="Leadership" value={form.skills?.leadership || "Not Provided"} />
                <InfoRow label="Computer & Technical" value={form.skills?.computer || "Not Provided"} />
              </div>
            </section>
          </div>

          {/* Right Column: Account Settings & Activity */}
          <div className="space-y-6">
            <section className="bg-white rounded-2xl border border-slate-200 shadow-sm p-6 space-y-4">
              <h2 className="text-sm font-extrabold uppercase tracking-wider text-[#002147] flex items-center gap-2">
                <Shield size={16} className="text-[#C5A059]" />
                <span>Account & Portal Access</span>
              </h2>
              <div className="space-y-3 text-xs text-slate-600">
                <div className="flex justify-between py-2 border-b border-slate-100">
                  <span>Account Status</span>
                  <span className="font-bold text-emerald-700">{user.accountStatus}</span>
                </div>
                <div className="flex justify-between py-2 border-b border-slate-100">
                  <span>Cadet Lifecycle Status</span>
                  <span className="font-bold text-[#002147]">{user.cadetStatus || "Standard User"}</span>
                </div>
                <div className="flex justify-between py-2 border-b border-slate-100">
                  <span>Linking Status</span>
                  <span className="font-bold text-[#002147]">{user.linkingStatus || "Unlinked"}</span>
                </div>
                {user.requestedCadetNumber && (
                  <div className="flex justify-between py-2 border-b border-slate-100">
                    <span>Requested Cadet No.</span>
                    <span className="font-mono font-bold text-[#002147]">{user.requestedCadetNumber}</span>
                  </div>
                )}
                <div className="flex justify-between py-2 border-b border-slate-100">
                  <span>Profile Route</span>
                  <span className="font-mono text-slate-800 truncate max-w-[160px]">{profilePath}</span>
                </div>
              </div>
              <div className="pt-2 space-y-2">
                <button
                  type="button"
                  onClick={() => {
                    setEditing(false);
                    setActiveSection("security");
                  }}
                  className="w-full min-h-[40px] px-4 py-2 rounded-xl bg-[#002147] hover:bg-[#00336b] text-xs font-bold text-white flex items-center gap-2 cursor-pointer"
                >
                  <Shield size={14} className="text-[#C5A059]" />
                  <span>Account Security &amp; Password</span>
                </button>
                <Link
                  to="/exam/dashboard"
                  className="w-full min-h-[40px] px-4 py-2 rounded-xl border border-slate-200 hover:border-[#002147] text-xs font-bold text-[#002147] flex items-center gap-2"
                >
                  <BookOpen size={14} className="text-[#C5A059]" />
                  <span>Open Examination Portal</span>
                </Link>
                <Link
                  to="/notices"
                  className="w-full min-h-[40px] px-4 py-2 rounded-xl border border-slate-200 hover:border-[#002147] text-xs font-bold text-[#002147] flex items-center gap-2"
                >
                  <Bell size={14} className="text-[#C5A059]" />
                  <span>View Platoon Notices</span>
                </Link>
              </div>
            </section>

            <section className="bg-white rounded-2xl border border-slate-200 shadow-sm p-6 space-y-3">
              <h2 className="text-sm font-extrabold uppercase tracking-wider text-[#002147] flex items-center gap-2">
                <Clock size={16} className="text-[#C5A059]" />
                <span>Recent Account Activity</span>
              </h2>
              {activities.length === 0 ? (
                <p className="text-xs text-slate-500">
                  No recent profile requests recorded. Updates will appear here once submitted.
                </p>
              ) : (
                <div className="space-y-2.5">
                  {activities.slice(0, 5).map((act) => (
                    <div key={act.id} className="p-3 rounded-xl bg-slate-50 border border-slate-200 text-xs">
                      <p className="font-bold text-slate-900">{act.title}</p>
                      <p className="text-slate-600 mt-0.5">{act.details}</p>
                      <p className="text-[11px] text-slate-500 mt-1">Status: {act.status}</p>
                    </div>
                  ))}
                </div>
              )}
            </section>
          </div>
        </div>
      )}

      <ProfilePhotoCropModal
        open={showPhotoModal}
        subjectName={form.fullNameEnglish || user.displayName || "Portal Member"}
        title="Update Personal Profile Photo"
        currentPhotoUrl={personalPhotoRaw || avatarSrc}
        hasPersonalPhoto={Boolean(personalPhotoRaw)}
        onClose={() => setShowPhotoModal(false)}
        onSaveCroppedPhoto={handleSaveCroppedPhoto}
        onRemovePersonalPhoto={handleRemovePersonalPhoto}
      />
    </div>
  );
};

function InfoRow({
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
    <div className="p-3 rounded-xl bg-slate-50 border border-slate-100">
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
