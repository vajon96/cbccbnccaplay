import { extractPlainTextFromHtml, sanitizeNoticeHtml } from "./noticeHtmlSanitizer";
import type {
  NoticeDocumentSettings,
  NoticeSectionTab,
  NoticeTableBlock,
  PageOrientation,
  PageSizeOption,
} from "../types/noticeStudio";

export interface PageDimensionsMm {
  widthMm: number;
  heightMm: number;
}

export function getPageDimensionsMm(
  pageSize: PageSizeOption,
  orientation: PageOrientation
): PageDimensionsMm {
  let w = 210;
  let h = 297;
  if (pageSize === "Legal") {
    w = 215.9;
    h = 355.6;
  } else if (pageSize === "Letter") {
    w = 215.9;
    h = 279.4;
  }
  return orientation === "Landscape"
    ? { widthMm: h, heightMm: w }
    : { widthMm: w, heightMm: h };
}

export type PaginatedRenderItem =
  | { kind: "section_heading"; sectionId: string; title: string }
  | { kind: "html_block"; sectionId: string; html: string }
  | {
      kind: "table_chunk";
      sectionId: string;
      table: NoticeTableBlock;
      rowStartIndex: number;
      showTitle: boolean;
      showHeader: boolean;
    };

export interface PaginatedSheet {
  pageIndex: number;
  totalPages: number;
  items: PaginatedRenderItem[];
  showSignatureOnPage: boolean;
}

/**
 * Splits clean block-level HTML fragments (<p>, <h1>..<h4>, <ul>, <ol>, <blockquote>, <hr>)
 * so paragraphs and headings never get sliced mid-line across page boundaries.
 */
function splitHtmlIntoBlocks(rawHtml: string): Array<{ html: string; estHeightPx: number; isPageBreak?: boolean }> {
  const safe = sanitizeNoticeHtml(rawHtml);
  if (!safe.trim()) return [];

  if (typeof window !== "undefined" && typeof DOMParser !== "undefined") {
    try {
      const parser = new DOMParser();
      const doc = parser.parseFromString(`<div>${safe}</div>`, "text/html");
      const root = doc.body.firstElementChild;
      if (root) {
        const blocks: Array<{ html: string; estHeightPx: number; isPageBreak?: boolean }> = [];
        for (const node of Array.from(root.childNodes)) {
          if (node.nodeType === Node.TEXT_NODE) {
            const text = (node.textContent || "").trim();
            if (text) {
              blocks.push({ html: `<p>${text}</p>`, estHeightPx: Math.max(24, Math.ceil(text.length / 72) * 22 + 10) });
            }
            continue;
          }
          if (node.nodeType !== Node.ELEMENT_NODE) continue;
          const el = node as Element;
          if (el.getAttribute("data-page-break") === "true" || el.classList.contains("notice-page-break")) {
            blocks.push({ html: "", estHeightPx: 0, isPageBreak: true });
            continue;
          }
          const outer = el.outerHTML;
          const textLen = (el.textContent || "").trim().length;
          const tag = el.tagName.toLowerCase();
          let estHeightPx = Math.max(24, Math.ceil(Math.max(1, textLen) / 72) * 22 + 10);
          if (tag === "h1") estHeightPx += 18;
          else if (tag === "h2") estHeightPx += 14;
          else if (tag === "h3") estHeightPx += 10;
          else if (tag === "ul" || tag === "ol") {
            const liCount = Math.max(1, el.querySelectorAll("li").length);
            estHeightPx = Math.max(estHeightPx, liCount * 24 + 12);
          } else if (tag === "img") {
            estHeightPx = 180;
          } else if (tag === "hr") {
            estHeightPx = 16;
          }
          blocks.push({ html: outer, estHeightPx });
        }
        if (blocks.length > 0) return blocks;
      }
    } catch {
      // Fallback below
    }
  }

  const plain = extractPlainTextFromHtml(safe);
  return plain
    .split(/\n{2,}/)
    .filter(Boolean)
    .map((p) => ({
      html: `<p>${p.replace(/\n/g, "<br/>")}</p>`,
      estHeightPx: Math.max(26, Math.ceil(p.length / 72) * 22 + 12),
    }));
}

/**
 * Estimates printable content area height in pixels (at 96 DPI: 1mm = 3.7795px)
 * after reserving top official header, memo/date bar, bottom signature, and footer.
 */
function getAvailableBodyHeightPx(settings: NoticeDocumentSettings, isFirstPage: boolean): number {
  const dims = getPageDimensionsMm(settings.pageSize, settings.orientation);
  const mmToPx = 3.7795;
  const pagePx = dims.heightMm * mmToPx;
  const marginsPx = (settings.marginTopMm + settings.marginBottomMm) * mmToPx;
  const headerPx = settings.showHeader ? (isFirstPage ? 175 : 135) : 16;
  const footerPx = settings.showFooter || settings.showPageNumbers ? 44 : 12;
  const signatureReservePx = settings.showSignature ? 95 : 10;
  return Math.max(240, pagePx - marginsPx - headerPx - footerPx - signatureReservePx);
}

