import { useState, useEffect, useCallback } from "react";
import { useNavigate, Link } from "react-router-dom";
import {
  Shield,
  ShieldCheck,
  LogOut,
  Loader2,
  MessageSquare,
  Megaphone,
  CheckCircle2,
  AlertTriangle,
  Award,
  ExternalLink,
  FileText,
  User,
} from "lucide-react";
import { motion, AnimatePresence } from "framer-motion";
import {
  auth,
  db,
  doc,
  getDoc,
  onSnapshot,
  collection,
  query,
  where,
  reportFirestoreListenerError,
  OperationType,
} from "../firebase";
import { getSession, setSession, logoutEverywhere, getServerAuthHeaders } from "../lib/auth";
import { isCadetRole, normalizeRole } from "../lib/rbac";
import { useAuth } from "../context/AuthContext";
import { NotificationCenter } from "../components/modular/NotificationCenter";
import { CadetProfileView } from "../components/cadet/CadetProfileView";
import { StandardUserProfileView } from "../components/cadet/StandardUserProfileView";
import { ProfessionalCadetProfileView } from "../components/cadet/ProfessionalCadetProfileView";
import { UserClaimAndCompletionPanel } from "../components/cadet/UserClaimAndCompletionPanel";
import { CadetCertificatePortal } from "../components/certificates/CadetCertificatePortal";
import { CadetLinkingStatusPanel } from "../components/cadet/CadetLinkingStatusPanel";
import { getDynamicProfileBundle } from "../services/cadetSystemService";
import { CadetProfile } from "../types";
import { AccountLinkingStatus, DynamicProfileBundle, UserPersonalProfile } from "../types/cadetProfile";
import { useDocumentMeta } from "../hooks/useDocumentMeta";
import { apiFetch, isJsonResponse } from "../lib/api";

