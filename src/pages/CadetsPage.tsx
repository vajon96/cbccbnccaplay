import { useState, useMemo, useEffect } from "react";
import { Link } from "react-router-dom";
import { motion, AnimatePresence } from "framer-motion";
import {
  Users,
  Search,
  Filter,
  Award,
  Shield,
  ShieldCheck,
  X,
  ArrowRight,
  UserPlus,
  Database,
  RefreshCw,
  User,
} from "lucide-react";
import { useDocumentMeta } from "../hooks/useDocumentMeta";
import { resolveMediaUrl } from "../lib/api";
import { loadLocalCadetStore } from "../services/cadetLocalStore";
import { LocalCadetMetadata, LocalCadetRecord } from "../types/cadetSync";

interface DirectoryCadetItem {
  id: string;
  name: string;
  banglaName?: string;
  cadetNumber: string;
  officialCadetNumber?: string;
  exCadetNumber?: string;
  publicVerificationId?: string;
  rank: string;
  rankFull: string;
  batch: string;
  batchLabel?: string;
  department: string;
  institution: string;
  photo: string;
  joinDate?: string;
  endDate?: string;
  role?: string;
  wing?: string;
  regiment?: string;
  platoon?: string;
  cadetStatus: string;
  isFormerCadet: boolean;
  verificationStatus: "Verified" | "Pending" | "Revoked";
}

function extractPrimaryBatch(rec: LocalCadetRecord): string {
  const blob = `${rec.battalion || ""} ${rec.joiningDate || ""} ${rec.platoon || ""}`;
  if (rec.cadetNumber?.startsWith("26") || rec.id?.startsWith("CDR-2026")) return "2026";
  if (rec.cadetNumber?.startsWith("25") || rec.id?.startsWith("CDR-2025")) return "2025";
  if (rec.cadetNumber?.startsWith("24") || rec.id?.startsWith("CDR-2024")) return "2024";
  if (rec.cadetNumber?.startsWith("23") || rec.id?.startsWith("CDR-2023")) return "2023";
  const match = blob.match(/\b(2023|2024|2025|2026)\b/);
  return match ? match[1] : "2025";
}

function matchesBatchFilter(item: DirectoryCadetItem, selectedBatch: string): boolean {
  if (selectedBatch === "All") return true;
  if (item.batch === selectedBatch) return true;
  const blob = `${item.batchLabel || ""} ${item.joinDate || ""} ${item.platoon || ""}`;
  return blob.includes(selectedBatch);
}

function normalizeRankCategory(rawRank: string): string {
  const val = String(rawRank || "").toLowerCase();
  if (val.includes("sergeant")) return "Sergeant";
  if (val.includes("lance corporal")) return "Lance Corporal";
  if (val.includes("corporal")) return "Corporal";
  if (val.includes("cuo") || val.includes("under officer")) return "CUO";
  if (val.includes("in-charge")) return "In-Charge";
  return "Cadet";
}

