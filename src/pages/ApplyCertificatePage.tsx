import { Link } from "react-router-dom";
import { ArrowLeft, Award, LayoutDashboard, ShieldCheck } from "lucide-react";
import { CadetCertificatePortal } from "../components/certificates/CadetCertificatePortal";
import { useAuth } from "../context/AuthContext";
import { useDocumentMeta } from "../hooks/useDocumentMeta";
import { getDefaultLandingRoute } from "../lib/rbac";

export function ApplyCertificatePage() {
  const { user, isImpersonating } = useAuth();

  useDocumentMeta({
    title: "Apply for Official BNCC Certificate | Cox's Bazar City College BNCC",
    description:
      "Submit your official BNCC Certificate of Endorsement request using your verified cadet profile record.",
  });

  return (
    <div className="min-h-screen bg-[#F5F7FA] text-slate-900 pb-16">
      {/* Institutional Sub-Header */}
      <section className="bg-[#002147] text-white border-b border-[#C5A059]/35">
        <div className="max-w-7xl mx-auto px-4 sm:px-6 lg:px-8 py-8 flex flex-col md:flex-row md:items-center justify-between gap-4">
          <div className="flex items-start gap-4">
            <div className="w-12 h-12 rounded-2xl bg-[#C5A059]/20 border border-[#C5A059]/45 text-[#C5A059] flex items-center justify-center shrink-0">
              <Award size={24} />
            </div>
            <div className="space-y-1">
              <div className="flex items-center gap-2 text-[11px] font-bold uppercase tracking-[0.18em] text-[#C5A059]">
                <ShieldCheck size={13} />
                <span>15 BNCC Battalion • Karnaphuli Regiment</span>
              </div>
              <h1 className="text-xl sm:text-2xl font-extrabold tracking-tight">
                Official BNCC Certificate Application
              </h1>
              <p className="text-xs text-slate-300 max-w-2xl">
                Apply for your official BNCC Certificate of Endorsement, track active requests, and
                download approved certificates issued by the Platoon Administration.
              </p>
            </div>
          </div>

          <div className="flex flex-wrap items-center gap-2.5 shrink-0">
            <Link
              to="/"
              className="px-3.5 py-2 rounded-xl bg-white/10 hover:bg-white/15 border border-white/15 text-xs font-bold text-white flex items-center gap-1.5"
            >
              <ArrowLeft size={14} />
              <span>Home</span>
            </Link>
            <Link
              to={getDefaultLandingRoute(user?.role)}
              className="px-4 py-2 rounded-xl bg-[#C5A059] hover:bg-[#b59048] text-[#00152e] text-xs font-extrabold flex items-center gap-1.5 shadow-sm"
            >
              <LayoutDashboard size={14} />
              <span>My Dashboard</span>
            </Link>
          </div>
        </div>
      </section>

      <div className="max-w-7xl mx-auto px-4 sm:px-6 lg:px-8 pt-8">
        <CadetCertificatePortal
          userId={user?.uid || user?.id}
          readOnly={isImpersonating}
        />
      </div>
    </div>
  );
}
