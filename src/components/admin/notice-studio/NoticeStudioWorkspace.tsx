import React, { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { Link } from "react-router-dom";
import {
  Archive,
  ArrowDown,
  ArrowUp,
  BookOpen,
  Calendar,
  CheckCircle2,
  Copy,
  Download,
  Edit3,
  ExternalLink,
  Eye,
  FileCheck2,
  FilePlus2,
  FileText,
  History,
  LayoutTemplate,
  Loader2,
  Lock,
  Paperclip,
  Plus,
  RefreshCw,
  RotateCcw,
  Save,
  Search,
  Send,
  Settings2,
  Sparkles,
  Trash2,
  Upload,
  X,
} from "lucide-react";
import { formatPadDate } from "../../../lib/bengaliNumbers";
import {
  DOCUMENT_TYPE_CONFIGS,
  NOTICE_CATEGORIES,
  buildStarterSections,
  getDocumentTypeDefaultCategory,
} from "../../../lib/noticeDefaults";
import { generateNoticePdfFromSheets } from "../../../lib/noticePdfGenerator";
import {
  archiveStudioNotice,
  clearStudioAutosaveDraft,
  createBlankStudioNoticeDraft,
  deleteCustomNoticeTemplate,
  deleteStudioNotice,
  fetchAdminNoticeStudioOverview,
  loadStudioAutosaveDraft,
  publishStudioNoticeWithPdf,
  reserveNextUniqueNoticeIds,
  restoreStudioNotice,
  saveCustomNoticeTemplate,
  saveNoticePadSettings,
  saveStudioAutosaveDraft,
  saveStudioNotice,
  uploadStudioNoticeAttachment,
} from "../../../services/noticeStudioService";
import type {
  NoticeCategory,
  NoticeDocumentSettings,
  NoticeDocumentType,
  NoticeFontFamily,
  NoticeSectionTab,
  NoticeSettingsConfig,
  NoticeStatus,
  NoticeStudioStats,
  NoticeStudioSubModule,
  NoticeTemplateRecord,
  NoticeVersionRecord,
  PageOrientation,
  PageSizeOption,
  StudioNoticeRecord,
} from "../../../types/noticeStudio";
import { DocumentPreviewPane } from "./DocumentPreviewPane";
import { ExcelTableEditor } from "./ExcelTableEditor";
import { NoticeSettingsView, NoticeTemplatesView } from "./NoticeSettingsAndTemplates";
import { RichTextEditor } from "./RichTextEditor";

interface NoticeStudioWorkspaceProps {
  subModule: NoticeStudioSubModule;
  onSelectSubModule: (next: NoticeStudioSubModule) => void;
  userRole: string;
  currentUserUid: string;
  onNotify: (msg: string, type?: "success" | "error" | "info") => void;
}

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

function StatusBadge({ status }: { status: NoticeStatus }) {
  const palette: Record<NoticeStatus, string> = {
    Draft: "bg-slate-500/20 text-slate-200 border-slate-400/30",
    "Pending Approval": "bg-amber-500/20 text-amber-200 border-amber-500/35",
    Published: "bg-emerald-500/20 text-emerald-200 border-emerald-500/35",
    Archived: "bg-cyan-500/20 text-cyan-200 border-cyan-500/35",
  };
  return (
    <span
      className={`inline-flex items-center px-2 py-0.5 rounded-md text-[10px] font-bold uppercase tracking-wider border ${palette[status]}`}
    >
      {status}
    </span>
  );
}

export function NoticeStudioWorkspace({
  subModule,
  onSelectSubModule,
  userRole,
  currentUserUid,
  onNotify,
}: NoticeStudioWorkspaceProps) {
  const isSuperAdmin = userRole === "super_admin";
  const isPublisher = userRole === "super_admin" || userRole === "admin";
  const isModerator = !isPublisher;

  const [loading, setLoading] = useState(true);
  const [notices, setNotices] = useState<StudioNoticeRecord[]>([]);
  const [versions, setVersions] = useState<NoticeVersionRecord[]>([]);
  const [templates, setTemplates] = useState<NoticeTemplateRecord[]>([]);
  const [settings, setSettings] = useState<NoticeSettingsConfig | null>(null);
  const [stats, setStats] = useState<NoticeStudioStats>({
    totalNotices: 0,
    draftCount: 0,
    pendingApprovalCount: 0,
    publishedCount: 0,
    archivedCount: 0,
    totalPdfsStored: 0,
    totalDownloads: 0,
  });

  // Active Document in Studio
  const [draft, setDraft] = useState<StudioNoticeRecord>(() =>
    createBlankStudioNoticeDraft({ documentType: "BNCC Official Pad" })
  );
  const [isNewRecord, setIsNewRecord] = useState(true);
  const [activeSectionId, setActiveSectionId] = useState<string>(
    () => draft.sections[0]?.id || ""
  );
  const [leftTab, setLeftTab] = useState<"details" | "sections" | "layout" | "attachments">(
    "details"
  );
  const [mobilePane, setMobilePane] = useState<"controls" | "editor" | "preview">("editor");
  const [previewZoom, setPreviewZoom] = useState(0.62);
  const [autosaveBanner, setAutosaveBanner] = useState<{
    savedAt: string;
    draft: Partial<StudioNoticeRecord>;
  } | null>(null);

  // Busy states & inline modals
  const [savingDraft, setSavingDraft] = useState(false);
  const [publishing, setPublishing] = useState(false);
  const [exportingPdf, setExportingPdf] = useState(false);
  const [uploadingAttachment, setUploadingAttachment] = useState(false);
  const [reservingId, setReservingId] = useState(false);
  const [showPublishConfirm, setShowPublishConfirm] = useState(false);
  const [publishChangeSummary, setPublishChangeSummary] = useState("");
  const [showSaveTemplateModal, setShowSaveTemplateModal] = useState(false);
  const [templateNameInput, setTemplateNameInput] = useState("");
  const [templateDescInput, setTemplateDescInput] = useState("");
  const [showCopyExistingModal, setShowCopyExistingModal] = useState(false);
  const [historyNoticeId, setHistoryNoticeId] = useState<string | null>(null);
  const [pdfPreviewNotice, setPdfPreviewNotice] = useState<StudioNoticeRecord | null>(null);
  const [confirmDeleteNoticeId, setConfirmDeleteNoticeId] = useState<string | null>(null);

  // List filters
  const [searchQuery, setSearchQuery] = useState("");
  const [categoryFilter, setCategoryFilter] = useState<string>("All");
  const [docTypeFilter, setDocTypeFilter] = useState<string>("All");

  // Off-screen / dedicated capture container so PDF capture works even on mobile tabs
  const hiddenCaptureContainerRef = useRef<HTMLDivElement | null>(null);
  const visiblePreviewContainerRef = useRef<HTMLDivElement | null>(null);
  const attachmentInputRef = useRef<HTMLInputElement | null>(null);

  const loadOverview = useCallback(async (quiet = false) => {
    if (!quiet) setLoading(true);
    try {
      const data = await fetchAdminNoticeStudioOverview();
      setNotices(data.notices);
      setVersions(data.versions);
      setTemplates(data.templates);
      setStats(data.stats);
      setSettings(data.settings);
    } catch (err: any) {
      onNotify(err?.message || "Failed to load Notice Studio workspace.", "error");
    } finally {
      if (!quiet) setLoading(false);
    }
  }, [onNotify]);

  useEffect(() => {
    void loadOverview(false);
    const saved = loadStudioAutosaveDraft();
    if (saved?.draft?.title || saved?.draft?.sections?.length) {
      setAutosaveBanner(saved);
    }
  }, [loadOverview]);

  // Periodic local autosave for active draft edits
  useEffect(() => {
    const timer = window.setTimeout(() => {
      if (draft.title.trim() || draft.sections.some((s) => s.bodyHtml.length > 40)) {
        saveStudioAutosaveDraft(draft);
      }
    }, 1500);
    return () => window.clearTimeout(timer);
  }, [draft]);

  const activeSection = useMemo(
    () => draft.sections.find((s) => s.id === activeSectionId) || draft.sections[0],
    [draft.sections, activeSectionId]
  );

  const startFreshDocument = useCallback(
    async (docType: NoticeDocumentType = "BNCC Official Pad") => {
      setReservingId(true);
      try {
        const reserved = await reserveNextUniqueNoticeIds(docType).catch(() => null);
        const blank = createBlankStudioNoticeDraft({
          documentType: docType,
          noticeId: reserved?.noticeId,
          memoNumber: reserved?.memoNumber,
          padDefaults: settings || undefined,
        });
        setDraft(blank);
        setIsNewRecord(true);
        setActiveSectionId(blank.sections[0]?.id || "");
        setMobilePane("editor");
      } finally {
        setReservingId(false);
      }
    },
    [settings]
  );

  // When switching into "create" sub-module directly from sidebar, open fresh composer
  const prevSubModuleRef = useRef<NoticeStudioSubModule>(subModule);
  useEffect(() => {
    if (subModule === "create" && prevSubModuleRef.current !== "create") {
      void startFreshDocument("BNCC Official Pad");
    }
    prevSubModuleRef.current = subModule;
  }, [subModule, startFreshDocument]);

  const handleReserveNextIds = async () => {
    setReservingId(true);
    try {
      const reserved = await reserveNextUniqueNoticeIds(draft.documentType);
      setDraft((prev) => ({
        ...prev,
        noticeId: reserved.noticeId,
        memoNumber: reserved.memoNumber,
        id: isNewRecord ? reserved.noticeId.replace(/[^a-zA-Z0-9_-]/g, "_") : prev.id,
      }));
      onNotify(`Reserved unique Memo ID: ${reserved.memoNumber}`, "success");
    } finally {
      setReservingId(false);
    }
  };

  const handleDocumentTypeChange = (nextType: NoticeDocumentType, applyStarter = false) => {
    const nextCat = getDocumentTypeDefaultCategory(nextType);
    setDraft((prev) => {
      const nextSections = applyStarter ? buildStarterSections(nextType) : prev.sections;
      if (applyStarter && nextSections[0]) {
        setActiveSectionId(nextSections[0].id);
      }
      return {
        ...prev,
        documentType: nextType,
        category: nextCat,
        sections: nextSections,
      };
    });
  };

  const updateActiveSection = (updater: (sec: NoticeSectionTab) => NoticeSectionTab) => {
    if (!activeSection) return;
    setDraft((prev) => ({
      ...prev,
      sections: prev.sections.map((s) => (s.id === activeSection.id ? updater(s) : s)),
    }));
  };

  const updateDocSettings = (patch: Partial<NoticeDocumentSettings>) => {
    setDraft((prev) => ({
      ...prev,
      docSettings: { ...prev.docSettings, ...patch },
    }));
  };

  const handleAddSection = () => {
    const newSec: NoticeSectionTab = {
      id: `sec_${Date.now()}`,
      title: `Section ${draft.sections.length + 1}`,
      includeInPdf: true,
      order: draft.sections.length,
      bodyHtml: "<p>নতুন সেকশনের বিবরণ লিখুন...</p>",
      tables: [],
      pageBreakBefore: false,
      pageBreakAfter: false,
    };
    setDraft((prev) => ({ ...prev, sections: [...prev.sections, newSec] }));
    setActiveSectionId(newSec.id);
  };

  const handleMoveSection = (index: number, delta: -1 | 1) => {
    const target = index + delta;
    if (target < 0 || target >= draft.sections.length) return;
    setDraft((prev) => {
      const next = [...prev.sections];
      const [item] = next.splice(index, 1);
      next.splice(target, 0, item);
      return { ...prev, sections: next.map((s, idx) => ({ ...s, order: idx })) };
    });
  };

  const handleDeleteSection = (id: string) => {
    if (draft.sections.length <= 1) return;
    setDraft((prev) => {
      const remaining = prev.sections
        .filter((s) => s.id !== id)
        .map((s, idx) => ({ ...s, order: idx }));
      if (activeSectionId === id && remaining[0]) {
        setActiveSectionId(remaining[0].id);
      }
      return { ...prev, sections: remaining };
    });
  };

  const ensurePersistedRecord = async (
    targetStatus?: NoticeStatus,
    changeSummary?: string
  ): Promise<StudioNoticeRecord> => {
    if (!draft.title.trim()) {
      throw new Error("Please enter a Notice Title before saving or publishing.");
    }
    const nextStatus = targetStatus || draft.status;
    const payload: StudioNoticeRecord = {
      ...draft,
      status: nextStatus,
      publicVisibility: nextStatus === "Published" || nextStatus === "Archived",
    };
    const res = await saveStudioNotice(payload, {
      isNew: isNewRecord,
      changeSummary,
    });
    setDraft(res.notice);
    setIsNewRecord(false);
    clearStudioAutosaveDraft();
    setAutosaveBanner(null);
    return res.notice;
  };

  const handleSaveNotice = async (targetStatus?: NoticeStatus, regeneratePdfAfterUpdate = false) => {
    setSavingDraft(true);
    try {
      const wasPublished = !isNewRecord && draft.status === "Published";
      const saved = await ensurePersistedRecord(
        targetStatus,
        wasPublished ? "Updated published notice & archived previous version" : undefined
      );

      if (regeneratePdfAfterUpdate && isPublisher && hiddenCaptureContainerRef.current) {
        await new Promise<void>((resolve) =>
          requestAnimationFrame(() => requestAnimationFrame(() => resolve()))
        );
        const pdfRes = await generateNoticePdfFromSheets({
          containerEl: hiddenCaptureContainerRef.current,
          pageSize: saved.docSettings.pageSize,
          orientation: saved.docSettings.orientation,
          fileName: `${saved.noticeId}_v${saved.currentVersion}.pdf`,
        });
        const pubRes = await publishStudioNoticeWithPdf({
          notice: saved,
          pdfBlob: pdfRes.pdfBlob,
          pdfDataUri: pdfRes.pdfDataUri,
          publishDate: saved.publishDate,
          scheduledPublishAt: saved.scheduledPublishAt,
          changeSummary: `Updated release v${saved.currentVersion}`,
        });
        setDraft(pubRes.notice);
        onNotify(
          `Updated ${pubRes.notice.noticeId} to v${pubRes.notice.currentVersion} and stored updated PDF.`,
          "success"
        );
      } else {
        onNotify(
          targetStatus === "Pending Approval"
            ? `Submitted "${saved.title}" for Admin approval.`
            : `Saved "${saved.title}" (${saved.status}).`,
          "success"
        );
      }
      await loadOverview(true);
    } catch (err: any) {
      onNotify(err?.message || "Failed to save notice.", "error");
    } finally {
      setSavingDraft(false);
    }
  };

  const handlePublishWithPdf = async () => {
    if (!isPublisher) {
      onNotify("Moderators can submit drafts for approval; only Admin or Super Admin can publish.", "error");
      return;
    }
    setPublishing(true);
    try {
      const persisted = await ensurePersistedRecord(draft.status === "Draft" || draft.status === "Pending Approval" ? "Draft" : draft.status);
      await new Promise<void>((resolve) =>
        requestAnimationFrame(() => requestAnimationFrame(() => resolve()))
      );
      const captureEl = hiddenCaptureContainerRef.current || visiblePreviewContainerRef.current;
      if (!captureEl) {
        throw new Error("Document preview surface is not ready for PDF capture.");
      }

      const pdfRes = await generateNoticePdfFromSheets({
        containerEl: captureEl,
        pageSize: persisted.docSettings.pageSize,
        orientation: persisted.docSettings.orientation,
        fileName: `${persisted.noticeId}_v${persisted.currentVersion}.pdf`,
      });

      const publishedRes = await publishStudioNoticeWithPdf({
        notice: persisted,
        pdfBlob: pdfRes.pdfBlob,
        pdfDataUri: pdfRes.pdfDataUri,
        publishDate: persisted.publishDate,
        scheduledPublishAt: persisted.scheduledPublishAt,
        changeSummary:
          publishChangeSummary.trim() ||
          `Published release v${persisted.currentVersion} (${pdfRes.pageCount} page${
            pdfRes.pageCount === 1 ? "" : "s"
          })`,
      });

      setDraft(publishedRes.notice);
      setIsNewRecord(false);
      setShowPublishConfirm(false);
      setPublishChangeSummary("");
      await loadOverview(true);
      onNotify(
        `Notice ${publishedRes.notice.noticeId} published with permanent ${formatFileSize(
          pdfRes.pdfSizeBytes
        )} PDF!`,
        "success"
      );
    } catch (err: any) {
      onNotify(err?.message || "Failed to publish notice and generate PDF.", "error");
    } finally {
      setPublishing(false);
    }
  };

  const handleExportLocalPdf = async () => {
    const captureEl = hiddenCaptureContainerRef.current || visiblePreviewContainerRef.current;
    if (!captureEl) {
      onNotify("Preview is not ready yet.", "error");
      return;
    }
    setExportingPdf(true);
    try {
      const res = await generateNoticePdfFromSheets({
        containerEl: captureEl,
        pageSize: draft.docSettings.pageSize,
        orientation: draft.docSettings.orientation,
        fileName: `${draft.noticeId || "BNCC_Notice"}_v${draft.currentVersion || 1}.pdf`,
        downloadImmediately: true,
      });
      onNotify(
        `Exported ${res.pageCount}-page PDF (${formatFileSize(res.pdfSizeBytes)}).`,
        "success"
      );
    } catch (err: any) {
      onNotify(err?.message || "PDF export failed.", "error");
    } finally {
      setExportingPdf(false);
    }
  };

  const handleAttachmentUpload = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    e.target.value = "";
    if (!file) return;
    setUploadingAttachment(true);
    try {
      const targetNotice = isNewRecord
        ? await ensurePersistedRecord("Draft")
        : draft;
      const res = await uploadStudioNoticeAttachment({
        noticeId: targetNotice.id,
        file,
      });
      setDraft(res.notice);
      await loadOverview(true);
      onNotify(`Uploaded attachment "${res.attachment.fileName}".`, "success");
    } catch (err: any) {
      onNotify(err?.message || "Attachment upload failed.", "error");
    } finally {
      setUploadingAttachment(false);
    }
  };

  const handleOpenInStudio = (notice: StudioNoticeRecord) => {
    setDraft(JSON.parse(JSON.stringify(notice)));
    setIsNewRecord(false);
    setActiveSectionId(notice.sections[0]?.id || "");
    onSelectSubModule("studio");
    setMobilePane("editor");
  };

  const handleDuplicateNotice = async (source: StudioNoticeRecord) => {
    setReservingId(true);
    try {
      const reserved = await reserveNextUniqueNoticeIds(source.documentType).catch(() => null);
      const nowIso = new Date().toISOString();
      const noticeId = reserved?.noticeId || `${source.noticeId}-COPY`;
      const copy: StudioNoticeRecord = {
        ...JSON.parse(JSON.stringify(source)),
        id: noticeId.replace(/[^a-zA-Z0-9_-]/g, "_"),
        noticeId,
        memoNumber: reserved?.memoNumber || `${source.memoNumber}-COPY`,
        title: `${source.title} (Copy)`,
        status: "Draft",
        publicVisibility: false,
        currentVersion: 1,
        pdfUrl: undefined,
        pdfStoragePath: undefined,
        pdfFileName: undefined,
        pdfSizeBytes: undefined,
        attachments: [],
        publishedAt: undefined,
        archivedAt: undefined,
        createdAt: nowIso,
        updatedAt: nowIso,
      };
      setDraft(copy);
      setIsNewRecord(true);
      setActiveSectionId(copy.sections[0]?.id || "");
      setShowCopyExistingModal(false);
      onSelectSubModule("studio");
      onNotify(`Duplicated notice with new ID ${copy.noticeId}. Edit and save when ready.`, "info");
    } finally {
      setReservingId(false);
    }
  };

  const handleSaveAsTemplate = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!templateNameInput.trim()) return;
    try {
      await saveCustomNoticeTemplate({
        name: templateNameInput.trim(),
        description: templateDescInput.trim(),
        documentType: draft.documentType,
        category: draft.category,
        sections: draft.sections,
        docSettings: draft.docSettings,
      });
      setShowSaveTemplateModal(false);
      setTemplateNameInput("");
      setTemplateDescInput("");
      await loadOverview(true);
      onNotify("Saved current structure as a reusable template!", "success");
    } catch (err: any) {
      onNotify(err?.message || "Failed to save template.", "error");
    }
  };

  const handleUseTemplate = async (tpl: NoticeTemplateRecord) => {
    setReservingId(true);
    try {
      const reserved = await reserveNextUniqueNoticeIds(tpl.documentType).catch(() => null);
      const blank = createBlankStudioNoticeDraft({
        documentType: tpl.documentType,
        noticeId: reserved?.noticeId,
        memoNumber: reserved?.memoNumber,
        padDefaults: settings || undefined,
      });
      const clonedSections = JSON.parse(JSON.stringify(tpl.sections));
      setDraft({
        ...blank,
        category: tpl.category,
        sections: clonedSections,
        docSettings: { ...tpl.docSettings },
      });
      setIsNewRecord(true);
      setActiveSectionId(clonedSections[0]?.id || "");
      onSelectSubModule("studio");
      onNotify(`Loaded template "${tpl.name}".`, "success");
    } finally {
      setReservingId(false);
    }
  };

  const filteredListNotices = useMemo(() => {
    return notices.filter((n) => {
      if (subModule === "drafts" && !["Draft", "Pending Approval"].includes(n.status)) {
        return false;
      }
      if (subModule === "published" && n.status !== "Published") return false;
      if (subModule === "archived" && n.status !== "Archived") return false;
      if (categoryFilter !== "All" && n.category !== categoryFilter) return false;
      if (docTypeFilter !== "All" && n.documentType !== docTypeFilter) return false;
      const q = searchQuery.trim().toLowerCase();
      if (q) {
        return (
          n.title.toLowerCase().includes(q) ||
          n.noticeId.toLowerCase().includes(q) ||
          n.memoNumber.toLowerCase().includes(q) ||
          (n.shortDescription || "").toLowerCase().includes(q)
        );
      }
      return true;
    });
  }, [notices, subModule, categoryFilter, docTypeFilter, searchQuery]);

  const activeHistoryVersions = useMemo(
    () => versions.filter((v) => v.noticeId === historyNoticeId),
    [versions, historyNoticeId]
  );

  const isStudioMode = subModule === "studio" || subModule === "create";

  const subNavItems: Array<{ id: NoticeStudioSubModule; label: string; badge?: number }> = [
    { id: "studio", label: "Studio Workspace" },
    { id: "create", label: "Create New Notice" },
    {
      id: "drafts",
      label: "Drafts & Approval",
      badge: stats.draftCount + stats.pendingApprovalCount,
    },
    { id: "published", label: "Published", badge: stats.publishedCount },
    { id: "archived", label: "Archived", badge: stats.archivedCount },
    { id: "templates", label: "Templates" },
    ...(isPublisher ? [{ id: "settings" as NoticeStudioSubModule, label: "Pad Settings" }] : []),
  ];

  if (loading) {
    return (
      <div className="bg-[#061830] border border-white/10 rounded-2xl p-12 flex items-center justify-center gap-3 text-slate-200 text-xs font-bold">
        <Loader2 className="w-5 h-5 animate-spin text-[#C5A059]" />
        <span>Loading BNCC Notice &amp; Document Studio...</span>
      </div>
    );
  }

  return (
    <div className="space-y-5">
      {/* Studio Top Sub-Navigation & Statistics Bar */}
      <div className="bg-[#061830] border border-white/10 rounded-2xl p-4 space-y-4">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div className="flex flex-wrap items-center gap-1.5">
            {subNavItems.map((tab) => {
              const active = subModule === tab.id;
              return (
                <button
                  key={tab.id}
                  type="button"
                  onClick={() => onSelectSubModule(tab.id)}
                  className={`px-3 py-2 rounded-xl text-xs font-bold flex items-center gap-1.5 transition-colors cursor-pointer ${
                    active
                      ? "bg-[#C5A059] text-[#002147]"
                      : "bg-[#020B18] text-slate-300 hover:bg-white/10 hover:text-white border border-white/10"
                  }`}
                >
                  <span>{tab.label}</span>
                  {tab.badge !== undefined && tab.badge > 0 && (
                    <span
                      className={`text-[10px] font-mono tabular-nums px-1.5 py-0.5 rounded ${
                        active ? "bg-[#002147] text-[#C5A059]" : "bg-white/10 text-slate-200"
                      }`}
                    >
                      {tab.badge}
                    </span>
                  )}
                </button>
              );
            })}
          </div>

          <div className="flex items-center gap-2">
            <Link
              to="/notices"
              target="_blank"
              rel="noopener noreferrer"
              className="px-3 py-2 rounded-xl bg-white/5 hover:bg-white/10 border border-white/10 text-xs font-semibold text-slate-200 flex items-center gap-1.5"
            >
              <ExternalLink size={13} className="text-[#C5A059]" />
              Public Notice Board
            </Link>
            <button
              type="button"
              onClick={() => void loadOverview(false)}
              title="Refresh Notice Studio data"
              className="p-2 rounded-xl bg-white/5 hover:bg-white/10 border border-white/10 text-slate-200 cursor-pointer"
            >
              <RefreshCw size={14} />
            </button>
          </div>
        </div>

        {/* Summary Metrics Strip */}
        <div className="grid grid-cols-2 sm:grid-cols-4 lg:grid-cols-7 gap-2.5 text-xs">
          {[
            { label: "Total Notices", val: stats.totalNotices, tone: "text-white" },
            { label: "Drafts", val: stats.draftCount, tone: "text-slate-300" },
            { label: "Pending Approval", val: stats.pendingApprovalCount, tone: "text-amber-300" },
            { label: "Published", val: stats.publishedCount, tone: "text-emerald-300" },
            { label: "Archived", val: stats.archivedCount, tone: "text-cyan-300" },
            { label: "Stored PDFs", val: stats.totalPdfsStored, tone: "text-[#C5A059]" },
            { label: "Downloads", val: stats.totalDownloads, tone: "text-sky-300" },
          ].map((m) => (
            <div
              key={m.label}
              className="bg-[#020B18] border border-white/10 rounded-xl px-3 py-2.5"
            >
              <p className="text-[10px] uppercase tracking-wider text-slate-400 truncate">
                {m.label}
              </p>
              <p className={`text-lg font-black font-mono tabular-nums mt-0.5 ${m.tone}`}>
                {m.val}
              </p>
            </div>
          ))}
        </div>
      </div>

      {/* Recovery Banner for Local Autosaved Draft */}
      {autosaveBanner && isStudioMode && (
        <div className="bg-amber-950/50 border border-amber-500/35 rounded-2xl p-4 flex flex-wrap items-center justify-between gap-3 text-xs">
          <div className="space-y-0.5">
            <p className="font-bold text-amber-200">
              Unsaved local draft backup found ({new Date(autosaveBanner.savedAt).toLocaleString()})
            </p>
            <p className="text-amber-100/80">
              Title: {autosaveBanner.draft.title || "Untitled Document"} · ID:{" "}
              {autosaveBanner.draft.noticeId || "—"}
            </p>
          </div>
          <div className="flex items-center gap-2">
            <button
              type="button"
              onClick={() => {
                setDraft((prev) => ({
                  ...prev,
                  ...autosaveBanner.draft,
                  sections: autosaveBanner.draft.sections || prev.sections,
                  docSettings: autosaveBanner.draft.docSettings || prev.docSettings,
                }));
                setAutosaveBanner(null);
                onNotify("Restored local autosaved draft.", "info");
              }}
              className="px-3 py-1.5 rounded-xl bg-[#C5A059] text-[#002147] font-extrabold cursor-pointer"
            >
              Restore Draft
            </button>
            <button
              type="button"
              onClick={() => {
                clearStudioAutosaveDraft();
                setAutosaveBanner(null);
              }}
              className="px-3 py-1.5 rounded-xl bg-white/10 text-slate-200 font-semibold cursor-pointer"
            >
              Dismiss
            </button>
          </div>
        </div>
      )}

      {/* VIEW A: 3-PANEL STUDIO / CREATE WORKSPACE */}
      {isStudioMode && (
        <div className="space-y-4">
          {/* Studio Command Bar */}
          <div className="bg-[#061830] border border-white/10 rounded-2xl p-3.5 flex flex-wrap items-center justify-between gap-3">
            <div className="flex flex-wrap items-center gap-2 text-xs">
              <StatusBadge status={draft.status} />
              <span className="font-mono font-bold text-[#C5A059] tabular-nums">
                {draft.noticeId}
              </span>
              <span className="text-slate-400">·</span>
              <span className="font-mono text-slate-300 tabular-nums">v{draft.currentVersion}</span>
              {draft.pdfUrl && (
                <a
                  href={getDirectDownloadHref(draft.pdfUrl)}
                  target="_blank"
                  rel="noopener noreferrer"
                  className="ml-1 inline-flex items-center gap-1 px-2.5 py-1 rounded-lg bg-emerald-500/15 border border-emerald-500/30 text-emerald-200 font-semibold"
                >
                  <FileCheck2 size={12} /> Stored PDF ({formatFileSize(draft.pdfSizeBytes)})
                </a>
              )}
            </div>

            <div className="flex flex-wrap items-center gap-2 text-xs">
              <button
                type="button"
                onClick={() => void startFreshDocument(draft.documentType)}
                disabled={reservingId}
                className="px-3 py-2 rounded-xl bg-white/5 hover:bg-white/10 text-slate-200 border border-white/10 font-semibold flex items-center gap-1.5 cursor-pointer"
              >
                <FilePlus2 size={13} /> New Blank
              </button>
              <button
                type="button"
                onClick={() => setShowCopyExistingModal(true)}
                className="px-3 py-2 rounded-xl bg-white/5 hover:bg-white/10 text-slate-200 border border-white/10 font-semibold flex items-center gap-1.5 cursor-pointer"
              >
                <Copy size={13} /> Copy Existing
              </button>
              {isPublisher && (
                <button
                  type="button"
                  onClick={() => {
                    setTemplateNameInput(draft.title || `${draft.documentType} Template`);
                    setTemplateDescInput(draft.shortDescription || "");
                    setShowSaveTemplateModal(true);
                  }}
                  className="px-3 py-2 rounded-xl bg-white/5 hover:bg-white/10 text-slate-200 border border-white/10 font-semibold flex items-center gap-1.5 cursor-pointer"
                >
                  <LayoutTemplate size={13} /> Save as Template
                </button>
              )}
              <button
                type="button"
                onClick={() => void handleExportLocalPdf()}
                disabled={exportingPdf}
                className="px-3 py-2 rounded-xl bg-sky-500/20 hover:bg-sky-500/30 text-sky-200 border border-sky-500/30 font-bold flex items-center gap-1.5 cursor-pointer disabled:opacity-50"
              >
                {exportingPdf ? <Loader2 size={13} className="animate-spin" /> : <Download size={13} />}
                Export PDF
              </button>

              <button
                type="button"
                onClick={() => void handleSaveNotice(draft.status === "Published" ? "Published" : "Draft", draft.status === "Published")}
                disabled={savingDraft}
                className="px-3.5 py-2 rounded-xl bg-white/10 hover:bg-white/20 text-white font-bold flex items-center gap-1.5 cursor-pointer disabled:opacity-50"
              >
                {savingDraft ? <Loader2 size={13} className="animate-spin" /> : <Save size={13} />}
                {draft.status === "Published" ? "Save Update (New Version)" : "Save Draft"}
              </button>

              {isModerator ? (
                <button
                  type="button"
                  onClick={() => void handleSaveNotice("Pending Approval")}
                  disabled={savingDraft}
                  className="px-4 py-2 rounded-xl bg-[#C5A059] hover:bg-[#d6b36c] text-[#002147] font-extrabold flex items-center gap-1.5 cursor-pointer disabled:opacity-50"
                >
                  <Send size={13} /> Submit for Approval
                </button>
              ) : (
                <button
                  type="button"
                  onClick={() => setShowPublishConfirm(true)}
                  disabled={publishing}
                  className="px-4 py-2 rounded-xl bg-emerald-600 hover:bg-emerald-500 text-white font-extrabold flex items-center gap-1.5 cursor-pointer disabled:opacity-50"
                >
                  {publishing ? <Loader2 size={13} className="animate-spin" /> : <CheckCircle2 size={13} />}
                  Publish &amp; Store PDF
                </button>
              )}
            </div>
          </div>

          {/* Mobile / Tablet Pane Switcher */}
          <div className="grid grid-cols-3 gap-1.5 xl:hidden bg-[#061830] p-1.5 rounded-xl border border-white/10 text-xs">
            {[
              { id: "controls" as const, label: "Metadata & Setup" },
              { id: "editor" as const, label: "Editor" },
              { id: "preview" as const, label: "Live Pad Preview" },
            ].map((pane) => (
              <button
                key={pane.id}
                type="button"
                onClick={() => setMobilePane(pane.id)}
                className={`py-2 rounded-lg font-bold cursor-pointer ${
                  mobilePane === pane.id
                    ? "bg-[#C5A059] text-[#002147]"
                    : "text-slate-300 hover:bg-white/5"
                }`}
              >
                {pane.label}
              </button>
            ))}
          </div>

          {/* 3-Panel Studio Grid */}
          <div className="grid grid-cols-1 xl:grid-cols-12 gap-4 items-start">
            {/* LEFT PANEL: Metadata, Sections, Page Format & Attachments */}
            <div
              className={`xl:col-span-3 bg-[#061830] border border-white/10 rounded-2xl overflow-hidden ${
                mobilePane === "controls" ? "block" : "hidden xl:block"
              }`}
            >
              <div className="grid grid-cols-4 border-b border-white/10 bg-[#031024] text-[11px] font-bold">
                {(
                  [
                    { id: "details", label: "Info", icon: FileText },
                    { id: "sections", label: "Tabs", icon: BookOpen },
                    { id: "layout", label: "Page", icon: Settings2 },
                    { id: "attachments", label: "Files", icon: Paperclip },
                  ] as const
                ).map((t) => {
                  const Icon = t.icon;
                  const active = leftTab === t.id;
                  return (
                    <button
                      key={t.id}
                      type="button"
                      onClick={() => setLeftTab(t.id)}
                      className={`py-2.5 px-1 flex items-center justify-center gap-1 cursor-pointer border-b-2 ${
                        active
                          ? "border-[#C5A059] text-[#C5A059] bg-white/[0.03]"
                          : "border-transparent text-slate-400 hover:text-white"
                      }`}
                    >
                      <Icon size={12} />
                      <span>{t.label}</span>
                    </button>
                  );
                })}
              </div>

              <div className="p-4 space-y-3 text-xs max-h-[760px] overflow-y-auto">
                {leftTab === "details" && (
                  <>
                    <div>
                      <label className="block text-slate-300 font-semibold mb-1">
                        Document Type (১৩টি ধরন)
                      </label>
                      <select
                        value={draft.documentType}
                        onChange={(e) =>
                          handleDocumentTypeChange(e.target.value as NoticeDocumentType, isNewRecord)
                        }
                        className="w-full px-3 py-2 rounded-xl bg-[#020B18] border border-white/15 text-white"
                      >
                        {DOCUMENT_TYPE_CONFIGS.map((cfg) => (
                          <option key={cfg.type} value={cfg.type}>
                            {cfg.type} — {cfg.labelBn}
                          </option>
                        ))}
                      </select>
                      <button
                        type="button"
                        onClick={() => handleDocumentTypeChange(draft.documentType, true)}
                        className="mt-1.5 text-[11px] text-[#C5A059] hover:underline flex items-center gap-1 cursor-pointer"
                      >
                        <Sparkles size={11} /> Load starter layout for {draft.documentType}
                      </button>
                    </div>

                    <div>
                      <label className="block text-slate-300 font-semibold mb-1">
                        Notice Title (শিরোনাম) *
                      </label>
                      <input
                        type="text"
                        value={draft.title}
                        onChange={(e) => setDraft({ ...draft, title: e.target.value })}
                        placeholder="বিজ্ঞপ্তির শিরোনাম লিখুন..."
                        className="w-full px-3 py-2 rounded-xl bg-[#020B18] border border-white/15 text-white"
                      />
                    </div>

                    <div>
                      <label className="block text-slate-300 font-semibold mb-1">
                        English Title (Optional)
                      </label>
                      <input
                        type="text"
                        value={draft.titleEnglish || ""}
                        onChange={(e) => setDraft({ ...draft, titleEnglish: e.target.value })}
                        placeholder="English subtitle or heading..."
                        className="w-full px-3 py-2 rounded-xl bg-[#020B18] border border-white/15 text-white"
                      />
                    </div>

                    <div className="grid grid-cols-1 gap-2">
                      <div>
                        <div className="flex items-center justify-between mb-1">
                          <label className="text-slate-300 font-semibold">Notice ID</label>
                          <button
                            type="button"
                            onClick={() => void handleReserveNextIds()}
                            disabled={reservingId}
                            className="text-[10px] text-[#C5A059] hover:underline font-bold cursor-pointer"
                          >
                            {reservingId ? "Reserving..." : "Generate Next ID"}
                          </button>
                        </div>
                        <input
                          type="text"
                          value={draft.noticeId}
                          onChange={(e) =>
                            setDraft({ ...draft, noticeId: e.target.value.toUpperCase() })
                          }
                          className="w-full px-3 py-2 rounded-xl bg-[#020B18] border border-white/15 text-white font-mono tabular-nums"
                        />
                      </div>

                      <div>
                        <label className="block text-slate-300 font-semibold mb-1">
                          Memo / Reference Number (স্মারক নং)
                        </label>
                        <input
                          type="text"
                          value={draft.memoNumber}
                          onChange={(e) => setDraft({ ...draft, memoNumber: e.target.value })}
                          className="w-full px-3 py-2 rounded-xl bg-[#020B18] border border-white/15 text-white font-mono tabular-nums"
                        />
                      </div>
                    </div>

                    <div className="grid grid-cols-2 gap-2">
                      <div>
                        <label className="block text-slate-300 font-semibold mb-1">Category</label>
                        <select
                          value={draft.category}
                          onChange={(e) =>
                            setDraft({ ...draft, category: e.target.value as NoticeCategory })
                          }
                          className="w-full px-2.5 py-2 rounded-xl bg-[#020B18] border border-white/15 text-white"
                        >
                          {NOTICE_CATEGORIES.map((c) => (
                            <option key={c} value={c}>
                              {c}
                            </option>
                          ))}
                        </select>
                      </div>
                      <div>
                        <label className="block text-slate-300 font-semibold mb-1">
                          Publish Date
                        </label>
                        <input
                          type="date"
                          value={draft.publishDate}
                          onChange={(e) => setDraft({ ...draft, publishDate: e.target.value })}
                          className="w-full px-2.5 py-2 rounded-xl bg-[#020B18] border border-white/15 text-white tabular-nums"
                        />
                      </div>
                    </div>

                    <div>
                      <div className="flex items-center justify-between mb-1">
                        <label className="text-slate-300 font-semibold">Pad Date (তারিখ)</label>
                        <button
                          type="button"
                          onClick={() =>
                            setDraft({
                              ...draft,
                              noticeDate: formatPadDate(
                                new Date(),
                                draft.docSettings.useBengaliNumerals
                              ),
                            })
                          }
                          className="text-[10px] text-[#C5A059] hover:underline flex items-center gap-1 cursor-pointer"
                        >
                          <Calendar size={10} /> Today
                        </button>
                      </div>
                      <input
                        type="text"
                        value={draft.noticeDate}
                        onChange={(e) => setDraft({ ...draft, noticeDate: e.target.value })}
                        className="w-full px-3 py-2 rounded-xl bg-[#020B18] border border-white/15 text-white tabular-nums"
                      />
                    </div>

                    <div>
                      <label className="block text-slate-300 font-semibold mb-1">
                        Scheduled Publish (Optional)
                      </label>
                      <input
                        type="datetime-local"
                        value={draft.scheduledPublishAt ? draft.scheduledPublishAt.slice(0, 16) : ""}
                        onChange={(e) =>
                          setDraft({
                            ...draft,
                            scheduledPublishAt: e.target.value
                              ? new Date(e.target.value).toISOString()
                              : undefined,
                          })
                        }
                        className="w-full px-3 py-2 rounded-xl bg-[#020B18] border border-white/15 text-white tabular-nums"
                      />
                    </div>

                    <div>
                      <label className="block text-slate-300 font-semibold mb-1">
                        Issuing Authority
                      </label>
                      <input
                        type="text"
                        value={draft.issuingAuthority}
                        onChange={(e) => setDraft({ ...draft, issuingAuthority: e.target.value })}
                        className="w-full px-3 py-2 rounded-xl bg-[#020B18] border border-white/15 text-white"
                      />
                    </div>

                    <div>
                      <label className="block text-slate-300 font-semibold mb-1">
                        Short Summary (Public Board Preview)
                      </label>
                      <textarea
                        rows={3}
                        value={draft.shortDescription}
                        onChange={(e) => setDraft({ ...draft, shortDescription: e.target.value })}
                        placeholder="Brief summary displayed on the public Notice Board..."
                        className="w-full px-3 py-2 rounded-xl bg-[#020B18] border border-white/15 text-white"
                      />
                    </div>

                    <label className="flex items-center gap-2 pt-1 text-slate-200 cursor-pointer">
                      <input
                        type="checkbox"
                        checked={Boolean(draft.isImportant)}
                        onChange={(e) => setDraft({ ...draft, isImportant: e.target.checked })}
                      />
                      <span>Mark as Urgent / Important Notice (জরুরি বিজ্ঞপ্তি)</span>
                    </label>
                  </>
                )}

                {leftTab === "sections" && (
                  <div className="space-y-3">
                    <div className="flex items-center justify-between">
                      <span className="font-bold text-white">Document Section Tabs</span>
                      <button
                        type="button"
                        onClick={handleAddSection}
                        className="px-2.5 py-1.5 rounded-lg bg-[#C5A059] text-[#002147] font-extrabold flex items-center gap-1 cursor-pointer"
                      >
                        <Plus size={12} /> Add Tab
                      </button>
                    </div>
                    <div className="space-y-2">
                      {draft.sections.map((sec, idx) => {
                        const isActive = sec.id === activeSection?.id;
                        return (
                          <div
                            key={sec.id}
                            className={`p-3 rounded-xl border space-y-2 ${
                              isActive
                                ? "bg-[#0B2545] border-[#C5A059]/60"
                                : "bg-[#020B18] border-white/10"
                            }`}
                          >
                            <div className="flex items-center gap-1.5">
                              <input
                                type="text"
                                value={sec.title}
                                onFocus={() => setActiveSectionId(sec.id)}
                                onChange={(e) =>
                                  setDraft((prev) => ({
                                    ...prev,
                                    sections: prev.sections.map((s) =>
                                      s.id === sec.id ? { ...s, title: e.target.value } : s
                                    ),
                                  }))
                                }
                                className="flex-1 px-2 py-1 rounded bg-black/30 border border-white/10 text-white font-semibold"
                              />
                              <button
                                type="button"
                                onClick={() => handleMoveSection(idx, -1)}
                                disabled={idx === 0}
                                aria-label="Move section up"
                                className="p-1 rounded bg-white/5 hover:bg-white/15 disabled:opacity-30 cursor-pointer"
                              >
                                <ArrowUp size={12} />
                              </button>
                              <button
                                type="button"
                                onClick={() => handleMoveSection(idx, 1)}
                                disabled={idx === draft.sections.length - 1}
                                aria-label="Move section down"
                                className="p-1 rounded bg-white/5 hover:bg-white/15 disabled:opacity-30 cursor-pointer"
                              >
                                <ArrowDown size={12} />
                              </button>
                              {draft.sections.length > 1 && (
                                <button
                                  type="button"
                                  onClick={() => handleDeleteSection(sec.id)}
                                  aria-label="Delete section"
                                  className="p-1 rounded bg-rose-500/20 text-rose-300 hover:bg-rose-600 hover:text-white cursor-pointer"
                                >
                                  <Trash2 size={12} />
                                </button>
                              )}
                            </div>
                            <div className="flex flex-wrap items-center gap-3 text-[11px] text-slate-300">
                              <label className="flex items-center gap-1 cursor-pointer">
                                <input
                                  type="checkbox"
                                  checked={sec.includeInPdf}
                                  onChange={(e) =>
                                    setDraft((prev) => ({
                                      ...prev,
                                      sections: prev.sections.map((s) =>
                                        s.id === sec.id
                                          ? { ...s, includeInPdf: e.target.checked }
                                          : s
                                      ),
                                    }))
                                  }
                                />
                                <span>Include in PDF</span>
                              </label>
                              <label className="flex items-center gap-1 cursor-pointer">
                                <input
                                  type="checkbox"
                                  checked={Boolean(sec.pageBreakBefore)}
                                  onChange={(e) =>
                                    setDraft((prev) => ({
                                      ...prev,
                                      sections: prev.sections.map((s) =>
                                        s.id === sec.id
                                          ? { ...s, pageBreakBefore: e.target.checked }
                                          : s
                                      ),
                                    }))
                                  }
                                />
                                <span>Break Before</span>
                              </label>
                            </div>
                          </div>
                        );
                      })}
                    </div>
                  </div>
                )}

                {leftTab === "layout" && (
                  <div className="space-y-3">
                    <div className="grid grid-cols-2 gap-2">
                      <div>
                        <label className="block text-slate-300 mb-1">Page Size</label>
                        <select
                          value={draft.docSettings.pageSize}
                          onChange={(e) =>
                            updateDocSettings({ pageSize: e.target.value as PageSizeOption })
                          }
                          className="w-full px-2.5 py-2 rounded-xl bg-[#020B18] border border-white/15 text-white"
                        >
                          <option value="A4">A4</option>
                          <option value="Legal">Legal</option>
                          <option value="Letter">Letter</option>
                        </select>
                      </div>
                      <div>
                        <label className="block text-slate-300 mb-1">Orientation</label>
                        <select
                          value={draft.docSettings.orientation}
                          onChange={(e) =>
                            updateDocSettings({
                              orientation: e.target.value as PageOrientation,
                            })
                          }
                          className="w-full px-2.5 py-2 rounded-xl bg-[#020B18] border border-white/15 text-white"
                        >
                          <option value="Portrait">Portrait</option>
                          <option value="Landscape">Landscape</option>
                        </select>
                      </div>
                    </div>

                    <div className="grid grid-cols-2 gap-2">
                      <div>
                        <label className="block text-slate-300 mb-1">Font Family</label>
                        <select
                          value={draft.docSettings.fontFamily}
                          onChange={(e) =>
                            updateDocSettings({ fontFamily: e.target.value as NoticeFontFamily })
                          }
                          className="w-full px-2.5 py-2 rounded-xl bg-[#020B18] border border-white/15 text-white"
                        >
                          <option value="Hind Siliguri">Hind Siliguri</option>
                          <option value="Noto Sans Bengali">Noto Sans Bengali</option>
                          <option value="Plus Jakarta Sans">Plus Jakarta Sans</option>
                          <option value="Georgia">Georgia Serif</option>
                        </select>
                      </div>
                      <div>
                        <label className="block text-slate-300 mb-1">Font Size (px)</label>
                        <input
                          type="number"
                          min={11}
                          max={22}
                          value={draft.docSettings.fontSizePx}
                          onChange={(e) =>
                            updateDocSettings({ fontSizePx: Number(e.target.value) || 14 })
                          }
                          className="w-full px-2.5 py-2 rounded-xl bg-[#020B18] border border-white/15 text-white tabular-nums"
                        />
                      </div>
                    </div>

                    <div className="grid grid-cols-2 gap-2">
                      <div>
                        <label className="block text-slate-300 mb-1">Line Height</label>
                        <input
                          type="number"
                          step={0.05}
                          min={1.2}
                          max={2.4}
                          value={draft.docSettings.lineHeight}
                          onChange={(e) =>
                            updateDocSettings({ lineHeight: Number(e.target.value) || 1.65 })
                          }
                          className="w-full px-2.5 py-2 rounded-xl bg-[#020B18] border border-white/15 text-white tabular-nums"
                        />
                      </div>
                      <div>
                        <label className="block text-slate-300 mb-1">Para Gap (px)</label>
                        <input
                          type="number"
                          min={0}
                          max={28}
                          value={draft.docSettings.paragraphSpacingPx}
                          onChange={(e) =>
                            updateDocSettings({
                              paragraphSpacingPx: Number(e.target.value) || 8,
                            })
                          }
                          className="w-full px-2.5 py-2 rounded-xl bg-[#020B18] border border-white/15 text-white tabular-nums"
                        />
                      </div>
                    </div>

                    <div className="grid grid-cols-4 gap-1.5">
                      {(
                        [
                          { k: "marginTopMm", label: "Top" },
                          { k: "marginBottomMm", label: "Bot" },
                          { k: "marginLeftMm", label: "Left" },
                          { k: "marginRightMm", label: "Right" },
                        ] as const
                      ).map((m) => (
                        <div key={m.k}>
                          <label className="block text-[10px] text-slate-400 mb-0.5">
                            {m.label} mm
                          </label>
                          <input
                            type="number"
                            min={6}
                            max={35}
                            value={draft.docSettings[m.k]}
                            onChange={(e) =>
                              updateDocSettings({ [m.k]: Number(e.target.value) || 14 })
                            }
                            className="w-full px-2 py-1.5 rounded-lg bg-[#020B18] border border-white/15 text-white tabular-nums"
                          />
                        </div>
                      ))}
                    </div>

                    <div className="space-y-2 pt-2 border-t border-white/10">
                      {(
                        [
                          { k: "showHeader", label: "Show Official BNCC Pad Header" },
                          { k: "showFooter", label: "Show Footer Motto" },
                          { k: "showWatermark", label: "Show BNCC Watermark" },
                          { k: "showSignature", label: "Show PUO / Commander Signature" },
                          { k: "showPageNumbers", label: "Show Page Numbers" },
                          { k: "useBengaliNumerals", label: "Use Bengali Numerals (১২৩)" },
                        ] as const
                      ).map((t) => (
                        <label key={t.k} className="flex items-center gap-2 text-slate-200 cursor-pointer">
                          <input
                            type="checkbox"
                            checked={draft.docSettings[t.k]}
                            onChange={(e) => updateDocSettings({ [t.k]: e.target.checked })}
                          />
                          <span>{t.label}</span>
                        </label>
                      ))}
                    </div>

                    {draft.docSettings.showWatermark && (
                      <div>
                        <label className="block text-slate-300 mb-1">
                          Watermark Opacity: {Math.round(draft.docSettings.watermarkOpacity * 100)}%
                        </label>
                        <input
                          type="range"
                          min={0.02}
                          max={0.22}
                          step={0.01}
                          value={draft.docSettings.watermarkOpacity}
                          onChange={(e) =>
                            updateDocSettings({ watermarkOpacity: Number(e.target.value) })
                          }
                          className="w-full accent-[#C5A059]"
                        />
                      </div>
                    )}
                  </div>
                )}

                {leftTab === "attachments" && (
                  <div className="space-y-3">
                    <p className="text-[11px] text-slate-300 leading-relaxed">
                      Upload supporting files (PDF, JPG, PNG, WebP, DOCX, XLSX) to attach alongside the official PDF.
                    </p>
                    <button
                      type="button"
                      onClick={() => attachmentInputRef.current?.click()}
                      disabled={uploadingAttachment}
                      className="w-full py-2.5 px-3 rounded-xl bg-[#C5A059] hover:bg-[#d6b36c] text-[#002147] font-extrabold flex items-center justify-center gap-1.5 cursor-pointer disabled:opacity-50"
                    >
                      {uploadingAttachment ? (
                        <Loader2 size={14} className="animate-spin" />
                      ) : (
                        <Upload size={14} />
                      )}
                      {uploadingAttachment ? "Uploading..." : "Upload Attachment"}
                    </button>
                    <input
                      ref={attachmentInputRef}
                      type="file"
                      accept=".pdf,.jpg,.jpeg,.png,.webp,.docx,.xlsx"
                      onChange={handleAttachmentUpload}
                      className="hidden"
                    />

                    {draft.attachments.length === 0 ? (
                      <p className="text-center text-slate-500 py-4">No attachments added yet.</p>
                    ) : (
                      <div className="space-y-2">
                        {draft.attachments.map((att) => (
                          <div
                            key={att.id}
                            className="p-2.5 rounded-xl bg-[#020B18] border border-white/10 flex items-center justify-between gap-2"
                          >
                            <div className="min-w-0">
                              <p className="font-semibold text-white truncate">{att.fileName}</p>
                              <p className="text-[10px] text-slate-400 tabular-nums">
                                {formatFileSize(att.sizeBytes)}
                              </p>
                            </div>
                            <div className="flex items-center gap-1 shrink-0">
                              <a
                                href={getDirectDownloadHref(att.url)}
                                target="_blank"
                                rel="noopener noreferrer"
                                className="p-1.5 rounded-lg bg-white/10 text-slate-200 hover:text-white"
                                title="Download attachment"
                              >
                                <Download size={12} />
                              </a>
                              <button
                                type="button"
                                onClick={() =>
                                  setDraft((prev) => ({
                                    ...prev,
                                    attachments: prev.attachments.filter((a) => a.id !== att.id),
                                  }))
                                }
                                className="p-1.5 rounded-lg bg-rose-500/20 text-rose-300 hover:bg-rose-600 hover:text-white cursor-pointer"
                                title="Remove attachment"
                              >
                                <Trash2 size={12} />
                              </button>
                            </div>
                          </div>
                        ))}
                      </div>
                    )}
                  </div>
                )}
              </div>
            </div>

            {/* CENTER PANEL: Rich Text & Excel-Style Table Editors */}
            <div
              className={`xl:col-span-5 space-y-4 ${
                mobilePane === "editor" ? "block" : "hidden xl:block"
              }`}
            >
              {/* Section Switcher Strip */}
              <div className="bg-[#061830] border border-white/10 rounded-2xl p-3 flex flex-wrap items-center justify-between gap-2">
                <div className="flex flex-wrap items-center gap-1.5">
                  {draft.sections.map((sec) => (
                    <button
                      key={sec.id}
                      type="button"
                      onClick={() => setActiveSectionId(sec.id)}
                      className={`px-3 py-1.5 rounded-lg text-xs font-bold cursor-pointer ${
                        sec.id === activeSection?.id
                          ? "bg-[#C5A059] text-[#002147]"
                          : "bg-white/5 text-slate-300 hover:bg-white/10"
                      }`}
                    >
                      {sec.title}
                      {!sec.includeInPdf && " (Hidden)"}
                    </button>
                  ))}
                </div>
                <button
                  type="button"
                  onClick={handleAddSection}
                  className="px-2.5 py-1.5 rounded-lg bg-white/10 hover:bg-white/20 text-white text-xs font-semibold flex items-center gap-1 cursor-pointer"
                >
                  <Plus size={12} /> Section
                </button>
              </div>

              {activeSection && (
                <>
                  <RichTextEditor
                    key={activeSection.id}
                    valueHtml={activeSection.bodyHtml}
                    onChangeHtml={(nextHtml) =>
                      updateActiveSection((sec) => ({ ...sec, bodyHtml: nextHtml }))
                    }
                    memoNumber={draft.memoNumber}
                    noticeDate={draft.noticeDate}
                    signatorySummary={`${settings?.signatoryPrefix || "পিইউও"} ${
                      settings?.signatoryName || "উজ্জ্বল কান্তি দেব"
                    } · ${settings?.signatoryDesignation || "প্লাটুন কমান্ডার"}`}
                  />

                  <ExcelTableEditor
                    tables={activeSection.tables}
                    onChangeTables={(nextTables) =>
                      updateActiveSection((sec) => ({ ...sec, tables: nextTables }))
                    }
                    onNotify={onNotify}
                  />
                </>
              )}
            </div>

            {/* RIGHT PANEL: Live Multi-Page BNCC Official Pad Preview */}
            <div
              className={`xl:col-span-4 bg-[#061830] border border-white/10 rounded-2xl overflow-hidden h-[780px] flex flex-col ${
                mobilePane === "preview" ? "block" : "hidden xl:flex"
              }`}
            >
              <DocumentPreviewPane
                memoNumber={draft.memoNumber}
                noticeDate={draft.noticeDate}
                sections={draft.sections}
                docSettings={draft.docSettings}
                padBranding={draft.padSnapshot || settings || undefined}
                previewContainerRef={visiblePreviewContainerRef}
                zoom={previewZoom}
                onZoomChange={setPreviewZoom}
                onPrint={() => window.print()}
              />
            </div>
          </div>

          {/* Dedicated Always-Mounted Print & Full-Scale PDF Capture Layer */}
          <div
            aria-hidden="true"
            className="studio-print-area fixed -left-[99999px] top-0 pointer-events-none"
          >
            <DocumentPreviewPane
              memoNumber={draft.memoNumber}
              noticeDate={draft.noticeDate}
              sections={draft.sections}
              docSettings={draft.docSettings}
              padBranding={draft.padSnapshot || settings || undefined}
              previewContainerRef={hiddenCaptureContainerRef}
              zoom={1}
              showToolbar={false}
            />
          </div>
        </div>
      )}

      {/* VIEW B: LIST VIEWS (DRAFTS, PUBLISHED, ARCHIVED) */}
      {(subModule === "drafts" || subModule === "published" || subModule === "archived") && (
        <div className="bg-[#061830] border border-white/10 rounded-2xl p-5 space-y-5">
          <div className="flex flex-wrap items-center justify-between gap-3">
            <div>
              <h3 className="text-lg font-extrabold text-white">
                {subModule === "drafts"
                  ? "Drafts & Pending Approval Notices"
                  : subModule === "published"
                  ? "Published Official Notices"
                  : "Archived Notices"}
              </h3>
              <p className="text-xs text-slate-300">
                {subModule === "drafts"
                  ? "Work-in-progress documents and moderator submissions awaiting publication."
                  : subModule === "published"
                  ? "Live public notices with permanently stored PDFs and version audit history."
                  : "Historical notices preserved in the official archive."}
              </p>
            </div>
            <button
              type="button"
              onClick={() => {
                void startFreshDocument("BNCC Official Pad");
                onSelectSubModule("studio");
              }}
              className="px-4 py-2.5 rounded-xl bg-[#C5A059] hover:bg-[#d6b36c] text-[#002147] text-xs font-extrabold flex items-center gap-1.5 cursor-pointer"
            >
              <Plus size={14} /> Create New Notice
            </button>
          </div>

          {/* Search & Filters */}
          <div className="grid grid-cols-1 md:grid-cols-3 gap-3 text-xs">
            <div className="relative">
              <Search size={14} className="absolute left-3 top-1/2 -translate-y-1/2 text-slate-400" />
              <input
                type="text"
                value={searchQuery}
                onChange={(e) => setSearchQuery(e.target.value)}
                placeholder="Search title, Notice ID, Memo No..."
                className="w-full pl-9 pr-3 py-2.5 rounded-xl bg-[#020B18] border border-white/15 text-white"
              />
            </div>
            <select
              value={categoryFilter}
              onChange={(e) => setCategoryFilter(e.target.value)}
              className="px-3 py-2.5 rounded-xl bg-[#020B18] border border-white/15 text-white"
            >
              <option value="All">All Categories</option>
              {NOTICE_CATEGORIES.map((c) => (
                <option key={c} value={c}>
                  {c}
                </option>
              ))}
            </select>
            <select
              value={docTypeFilter}
              onChange={(e) => setDocTypeFilter(e.target.value)}
              className="px-3 py-2.5 rounded-xl bg-[#020B18] border border-white/15 text-white"
            >
              <option value="All">All Document Types</option>
              {DOCUMENT_TYPE_CONFIGS.map((d) => (
                <option key={d.type} value={d.type}>
                  {d.type}
                </option>
              ))}
            </select>
          </div>

          {filteredListNotices.length === 0 ? (
            <div className="py-16 text-center space-y-2 border border-dashed border-white/10 rounded-2xl">
              <FileText size={36} className="mx-auto text-slate-500" />
              <p className="text-sm font-bold text-slate-300">No notices match this view</p>
              <p className="text-xs text-slate-400">
                Create a new notice in Notice &amp; Document Studio or adjust your filters.
              </p>
            </div>
          ) : (
            <div className="space-y-3">
              {filteredListNotices.map((item) => {
                const canEditThis =
                  isPublisher ||
                  (item.status !== "Published" &&
                    item.status !== "Archived" &&
                    (item.createdByUid === currentUserUid ||
                      item.assignedModeratorUid === currentUserUid));
                const itemVersionsCount = versions.filter((v) => v.noticeId === item.id).length;

                return (
                  <div
                    key={item.id}
                    className="bg-[#020B18] border border-white/10 rounded-2xl p-4 flex flex-col lg:flex-row lg:items-center justify-between gap-4 hover:border-[#C5A059]/35 transition-colors"
                  >
                    <div className="space-y-1.5 min-w-0 flex-1">
                      <div className="flex flex-wrap items-center gap-2 text-[11px]">
                        <StatusBadge status={item.status} />
                        <span className="font-mono font-bold text-[#C5A059] tabular-nums">
                          {item.noticeId}
                        </span>
                        <span className="font-mono text-slate-400 tabular-nums">
                          {item.memoNumber}
                        </span>
                        <span className="px-2 py-0.5 rounded bg-white/5 text-slate-300 font-semibold">
                          {item.documentType}
                        </span>
                        <span className="px-2 py-0.5 rounded bg-white/5 text-slate-300">
                          {item.category}
                        </span>
                        <span className="font-mono text-slate-400 tabular-nums">
                          v{item.currentVersion}
                        </span>
                      </div>

                      <h4 className="text-sm font-bold text-white truncate">{item.title}</h4>
                      {item.shortDescription && (
                        <p className="text-xs text-slate-400 line-clamp-2">
                          {item.shortDescription}
                        </p>
                      )}
                      <div className="flex flex-wrap items-center gap-3 text-[11px] text-slate-400 pt-0.5">
                        <span className="tabular-nums">Date: {item.publishDate}</span>
                        {item.scheduledPublishAt && (
                          <span className="text-amber-300 tabular-nums">
                            Scheduled: {new Date(item.scheduledPublishAt).toLocaleString()}
                          </span>
                        )}
                        <span>By: {item.createdByName}</span>
                        {item.pdfUrl ? (
                          <span className="text-emerald-300 font-semibold">
                            Stored PDF ({formatFileSize(item.pdfSizeBytes)})
                          </span>
                        ) : (
                          <span className="text-slate-500">No stored PDF yet</span>
                        )}
                      </div>
                    </div>

                    <div className="flex flex-wrap items-center gap-2 shrink-0 text-xs">
                      {canEditThis ? (
                        <button
                          type="button"
                          onClick={() => handleOpenInStudio(item)}
                          className="px-3 py-1.5 rounded-xl bg-[#C5A059] hover:bg-[#d6b36c] text-[#002147] font-extrabold flex items-center gap-1 cursor-pointer"
                        >
                          <Edit3 size={13} /> Edit
                        </button>
                      ) : (
                        <span
                          title="Moderators cannot edit published or other staff notices"
                          className="px-2.5 py-1.5 rounded-xl bg-white/5 text-slate-500 flex items-center gap-1"
                        >
                          <Lock size={12} /> Read-Only
                        </span>
                      )}

                      {item.pdfUrl && (
                        <>
                          <button
                            type="button"
                            onClick={() => setPdfPreviewNotice(item)}
                            className="px-3 py-1.5 rounded-xl bg-white/10 hover:bg-white/20 text-white font-semibold flex items-center gap-1 cursor-pointer"
                          >
                            <Eye size={13} /> Preview PDF
                          </button>
                          <a
                            href={getDirectDownloadHref(item.pdfUrl)}
                            download={item.pdfFileName || `${item.noticeId}.pdf`}
                            className="px-3 py-1.5 rounded-xl bg-emerald-500/15 hover:bg-emerald-500/25 text-emerald-200 border border-emerald-500/30 font-semibold flex items-center gap-1"
                          >
                            <Download size={13} /> Download PDF
                          </a>
                        </>
                      )}

                      {(item.status === "Published" || item.status === "Archived") && (
                        <Link
                          to={`/notices/${encodeURIComponent(item.noticeId)}`}
                          target="_blank"
                          rel="noopener noreferrer"
                          className="px-2.5 py-1.5 rounded-xl bg-white/5 hover:bg-white/15 text-slate-200 flex items-center gap-1"
                        >
                          <ExternalLink size={12} /> Public
                        </Link>
                      )}

                      <button
                        type="button"
                        onClick={() => void handleDuplicateNotice(item)}
                        className="px-2.5 py-1.5 rounded-xl bg-white/5 hover:bg-white/15 text-slate-200 flex items-center gap-1 cursor-pointer"
                        title="Duplicate as new draft"
                      >
                        <Copy size={12} /> Duplicate
                      </button>

                      {itemVersionsCount > 0 && (
                        <button
                          type="button"
                          onClick={() => setHistoryNoticeId(item.id)}
                          className="px-2.5 py-1.5 rounded-xl bg-white/5 hover:bg-white/15 text-slate-200 flex items-center gap-1 cursor-pointer tabular-nums"
                        >
                          <History size={12} /> v({itemVersionsCount})
                        </button>
                      )}

                      {isPublisher && item.status === "Published" && (
                        <button
                          type="button"
                          onClick={async () => {
                            try {
                              await archiveStudioNotice(item.id);
                              await loadOverview(true);
                              onNotify(`Archived ${item.noticeId}.`, "success");
                            } catch (err: any) {
                              onNotify(err?.message || "Failed to archive.", "error");
                            }
                          }}
                          className="px-2.5 py-1.5 rounded-xl bg-cyan-500/15 hover:bg-cyan-500/25 text-cyan-200 font-semibold flex items-center gap-1 cursor-pointer"
                        >
                          <Archive size={12} /> Archive
                        </button>
                      )}

                      {isSuperAdmin && item.status === "Archived" && (
                        <button
                          type="button"
                          onClick={async () => {
                            try {
                              await restoreStudioNotice(item.id, "Published");
                              await loadOverview(true);
                              onNotify(`Restored ${item.noticeId} to Published.`, "success");
                            } catch (err: any) {
                              onNotify(err?.message || "Failed to restore.", "error");
                            }
                          }}
                          className="px-2.5 py-1.5 rounded-xl bg-emerald-500/15 hover:bg-emerald-500/25 text-emerald-200 font-semibold flex items-center gap-1 cursor-pointer"
                        >
                          <RotateCcw size={12} /> Restore
                        </button>
                      )}

                      {isSuperAdmin && (
                        confirmDeleteNoticeId === item.id ? (
                          <span className="inline-flex items-center gap-1">
                            <button
                              type="button"
                              onClick={async () => {
                                try {
                                  await deleteStudioNotice(item.id);
                                  setConfirmDeleteNoticeId(null);
                                  await loadOverview(true);
                                  onNotify(`Deleted notice ${item.noticeId}.`, "success");
                                } catch (err: any) {
                                  onNotify(err?.message || "Delete failed.", "error");
                                }
                              }}
                              className="px-2.5 py-1.5 rounded-xl bg-rose-600 text-white font-bold cursor-pointer"
                            >
                              Confirm Delete
                            </button>
                            <button
                              type="button"
                              onClick={() => setConfirmDeleteNoticeId(null)}
                              className="p-1 text-slate-400 cursor-pointer"
                            >
                              <X size={14} />
                            </button>
                          </span>
                        ) : (
                          <button
                            type="button"
                            onClick={() => setConfirmDeleteNoticeId(item.id)}
                            className="p-1.5 rounded-xl bg-rose-500/15 hover:bg-rose-600 text-rose-300 hover:text-white cursor-pointer"
                            title="Delete notice permanently"
                          >
                            <Trash2 size={13} />
                          </button>
                        )
                      )}
                    </div>
                  </div>
                );
              })}
            </div>
          )}
        </div>
      )}

      {/* VIEW C: TEMPLATES */}
      {subModule === "templates" && (
        <NoticeTemplatesView
          templates={templates}
          isSuperAdmin={isSuperAdmin}
          onUseTemplate={(tpl) => void handleUseTemplate(tpl)}
          onDeleteTemplate={async (id) => {
            try {
              await deleteCustomNoticeTemplate(id);
              await loadOverview(true);
              onNotify("Template deleted.", "success");
            } catch (err: any) {
              onNotify(err?.message || "Failed to delete template.", "error");
            }
          }}
        />
      )}

      {/* VIEW D: OFFICIAL PAD SETTINGS */}
      {subModule === "settings" && settings && (
        <NoticeSettingsView
          settings={settings}
          isSuperAdmin={isSuperAdmin}
          onSaveSettings={async (next) => {
            try {
              const saved = await saveNoticePadSettings(next);
              setSettings(saved);
              setDraft((prev) => ({ ...prev, padSnapshot: saved }));
              onNotify("Updated Official Pad branding and Notice Settings.", "success");
            } catch (err: any) {
              onNotify(err?.message || "Failed to save settings.", "error");
            }
          }}
        />
      )}

      {/* MODAL: Publish Confirmation */}
      {showPublishConfirm && (
        <div className="fixed inset-0 z-[100] flex items-center justify-center p-4 bg-black/70 backdrop-blur-xs">
          <div className="w-full max-w-md bg-[#061830] border border-[#C5A059]/40 rounded-2xl p-6 space-y-4 shadow-2xl">
            <h3 className="text-base font-extrabold text-white">Publish Official Notice &amp; Store PDF</h3>
            <p className="text-xs text-slate-300 leading-relaxed">
              This will generate a permanent high-DPI multi-page PDF of{" "}
              <span className="font-mono text-[#C5A059] font-bold">{draft.noticeId}</span>, upload it to persistent storage, record version{" "}
              <span className="font-mono font-bold">v{draft.currentVersion}</span>, and make the notice available on the public Notice Board.
            </p>
            <div>
              <label className="block text-xs font-semibold text-slate-300 mb-1">
                Version Release Note (Optional)
              </label>
              <input
                type="text"
                value={publishChangeSummary}
                onChange={(e) => setPublishChangeSummary(e.target.value)}
                placeholder="e.g., Official initial release"
                className="w-full px-3 py-2 rounded-xl bg-[#020B18] border border-white/15 text-xs text-white"
              />
            </div>
            <div className="flex items-center justify-end gap-2 pt-2">
              <button
                type="button"
                onClick={() => setShowPublishConfirm(false)}
                className="px-4 py-2 rounded-xl bg-white/10 text-slate-200 text-xs font-semibold cursor-pointer"
              >
                Cancel
              </button>
              <button
                type="button"
                disabled={publishing}
                onClick={() => void handlePublishWithPdf()}
                className="px-5 py-2 rounded-xl bg-emerald-600 hover:bg-emerald-500 text-white text-xs font-extrabold flex items-center gap-1.5 cursor-pointer disabled:opacity-50"
              >
                {publishing ? <Loader2 size={14} className="animate-spin" /> : <CheckCircle2 size={14} />}
                {publishing ? "Generating & Publishing..." : "Confirm Publish"}
              </button>
            </div>
          </div>
        </div>
      )}

      {/* MODAL: Save Custom Template */}
      {showSaveTemplateModal && (
        <div className="fixed inset-0 z-[100] flex items-center justify-center p-4 bg-black/70 backdrop-blur-xs">
          <form
            onSubmit={handleSaveAsTemplate}
            className="w-full max-w-md bg-[#061830] border border-white/15 rounded-2xl p-6 space-y-4 shadow-2xl"
          >
            <h3 className="text-base font-extrabold text-white">Save Current Notice as Template</h3>
            <div className="space-y-3 text-xs">
              <div>
                <label className="block text-slate-300 mb-1">Template Name *</label>
                <input
                  type="text"
                  required
                  value={templateNameInput}
                  onChange={(e) => setTemplateNameInput(e.target.value)}
                  className="w-full px-3 py-2 rounded-xl bg-[#020B18] border border-white/15 text-white"
                />
              </div>
              <div>
                <label className="block text-slate-300 mb-1">Description</label>
                <textarea
                  rows={2}
                  value={templateDescInput}
                  onChange={(e) => setTemplateDescInput(e.target.value)}
                  className="w-full px-3 py-2 rounded-xl bg-[#020B18] border border-white/15 text-white"
                />
              </div>
            </div>
            <div className="flex justify-end gap-2">
              <button
                type="button"
                onClick={() => setShowSaveTemplateModal(false)}
                className="px-4 py-2 rounded-xl bg-white/10 text-slate-200 text-xs font-semibold cursor-pointer"
              >
                Cancel
              </button>
              <button
                type="submit"
                className="px-4 py-2 rounded-xl bg-[#C5A059] text-[#002147] text-xs font-extrabold cursor-pointer"
              >
                Save Template
              </button>
            </div>
          </form>
        </div>
      )}

      {/* MODAL: Copy From Existing Notice */}
      {showCopyExistingModal && (
        <div className="fixed inset-0 z-[100] flex items-center justify-center p-4 bg-black/70 backdrop-blur-xs">
          <div className="w-full max-w-xl bg-[#061830] border border-white/15 rounded-2xl p-6 space-y-4 shadow-2xl max-h-[80vh] flex flex-col">
            <div className="flex items-center justify-between">
              <h3 className="text-base font-extrabold text-white">Copy Content from Existing Notice</h3>
              <button
                type="button"
                onClick={() => setShowCopyExistingModal(false)}
                className="p-1 text-slate-400 hover:text-white cursor-pointer"
              >
                <X size={18} />
              </button>
            </div>
            <div className="overflow-y-auto space-y-2 flex-1 pr-1">
              {notices.map((n) => (
                <button
                  key={n.id}
                  type="button"
                  onClick={() => void handleDuplicateNotice(n)}
                  className="w-full text-left p-3 rounded-xl bg-[#020B18] hover:bg-white/5 border border-white/10 flex items-center justify-between gap-3 cursor-pointer"
                >
                  <div className="min-w-0">
                    <p className="text-xs font-bold text-white truncate">{n.title}</p>
                    <p className="text-[11px] font-mono text-slate-400">
                      {n.noticeId} · {n.documentType} · {n.status}
                    </p>
                  </div>
                  <Copy size={14} className="text-[#C5A059] shrink-0" />
                </button>
              ))}
            </div>
          </div>
        </div>
      )}

      {/* MODAL: Version History */}
      {historyNoticeId && (
        <div className="fixed inset-0 z-[100] flex items-center justify-center p-4 bg-black/70 backdrop-blur-xs">
          <div className="w-full max-w-2xl bg-[#061830] border border-white/15 rounded-2xl p-6 space-y-4 shadow-2xl max-h-[80vh] flex flex-col">
            <div className="flex items-center justify-between">
              <h3 className="text-base font-extrabold text-white">Notice Version History</h3>
              <button
                type="button"
                onClick={() => setHistoryNoticeId(null)}
                className="p-1 text-slate-400 hover:text-white cursor-pointer"
              >
                <X size={18} />
              </button>
            </div>
            <div className="overflow-y-auto space-y-2.5 flex-1">
              {activeHistoryVersions.map((ver) => (
                <div
                  key={ver.id}
                  className="p-3.5 rounded-xl bg-[#020B18] border border-white/10 flex flex-wrap items-center justify-between gap-3 text-xs"
                >
                  <div className="space-y-0.5">
                    <div className="flex items-center gap-2">
                      <span className="font-mono font-bold text-[#C5A059]">
                        v{ver.versionNumber}
                      </span>
                      <span className="font-bold text-white">{ver.title}</span>
                    </div>
                    <p className="text-[11px] text-slate-400">
                      {ver.changeSummary} · Saved by {ver.savedByName} on{" "}
                      {new Date(ver.savedAt).toLocaleString()}
                    </p>
                  </div>
                  {ver.pdfUrl && (
                    <a
                      href={getDirectDownloadHref(ver.pdfUrl)}
                      target="_blank"
                      rel="noopener noreferrer"
                      className="px-3 py-1.5 rounded-lg bg-emerald-500/20 text-emerald-200 font-semibold flex items-center gap-1"
                    >
                      <Download size={12} /> v{ver.versionNumber} PDF
                    </a>
                  )}
                </div>
              ))}
            </div>
          </div>
        </div>
      )}

      {/* MODAL: Stored PDF Preview */}
      {pdfPreviewNotice && pdfPreviewNotice.pdfUrl && (
        <div className="fixed inset-0 z-[105] flex items-center justify-center p-4 bg-black/75 backdrop-blur-xs">
          <div className="w-full max-w-4xl h-[88vh] bg-[#061830] border border-white/15 rounded-2xl overflow-hidden flex flex-col shadow-2xl">
            <div className="px-5 py-3.5 bg-[#031024] border-b border-white/10 flex items-center justify-between gap-3">
              <div className="min-w-0">
                <p className="text-[11px] font-mono text-[#C5A059] truncate">
                  {pdfPreviewNotice.noticeId} · {pdfPreviewNotice.memoNumber}
                </p>
                <h4 className="text-sm font-bold text-white truncate">
                  {pdfPreviewNotice.title}
                </h4>
              </div>
              <div className="flex items-center gap-2 shrink-0">
                <a
                  href={getDirectDownloadHref(pdfPreviewNotice.pdfUrl)}
                  download={pdfPreviewNotice.pdfFileName || `${pdfPreviewNotice.noticeId}.pdf`}
                  className="px-3 py-1.5 rounded-xl bg-[#C5A059] text-[#002147] text-xs font-extrabold flex items-center gap-1"
                >
                  <Download size={13} /> Download Original PDF
                </a>
                <button
                  type="button"
                  onClick={() => setPdfPreviewNotice(null)}
                  className="p-1.5 rounded-lg bg-white/10 text-white hover:bg-white/20 cursor-pointer"
                >
                  <X size={16} />
                </button>
              </div>
            </div>
            <iframe
              src={pdfPreviewNotice.pdfUrl}
              title={`PDF Preview ${pdfPreviewNotice.noticeId}`}
              className="w-full flex-1 bg-white"
            />
          </div>
        </div>
      )}
    </div>
  );
}
