import { useEffect, useMemo, useState } from "react";
import { Link } from "react-router-dom";
import { motion, AnimatePresence } from "framer-motion";
import {
  Archive,
  Bell,
  Calendar,
  ChevronLeft,
  ChevronRight,
  Download,
  Eye,
  FileText,
  Filter,
  Loader2,
  Printer,
  Search,
  X,
} from "lucide-react";
import { useCMS } from "../context/CMSContext";
import { useDocumentMeta } from "../hooks/useDocumentMeta";
import { NOTICE_CATEGORIES } from "../lib/noticeDefaults";
import { fetchPublicStudioNotices } from "../services/noticeStudioService";
import type { CMSNoticeItem } from "../types/cms";
import type { StudioNoticeRecord } from "../types/noticeStudio";

interface UnifiedNoticeEntry {
  key: string;
  source: "studio" | "cms";
  noticeId: string;
  refNumber: string;
  documentType?: string;
  category: string;
  title: string;
  titleEnglish?: string;
  summary: string;
  publishDate: string;
  issuingAuthority: string;
  status: "Active" | "Archived";
  isImportant?: boolean;
  pdfUrl?: string;
  pdfFileName?: string;
  studioRecord?: StudioNoticeRecord;
  cmsRecord?: CMSNoticeItem;
}

const PAGE_SIZE = 10;

function getDirectDownloadHref(url?: string): string {
  if (!url) return "";
  if (url.startsWith("/api/notices/files/")) {
    return url.includes("?") ? `${url}&download=1` : `${url}?download=1`;
  }
  return url;
}

