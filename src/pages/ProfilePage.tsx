import { useEffect, useState, useCallback } from "react";
import { Link, useParams } from "react-router-dom";
import { ArrowLeft, Loader2, Shield, ShieldCheck, Lock } from "lucide-react";
import { useAuth } from "../context/AuthContext";
import { isAdminRole } from "../lib/rbac";
import { getDynamicProfileBundle } from "../services/cadetSystemService";
import { DynamicProfileBundle, UserPersonalProfile } from "../types/cadetProfile";
import { StandardUserProfileView } from "../components/cadet/StandardUserProfileView";
import { ProfessionalCadetProfileView } from "../components/cadet/ProfessionalCadetProfileView";
import { UserClaimAndCompletionPanel } from "../components/cadet/UserClaimAndCompletionPanel";
import { useDocumentMeta } from "../hooks/useDocumentMeta";

export function ProfilePage() {
  const { userId } = useParams<{ userId: string }>();
  const { user: authUser, firebaseUser, loading: authLoading } = useAuth();
  const [bundle, setBundle] = useState<DynamicProfileBundle | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);

  const targetUid = userId || authUser?.uid || firebaseUser?.uid || "";
  const isOwner = Boolean(
    targetUid &&
      ((authUser?.uid && authUser.uid === targetUid) ||
        (authUser?.id && authUser.id === targetUid) ||
        (firebaseUser?.uid && firebaseUser.uid === targetUid))
  );
  const isAdmin = isAdminRole(authUser?.role);
  const canAccess = isOwner || isAdmin;

  useDocumentMeta({
    title: bundle?.cadetProfile
      ? `${bundle.cadetProfile.fullNameEnglish} | BNCC Cadet Profile`
      : bundle?.user
      ? `${bundle.user.displayName} | User Profile`
      : "Member Profile | Cox's Bazar City College BNCC Platoon",
    description: "Dynamic member and official BNCC Cadet institutional profile.",
  });

  const loadBundle = useCallback(async () => {
    if (!targetUid || !canAccess) {
      setLoading(false);
      return;
    }
    setLoading(true);
    setError(null);
    try {
      const data = await getDynamicProfileBundle(targetUid);
      if (!data) {
        setError("Profile record could not be found.");
      } else {
        setBundle(data);
      }
    } catch (err: any) {
      setError(err?.message || "Failed to load profile.");
    } finally {
      setLoading(false);
    }
  }, [targetUid, canAccess]);

  useEffect(() => {
    if (!authLoading) {
      void loadBundle();
    }
  }, [authLoading, loadBundle]);

  if (authLoading || loading) {
    return (
      <div className="min-h-[70vh] bg-[#F5F7FA] flex flex-col items-center justify-center gap-3">
        <Loader2 className="w-10 h-10 text-[#002147] animate-spin" />
        <p className="text-xs font-bold uppercase tracking-widest text-slate-600">
          Loading Institutional Profile...
        </p>
      </div>
    );
  }

  if (!canAccess) {
    return (
      <div className="min-h-[70vh] bg-[#F5F7FA] flex items-center justify-center px-4 py-12">
        <div className="max-w-md w-full bg-white rounded-2xl border border-slate-200 p-8 text-center space-y-4 shadow-sm">
          <div className="w-14 h-14 mx-auto rounded-2xl bg-[#002147] text-[#C5A059] flex items-center justify-center">
            <Lock size={26} />
          </div>
          <h1 className="text-xl font-extrabold text-[#002147]">Private Member Profile</h1>
          <p className="text-sm text-slate-600">
            Full Cadet and User profiles are restricted to the account owner and authorized BNCC administrators. Public verification is available through the Official Cadet Verification Portal.
          </p>
          <div className="flex flex-wrap justify-center gap-3 pt-2">
            <Link
              to="/verify-cadet"
              className="px-4 py-2.5 rounded-xl bg-[#002147] text-white text-xs font-bold flex items-center gap-1.5"
            >
              <ShieldCheck size={15} className="text-[#C5A059]" />
              Verify Cadet Publicly
            </Link>
            <Link
              to="/dashboard"
              className="px-4 py-2.5 rounded-xl bg-slate-100 text-slate-700 text-xs font-bold"
            >
              My Dashboard
            </Link>
          </div>
        </div>
      </div>
    );
  }

  if (error || !bundle) {
    return (
      <div className="min-h-[70vh] bg-[#F5F7FA] flex items-center justify-center px-4">
        <div className="max-w-md w-full bg-white rounded-2xl border border-slate-200 p-8 text-center space-y-4">
          <Shield size={32} className="mx-auto text-[#002147]" />
          <h1 className="text-lg font-bold text-[#002147]">Profile Unavailable</h1>
          <p className="text-sm text-slate-600">{error || "Profile not found."}</p>
          <Link
            to="/dashboard"
            className="inline-flex items-center gap-2 px-4 py-2.5 rounded-xl bg-[#002147] text-white text-xs font-bold"
          >
            <ArrowLeft size={14} /> Return to Dashboard
          </Link>
        </div>
      </div>
    );
  }

  const handleStandardProfileUpdated = (nextProfile: UserPersonalProfile) => {
    setBundle((prev) =>
      prev
        ? {
            ...prev,
            userProfile: nextProfile,
            user: {
              ...prev.user,
              displayName: nextProfile.fullNameEnglish || prev.user.displayName,
              photoURL: nextProfile.photoURL || prev.user.photoURL,
            },
          }
        : null
    );
  };

  return (
    <div className="min-h-screen bg-[#F5F7FA]">
      {/* Contextual Top Bar */}
      <div className="bg-white border-b border-slate-200">
        <div className="max-w-7xl mx-auto px-4 sm:px-6 h-14 flex items-center justify-between gap-3">
          <Link
            to={isAdmin ? "/admin/dashboard" : "/dashboard"}
            className="inline-flex items-center gap-2 text-xs font-bold text-[#002147] hover:text-[#C5A059]"
          >
            <ArrowLeft size={15} />
            <span>{isAdmin ? "Back to Admin Control Center" : "Back to My Dashboard"}</span>
          </Link>
          <div className="flex items-center gap-3 text-xs">
            <span className="font-mono text-slate-500 hidden sm:inline">
              ID: {bundle.user.permanentUserId}
            </span>
            {bundle.cadetProfile ? (
              <span className="px-2.5 py-1 rounded bg-[#002147] text-[#C5A059] font-bold text-[11px]">
                BNCC CADET PROFILE
              </span>
            ) : (
              <span className="px-2.5 py-1 rounded bg-slate-100 text-slate-700 font-bold text-[11px]">
                STANDARD USER PROFILE
              </span>
            )}
          </div>
        </div>
      </div>

      {/* Automatic Database-Driven Interface Transformation */}
      {bundle.cadetProfile ? (
        <div className="pb-10 space-y-6">
          <ProfessionalCadetProfileView
            bundle={bundle}
            canEditPersonal={isOwner || isAdmin}
            isAdminView={isAdmin}
            onRefresh={loadBundle}
          />
          {isOwner && (
            <UserClaimAndCompletionPanel
              userDisplayName={bundle.cadetProfile.fullNameEnglish || bundle.user.displayName}
              userEmail={firebaseUser?.email || bundle.user.email}
              showFinder={false}
              onClaimApprovedOrUpdated={() => void loadBundle()}
            />
          )}
        </div>
      ) : (
        <div className="pb-10 space-y-4">
          {isOwner && (
            <UserClaimAndCompletionPanel
              userDisplayName={bundle.user.displayName}
              userEmail={firebaseUser?.email || bundle.user.email}
              onClaimApprovedOrUpdated={() => void loadBundle()}
            />
          )}
          <StandardUserProfileView
            bundle={bundle}
            canEdit={isOwner || isAdmin}
            onUpdated={handleStandardProfileUpdated}
          />
        </div>
      )}
    </div>
  );
}
