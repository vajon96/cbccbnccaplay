import React, { useCallback, useEffect, useMemo, useState } from "react";
import { useNavigate } from "react-router-dom";
import {
  AlertCircle,
  Bell,
  Check,
  CheckCircle2,
  Clock,
  Eye,
  EyeOff,
  History,
  KeyRound,
  Loader2,
  Lock,
  LogOut,
  RefreshCw,
  Send,
  Shield,
  ShieldAlert,
  ShieldCheck,
  User,
  XCircle,
} from "lucide-react";
import { auth } from "../../firebase";
import { useAuth } from "../../context/AuthContext";
import { resolveMediaUrl } from "../../lib/api";
import {
  executeAuthorizedFirebasePasswordUpdate,
  fetchMyPasswordChangeState,
  markSecurityNotificationRead,
  maskEmail,
  submitPasswordChangeRequest,
  validatePasswordStrength,
  type AccountSecuritySnapshot,
} from "../../services/passwordChangeService";
import type {
  PasswordChangeRequestRecord,
  PasswordChangeRequestStatus,
  PasswordSecurityNotification,
} from "../../types/passwordChange";

type SecuritySubTab = "change-password" | "status" | "history" | "notifications";

export interface AccountSecurityPanelProps {
  userUid: string;
  fallbackName?: string;
  fallbackUserId?: string;
  fallbackCadetNumber?: string;
  fallbackPhotoUrl?: string;
  fallbackEmail?: string;
  readOnly?: boolean;
  initialSubTab?: SecuritySubTab;
}

function formatDateTime(iso?: string): string {
  if (!iso) return "—";
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return "—";
  return d.toLocaleString(undefined, {
    year: "numeric",
    month: "short",
    day: "2-digit",
    hour: "2-digit",
    minute: "2-digit",
  });
}

function formatRemainingCountdown(expiresAt?: string, nowMs = Date.now()): string {
  if (!expiresAt) return "00:00";
  const expMs = Date.parse(expiresAt);
  if (Number.isNaN(expMs) || expMs <= nowMs) return "Expired";
  const totalSec = Math.max(0, Math.floor((expMs - nowMs) / 1000));
  const mins = Math.floor(totalSec / 60);
  const secs = totalSec % 60;
  return `${String(mins).padStart(2, "0")}:${String(secs).padStart(2, "0")}`;
}

function getStatusBadgeStyle(status: PasswordChangeRequestStatus): {
  classes: string;
  dot: string;
} {
  switch (status) {
    case "Pending":
      return {
        classes: "bg-amber-50 text-amber-800 border-amber-200",
        dot: "bg-amber-500",
      };
    case "Approved":
      return {
        classes: "bg-sky-50 text-sky-800 border-sky-200",
        dot: "bg-sky-500",
      };
    case "Completed":
      return {
        classes: "bg-emerald-50 text-emerald-800 border-emerald-200",
        dot: "bg-emerald-600",
      };
    case "Rejected":
      return {
        classes: "bg-rose-50 text-rose-800 border-rose-200",
        dot: "bg-rose-600",
      };
    case "Expired":
    default:
      return {
        classes: "bg-slate-100 text-slate-700 border-slate-300",
        dot: "bg-slate-500",
      };
  }
}