export function NoticeBoardPage() {
  useDocumentMeta({
    title: "Notice Board | Cox's Bazar City College BNCC Platoon",
    description:
      "Official dispatches, parade orders, recruitment notices, and training schedules from CBCC BNCC Platoon.",
  });

  const cms = useCMS();
  const [studioNotices, setStudioNotices] = useState<StudioNoticeRecord[]>([]);
  const [loadingStudio, setLoadingStudio] = useState(true);

  const [searchTerm, setSearchTerm] = useState("");
  const [selectedCategory, setSelectedCategory] = useState<string>("All");
  const [monthFilter, setMonthFilter] = useState<string>("");
  const [viewStatus, setViewStatus] = useState<"Active" | "Archived">("Active");
  const [currentPage, setCurrentPage] = useState(1);

  const [selectedLegacyNotice, setSelectedLegacyNotice] = useState<CMSNoticeItem | null>(null);
  const [pdfModalEntry, setPdfModalEntry] = useState<UnifiedNoticeEntry | null>(null);

  useEffect(() => {
    let active = true;
    fetchPublicStudioNotices()
      .then((res) => {
        if (active) setStudioNotices(res.notices);
      })
      .finally(() => {
        if (active) setLoadingStudio(false);
      });
    return () => {
      active = false;
    };
  }, []);

  const unifiedNotices = useMemo<UnifiedNoticeEntry[]>(() => {
    const entries: UnifiedNoticeEntry[] = [];
    const seenKeys = new Set<string>();

    for (const s of studioNotices) {
      const refUpper = s.memoNumber.toUpperCase();
      seenKeys.add(s.id);
      seenKeys.add(s.noticeId.toUpperCase());
      seenKeys.add(refUpper);
      entries.push({
        key: `studio_${s.id}`,
        source: "studio",
        noticeId: s.noticeId,
        refNumber: s.memoNumber,
        documentType: s.documentType,
        category: s.category,
        title: s.title,
        titleEnglish: s.titleEnglish,
        summary: s.shortDescription,
        publishDate: s.publishDate,
        issuingAuthority: s.issuingAuthority,
        status: s.status === "Archived" ? "Archived" : "Active",
        isImportant: s.isImportant,
        pdfUrl: s.pdfUrl,
        pdfFileName: s.pdfFileName,
        studioRecord: s,
      });
    }

    for (const c of cms.notices) {
      const refUpper = String(c.refNumber || "").toUpperCase();
      if (seenKeys.has(c.id) || (refUpper && seenKeys.has(refUpper))) continue;
      entries.push({
        key: `cms_${c.id}`,
        source: "cms",
        noticeId: c.id,
        refNumber: c.refNumber,
        category: c.category,
        title: c.title,
        titleEnglish: c.titleEnglish,
        summary: c.summary,
        publishDate: c.publishDate,
        issuingAuthority: `${c.signedBy} (${c.designation})`,
        status: c.status === "Archived" ? "Archived" : "Active",
        isImportant: c.isImportant,
        cmsRecord: c,
      });
    }

    return entries.sort((a, b) => (b.publishDate || "").localeCompare(a.publishDate || ""));
  }, [studioNotices, cms.notices]);

  const categories = ["All", ...NOTICE_CATEGORIES];

  const filteredNotices = useMemo(() => {
    return unifiedNotices.filter((notice) => {
      if (notice.status !== viewStatus) return false;
      if (selectedCategory !== "All" && notice.category !== selectedCategory) return false;
      if (monthFilter && !String(notice.publishDate || "").startsWith(monthFilter)) return false;

      const term = searchTerm.toLowerCase().trim();
      if (term) {
        const hit =
          notice.title.toLowerCase().includes(term) ||
          (notice.titleEnglish && notice.titleEnglish.toLowerCase().includes(term)) ||
          notice.noticeId.toLowerCase().includes(term) ||
          notice.refNumber.toLowerCase().includes(term) ||
          notice.summary.toLowerCase().includes(term);
        if (!hit) return false;
      }
      return true;
    });
  }, [unifiedNotices, viewStatus, selectedCategory, monthFilter, searchTerm]);

  const totalPages = Math.max(1, Math.ceil(filteredNotices.length / PAGE_SIZE));
  const safePage = Math.min(currentPage, totalPages);
  const paginatedNotices = useMemo(() => {
    const start = (safePage - 1) * PAGE_SIZE;
    return filteredNotices.slice(start, start + PAGE_SIZE);
  }, [filteredNotices, safePage]);

  useEffect(() => {
    setCurrentPage(1);
  }, [viewStatus, selectedCategory, monthFilter, searchTerm]);

  return (
    <div className="min-h-screen bg-[#F5F7FA] text-[#172033] py-12 md:py-16 px-4 sm:px-6 lg:px-8">
      <div className="max-w-6xl mx-auto space-y-8">
        {/* Institutional Header */}
        <div className="bg-[#002147] text-white rounded-2xl p-8 sm:p-12 shadow-2xl relative overflow-hidden border border-[#C5A059]/30">
          <div className="relative z-10 flex flex-col md:flex-row items-center justify-between gap-6">
            <div className="space-y-3 text-center md:text-left">
              <div className="inline-flex items-center gap-2 text-[#C5A059] text-xs font-bold uppercase tracking-[0.2em]">
                <Bell size={14} />
                <span>অফিসিয়াল ডিজিটাল নোটিশ বোর্ড</span>
              </div>
              <h1 className="text-3xl sm:text-4xl font-extrabold tracking-tight font-display text-white">
                বিজ্ঞপ্তি ও আদেশমালা <span className="text-[#C5A059]">· Notice Board</span>
              </h1>
              <p className="text-slate-200 text-sm max-w-2xl leading-relaxed">
                কক্সবাজার সিটি কলেজ বিএনসিসি প্লাটুনের ভর্তি, প্যারেড শিডিউল, বাৎসরিক ক্যাম্প ও বিশেষ আদেশ সংক্রান্ত সর্বশেষ আনুষ্ঠানিক নির্দেশনাসমূহ ও সংরক্ষিত পিডিএফ।
              </p>
            </div>

            <div className="flex items-center gap-2 bg-[#0B2545] p-1.5 rounded-2xl border border-white/10 shrink-0">
              <button
                type="button"
                onClick={() => setViewStatus("Active")}
                className={`px-4 py-2 rounded-xl text-xs font-bold transition-all cursor-pointer ${
                  viewStatus === "Active"
                    ? "bg-[#C5A059] text-[#002147] shadow-lg"
                    : "text-slate-300 hover:text-white"
                }`}
              >
                চলতি নোটিশ
              </button>
              <button
                type="button"
                onClick={() => setViewStatus("Archived")}
                className={`px-4 py-2 rounded-xl text-xs font-bold transition-all flex items-center gap-1.5 cursor-pointer ${
                  viewStatus === "Archived"
                    ? "bg-[#C5A059] text-[#002147] shadow-lg"
                    : "text-slate-300 hover:text-white"
                }`}
              >
                <Archive size={13} />
                <span>আর্কাইভ</span>
              </button>
            </div>
          </div>
        </div>

        {/* Filter and Search Console */}
        <div className="bg-white p-5 sm:p-6 rounded-2xl shadow-sm border border-slate-200/80 space-y-4">
          <div className="grid grid-cols-1 md:grid-cols-12 gap-3 items-center">
            <div className="relative md:col-span-6">
              <Search
                size={17}
                className="absolute left-3.5 top-1/2 -translate-y-1/2 text-slate-400"
              />
              <input
                type="text"
                placeholder="শিরোনাম, নোটিশ আইডি বা স্মারক নম্বর দিয়ে খুঁজুন..."
                value={searchTerm}
                onChange={(e) => setSearchTerm(e.target.value)}
                className="w-full pl-10 pr-9 py-2.5 bg-slate-50 border border-slate-200 rounded-xl text-xs text-slate-800 focus:outline-none focus:border-[#002147]"
              />
              {searchTerm && (
                <button
                  type="button"
                  onClick={() => setSearchTerm("")}
                  aria-label="Clear search"
                  className="absolute right-3 top-1/2 -translate-y-1/2 text-slate-400 hover:text-slate-600 cursor-pointer"
                >
                  <X size={15} />
                </button>
              )}
            </div>

            <div className="md:col-span-3">
              <select
                value={selectedCategory}
                onChange={(e) => setSelectedCategory(e.target.value)}
                className="w-full px-3 py-2.5 bg-slate-50 border border-slate-200 rounded-xl text-xs font-semibold text-slate-800 focus:outline-none focus:border-[#002147]"
              >
                {categories.map((cat) => (
                  <option key={cat} value={cat}>
                    {cat === "All" ? "সকল ক্যাটাগরি (All)" : cat}
                  </option>
                ))}
              </select>
            </div>

            <div className="md:col-span-3 flex items-center gap-2">
              <input
                type="month"
                value={monthFilter}
                onChange={(e) => setMonthFilter(e.target.value)}
                aria-label="Filter by month"
                className="w-full px-3 py-2.5 bg-slate-50 border border-slate-200 rounded-xl text-xs font-semibold text-slate-800 focus:outline-none focus:border-[#002147] tabular-nums"
              />
              {monthFilter && (
                <button
                  type="button"
                  onClick={() => setMonthFilter("")}
                  className="p-2 rounded-lg bg-slate-100 text-slate-600 hover:bg-slate-200 cursor-pointer"
                  title="Reset month filter"
                >
                  <X size={14} />
                </button>
              )}
            </div>
          </div>

          <div className="flex flex-wrap items-center justify-between gap-2 text-[11px] text-slate-500 pt-1">
            <span className="flex items-center gap-1.5">
              <Filter size={13} className="text-[#C5A059]" />
              মোট পাওয়া গেছে: <strong className="text-[#002147] tabular-nums">{filteredNotices.length}</strong> টি বিজ্ঞপ্তি
            </span>
            {loadingStudio && (
              <span className="inline-flex items-center gap-1 text-slate-500">
                <Loader2 size={12} className="animate-spin" /> Syncing live notices...
              </span>
            )}
          </div>
        </div>

        {/* Notices List */}
        {paginatedNotices.length === 0 ? (
          <div className="text-center py-20 bg-white rounded-3xl border border-slate-200 space-y-3">
            <FileText size={48} className="mx-auto text-slate-300" />
            <h3 className="text-base font-bold text-slate-700">কোনো বিজ্ঞপ্তি পাওয়া যায়নি</h3>
            <p className="text-xs text-slate-500 max-w-sm mx-auto">
              আপনার নির্বাচিত ফিল্টার বা অনুসন্ধান শব্দের সাথে কোনো নোটিশ মিলছে না।
            </p>
          </div>
        ) : (
          <div className="space-y-4">
            {paginatedNotices.map((notice, idx) => (
              <motion.div
                key={notice.key}
                initial={{ opacity: 0, y: 12 }}
                animate={{ opacity: 1, y: 0 }}
                transition={{ delay: Math.min(idx * 0.04, 0.25) }}
                className="bg-white rounded-2xl p-5 sm:p-6 border border-slate-200/80 hover:border-[#002147]/40 shadow-sm hover:shadow-md transition-all flex flex-col lg:flex-row lg:items-center justify-between gap-5"
              >
                <div className="space-y-2 flex-grow min-w-0">
                  <div className="flex flex-wrap items-center gap-2">
                    <span className="px-2.5 py-0.5 rounded-md text-[10px] font-bold uppercase tracking-wider bg-[#002147]/10 text-[#002147]">
                      {notice.category}
                    </span>
                    {notice.documentType && (
                      <span className="px-2 py-0.5 rounded-md text-[10px] font-semibold bg-slate-100 text-slate-700">
                        {notice.documentType}
                      </span>
                    )}
                    <span className="font-mono text-[11px] text-[#8d6b26] font-bold tabular-nums">
                      {notice.noticeId} · {notice.refNumber}
                    </span>
                    {notice.isImportant && (
                      <span className="px-2 py-0.5 rounded-md text-[10px] font-bold uppercase tracking-wider bg-red-100 text-red-700 border border-red-200">
                        জরুরি
                      </span>
                    )}
                  </div>

                  <h2 className="text-base sm:text-lg font-bold text-[#002147] leading-snug">
                    {notice.source === "studio" ? (
                      <Link
                        to={`/notices/${encodeURIComponent(notice.noticeId)}`}
                        className="hover:text-[#8d6b26] transition-colors"
                      >
                        {notice.title}
                      </Link>
                    ) : (
                      <button
                        type="button"
                        onClick={() => setSelectedLegacyNotice(notice.cmsRecord || null)}
                        className="text-left hover:text-[#8d6b26] transition-colors cursor-pointer"
                      >
                        {notice.title}
                      </button>
                    )}
                  </h2>

                  {notice.summary && (
                    <p className="text-xs text-slate-600 line-clamp-2 leading-relaxed">
                      {notice.summary}
                    </p>
                  )}

                  <div className="flex flex-wrap items-center gap-3 text-[11px] text-slate-500 pt-1">
                    <span className="flex items-center gap-1 font-medium tabular-nums">
                      <Calendar size={13} className="text-[#C5A059]" />
                      {notice.publishDate}
                    </span>
                    <span>·</span>
                    <span>
                      কর্তৃপক্ষ: <strong className="text-slate-700">{notice.issuingAuthority}</strong>
                    </span>
                  </div>
                </div>

                <div className="flex flex-wrap items-center gap-2 shrink-0">
                  {notice.source === "studio" ? (
                    <Link
                      to={`/notices/${encodeURIComponent(notice.noticeId)}`}
                      className="px-3.5 py-2 bg-[#002147] hover:bg-[#0B2545] text-white rounded-xl text-xs font-bold flex items-center gap-1.5 transition-colors"
                    >
                      <span>View Notice</span>
                      <ChevronRight size={14} />
                    </Link>
                  ) : (
                    <button
                      type="button"
                      onClick={() => setSelectedLegacyNotice(notice.cmsRecord || null)}
                      className="px-3.5 py-2 bg-[#002147] hover:bg-[#0B2545] text-white rounded-xl text-xs font-bold flex items-center gap-1.5 transition-colors cursor-pointer"
                    >
                      <span>View Notice</span>
                      <ChevronRight size={14} />
                    </button>
                  )}

                  {notice.pdfUrl && (
                    <>
                      <button
                        type="button"
                        onClick={() => setPdfModalEntry(notice)}
                        className="px-3 py-2 bg-slate-100 hover:bg-slate-200 text-[#002147] rounded-xl text-xs font-bold flex items-center gap-1.5 cursor-pointer"
                      >
                        <Eye size={13} />
                        <span>View PDF</span>
                      </button>
                      <a
                        href={getDirectDownloadHref(notice.pdfUrl)}
                        download={notice.pdfFileName || `${notice.noticeId}.pdf`}
                        className="px-3 py-2 bg-[#C5A059]/20 hover:bg-[#C5A059] text-[#002147] rounded-xl text-xs font-bold flex items-center gap-1.5 transition-colors"
                      >
                        <Download size={13} />
                        <span>Download PDF</span>
                      </a>
                    </>
                  )}
                </div>
              </motion.div>
            ))}
          </div>
        )}

        {/* Pagination Bar */}
        {totalPages > 1 && (
          <div className="flex items-center justify-center gap-2 pt-2">
            <button
              type="button"
              disabled={safePage <= 1}
              onClick={() => setCurrentPage((p) => Math.max(1, p - 1))}
              className="px-3 py-2 rounded-xl bg-white border border-slate-200 text-xs font-bold text-[#002147] disabled:opacity-40 flex items-center gap-1 cursor-pointer"
            >
              <ChevronLeft size={14} /> পূর্ববর্তী
            </button>
            <span className="px-4 py-2 text-xs font-bold text-slate-600 tabular-nums">
              পৃষ্ঠা {safePage} / {totalPages}
            </span>
            <button
              type="button"
              disabled={safePage >= totalPages}
              onClick={() => setCurrentPage((p) => Math.min(totalPages, p + 1))}
              className="px-3 py-2 rounded-xl bg-white border border-slate-200 text-xs font-bold text-[#002147] disabled:opacity-40 flex items-center gap-1 cursor-pointer"
            >
              পরবর্তী <ChevronRight size={14} />
            </button>
          </div>
        )}

        {/* Stored PDF Viewer Modal */}
        <AnimatePresence>
          {pdfModalEntry && pdfModalEntry.pdfUrl && (
            <div className="fixed inset-0 z-[120] flex items-center justify-center p-4">
              <motion.div
                initial={{ opacity: 0 }}
                animate={{ opacity: 1 }}
                exit={{ opacity: 0 }}
                onClick={() => setPdfModalEntry(null)}
                className="absolute inset-0 bg-black/65 backdrop-blur-xs"
              />
              <motion.div
                initial={{ opacity: 0, scale: 0.96, y: 12 }}
                animate={{ opacity: 1, scale: 1, y: 0 }}
                exit={{ opacity: 0, scale: 0.96, y: 12 }}
                className="relative w-full max-w-4xl h-[88vh] bg-white rounded-2xl shadow-2xl border border-slate-200 overflow-hidden z-10 flex flex-col"
              >
                <div className="bg-[#002147] text-white px-5 py-3.5 border-b border-[#C5A059]/30 flex items-center justify-between gap-3">
                  <div className="min-w-0">
                    <p className="text-[10px] font-mono text-[#C5A059] truncate">
                      {pdfModalEntry.noticeId} · {pdfModalEntry.refNumber}
                    </p>
                    <h3 className="text-sm font-bold text-white truncate">{pdfModalEntry.title}</h3>
                  </div>
                  <div className="flex items-center gap-2 shrink-0">
                    <a
                      href={getDirectDownloadHref(pdfModalEntry.pdfUrl)}
                      download={pdfModalEntry.pdfFileName || `${pdfModalEntry.noticeId}.pdf`}
                      className="px-3 py-1.5 rounded-xl bg-[#C5A059] text-[#002147] text-xs font-extrabold flex items-center gap-1"
                    >
                      <Download size={13} /> Download PDF
                    </a>
                    <button
                      type="button"
                      onClick={() => setPdfModalEntry(null)}
                      aria-label="Close PDF preview"
                      className="p-1.5 rounded-lg bg-white/10 hover:bg-white/20 text-white cursor-pointer"
                    >
                      <X size={16} />
                    </button>
                  </div>
                </div>
                <iframe
                  src={pdfModalEntry.pdfUrl}
                  title={`Notice PDF ${pdfModalEntry.noticeId}`}
                  className="w-full flex-1 bg-white"
                />
              </motion.div>
            </div>
          )}
        </AnimatePresence>

        {/* Legacy CMS Notice Modal (Preserves backwards compatibility) */}
        <AnimatePresence>
          {selectedLegacyNotice && (
            <div className="fixed inset-0 z-[120] flex items-center justify-center p-4">
              <motion.div
                initial={{ opacity: 0 }}
                animate={{ opacity: 1 }}
                exit={{ opacity: 0 }}
                onClick={() => setSelectedLegacyNotice(null)}
                className="absolute inset-0 bg-black/60 backdrop-blur-sm"
              />
              <motion.div
                initial={{ opacity: 0, scale: 0.95, y: 20 }}
                animate={{ opacity: 1, scale: 1, y: 0 }}
                exit={{ opacity: 0, scale: 0.95, y: 20 }}
                className="relative w-full max-w-3xl bg-white rounded-2xl shadow-2xl border border-slate-200 overflow-hidden z-10 max-h-[90vh] flex flex-col"
              >
                <div className="bg-[#002147] text-white p-6 border-b border-[#C5A059]/30 flex items-center justify-between">
                  <div className="space-y-1">
                    <span className="text-[10px] uppercase font-bold text-[#C5A059] tracking-widest">
                      স্মারক: {selectedLegacyNotice.refNumber}
                    </span>
                    <h2 className="text-lg font-bold text-white line-clamp-1">
                      {selectedLegacyNotice.title}
                    </h2>
                  </div>
                  <button
                    type="button"
                    onClick={() => setSelectedLegacyNotice(null)}
                    aria-label="Close notice"
                    className="p-1.5 rounded-lg bg-white/10 hover:bg-white/20 text-white cursor-pointer"
                  >
                    <X size={18} />
                  </button>
                </div>

                <div className="p-8 overflow-y-auto space-y-6 text-[#172033] print-area">
                  <div className="p-4 rounded-xl bg-[#F5F7FA] border border-slate-200 flex flex-wrap items-center justify-between gap-3 text-xs">
                    <div>
                      <span className="text-slate-500 block text-[10px] uppercase font-bold">
                        প্রকাশের তারিখ
                      </span>
                      <span className="font-bold text-[#002147]">
                        {selectedLegacyNotice.publishDate}
                      </span>
                    </div>
                    <div>
                      <span className="text-slate-500 block text-[10px] uppercase font-bold">
                        ক্যাটাগরি
                      </span>
                      <span className="font-bold text-[#002147]">
                        {selectedLegacyNotice.category}
                      </span>
                    </div>
                    <div>
                      <span className="text-slate-500 block text-[10px] uppercase font-bold">
                        স্বাক্ষরিত
                      </span>
                      <span className="font-bold text-[#002147]">
                        {selectedLegacyNotice.signedBy} ({selectedLegacyNotice.designation})
                      </span>
                    </div>
                  </div>
                  <div className="space-y-4 text-sm leading-relaxed whitespace-pre-line text-slate-800">
                    {selectedLegacyNotice.content}
                  </div>
                </div>

                <div className="p-4 bg-[#F5F7FA] border-t border-slate-200 flex items-center justify-between">
                  <button
                    type="button"
                    onClick={() => window.print()}
                    className="px-5 py-2.5 bg-slate-200 hover:bg-slate-300 text-slate-800 text-xs font-bold rounded-xl flex items-center gap-2 cursor-pointer"
                  >
                    <Printer size={14} />
                    <span>প্রিন্ট করুন</span>
                  </button>
                  <button
                    type="button"
                    onClick={() => setSelectedLegacyNotice(null)}
                    className="px-6 py-2.5 bg-[#002147] hover:bg-[#0B2545] text-white text-xs font-bold rounded-xl cursor-pointer"
                  >
                    বন্ধ করুন
                  </button>
                </div>
              </motion.div>
            </div>
          )}
        </AnimatePresence>
      </div>
    </div>
  );
}
