import type express from "express";
import fs from "fs";
import path from "path";
import crypto from "crypto";
import {
  BUILT_IN_NOTICE_TEMPLATES,
  DEFAULT_NOTICE_DOC_SETTINGS,
  DEFAULT_NOTICE_SETTINGS,
  getDocumentTypeCode,
  getDocumentTypeDefaultCategory,
} from "../lib/noticeDefaults";
import { extractPlainTextFromHtml, sanitizeNoticeHtml } from "../lib/noticeHtmlSanitizer";
import type {
  NoticeAttachment,
  NoticeCategory,
  NoticeDocumentSettings,
  NoticeDocumentType,
  NoticeSectionTab,
  NoticeSettingsConfig,
  NoticeStatus,
  NoticeStudioStats,
  NoticeTableBlock,
  NoticeTemplateRecord,
  NoticeVersionRecord,
  StudioNoticeRecord,
} from "../types/noticeStudio";
import type { BnccEmailService } from "./emailService";

const FORBIDDEN_KEYS = new Set(["__proto__", "constructor", "prototype"]);
const VALID_STATUSES = new Set<NoticeStatus>([
  "Draft",
  "Pending Approval",
  "Published",
  "Archived",
]);
const ALLOWED_ATTACHMENT_EXTS = new Set([
  ".pdf",
  ".jpg",
  ".jpeg",
  ".png",
  ".webp",
  ".docx",
  ".xlsx",
]);

interface NoticeStudioStore {
  notices: StudioNoticeRecord[];
  versions: NoticeVersionRecord[];
  templates: NoticeTemplateRecord[];
  settings: NoticeSettingsConfig;
  memoCounters: Record<string, number>;
}

export interface RegisterNoticeStudioRoutesParams {
  app: express.Express;
  dataRootDir: string;
  mediaRootDir: string;
  requireAuth: (allowedRoles?: string[]) => express.RequestHandler;
  resolveRequestSession: (req: express.Request) => Promise<any>;
  rateLimit: (windowMs: number, maxRequests: number) => express.RequestHandler;
  verifySameOriginMutation: (req: express.Request) => boolean;
  safeCleanText: (input: unknown, maxLen?: number) => string;
  fullAdminRoles: string[];
  makeCadetSystemAuditEntry?: (params: any) => any;
  readCadetSystemStore?: () => any;
  writeCadetSystemStore?: (store: any) => void;
  emailService?: BnccEmailService;
}

function hasUnsafeKeys(obj: unknown, depth = 0): boolean {
  if (!obj || typeof obj !== "object" || depth > 12) return false;
  if (Array.isArray(obj)) return obj.some((item) => hasUnsafeKeys(item, depth + 1));
  for (const key of Object.keys(obj as Record<string, unknown>)) {
    if (FORBIDDEN_KEYS.has(key)) return true;
    const val = (obj as Record<string, unknown>)[key];
    if (val && typeof val === "object" && hasUnsafeKeys(val, depth + 1)) return true;
  }
  return false;
}

function isValidEntityId(id: string): boolean {
  return Boolean(id) && id.length <= 128 && /^[a-zA-Z0-9_.:-]+$/.test(id);
}

function sanitizeFileName(name: string): string {
  const base = path.basename(String(name || "document")).replace(/[^a-zA-Z0-9._-]/g, "_");
  return base.slice(0, 120) || "file.bin";
}

function atomicWriteJson(filePath: string, payload: unknown): void {
  const dir = path.dirname(filePath);
  fs.mkdirSync(dir, { recursive: true });
  const tmp = `${filePath}.tmp-${process.pid}-${Date.now()}-${crypto.randomBytes(3).toString("hex")}`;
  fs.writeFileSync(tmp, JSON.stringify(payload, null, 2), "utf8");
  fs.renameSync(tmp, filePath);
}

function sanitizeImageOrLogoUrl(raw: unknown, fallback = ""): string {
  const val = String(raw ?? "").trim();
  if (!val || val.length > 500000) return fallback;
  if (
    val.startsWith("data:image/") ||
    val.startsWith("/assets/") ||
    val.startsWith("/api/media/") ||
    val.startsWith("/api/notices/files/") ||
    /^https?:\/\//i.test(val)
  ) {
    return val;
  }
  return fallback;
}

function sanitizeTableBlock(
  raw: any,
  safeCleanText: (v: unknown, m?: number) => string
): NoticeTableBlock {
  const columns = Array.isArray(raw?.columns)
    ? raw.columns.slice(0, 16).map((c: any, idx: number) => ({
        id: safeCleanText(c?.id || `col_${idx}`, 64) || `col_${idx}`,
        label: safeCleanText(c?.label || `Column ${idx + 1}`, 100) || `Column ${idx + 1}`,
        widthPercent:
          typeof c?.widthPercent === "number" && c.widthPercent >= 4 && c.widthPercent <= 100
            ? c.widthPercent
            : 20,
        align: c?.align === "center" || c?.align === "right" ? c.align : "left",
        isAutoSerial: Boolean(c?.isAutoSerial),
      }))
    : [
        { id: "c1", label: "ক্রমিক", widthPercent: 15, align: "center" as const, isAutoSerial: true },
        { id: "c2", label: "বিবরণ", widthPercent: 85, align: "left" as const },
      ];

  const rows = Array.isArray(raw?.rows)
    ? raw.rows.slice(0, 400).map((row: any, rIdx: number) =>
        columns.map((_, cIdx) => {
          const cell = Array.isArray(row) ? row[cIdx] : null;
          return {
            id: safeCleanText(cell?.id || `cell_${rIdx}_${cIdx}`, 64) || `cell_${rIdx}_${cIdx}`,
            text: String(cell?.text ?? "").slice(0, 1000),
            align:
              cell?.align === "center" || cell?.align === "right" || cell?.align === "left"
                ? cell.align
                : undefined,
            bgColor:
              typeof cell?.bgColor === "string" && /^#[0-9a-fA-F]{3,8}$/.test(cell.bgColor)
                ? cell.bgColor
                : undefined,
            textColor:
              typeof cell?.textColor === "string" && /^#[0-9a-fA-F]{3,8}$/.test(cell.textColor)
                ? cell.textColor
                : undefined,
            bold: typeof cell?.bold === "boolean" ? cell.bold : undefined,
            colSpan:
              typeof cell?.colSpan === "number" && cell.colSpan >= 1 && cell.colSpan <= 16
                ? Math.floor(cell.colSpan)
                : undefined,
            rowSpan:
              typeof cell?.rowSpan === "number" && cell.rowSpan >= 1 && cell.rowSpan <= 40
                ? Math.floor(cell.rowSpan)
                : undefined,
            hidden: typeof cell?.hidden === "boolean" ? cell.hidden : undefined,
          };
        })
      )
    : [];

  return {
    id: safeCleanText(raw?.id || `tbl_${Date.now()}`, 80) || `tbl_${Date.now()}`,
    title: safeCleanText(raw?.title || "", 160) || undefined,
    columns,
    rows,
    borderStyle:
      raw?.borderStyle === "minimal" || raw?.borderStyle === "none" ? raw.borderStyle : "solid",
    borderColor:
      typeof raw?.borderColor === "string" && /^#[0-9a-fA-F]{3,8}$/.test(raw.borderColor)
        ? raw.borderColor
        : "#1e293b",
    headerBgColor:
      typeof raw?.headerBgColor === "string" && /^#[0-9a-fA-F]{3,8}$/.test(raw.headerBgColor)
        ? raw.headerBgColor
        : "#002147",
    headerTextColor:
      typeof raw?.headerTextColor === "string" && /^#[0-9a-fA-F]{3,8}$/.test(raw.headerTextColor)
        ? raw.headerTextColor
        : "#ffffff",
    cellPaddingPx:
      typeof raw?.cellPaddingPx === "number" && raw.cellPaddingPx >= 2 && raw.cellPaddingPx <= 20
        ? raw.cellPaddingPx
        : 6,
    rowMinHeightPx:
      typeof raw?.rowMinHeightPx === "number" && raw.rowMinHeightPx >= 18 && raw.rowMinHeightPx <= 120
        ? raw.rowMinHeightPx
        : 28,
    autoSerialBengali: typeof raw?.autoSerialBengali === "boolean" ? raw.autoSerialBengali : true,
    repeatHeaderOnPageBreak:
      typeof raw?.repeatHeaderOnPageBreak === "boolean" ? raw.repeatHeaderOnPageBreak : true,
  };
}