export const AccountSecurityPanel: React.FC<AccountSecurityPanelProps> = ({
  userUid,
  fallbackName = "BNCC Registered Member",
  fallbackUserId = "",
  fallbackCadetNumber = "",
  fallbackPhotoUrl = "",
  fallbackEmail = "",
  readOnly = false,
  initialSubTab = "change-password",
}) => {
  const navigate = useNavigate();
  const { logout } = useAuth();

  const [subTab, setSubTab] = useState<SecuritySubTab>(initialSubTab);
  const [loading, setLoading] = useState(true);
  const [refreshing, setRefreshing] = useState(false);
  const [loadError, setLoadError] = useState<string | null>(null);

  const [identity, setIdentity] = useState<AccountSecuritySnapshot | null>(null);
  const [requests, setRequests] = useState<PasswordChangeRequestRecord[]>([]);
  const [activeRequest, setActiveRequest] = useState<PasswordChangeRequestRecord | null>(null);
  const [notifications, setNotifications] = useState<PasswordSecurityNotification[]>([]);

  // Request submission form
  const [requestReason, setRequestReason] = useState("");
  const [submittingRequest, setSubmittingRequest] = useState(false);

  // Authorized password update form (client-side Firebase Auth ONLY — never transmitted to server)
  const [currentPassword, setCurrentPassword] = useState("");
  const [newPassword, setNewPassword] = useState("");
  const [confirmPassword, setConfirmPassword] = useState("");
  const [showCurrentPw, setShowCurrentPw] = useState(false);
  const [showNewPw, setShowNewPw] = useState(false);
  const [updatingPassword, setUpdatingPassword] = useState(false);
  const [requiresReLogin, setRequiresReLogin] = useState(false);

  // Countdown clock when Approved
  const [nowMs, setNowMs] = useState(() => Date.now());

  const [feedback, setFeedback] = useState<{
    type: "success" | "error";
    text: string;
  } | null>(null);

  const loadState = useCallback(
    async (silent = false) => {
      if (readOnly) {
        setLoading(false);
        return;
      }
      if (silent) setRefreshing(true);
      else setLoading(true);
      setLoadError(null);
      try {
        const res = await fetchMyPasswordChangeState(userUid);
        setIdentity(res.identitySnapshot);
        setRequests(res.requests);
        setActiveRequest(res.activeRequest);
        setNotifications(res.notifications);
      } catch (err: any) {
        setLoadError(
          err?.message || "Unable to load Account Security verification status."
        );
      } finally {
        setLoading(false);
        setRefreshing(false);
      }
    },
    [userUid, readOnly]
  );

  useEffect(() => {
    void loadState(false);
  }, [loadState]);

  useEffect(() => {
    if (activeRequest?.status !== "Approved" || !activeRequest?.authorizationExpiresAt) {
      return;
    }
    const timer = setInterval(() => {
      const t = Date.now();
      setNowMs(t);
      const exp = Date.parse(activeRequest.authorizationExpiresAt || "");
      if (!Number.isNaN(exp) && exp <= t) {
        void loadState(true);
      }
    }, 1000);
    return () => clearInterval(timer);
  }, [activeRequest?.status, activeRequest?.authorizationExpiresAt, loadState]);

  const resolvedIdentity: AccountSecuritySnapshot = useMemo(
    () => ({
      userUid: identity?.userUid || userUid,
      userId: identity?.userId || fallbackUserId || userUid,
      cadetNumber: identity?.cadetNumber || fallbackCadetNumber || "",
      displayName: identity?.displayName || fallbackName,
      photoUrl: identity?.photoUrl || fallbackPhotoUrl || "",
      maskedEmail:
        identity?.maskedEmail || maskEmail(fallbackEmail || auth.currentUser?.email),
      accountType: identity?.accountType || "Registered Member",
      registrationDate: identity?.registrationDate || "",
    }),
    [identity, userUid, fallbackUserId, fallbackCadetNumber, fallbackName, fallbackPhotoUrl, fallbackEmail]
  );

  const avatarSrc = resolveMediaUrl(resolvedIdentity.photoUrl || "");
  const latestRequest = activeRequest || requests[0] || null;
  const unreadNotifCount = notifications.filter((n) => !n.isRead).length;
  const strength = useMemo(() => validatePasswordStrength(newPassword), [newPassword]);
  const passwordsMatch = Boolean(newPassword && confirmPassword && newPassword === confirmPassword);

  const hasPasswordProvider = Boolean(
    auth.currentUser?.providerData?.some((p) => p?.providerId === "password")
  );

  const approvalCountdown =
    activeRequest?.status === "Approved"
      ? formatRemainingCountdown(activeRequest.authorizationExpiresAt, nowMs)
      : "";
  const isApprovalActive =
    activeRequest?.status === "Approved" && approvalCountdown !== "Expired";

  const handleSubmitRequest = async (e: React.FormEvent) => {
    e.preventDefault();
    if (readOnly) return;
    setFeedback(null);
    setSubmittingRequest(true);
    try {
      await submitPasswordChangeRequest(requestReason);
      setRequestReason("");
      await loadState(true);
      setFeedback({
        type: "success",
        text: "Password change verification request submitted. An administrator will review your account identity before unlocking password update.",
      });
      setSubTab("status");
    } catch (err: any) {
      setFeedback({
        type: "error",
        text: err?.message || "Failed to submit password change request.",
      });
      await loadState(true);
    } finally {
      setSubmittingRequest(false);
    }
  };

  const handleUpdatePassword = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!activeRequest || !isApprovalActive || readOnly) return;
    setFeedback(null);
    setRequiresReLogin(false);

    if (!strength.valid) {
      setFeedback({
        type: "error",
        text: strength.errors[0] || "Password does not meet required security standards.",
      });
      return;
    }
    if (newPassword !== confirmPassword) {
      setFeedback({
        type: "error",
        text: "New password and confirmation do not match.",
      });
      return;
    }

    setUpdatingPassword(true);
    try {
      const result = await executeAuthorizedFirebasePasswordUpdate({
        requestId: activeRequest.requestId,
        currentPassword,
        newPassword,
      });

      // Immediately clear sensitive inputs from React component state
      setCurrentPassword("");
      setNewPassword("");
      setConfirmPassword("");

      if (result.success) {
        await loadState(true);
        setFeedback({
          type: "success",
          text: "Your password has been updated securely via Firebase Authentication. Your temporary approval token has been invalidated.",
        });
        setSubTab("status");
      } else {
        setRequiresReLogin(Boolean(result.requiresReLogin));
        setFeedback({
          type: "error",
          text: result.error || "Unable to update password via Firebase Authentication.",
        });
      }
    } finally {
      setUpdatingPassword(false);
    }
  };

  const handleReSignIn = async () => {
    await logout();
    navigate("/login");
  };

  const handleMarkNotifRead = async (notifId?: string) => {
    setNotifications((prev) =>
      prev.map((n) => (!notifId || n.id === notifId ? { ...n, isRead: true } : n))
    );
    await markSecurityNotificationRead(notifId);
  };

  if (readOnly) {
    return (
      <section className="bg-white rounded-2xl border border-slate-200 shadow-sm p-6 sm:p-8 text-slate-900">
        <div className="flex items-start gap-3">
          <div className="w-10 h-10 rounded-xl bg-[#002147] text-[#C5A059] flex items-center justify-center shrink-0">
            <Lock size={20} />
          </div>
          <div>
            <h2 className="text-base font-extrabold text-[#002147]">
              Account Security — Owner Access Only
            </h2>
            <p className="text-xs text-slate-600 mt-1 max-w-2xl leading-relaxed">
              Account Security controls, password change requests, and Firebase Authentication updates can only be accessed directly by the authenticated account owner. Administrators review requests from the Admin Panel under{" "}
              <span className="font-bold text-[#002147]">Password Change Request Management</span> and never view or edit user passwords.
            </p>
          </div>
        </div>
      </section>
    );
  }

  return (
    <section className="bg-white rounded-2xl border border-slate-200 shadow-sm overflow-hidden text-slate-900">
      {/* Header Banner */}
      <div className="bg-[#002147] px-6 py-5 text-white flex flex-col sm:flex-row sm:items-center justify-between gap-4 border-b border-[#C5A059]/30">
        <div className="flex items-center gap-3 min-w-0">
          <div className="w-10 h-10 rounded-xl bg-[#C5A059]/20 border border-[#C5A059]/40 flex items-center justify-center text-[#C5A059] shrink-0">
            <Shield size={20} />
          </div>
          <div className="min-w-0">
            <h2 className="text-base font-extrabold tracking-tight text-white">
              Account Security &amp; Password Authorization
            </h2>
            <p className="text-xs text-slate-300 mt-0.5">
              Admin-verified password change requests backed by Firebase Authentication
            </p>
          </div>
        </div>

        <button
          type="button"
          disabled={refreshing || loading}
          onClick={() => void loadState(true)}
          className="self-start sm:self-auto px-3.5 py-2 rounded-xl bg-white/10 hover:bg-white/20 border border-white/15 text-xs font-bold text-white flex items-center gap-1.5 cursor-pointer disabled:opacity-50"
        >
          <RefreshCw size={13} className={refreshing ? "animate-spin" : ""} />
          <span>{refreshing ? "Refreshing..." : "Refresh Status"}</span>
        </button>
      </div>

      {/* 4 Account Security Sub-Tabs */}
      <div className="px-4 sm:px-6 py-3 bg-slate-50 border-b border-slate-200 flex flex-wrap items-center gap-2">
        {(
          [
            { id: "change-password", label: "Change Password", icon: KeyRound },
            { id: "status", label: "Password Change Request Status", icon: ShieldCheck },
            { id: "history", label: "Request History", icon: History },
            {
              id: "notifications",
              label: "Security Notifications",
              icon: Bell,
              count: unreadNotifCount,
            },
          ] as Array<{
            id: SecuritySubTab;
            label: string;
            icon: any;
            count?: number;
          }>
        ).map((tab) => {
          const Icon = tab.icon;
          const active = subTab === tab.id;
          return (
            <button
              key={tab.id}
              type="button"
              onClick={() => setSubTab(tab.id)}
              className={`px-3.5 py-2 rounded-xl text-xs font-bold flex items-center gap-2 transition-colors cursor-pointer ${
                active
                  ? "bg-[#002147] text-white shadow-sm"
                  : "bg-white text-slate-700 border border-slate-200 hover:border-[#002147]/40 hover:text-[#002147]"
              }`}
            >
              <Icon size={14} className={active ? "text-[#C5A059]" : "text-slate-500"} />
              <span>{tab.label}</span>
              {tab.count !== undefined && tab.count > 0 && (
                <span
                  className={`px-1.5 py-0.5 rounded text-[10px] font-mono tabular-nums font-extrabold ${
                    active ? "bg-[#C5A059] text-[#002147]" : "bg-[#002147] text-white"
                  }`}
                >
                  {tab.count}
                </span>
              )}
            </button>
          );
        })}
      </div>

      {/* Feedback & Error Notices */}
      <div className="p-5 sm:p-6 space-y-5">
        {feedback && (
          <div
            className={`p-4 rounded-xl border text-xs font-semibold flex flex-col sm:flex-row sm:items-center justify-between gap-3 ${
              feedback.type === "success"
                ? "bg-emerald-50 border-emerald-200 text-emerald-900"
                : "bg-rose-50 border-rose-200 text-rose-900"
            }`}
          >
            <div className="flex items-start gap-2.5">
              {feedback.type === "success" ? (
                <CheckCircle2 size={16} className="text-emerald-600 shrink-0 mt-0.5" />
              ) : (
                <AlertCircle size={16} className="text-rose-600 shrink-0 mt-0.5" />
              )}
              <span className="leading-relaxed">{feedback.text}</span>
            </div>
            {requiresReLogin && (
              <button
                type="button"
                onClick={() => void handleReSignIn()}
                className="px-3.5 py-2 rounded-lg bg-[#002147] hover:bg-[#00336b] text-white text-xs font-bold flex items-center gap-1.5 shrink-0 cursor-pointer"
              >
                <LogOut size={13} />
                <span>Sign In Again</span>
              </button>
            )}
          </div>
        )}

        {loadError && (
          <div className="p-4 rounded-xl border border-rose-200 bg-rose-50 text-xs font-semibold text-rose-800 flex items-center gap-2">
            <AlertCircle size={16} className="shrink-0" />
            <span>{loadError}</span>
          </div>
        )}

        {loading ? (
          <div className="py-12 flex flex-col items-center justify-center gap-3 text-slate-500">
            <Loader2 size={28} className="animate-spin text-[#002147]" />
            <p className="text-xs font-bold uppercase tracking-wider">
              Loading Account Security Records...
            </p>
          </div>
        ) : (
          <>
            {/* SUB-TAB 1: CHANGE PASSWORD (REQUEST FORM OR APPROVED UPDATE FORM) */}
            {subTab === "change-password" && (
              <div className="grid grid-cols-1 lg:grid-cols-12 gap-6">
                {/* Left Column: Non-editable Verified Identity Card */}
                <div className="lg:col-span-5 space-y-4">
                  <div className="p-5 rounded-2xl bg-slate-50 border border-slate-200 space-y-4">
                    <div className="flex items-center justify-between gap-2">
                      <h3 className="text-xs font-extrabold uppercase tracking-wider text-[#002147]">
                        Verified Account Identity
                      </h3>
                      <span className="text-[11px] font-semibold text-slate-500 flex items-center gap-1">
                        <Lock size={11} /> Locked
                      </span>
                    </div>

                    <div className="flex items-center gap-3.5">
                      <div className="w-16 h-16 rounded-2xl bg-[#002147] border-2 border-[#C5A059] overflow-hidden flex items-center justify-center shrink-0">
                        {avatarSrc ? (
                          <img
                            src={avatarSrc}
                            alt={resolvedIdentity.displayName}
                            className="w-full h-full object-cover"
                            referrerPolicy="no-referrer"
                          />
                        ) : (
                          <User size={26} className="text-[#C5A059]" />
                        )}
                      </div>
                      <div className="min-w-0">
                        <p className="text-sm font-extrabold text-[#002147] truncate">
                          {resolvedIdentity.displayName}
                        </p>
                        <p className="text-xs text-slate-600 mt-0.5">
                          {resolvedIdentity.accountType}
                        </p>
                      </div>
                    </div>

                    <div className="space-y-2.5 text-xs pt-1">
                      <ReadOnlyField
                        label="User ID / Permanent ID"
                        value={resolvedIdentity.userId || "Registered Account"}
                        mono
                      />
                      <ReadOnlyField
                        label="Cadet Number"
                        value={resolvedIdentity.cadetNumber || "Not Assigned"}
                        mono
                      />
                      <ReadOnlyField
                        label="Registered Email (Masked)"
                        value={resolvedIdentity.maskedEmail}
                        mono
                      />
                    </div>

                    <p className="text-[11px] text-slate-500 leading-relaxed border-t border-slate-200 pt-3">
                      Identity details are retrieved automatically from your verified institutional profile and cannot be altered inside security requests.
                    </p>
                  </div>
                </div>

                {/* Right Column: Action Form based on Approval State */}
                <div className="lg:col-span-7">
                  {isApprovalActive && activeRequest ? (
                    <form
                      onSubmit={handleUpdatePassword}
                      className="p-5 sm:p-6 rounded-2xl border border-sky-200 bg-sky-50/40 space-y-5"
                    >
                      <div className="flex flex-wrap items-start justify-between gap-3 border-b border-sky-200 pb-4">
                        <div>
                          <div className="flex items-center gap-2 text-sky-900">
                            <ShieldCheck size={18} className="text-emerald-600" />
                            <h3 className="text-sm font-extrabold">
                              Password Update Authorized
                            </h3>
                          </div>
                          <p className="text-xs text-slate-600 mt-1">
                            Approved by {activeRequest.reviewedByName || "BNCC Administrator"}. Your new password goes directly to Firebase Authentication and is never sent to or stored on BNCC servers.
                          </p>
                        </div>
                        <div className="px-3 py-1.5 rounded-xl bg-[#002147] text-white text-right shrink-0">
                          <p className="text-[10px] uppercase tracking-wider text-[#C5A059] font-bold">
                            Window Expires
                          </p>
                          <p className="text-sm font-mono tabular-nums font-extrabold">
                            {approvalCountdown}
                          </p>
                        </div>
                      </div>

                      {hasPasswordProvider && (
                        <div className="space-y-1.5">
                          <label className="block text-xs font-bold text-slate-700">
                            Current Account Password
                          </label>
                          <div className="relative">
                            <input
                              type={showCurrentPw ? "text" : "password"}
                              required
                              autoComplete="current-password"
                              value={currentPassword}
                              onChange={(e) => setCurrentPassword(e.target.value)}
                              placeholder="Enter your current password"
                              className="w-full px-3.5 py-2.5 pr-10 rounded-xl border border-slate-300 bg-white text-sm text-slate-900 outline-none focus:border-[#002147]"
                            />
                            <button
                              type="button"
                              aria-label={showCurrentPw ? "Hide current password" : "Show current password"}
                              onClick={() => setShowCurrentPw((v) => !v)}
                              className="absolute right-3 top-1/2 -translate-y-1/2 text-slate-500 hover:text-slate-800 cursor-pointer"
                            >
                              {showCurrentPw ? <EyeOff size={16} /> : <Eye size={16} />}
                            </button>
                          </div>
                        </div>
                      )}

                      <div className="space-y-1.5">
                        <label className="block text-xs font-bold text-slate-700">
                          New Strong Password
                        </label>
                        <div className="relative">
                          <input
                            type={showNewPw ? "text" : "password"}
                            required
                            autoComplete="new-password"
                            value={newPassword}
                            onChange={(e) => setNewPassword(e.target.value)}
                            placeholder="Minimum 8 chars with upper, lower, number & symbol"
                            className="w-full px-3.5 py-2.5 pr-10 rounded-xl border border-slate-300 bg-white text-sm text-slate-900 outline-none focus:border-[#002147]"
                          />
                          <button
                            type="button"
                            aria-label={showNewPw ? "Hide new password" : "Show new password"}
                            onClick={() => setShowNewPw((v) => !v)}
                            className="absolute right-3 top-1/2 -translate-y-1/2 text-slate-500 hover:text-slate-800 cursor-pointer"
                          >
                            {showNewPw ? <EyeOff size={16} /> : <Eye size={16} />}
                          </button>
                        </div>

                        {/* Strength Indicator */}
                        {newPassword.length > 0 && (
                          <div className="pt-2 space-y-2">
                            <div className="flex items-center justify-between text-[11px] font-bold">
                              <span className="text-slate-600">Password Strength</span>
                              <span
                                className={
                                  strength.valid
                                    ? "text-emerald-700"
                                    : strength.score >= 3
                                    ? "text-amber-700"
                                    : "text-rose-700"
                                }
                              >
                                {strength.label}
                              </span>
                            </div>
                            <div className="grid grid-cols-5 gap-1 h-1.5">
                              {[1, 2, 3, 4, 5].map((step) => (
                                <div
                                  key={step}
                                  className={`rounded-full ${
                                    strength.score >= step
                                      ? strength.valid
                                        ? "bg-emerald-600"
                                        : strength.score >= 3
                                        ? "bg-amber-500"
                                        : "bg-rose-500"
                                      : "bg-slate-200"
                                  }`}
                                />
                              ))}
                            </div>
                            <div className="grid grid-cols-1 sm:grid-cols-2 gap-1 text-[11px]">
                              <CheckRule ok={strength.checks.minLength} label="8+ characters" />
                              <CheckRule ok={strength.checks.hasUpper} label="Uppercase letter (A-Z)" />
                              <CheckRule ok={strength.checks.hasLower} label="Lowercase letter (a-z)" />
                              <CheckRule ok={strength.checks.hasNumber} label="Numeric digit (0-9)" />
                              <CheckRule ok={strength.checks.hasSpecial} label="Special character (@#$!)" />
                            </div>
                          </div>
                        )}
                      </div>

                      <div className="space-y-1.5">
                        <label className="block text-xs font-bold text-slate-700">
                          Confirm New Password
                        </label>
                        <input
                          type={showNewPw ? "text" : "password"}
                          required
                          autoComplete="new-password"
                          value={confirmPassword}
                          onChange={(e) => setConfirmPassword(e.target.value)}
                          placeholder="Re-enter your new password"
                          className="w-full px-3.5 py-2.5 rounded-xl border border-slate-300 bg-white text-sm text-slate-900 outline-none focus:border-[#002147]"
                        />
                        {confirmPassword.length > 0 && (
                          <p
                            className={`text-[11px] font-semibold ${
                              passwordsMatch ? "text-emerald-700" : "text-rose-700"
                            }`}
                          >
                            {passwordsMatch ? "Passwords match." : "Passwords do not match."}
                          </p>
                        )}
                      </div>

                      <div className="pt-2 flex flex-wrap items-center justify-between gap-3">
                        <span className="text-[11px] text-slate-500">
                          Single-use approval · Request ID:{" "}
                          <span className="font-mono">{activeRequest.requestId}</span>
                        </span>
                        <button
                          type="submit"
                          disabled={updatingPassword || !strength.valid || !passwordsMatch}
                          className="px-5 py-2.5 rounded-xl bg-[#002147] hover:bg-[#00336b] text-white text-xs font-extrabold flex items-center gap-2 cursor-pointer disabled:opacity-50"
                        >
                          {updatingPassword ? (
                            <Loader2 size={14} className="animate-spin" />
                          ) : (
                            <ShieldCheck size={14} className="text-[#C5A059]" />
                          )}
                          <span>
                            {updatingPassword ? "Updating Password..." : "Update Password"}
                          </span>
                        </button>
                      </div>
                    </form>
                  ) : activeRequest?.status === "Pending" ? (
                    <div className="p-6 rounded-2xl border border-amber-200 bg-amber-50/70 space-y-4">
                      <div className="flex items-start gap-3">
                        <div className="w-10 h-10 rounded-xl bg-amber-100 text-amber-800 flex items-center justify-center shrink-0">
                          <Clock size={20} />
                        </div>
                        <div className="space-y-1">
                          <h3 className="text-sm font-extrabold text-amber-950">
                            Pending Administrator Verification
                          </h3>
                          <p className="text-xs text-amber-900/90 leading-relaxed">
                            Your account already has an active password change request (
                            <span className="font-mono font-bold">{activeRequest.requestId}</span>) submitted on{" "}
                            <span className="font-semibold tabular-nums">
                              {formatDateTime(activeRequest.submittedAt)}
                            </span>
                            . Multiple simultaneous pending requests are blocked for account security.
                          </p>
                        </div>
                      </div>
                      <div className="flex flex-wrap gap-2.5 pt-1">
                        <button
                          type="button"
                          onClick={() => setSubTab("status")}
                          className="px-4 py-2 rounded-xl bg-[#002147] text-white text-xs font-bold cursor-pointer hover:bg-[#00336b]"
                        >
                          View Request Status
                        </button>
                      </div>
                    </div>
                  ) : (
                    <form
                      onSubmit={handleSubmitRequest}
                      className="p-5 sm:p-6 rounded-2xl border border-slate-200 bg-white space-y-4"
                    >
                      <div className="space-y-1">
                        <h3 className="text-sm font-extrabold text-[#002147] flex items-center gap-2">
                          <KeyRound size={16} className="text-[#C5A059]" />
                          <span>Request Password Change Authorization</span>
                        </h3>
                        <p className="text-xs text-slate-600 leading-relaxed">
                          To protect your cadet account, password changes require administrator ownership verification. Submit this request first — once approved, your Firebase Authentication password update form will unlock right here.
                        </p>
                      </div>

                      <div className="space-y-1.5">
                        <label className="block text-xs font-bold text-slate-700">
                          Request Reason <span className="font-normal text-slate-500">(Optional)</span>
                        </label>
                        <textarea
                          rows={3}
                          maxLength={1000}
                          value={requestReason}
                          onChange={(e) => setRequestReason(e.target.value)}
                          placeholder="e.g., Routine security password rotation or updating device credentials"
                          className="w-full px-3.5 py-2.5 rounded-xl border border-slate-300 bg-white text-xs sm:text-sm text-slate-900 outline-none focus:border-[#002147] resize-none"
                        />
                        <p className="text-[11px] text-slate-500">
                          Do not enter any current or new passwords in the reason field.
                        </p>
                      </div>

                      <div className="pt-2 flex flex-wrap items-center justify-between gap-3 border-t border-slate-100">
                        <span className="text-[11px] text-slate-500">
                          Admins verify identity only — never your password.
                        </span>
                        <button
                          type="submit"
                          disabled={submittingRequest}
                          className="px-5 py-2.5 rounded-xl bg-[#002147] hover:bg-[#00336b] text-white text-xs font-extrabold flex items-center gap-2 cursor-pointer disabled:opacity-50"
                        >
                          {submittingRequest ? (
                            <Loader2 size={14} className="animate-spin" />
                          ) : (
                            <Send size={14} className="text-[#C5A059]" />
                          )}
                          <span>
                            {submittingRequest ? "Submitting..." : "Submit Request"}
                          </span>
                        </button>
                      </div>
                    </form>
                  )}
                </div>
              </div>
            )}

            {/* SUB-TAB 2: PASSWORD CHANGE REQUEST STATUS */}
            {subTab === "status" && (
              <div className="space-y-5">
                {!latestRequest ? (
                  <div className="p-8 rounded-2xl border border-dashed border-slate-300 bg-slate-50 text-center space-y-3">
                    <Shield size={28} className="mx-auto text-slate-400" />
                    <h3 className="text-sm font-extrabold text-[#002147]">
                      No Password Change Requests Submitted
                    </h3>
                    <p className="text-xs text-slate-600 max-w-md mx-auto">
                      You have not submitted a password change request yet. Submit a request from the Change Password tab whenever you want to update your account password.
                    </p>
                    <button
                      type="button"
                      onClick={() => setSubTab("change-password")}
                      className="px-4 py-2 rounded-xl bg-[#002147] text-white text-xs font-bold cursor-pointer hover:bg-[#00336b]"
                    >
                      Open Change Password Request
                    </button>
                  </div>
                ) : (
                  <div className="p-5 sm:p-6 rounded-2xl border border-slate-200 bg-white space-y-5">
                    <div className="flex flex-wrap items-start justify-between gap-4 border-b border-slate-100 pb-4">
                      <div>
                        <p className="text-[11px] font-mono tabular-nums text-slate-500">
                          Request ID: {latestRequest.requestId}
                        </p>
                        <h3 className="text-base font-extrabold text-[#002147] mt-0.5">
                          Current Lifecycle Status
                        </h3>
                      </div>
                      <StatusBadge status={latestRequest.status} />
                    </div>

                    <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-3 text-xs">
                      <ReadOnlyField
                        label="Submitted Date"
                        value={formatDateTime(latestRequest.submittedAt)}
                        mono
                      />
                      <ReadOnlyField
                        label="Reviewed / Approved Date"
                        value={formatDateTime(latestRequest.reviewedAt)}
                        mono
                      />
                      <ReadOnlyField
                        label={
                          latestRequest.status === "Approved"
                            ? "Authorization Expires"
                            : "Completed Date"
                        }
                        value={
                          latestRequest.status === "Approved"
                            ? `${formatDateTime(latestRequest.authorizationExpiresAt)} (${approvalCountdown})`
                            : formatDateTime(latestRequest.completedAt)
                        }
                        mono
                      />
                      <ReadOnlyField
                        label="Reviewed By"
                        value={latestRequest.reviewedByName || "Pending Admin Review"}
                      />
                    </div>

                    {latestRequest.requestReason && (
                      <div className="p-3.5 rounded-xl bg-slate-50 border border-slate-200 text-xs">
                        <p className="text-[11px] font-bold uppercase tracking-wider text-slate-500">
                          Your Submitted Reason
                        </p>
                        <p className="mt-1 text-slate-800">{latestRequest.requestReason}</p>
                      </div>
                    )}

                    {latestRequest.status === "Rejected" && latestRequest.rejectionReason && (
                      <div className="p-4 rounded-xl bg-rose-50 border border-rose-200 text-xs text-rose-900 space-y-1">
                        <p className="font-extrabold flex items-center gap-1.5">
                          <XCircle size={15} className="text-rose-600" />
                          <span>Administrator Rejection Reason</span>
                        </p>
                        <p>{latestRequest.rejectionReason}</p>
                      </div>
                    )}

                    {latestRequest.status === "Expired" && (
                      <div className="p-4 rounded-xl bg-slate-100 border border-slate-300 text-xs text-slate-800 flex flex-wrap items-center justify-between gap-3">
                        <span>
                          Your previous authorization expired before completion. You may submit a new password change request now.
                        </span>
                        <button
                          type="button"
                          onClick={() => setSubTab("change-password")}
                          className="px-3.5 py-2 rounded-lg bg-[#002147] text-white font-bold cursor-pointer"
                        >
                          Submit New Request
                        </button>
                      </div>
                    )}

                    {latestRequest.status === "Approved" && isApprovalActive && (
                      <div className="p-4 rounded-xl bg-sky-50 border border-sky-200 flex flex-wrap items-center justify-between gap-3">
                        <div className="text-xs text-sky-900">
                          <p className="font-extrabold">
                            Authorization Active — Time Remaining:{" "}
                            <span className="font-mono tabular-nums">{approvalCountdown}</span>
                          </p>
                          <p className="mt-0.5 text-sky-800">
                            Proceed to the Change Password tab to set your new password in Firebase Authentication.
                          </p>
                        </div>
                        <button
                          type="button"
                          onClick={() => setSubTab("change-password")}
                          className="px-4 py-2 rounded-xl bg-[#002147] hover:bg-[#00336b] text-white text-xs font-extrabold cursor-pointer"
                        >
                          Update Password Now
                        </button>
                      </div>
                    )}
                  </div>
                )}
              </div>
            )}

            {/* SUB-TAB 3: REQUEST HISTORY */}
            {subTab === "history" && (
              <div className="space-y-4">
                {requests.length === 0 ? (
                  <div className="p-8 rounded-2xl border border-dashed border-slate-300 bg-slate-50 text-center text-xs text-slate-600">
                    No password change request history found for this account.
                  </div>
                ) : (
                  <div className="overflow-x-auto rounded-2xl border border-slate-200">
                    <table className="w-full text-left border-collapse text-xs">
                      <thead>
                        <tr className="bg-slate-50 border-b border-slate-200 text-[11px] font-bold uppercase tracking-wider text-slate-600">
                          <th className="py-3 px-4">Request Date</th>
                          <th className="py-3 px-4">Approval Date</th>
                          <th className="py-3 px-4">Completion Date</th>
                          <th className="py-3 px-4">Status</th>
                          <th className="py-3 px-4">Admin Decision / Notes</th>
                        </tr>
                      </thead>
                      <tbody className="divide-y divide-slate-100 bg-white">
                        {requests.map((req) => (
                          <tr key={req.requestId} className="hover:bg-slate-50/70">
                            <td className="py-3 px-4 font-mono tabular-nums whitespace-nowrap text-slate-800">
                              <div>{formatDateTime(req.submittedAt)}</div>
                              <div className="text-[10px] text-slate-400">{req.requestId}</div>
                            </td>
                            <td className="py-3 px-4 font-mono tabular-nums whitespace-nowrap text-slate-700">
                              {req.status === "Rejected" ? "—" : formatDateTime(req.reviewedAt)}
                            </td>
                            <td className="py-3 px-4 font-mono tabular-nums whitespace-nowrap text-slate-700">
                              {formatDateTime(req.completedAt)}
                            </td>
                            <td className="py-3 px-4 whitespace-nowrap">
                              <StatusBadge status={req.status} />
                            </td>
                            <td className="py-3 px-4 text-slate-700 max-w-xs">
                              {req.status === "Rejected" ? (
                                <div>
                                  <span className="font-bold text-rose-700">
                                    Rejected by {req.reviewedByName || "Admin"}
                                  </span>
                                  {req.rejectionReason && (
                                    <p className="text-slate-600 mt-0.5">{req.rejectionReason}</p>
                                  )}
                                </div>
                              ) : req.status === "Completed" ? (
                                <span>
                                  Approved by {req.reviewedByName || "Admin"} · Password updated cleanly
                                </span>
                              ) : req.status === "Approved" ? (
                                <span>
                                  Approved by {req.reviewedByName || "Admin"} · Awaiting user completion
                                </span>
                              ) : req.status === "Expired" ? (
                                <span>Approval window expired before password update</span>
                              ) : (
                                <span className="text-amber-800 font-semibold">
                                  Under administrator verification
                                </span>
                              )}
                            </td>
                          </tr>
                        ))}
                      </tbody>
                    </table>
                  </div>
                )}
              </div>
            )}

            {/* SUB-TAB 4: SECURITY NOTIFICATIONS */}
            {subTab === "notifications" && (
              <div className="space-y-4">
                <div className="flex items-center justify-between">
                  <p className="text-xs font-bold text-slate-600">
                    Recent security events for this account ({notifications.length})
                  </p>
                  {unreadNotifCount > 0 && (
                    <button
                      type="button"
                      onClick={() => void handleMarkNotifRead()}
                      className="text-xs font-bold text-[#002147] hover:text-[#C5A059] cursor-pointer"
                    >
                      Mark all as read
                    </button>
                  )}
                </div>

                {notifications.length === 0 ? (
                  <div className="p-8 rounded-2xl border border-dashed border-slate-300 bg-slate-50 text-center text-xs text-slate-600">
                    No security notifications recorded yet.
                  </div>
                ) : (
                  <div className="space-y-2.5">
                    {notifications.map((notif) => (
                      <div
                        key={notif.id}
                        onClick={() => {
                          if (!notif.isRead) void handleMarkNotifRead(notif.id);
                        }}
                        className={`p-4 rounded-xl border transition-colors cursor-pointer flex items-start gap-3 ${
                          notif.isRead
                            ? "bg-white border-slate-200"
                            : "bg-sky-50/70 border-sky-200"
                        }`}
                      >
                        <div
                          className={`w-9 h-9 rounded-lg flex items-center justify-center shrink-0 ${
                            notif.type === "Alert"
                              ? "bg-rose-100 text-rose-700"
                              : notif.type === "Success"
                              ? "bg-emerald-100 text-emerald-700"
                              : "bg-[#002147]/10 text-[#002147]"
                          }`}
                        >
                          {notif.type === "Alert" ? (
                            <ShieldAlert size={18} />
                          ) : notif.type === "Success" ? (
                            <ShieldCheck size={18} />
                          ) : (
                            <Bell size={18} />
                          )}
                        </div>
                        <div className="min-w-0 flex-1 space-y-1">
                          <div className="flex flex-wrap items-center justify-between gap-2">
                            <p className="text-xs font-extrabold text-[#002147]">
                              {notif.title}
                            </p>
                            <span className="text-[11px] font-mono tabular-nums text-slate-500">
                              {formatDateTime(notif.createdAtIso)}
                            </span>
                          </div>
                          <p className="text-xs text-slate-600 leading-relaxed">
                            {notif.message}
                          </p>
                        </div>
                      </div>
                    ))}
                  </div>
                )}
              </div>
            )}
          </>
        )}
      </div>
    </section>
  );
};

