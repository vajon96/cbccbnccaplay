import { useEffect, useMemo, useState } from "react";
import { Link, useParams } from "react-router-dom";
import {
  ArrowLeft,
  Calendar,
  Download,
  ExternalLink,
  FileText,
  Loader2,
  Paperclip,
  Printer,
  ShieldCheck,
  UserCheck,
} from "lucide-react";
import {
  DocumentPreviewPane,
  renderPaginatedTable,
} from "../components/admin/notice-studio/DocumentPreviewPane";
import { useDocumentMeta } from "../hooks/useDocumentMeta";
import { sanitizeNoticeHtml } from "../lib/noticeHtmlSanitizer";
import { fetchPublicNoticeDetail } from "../services/noticeStudioService";
import type { NoticeSettingsConfig, StudioNoticeRecord } from "../types/noticeStudio";

function getDirectDownloadHref(url?: string): string {
  if (!url) return "";
  if (url.startsWith("/api/notices/files/")) {
    return url.includes("?") ? `${url}&download=1` : `${url}?download=1`;
  }
  return url;
}

function formatFileSize(bytes?: number): string {
  if (!bytes || bytes <= 0) return "—";
  if (bytes < 1024) return `${bytes} B`;
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(1)} KB`;
  return `${(bytes / (1024 * 1024)).toFixed(2)} MB`;
}

export function NoticeDetailPage() {
  const { noticeId } = useParams<{ noticeId: string }>();
  const [loading, setLoading] = useState(true);
  const [notice, setNotice] = useState<StudioNoticeRecord | null>(null);
  const [padBranding, setPadBranding] = useState<Partial<NoticeSettingsConfig> | undefined>();
  const [viewMode, setViewMode] = useState<"pad" | "pdf" | "sections">("pad");
  const [activeSectionIdx, setActiveSectionIdx] = useState(0);

  useDocumentMeta({
    title: notice
      ? `${notice.title} (${notice.noticeId}) | CBCC BNCC Platoon`
      : "Notice Details | Cox's Bazar City College BNCC Platoon",
    description:
      notice?.shortDescription ||
      "Official notice details, full document view, and verified PDF download from CBCC BNCC Platoon.",
  });

  useEffect(() => {
    let active = true;
    const load = async () => {
      if (!noticeId) {
        setNotice(null);
        setLoading(false);
        return;
      }
      setLoading(true);
      try {
        const res = await fetchPublicNoticeDetail(noticeId);
        if (!active) return;
        setNotice(res.notice);
        setPadBranding(res.padBranding);
      } finally {
        if (active) setLoading(false);
      }
    };
    void load();
    return () => {
      active = false;
    };
  }, [noticeId]);

  const visibleSections = useMemo(
    () => (notice?.sections || []).filter((s) => s.includeInPdf !== false),
    [notice]
  );

  if (loading) {
    return (
      <div className="min-h-[70vh] bg-[#F5F7FA] flex flex-col items-center justify-center gap-3 px-4">
        <Loader2 className="w-8 h-8 text-[#002147] animate-spin" />
        <p className="text-xs font-bold uppercase tracking-widest text-slate-600">
          Loading Official Notice...
        </p>
      </div>
    );
  }

  if (!notice) {
    return (
      <div className="min-h-[70vh] bg-[#F5F7FA] py-16 px-4 flex items-center justify-center">
        <div className="max-w-md w-full bg-white rounded-2xl border border-slate-200 p-8 text-center space-y-4 shadow-sm">
          <FileText size={44} className="mx-auto text-slate-300" />
          <h1 className="text-xl font-extrabold text-[#002147]">Notice Not Found</h1>
          <p className="text-xs text-slate-600 leading-relaxed">
            The requested notice could not be found or is not currently published for public access.
          </p>
          <Link
            to="/notices"
            className="inline-flex items-center gap-2 px-5 py-2.5 rounded-xl bg-[#002147] text-white text-xs font-bold hover:bg-[#0B2545]"
          >
            <ArrowLeft size={14} /> Back to Notice Board
          </Link>
        </div>
      </div>
    );
  }

  const downloadPdfHref = getDirectDownloadHref(notice.pdfUrl);

  return (
    <div className="min-h-screen bg-[#F5F7FA] text-[#172033] py-10 md:py-14 px-4 sm:px-6 lg:px-8">
      <div className="max-w-6xl mx-auto space-y-6">
        {/* Back Link */}
        <div className="flex flex-wrap items-center justify-between gap-3">
          <Link
            to="/notices"
            className="inline-flex items-center gap-2 px-4 py-2 rounded-xl bg-white border border-slate-200 text-xs font-bold text-[#002147] hover:bg-slate-50 shadow-xs"
          >
            <ArrowLeft size={14} /> সকল বিজ্ঞপ্তিতে ফিরে যান
          </Link>

          <div className="flex flex-wrap items-center gap-2">
            <button
              type="button"
              onClick={() => window.print()}
              className="px-4 py-2 rounded-xl bg-white border border-slate-200 text-xs font-bold text-[#002147] hover:bg-slate-50 flex items-center gap-1.5 cursor-pointer"
            >
              <Printer size={14} /> প্রিন্ট করুন
            </button>
            {notice.pdfUrl && (
              <a
                href={downloadPdfHref}
                download={notice.pdfFileName || `${notice.noticeId}.pdf`}
                className="px-4 py-2 rounded-xl bg-[#002147] hover:bg-[#0B2545] text-white text-xs font-bold flex items-center gap-1.5 shadow-sm"
              >
                <Download size={14} className="text-[#C5A059]" /> মূল PDF ডাউনলোড
                {notice.pdfSizeBytes ? ` (${formatFileSize(notice.pdfSizeBytes)})` : ""}
              </a>
            )}
          </div>
        </div>

        {/* Official Notice Metadata Card */}
        <div className="bg-[#002147] text-white rounded-2xl p-6 sm:p-8 border border-[#C5A059]/30 shadow-xl space-y-4">
          <div className="flex flex-wrap items-center gap-2 text-[11px]">
            <span className="px-2.5 py-1 rounded-md bg-[#C5A059] text-[#002147] font-extrabold uppercase tracking-wider">
              {notice.category}
            </span>
            <span className="px-2.5 py-1 rounded-md bg-white/10 text-slate-100 font-semibold">
              {notice.documentType}
            </span>
            <span className="font-mono font-bold text-[#C5A059] tabular-nums">
              {notice.noticeId}
            </span>
            <span className="text-slate-400">·</span>
            <span className="font-mono text-slate-200 tabular-nums">
              স্মারক: {notice.memoNumber}
            </span>
            {notice.status === "Archived" && (
              <span className="px-2 py-0.5 rounded bg-cyan-500/20 text-cyan-200 font-bold uppercase">
                Archived
              </span>
            )}
            {notice.isImportant && (
              <span className="px-2 py-0.5 rounded bg-red-500/25 text-red-200 font-bold uppercase">
                জরুরি বিজ্ঞপ্তি
              </span>
            )}
          </div>

          <div className="space-y-1.5">
            <h1 className="text-2xl sm:text-3xl font-extrabold text-white leading-snug">
              {notice.title}
            </h1>
            {notice.titleEnglish && (
              <p className="text-sm text-slate-300 font-medium">{notice.titleEnglish}</p>
            )}
            {notice.shortDescription && (
              <p className="text-xs sm:text-sm text-slate-200 leading-relaxed max-w-4xl pt-1">
                {notice.shortDescription}
              </p>
            )}
          </div>

          <div className="grid grid-cols-1 sm:grid-cols-3 gap-3 pt-3 border-t border-white/10 text-xs">
            <div className="flex items-center gap-2 text-slate-200">
              <Calendar size={15} className="text-[#C5A059] shrink-0" />
              <div>
                <p className="text-[10px] uppercase text-slate-400">প্রকাশের তারিখ</p>
                <p className="font-bold tabular-nums">{notice.publishDate}</p>
              </div>
            </div>
            <div className="flex items-center gap-2 text-slate-200">
              <UserCheck size={15} className="text-[#C5A059] shrink-0" />
              <div>
                <p className="text-[10px] uppercase text-slate-400">ইস্যুকারী কর্তৃপক্ষ</p>
                <p className="font-bold">{notice.issuingAuthority}</p>
              </div>
            </div>
            <div className="flex items-center gap-2 text-slate-200">
              <ShieldCheck size={15} className="text-[#C5A059] shrink-0" />
              <div>
                <p className="text-[10px] uppercase text-slate-400">সংস্করণ ও প্রকাশনা</p>
                <p className="font-bold tabular-nums">
                  Version {notice.currentVersion} · Official Dispatch
                </p>
              </div>
            </div>
          </div>
        </div>

        {/* View Mode Switcher */}
        <div className="bg-white rounded-2xl border border-slate-200 p-2 flex flex-wrap items-center justify-between gap-2 shadow-xs">
          <div className="flex flex-wrap items-center gap-1.5">
            <button
              type="button"
              onClick={() => setViewMode("pad")}
              className={`px-4 py-2 rounded-xl text-xs font-bold cursor-pointer ${
                viewMode === "pad"
                  ? "bg-[#002147] text-white"
                  : "bg-slate-100 text-slate-700 hover:bg-slate-200"
              }`}
            >
              অফিসিয়াল প্যাড ভিউ (Official Pad)
            </button>
            {notice.pdfUrl && (
              <button
                type="button"
                onClick={() => setViewMode("pdf")}
                className={`px-4 py-2 rounded-xl text-xs font-bold cursor-pointer ${
                  viewMode === "pdf"
                    ? "bg-[#002147] text-white"
                    : "bg-slate-100 text-slate-700 hover:bg-slate-200"
                }`}
              >
                সংরক্ষিত PDF প্রিভিউ (Stored PDF)
              </button>
            )}
            {visibleSections.length > 1 && (
              <button
                type="button"
                onClick={() => setViewMode("sections")}
                className={`px-4 py-2 rounded-xl text-xs font-bold cursor-pointer ${
                  viewMode === "sections"
                    ? "bg-[#002147] text-white"
                    : "bg-slate-100 text-slate-700 hover:bg-slate-200"
                }`}
              >
                সেকশন অনুযায়ী পাঠ ({visibleSections.length})
              </button>
            )}
          </div>

          {notice.pdfUrl && (
            <a
              href={notice.pdfUrl}
              target="_blank"
              rel="noopener noreferrer"
              className="px-3 py-2 text-xs font-bold text-[#002147] hover:underline inline-flex items-center gap-1"
            >
              <ExternalLink size={13} /> Open PDF in New Tab
            </a>
          )}
        </div>

        {/* Document Content View */}
        {viewMode === "pad" && (
          <div className="bg-white rounded-2xl border border-slate-200 overflow-hidden shadow-sm">
            <div className="overflow-x-auto bg-slate-800/95 p-4 sm:p-6 flex justify-center">
              <DocumentPreviewPane
                memoNumber={notice.memoNumber}
                noticeDate={notice.noticeDate}
                sections={notice.sections}
                docSettings={notice.docSettings}
                padBranding={padBranding}
                zoom={0.85}
                showToolbar={false}
              />
            </div>
          </div>
        )}

        {viewMode === "pdf" && notice.pdfUrl && (
          <div className="bg-white rounded-2xl border border-slate-200 overflow-hidden shadow-sm">
            <div className="p-3 bg-slate-50 border-b border-slate-200 flex items-center justify-between text-xs">
              <span className="font-semibold text-slate-700">
                {notice.pdfFileName || `${notice.noticeId}.pdf`}
              </span>
              <a
                href={downloadPdfHref}
                download={notice.pdfFileName || `${notice.noticeId}.pdf`}
                className="px-3 py-1.5 rounded-lg bg-[#002147] text-white font-bold inline-flex items-center gap-1"
              >
                <Download size={12} /> Download PDF
              </a>
            </div>
            <iframe
              src={notice.pdfUrl}
              title={`Stored PDF for ${notice.noticeId}`}
              className="w-full h-[78vh] bg-white"
            />
          </div>
        )}

        {viewMode === "sections" && (
          <div className="bg-white rounded-2xl border border-slate-200 p-6 space-y-5 shadow-sm">
            <div className="flex flex-wrap gap-2 border-b border-slate-200 pb-3">
              {visibleSections.map((sec, idx) => (
                <button
                  key={sec.id}
                  type="button"
                  onClick={() => setActiveSectionIdx(idx)}
                  className={`px-3.5 py-2 rounded-xl text-xs font-bold cursor-pointer ${
                    idx === activeSectionIdx
                      ? "bg-[#002147] text-white"
                      : "bg-slate-100 text-slate-700 hover:bg-slate-200"
                  }`}
                >
                  {sec.title}
                </button>
              ))}
            </div>
            {visibleSections[activeSectionIdx] && (
              <div className="space-y-4">
                <h2 className="text-lg font-extrabold text-[#002147]">
                  {visibleSections[activeSectionIdx].title}
                </h2>
                <div
                  className="prose prose-sm max-w-none text-slate-800"
                  dangerouslySetInnerHTML={{
                    __html: sanitizeNoticeHtml(visibleSections[activeSectionIdx].bodyHtml),
                  }}
                />
                {visibleSections[activeSectionIdx].tables?.length > 0 && (
                  <div className="overflow-x-auto pt-2 space-y-4">
                    {visibleSections[activeSectionIdx].tables.map((tbl) =>
                      renderPaginatedTable(
                        tbl,
                        0,
                        true,
                        true,
                        notice.docSettings?.fontSizePx || 14
                      )
                    )}
                  </div>
                )}
              </div>
            )}
          </div>
        )}

        {/* Supporting Attachments */}
        {notice.attachments && notice.attachments.length > 0 && (
          <div className="bg-white rounded-2xl border border-slate-200 p-6 space-y-4 shadow-sm">
            <h2 className="text-sm font-extrabold text-[#002147] flex items-center gap-2">
              <Paperclip size={16} className="text-[#C5A059]" />
              সংযুক্ত নথিপত্র ({notice.attachments.length})
            </h2>
            <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
              {notice.attachments.map((att) => (
                <div
                  key={att.id}
                  className="p-3.5 rounded-xl bg-[#F5F7FA] border border-slate-200 flex items-center justify-between gap-3"
                >
                  <div className="min-w-0">
                    <p className="text-xs font-bold text-[#002147] truncate">{att.fileName}</p>
                    <p className="text-[11px] text-slate-500 tabular-nums">
                      {formatFileSize(att.sizeBytes)}
                    </p>
                  </div>
                  <a
                    href={getDirectDownloadHref(att.url)}
                    download={att.fileName}
                    className="px-3 py-1.5 rounded-lg bg-[#002147] hover:bg-[#0B2545] text-white text-xs font-bold inline-flex items-center gap-1 shrink-0"
                  >
                    <Download size={12} /> Download
                  </a>
                </div>
              ))}
            </div>
          </div>
        )}
      </div>

      {/* Dedicated Hidden Print Layout */}
      <div aria-hidden="true" className="studio-print-area fixed -left-[99999px] top-0 pointer-events-none">
        <DocumentPreviewPane
          memoNumber={notice.memoNumber}
          noticeDate={notice.noticeDate}
          sections={notice.sections}
          docSettings={notice.docSettings}
          padBranding={padBranding}
          zoom={1}
          showToolbar={false}
        />
      </div>
    </div>
  );
}