function sanitizeSections(
  rawSections: unknown,
  safeCleanText: (v: unknown, m?: number) => string
): NoticeSectionTab[] {
  if (!Array.isArray(rawSections) || rawSections.length === 0) {
    return [
      {
        id: `sec_${Date.now()}`,
        title: "Main Notice",
        includeInPdf: true,
        order: 0,
        bodyHtml: "<p></p>",
        tables: [],
      },
    ];
  }
  return rawSections.slice(0, 20).map((sec: any, idx: number) => ({
    id: safeCleanText(sec?.id || `sec_${idx}`, 80) || `sec_${idx}`,
    title: safeCleanText(sec?.title || `Section ${idx + 1}`, 140) || `Section ${idx + 1}`,
    includeInPdf: typeof sec?.includeInPdf === "boolean" ? sec.includeInPdf : true,
    order: typeof sec?.order === "number" ? sec.order : idx,
    bodyHtml: sanitizeNoticeHtml(sec?.bodyHtml || ""),
    tables: Array.isArray(sec?.tables)
      ? sec.tables.slice(0, 12).map((t: any) => sanitizeTableBlock(t, safeCleanText))
      : [],
    pageBreakBefore: Boolean(sec?.pageBreakBefore),
    pageBreakAfter: Boolean(sec?.pageBreakAfter),
  }));
}

function sanitizeDocSettings(raw: any): NoticeDocumentSettings {
  const s = raw && typeof raw === "object" ? raw : {};
  return {
    pageSize: s.pageSize === "Legal" || s.pageSize === "Letter" ? s.pageSize : "A4",
    orientation: s.orientation === "Landscape" ? "Landscape" : "Portrait",
    marginTopMm:
      typeof s.marginTopMm === "number" && s.marginTopMm >= 5 && s.marginTopMm <= 40
        ? s.marginTopMm
        : DEFAULT_NOTICE_DOC_SETTINGS.marginTopMm,
    marginBottomMm:
      typeof s.marginBottomMm === "number" && s.marginBottomMm >= 5 && s.marginBottomMm <= 40
        ? s.marginBottomMm
        : DEFAULT_NOTICE_DOC_SETTINGS.marginBottomMm,
    marginLeftMm:
      typeof s.marginLeftMm === "number" && s.marginLeftMm >= 5 && s.marginLeftMm <= 40
        ? s.marginLeftMm
        : DEFAULT_NOTICE_DOC_SETTINGS.marginLeftMm,
    marginRightMm:
      typeof s.marginRightMm === "number" && s.marginRightMm >= 5 && s.marginRightMm <= 40
        ? s.marginRightMm
        : DEFAULT_NOTICE_DOC_SETTINGS.marginRightMm,
    fontFamily:
      s.fontFamily === "Noto Sans Bengali" ||
      s.fontFamily === "Plus Jakarta Sans" ||
      s.fontFamily === "Georgia"
        ? s.fontFamily
        : "Hind Siliguri",
    fontSizePx:
      typeof s.fontSizePx === "number" && s.fontSizePx >= 10 && s.fontSizePx <= 24
        ? s.fontSizePx
        : DEFAULT_NOTICE_DOC_SETTINGS.fontSizePx,
    lineHeight:
      typeof s.lineHeight === "number" && s.lineHeight >= 1.1 && s.lineHeight <= 2.6
        ? s.lineHeight
        : DEFAULT_NOTICE_DOC_SETTINGS.lineHeight,
    paragraphSpacingPx:
      typeof s.paragraphSpacingPx === "number" &&
      s.paragraphSpacingPx >= 0 &&
      s.paragraphSpacingPx <= 32
        ? s.paragraphSpacingPx
        : DEFAULT_NOTICE_DOC_SETTINGS.paragraphSpacingPx,
    showHeader: typeof s.showHeader === "boolean" ? s.showHeader : true,
    showFooter: typeof s.showFooter === "boolean" ? s.showFooter : true,
    showWatermark: typeof s.showWatermark === "boolean" ? s.showWatermark : true,
    watermarkOpacity:
      typeof s.watermarkOpacity === "number" && s.watermarkOpacity >= 0 && s.watermarkOpacity <= 0.35
        ? s.watermarkOpacity
        : DEFAULT_NOTICE_DOC_SETTINGS.watermarkOpacity,
    showSignature: typeof s.showSignature === "boolean" ? s.showSignature : true,
    showPageNumbers: typeof s.showPageNumbers === "boolean" ? s.showPageNumbers : true,
    useBengaliNumerals:
      typeof s.useBengaliNumerals === "boolean" ? s.useBengaliNumerals : true,
  };
}

function decodeBase64Payload(
  rawInput: unknown,
  allowedPrefixRe: RegExp,
  maxBytes: number
): Buffer | null {
  const raw = String(rawInput ?? "").trim();
  if (!raw) return null;
  let b64 = raw;
  const commaIdx = raw.indexOf(",");
  if (raw.startsWith("data:") && commaIdx > -1) {
    const meta = raw.slice(0, commaIdx);
    if (!allowedPrefixRe.test(meta)) return null;
    b64 = raw.slice(commaIdx + 1);
  }
  try {
    const buf = Buffer.from(b64, "base64");
    if (!buf || buf.length < 8 || buf.length > maxBytes) return null;
    return buf;
  } catch {
    return null;
  }
}

export function isNoticePubliclyVisibleNow(notice: StudioNoticeRecord, nowMs = Date.now()): boolean {
  if (!notice || !notice.publicVisibility) return false;
  if (notice.status === "Archived") return true;
  if (notice.status !== "Published") return false;
  if (notice.scheduledPublishAt) {
    const schedMs = Date.parse(notice.scheduledPublishAt);
    if (!Number.isNaN(schedMs) && schedMs > nowMs) return false;
  }
  return true;
}