function ReadOnlyField({
  label,
  value,
  mono,
}: {
  label: string;
  value: string;
  mono?: boolean;
}) {
  return (
    <div className="p-3 rounded-xl bg-white border border-slate-200">
      <p className="text-[10px] font-bold uppercase tracking-wider text-slate-500">
        {label}
      </p>
      <p
        className={`mt-1 font-bold text-slate-900 break-words ${
          mono ? "font-mono tabular-nums" : ""
        }`}
      >
        {value}
      </p>
    </div>
  );
}

function StatusBadge({ status }: { status: PasswordChangeRequestStatus }) {
  const style = getStatusBadgeStyle(status);
  return (
    <span
      className={`inline-flex items-center gap-1.5 px-2.5 py-1 rounded-lg border text-[11px] font-extrabold ${style.classes}`}
    >
      <span className={`w-1.5 h-1.5 rounded-full ${style.dot}`} />
      <span>{status}</span>
    </span>
  );
}

function CheckRule({ ok, label }: { ok: boolean; label: string }) {
  return (
    <div
      className={`flex items-center gap-1.5 font-semibold ${
        ok ? "text-emerald-700" : "text-slate-500"
      }`}
    >
      <Check size={12} className={ok ? "text-emerald-600" : "text-slate-300"} />
      <span>{label}</span>
    </div>
  );
}