export function UserDashboard() {
  const [user, setUser] = useState<CadetProfile | null>(null);
  const [portalProfile, setPortalProfile] = useState<{
    displayName?: string;
    email?: string;
    role?: string;
    accountType?: string;
    linkingStatus?: AccountLinkingStatus;
    linkingRemarks?: string;
    additionalInfoResponse?: string;
    fatherName?: string;
    motherName?: string;
    dob?: string;
    phone?: string;
    institution?: string;
    linkedCadetNumber?: string;
    requestedCadetNumber?: string | null;
  } | null>(null);
  const [profileBundle, setProfileBundle] = useState<DynamicProfileBundle | null>(null);
  const [applicantViewMode, setApplicantViewMode] = useState<"profile" | "dossier">("dossier");
  const [cadetViewMode, setCadetViewMode] = useState<"cadet" | "certificates" | "admit">("cadet");
  const [loading, setLoading] = useState(true);
  const [dbError, setDbError] = useState<string | null>(null);
  const [notifications, setNotifications] = useState<any[]>([]);
  const [resendingVerification, setResendingVerification] = useState(false);
  const [verificationFeedback, setVerificationFeedback] = useState<{
    type: "success" | "error";
    text: string;
  } | null>(null);
  const {
    user: authUser,
    firebaseUser,
    loading: authLoading,
    emailVerified,
    isOfficialCadet,
    isImpersonating,
    resendVerificationEmail,
    logout,
  } = useAuth();
  const navigate = useNavigate();

  const isCadetMode = Boolean(profileBundle?.cadetProfile);

  useDocumentMeta({
    title: isCadetMode
      ? `${profileBundle?.cadetProfile?.fullNameEnglish || "Cadet"} Dashboard | Cox's Bazar City College BNCC`
      : "Member Dashboard | Cox's Bazar City College BNCC Platoon",
    description:
      "Dynamic BNCC member & official Cadet dashboard with service records, certificates, attendance, and notifications.",
  });

  const refreshDynamicBundle = useCallback(async (uid: string) => {
    if (!uid) return;
    try {
      const b = await getDynamicProfileBundle(uid);
      if (b) setProfileBundle(b);
    } catch {
      // Fallback gracefully
    }
  }, []);

  useEffect(() => {
    if (authLoading) return;

    const session = authUser || getSession();
    if (!session || (!isCadetRole(session.role) && !isImpersonating)) {
      navigate("/login");
      return;
    }

    if (!firebaseUser) {
      setDbError(
        "ডেটাবেজ প্রোফাইল লোড করতে অনুগ্রহ করে আপনার নিবন্ধিত ইমেইল ও পাসওয়ার্ড দিয়ে সাইন-ইন করুন।"
      );
      setLoading(false);
      return;
    }

    setDbError(null);

    const uid = firebaseUser.uid || auth.currentUser?.uid || "";
    const targetApplicantId = isImpersonating
      ? session.id
      : session.applicantId || (session.id && session.id !== uid ? session.id : "");

    let unsubUser = () => {};
    let unsubCadetDoc = () => {};
    let unsubUserDoc = () => {};

    if (!isImpersonating && uid) {
      void refreshDynamicBundle(uid);
      unsubUserDoc = onSnapshot(
        doc(db, "users", uid),
        (uSnap) => {
          if (uSnap.exists()) {
            setPortalProfile(uSnap.data() as any);
          } else {
            setPortalProfile({
              displayName: session.name || firebaseUser.displayName || "BNCC Portal User",
              email: session.email || firebaseUser.email || "",
              role: session.role || "user",
            });
          }
        },
        () => {
          setPortalProfile({
            displayName: session.name || firebaseUser.displayName || "BNCC Portal User",
            email: session.email || firebaseUser.email || "",
            role: session.role || "user",
          });
        }
      );

      // Realtime listener on /cadet_profiles/{uid} so dashboard transforms instantly when admin designates or links user
      unsubCadetDoc = onSnapshot(
        doc(db, "cadet_profiles", uid),
        () => {
          void refreshDynamicBundle(uid);
        },
        () => {
          // Non-fatal if collection rule blocks read before creation
        }
      );
    }

    if (targetApplicantId && targetApplicantId !== uid) {
      const docRef = doc(db, "applicants", targetApplicantId);
      unsubUser = onSnapshot(
        docRef,
        (docSnap) => {
          if (docSnap.exists()) {
            const data = { id: docSnap.id, ...docSnap.data() } as CadetProfile;
            setUser(data);
          } else if (isImpersonating) {
            void logoutEverywhere().then(() => navigate("/login"));
          } else {
            setUser(null);
          }
          setLoading(false);
        },
        (err) => {
          reportFirestoreListenerError(err, OperationType.GET, `applicants/${targetApplicantId}`);
          void getServerAuthHeaders()
            .then((headers) =>
              apiFetch(`/api/applications/${encodeURIComponent(targetApplicantId)}`, {
                headers,
                credentials: "include",
              })
            )
            .then((r) => (r.ok ? r.json() : null))
            .then((data) => {
              if (data?.application) {
                setUser(data.application as CadetProfile);
                setDbError(null);
              } else {
                setDbError("ক্যাডেট প্রোফাইল লোড করতে অনুমতি বা নেটওয়ার্ক সমস্যা হয়েছে।");
              }
            })
            .catch(() => {
              setDbError("ক্যাডেট প্রোফাইল লোড করতে অনুমতি বা নেটওয়ার্ক সমস্যা হয়েছে।");
            })
            .finally(() => {
              setLoading(false);
            });
        }
      );
    } else if (uid) {
      const ownedQ = query(collection(db, "applicants"), where("ownerUid", "==", uid));
      unsubUser = onSnapshot(
        ownedQ,
        (snap) => {
          if (!snap.empty) {
            const docSnap = snap.docs[0];
            const data = { id: docSnap.id, ...docSnap.data() } as CadetProfile;
            setUser(data);
            const appSt = String(data.status || "").toLowerCase();
            const derivedRole =
              appSt === "approved" || appSt === "joined" || data.role === "cadet"
                ? "cadet"
                : "user";
            if (
              session.id !== docSnap.id ||
              session.applicantId !== docSnap.id ||
              session.role !== derivedRole
            ) {
              setSession({
                ...session,
                id: docSnap.id,
                uid,
                applicantId: docSnap.id,
                registrationNumber: data.registrationNumber || docSnap.id,
                role: normalizeRole(derivedRole),
              });
            }
          } else {
            setUser(null);
          }
          setLoading(false);
        },
        (err) => {
          reportFirestoreListenerError(err, OperationType.LIST, "applicants");
          setDbError("ক্যাডেট প্রোফাইল লোড করতে অনুমতি বা নেটওয়ার্ক সমস্যা হয়েছে।");
          setLoading(false);
        }
      );
    } else {
      setLoading(false);
    }

    let globalNotifs: any[] = [];
    let personalNotifs: any[] = [];
    let serverNotifs: any[] = [];

    const mergeAndSortNotifs = () => {
      const mergedMap = new Map<string, any>();
      [...serverNotifs, ...globalNotifs, ...personalNotifs].forEach((n) => {
        if (n?.id) mergedMap.set(n.id, n);
      });
      const sorted = Array.from(mergedMap.values()).sort((a, b) => {
        const ta = a.timestamp?.toMillis?.() || (a.createdAtIso ? Date.parse(a.createdAtIso) : 0) || 0;
        const tb = b.timestamp?.toMillis?.() || (b.createdAtIso ? Date.parse(b.createdAtIso) : 0) || 0;
        return tb - ta;
      });
      setNotifications(sorted);
    };

    void getServerAuthHeaders()
      .then((headers) => apiFetch("/api/cadet-system/notifications/my", { headers, credentials: "include" }))
      .then(async (res) => {
        if (res.ok && isJsonResponse(res)) {
          const data = await res.json();
          if (Array.isArray(data?.notifications)) {
            serverNotifs = data.notifications;
            mergeAndSortNotifs();
          }
        }
      })
      .catch(() => {
        // Non-blocking fallback
      });

    const globalQ = query(collection(db, "notifications"), where("targetId", "==", "ALL"));
    const unsubGlobal = onSnapshot(
      globalQ,
      (snap) => {
        globalNotifs = snap.docs.map((d) => ({ ...d.data(), id: d.id }));
        mergeAndSortNotifs();
      },
      (err) => {
        reportFirestoreListenerError(err, OperationType.LIST, "notifications");
      }
    );

    let unsubPersonal = () => {};
    if (uid) {
      const personalQ = query(collection(db, "notifications"), where("ownerUid", "==", uid));
      unsubPersonal = onSnapshot(
        personalQ,
        (snap) => {
          personalNotifs = snap.docs.map((d) => ({ ...d.data(), id: d.id }));
          mergeAndSortNotifs();
        },
        (err) => {
          reportFirestoreListenerError(err, OperationType.LIST, "notifications");
        }
      );
    }

    return () => {
      unsubUser();
      unsubCadetDoc();
      unsubUserDoc();
      unsubGlobal();
      unsubPersonal();
    };
  }, [
    authLoading,
    firebaseUser?.uid,
    authUser?.id,
    authUser?.applicantId,
    isImpersonating,
    navigate,
    refreshDynamicBundle,
  ]);

  const handleLogout = async () => {
    await logout();
    navigate("/login");
  };

  const handleResendVerification = async () => {
    setResendingVerification(true);
    setVerificationFeedback(null);
    try {
      const res = await resendVerificationEmail();
      if (res.success) {
        setVerificationFeedback({
          type: "success",
          text: "ভেরিফিকেশন ইমেইল পাঠানো হয়েছে। ইনবক্স বা স্প্যাম ফোল্ডার যাচাই করুন।",
        });
      } else {
        setVerificationFeedback({
          type: "error",
          text: res.error || "ভেরিফিকেশন ইমেইল পাঠানো যায়নি।",
        });
      }
    } finally {
      setResendingVerification(false);
    }
  };

  const showEmailVerifyBanner = Boolean(firebaseUser && !emailVerified && !isImpersonating);
  const currentUid = firebaseUser?.uid || authUser?.uid || "";

  if (loading) {
    return (
      <div className="min-h-screen bg-[#020B18] flex flex-col items-center justify-center space-y-4">
        <Loader2 className="w-12 h-12 text-[#C5A059] animate-spin" />
        <p className="text-xs font-bold text-slate-300 uppercase tracking-widest">
          Loading BNCC Portal...
        </p>
      </div>
    );
  }

  if (dbError && !user && !profileBundle) {
    return (
      <div className="min-h-screen bg-[#020B18] flex flex-col items-center justify-center p-6 text-center space-y-5">
        <div className="w-16 h-16 bg-[#C5A059]/20 border border-[#C5A059]/40 rounded-2xl flex items-center justify-center text-[#C5A059]">
          <Shield size={32} />
        </div>
        <h2 className="text-xl font-bold text-white">প্রবেশাধিকার যাচাই প্রয়োজন</h2>
        <p className="text-sm text-slate-300 max-w-md">{dbError}</p>
        <div className="flex items-center gap-3">
          <button
            type="button"
            onClick={() => navigate("/login")}
            className="min-h-[44px] px-6 py-2.5 bg-[#C5A059] text-[#002147] font-black rounded-xl hover:bg-[#b59048] transition-all cursor-pointer"
          >
            লগইন পেজে যান
          </button>
          <button
            type="button"
            onClick={handleLogout}
            className="min-h-[44px] px-6 py-2.5 bg-white/10 text-white font-bold rounded-xl hover:bg-white/20 transition-all border border-white/15 cursor-pointer"
          >
            লগআউট
          </button>
        </div>
      </div>
    );
  }

  const EmailVerificationNotice = showEmailVerifyBanner ? (
    <div className="max-w-7xl mx-auto px-4 pt-5">
      <div className="p-4 rounded-2xl bg-amber-500/15 border border-amber-500/40 flex flex-col sm:flex-row sm:items-center justify-between gap-3">
        <div className="flex items-start gap-3">
          <AlertTriangle size={18} className="text-amber-500 shrink-0 mt-0.5" />
          <div className="space-y-0.5 text-xs">
            <p className="font-bold text-amber-200">
              আপনার ইমেইল এখনো যাচাই (Verified) হয়নি ({firebaseUser?.email})
            </p>
            <p className="text-amber-100/85">
              অ্যাকাউন্টের নিরাপত্তা নিশ্চিত করতে আপনার ইনবক্সের ভেরিফিকেশন লিংকে ক্লিক করুন।
            </p>
            {verificationFeedback && (
              <p
                className={`pt-1 font-bold ${
                  verificationFeedback.type === "success" ? "text-emerald-300" : "text-rose-300"
                }`}
              >
                {verificationFeedback.text}
              </p>
            )}
          </div>
        </div>
        <button
          type="button"
          onClick={() => void handleResendVerification()}
          disabled={resendingVerification}
          className="min-h-[40px] px-4 py-2 bg-[#C5A059] hover:bg-[#d6b36c] text-[#002147] font-black text-xs rounded-xl shrink-0 disabled:opacity-50 cursor-pointer"
        >
          {resendingVerification ? "পাঠানো হচ্ছে..." : "ভেরিফিকেশন ইমেইল পুনরায় পাঠান"}
        </button>
      </div>
    </div>
  ) : null;

  const AnnouncementsBar = (
    <AnimatePresence>
      {notifications.filter((n) => n.type === "Announcement" || n.type === "Alert").length > 0 && (
        <div className="max-w-7xl mx-auto px-4 pt-5">
          <motion.div
            initial={{ opacity: 0, y: -10 }}
            animate={{ opacity: 1, y: 0 }}
            className="space-y-3"
          >
            <div className="flex items-center gap-2 text-[#C5A059] text-xs font-black uppercase tracking-wider">
              <Megaphone size={16} />
              <span>Admin Announcements &amp; Notices</span>
            </div>
            <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
              {notifications
                .filter((n) => n.type === "Announcement" || n.type === "Alert")
                .slice(0, 2)
                .map((notif: any) => (
                  <div
                    key={notif.id}
                    className={`p-4 rounded-2xl border ${
                      notif.type === "Alert"
                        ? "bg-red-500/15 border-red-500/35 text-red-100"
                        : "bg-[#002147] border-[#C5A059]/40 text-slate-100"
                    }`}
                  >
                    <div className="flex justify-between items-center mb-1">
                      <h4 className="text-xs font-black uppercase tracking-tight text-[#C5A059]">
                        {notif.title}
                      </h4>
                      <span className="text-[10px] text-slate-300 font-bold tabular-nums">
                        {notif.timestamp?.toDate
                          ? notif.timestamp.toDate().toLocaleDateString()
                          : "Notice"}
                      </span>
                    </div>
                    <p className="text-xs leading-relaxed text-slate-200">{notif.message}</p>
                  </div>
                ))}
            </div>
          </motion.div>
        </div>
      )}
    </AnimatePresence>
  );

  // DATABASE-DRIVEN TRANSFORMATION 1: OFFICIAL BNCC CADET DASHBOARD
  if (profileBundle?.cadetProfile && !isImpersonating) {
    return (
      <div className="min-h-screen bg-[#F5F7FA] text-slate-900">
        <header className="bg-[#002147] border-b border-[#C5A059]/40 sticky top-0 z-30 shadow-md text-white">
          <div className="max-w-7xl mx-auto px-4 h-20 flex items-center justify-between gap-3">
            <div className="flex items-center gap-3.5 min-w-0">
              <div className="w-11 h-11 bg-[#C5A059]/20 border border-[#C5A059]/50 rounded-2xl flex items-center justify-center text-[#C5A059] shrink-0">
                <ShieldCheck size={22} />
              </div>
              <div className="min-w-0">
                <h1 className="text-base sm:text-lg font-extrabold tracking-tight truncate">
                  BNCC Cadet Dashboard
                </h1>
                <p className="text-[11px] font-mono text-[#C5A059] truncate">
                  {profileBundle.cadetProfile.cadetNumber} · {profileBundle.cadetProfile.cadetStatus}
                </p>
              </div>
            </div>

            <div className="flex items-center gap-2 sm:gap-3 shrink-0">
              {currentUid && (
                <Link
                  to={`/profile/${encodeURIComponent(currentUid)}`}
                  className="hidden md:inline-flex items-center gap-1.5 min-h-[40px] px-3.5 py-2 bg-white/10 hover:bg-white/15 border border-white/15 rounded-xl text-xs font-bold text-white"
                >
                  <ExternalLink size={14} className="text-[#C5A059]" />
                  <span>Profile URL</span>
                </Link>
              )}

              <button
                type="button"
                onClick={() =>
                  setCadetViewMode((m) => (m === "certificates" ? "cadet" : "certificates"))
                }
                className={`min-h-[40px] px-3 py-2 border rounded-xl text-xs font-bold flex items-center gap-1.5 cursor-pointer ${
                  cadetViewMode === "certificates"
                    ? "bg-[#C5A059] border-[#C5A059] text-[#002147]"
                    : "bg-white/10 hover:bg-white/15 border-white/15 text-white"
                }`}
              >
                <Award
                  size={14}
                  className={
                    cadetViewMode === "certificates" ? "text-[#002147]" : "text-[#C5A059]"
                  }
                />
                <span className="hidden sm:inline">
                  {cadetViewMode === "certificates" ? "Cadet Profile" : "Certificates"}
                </span>
              </button>

              {user && (
                <button
                  type="button"
                  onClick={() => setCadetViewMode((m) => (m === "admit" ? "cadet" : "admit"))}
                  className="min-h-[40px] px-3 py-2 bg-white/10 hover:bg-white/15 border border-white/15 rounded-xl text-xs font-bold text-white flex items-center gap-1.5 cursor-pointer"
                >
                  <FileText size={14} className="text-[#C5A059]" />
                  <span className="hidden sm:inline">
                    {cadetViewMode === "admit" ? "Cadet Dashboard" : "Admission Card"}
                  </span>
                </button>
              )}

              <button
                type="button"
                onClick={() => navigate("/messenger")}
                className="min-h-[40px] p-2.5 bg-white/10 hover:bg-white/20 border border-white/15 rounded-xl text-xs font-bold text-white flex items-center gap-1.5 cursor-pointer"
              >
                <MessageSquare size={16} className="text-[#C5A059]" />
                <span className="hidden sm:inline">Messenger</span>
              </button>

              <NotificationCenter notifications={notifications} />

              <button
                type="button"
                onClick={handleLogout}
                className="min-h-[40px] flex items-center gap-1.5 px-3.5 py-2 bg-red-500/20 text-red-200 hover:bg-red-600 hover:text-white rounded-xl text-xs font-bold border border-red-500/35 cursor-pointer"
              >
                <LogOut size={15} />
                <span className="hidden sm:inline">Logout</span>
              </button>
            </div>
          </div>
        </header>

        {showEmailVerifyBanner && (
          <div className="bg-[#020B18] pb-4">{EmailVerificationNotice}</div>
        )}
        {AnnouncementsBar}

        {cadetViewMode === "certificates" ? (
          <div className="max-w-7xl mx-auto px-4 py-8">
            <CadetCertificatePortal userId={currentUid} readOnly={isImpersonating} />
          </div>
        ) : cadetViewMode === "admit" && user ? (
          <div className="bg-[#020B18] py-6">
            <CadetProfileView
              user={
                user.photo
                  ? user
                  : {
                      ...user,
                      photo:
                        profileBundle?.cadetProfile?.currentPhotoUrl ||
                        profileBundle?.cadetProfile?.photoUrl ||
                        profileBundle?.historicalRecord?.originalPhotoUrl ||
                        "",
                    }
              }
              isAdminView={isImpersonating}
              onProfileUpdated={(updated) => setUser(updated)}
            />
          </div>
        ) : (
          <div className="pb-10 space-y-6">
            <ProfessionalCadetProfileView
              bundle={profileBundle}
              canEditPersonal={!isImpersonating}
              isAdminView={isImpersonating}
              onRefresh={() => refreshDynamicBundle(currentUid)}
            />
          </div>
        )}
      </div>
    );
  }

  // DATABASE-DRIVEN TRANSFORMATION 2: STANDARD USER (NO LINKED CADET OR APPLICANT)
  if (!user) {
    const activeSession = authUser || getSession();
    const fallbackBundle: DynamicProfileBundle = profileBundle || {
      user: {
        uid: currentUid || activeSession?.id || "user",
        permanentUserId:
          activeSession?.permanentUserId || `USR-${(currentUid || "MEMBER").slice(0, 10).toUpperCase()}`,
        email: portalProfile?.email || activeSession?.email || firebaseUser?.email || "",
        displayName:
          portalProfile?.displayName ||
          activeSession?.name ||
          firebaseUser?.displayName ||
          "BNCC Portal Member",
        photoURL: firebaseUser?.photoURL || "",
        role: portalProfile?.role || activeSession?.role || "user",
        accountStatus: "Active",
        cadetStatus: "Standard User",
        profileUrl: currentUid ? `/profile/${currentUid}` : "/dashboard",
      },
      userProfile: {
        uid: currentUid || activeSession?.id || "user",
        permanentUserId:
          activeSession?.permanentUserId || `USR-${(currentUid || "MEMBER").slice(0, 10).toUpperCase()}`,
        fullNameEnglish:
          portalProfile?.displayName ||
          activeSession?.name ||
          firebaseUser?.displayName ||
          "BNCC Portal Member",
        email: portalProfile?.email || activeSession?.email || firebaseUser?.email || "",
        photoURL: firebaseUser?.photoURL || "",
      },
      cadetProfile: null,
      serviceRecords: [],
      rankHistory: [],
      trainingRecords: [],
      attendance: [],
      certificates: [],
      achievements: [],
      documents: [],
      activities: [],
    };

    const handleUpdatedStandard = (nextProfile: UserPersonalProfile) => {
      setProfileBundle((prev) =>
        prev
          ? {
              ...prev,
              userProfile: nextProfile,
              user: { ...prev.user, displayName: nextProfile.fullNameEnglish || prev.user.displayName },
            }
          : { ...fallbackBundle, userProfile: nextProfile }
      );
    };

    return (
      <div className="min-h-screen bg-[#F5F7FA] text-slate-900">
        <header className="bg-[#002147] border-b border-[#C5A059]/30 sticky top-0 z-30 text-white shadow-md">
          <div className="max-w-7xl mx-auto px-4 h-20 flex items-center justify-between gap-3">
            <div className="flex items-center gap-3.5 min-w-0">
              <div className="w-11 h-11 bg-[#C5A059]/20 border border-[#C5A059]/40 rounded-2xl flex items-center justify-center text-[#C5A059] shrink-0">
                <User size={22} />
              </div>
              <div className="min-w-0">
                <h1 className="text-base sm:text-lg font-extrabold tracking-tight truncate">
                  Member Profile &amp; Portal
                </h1>
                <p className="text-[11px] font-mono text-[#C5A059] truncate">
                  {fallbackBundle.user.permanentUserId} · {fallbackBundle.user.cadetStatus}
                </p>
              </div>
            </div>

            <div className="flex items-center gap-2 sm:gap-3 shrink-0">
              <button
                type="button"
                onClick={() => navigate("/messenger")}
                className="min-h-[40px] p-2.5 bg-white/10 hover:bg-white/20 border border-white/15 rounded-xl text-xs font-bold text-white flex items-center gap-1.5 cursor-pointer"
              >
                <MessageSquare size={16} className="text-[#C5A059]" />
                <span className="hidden sm:inline">Messenger</span>
              </button>

              <NotificationCenter notifications={notifications} />

              <button
                type="button"
                onClick={handleLogout}
                className="min-h-[40px] flex items-center gap-1.5 px-3.5 py-2 bg-red-500/20 text-red-200 hover:bg-red-600 hover:text-white rounded-xl text-xs font-bold border border-red-500/35 cursor-pointer"
              >
                <LogOut size={15} />
                <span className="hidden sm:inline">Logout</span>
              </button>
            </div>
          </div>
        </header>

        {showEmailVerifyBanner && (
          <div className="bg-[#020B18] pb-4">{EmailVerificationNotice}</div>
        )}
        {AnnouncementsBar}

        {currentUid && !isImpersonating && (
          <CadetLinkingStatusPanel
            linkingStatus={
              portalProfile?.linkingStatus || profileBundle?.user?.linkingStatus || "Unlinked"
            }
            requestedCadetNumber={
              portalProfile?.requestedCadetNumber ||
              profileBundle?.user?.requestedCadetNumber ||
              null
            }
            linkingRemarks={
              portalProfile?.linkingRemarks || profileBundle?.user?.linkingRemarks || ""
            }
            additionalInfoResponse={
              portalProfile?.additionalInfoResponse ||
              profileBundle?.user?.additionalInfoResponse ||
              ""
            }
            initialFatherName={
              portalProfile?.fatherName ||
              profileBundle?.user?.fatherName ||
              fallbackBundle.userProfile?.fatherName ||
              ""
            }
            initialMotherName={
              portalProfile?.motherName ||
              profileBundle?.user?.motherName ||
              fallbackBundle.userProfile?.motherName ||
              ""
            }
            initialDob={
              portalProfile?.dob ||
              profileBundle?.user?.dob ||
              fallbackBundle.userProfile?.dob ||
              ""
            }
            initialPhone={
              portalProfile?.phone ||
              profileBundle?.user?.phone ||
              fallbackBundle.userProfile?.phone ||
              ""
            }
            initialInstitution={
              portalProfile?.institution ||
              profileBundle?.user?.institution ||
              fallbackBundle.userProfile?.institution ||
              ""
            }
            onSubmitted={() => {
              if (currentUid) void refreshDynamicBundle(currentUid);
            }}
          />
        )}

        <StandardUserProfileView
          bundle={fallbackBundle}
          canEdit={Boolean(currentUid && !isImpersonating)}
          onUpdated={handleUpdatedStandard}
        />
      </div>
    );
  }

  // LINKED APPLICANT (PRE-CADET DESIGNATION OR IMPERSONATED DOSSIER VIEW)
  const appStatusLower = String(user.status || "").toLowerCase();
  const isApprovedCadet =
    isOfficialCadet ||
    appStatusLower === "approved" ||
    appStatusLower === "joined" ||
    user.role === "cadet";

  return (
    <div className="min-h-screen bg-[#020B18] text-slate-200">
      <header className="bg-[#002147]/95 border-b border-[#C5A059]/30 sticky top-0 z-30 backdrop-blur-md">
        <div className="max-w-7xl mx-auto px-4 h-20 flex items-center justify-between gap-3">
          <div className="flex items-center gap-4 min-w-0">
            <div className="w-11 h-11 bg-[#C5A059]/20 border border-[#C5A059]/40 rounded-2xl flex items-center justify-center text-[#C5A059] shrink-0">
              <Shield size={22} />
            </div>
            <div className="min-w-0">
              <h1 className="text-lg font-black uppercase tracking-tight text-white truncate">
                {isApprovedCadet ? "BNCC Cadet Portal" : "BNCC Applicant Portal"}
              </h1>
              <p className="text-[10px] text-[#C5A059] font-extrabold uppercase tracking-widest truncate">
                {profileBundle?.user.permanentUserId || "Admission Applicant Profile"}
              </p>
            </div>
          </div>

          <div className="flex items-center gap-2.5 shrink-0">
            {profileBundle && !isImpersonating && (
              <button
                type="button"
                onClick={() =>
                  setApplicantViewMode((m) => (m === "dossier" ? "profile" : "dossier"))
                }
                className="min-h-[42px] px-3.5 py-2 bg-white/10 hover:bg-white/20 border border-white/15 rounded-xl text-xs font-bold text-white cursor-pointer"
              >
                {applicantViewMode === "dossier" ? "Standard User Profile" : "Admission Dossier"}
              </button>
            )}

            <button
              type="button"
              onClick={() => navigate("/messenger")}
              className="min-h-[42px] p-2.5 bg-white/10 hover:bg-white/20 border border-white/15 rounded-xl text-xs font-bold text-slate-100 hover:text-white flex items-center gap-2 cursor-pointer"
            >
              <MessageSquare size={18} className="text-[#C5A059]" />
              <span className="hidden sm:inline">Messenger</span>
            </button>

            <NotificationCenter notifications={notifications} />

            <button
              type="button"
              onClick={handleLogout}
              className="min-h-[42px] flex items-center gap-2 px-4 py-2 bg-red-500/15 text-red-300 hover:bg-red-600 hover:text-white rounded-xl text-xs font-black uppercase tracking-wider border border-red-500/30 cursor-pointer"
            >
              <LogOut size={16} />
              <span className="hidden sm:inline">Logout</span>
            </button>
          </div>
        </div>
      </header>

      {EmailVerificationNotice}

      <div className="max-w-7xl mx-auto px-4 pt-5">
        <div
          className={`p-4 rounded-2xl border flex flex-wrap items-center justify-between gap-3 ${
            isApprovedCadet
              ? "bg-emerald-500/10 border-emerald-500/30"
              : appStatusLower === "rejected"
              ? "bg-rose-500/10 border-rose-500/30"
              : "bg-sky-500/10 border-sky-500/30"
          }`}
        >
          <div className="flex items-center gap-3">
            {isApprovedCadet ? (
              <CheckCircle2 size={20} className="text-emerald-400 shrink-0" />
            ) : (
              <Award size={20} className="text-[#C5A059] shrink-0" />
            )}
            <div className="text-xs">
              <p className="font-bold text-white">
                {isApprovedCadet
                  ? "ভর্তি আবেদন অনুমোদিত (Pending Official Cadet Designation)"
                  : appStatusLower === "rejected"
                  ? "আবেদন স্ট্যাটাস: বাতিলকৃত (Applicant Account)"
                  : "আবেদনকারী স্ট্যাটাস: যাচাইয়ের অপেক্ষায় (Pending Applicant)"}
              </p>
              <p className="text-slate-300 mt-0.5">
                {isApprovedCadet
                  ? "অ্যাডমিন প্যানেল থেকে অফিসিয়াল Cadet Number নির্ধারণ করার সাথে সাথেই আপনার প্রোফাইল পূর্ণাঙ্গ BNCC Cadet Dashboard-এ রূপান্তরিত হবে।"
                  : "আপনার আবেদন অ্যাডমিন অনুমোদনের অপেক্ষায় রয়েছে। অনুমোদন ও ক্যাডেট নম্বর যুক্ত হলে পূর্ণাঙ্গ ক্যাডেট ড্যাশবোর্ড সক্রিয় হবে।"}
              </p>
            </div>
          </div>
          <span
            className={`px-3 py-1 rounded-lg text-[11px] font-black uppercase tracking-wider ${
              isApprovedCadet
                ? "bg-emerald-500/20 text-emerald-300 border border-emerald-500/40"
                : appStatusLower === "rejected"
                ? "bg-rose-500/20 text-rose-300 border border-rose-500/40"
                : "bg-amber-500/20 text-amber-300 border border-amber-500/40"
            }`}
          >
            {isApprovedCadet ? "APPLICANT • APPROVED" : `APPLICANT • ${user.status || "Pending"}`}
          </span>
        </div>
      </div>

      {AnnouncementsBar}

      {applicantViewMode === "profile" && profileBundle ? (
        <div className="bg-[#F5F7FA] mt-6 pb-8">
          <UserClaimAndCompletionPanel
            userDisplayName={profileBundle.user.displayName}
            userEmail={firebaseUser?.email || profileBundle.user.email}
            showFinder={false}
            onClaimApprovedOrUpdated={() => {
              if (currentUid) void refreshDynamicBundle(currentUid);
            }}
          />
          <StandardUserProfileView
            bundle={profileBundle}
            canEdit={!isImpersonating}
            onUpdated={(nextProfile) =>
              setProfileBundle((prev) => (prev ? { ...prev, userProfile: nextProfile } : null))
            }
          />
        </div>
      ) : (
        <div className="py-6">
          <CadetProfileView
            user={
              user?.photo
                ? user
                : {
                    ...user,
                    photo:
                      profileBundle?.cadetProfile?.currentPhotoUrl ||
                      profileBundle?.cadetProfile?.photoUrl ||
                      profileBundle?.historicalRecord?.originalPhotoUrl ||
                      "",
                  }
            }
            isAdminView={isImpersonating}
            onProfileUpdated={(updated) => setUser(updated)}
          />
        </div>
      )}
    </div>
  );
}
