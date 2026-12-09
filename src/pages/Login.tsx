import { useState, useEffect, FormEvent } from "react";
import { useNavigate, useLocation, Link } from "react-router-dom";
import {
  Shield,
  Lock,
  ArrowRight,
  User as UserIcon,
  HelpCircle,
  Mail,
  UserPlus,
  BadgeCheck,
  Phone,
  Calendar,
  Building2,
  Users,
  Award,
  Info,
} from "lucide-react";
import { setSession } from "../lib/auth";
import { getDefaultLandingRoute } from "../lib/rbac";
import { useAuth } from "../context/AuthContext";
import { useLanguage } from "../context/LanguageContext";
import { useDocumentMeta } from "../hooks/useDocumentMeta";
import {
  AuthLayout,
  AuthCard,
  AuthHeader,
  AuthFooter,
  AuthInput,
  PasswordInput,
  AuthLoadingButton,
  AuthErrorMessage,
  AuthSuccessMessage,
  SecurityNotice,
  LoginMethodSelector,
  SessionResumeCard,
  ForgotPasswordModal,
} from "../components/auth";

type LoginMethodTab = "portal_email" | "cadet_id" | "officer_admin";

function sanitizeInternalRedirectPath(raw: unknown): string | null {
  if (typeof raw !== "string") return null;
  const trimmed = raw.trim();
  if (
    !trimmed ||
    !trimmed.startsWith("/") ||
    trimmed.startsWith("//") ||
    trimmed.includes("://") ||
    trimmed.includes("\\")
  ) {
    return null;
  }
  const pathOnly = trimmed.split("?")[0].split("#")[0];
  if (pathOnly === "/login" || pathOnly === "/admin") {
    return null;
  }
  return trimmed;
}