export function registerNoticeStudioRoutes(params: RegisterNoticeStudioRoutesParams) {
  const {
    app,
    dataRootDir,
    mediaRootDir,
    requireAuth,
    resolveRequestSession,
    rateLimit,
    verifySameOriginMutation,
    safeCleanText,
    fullAdminRoles,
    makeCadetSystemAuditEntry,
    readCadetSystemStore,
    writeCadetSystemStore,
    emailService,
  } = params;

  const STORE_FILE = path.join(dataRootDir, "notice-studio.json");
  const NOTICES_MEDIA_DIR = path.resolve(mediaRootDir, "notices");
  const STAFF_ROLES = [...fullAdminRoles];
  const PUBLISH_ROLES = ["super_admin", "admin"];
  const SUPER_ADMIN_ONLY = ["super_admin"];

  function readStore(): NoticeStudioStore {
    try {
      if (fs.existsSync(STORE_FILE)) {
        const parsed = JSON.parse(fs.readFileSync(STORE_FILE, "utf8"));
        if (parsed && typeof parsed === "object") {
          return {
            notices: Array.isArray(parsed.notices) ? parsed.notices : [],
            versions: Array.isArray(parsed.versions) ? parsed.versions : [],
            templates: Array.isArray(parsed.templates) ? parsed.templates : [],
            settings: { ...DEFAULT_NOTICE_SETTINGS, ...(parsed.settings || {}) },
            memoCounters:
              parsed.memoCounters && typeof parsed.memoCounters === "object"
                ? parsed.memoCounters
                : {},
          };
        }
      }
    } catch {
      // Fallback below
    }
    return {
      notices: [],
      versions: [],
      templates: [],
      settings: { ...DEFAULT_NOTICE_SETTINGS },
      memoCounters: {},
    };
  }

  function writeStore(store: NoticeStudioStore): void {
    atomicWriteJson(STORE_FILE, store);
  }

  function resolveConfinedNoticeFilePath(noticeId: string, subPath: string): string | null {
    if (!isValidEntityId(noticeId)) return null;
    const noticeDir = path.resolve(NOTICES_MEDIA_DIR, noticeId);
    if (!noticeDir.startsWith(NOTICES_MEDIA_DIR + path.sep)) return null;
    const target = path.resolve(noticeDir, subPath);
    if (!target.startsWith(noticeDir + path.sep)) return null;
    return target;
  }

  function appendAudit(actor: any, action: string, targetId: string, details: string) {
    if (!makeCadetSystemAuditEntry || !readCadetSystemStore || !writeCadetSystemStore) return;
    try {
      const sysStore = readCadetSystemStore();
      sysStore.auditLogs = Array.isArray(sysStore.auditLogs) ? sysStore.auditLogs : [];
      sysStore.auditLogs.unshift(
        makeCadetSystemAuditEntry({
          actor,
          action,
          targetUserId: targetId,
          details,
        })
      );
      writeCadetSystemStore(sysStore);
    } catch {
      // Non-blocking audit log
    }
  }

  function canModeratorAccessNotice(actor: any, notice: StudioNoticeRecord): boolean {
    if (PUBLISH_ROLES.includes(actor?.role)) return true;
    if (isNoticePubliclyVisibleNow(notice)) return true;
    const uid = actor?.uid || actor?.id;
    return Boolean(uid && (notice.createdByUid === uid || notice.assignedModeratorUid === uid));
  }

  function computeStats(notices: StudioNoticeRecord[]): NoticeStudioStats {
    return {
      totalNotices: notices.length,
      draftCount: notices.filter((n) => n.status === "Draft").length,
      pendingApprovalCount: notices.filter((n) => n.status === "Pending Approval").length,
      publishedCount: notices.filter((n) => n.status === "Published").length,
      archivedCount: notices.filter((n) => n.status === "Archived").length,
      totalPdfsStored: notices.filter((n) => Boolean(n.pdfUrl)).length,
      totalDownloads: notices.reduce((sum, n) => sum + (Number(n.downloadCount) || 0), 0),
    };
  }

  function reserveUniqueNoticeIds(store: NoticeStudioStore, docType: NoticeDocumentType) {
    const code = getDocumentTypeCode(docType);
    const year = new Date().getFullYear();
    const key = `${code}-${year}`;
    let seq = Number(store.memoCounters[key] || 0);
    let noticeId = "";
    let memoNumber = "";
    const prefixBase = (store.settings.memoPrefixBase || "CBCC/BNCC").trim();
    do {
      seq += 1;
      const padded = String(seq).padStart(4, "0");
      noticeId = `${code}-${year}-${padded}`;
      memoNumber = `${prefixBase}/${code}/${year}/${padded}`;
    } while (
      store.notices.some(
        (n) =>
          n.noticeId.toUpperCase() === noticeId.toUpperCase() ||
          n.id.toUpperCase() === noticeId.toUpperCase() ||
          n.memoNumber.toUpperCase() === memoNumber.toUpperCase()
      )
    );
    store.memoCounters[key] = seq;
    store.settings.memoSequences = { ...(store.settings.memoSequences || {}), [key]: seq };
    return { noticeId, memoNumber, sequence: seq };
  }

  // PUBLIC: List published & archived notices
  app.get("/api/notices/public", rateLimit(5 * 60 * 1000, 180), (_req, res) => {
    const store = readStore();
    const now = Date.now();
    const visible = store.notices
      .filter((n) => isNoticePubliclyVisibleNow(n, now))
      .sort((a, b) => (b.publishDate || b.publishedAt || b.updatedAt).localeCompare(a.publishDate || a.publishedAt || a.updatedAt));
    return res.json({
      notices: visible,
      padBranding: {
        organizationLine1: store.settings.organizationLine1,
        organizationLine2: store.settings.organizationLine2,
        organizationLine3: store.settings.organizationLine3,
        organizationLine4: store.settings.organizationLine4,
        contactEmailLine: store.settings.contactEmailLine,
        footerMotto: store.settings.footerMotto,
        collegeLogoUrl: store.settings.collegeLogoUrl,
        bnccLogoUrl: store.settings.bnccLogoUrl,
        watermarkUrl: store.settings.watermarkUrl,
        watermarkOpacity: store.settings.watermarkOpacity,
        signatureUrl: store.settings.signatureUrl,
        signatoryPrefix: store.settings.signatoryPrefix,
        signatoryName: store.settings.signatoryName,
        signatoryDesignation: store.settings.signatoryDesignation,
        signatoryUnit: store.settings.signatoryUnit,
        signatoryCollege: store.settings.signatoryCollege,
      },
    });
  });

  // PUBLIC: Get single public notice details by id or noticeId
  app.get("/api/notices/public/:noticeId", rateLimit(5 * 60 * 1000, 180), (req, res) => {
    const q = safeCleanText(req.params.noticeId, 128).trim();
    if (!q) return res.status(400).json({ error: "Notice ID is required" });
    const store = readStore();
    const notice = store.notices.find(
      (n) =>
        n.id === q ||
        n.noticeId.toUpperCase() === q.toUpperCase() ||
        n.memoNumber.toUpperCase() === q.toUpperCase()
    );
    if (!notice || !isNoticePubliclyVisibleNow(notice)) {
      return res.status(404).json({ error: "Published notice not found" });
    }
    notice.viewCount = (Number(notice.viewCount) || 0) + 1;
    writeStore(store);
    return res.json({
      notice,
      padBranding: notice.padSnapshot || {
        organizationLine1: store.settings.organizationLine1,
        organizationLine2: store.settings.organizationLine2,
        organizationLine3: store.settings.organizationLine3,
        organizationLine4: store.settings.organizationLine4,
        contactEmailLine: store.settings.contactEmailLine,
        footerMotto: store.settings.footerMotto,
        collegeLogoUrl: store.settings.collegeLogoUrl,
        bnccLogoUrl: store.settings.bnccLogoUrl,
        watermarkUrl: store.settings.watermarkUrl,
        watermarkOpacity: store.settings.watermarkOpacity,
        signatureUrl: store.settings.signatureUrl,
        signatoryPrefix: store.settings.signatoryPrefix,
        signatoryName: store.settings.signatoryName,
        signatoryDesignation: store.settings.signatoryDesignation,
        signatoryUnit: store.settings.signatoryUnit,
        signatoryCollege: store.settings.signatoryCollege,
      },
    });
  });

  // PUBLIC / STAFF-SCOPED: Serve permanently stored PDF or attachment without regenerating
  app.get("/api/notices/files/:noticeId/:fileName", async (req, res) => {
    const noticeId = safeCleanText(req.params.noticeId, 128);
    const fileName = sanitizeFileName(req.params.fileName);
    if (!isValidEntityId(noticeId) || !fileName) {
      return res.status(400).json({ error: "Invalid file request" });
    }
    const store = readStore();
    const notice = store.notices.find((n) => n.id === noticeId || n.noticeId === noticeId);
    const isPublic = notice ? isNoticePubliclyVisibleNow(notice) : false;
    if (!isPublic) {
      const actor = await resolveRequestSession(req);
      if (!actor || !STAFF_ROLES.includes(actor.role)) {
        return res.status(403).json({ error: "Unauthorized to access unpublished notice file" });
      }
      if (notice && !canModeratorAccessNotice(actor, notice)) {
        return res.status(403).json({ error: "Forbidden" });
      }
    }

    const pdfPath = resolveConfinedNoticeFilePath(noticeId, fileName);
    const attPath = resolveConfinedNoticeFilePath(noticeId, path.join("attachments", fileName));
    const resolvedPath =
      pdfPath && fs.existsSync(pdfPath)
        ? pdfPath
        : attPath && fs.existsSync(attPath)
        ? attPath
        : null;

    if (!resolvedPath) {
      return res.status(404).json({ error: "Stored file not found" });
    }

    const ext = path.extname(fileName).toLowerCase();
    const mimeByExt: Record<string, string> = {
      ".pdf": "application/pdf",
      ".jpg": "image/jpeg",
      ".jpeg": "image/jpeg",
      ".png": "image/png",
      ".webp": "image/webp",
      ".docx": "application/vnd.openxmlformats-officedocument.wordprocessingml.document",
      ".xlsx": "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet",
    };
    const contentType = mimeByExt[ext] || "application/octet-stream";
    const download = req.query.download === "1";

    if (notice && ext === ".pdf" && download) {
      notice.downloadCount = (Number(notice.downloadCount) || 0) + 1;
      writeStore(store);
    }

    res.setHeader("Content-Type", contentType);
    res.setHeader(
      "Content-Disposition",
      `${download ? "attachment" : "inline"}; filename="${fileName}"`
    );
    res.setHeader("Cache-Control", isPublic ? "public, max-age=300" : "private, no-store");
    return fs.createReadStream(resolvedPath).pipe(res);
  });

  // STAFF: Admin Overview (notices filtered by RBAC, templates, stats, and settings if admin+)
  app.get("/api/admin/notices/overview", requireAuth(STAFF_ROLES), (req, res) => {
    const actor = (req as any).serverUser;
    const store = readStore();
    const visibleNotices = store.notices
      .filter((n) => canModeratorAccessNotice(actor, n))
      .sort((a, b) => (b.updatedAt || b.createdAt).localeCompare(a.updatedAt || a.createdAt));
    const versions = store.versions.filter((v) =>
      visibleNotices.some((n) => n.id === v.noticeId || n.noticeId === v.noticeId)
    );
    const allTemplates = [
      ...BUILT_IN_NOTICE_TEMPLATES,
      ...store.templates.filter((t) => !t.isBuiltIn),
    ];
    return res.json({
      notices: visibleNotices,
      versions,
      templates: allTemplates,
      stats: computeStats(visibleNotices),
      settings: PUBLISH_ROLES.includes(actor?.role) ? store.settings : undefined,
      padHeaderDefaults: {
        organizationLine1: store.settings.organizationLine1,
        organizationLine2: store.settings.organizationLine2,
        organizationLine3: store.settings.organizationLine3,
        organizationLine4: store.settings.organizationLine4,
        contactEmailLine: store.settings.contactEmailLine,
        footerMotto: store.settings.footerMotto,
        collegeLogoUrl: store.settings.collegeLogoUrl,
        bnccLogoUrl: store.settings.bnccLogoUrl,
        watermarkUrl: store.settings.watermarkUrl,
        watermarkOpacity: store.settings.watermarkOpacity,
        signatureUrl: store.settings.signatureUrl,
        signatoryPrefix: store.settings.signatoryPrefix,
        signatoryName: store.settings.signatoryName,
        signatoryDesignation: store.settings.signatoryDesignation,
        signatoryUnit: store.settings.signatoryUnit,
        signatoryCollege: store.settings.signatoryCollege,
        defaultAuthority: store.settings.defaultAuthority,
      },
    });
  });

  // STAFF: Atomically Reserve Next Unique Notice ID & Memo Number
  app.post(
    "/api/admin/notices/reserve-id",
    rateLimit(5 * 60 * 1000, 120),
    requireAuth(STAFF_ROLES),
    (req, res) => {
      if (!verifySameOriginMutation(req)) {
        return res.status(403).json({ error: "Cross-origin request rejected" });
      }
      const docType = (safeCleanText(req.body?.documentType || "BNCC Official Pad", 80) ||
        "BNCC Official Pad") as NoticeDocumentType;
      const store = readStore();
      const reserved = reserveUniqueNoticeIds(store, docType);
      writeStore(store);
      return res.json({ success: true, ...reserved });
    }
  );

  // STAFF: Create or Save Draft / Pending Approval Notice
  app.post(
    "/api/admin/notices",
    rateLimit(5 * 60 * 1000, 120),
    requireAuth(STAFF_ROLES),
    (req, res) => {
      if (!verifySameOriginMutation(req)) {
        return res.status(403).json({ error: "Cross-origin request rejected" });
      }
      if (hasUnsafeKeys(req.body)) {
        return res.status(400).json({ error: "Invalid request payload" });
      }
      const actor = (req as any).serverUser;
      const isPublisher = PUBLISH_ROLES.includes(actor?.role);
      const body = req.body || {};
      const store = readStore();

      const documentType = (safeCleanText(body.documentType || "BNCC Official Pad", 80) ||
        "BNCC Official Pad") as NoticeDocumentType;
      const requestedStatus: NoticeStatus = VALID_STATUSES.has(body.status)
        ? body.status
        : "Draft";
      if (!isPublisher && !["Draft", "Pending Approval"].includes(requestedStatus)) {
        return res
          .status(403)
          .json({ error: "Moderators can only create Draft or Pending Approval notices." });
      }

      const title = safeCleanText(body.title || "", 300);
      if (!title) {
        return res.status(400).json({ error: "Notice title is required" });
      }

      let noticeId = safeCleanText(body.noticeId || "", 80).toUpperCase();
      let memoNumber = safeCleanText(body.memoNumber || "", 140);
      if (!noticeId || !memoNumber) {
        const autoIds = reserveUniqueNoticeIds(store, documentType);
        if (!noticeId) noticeId = autoIds.noticeId;
        if (!memoNumber) memoNumber = autoIds.memoNumber;
      }

      const duplicate = store.notices.find(
        (n) =>
          n.noticeId.toUpperCase() === noticeId.toUpperCase() ||
          n.memoNumber.toUpperCase() === memoNumber.toUpperCase()
      );
      if (duplicate) {
        return res.status(409).json({
          error: `Duplicate Notice ID or Memo Number detected (${duplicate.noticeId} / ${duplicate.memoNumber}).`,
        });
      }

      const id = isValidEntityId(String(body.id || ""))
        ? String(body.id)
        : noticeId.replace(/[^a-zA-Z0-9_-]/g, "_");
      const nowIso = new Date().toISOString();
      const sections = sanitizeSections(body.sections, safeCleanText);
      const plainSummary = extractPlainTextFromHtml(sections[0]?.bodyHtml || "").slice(0, 320);

      const record: StudioNoticeRecord = {
        id,
        noticeId,
        memoNumber,
        documentType,
        category: (safeCleanText(body.category, 60) ||
          getDocumentTypeDefaultCategory(documentType)) as NoticeCategory,
        title,
        titleEnglish: safeCleanText(body.titleEnglish || "", 300) || undefined,
        shortDescription:
          safeCleanText(body.shortDescription || plainSummary, 1200) || plainSummary,
        noticeDate: safeCleanText(body.noticeDate || "", 64) || nowIso.slice(0, 10),
        publishDate: safeCleanText(body.publishDate || "", 64) || nowIso.slice(0, 10),
        scheduledPublishAt: safeCleanText(body.scheduledPublishAt || "", 64) || undefined,
        issuingAuthority:
          safeCleanText(body.issuingAuthority || store.settings.defaultAuthority, 200) ||
          store.settings.defaultAuthority,
        isImportant: Boolean(body.isImportant),
        status: requestedStatus,
        publicVisibility: requestedStatus === "Published" || requestedStatus === "Archived",
        currentVersion: 1,
        sections,
        docSettings: sanitizeDocSettings(body.docSettings),
        padSnapshot: {
          organizationLine1: store.settings.organizationLine1,
          organizationLine2: store.settings.organizationLine2,
          organizationLine3: store.settings.organizationLine3,
          organizationLine4: store.settings.organizationLine4,
          contactEmailLine: store.settings.contactEmailLine,
          footerMotto: store.settings.footerMotto,
          collegeLogoUrl: store.settings.collegeLogoUrl,
          bnccLogoUrl: store.settings.bnccLogoUrl,
          watermarkUrl: store.settings.watermarkUrl,
          watermarkOpacity: store.settings.watermarkOpacity,
          signatureUrl: store.settings.signatureUrl,
          signatoryPrefix: store.settings.signatoryPrefix,
          signatoryName: store.settings.signatoryName,
          signatoryDesignation: store.settings.signatoryDesignation,
          signatoryUnit: store.settings.signatoryUnit,
          signatoryCollege: store.settings.signatoryCollege,
        },
        attachments: Array.isArray(body.attachments) ? body.attachments.slice(0, 20) : [],
        assignedModeratorUid: safeCleanText(body.assignedModeratorUid || "", 128) || undefined,
        createdByUid: actor?.uid || actor?.id || "admin",
        createdByName: actor?.name || actor?.email || "Administrator",
        createdByRole: actor?.role || "admin",
        createdAt: nowIso,
        updatedAt: nowIso,
      };

      store.notices.unshift(record);
      writeStore(store);
      appendAudit(actor, "NOTICE_CREATED", record.id, `Created ${record.documentType} (${record.noticeId})`);
      return res.status(201).json({ success: true, notice: record });
    }
  );

  // STAFF: Update existing notice (tracks version snapshot when editing Published notices)
  app.patch(
    "/api/admin/notices/:id",
    rateLimit(5 * 60 * 1000, 150),
    requireAuth(STAFF_ROLES),
    (req, res) => {
      if (!verifySameOriginMutation(req)) {
        return res.status(403).json({ error: "Cross-origin request rejected" });
      }
      if (hasUnsafeKeys(req.body)) {
        return res.status(400).json({ error: "Invalid request payload" });
      }
      const actor = (req as any).serverUser;
      const isPublisher = PUBLISH_ROLES.includes(actor?.role);
      const id = safeCleanText(req.params.id, 128);
      const store = readStore();
      const idx = store.notices.findIndex((n) => n.id === id || n.noticeId === id);
      if (idx < 0) return res.status(404).json({ error: "Notice not found" });

      const existing = store.notices[idx];
      if (!isPublisher) {
        const uid = actor?.uid || actor?.id;
        if (existing.createdByUid !== uid && existing.assignedModeratorUid !== uid) {
          return res.status(403).json({ error: "Moderators can only edit assigned or own drafts." });
        }
        if (!["Draft", "Pending Approval"].includes(existing.status)) {
          return res.status(403).json({ error: "Moderators cannot modify published or archived notices." });
        }
      }

      const body = req.body || {};
      const nextStatus: NoticeStatus = VALID_STATUSES.has(body.status)
        ? body.status
        : existing.status;
      if (!isPublisher && !["Draft", "Pending Approval"].includes(nextStatus)) {
        return res.status(403).json({ error: "Moderators cannot publish or archive notices directly." });
      }

      const nextNoticeId = safeCleanText(body.noticeId ?? existing.noticeId, 80).toUpperCase();
      const nextMemo = safeCleanText(body.memoNumber ?? existing.memoNumber, 140);
      const duplicate = store.notices.find(
        (n, nIdx) =>
          nIdx !== idx &&
          (n.noticeId.toUpperCase() === nextNoticeId.toUpperCase() ||
            n.memoNumber.toUpperCase() === nextMemo.toUpperCase())
      );
      if (duplicate) {
        return res.status(409).json({
          error: `Duplicate Notice ID or Memo Number (${duplicate.noticeId} / ${duplicate.memoNumber}).`,
        });
      }

      const nowIso = new Date().toISOString();
      const nextSections =
        body.sections !== undefined
          ? sanitizeSections(body.sections, safeCleanText)
          : existing.sections;
      const nextDocSettings =
        body.docSettings !== undefined ? sanitizeDocSettings(body.docSettings) : existing.docSettings;
      const plainSummary = extractPlainTextFromHtml(nextSections[0]?.bodyHtml || "").slice(0, 320);

      let nextVersion = existing.currentVersion || 1;
      let createdVersion: NoticeVersionRecord | undefined;
      if (existing.status === "Published" && body.createNewVersion !== false) {
        const prevSnapshot: NoticeVersionRecord = {
          id: `${existing.id}_v${existing.currentVersion}`,
          noticeId: existing.id,
          versionNumber: existing.currentVersion,
          title: existing.title,
          memoNumber: existing.memoNumber,
          status: existing.status,
          changeSummary:
            safeCleanText(body.changeSummary || "Snapshot prior to update", 300) ||
            "Snapshot prior to update",
          sections: existing.sections,
          docSettings: existing.docSettings,
          pdfUrl: existing.pdfUrl,
          pdfStoragePath: existing.pdfStoragePath,
          pdfFileName: existing.pdfFileName,
          pdfSizeBytes: existing.pdfSizeBytes,
          attachments: existing.attachments || [],
          savedByUid: existing.updatedByUid || existing.createdByUid,
          savedByName: existing.updatedByName || existing.createdByName,
          savedAt: existing.updatedAt,
        };
        if (!store.versions.some((v) => v.id === prevSnapshot.id)) {
          store.versions.unshift(prevSnapshot);
        }
        nextVersion += 1;
        createdVersion = prevSnapshot;
      }

      const updated: StudioNoticeRecord = {
        ...existing,
        noticeId: nextNoticeId,
        memoNumber: nextMemo,
        documentType: (safeCleanText(body.documentType ?? existing.documentType, 80) ||
          existing.documentType) as NoticeDocumentType,
        category: (safeCleanText(body.category ?? existing.category, 60) ||
          existing.category) as NoticeCategory,
        title: safeCleanText(body.title ?? existing.title, 300) || existing.title,
        titleEnglish:
          body.titleEnglish !== undefined
            ? safeCleanText(body.titleEnglish, 300) || undefined
            : existing.titleEnglish,
        shortDescription:
          body.shortDescription !== undefined
            ? safeCleanText(body.shortDescription, 1200) || plainSummary
            : existing.shortDescription,
        noticeDate: safeCleanText(body.noticeDate ?? existing.noticeDate, 64) || existing.noticeDate,
        publishDate:
          safeCleanText(body.publishDate ?? existing.publishDate, 64) || existing.publishDate,
        scheduledPublishAt:
          body.scheduledPublishAt !== undefined
            ? safeCleanText(body.scheduledPublishAt, 64) || undefined
            : existing.scheduledPublishAt,
        issuingAuthority:
          safeCleanText(body.issuingAuthority ?? existing.issuingAuthority, 200) ||
          existing.issuingAuthority,
        isImportant:
          typeof body.isImportant === "boolean" ? body.isImportant : existing.isImportant,
        status: nextStatus,
        publicVisibility: nextStatus === "Published" || nextStatus === "Archived",
        currentVersion: nextVersion,
        sections: nextSections,
        docSettings: nextDocSettings,
        attachments: Array.isArray(body.attachments)
          ? body.attachments.slice(0, 20)
          : existing.attachments,
        assignedModeratorUid:
          body.assignedModeratorUid !== undefined
            ? safeCleanText(body.assignedModeratorUid, 128) || undefined
            : existing.assignedModeratorUid,
        updatedByUid: actor?.uid || actor?.id,
        updatedByName: actor?.name || actor?.email || "Administrator",
        updatedAt: nowIso,
      };

      store.notices[idx] = updated;
      writeStore(store);
      appendAudit(actor, "NOTICE_UPDATED", updated.id, `Updated ${updated.noticeId} (v${updated.currentVersion})`);
      return res.json({ success: true, notice: updated, archivedVersion: createdVersion });
    }
  );

  // ADMIN+: Upload Permanent PDF for a notice
  app.post(
    "/api/admin/notices/:id/upload-pdf",
    rateLimit(5 * 60 * 1000, 100),
    requireAuth(PUBLISH_ROLES),
    (req, res) => {
      if (!verifySameOriginMutation(req)) {
        return res.status(403).json({ error: "Cross-origin request rejected" });
      }
      const actor = (req as any).serverUser;
      const id = safeCleanText(req.params.id, 128);
      const store = readStore();
      const idx = store.notices.findIndex((n) => n.id === id || n.noticeId === id);
      if (idx < 0) return res.status(404).json({ error: "Notice not found" });

      const notice = store.notices[idx];
      const pdfBuffer = decodeBase64Payload(
        req.body?.pdfDataUri || req.body?.pdfBase64,
        /^data:application\/pdf/i,
        25 * 1024 * 1024
      );
      if (!pdfBuffer) {
        return res.status(400).json({ error: "Valid PDF payload is required (max 25MB)." });
      }

      const ver = Math.max(1, Number(notice.currentVersion) || 1);
      const pdfFileName = sanitizeFileName(`${notice.noticeId}_v${ver}.pdf`);
      const targetPath = resolveConfinedNoticeFilePath(notice.id, pdfFileName);
      if (!targetPath) {
        return res.status(400).json({ error: "Invalid notice path" });
      }
      fs.mkdirSync(path.dirname(targetPath), { recursive: true });
      fs.writeFileSync(targetPath, pdfBuffer);

      const serverUrl = `/api/notices/files/${encodeURIComponent(notice.id)}/${encodeURIComponent(pdfFileName)}`;
      const firebaseDownloadUrl = safeCleanText(req.body?.firebaseUrl || "", 1500) || undefined;
      notice.pdfUrl = firebaseDownloadUrl || serverUrl;
      notice.pdfStoragePath = req.body?.firebaseStoragePath
        ? safeCleanText(req.body.firebaseStoragePath, 400)
        : `notices/${notice.id}/${pdfFileName}`;
      notice.pdfStorageProvider = firebaseDownloadUrl ? "hybrid" : "server_vault";
      notice.pdfFileName = pdfFileName;
      notice.pdfSizeBytes = pdfBuffer.length;
      notice.updatedAt = new Date().toISOString();
      notice.updatedByUid = actor?.uid || actor?.id;
      notice.updatedByName = actor?.name || actor?.email || "Administrator";

      store.notices[idx] = notice;
      writeStore(store);
      appendAudit(actor, "NOTICE_PDF_STORED", notice.id, `Stored PDF ${pdfFileName} (${pdfBuffer.length} bytes)`);
      return res.json({
        success: true,
        notice,
        serverUrl,
        pdfUrl: notice.pdfUrl,
        pdfFileName,
        pdfSizeBytes: pdfBuffer.length,
      });
    }
  );

  // ADMIN+: Upload Attachment (PDF, JPG, PNG, WebP, DOCX, XLSX)
  app.post(
    "/api/admin/notices/:id/upload-attachment",
    rateLimit(5 * 60 * 1000, 100),
    requireAuth(STAFF_ROLES),
    (req, res) => {
      if (!verifySameOriginMutation(req)) {
        return res.status(403).json({ error: "Cross-origin request rejected" });
      }
      const actor = (req as any).serverUser;
      const id = safeCleanText(req.params.id, 128);
      const store = readStore();
      const idx = store.notices.findIndex((n) => n.id === id || n.noticeId === id);
      if (idx < 0) return res.status(404).json({ error: "Notice not found" });

      const notice = store.notices[idx];
      const isPublisher = PUBLISH_ROLES.includes(actor?.role);
      if (!isPublisher) {
        const uid = actor?.uid || actor?.id;
        if (notice.createdByUid !== uid && notice.assignedModeratorUid !== uid) {
          return res
            .status(403)
            .json({ error: "Moderators can only attach files to assigned or own drafts." });
        }
        if (!["Draft", "Pending Approval"].includes(notice.status)) {
          return res
            .status(403)
            .json({ error: "Moderators cannot modify published or archived notices." });
        }
      }
      const rawName = safeCleanText(req.body?.fileName || "attachment.pdf", 120);
      const ext = path.extname(rawName).toLowerCase();
      if (!ALLOWED_ATTACHMENT_EXTS.has(ext)) {
        return res.status(400).json({
          error: "Unsupported file type. Allowed: PDF, JPG, PNG, WebP, DOCX, XLSX.",
        });
      }

      const buf = decodeBase64Payload(req.body?.dataUri, /^data:/i, 15 * 1024 * 1024);
      if (!buf) {
        return res.status(400).json({ error: "Valid attachment file payload is required (max 15MB)." });
      }

      const storedName = sanitizeFileName(`${Date.now()}_${rawName}`);
      const targetPath = resolveConfinedNoticeFilePath(
        notice.id,
        path.join("attachments", storedName)
      );
      if (!targetPath) return res.status(400).json({ error: "Invalid attachment path" });

      fs.mkdirSync(path.dirname(targetPath), { recursive: true });
      fs.writeFileSync(targetPath, buf);

      const attachment: NoticeAttachment = {
        id: `att_${Date.now()}_${crypto.randomBytes(3).toString("hex")}`,
        fileName: rawName,
        mimeType: safeCleanText(req.body?.mimeType || "application/octet-stream", 120),
        sizeBytes: buf.length,
        url:
          safeCleanText(req.body?.firebaseUrl || "", 1500) ||
          `/api/notices/files/${encodeURIComponent(notice.id)}/${encodeURIComponent(storedName)}`,
        storagePath: `notices/${notice.id}/attachments/${storedName}`,
        storageProvider: req.body?.firebaseUrl ? "hybrid" : "server_vault",
        uploadedAt: new Date().toISOString(),
        uploadedBy: actor?.name || actor?.email || "Staff",
      };

      notice.attachments = [...(notice.attachments || []), attachment].slice(0, 20);
      notice.updatedAt = new Date().toISOString();
      store.notices[idx] = notice;
      writeStore(store);
      return res.status(201).json({ success: true, attachment, notice });
    }
  );

  // ADMIN+: Publish Notice + Persist PDF + Save Version Snapshot
  app.post(
    "/api/admin/notices/:id/publish",
    rateLimit(5 * 60 * 1000, 80),
    requireAuth(PUBLISH_ROLES),
    (req, res) => {
      if (!verifySameOriginMutation(req)) {
        return res.status(403).json({ error: "Cross-origin request rejected" });
      }
      const actor = (req as any).serverUser;
      const id = safeCleanText(req.params.id, 128);
      const store = readStore();
      const idx = store.notices.findIndex((n) => n.id === id || n.noticeId === id);
      if (idx < 0) return res.status(404).json({ error: "Notice not found" });

      const notice = store.notices[idx];
      const body = req.body || {};
      const nowIso = new Date().toISOString();

      let pdfUrl = safeCleanText(body.pdfUrl || "", 1500) || notice.pdfUrl;
      let pdfStoragePath = safeCleanText(body.pdfStoragePath || "", 400) || notice.pdfStoragePath;
      let pdfStorageProvider = notice.pdfStorageProvider;
      let pdfFileName = notice.pdfFileName;
      let pdfSizeBytes = notice.pdfSizeBytes;

      const pdfBuffer = decodeBase64Payload(
        body.pdfDataUri || body.pdfBase64,
        /^data:application\/pdf/i,
        25 * 1024 * 1024
      );
      if (pdfBuffer) {
        const ver = Math.max(1, Number(notice.currentVersion) || 1);
        pdfFileName = sanitizeFileName(`${notice.noticeId}_v${ver}.pdf`);
        const targetPath = resolveConfinedNoticeFilePath(notice.id, pdfFileName);
        if (targetPath) {
          fs.mkdirSync(path.dirname(targetPath), { recursive: true });
          fs.writeFileSync(targetPath, pdfBuffer);
          const serverPdfUrl = `/api/notices/files/${encodeURIComponent(notice.id)}/${encodeURIComponent(pdfFileName)}`;
          pdfUrl = safeCleanText(body.firebaseUrl || "", 1500) || serverPdfUrl;
          pdfStoragePath =
            safeCleanText(body.firebaseStoragePath || "", 400) ||
            `notices/${notice.id}/${pdfFileName}`;
          pdfStorageProvider = body.firebaseUrl ? "hybrid" : "server_vault";
          pdfSizeBytes = pdfBuffer.length;
        }
      }

      const published: StudioNoticeRecord = {
        ...notice,
        status: "Published",
        publicVisibility: true,
        publishDate:
          safeCleanText(body.publishDate || notice.publishDate, 64) || nowIso.slice(0, 10),
        scheduledPublishAt:
          body.scheduledPublishAt !== undefined
            ? safeCleanText(body.scheduledPublishAt, 64) || undefined
            : notice.scheduledPublishAt,
        publishedAt: nowIso,
        publishedByUid: actor?.uid || actor?.id,
        publishedByName: actor?.name || actor?.email || "Administrator",
        padSnapshot: {
          organizationLine1: store.settings.organizationLine1,
          organizationLine2: store.settings.organizationLine2,
          organizationLine3: store.settings.organizationLine3,
          organizationLine4: store.settings.organizationLine4,
          contactEmailLine: store.settings.contactEmailLine,
          footerMotto: store.settings.footerMotto,
          collegeLogoUrl: store.settings.collegeLogoUrl,
          bnccLogoUrl: store.settings.bnccLogoUrl,
          watermarkUrl: store.settings.watermarkUrl,
          watermarkOpacity: store.settings.watermarkOpacity,
          signatureUrl: store.settings.signatureUrl,
          signatoryPrefix: store.settings.signatoryPrefix,
          signatoryName: store.settings.signatoryName,
          signatoryDesignation: store.settings.signatoryDesignation,
          signatoryUnit: store.settings.signatoryUnit,
          signatoryCollege: store.settings.signatoryCollege,
        },
        pdfUrl,
        pdfStoragePath,
        pdfStorageProvider,
        pdfFileName,
        pdfSizeBytes,
        updatedAt: nowIso,
        updatedByUid: actor?.uid || actor?.id,
        updatedByName: actor?.name || actor?.email || "Administrator",
      };

      const versionRecord: NoticeVersionRecord = {
        id: `${published.id}_v${published.currentVersion}`,
        noticeId: published.id,
        versionNumber: published.currentVersion,
        title: published.title,
        memoNumber: published.memoNumber,
        status: "Published",
        changeSummary:
          safeCleanText(body.changeSummary || "Published official release", 300) ||
          "Published official release",
        sections: published.sections,
        docSettings: published.docSettings,
        pdfUrl: published.pdfUrl,
        pdfStoragePath: published.pdfStoragePath,
        pdfFileName: published.pdfFileName,
        pdfSizeBytes: published.pdfSizeBytes,
        attachments: published.attachments || [],
        savedByUid: actor?.uid || actor?.id || "admin",
        savedByName: actor?.name || actor?.email || "Administrator",
        savedAt: nowIso,
      };
      const vIdx = store.versions.findIndex((v) => v.id === versionRecord.id);
      if (vIdx >= 0) store.versions[vIdx] = versionRecord;
      else store.versions.unshift(versionRecord);

      store.notices[idx] = published;
      writeStore(store);
      appendAudit(actor, "NOTICE_PUBLISHED", published.id, `Published Notice ${published.noticeId} (v${published.currentVersion})`);
      if (emailService && body?.sendEmailBroadcast !== false) {
        const explicitRecipients = Array.isArray(body?.emailBroadcastRecipients)
          ? body.emailBroadcastRecipients.map(String)
          : [];
        const sysEmails: string[] = [];
        if (explicitRecipients.length === 0 && readCadetSystemStore) {
          try {
            const sysStore = readCadetSystemStore();
            for (const u of sysStore?.users || []) {
              if (u?.email && u?.accountStatus !== "Suspended") sysEmails.push(String(u.email));
            }
            for (const p of sysStore?.userProfiles || []) {
              if (p?.email) sysEmails.push(String(p.email));
            }
          } catch {
            // ignore
          }
        }
        const recipients = explicitRecipients.length > 0 ? explicitRecipients : sysEmails;
        if (recipients.length > 0) {
          void emailService
            .notifyNoticePublished({
              noticeId: published.noticeId || published.id,
              title: published.title,
              memoNumber: published.memoNumber,
              summary: published.shortDescription,
              recipientEmails: recipients,
            })
            .catch(() => {});
        }
      }
      return res.json({ success: true, notice: published, version: versionRecord });
    }
  );

  // ADMIN+: Archive Notice
  app.post(
    "/api/admin/notices/:id/archive",
    rateLimit(5 * 60 * 1000, 80),
    requireAuth(PUBLISH_ROLES),
    (req, res) => {
      if (!verifySameOriginMutation(req)) {
        return res.status(403).json({ error: "Cross-origin request rejected" });
      }
      const actor = (req as any).serverUser;
      const id = safeCleanText(req.params.id, 128);
      const store = readStore();
      const idx = store.notices.findIndex((n) => n.id === id || n.noticeId === id);
      if (idx < 0) return res.status(404).json({ error: "Notice not found" });

      const nowIso = new Date().toISOString();
      const keepPublicArchive = req.body?.publicVisibility !== false;
      const updated: StudioNoticeRecord = {
        ...store.notices[idx],
        status: "Archived",
        publicVisibility: keepPublicArchive,
        archivedAt: nowIso,
        archivedByName: actor?.name || actor?.email || "Administrator",
        updatedAt: nowIso,
      };
      store.notices[idx] = updated;
      writeStore(store);
      appendAudit(actor, "NOTICE_ARCHIVED", updated.id, `Archived Notice ${updated.noticeId}`);
      return res.json({ success: true, notice: updated });
    }
  );

  // SUPER ADMIN: Restore Notice from Archive -> Published or Draft
  app.post(
    "/api/admin/notices/:id/restore",
    rateLimit(5 * 60 * 1000, 80),
    requireAuth(SUPER_ADMIN_ONLY),
    (req, res) => {
      if (!verifySameOriginMutation(req)) {
        return res.status(403).json({ error: "Cross-origin request rejected" });
      }
      const actor = (req as any).serverUser;
      const id = safeCleanText(req.params.id, 128);
      const store = readStore();
      const idx = store.notices.findIndex((n) => n.id === id || n.noticeId === id);
      if (idx < 0) return res.status(404).json({ error: "Notice not found" });

      const targetStatus: NoticeStatus =
        req.body?.targetStatus === "Published" ? "Published" : "Draft";
      const updated: StudioNoticeRecord = {
        ...store.notices[idx],
        status: targetStatus,
        publicVisibility: targetStatus === "Published",
        updatedAt: new Date().toISOString(),
        updatedByUid: actor?.uid || actor?.id,
        updatedByName: actor?.name || actor?.email || "Super Admin",
      };
      store.notices[idx] = updated;
      writeStore(store);
      appendAudit(actor, "NOTICE_RESTORED", updated.id, `Restored Notice ${updated.noticeId} to ${targetStatus}`);
      return res.json({ success: true, notice: updated });
    }
  );

  // SUPER ADMIN: Permanently Delete Notice
  app.delete(
    "/api/admin/notices/:id",
    rateLimit(5 * 60 * 1000, 60),
    requireAuth(SUPER_ADMIN_ONLY),
    (req, res) => {
      if (!verifySameOriginMutation(req)) {
        return res.status(403).json({ error: "Cross-origin request rejected" });
      }
      const actor = (req as any).serverUser;
      const id = safeCleanText(req.params.id, 128);
      const store = readStore();
      const idx = store.notices.findIndex((n) => n.id === id || n.noticeId === id);
      if (idx < 0) return res.status(404).json({ error: "Notice not found" });
      const removed = store.notices[idx];
      store.notices.splice(idx, 1);
      store.versions = store.versions.filter((v) => v.noticeId !== removed.id);
      writeStore(store);
      appendAudit(actor, "NOTICE_DELETED", removed.id, `Deleted Notice ${removed.noticeId}`);
      return res.json({ success: true, deletedId: removed.id });
    }
  );

  // ADMIN+: Save Template
  app.post(
    "/api/admin/notices/templates",
    rateLimit(5 * 60 * 1000, 60),
    requireAuth(PUBLISH_ROLES),
    (req, res) => {
      if (!verifySameOriginMutation(req)) {
        return res.status(403).json({ error: "Cross-origin request rejected" });
      }
      if (hasUnsafeKeys(req.body)) {
        return res.status(400).json({ error: "Invalid payload" });
      }
      const actor = (req as any).serverUser;
      const body = req.body || {};
      const name = safeCleanText(body.name || "", 160);
      if (!name) return res.status(400).json({ error: "Template name is required" });

      const nowIso = new Date().toISOString();
      const id = isValidEntityId(String(body.id || ""))
        ? String(body.id)
        : `tpl_${Date.now()}_${crypto.randomBytes(2).toString("hex")}`;

      const tpl: NoticeTemplateRecord = {
        id,
        name,
        description: safeCleanText(body.description || "", 500),
        documentType: (safeCleanText(body.documentType || "Custom Document", 80) ||
          "Custom Document") as NoticeDocumentType,
        category: (safeCleanText(body.category || "General", 60) || "General") as NoticeCategory,
        isBuiltIn: false,
        sections: sanitizeSections(body.sections, safeCleanText),
        docSettings: sanitizeDocSettings(body.docSettings),
        createdByUid: actor?.uid || actor?.id || "admin",
        createdByName: actor?.name || actor?.email || "Administrator",
        createdAt: nowIso,
        updatedAt: nowIso,
      };
      const store = readStore();
      const idx = store.templates.findIndex((t) => t.id === tpl.id);
      if (idx >= 0) store.templates[idx] = tpl;
      else store.templates.unshift(tpl);
      writeStore(store);
      return res.status(201).json({ success: true, template: tpl });
    }
  );

  app.delete(
    "/api/admin/notices/templates/:id",
    rateLimit(5 * 60 * 1000, 60),
    requireAuth(SUPER_ADMIN_ONLY),
    (req, res) => {
      if (!verifySameOriginMutation(req)) {
        return res.status(403).json({ error: "Cross-origin request rejected" });
      }
      const id = safeCleanText(req.params.id, 128);
      const store = readStore();
      store.templates = store.templates.filter((t) => t.id !== id);
      writeStore(store);
      return res.json({ success: true });
    }
  );

  // ADMIN+: Get Notice Pad Settings (Moderators strictly forbidden)
  app.get("/api/admin/notices/settings", requireAuth(PUBLISH_ROLES), (_req, res) => {
    const store = readStore();
    return res.json({ settings: store.settings });
  });

  // SUPER ADMIN ONLY: Update Notice Pad Settings
  app.put(
    "/api/admin/notices/settings",
    rateLimit(5 * 60 * 1000, 60),
    requireAuth(SUPER_ADMIN_ONLY),
    (req, res) => {
      if (!verifySameOriginMutation(req)) {
        return res.status(403).json({ error: "Cross-origin request rejected" });
      }
      if (hasUnsafeKeys(req.body)) {
        return res.status(400).json({ error: "Invalid payload" });
      }
      const actor = (req as any).serverUser;
      const body = req.body || {};
      const store = readStore();
      const prev = store.settings;
      const next: NoticeSettingsConfig = {
        ...prev,
        id: "default",
        organizationLine1:
          safeCleanText(body.organizationLine1 ?? prev.organizationLine1, 200) ||
          prev.organizationLine1,
        organizationLine2:
          safeCleanText(body.organizationLine2 ?? prev.organizationLine2, 200) ||
          prev.organizationLine2,
        organizationLine3:
          safeCleanText(body.organizationLine3 ?? prev.organizationLine3, 200) ||
          prev.organizationLine3,
        organizationLine4:
          safeCleanText(body.organizationLine4 ?? prev.organizationLine4, 200) ||
          prev.organizationLine4,
        contactEmailLine:
          safeCleanText(body.contactEmailLine ?? prev.contactEmailLine, 240) ||
          prev.contactEmailLine,
        footerMotto:
          safeCleanText(body.footerMotto ?? prev.footerMotto, 300) || prev.footerMotto,
        collegeLogoUrl: sanitizeImageOrLogoUrl(body.collegeLogoUrl, prev.collegeLogoUrl),
        bnccLogoUrl: sanitizeImageOrLogoUrl(body.bnccLogoUrl, prev.bnccLogoUrl),
        watermarkUrl: sanitizeImageOrLogoUrl(body.watermarkUrl, prev.watermarkUrl),
        watermarkOpacity:
          typeof body.watermarkOpacity === "number" &&
          body.watermarkOpacity >= 0 &&
          body.watermarkOpacity <= 0.35
            ? body.watermarkOpacity
            : prev.watermarkOpacity,
        signatureUrl:
          body.signatureUrl === ""
            ? ""
            : sanitizeImageOrLogoUrl(body.signatureUrl, prev.signatureUrl),
        signatoryPrefix:
          safeCleanText(body.signatoryPrefix ?? prev.signatoryPrefix, 60) ||
          prev.signatoryPrefix,
        signatoryName:
          safeCleanText(body.signatoryName ?? prev.signatoryName, 160) || prev.signatoryName,
        signatoryDesignation:
          safeCleanText(body.signatoryDesignation ?? prev.signatoryDesignation, 160) ||
          prev.signatoryDesignation,
        signatoryUnit:
          safeCleanText(body.signatoryUnit ?? prev.signatoryUnit, 160) || prev.signatoryUnit,
        signatoryCollege:
          safeCleanText(body.signatoryCollege ?? prev.signatoryCollege, 200) ||
          prev.signatoryCollege,
        defaultAuthority:
          safeCleanText(body.defaultAuthority ?? prev.defaultAuthority, 200) ||
          prev.defaultAuthority,
        memoPrefixBase:
          safeCleanText(body.memoPrefixBase ?? prev.memoPrefixBase, 60) ||
          prev.memoPrefixBase,
        updatedAt: new Date().toISOString(),
        updatedBy: actor?.name || actor?.email || "Super Admin",
      };
      store.settings = next;
      writeStore(store);
      appendAudit(actor, "NOTICE_SETTINGS_UPDATED", "default", "Updated Notice Pad branding & settings");
      return res.json({ success: true, settings: next });
    }
  );
}