export function CadetsPage() {
  useDocumentMeta({
    title: "Cadets Directory & Central Cadet Database | Cox's Bazar City College BNCC Platoon",
    description:
      "Search and browse verified CBCC BNCC cadets directly from the Central Cadet Database by batch, rank, status, and cadet number.",
  });

  const [selectedBatch, setSelectedBatch] = useState<string>("All");
  const [selectedRank, setSelectedRank] = useState<string>("All");
  const [selectedStatus, setSelectedStatus] = useState<string>("All");
  const [searchTerm, setSearchTerm] = useState("");
  const [selectedCadet, setSelectedCadet] = useState<DirectoryCadetItem | null>(null);
  const [brokenPhotoIds, setBrokenPhotoIds] = useState<Record<string, boolean>>({});

  const [centralRecords, setCentralRecords] = useState<LocalCadetRecord[]>([]);
  const [centralMeta, setCentralMeta] = useState<LocalCadetMetadata | null>(null);
  const [loadingCentral, setLoadingCentral] = useState<boolean>(true);

  const refreshCentralStore = async (forceRefresh = false) => {
    setLoadingCentral(true);
    try {
      const res = await loadLocalCadetStore(forceRefresh);
      setCentralRecords(res.records || []);
      setCentralMeta(res.metadata || null);
      if (forceRefresh) {
        setBrokenPhotoIds({});
      }
    } catch {
      // Keep existing state safely if unreachable
    } finally {
      setLoadingCentral(false);
    }
  };

  useEffect(() => {
    void refreshCentralStore(false);
  }, []);

  const batches = ["All", "2026", "2025", "2024", "2023"];

  // Strictly build directory items & photo references ONLY from Central Cadet Database records
  const databaseCadets = useMemo<DirectoryCadetItem[]>(() => {
    return centralRecords.map((rec) => {
      const primaryBatch = extractPrimaryBatch(rec);
      const dbPhoto = rec.publicPhotoApproved && rec.photoUrl ? rec.photoUrl : "";

      return {
        id: rec.id,
        name: rec.fullNameEnglish || `Cadet ${rec.cadetNumber}`,
        banglaName: rec.fullNameBangla || "",
        cadetNumber: rec.cadetNumber,
        officialCadetNumber: rec.officialCadetNumber || rec.cadetNumber,
        exCadetNumber: rec.exCadetNumber || "",
        publicVerificationId: rec.publicVerificationId,
        rank: normalizeRankCategory(rec.currentRank || "Cadet"),
        rankFull: rec.currentRank || "Cadet",
        batch: primaryBatch,
        batchLabel: rec.battalion || `${primaryBatch} Batch`,
        department: rec.platoon || rec.wing || "BNCC Platoon",
        institution: rec.institution || "Cox's Bazar City College",
        photo: dbPhoto,
        joinDate: rec.joiningDate || "",
        endDate: rec.endDate || "",
        role: rec.currentAppointment || "",
        wing: rec.wing || "Army Wing",
        regiment: rec.regiment || "BNCC",
        platoon: rec.platoon || "",
        cadetStatus: rec.cadetStatus || (rec.isFormerCadet ? "Ex-Cadet" : "Active Cadet"),
        isFormerCadet: Boolean(rec.isFormerCadet),
        verificationStatus: rec.verificationStatus || "Verified",
      };
    });
  }, [centralRecords]);

  const filteredCadets = useMemo(() => {
    const term = searchTerm.toLowerCase().trim();
    return databaseCadets.filter((cadet) => {
      const matchBatch = matchesBatchFilter(cadet, selectedBatch);
      const matchRank = selectedRank === "All" || cadet.rank === selectedRank;
      const matchStatus =
        selectedStatus === "All" ||
        (selectedStatus === "Active Cadet" &&
          !cadet.isFormerCadet &&
          cadet.cadetStatus !== "Pending Cadet Verification") ||
        (selectedStatus === "Ex-Cadet" &&
          (cadet.isFormerCadet || cadet.cadetStatus === "Ex-Cadet")) ||
        (selectedStatus === "Pending" &&
          (cadet.verificationStatus === "Pending" ||
            cadet.cadetStatus === "Pending Cadet Verification"));

      const matchSearch =
        !term ||
        cadet.name.toLowerCase().includes(term) ||
        (cadet.banglaName && cadet.banglaName.toLowerCase().includes(term)) ||
        cadet.cadetNumber.toLowerCase().includes(term) ||
        (cadet.exCadetNumber && cadet.exCadetNumber.toLowerCase().includes(term)) ||
        (cadet.publicVerificationId && cadet.publicVerificationId.toLowerCase().includes(term)) ||
        (cadet.department && cadet.department.toLowerCase().includes(term)) ||
        (cadet.role && cadet.role.toLowerCase().includes(term));

      return matchBatch && matchRank && matchStatus && matchSearch;
    });
  }, [databaseCadets, selectedBatch, selectedRank, selectedStatus, searchTerm]);

  const activeCount = useMemo(
    () =>
      databaseCadets.filter(
        (c) => !c.isFormerCadet && c.cadetStatus !== "Pending Cadet Verification"
      ).length,
    [databaseCadets]
  );

  const exCadetCount = useMemo(
    () => databaseCadets.filter((c) => c.isFormerCadet || c.cadetStatus === "Ex-Cadet").length,
    [databaseCadets]
  );

  const markPhotoBroken = (id: string) => {
    setBrokenPhotoIds((prev) => (prev[id] ? prev : { ...prev, [id]: true }));
  };

  return (
    <div className="min-h-screen bg-[#020B18] text-slate-100 py-14 md:py-20 px-4 sm:px-6 lg:px-8">
      <div className="max-w-7xl mx-auto relative z-10 space-y-12">
        {/* Hero Section */}
        <div className="relative overflow-hidden rounded-2xl bg-[#002147] border border-[#C5A059]/30 p-8 sm:p-12 shadow-2xl">
          <div className="flex flex-col md:flex-row items-center justify-between gap-8">
            <div className="space-y-4 text-center md:text-left max-w-2xl">
              <div className="inline-flex items-center gap-2 text-[#C5A059] text-xs font-bold uppercase tracking-[0.2em]">
                <Users size={14} />
                <span>বাংলাদেশ ন্যাশনাল ক্যাডেট কোর</span>
              </div>
              <h1 className="text-3xl sm:text-5xl font-extrabold tracking-tight text-white font-display text-balance">
                Central <span className="text-[#C5A059]">Cadet Database</span>
              </h1>
              <p className="text-slate-200 text-sm sm:text-base leading-relaxed">
                কক্সবাজার সিটি কলেজ বিএনসিসি প্লাটুন (১৫ বিএনসিসি ব্যাটালিয়ন, কর্ণফুলী রেজিমেন্ট)। কেন্দ্রীয় ক্যাডেট ডেটাবেজের ২০২৩–২০২৬ ব্যাচের সকল বর্তমান ও প্রাক্তন ক্যাডেটদের তথ্য ও অনুমোদিত ডেটাবেজ ছবি এখানে প্রদর্শিত হচ্ছে।
              </p>

              <div className="flex flex-wrap items-center justify-center md:justify-start gap-3 pt-2">
                <div className="flex items-center gap-2 px-4 py-2 bg-white/10 rounded-xl border border-white/15 text-xs font-medium text-slate-200 tabular-nums">
                  <Database size={14} className="text-[#C5A059]" />
                  <span>
                    Central Database: <strong className="text-white">{databaseCadets.length}</strong>
                  </span>
                </div>
                <div className="flex items-center gap-2 px-4 py-2 bg-white/10 rounded-xl border border-white/15 text-xs font-medium text-slate-200 tabular-nums">
                  <Shield size={14} className="text-emerald-400" />
                  <span>
                    Active: <strong className="text-white">{activeCount}</strong> · Ex-Cadet:{" "}
                    <strong className="text-white">{exCadetCount}</strong>
                  </span>
                </div>
                <div className="flex items-center gap-2 px-4 py-2 bg-white/10 rounded-xl border border-white/15 text-xs font-medium text-slate-200">
                  <Award size={14} className="text-[#C5A059]" />
                  <span>ব্যাচ: ২০২৩, ২০২৪, ২০২৫, ২০২৬</span>
                </div>
              </div>
            </div>

            {/* Vector Emblem (zero external image outside Central Cadet Database) */}
            <div className="relative shrink-0 flex items-center justify-center">
              <div className="w-36 h-36 sm:w-40 sm:h-40 rounded-2xl bg-[#00152e] p-4 shadow-2xl border border-[#C5A059]/30 flex flex-col items-center justify-center gap-2">
                <Shield size={48} className="text-[#C5A059]" />
                <span className="text-[11px] font-black uppercase tracking-[0.2em] text-white">
                  CBCC BNCC
                </span>
                <span className="text-[9px] font-bold uppercase tracking-widest text-slate-400">
                  Central Registry
                </span>
              </div>
            </div>
          </div>
        </div>

        {/* Filter & Search Bar */}
        <div className="p-6 rounded-2xl bg-slate-900/80 border border-white/10 shadow-xl space-y-5 backdrop-blur-md">
          <div className="flex flex-wrap items-center justify-between gap-3 pb-4 border-b border-white/10">
            <div className="flex items-center gap-2 text-xs font-bold text-[#C5A059]">
              <Database size={14} />
              <span>Central Cadet Database (ছবি ও তথ্য শুধুমাত্র কেন্দ্রীয় ডেটাবেজ থেকে)</span>
            </div>

            <div className="flex flex-wrap items-center gap-2">
              <button
                type="button"
                onClick={() => void refreshCentralStore(true)}
                disabled={loadingCentral}
                className="px-3 py-1.5 rounded-xl bg-white/5 hover:bg-white/10 border border-white/15 text-xs font-bold text-slate-200 flex items-center gap-1.5 cursor-pointer disabled:opacity-50"
              >
                <RefreshCw size={12} className={loadingCentral ? "animate-spin" : ""} />
                <span>Refresh DB</span>
              </button>
              <Link
                to="/verify-cadet"
                className="px-3 py-1.5 rounded-xl bg-emerald-500/15 hover:bg-emerald-500/25 border border-emerald-500/30 text-xs font-bold text-emerald-300 flex items-center gap-1.5"
              >
                <ShieldCheck size={13} />
                <span>Verify Credential</span>
              </Link>
            </div>
          </div>

          <div className="flex flex-col lg:flex-row items-center justify-between gap-4">
            {/* Search Input */}
            <div className="relative w-full lg:w-96">
              <Search size={18} className="absolute left-4 top-1/2 -translate-y-1/2 text-slate-400" />
              <input
                type="text"
                placeholder="নাম, ক্যাডেট নং, Ex-Cadet নং বা Verification ID..."
                value={searchTerm}
                onChange={(e) => setSearchTerm(e.target.value)}
                className="w-full pl-11 pr-9 py-3 bg-slate-950/70 border border-white/10 rounded-xl text-sm text-white placeholder-slate-500 focus:outline-none focus:border-red-500 transition-colors"
              />
              {searchTerm && (
                <button
                  type="button"
                  onClick={() => setSearchTerm("")}
                  className="absolute right-3 top-1/2 -translate-y-1/2 text-slate-400 hover:text-white cursor-pointer"
                >
                  <X size={16} />
                </button>
              )}
            </div>

            {/* Batch Selector Tabs */}
            <div className="flex flex-wrap items-center gap-2 w-full lg:w-auto justify-center sm:justify-start">
              <span className="text-xs uppercase font-bold text-slate-400 tracking-wider flex items-center gap-1.5 mr-1">
                <Filter size={13} /> ব্যাচ:
              </span>
              {batches.map((batch) => (
                <button
                  key={batch}
                  type="button"
                  onClick={() => setSelectedBatch(batch)}
                  className={`px-4 py-2 rounded-xl text-xs font-bold uppercase tracking-wider transition-all cursor-pointer ${
                    selectedBatch === batch
                      ? "bg-red-600 text-white shadow-lg shadow-red-600/30 scale-105"
                      : "bg-slate-800 text-slate-400 hover:text-white hover:bg-slate-700"
                  }`}
                >
                  {batch === "All" ? "সকল ব্যাচ" : `${batch} ব্যাচ`}
                </button>
              ))}
            </div>

            {/* Status & Rank Selectors */}
            <div className="flex flex-wrap items-center gap-2 w-full lg:w-auto">
              <select
                aria-label="Filter by cadet status"
                value={selectedStatus}
                onChange={(e) => setSelectedStatus(e.target.value)}
                className="px-3 py-2.5 bg-slate-950 border border-white/10 rounded-xl text-xs font-bold text-slate-200 focus:outline-none focus:border-red-500"
              >
                <option value="All">সকল স্ট্যাটাস</option>
                <option value="Active Cadet">Active Cadet</option>
                <option value="Ex-Cadet">Ex-Cadet</option>
                <option value="Pending">Pending Verification</option>
              </select>

              <select
                aria-label="Filter by cadet rank"
                value={selectedRank}
                onChange={(e) => setSelectedRank(e.target.value)}
                className="px-3 py-2.5 bg-slate-950 border border-white/10 rounded-xl text-xs font-bold text-slate-200 focus:outline-none focus:border-red-500"
              >
                <option value="All">সকল পদবী</option>
                <option value="Sergeant">সার্জেন্ট (Sergeant)</option>
                <option value="Lance Corporal">ল্যান্স কর্পোরাল</option>
                <option value="Corporal">কর্পোরাল (Corporal)</option>
                <option value="CUO">CUO</option>
                <option value="In-Charge">প্লাটুন ইন-চার্জ</option>
                <option value="Cadet">ক্যাডেট (Cadet)</option>
              </select>
            </div>
          </div>

          <div className="flex flex-wrap items-center justify-between gap-2 text-xs text-slate-400 pt-2 border-t border-white/5">
            <span>
              প্রদর্শিত ক্যাডেট: <strong className="text-white">{filteredCadets.length}</strong> জন
              {centralMeta?.lastSyncedAt
                ? ` • Central DB Synced: ${new Date(centralMeta.lastSyncedAt).toLocaleDateString()}`
                : ""}
            </span>
            {(searchTerm || selectedBatch !== "All" || selectedRank !== "All" || selectedStatus !== "All") && (
              <button
                type="button"
                onClick={() => {
                  setSearchTerm("");
                  setSelectedBatch("All");
                  setSelectedRank("All");
                  setSelectedStatus("All");
                }}
                className="text-[#C5A059] hover:underline font-bold cursor-pointer"
              >
                ফিল্টার রিসেট করুন
              </button>
            )}
          </div>
        </div>

        {/* Cadet Grid */}
        {filteredCadets.length === 0 ? (
          <div className="text-center py-20 bg-slate-900/40 rounded-3xl border border-white/5 space-y-4">
            <Users size={48} className="mx-auto text-slate-600" />
            <h3 className="text-lg font-bold text-slate-300">কোন ক্যাডেট পাওয়া যায়নি</h3>
            <p className="text-sm text-slate-500 max-w-sm mx-auto">
              আপনার অনুসন্ধানের সাথে মিলে এমন কোনো ক্যাডেট খুঁজে পাওয়া যায়নি। অনুসন্ধান শব্দ পরিবর্তন করে আবার চেষ্টা করুন।
            </p>
            <button
              type="button"
              onClick={() => {
                setSearchTerm("");
                setSelectedBatch("All");
                setSelectedRank("All");
                setSelectedStatus("All");
              }}
              className="px-5 py-2 bg-red-600 text-white text-xs font-bold rounded-xl hover:bg-red-700 transition-colors cursor-pointer"
            >
              ফিল্টার রিসেট করুন
            </button>
          </div>
        ) : (
          <div className="grid grid-cols-1 sm:grid-cols-2 md:grid-cols-3 lg:grid-cols-4 gap-6">
            {filteredCadets.map((cadet) => {
              const hasDatabasePhoto = Boolean(cadet.photo && !brokenPhotoIds[cadet.id]);
              return (
                <motion.div
                  key={cadet.id}
                  layout
                  initial={{ opacity: 0, y: 15 }}
                  animate={{ opacity: 1, y: 0 }}
                  exit={{ opacity: 0, scale: 0.95 }}
                  onClick={() => setSelectedCadet(cadet)}
                  className="group relative bg-slate-900/90 rounded-2xl overflow-hidden border border-white/10 hover:border-red-500/50 transition-all duration-300 hover:shadow-2xl hover:shadow-red-950/40 cursor-pointer flex flex-col"
                >
                  {/* Photo Area — ONLY Central Cadet Database photos */}
                  <div className="relative h-60 w-full overflow-hidden bg-slate-950 flex items-center justify-center">
                    {hasDatabasePhoto ? (
                      <img
                        src={resolveMediaUrl(cadet.photo)}
                        alt={cadet.name}
                        referrerPolicy="no-referrer"
                        className="w-full h-full object-cover object-top transition-transform duration-500 group-hover:scale-105"
                        onError={() => markPhotoBroken(cadet.id)}
                      />
                    ) : (
                      <div className="flex flex-col items-center justify-center gap-2 text-slate-500">
                        <User size={44} className="text-slate-600" />
                        <span className="text-[10px] font-bold uppercase tracking-wider text-slate-500">
                          No Database Photo
                        </span>
                      </div>
                    )}
                    <div className="absolute inset-0 bg-gradient-to-t from-slate-950 via-slate-950/20 to-transparent" />

                    {/* Batch Badge */}
                    <span className="absolute top-3 left-3 px-2.5 py-1 bg-[#00152e]/90 border border-white/15 rounded-md text-[10px] font-bold uppercase text-[#C5A059] tracking-wider">
                      {cadet.batch} ব্যাচ
                    </span>

                    {/* Rank Badge */}
                    <span className="absolute top-3 right-3 px-2.5 py-1 bg-[#002147]/95 border border-[#C5A059]/40 rounded-md text-[10px] font-bold uppercase text-white tracking-wider shadow-md">
                      {cadet.rank}
                    </span>

                    {/* Cadet Number overlay */}
                    <div className="absolute bottom-3 left-3 right-3 flex items-center justify-between text-xs font-mono text-slate-300 gap-1">
                      <span className="bg-slate-950/80 px-2 py-0.5 rounded border border-white/10 text-[11px] truncate">
                        #{cadet.cadetNumber}
                      </span>
                      <span
                        className={`px-2 py-0.5 rounded font-bold text-[10px] shrink-0 border ${
                          cadet.isFormerCadet
                            ? "bg-amber-950/80 text-amber-300 border-amber-500/30"
                            : cadet.verificationStatus === "Pending"
                            ? "bg-slate-900/90 text-slate-300 border-white/20"
                            : "bg-emerald-950/80 text-emerald-300 border-emerald-500/30"
                        }`}
                      >
                        {cadet.isFormerCadet
                          ? "Ex-Cadet"
                          : cadet.verificationStatus === "Pending"
                          ? "Pending"
                          : "Verified"}
                      </span>
                    </div>
                  </div>

                  {/* Cadet Info Body */}
                  <div className="p-5 flex-grow flex flex-col justify-between space-y-3">
                    <div>
                      <h3 className="text-base font-bold text-white group-hover:text-red-400 transition-colors line-clamp-1">
                        {cadet.name}
                      </h3>
                      {cadet.banglaName && (
                        <p className="text-xs text-slate-400 font-medium line-clamp-1">
                          {cadet.banglaName}
                        </p>
                      )}
                    </div>

                    <div className="pt-2 border-t border-white/5 space-y-1.5 text-xs text-slate-400">
                      <div className="flex items-center justify-between gap-2">
                        <span>প্লাটুন / বিভাগ:</span>
                        <span className="font-semibold text-slate-200 line-clamp-1 text-right">
                          {cadet.department}
                        </span>
                      </div>
                      {cadet.exCadetNumber && (
                        <div className="flex items-center justify-between gap-2">
                          <span>Ex-Cadet নং:</span>
                          <span className="font-mono font-semibold text-[#C5A059]">
                            {cadet.exCadetNumber}
                          </span>
                        </div>
                      )}
                      {cadet.role && (
                        <div className="flex items-center justify-between gap-2 text-amber-400 font-semibold">
                          <span>অবস্থান:</span>
                          <span className="line-clamp-1 text-right">{cadet.role}</span>
                        </div>
                      )}
                    </div>

                    <button
                      type="button"
                      className="w-full mt-2 py-2.5 px-3 bg-white/5 hover:bg-red-600 text-slate-300 hover:text-white rounded-xl text-xs font-bold transition-all flex items-center justify-center gap-1.5 group-hover:shadow-lg cursor-pointer"
                    >
                      <span>প্রোফাইল দেখুন</span>
                      <ArrowRight size={13} />
                    </button>
                  </div>
                </motion.div>
              );
            })}
          </div>
        )}

        {/* Cadet Detail Modal */}
        <AnimatePresence>
          {selectedCadet && (
            <div className="fixed inset-0 z-[100] flex items-center justify-center p-4">
              <motion.div
                initial={{ opacity: 0 }}
                animate={{ opacity: 1 }}
                exit={{ opacity: 0 }}
                onClick={() => setSelectedCadet(null)}
                className="absolute inset-0 bg-black/80 backdrop-blur-md"
              />

              <motion.div
                initial={{ opacity: 0, scale: 0.95, y: 20 }}
                animate={{ opacity: 1, scale: 1, y: 0 }}
                exit={{ opacity: 0, scale: 0.95, y: 20 }}
                className="relative w-full max-w-2xl bg-slate-900 border border-white/10 rounded-3xl overflow-hidden shadow-2xl z-10 max-h-[90vh] flex flex-col"
              >
                {/* Modal Header */}
                <div className="flex items-center justify-between px-6 py-4 border-b border-white/10 bg-slate-950">
                  <div className="flex items-center gap-3">
                    <Shield size={20} className="text-red-500" />
                    <span className="text-xs font-black uppercase tracking-widest text-slate-300">
                      Central Cadet Database Profile
                    </span>
                  </div>
                  <button
                    type="button"
                    onClick={() => setSelectedCadet(null)}
                    className="p-1.5 rounded-lg bg-white/5 text-slate-400 hover:text-white hover:bg-white/10 transition-colors cursor-pointer"
                  >
                    <X size={18} />
                  </button>
                </div>

                {/* Modal Body */}
                <div className="p-6 overflow-y-auto space-y-6">
                  <div className="flex flex-col sm:flex-row items-center sm:items-start gap-6">
                    <div className="relative w-36 h-44 rounded-2xl overflow-hidden border-2 border-amber-500/40 shadow-xl bg-slate-950 shrink-0 flex items-center justify-center">
                      {selectedCadet.photo && !brokenPhotoIds[selectedCadet.id] ? (
                        <img
                          src={resolveMediaUrl(selectedCadet.photo)}
                          alt={selectedCadet.name}
                          referrerPolicy="no-referrer"
                          className="w-full h-full object-cover object-top"
                          onError={() => markPhotoBroken(selectedCadet.id)}
                        />
                      ) : (
                        <div className="flex flex-col items-center justify-center gap-2 text-slate-500 px-3 text-center">
                          <User size={40} className="text-slate-600" />
                          <span className="text-[10px] font-bold uppercase tracking-wider">
                            No Database Photo
                          </span>
                        </div>
                      )}
                    </div>

                    <div className="flex-grow space-y-2 text-center sm:text-left">
                      <div className="inline-block px-3 py-1 rounded-full bg-red-600/20 text-red-400 text-xs font-black uppercase tracking-wider border border-red-500/30">
                        {selectedCadet.rankFull}
                      </div>
                      <h2 className="text-2xl font-black text-white font-montserrat">
                        {selectedCadet.name}
                      </h2>
                      {selectedCadet.banglaName && (
                        <p className="text-sm font-semibold text-amber-400">
                          {selectedCadet.banglaName}
                        </p>
                      )}
                      <p className="text-xs text-slate-400">
                        {selectedCadet.institution} &bull; {selectedCadet.regiment || "BNCC"}
                      </p>

                      <div className="flex flex-wrap items-center justify-center sm:justify-start gap-2 pt-2">
                        <span className="px-3 py-1 bg-white/5 border border-white/10 rounded-lg text-xs font-mono text-slate-300">
                          ক্যাডেট নং: <strong>{selectedCadet.cadetNumber}</strong>
                        </span>
                        <span className="px-3 py-1 bg-white/5 border border-white/10 rounded-lg text-xs font-mono text-slate-300">
                          ব্যাচ: <strong>{selectedCadet.batch}</strong>
                        </span>
                        {selectedCadet.exCadetNumber && (
                          <span className="px-3 py-1 bg-amber-500/10 border border-amber-500/30 text-amber-300 rounded-lg text-xs font-mono">
                            Ex-Cadet: <strong>{selectedCadet.exCadetNumber}</strong>
                          </span>
                        )}
                      </div>
                    </div>
                  </div>

                  {/* Information Grid (Strictly Non-PII from Central DB) */}
                  <div className="grid grid-cols-1 sm:grid-cols-2 gap-3 pt-2">
                    <div className="p-3.5 rounded-xl bg-slate-950/60 border border-white/5">
                      <span className="text-[10px] uppercase font-bold text-slate-500 block">
                        শিক্ষাপ্রতিষ্ঠান
                      </span>
                      <span className="text-sm font-semibold text-slate-200">
                        {selectedCadet.institution}
                      </span>
                    </div>
                    <div className="p-3.5 rounded-xl bg-slate-950/60 border border-white/5">
                      <span className="text-[10px] uppercase font-bold text-slate-500 block">
                        প্লাটুন / বিভাগ
                      </span>
                      <span className="text-sm font-semibold text-slate-200">
                        {selectedCadet.department}
                      </span>
                    </div>
                    {selectedCadet.publicVerificationId && (
                      <div className="p-3.5 rounded-xl bg-slate-950/60 border border-white/5">
                        <span className="text-[10px] uppercase font-bold text-slate-500 block">
                          Verification ID
                        </span>
                        <span className="text-sm font-mono font-semibold text-[#C5A059]">
                          {selectedCadet.publicVerificationId}
                        </span>
                      </div>
                    )}
                    {selectedCadet.cadetStatus && (
                      <div className="p-3.5 rounded-xl bg-slate-950/60 border border-white/5">
                        <span className="text-[10px] uppercase font-bold text-slate-500 block">
                          Cadet Status
                        </span>
                        <span className="text-sm font-semibold text-slate-200">
                          {selectedCadet.cadetStatus}
                          {selectedCadet.verificationStatus
                            ? ` (${selectedCadet.verificationStatus})`
                            : ""}
                        </span>
                      </div>
                    )}
                    {selectedCadet.wing && (
                      <div className="p-3.5 rounded-xl bg-slate-950/60 border border-white/5">
                        <span className="text-[10px] uppercase font-bold text-slate-500 block">
                          Wing &amp; Regiment
                        </span>
                        <span className="text-sm font-semibold text-slate-200">
                          {selectedCadet.wing} &bull; {selectedCadet.regiment || "BNCC"}
                        </span>
                      </div>
                    )}
                    {selectedCadet.role && (
                      <div className="p-3.5 rounded-xl bg-slate-950/60 border border-white/5">
                        <span className="text-[10px] uppercase font-bold text-slate-500 block">
                          Appointment / Record Note
                        </span>
                        <span className="text-sm font-semibold text-slate-200">
                          {selectedCadet.role}
                        </span>
                      </div>
                    )}
                    {selectedCadet.joinDate && (
                      <div className="p-3.5 rounded-xl bg-slate-950/60 border border-white/5">
                        <span className="text-[10px] uppercase font-bold text-slate-500 block">
                          ব্যাচ / যোগদান
                        </span>
                        <span className="text-sm font-semibold text-slate-200">
                          {selectedCadet.joinDate}
                        </span>
                      </div>
                    )}
                  </div>
                </div>

                {/* Modal Footer */}
                <div className="flex flex-wrap items-center justify-between gap-3 px-6 py-4 border-t border-white/10 bg-slate-950">
                  <span className="text-xs text-slate-500">
                    বাংলাদেশ ন্যাশনাল ক্যাডেট কোর
                  </span>
                  <div className="flex items-center gap-2">
                    <Link
                      to={`/verify-cadet/${encodeURIComponent(selectedCadet.cadetNumber)}`}
                      onClick={() => setSelectedCadet(null)}
                      className="px-4 py-2 bg-[#C5A059] hover:bg-[#b59048] text-[#00152e] text-xs font-extrabold rounded-xl transition-colors flex items-center gap-1.5"
                    >
                      <ShieldCheck size={14} />
                      <span>Verify Credential</span>
                    </Link>
                    <button
                      type="button"
                      onClick={() => setSelectedCadet(null)}
                      className="px-5 py-2 bg-slate-800 hover:bg-slate-700 text-white text-xs font-bold rounded-xl transition-colors cursor-pointer"
                    >
                      বন্ধ করুন
                    </button>
                  </div>
                </div>
              </motion.div>
            </div>
          )}
        </AnimatePresence>

        {/* Join CTA Banner */}
        <div className="p-8 sm:p-10 rounded-2xl bg-[#002147] border border-[#C5A059]/30 flex flex-col md:flex-row items-center justify-between gap-6 text-center md:text-left">
          <div className="space-y-2">
            <h3 className="text-xl sm:text-2xl font-extrabold text-white font-display">
              আপনিও হতে পারেন গর্বিত বিএনসিসি ক্যাডেট!
            </h3>
            <p className="text-xs sm:text-sm text-slate-200 max-w-xl">
              কক্সবাজার সিটি কলেজের একাদশ ও ডিগ্রি ১ম বর্ষের শিক্ষার্থীরা অনলাইনে বা অফলাইন ফর্ম জমা দিয়ে বিএনসিসি প্লাটুনে যোগ দিতে পারেন।
            </p>
          </div>
          <div className="flex flex-wrap items-center gap-3">
            <Link
              to="/enroll"
              className="px-6 py-3 rounded-xl bg-[#C5A059] hover:bg-[#b59048] text-[#00152e] font-extrabold text-xs uppercase tracking-wider transition-colors shadow-lg flex items-center gap-2"
            >
              <UserPlus size={15} />
              <span>অনলাইনে আবেদন করুন</span>
            </Link>
            <Link
              to="/offline-application"
              className="px-6 py-3 rounded-xl bg-white/10 hover:bg-white/20 text-white font-bold text-xs uppercase tracking-wider transition-colors border border-white/15"
            >
              <span>অফলাইন ফর্ম</span>
            </Link>
          </div>
        </div>
      </div>
    </div>
  );
}
