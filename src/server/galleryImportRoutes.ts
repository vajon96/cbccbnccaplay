import type express from "express";
import fs from "fs";
import path from "path";
import crypto from "crypto";
import dns from "dns/promises";
import net from "net";
import ExcelJS from "exceljs";
import * as XLSX from "xlsx";
import type {
  CMSGalleryMediaItem,
  GalleryExcelPreviewRow,
  GalleryExcelValidationStatus,
  GalleryImportBatchRecord,
  GalleryImportBatchRowReport,
  GalleryVisibility,
} from "../types/cms";
import { DEFAULT_CMS_GALLERY } from "../data/cmsDefaults";

export interface RegisterGalleryImportRoutesParams {
  app: express.Express;
  dataRootDir: string;
  requireAuth: (allowedRoles?: string[]) => express.RequestHandler;
  rateLimit: (windowMs: number, maxRequests: number) => express.RequestHandler;
  verifySameOriginMutation: (req: express.Request) => boolean;
  safeCleanText: (input: unknown, maxLen?: number) => string;
  fullAdminRoles: string[];
  readServerCmsStore: () => Record<string, any>;
  writeServerCmsStore: (data: Record<string, any>) => void;
}

const MAX_EXCEL_BYTES = 10 * 1024 * 1024; // 10 MB
const MAX_EXCEL_ROWS = 2000;
const PROBE_TIMEOUT_MS = 4500;
const PROBE_CONCURRENCY = 10;