export function Login() {
  const { lang } = useLanguage();
  useDocumentMeta({
    title: "Portal Login | Cox's Bazar City College BNCC Platoon",
    description:
      "Secure sign in and unified Cadet account registration for CBCC BNCC Platoon members and officers.",
  });

  const [mode, setMode] = useState<"signin" | "register">("signin");

  const [loginMethod, setLoginMethod] = useState<LoginMethodTab>("portal_email");
  const [identifier, setIdentifier] = useState("");
  const [fullName, setFullName] = useState("");
  const [email, setEmail] = useState("");
  const [mobileNumber, setMobileNumber] = useState("");
  const [fatherName, setFatherName] = useState("");
  const [motherName, setMotherName] = useState("");
  const [dob, setDob] = useState("");
  const [institution, setInstitution] = useState("Cox's Bazar City College");
  const [requestedCadetNumber, setRequestedCadetNumber] = useState("");
  const [password, setPassword] = useState("");
  const [confirmPassword, setConfirmPassword] = useState("");
  const [error, setError] = useState("");
  const [infoMsg, setInfoMsg] = useState("");
  const [loading, setLoading] = useState(false);
  const [showResetModal, setShowResetModal] = useState(false);

  const {
    user: activeSession,
    loading: authLoading,
    loginWithEmail,
    registerWithEmail,
    loginWithCredentials,
    logout,
  } = useAuth();
  const navigate = useNavigate();
  const location = useLocation();

  const searchRedirect = new URLSearchParams(location.search).get("redirect");
  const intendedRedirect =
    sanitizeInternalRedirectPath(searchRedirect) ||
    sanitizeInternalRedirectPath((location.state as any)?.from);

  useEffect(() => {
    if (!authLoading && activeSession && intendedRedirect) {
      navigate(intendedRedirect, { replace: true });
    }
  }, [authLoading, activeSession, intendedRedirect, navigate]);

  const navigateByRole = (role?: string) => {
    if (intendedRedirect) {
      navigate(intendedRedirect, { replace: true });
      return;
    }
    navigate(getDefaultLandingRoute(role));
  };

  const handleGoToDashboard = () => {
    if (!activeSession) return;
    if (intendedRedirect) {
      navigate(intendedRedirect, { replace: true });
      return;
    }
    navigate(getDefaultLandingRoute(activeSession.role));
  };

  const handleLogoutExisting = async () => {
    await logout();
    setError("");
    setInfoMsg("");
  };

  const handleMethodChange = (nextMethod: LoginMethodTab) => {
    setLoginMethod(nextMethod);
    setIdentifier("");
    setPassword("");
    setError("");
    setInfoMsg("");
  };

  const handleSubmit = async (e: FormEvent) => {
    e.preventDefault();
    setLoading(true);
    setError("");
    setInfoMsg("");

    try {
      if (mode === "register") {
        if (!fullName.trim()) {
          setError(lang === "bn" ? "আপনার পূর্ণ নাম লিখুন।" : "Please enter your full name.");
          return;
        }
        const cleanPhone = mobileNumber.trim();
        if (!cleanPhone || cleanPhone.length < 6) {
          setError(
            lang === "bn"
              ? "সঠিক মোবাইল নম্বর প্রদান করুন।"
              : "Please enter a valid mobile number."
          );
          return;
        }
        if (!fatherName.trim() || !motherName.trim() || !dob.trim() || !institution.trim()) {
          setError(
            lang === "bn"
              ? "পিতার নাম, মাতার নাম, জন্ম তারিখ এবং শিক্ষা প্রতিষ্ঠানের তথ্য প্রদান করুন।"
              : "Please enter Father's Name, Mother's Name, Date of Birth, and Educational Institution."
          );
          return;
        }
        if (!requestedCadetNumber.trim()) {
          setError(
            lang === "bn"
              ? "আপনার ক্যাডেট নম্বর প্রদান করুন।"
              : "Please enter your Cadet Number."
          );
          return;
        }
        if (password.length < 6) {
          setError(
            lang === "bn"
              ? "পাসওয়ার্ড কমপক্ষে ৬ অক্ষরের হতে হবে।"
              : "Password must be at least 6 characters."
          );
          return;
        }
        if (password !== confirmPassword) {
          setError(lang === "bn" ? "পাসওয়ার্ড দুটি মেলেনি।" : "Passwords do not match.");
          return;
        }

        const regRes = await registerWithEmail(email, password, fullName.trim(), {
          accountType: "Cadet",
          phone: cleanPhone,
          fatherName: fatherName.trim(),
          motherName: motherName.trim(),
          dob: dob.trim(),
          institution: institution.trim(),
          requestedCadetNumber: requestedCadetNumber.trim() || undefined,
        });

        if (!regRes.success || !regRes.user) {
          setError(regRes.error || "অ্যাকাউন্ট তৈরি করা যায়নি।");
          return;
        }

        setSession(regRes.user);
        navigate(intendedRedirect || "/dashboard", { replace: true });
        return;
      }

      const res =
        loginMethod === "portal_email"
          ? await loginWithEmail(identifier, password)
          : loginMethod === "officer_admin"
          ? await loginWithCredentials(identifier, password, { requireAdmin: true })
          : await loginWithCredentials(identifier, password);

      if (!res.success || !res.user) {
        setError(res.error || "লগইন করতে ব্যর্থ হয়েছেন। তথ্য যাচাই করে আবার চেষ্টা করুন।");
        return;
      }

      setSession(res.user);
      navigateByRole(res.user.role);
    } catch (err: any) {
      setError("সিস্টেমে সমস্যা দেখা দিয়েছে: " + (err?.message || "Please try again."));
    } finally {
      setLoading(false);
    }
  };

  const identifierConfig: Record<
    LoginMethodTab,
    { label: string; placeholder: string; type: string; autoComplete: string; hint?: string }
  > = {
    portal_email: {
      label: lang === "bn" ? "নিবন্ধিত ইমেইল ঠিকানা" : "Registered Email Address",
      placeholder: "cadet@example.com",
      type: "email",
      autoComplete: "email",
      hint:
        lang === "bn"
          ? "ইমেইল ও পাসওয়ার্ড দিয়ে ক্যাডেট, আবেদনকারী বা অফিসার লগইন।"
          : "Sign in with your registered portal Email & Password.",
    },
    cadet_id: {
      label: lang === "bn" ? "ক্যাডেট নম্বর বা আবেদন আইডি" : "Cadet Number or Applicant ID",
      placeholder: "e.g. 18-01-0123 or 1111",
      type: "text",
      autoComplete: "username",
      hint:
        lang === "bn"
          ? "অ্যাডমিন কর্তৃক লিংককৃত ক্যাডেট নম্বর অথবা ভর্তি আবেদন আইডি দিয়ে লগইন করুন।"
          : "Use your Admin-linked Cadet Number or Enrollment Applicant ID.",
    },
    officer_admin: {
      label: lang === "bn" ? "অফিসার ইউজারনেম বা অফিশিয়াল ইমেইল" : "Officer Username or Official Email",
      placeholder: "admin or officer@domain.com",
      type: "text",
      autoComplete: "username",
      hint:
        lang === "bn"
          ? "প্লাটুন কমান্ডার, অ্যাডমিন, মডারেটর ও বিশেষায়িত অফিসারের জন্য।"
          : "Restricted to Platoon Commander, Admins, and authorized Officers.",
    },
  };

  const activeIdCfg = identifierConfig[loginMethod];

  return (
    <AuthLayout
      asideHeading="Cox's Bazar City College BNCC Platoon Portal"
      asideDescription="Centralized authentication for Current & Ex-Cadets, Enrollment Applicants, and Battalion Officers under 15 BNCC Battalion."
    >
      <AuthCard>
        <AuthHeader
          badgeText="15 BNCC Battalion • Army Wing"
          title={
            mode === "register"
              ? lang === "bn"
                ? "ক্যাডেট পোর্টাল অ্যাকাউন্ট তৈরি"
                : "Create Cadet Account"
              : lang === "bn"
              ? "বিএনসিসি কেন্দ্রীয় পোর্টাল লগইন"
              : "BNCC Central Portal"
          }
          subtitle="Cox's Bazar City College BNCC Cadet & Admission System"
        />

        <LoginMethodSelector
          ariaLabel="Authentication mode"
          activeId={mode}
          onChange={(next) => {
            setMode(next);
            setError("");
            setInfoMsg("");
            setPassword("");
            setConfirmPassword("");
          }}
          options={[
            {
              id: "signin",
              label: lang === "bn" ? "সাইন ইন (Sign In)" : "Sign In",
              icon: <Lock size={14} />,
            },
            {
              id: "register",
              label: lang === "bn" ? "নতুন অ্যাকাউন্ট (Register)" : "Create Account",
              icon: <UserPlus size={14} />,
            },
          ]}
        />

        {intendedRedirect === "/apply-certificate" && (
          <div className="p-3.5 rounded-xl bg-[#002147]/5 border border-[#C5A059]/60 text-xs text-[#002147] flex items-center gap-2.5">
            <Award size={16} className="text-[#C5A059] shrink-0" />
            <span>
              {lang === "bn"
                ? "অফিশিয়াল বিএনসিসি সার্টিফিকেট আবেদনের জন্য আপনার অ্যাকাউন্টে সাইন ইন করুন।"
                : "Sign in to continue to your official BNCC Certificate Application."}
            </span>
          </div>
        )}

        {activeSession && (
          <SessionResumeCard
            session={activeSession}
            continueLabel={
              intendedRedirect === "/apply-certificate"
                ? "Continue to Certificate Application"
                : undefined
            }
            onContinue={handleGoToDashboard}
            onLogout={() => void handleLogoutExisting()}
          />
        )}

        <AuthErrorMessage message={error} />
        <AuthSuccessMessage message={infoMsg} />

        {mode === "register" && (
          <div className="space-y-3">
            <div className="space-y-1.5">
              <p className="text-[11px] font-bold uppercase tracking-wider text-[#64748B]">
                {lang === "bn" ? "অ্যাকাউন্টের ধরন" : "Account Type"}
              </p>
              <div className="p-1 bg-slate-100 rounded-xl border border-slate-200">
                <div className="py-2.5 px-3 rounded-lg text-xs font-bold flex items-center justify-center gap-1.5 bg-[#002147] text-white shadow-xs min-h-[40px]">
                  <BadgeCheck size={14} />
                  <span>{lang === "bn" ? "ক্যাডেট (Cadet)" : "Cadet"}</span>
                </div>
              </div>
            </div>

            <div className="p-3 rounded-xl bg-slate-50 border border-slate-200 text-xs text-slate-700 leading-relaxed flex items-start gap-2.5">
              <Info size={15} className="text-[#002147] shrink-0 mt-0.5" />
              <span>
                {lang === "bn"
                  ? "বর্তমান ও প্রাক্তন সকল ক্যাডেট এখানে একক 'Cadet' অ্যাকাউন্ট খুলতে পারবেন। নিবন্ধনের পর প্লাটুন অ্যাডমিনিস্ট্রেটর আপনার ঐতিহাসিক বিএনসিসি রেকর্ড ও ক্যাডেট নম্বর যাচাই করে অ্যাকাউন্টটি লিংক করে দেবেন।"
                  : "Unified registration for both Current and Ex-Cadets. After registering, an Administrator will verify and link your account to your official historical BNCC Cadet record."}
              </span>
            </div>
          </div>
        )}

        {mode === "signin" && (
          <div className="space-y-2">
            <p className="text-[11px] font-bold uppercase tracking-wider text-[#64748B]">
              {lang === "bn" ? "লগইন ধরন নির্বাচন করুন" : "Select Account Type"}
            </p>
            <LoginMethodSelector
              ariaLabel="Account login method"
              activeId={loginMethod}
              onChange={handleMethodChange}
              options={[
                { id: "portal_email", label: "Email", icon: <Mail size={13} /> },
                { id: "cadet_id", label: "Cadet / App ID", icon: <BadgeCheck size={13} /> },
                { id: "officer_admin", label: "Officer / Admin", icon: <Shield size={13} /> },
              ]}
            />
          </div>
        )}

        <form onSubmit={handleSubmit} className="space-y-4">
            {mode === "register" ? (
              <>
                <AuthInput
                  id="reg-name-input"
                  type="text"
                  label={lang === "bn" ? "পূর্ণ নাম *" : "Full Name *"}
                  icon={<UserIcon size={16} />}
                  value={fullName}
                  onChange={(e) => setFullName(e.target.value)}
                  placeholder="Md. Abdullah"
                  autoComplete="name"
                  required
                />

                <AuthInput
                  id="reg-email-input"
                  type="email"
                  label={lang === "bn" ? "ইমেইল ঠিকানা *" : "Email Address *"}
                  icon={<Mail size={16} />}
                  value={email}
                  onChange={(e) => setEmail(e.target.value)}
                  placeholder="cadet@example.com"
                  autoComplete="email"
                  required
                />

                <AuthInput
                  id="reg-phone-input"
                  type="tel"
                  label={lang === "bn" ? "মোবাইল নম্বর *" : "Mobile Number *"}
                  icon={<Phone size={16} />}
                  value={mobileNumber}
                  onChange={(e) => setMobileNumber(e.target.value)}
                  placeholder="01XXXXXXXXX"
                  autoComplete="tel"
                  required
                />

                <div className="p-3.5 rounded-xl border border-slate-200 bg-slate-50/70 space-y-3">
                  <p className="text-[11px] font-bold uppercase tracking-wider text-[#002147]">
                    {lang === "bn"
                      ? "যাচাইয়ের জন্য আবশ্যিক তথ্য"
                      : "Verification Details (Required)"}
                  </p>
                  <AuthInput
                    id="reg-father-input"
                    type="text"
                    label={lang === "bn" ? "পিতার নাম *" : "Father's Name *"}
                    icon={<Users size={16} />}
                    value={fatherName}
                    onChange={(e) => setFatherName(e.target.value)}
                    placeholder="Father's full name"
                    required
                  />
                  <AuthInput
                    id="reg-mother-input"
                    type="text"
                    label={lang === "bn" ? "মাতার নাম *" : "Mother's Name *"}
                    icon={<Users size={16} />}
                    value={motherName}
                    onChange={(e) => setMotherName(e.target.value)}
                    placeholder="Mother's full name"
                    required
                  />
                  <AuthInput
                    id="reg-dob-input"
                    type="date"
                    label={lang === "bn" ? "জন্ম তারিখ *" : "Date of Birth *"}
                    icon={<Calendar size={16} />}
                    value={dob}
                    onChange={(e) => setDob(e.target.value)}
                    required
                  />
                  <AuthInput
                    id="reg-institution-input"
                    type="text"
                    label={lang === "bn" ? "শিক্ষা প্রতিষ্ঠান *" : "Educational Institution *"}
                    icon={<Building2 size={16} />}
                    value={institution}
                    onChange={(e) => setInstitution(e.target.value)}
                    placeholder="Cox's Bazar City College"
                    required
                  />
                  <AuthInput
                    id="reg-cadet-number-input"
                    type="text"
                    label={
                      lang === "bn"
                        ? "ক্যাডেট নম্বর *"
                        : "Cadet Number *"
                    }
                    icon={<BadgeCheck size={16} />}
                    value={requestedCadetNumber}
                    onChange={(e) => setRequestedCadetNumber(e.target.value)}
                    placeholder="e.g. 18-01-0123"
                    hint={
                      lang === "bn"
                        ? "আপনার ক্যাডেট নম্বর অ্যাডমিন যাচাইয়ের জন্য 'Under Review' অবস্থায় জমা হবে; স্বয়ংক্রিয়ভাবে লিংক হবে না।"
                        : "Submitted as Under Review for Admin verification (never auto-linked)."
                    }
                    required
                  />
                </div>
              </>
            ) : (
              <AuthInput
                id="login-username-input"
                type={activeIdCfg.type}
                label={`${activeIdCfg.label} *`}
                icon={loginMethod === "portal_email" ? <Mail size={16} /> : <UserIcon size={16} />}
                value={identifier}
                onChange={(e) => setIdentifier(e.target.value)}
                placeholder={activeIdCfg.placeholder}
                autoComplete={activeIdCfg.autoComplete}
                hint={activeIdCfg.hint}
                required
              />
            )}

            <PasswordInput
              id="login-password-input"
              label={lang === "bn" ? "পাসওয়ার্ড *" : "Password *"}
              icon={<Lock size={16} />}
              value={password}
              onChange={(e) => setPassword(e.target.value)}
              placeholder="••••••••"
              autoComplete={mode === "register" ? "new-password" : "current-password"}
              required
            />

            {mode === "register" && (
              <PasswordInput
                id="reg-confirm-input"
                label={lang === "bn" ? "পাসওয়ার্ড নিশ্চিত করুন *" : "Confirm Password *"}
                icon={<Lock size={16} />}
                value={confirmPassword}
                onChange={(e) => setConfirmPassword(e.target.value)}
                placeholder="••••••••"
                autoComplete="new-password"
                required
              />
            )}

            {mode === "signin" && (
              <div className="flex items-center justify-between gap-2 pt-0.5">
                <span className="text-[11px] text-[#64748B]">
                  {loginMethod === "portal_email"
                    ? "Email & Password verified"
                    : loginMethod === "cadet_id"
                    ? "Linked Cadet No & Applicant IDs"
                    : "Authorized staff only"}
                </span>
                <button
                  type="button"
                  onClick={() => setShowResetModal(true)}
                  className="text-xs font-bold text-[#002147] hover:text-[#C5A059] transition-colors inline-flex items-center gap-1 cursor-pointer min-h-[32px]"
                >
                  <HelpCircle size={13} />
                  <span>পাসওয়ার্ড ভুলে গেছেন?</span>
                </button>
              </div>
            )}

            <AuthLoadingButton
              id="login-submit-btn"
              type="submit"
              loading={loading}
              loadingText={
                mode === "register" ? "অ্যাকাউন্ট তৈরি হচ্ছে..." : "যাচাই করা হচ্ছে..."
              }
              icon={<ArrowRight size={17} />}
            >
              {mode === "register"
                ? lang === "bn"
                  ? "ক্যাডেট অ্যাকাউন্ট তৈরি করুন"
                  : "Create Cadet Account"
                : lang === "bn"
                ? "নিরাপদ সাইন-ইন"
                : "Sign In"}
            </AuthLoadingButton>
          </form>

        {mode === "signin" && (
          <SecurityNotice>
            Email &amp; Password অথবা অ্যাডমিন-লিংককৃত Cadet Number দিয়ে সাইন-ইন করে আপনার ক্যাডেট ড্যাশবোর্ড ও সার্টিফিকেট সেবা ব্যবহার করুন।
          </SecurityNotice>
        )}

        <div className="text-center text-xs text-[#64748B] pt-1">
          {lang === "bn" ? "নতুন ভর্তি আবেদনকারী?" : "Applying for new BNCC enrollment?"}{" "}
          <Link to="/enroll" className="text-[#002147] font-bold hover:text-[#C5A059] underline">
            {lang === "bn"
              ? "অফিশিয়াল ভর্তি ফরম পূরণ করুন →"
              : "Apply through Admission Form →"}
          </Link>
        </div>

        <AuthFooter portalType="central" />
      </AuthCard>

      <ForgotPasswordModal
        isOpen={showResetModal}
        onClose={() => setShowResetModal(false)}
        onSuccess={(uid) => {
          if (uid.includes("@")) {
            setLoginMethod("portal_email");
          }
          setIdentifier(uid);
        }}
      />
    </AuthLayout>
  );
}