export function paginateNoticeSections(
  sections: NoticeSectionTab[],
  docSettings: NoticeDocumentSettings,
  options?: { includeHiddenSections?: boolean }
): PaginatedSheet[] {
  const activeSections = [...sections]
    .filter((s) => options?.includeHiddenSections || s.includeInPdf)
    .sort((a, b) => a.order - b.order);

  const sheets: PaginatedSheet[] = [];
  let currentItems: PaginatedRenderItem[] = [];
  let usedPx = 0;

  const pushCurrentSheet = () => {
    sheets.push({
      pageIndex: sheets.length,
      totalPages: 0,
      items: currentItems,
      showSignatureOnPage: false,
    });
    currentItems = [];
    usedPx = 0;
  };

  const currentCapacity = () => getAvailableBodyHeightPx(docSettings, sheets.length === 0);

  for (let sIdx = 0; sIdx < activeSections.length; sIdx++) {
    const sec = activeSections[sIdx];
    if (sec.pageBreakBefore && currentItems.length > 0) {
      pushCurrentSheet();
    }

    if (activeSections.length > 1 && sec.title.trim()) {
      const headingH = 34;
      if (usedPx + headingH > currentCapacity() && currentItems.length > 0) {
        pushCurrentSheet();
      }
      currentItems.push({ kind: "section_heading", sectionId: sec.id, title: sec.title.trim() });
      usedPx += headingH;
    }

    const blocks = splitHtmlIntoBlocks(sec.bodyHtml);
    const scaleFactor = Math.max(0.85, (docSettings.fontSizePx / 14) * (docSettings.lineHeight / 1.6));
    for (const blk of blocks) {
      if (blk.isPageBreak) {
        if (currentItems.length > 0) pushCurrentSheet();
        continue;
      }
      const scaledH = Math.ceil(blk.estHeightPx * scaleFactor + docSettings.paragraphSpacingPx);
      if (usedPx + scaledH > currentCapacity() && currentItems.length > 0) {
        pushCurrentSheet();
      }
      currentItems.push({ kind: "html_block", sectionId: sec.id, html: blk.html });
      usedPx += scaledH;
    }

    for (const table of sec.tables || []) {
      const headerRowPx = 38 + (table.title ? 28 : 0);
      const rowHeightEst = Math.max(28, (table.rowMinHeightPx || 28) + (table.cellPaddingPx || 6) * 2 + 4);
      let cursor = 0;
      const totalRows = table.rows.length;

      if (totalRows === 0) {
        if (usedPx + headerRowPx > currentCapacity() && currentItems.length > 0) {
          pushCurrentSheet();
        }
        currentItems.push({
          kind: "table_chunk",
          sectionId: sec.id,
          table,
          rowStartIndex: 0,
          showTitle: Boolean(table.title),
          showHeader: true,
        });
        usedPx += headerRowPx;
        continue;
      }

      while (cursor < totalRows) {
        const cap = currentCapacity();
        const neededMin = headerRowPx + rowHeightEst;
        if (usedPx + neededMin > cap && currentItems.length > 0) {
          pushCurrentSheet();
        }
        const remainingPx = Math.max(rowHeightEst, currentCapacity() - usedPx - headerRowPx);
        const maxRowsHere = Math.max(1, Math.floor(remainingPx / rowHeightEst));
        const end = Math.min(totalRows, cursor + maxRowsHere);
        const chunkRows = table.rows.slice(cursor, end);

        currentItems.push({
          kind: "table_chunk",
          sectionId: sec.id,
          table: {
            ...table,
            rows: chunkRows,
          },
          rowStartIndex: cursor,
          showTitle: cursor === 0 && Boolean(table.title),
          showHeader: cursor === 0 || table.repeatHeaderOnPageBreak,
        });

        usedPx += headerRowPx + chunkRows.length * rowHeightEst + 12;
        cursor = end;
        if (cursor < totalRows) {
          pushCurrentSheet();
        }
      }
    }

    if (sec.pageBreakAfter && sIdx < activeSections.length - 1 && currentItems.length > 0) {
      pushCurrentSheet();
    }
  }

  if (currentItems.length > 0 || sheets.length === 0) {
    pushCurrentSheet();
  }

  const total = sheets.length;
  return sheets.map((s, idx) => ({
    ...s,
    pageIndex: idx,
    totalPages: total,
    showSignatureOnPage: docSettings.showSignature && idx === total - 1,
  }));
}