const SUPPORTED_IMAGE_EXT_RE = /\.(jpe?g|png|webp|gif)(?:$|[?#])/i;
const BLOCKED_EXT_RE = /\.(pdf|html?|txt|csv|xlsx?|docx?|pptx?|zip|rar|7z|tar|gz|svg|mp4|webm|mov|avi|mp3|wav|exe|bat|sh|php|jsp|asp|js|json|xml)(?:$|[?#])/i;
const ALLOWED_IMAGE_MIME_TYPES = new Set([
  "image/jpeg",
  "image/jpg",
  "image/png",
  "image/webp",
  "image/gif",
]);

function sanitizeFormulaAndControl(raw: unknown, maxLen: number): string {
  const cleaned = String(raw ?? "")
    .replace(/[\u0000-\u0008\u000B-\u001F\u007F]/g, " ")
    .replace(/\s+/g, " ")
    .trim();
  if (!cleaned) return "";
  // Neutralize spreadsheet formula injection triggers at start of text cells
  const neutralized = /^[=+\-@\t\r]/.test(cleaned)
    ? cleaned.replace(/^[=+\-@\t\r]+/, "").trim()
    : cleaned;
  return neutralized.slice(0, maxLen);
}

function normalizeEventDate(raw: unknown): string {
  if (raw instanceof Date && !Number.isNaN(raw.getTime())) {
    return raw.toISOString().slice(0, 10);
  }
  if (typeof raw === "number" && Number.isFinite(raw) && raw > 20000 && raw < 80000) {
    // Excel serial date fallback
    const utcMs = Math.round((raw - 25569) * 86400 * 1000);
    const d = new Date(utcMs);
    if (!Number.isNaN(d.getTime())) {
      return d.toISOString().slice(0, 10);
    }
  }
  const str = sanitizeFormulaAndControl(raw, 40);
  if (!str) return "";
  if (/^\d{4}-\d{2}-\d{2}$/.test(str)) return str;
  const parsed = Date.parse(str);
  if (!Number.isNaN(parsed) && /[/-]/.test(str)) {
    return new Date(parsed).toISOString().slice(0, 10);
  }
  return str;
}

function normalizeVisibility(raw: unknown): GalleryVisibility {
  const v = sanitizeFormulaAndControl(raw, 24).toLowerCase();
  if (v === "private" || v === "hidden" || v === "draft") return "Private";
  return "Public";
}

function normalizeDisplayOrder(raw: unknown, fallbackOrder: number): number {
  const num = Number(String(raw ?? "").replace(/[^\d.-]/g, ""));
  if (Number.isFinite(num) && num >= 0 && num <= 1000000) {
    return Math.round(num);
  }
  return fallbackOrder;
}

function isPrivateOrReservedIpv4(ip: string): boolean {
  const parts = ip.split(".").map((n) => Number(n));
  if (parts.length !== 4 || parts.some((n) => !Number.isInteger(n) || n < 0 || n > 255)) {
    return true;
  }
  const [a, b, c] = parts;
  if (a === 0 || a === 10 || a === 127) return true; // 0.0.0.0/8, 10.0.0.0/8, 127.0.0.0/8
  if (a === 100 && b >= 64 && b <= 127) return true; // 100.64.0.0/10 CGNAT
  if (a === 169 && b === 254) return true; // 169.254.0.0/16 link-local / metadata
  if (a === 172 && b >= 16 && b <= 31) return true; // 172.16.0.0/12
  if (a === 192 && b === 0 && (c === 0 || c === 2)) return true; // 192.0.0.0/24, TEST-NET-1
  if (a === 192 && b === 168) return true; // 192.168.0.0/16
  if (a === 198 && (b === 18 || b === 19)) return true; // 198.18.0.0/15
  if (a >= 224) return true; // Multicast & reserved
  return false;
}

function isPrivateOrReservedIp(ip: string): boolean {
  const clean = ip.trim().toLowerCase().replace(/^\[|\]$/g, "").split("%")[0];
  if (net.isIPv4(clean)) {
    return isPrivateOrReservedIpv4(clean);
  }
  if (net.isIPv6(clean)) {
    if (clean === "::" || clean === "::1") return true;
    if (clean.startsWith("fc") || clean.startsWith("fd")) return true; // fc00::/7 ULA
    if (clean.startsWith("fe8") || clean.startsWith("fe9") || clean.startsWith("fea") || clean.startsWith("feb")) {
      return true; // fe80::/10 link-local
    }
    if (clean.startsWith("ff")) return true; // multicast
    if (clean.startsWith("::ffff:")) {
      const mapped = clean.slice(7);
      if (net.isIPv4(mapped)) return isPrivateOrReservedIpv4(mapped);
      return true;
    }
    return false;
  }
  return true;
}

function isBlockedHostname(hostname: string): boolean {
  const host = hostname.trim().toLowerCase().replace(/\.$/, "");
  if (!host) return true;
  if (
    host === "localhost" ||
    host.endsWith(".localhost") ||
    host.endsWith(".local") ||
    host.endsWith(".internal") ||
    host.endsWith(".localdomain") ||
    host === "metadata.google.internal" ||
    host === "metadata"
  ) {
    return true;
  }
  if (net.isIP(host)) {
    return isPrivateOrReservedIp(host);
  }
  // Require at least one dot for public DNS hostnames
  if (!host.includes(".")) return true;
  return false;
}

function normalizeGalleryExternalUrl(raw: unknown): string {
  const trimmed = String(raw ?? "")
    .replace(/[\u0000-\u001F\u007F]/g, "")
    .trim();
  if (!trimmed) return "";

  const driveFileMatch =
    trimmed.match(/^https:\/\/drive\.google\.com\/file\/d\/([a-zA-Z0-9_-]+)/i) ||
    trimmed.match(/^https:\/\/drive\.google\.com\/open\?id=([a-zA-Z0-9_-]+)/i) ||
    trimmed.match(/^https:\/\/drive\.google\.com\/uc\?(?:[^#]*&)?id=([a-zA-Z0-9_-]+)/i);
  if (driveFileMatch?.[1]) {
    return `https://drive.google.com/thumbnail?id=${driveFileMatch[1]}&sz=w1600`;
  }
  return trimmed;
}

function canonicalDuplicateKey(urlStr: string): string {
  try {
    const u = new URL(urlStr);
    u.hash = "";
    return `${u.protocol}//${u.hostname.toLowerCase()}${u.port ? `:${u.port}` : ""}${u.pathname}${u.search}`;
  } catch {
    return urlStr.trim();
  }
}

async function verifyPublicDnsTarget(urlStr: string): Promise<{ ok: boolean; parsed?: URL; errorStatus?: GalleryExcelValidationStatus; reason?: string }> {
  let parsed: URL;
  try {
    parsed = new URL(urlStr);
  } catch {
    return { ok: false, errorStatus: "Invalid URL", reason: "Malformed URL format." };
  }

  if (parsed.protocol !== "https:") {
    return {
      ok: false,
      errorStatus: "Invalid URL",
      reason: "Only secure HTTPS image URLs (https://) are permitted.",
    };
  }

  if (parsed.username || parsed.password) {
    return {
      ok: false,
      errorStatus: "Invalid URL",
      reason: "Embedded credentials inside image URLs are not allowed.",
    };
  }

  if (isBlockedHostname(parsed.hostname)) {
    return {
      ok: false,
      errorStatus: "Invalid URL",
      reason: "Local, private, or internal network addresses are blocked.",
    };
  }

  if (net.isIP(parsed.hostname)) {
    if (isPrivateOrReservedIp(parsed.hostname)) {
      return { ok: false, errorStatus: "Invalid URL", reason: "Private or reserved IP addresses are blocked." };
    }
    return { ok: true, parsed };
  }

  try {
    const records = await dns.lookup(parsed.hostname, { all: true, verbatim: true });
    if (!records || records.length === 0) {
      return { ok: false, errorStatus: "Image Not Accessible", reason: "Domain could not be resolved." };
    }
    for (const rec of records) {
      if (isPrivateOrReservedIp(rec.address)) {
        return {
          ok: false,
          errorStatus: "Invalid URL",
          reason: "Target hostname resolves to a restricted network address.",
        };
      }
    }
  } catch {
    return { ok: false, errorStatus: "Image Not Accessible", reason: "Hostname DNS lookup failed." };
  }

  return { ok: true, parsed };
}

async function probeRemoteImage(urlStr: string): Promise<{
  status: GalleryExcelValidationStatus;
  reason: string;
}> {
  let currentUrl = urlStr;
  for (let hop = 0; hop <= 2; hop++) {
    const dnsCheck = await verifyPublicDnsTarget(currentUrl);
    if (!dnsCheck.ok || !dnsCheck.parsed) {
      return {
        status: dnsCheck.errorStatus || "Invalid URL",
        reason: dnsCheck.reason || "URL validation failed.",
      };
    }

    if (BLOCKED_EXT_RE.test(dnsCheck.parsed.pathname)) {
      return {
        status: "Unsupported Image Format",
        reason: "URL points to an unsupported file type (expected JPG, JPEG, PNG, WEBP, or GIF).",
      };
    }

    const doFetch = async (method: "HEAD" | "GET") => {
      const controller = new AbortController();
      const timer = setTimeout(() => controller.abort(), PROBE_TIMEOUT_MS);
      try {
        return await fetch(currentUrl, {
          method,
          redirect: "manual",
          signal: controller.signal,
          headers: {
            "User-Agent": "CBCC-BNCC-GalleryVerifier/1.0",
            Accept: "image/avif,image/webp,image/png,image/jpeg,image/gif,image/*;q=0.8,*/*;q=0.5",
            ...(method === "GET" ? { Range: "bytes=0-2047" } : {}),
          },
        });
      } finally {
        clearTimeout(timer);
      }
    };

    try {
      let resp = await doFetch("HEAD");
      if (resp.status === 405 || resp.status === 403 || resp.status === 501) {
        try {
          await resp.body?.cancel();
        } catch {
          // ignore
        }
        resp = await doFetch("GET");
      }

      if (resp.status >= 300 && resp.status < 400) {
        const loc = resp.headers.get("location");
        try {
          await resp.body?.cancel();
        } catch {
          // ignore
        }
        if (!loc || hop >= 2) {
          return { status: "Image Not Accessible", reason: "Image URL redirected too many times." };
        }
        currentUrl = new URL(loc, currentUrl).toString();
        continue;
      }

      const contentTypeRaw = (resp.headers.get("content-type") || "").split(";")[0].trim().toLowerCase();
      try {
        await resp.body?.cancel();
      } catch {
        // ignore
      }

      if (!resp.ok) {
        return {
          status: "Image Not Accessible",
          reason: `Remote server returned HTTP ${resp.status}.`,
        };
      }

      if (contentTypeRaw) {
        if (ALLOWED_IMAGE_MIME_TYPES.has(contentTypeRaw)) {
          return { status: "Valid", reason: "Verified HTTPS image." };
        }
        if (
          contentTypeRaw === "application/octet-stream" &&
          SUPPORTED_IMAGE_EXT_RE.test(dnsCheck.parsed.pathname)
        ) {
          return { status: "Valid", reason: "Verified image link." };
        }
        if (contentTypeRaw.startsWith("image/")) {
          return {
            status: "Unsupported Image Format",
            reason: `Unsupported image MIME type (${contentTypeRaw}). Use JPG, PNG, WEBP, or GIF.`,
          };
        }
        return {
          status: "Unsupported Image Format",
          reason: `URL returned non-image content (${contentTypeRaw}).`,
        };
      }

      if (SUPPORTED_IMAGE_EXT_RE.test(dnsCheck.parsed.pathname)) {
        return { status: "Valid", reason: "Verified HTTPS image link." };
      }

      return {
        status: "Unsupported Image Format",
        reason: "Could not confirm image format (JPG, JPEG, PNG, WEBP, GIF).",
      };
    } catch (err: any) {
      const msg = err?.name === "AbortError" ? "Image check timed out." : "Image host could not be reached.";
      return { status: "Image Not Accessible", reason: msg };
    }
  }

  return { status: "Image Not Accessible", reason: "Image URL validation exhausted." };
}

async function runConcurrent<T, R>(
  items: T[],
  concurrency: number,
  worker: (item: T, idx: number) => Promise<R>
): Promise<R[]> {
  const results: R[] = new Array(items.length);
  let cursor = 0;
  const runners = Array.from({ length: Math.min(concurrency, Math.max(1, items.length)) }, async () => {
    while (true) {
      const idx = cursor++;
      if (idx >= items.length) break;
      results[idx] = await worker(items[idx], idx);
    }
  });
  await Promise.all(runners);
  return results;
}

function normalizeHeaderName(raw: string): string {
  return String(raw || "")
    .toLowerCase()
    .replace(/[\s/_.-]+/g, " ")
    .trim();
}

function resolveGalleryColumns(headers: string[]) {
  const findCol = (patterns: RegExp[]) => {
    for (const pat of patterns) {
      const hit = headers.find((h) => pat.test(normalizeHeaderName(h)));
      if (hit) return hit;
    }
    return "";
  };

  return {
    imageUrlCol: findCol([
      /^(image url|image link|img url|photo url|url|image)$/,
      /(image url|image link|photo url|picture url|img url)/,
    ]),
    titleCol: findCol([/^(image title|title|caption|name)$/, /(image title|title|caption)/]),
    descriptionCol: findCol([/^(description|desc|details|note)$/, /(description|details)/]),
    categoryCol: findCol([/^(category album|category|album)$/, /(category|album)/]),
    eventDateCol: findCol([/^(event date|date)$/, /(event date|date)/]),
    altTextCol: findCol([/^(alt text|alt|accessibility text)$/, /(alt text|\balt\b)/]),
    displayOrderCol: findCol([/^(display order|order|sort order|priority)$/, /(display order|order|sort)/]),
    visibilityCol: findCol([/^(visibility|status|access)$/, /(visibility)/]),
  };
}

function extractWorkbookRows(wb: XLSX.WorkBook, sheetName: string): {
  headers: string[];
  rows: Array<{ rowNumber: number; cells: Record<string, unknown> }>;
} {
  const ws = wb.Sheets[sheetName];
  if (!ws || !ws["!ref"]) return { headers: [], rows: [] };
  const range = XLSX.utils.decode_range(ws["!ref"]);

  const headers: string[] = [];
  const seen = new Map<string, number>();
  for (let c = range.s.c; c <= range.e.c; c++) {
    const addr = XLSX.utils.encode_cell({ r: range.s.r, c });
    const cell = ws[addr];
    const base = sanitizeFormulaAndControl(cell?.w ?? cell?.v ?? "", 80) || `Column_${c + 1}`;
    const count = (seen.get(base) || 0) + 1;
    seen.set(base, count);
    headers.push(count === 1 ? base : `${base} (${count})`);
  }

  const rows: Array<{ rowNumber: number; cells: Record<string, unknown> }> = [];
  for (let r = range.s.r + 1; r <= range.e.r; r++) {
    if (rows.length >= MAX_EXCEL_ROWS) break;
    const cells: Record<string, unknown> = {};
    let hasAnyValue = false;

    for (let c = range.s.c; c <= range.e.c; c++) {
      const header = headers[c - range.s.c];
      const addr = XLSX.utils.encode_cell({ r, c });
      const cell = ws[addr] as XLSX.CellObject | undefined;
      if (!cell) {
        cells[header] = "";
        continue;
      }

      let extracted: unknown = "";
      if (cell.l && typeof cell.l.Target === "string" && cell.l.Target.trim()) {
        extracted = cell.l.Target.trim();
      } else if (typeof cell.f === "string") {
        const hyperMatch = cell.f.match(/HYPERLINK\(\s*"([^"]+)"/i);
        if (hyperMatch?.[1]) {
          extracted = hyperMatch[1].trim();
        }
      }

      if (extracted === "") {
        extracted = cell.v instanceof Date ? cell.v : cell.v ?? cell.w ?? "";
      }

      if (String(extracted ?? "").trim() !== "") {
        hasAnyValue = true;
      }
      cells[header] = extracted;
    }

    if (hasAnyValue) {
      rows.push({
        rowNumber: r + 1,
        cells,
      });
    }
  }

  return { headers, rows };
}

export async function buildGalleryDemoExcelBuffer(): Promise<Buffer> {
  const wb = new ExcelJS.Workbook();
  wb.creator = "Cox's Bazar City College BNCC Platoon";
  wb.created = new Date();

  const headers = [
    "Image URL",
    "Image Title",
    "Description",
    "Category / Album",
    "Event Date",
    "Alt Text",
    "Display Order",
    "Visibility",
  ];

  const sampleRows = [
    [
      "https://example.com/image1.jpg",
      "BNCC Parade",
      "Annual parade event",
      "National Day",
      "2026-03-26",
      "BNCC parade",
      1,
      "Public",
    ],
    [
      "https://example.com/image2.jpg",
      "Cadet Activities",
      "Cadet activities",
      "BNCC Activities",
      "2026-12-01",
      "BNCC cadets",
      2,
      "Public",
    ],
    [
      "https://example.com/image3.jpg",
      "College Event",
      "College program",
      "College Events",
      "2026-12-05",
      "College event",
      3,
      "Public",
    ],
  ];

  const applyHeaderStyling = (ws: ExcelJS.Worksheet) => {
    const headerRow = ws.getRow(1);
    headerRow.height = 28;
    headerRow.eachCell((cell) => {
      cell.font = { bold: true, color: { argb: "FFFFFFFF" }, size: 11 };
      cell.fill = {
        type: "pattern",
        pattern: "solid",
        fgColor: { argb: "FF002147" },
      };
      cell.alignment = { vertical: "middle", horizontal: "left" };
      cell.border = {
        bottom: { style: "medium", color: { argb: "FFC5A059" } },
      };
    });
  };

  // Worksheet 1: Image Data (Main Template)
  const wsData = wb.addWorksheet("Image Data", {
    views: [{ state: "frozen", ySplit: 1 }],
  });
  wsData.columns = [
    { header: headers[0], key: "imageUrl", width: 48 },
    { header: headers[1], key: "title", width: 26 },
    { header: headers[2], key: "description", width: 38 },
    { header: headers[3], key: "category", width: 22 },
    { header: headers[4], key: "eventDate", width: 16 },
    { header: headers[5], key: "altText", width: 28 },
    { header: headers[6], key: "displayOrder", width: 15 },
    { header: headers[7], key: "visibility", width: 15 },
  ];
  applyHeaderStyling(wsData);
  wsData.autoFilter = "A1:H1";

  sampleRows.forEach((r) => {
    const added = wsData.addRow(r);
    added.height = 22;
    added.getCell(1).note =
      "Fictional Demo Example URL — replace with your actual HTTPS image URL before importing.";
  });

  // Apply Visibility Dropdown Data Validation (Public / Private) across rows 2..500
  for (let rowIdx = 2; rowIdx <= 500; rowIdx++) {
    wsData.getCell(`H${rowIdx}`).dataValidation = {
      type: "list",
      allowBlank: true,
      formulae: ['"Public,Private"'],
      showErrorMessage: true,
      errorStyle: "warning",
      errorTitle: "Invalid Visibility",
      error: "Choose Public or Private from the dropdown list.",
    };
  }

  // Worksheet 2: Sample Data (Clearly labeled reference examples)
  const wsSample = wb.addWorksheet("Sample Data", {
    views: [{ state: "frozen", ySplit: 1 }],
  });
  wsSample.columns = [
    { header: "Image URL (Fictional Example)", width: 48 },
    { header: "Image Title", width: 26 },
    { header: "Description", width: 38 },
    { header: "Category / Album", width: 22 },
    { header: "Event Date", width: 16 },
    { header: "Alt Text", width: 28 },
    { header: "Display Order", width: 15 },
    { header: "Visibility", width: 15 },
  ];
  applyHeaderStyling(wsSample);
  sampleRows.forEach((r) => {
    const row = wsSample.addRow(r);
    row.height = 22;
  });

  // Worksheet 3: Instructions
  const wsInst = wb.addWorksheet("Instructions", {
    views: [{ state: "frozen", ySplit: 1 }],
  });
  wsInst.columns = [
    { header: "Column", width: 12 },
    { header: "Field Name", width: 24 },
    { header: "Required", width: 14 },
    { header: "Format & Usage Guidelines", width: 72 },
  ];
  applyHeaderStyling(wsInst);

  const instructionRows = [
    ["A", "Image URL", "Yes", "Must be a valid, publicly accessible HTTPS image URL (https://...). Supported formats: JPG, JPEG, PNG, WEBP, GIF. Replace the fictional example.com URLs in 'Image Data' before uploading."],
    ["B", "Image Title", "No", "Short descriptive title for the photo (e.g., BNCC Parade). Defaults to 'BNCC Gallery Image' if left blank."],
    ["C", "Description", "No", "Optional caption or event summary displayed in lightbox details."],
    ["D", "Category / Album", "No", "Album or category name (e.g., National Day, BNCC Activities, College Events, Parade, Training, Cadets, Social, Ceremony)."],
    ["E", "Event Date", "No", "Recommended format: YYYY-MM-DD (e.g., 2026-03-26)."],
    ["F", "Alt Text", "No", "Accessibility description for screen readers. Defaults to Image Title if omitted."],
    ["G", "Display Order", "No", "Positive integer controlling gallery sorting order (1 appears first)."],
    ["H", "Visibility", "No", "Use the dropdown: 'Public' (visible on website Gallery) or 'Private' (admin-only hidden archive). Defaults to Public."],
    ["—", "Import Steps", "—", "1) Fill 'Image Data' sheet  2) Save as .xlsx/.xls  3) Click IMPORT IMAGES FROM EXCEL in Gallery Management  4) Preview & fix any flagged rows  5) Click IMPORT ALL VALID IMAGES."],
  ];
  instructionRows.forEach((r) => {
    const row = wsInst.addRow(r);
    row.height = 28;
    row.getCell(4).alignment = { wrapText: true, vertical: "middle" };
  });

  const arrayBuffer = await wb.xlsx.writeBuffer();
  return Buffer.from(arrayBuffer);
}

export function registerGalleryImportRoutes({
  app,
  dataRootDir,
  requireAuth,
  rateLimit,
  verifySameOriginMutation,
  safeCleanText,
  fullAdminRoles,
  readServerCmsStore,
  writeServerCmsStore,
}: RegisterGalleryImportRoutesParams) {
  const HISTORY_FILE = path.join(dataRootDir, "gallery-import-history.json");

  const readHistory = (): GalleryImportBatchRecord[] => {
    try {
      if (!fs.existsSync(HISTORY_FILE)) return [];
      const parsed = JSON.parse(fs.readFileSync(HISTORY_FILE, "utf8"));
      return Array.isArray(parsed) ? (parsed as GalleryImportBatchRecord[]) : [];
    } catch {
      return [];
    }
  };

  const writeHistory = (records: GalleryImportBatchRecord[]): void => {
    fs.mkdirSync(dataRootDir, { recursive: true });
    fs.writeFileSync(HISTORY_FILE, JSON.stringify(records.slice(0, 200), null, 2), "utf8");
  };

  const getExistingGalleryList = (): CMSGalleryMediaItem[] => {
    const store = readServerCmsStore();
    return Array.isArray(store.gallery)
      ? (store.gallery as CMSGalleryMediaItem[])
      : DEFAULT_CMS_GALLERY.map((g) => ({ ...g }));
  };

  const validatePreviewCandidates = async (
    candidates: Array<{
      rowNumber: number;
      imageUrl: unknown;
      title?: unknown;
      description?: unknown;
      category?: unknown;
      eventDate?: unknown;
      altText?: unknown;
      displayOrder?: unknown;
      visibility?: unknown;
    }>
  ): Promise<GalleryExcelPreviewRow[]> => {
    const existingGallery = getExistingGalleryList();
    const existingUrlKeys = new Set<string>(
      existingGallery
        .map((item) => normalizeGalleryExternalUrl(item.imageUrl || item.url))
        .filter(Boolean)
        .map((u) => canonicalDuplicateKey(u))
    );

    const seenUploadKeys = new Set<string>();
    const prepared = candidates.map((raw, idx) => {
      const rowNumber = Number(raw.rowNumber || idx + 2);
      const rawUrlStr = String(raw.imageUrl ?? "").replace(/[\u0000-\u001F\u007F]/g, "").trim();
      const normalizedUrl = normalizeGalleryExternalUrl(rawUrlStr);
      const title = sanitizeFormulaAndControl(raw.title, 180) || "BNCC Gallery Image";
      const description = sanitizeFormulaAndControl(raw.description, 1000);
      const category = sanitizeFormulaAndControl(raw.category, 80) || "BNCC Activities";
      const eventDate = normalizeEventDate(raw.eventDate);
      const altText = sanitizeFormulaAndControl(raw.altText, 240) || title;
      const displayOrder = normalizeDisplayOrder(raw.displayOrder, idx + 1);
      const visibility = normalizeVisibility(raw.visibility);

      return {
        rowNumber,
        rawUrlStr,
        normalizedUrl,
        title,
        description,
        category,
        eventDate,
        altText,
        displayOrder,
        visibility,
      };
    });

    // Mark duplicates & missing fields first so we only probe unique URL candidates
    const duplicateInUpload = new Set<number>();
    const duplicateInDb = new Set<number>();

    for (const row of prepared) {
      if (!row.normalizedUrl) continue;
      const key = canonicalDuplicateKey(row.normalizedUrl);
      if (existingUrlKeys.has(key)) {
        duplicateInDb.add(row.rowNumber);
      } else if (seenUploadKeys.has(key)) {
        duplicateInUpload.add(row.rowNumber);
      } else {
        seenUploadKeys.add(key);
      }
    }

    return runConcurrent(prepared, PROBE_CONCURRENCY, async (row): Promise<GalleryExcelPreviewRow> => {
      if (!row.rawUrlStr) {
        return {
          rowNumber: row.rowNumber,
          imageUrl: "",
          normalizedUrl: "",
          title: row.title,
          description: row.description,
          category: row.category,
          eventDate: row.eventDate,
          altText: row.altText,
          displayOrder: row.displayOrder,
          visibility: row.visibility,
          status: "Missing Required Field",
          reason: "Image URL (Column A) is required.",
        };
      }

      if (row.rawUrlStr.length > 1200) {
        return {
          rowNumber: row.rowNumber,
          imageUrl: row.rawUrlStr.slice(0, 1200),
          normalizedUrl: "",
          title: row.title,
          description: row.description,
          category: row.category,
          eventDate: row.eventDate,
          altText: row.altText,
          displayOrder: row.displayOrder,
          visibility: row.visibility,
          status: "Invalid URL",
          reason: "Image URL exceeds 1,200 character limit.",
        };
      }

      if (duplicateInDb.has(row.rowNumber)) {
        return {
          rowNumber: row.rowNumber,
          imageUrl: row.rawUrlStr,
          normalizedUrl: row.normalizedUrl,
          title: row.title,
          description: row.description,
          category: row.category,
          eventDate: row.eventDate,
          altText: row.altText,
          displayOrder: row.displayOrder,
          visibility: row.visibility,
          status: "Duplicate Image",
          reason: "This image URL already exists in the Gallery database.",
        };
      }

      if (duplicateInUpload.has(row.rowNumber)) {
        return {
          rowNumber: row.rowNumber,
          imageUrl: row.rawUrlStr,
          normalizedUrl: row.normalizedUrl,
          title: row.title,
          description: row.description,
          category: row.category,
          eventDate: row.eventDate,
          altText: row.altText,
          displayOrder: row.displayOrder,
          visibility: row.visibility,
          status: "Duplicate Image",
          reason: "Duplicate image URL found earlier in the same Excel file.",
        };
      }

      const probe = await probeRemoteImage(row.normalizedUrl);
      return {
        rowNumber: row.rowNumber,
        imageUrl: row.rawUrlStr,
        normalizedUrl: probe.status === "Invalid URL" ? "" : row.normalizedUrl,
        title: row.title,
        description: row.description,
        category: row.category,
        eventDate: row.eventDate,
        altText: row.altText,
        displayOrder: row.displayOrder,
        visibility: row.visibility,
        status: probe.status,
        reason: probe.reason,
      };
    });
  };

  // 1. Download Demo Excel Template (.xlsx)
  app.get(
    "/api/admin/gallery/excel-template",
    rateLimit(5 * 60 * 1000, 60),
    requireAuth(fullAdminRoles),
    async (_req, res) => {
      try {
        const buffer = await buildGalleryDemoExcelBuffer();
        res.setHeader(
          "Content-Type",
          "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet"
        );
        res.setHeader(
          "Content-Disposition",
          'attachment; filename="CBCC_BNCC_Gallery_Demo_Template.xlsx"'
        );
        res.setHeader("Cache-Control", "no-store");
        return res.send(buffer);
      } catch (err: any) {
        return res.status(500).json({
          error: err?.message || "Failed to generate demo Excel template.",
        });
      }
    }
  );

  // 2. Admin Full Gallery State (Public + Private + Import History)
  app.get(
    "/api/admin/gallery/state",
    rateLimit(5 * 60 * 1000, 120),
    requireAuth(fullAdminRoles),
    (_req, res) => {
      const gallery = getExistingGalleryList();
      const history = readHistory();
      return res.json({
        gallery,
        importHistory: history,
      });
    }
  );

  // 3. Parse & Validate Uploaded Excel File (Preview Only — Never Auto-Publishes)
  app.post(
    "/api/admin/gallery/excel-parse",
    rateLimit(5 * 60 * 1000, 30),
    requireAuth(fullAdminRoles),
    async (req, res) => {
      if (!verifySameOriginMutation(req)) {
        return res.status(403).json({ error: "Cross-origin request rejected" });
      }
      try {
        const fileName = safeCleanText(req.body?.fileName || "", 200);
        const fileBase64 = typeof req.body?.fileBase64 === "string" ? req.body.fileBase64.trim() : "";
        const requestedSheet = safeCleanText(req.body?.sheetName || "", 100);

        if (!fileName || !/\.(xlsx|xls)$/i.test(fileName)) {
          return res.status(400).json({
            error: "Unsupported file type. Please upload an Excel (.xlsx or .xls) file.",
          });
        }
        if (!fileBase64) {
          return res.status(400).json({ error: "Excel file payload is required." });
        }

        const base64Body = fileBase64.includes(",") ? fileBase64.split(",")[1] : fileBase64;
        const buffer = Buffer.from(base64Body, "base64");
        if (buffer.length === 0 || buffer.length > MAX_EXCEL_BYTES) {
          return res.status(400).json({
            error: "Excel file size must be between 1 byte and 10 MB.",
          });
        }

        // Verify ZIP (.xlsx) or OLE2 (.xls) signature
        const isZip = buffer.length >= 2 && buffer[0] === 0x50 && buffer[1] === 0x4b;
        const isOle2 =
          buffer.length >= 4 &&
          buffer[0] === 0xd0 &&
          buffer[1] === 0xcf &&
          buffer[2] === 0x11 &&
          buffer[3] === 0xe0;
        if (!isZip && !isOle2) {
          return res.status(400).json({
            error: "Invalid Excel binary signature. Upload a valid .xlsx or .xls workbook.",
          });
        }

        const fileHash = crypto.createHash("sha256").update(buffer).digest("hex");
        const wb = XLSX.read(buffer, { type: "buffer", cellDates: true });
        if (!wb.SheetNames || wb.SheetNames.length === 0) {
          return res.status(400).json({ error: "No worksheets found inside the uploaded Excel file." });
        }

        const dataSheetNames = wb.SheetNames.filter(
          (name) => !["instructions", "sample data"].includes(name.trim().toLowerCase())
        );
        let selectedSheet = requestedSheet && wb.SheetNames.includes(requestedSheet) ? requestedSheet : "";
        if (!selectedSheet) {
          selectedSheet =
            wb.SheetNames.find((n) => n.trim().toLowerCase() === "image data") ||
            dataSheetNames[0] ||
            wb.SheetNames[0];
        }

        const { headers, rows } = extractWorkbookRows(wb, selectedSheet);
        if (headers.length === 0 || rows.length === 0) {
          return res.status(400).json({
            error: `Worksheet "${selectedSheet}" does not contain any image rows.`,
          });
        }

        const cols = resolveGalleryColumns(headers);
        const candidates = rows.map((r, idx) => ({
          rowNumber: r.rowNumber,
          imageUrl: cols.imageUrlCol ? r.cells[cols.imageUrlCol] : r.cells[headers[0]],
          title: cols.titleCol ? r.cells[cols.titleCol] : headers[1] ? r.cells[headers[1]] : "",
          description: cols.descriptionCol ? r.cells[cols.descriptionCol] : headers[2] ? r.cells[headers[2]] : "",
          category: cols.categoryCol ? r.cells[cols.categoryCol] : headers[3] ? r.cells[headers[3]] : "",
          eventDate: cols.eventDateCol ? r.cells[cols.eventDateCol] : headers[4] ? r.cells[headers[4]] : "",
          altText: cols.altTextCol ? r.cells[cols.altTextCol] : headers[5] ? r.cells[headers[5]] : "",
          displayOrder: cols.displayOrderCol ? r.cells[cols.displayOrderCol] : headers[6] ? r.cells[headers[6]] : idx + 1,
          visibility: cols.visibilityCol ? r.cells[cols.visibilityCol] : headers[7] ? r.cells[headers[7]] : "Public",
        }));

        const validatedRows = await validatePreviewCandidates(candidates);
        const history = readHistory();
        const priorMatch = history.find(
          (h) =>
            (h.fileHash && h.fileHash === fileHash) ||
            h.fileName.trim().toLowerCase() === fileName.trim().toLowerCase()
        );

        return res.json({
          fileName,
          fileHash,
          sheetNames: wb.SheetNames,
          selectedSheet,
          duplicateFileWarning: priorMatch
            ? {
                importBatchId: priorMatch.importBatchId,
                fileName: priorMatch.fileName,
                importDate: priorMatch.importDate,
                exactHashMatch: priorMatch.fileHash === fileHash,
              }
            : null,
          rows: validatedRows,
          summary: {
            totalRows: validatedRows.length,
            validCount: validatedRows.filter((r) => r.status === "Valid").length,
            invalidCount: validatedRows.filter(
              (r) => r.status !== "Valid" && r.status !== "Duplicate Image"
            ).length,
            duplicateCount: validatedRows.filter((r) => r.status === "Duplicate Image").length,
            readyCount: validatedRows.filter((r) => r.status === "Valid").length,
          },
        });
      } catch (err: any) {
        return res.status(500).json({
          error: err?.message || "Failed to parse and validate Excel workbook.",
        });
      }
    }
  );

  // 4. Re-validate Edited Preview Rows Before Final Import
  app.post(
    "/api/admin/gallery/revalidate-rows",
    rateLimit(5 * 60 * 1000, 60),
    requireAuth(fullAdminRoles),
    async (req, res) => {
      if (!verifySameOriginMutation(req)) {
        return res.status(403).json({ error: "Cross-origin request rejected" });
      }
      try {
        const rawRows = Array.isArray(req.body?.rows) ? req.body.rows.slice(0, MAX_EXCEL_ROWS) : [];
        if (rawRows.length === 0) {
          return res.status(400).json({ error: "No rows provided for validation." });
        }
        const validatedRows = await validatePreviewCandidates(rawRows);
        return res.json({
          rows: validatedRows,
          summary: {
            totalRows: validatedRows.length,
            validCount: validatedRows.filter((r) => r.status === "Valid").length,
            invalidCount: validatedRows.filter(
              (r) => r.status !== "Valid" && r.status !== "Duplicate Image"
            ).length,
            duplicateCount: validatedRows.filter((r) => r.status === "Duplicate Image").length,
            readyCount: validatedRows.filter((r) => r.status === "Valid").length,
          },
        });
      } catch (err: any) {
        return res.status(500).json({ error: err?.message || "Failed to re-validate rows." });
      }
    }
  );

  // 5. Bulk Import Validated Gallery Images (Supports Chunked Progress & Resiliency)
  app.post(
    "/api/admin/gallery/bulk-import",
    rateLimit(5 * 60 * 1000, 80),
    requireAuth(fullAdminRoles),
    async (req, res) => {
      if (!verifySameOriginMutation(req)) {
        return res.status(403).json({ error: "Cross-origin request rejected" });
      }
      try {
        const actor = (req as any).serverUser || {};
        const actorName = safeCleanText(actor.name || actor.email || "Administrator", 120);
        const actorUid = safeCleanText(actor.uid || actor.id || "admin", 128);
        const fileName = safeCleanText(req.body?.fileName || "Gallery_Import.xlsx", 200);
        const fileHash = safeCleanText(req.body?.fileHash || "", 128);
        const importBatchId =
          safeCleanText(req.body?.importBatchId || "", 128) ||
          `gal_batch_${Date.now()}_${crypto.randomBytes(3).toString("hex")}`;
        const chunkRows = Array.isArray(req.body?.rows) ? req.body.rows.slice(0, 100) : [];
        const totalExcelRows = Math.max(
          chunkRows.length,
          Number(req.body?.totalExcelRows || chunkRows.length)
        );
        const skippedInClient = Math.max(0, Number(req.body?.skippedCount || 0));
        const duplicateInClient = Math.max(0, Number(req.body?.duplicateCount || 0));
        const finalizeBatch = req.body?.finalizeBatch !== false;

        // Re-validate every row server-side before saving
        const checkedRows = chunkRows.length > 0 ? await validatePreviewCandidates(chunkRows) : [];
        const cmsStore = readServerCmsStore();
        const existingGallery: CMSGalleryMediaItem[] = getExistingGalleryList();
        const existingKeys = new Set(
          existingGallery
            .map((item) => normalizeGalleryExternalUrl(item.imageUrl || item.url))
            .filter(Boolean)
            .map((u) => canonicalDuplicateKey(u))
        );

        const nowIso = new Date().toISOString();
        const newlyAdded: CMSGalleryMediaItem[] = [];
        const rowReports: GalleryImportBatchRowReport[] = [];
        let importedCount = 0;
        let failedCount = 0;
        let duplicateCount = 0;

        for (const row of checkedRows) {
          if (row.status === "Duplicate Image") {
            duplicateCount += 1;
            rowReports.push({
              rowNumber: row.rowNumber,
              title: row.title,
              imageUrl: row.imageUrl,
              status: "duplicate",
              reason: row.reason,
            });
            continue;
          }
          if (row.status !== "Valid" || !row.normalizedUrl) {
            failedCount += 1;
            rowReports.push({
              rowNumber: row.rowNumber,
              title: row.title,
              imageUrl: row.imageUrl,
              status: "failed",
              reason: row.reason,
            });
            continue;
          }

          const dupKey = canonicalDuplicateKey(row.normalizedUrl);
          if (existingKeys.has(dupKey)) {
            duplicateCount += 1;
            rowReports.push({
              rowNumber: row.rowNumber,
              title: row.title,
              imageUrl: row.normalizedUrl,
              status: "duplicate",
              reason: "Image already exists in gallery.",
            });
            continue;
          }

          existingKeys.add(dupKey);
          const imageId = `gal_xl_${Date.now()}_${crypto.randomBytes(4).toString("hex")}`;
          const categoryLabel = row.category || "BNCC Activities";
          const newItem: CMSGalleryMediaItem = {
            id: imageId,
            imageId,
            url: row.normalizedUrl,
            imageUrl: row.normalizedUrl,
            title: row.title,
            description: row.description || "",
            category: categoryLabel,
            tags: Array.from(new Set(["BNCC", categoryLabel])).slice(0, 8),
            date: row.eventDate || nowIso.slice(0, 10),
            eventDate: row.eventDate || nowIso.slice(0, 10),
            altText: row.altText || row.title,
            displayOrder: row.displayOrder,
            visibility: row.visibility,
            location: "Cox's Bazar City College BNCC Platoon",
            isFeatured: false,
            createdBy: actorName,
            createdAt: nowIso,
            updatedAt: nowIso,
            importBatchId,
            source: "excel",
          };
          newlyAdded.push(newItem);
          importedCount += 1;
          rowReports.push({
            rowNumber: row.rowNumber,
            title: row.title,
            imageUrl: row.normalizedUrl,
            status: "imported",
            reason: "Imported successfully.",
          });
        }

        if (newlyAdded.length > 0) {
          cmsStore.gallery = [...newlyAdded, ...existingGallery];
          writeServerCmsStore(cmsStore);
        }

        // Persist / update Import History batch atomically
        const history = readHistory();
        const existingIdx = history.findIndex((h) => h.importBatchId === importBatchId);
        let batchRecord: GalleryImportBatchRecord;
        if (existingIdx >= 0) {
          const prev = history[existingIdx];
          batchRecord = {
            ...prev,
            totalRows: Math.max(prev.totalRows, totalExcelRows),
            successfulImports: prev.successfulImports + importedCount,
            failedImports: prev.failedImports + failedCount,
            duplicateCount: Math.max(duplicateInClient, prev.duplicateCount + duplicateCount),
            skippedRows: finalizeBatch
              ? Math.max(prev.skippedRows, skippedInClient)
              : prev.skippedRows,
            importedImageIds: [
              ...(prev.importedImageIds || []),
              ...newlyAdded.map((g) => g.id),
            ].slice(0, 2000),
            rowReports: [...(prev.rowReports || []), ...rowReports].slice(0, 500),
          };
          history[existingIdx] = batchRecord;
        } else {
          batchRecord = {
            importBatchId,
            fileName,
            fileHash,
            importedBy: actorName,
            importedByUid: actorUid,
            importDate: nowIso,
            totalRows: totalExcelRows,
            successfulImports: importedCount,
            failedImports: failedCount,
            skippedRows: finalizeBatch ? skippedInClient : 0,
            duplicateCount: Math.max(duplicateInClient, duplicateCount),
            importedImageIds: newlyAdded.map((g) => g.id),
            rowReports: rowReports.slice(0, 500),
          };
          history.unshift(batchRecord);
        }
        writeHistory(history);

        return res.json({
          success: true,
          importBatchId,
          importedCount,
          failedCount,
          duplicateCount,
          importedItems: newlyAdded,
          rowReports,
          batchRecord,
          ...(finalizeBatch ? { gallery: getExistingGalleryList() } : {}),
        });
      } catch (err: any) {
        return res.status(500).json({
          error: err?.message || "Bulk gallery import failed.",
        });
      }
    }
  );

  // 6. Bulk Manage Selected Gallery Items (Visibility, Category, Delete)
  app.post(
    "/api/admin/gallery/items/bulk-action",
    rateLimit(5 * 60 * 1000, 60),
    requireAuth(fullAdminRoles),
    (req, res) => {
      if (!verifySameOriginMutation(req)) {
        return res.status(403).json({ error: "Cross-origin request rejected" });
      }
      const action = safeCleanText(req.body?.action || "", 40).toLowerCase();
      const ids = Array.isArray(req.body?.ids)
        ? req.body.ids.map((v: unknown) => safeCleanText(v, 128)).filter(Boolean)
        : [];
      if (ids.length === 0) {
        return res.status(400).json({ error: "No gallery images selected." });
      }

      const idSet = new Set(ids);
      const cmsStore = readServerCmsStore();
      const gallery: CMSGalleryMediaItem[] = getExistingGalleryList();
      const nowIso = new Date().toISOString();

      let nextGallery: CMSGalleryMediaItem[] = gallery;
      if (action === "delete") {
        nextGallery = gallery.filter((g) => !idSet.has(g.id));
      } else if (action === "set_visibility") {
        const visibility = normalizeVisibility(req.body?.visibility);
        nextGallery = gallery.map((g) =>
          idSet.has(g.id) ? { ...g, visibility, updatedAt: nowIso } : g
        );
      } else if (action === "set_category") {
        const category = sanitizeFormulaAndControl(req.body?.category, 80);
        if (!category) {
          return res.status(400).json({ error: "Category name is required." });
        }
        nextGallery = gallery.map((g) =>
          idSet.has(g.id) ? { ...g, category, updatedAt: nowIso } : g
        );
      } else {
        return res.status(400).json({ error: "Unsupported bulk action." });
      }

      cmsStore.gallery = nextGallery;
      writeServerCmsStore(cmsStore);
      return res.json({
        success: true,
        updatedCount: ids.length,
        gallery: nextGallery,
      });
    }
  );

  // 7. Fetch Gallery Import History
  app.get(
    "/api/admin/gallery/import-history",
    rateLimit(5 * 60 * 1000, 120),
    requireAuth(fullAdminRoles),
    (_req, res) => {
      return res.json({
        history: readHistory(),
      });
    }
  );
}
