import React, { useMemo } from "react";
import { Printer, ZoomIn, ZoomOut } from "lucide-react";
import { formatSerialNumber, toBengaliDigits } from "../../../lib/bengaliNumbers";
import {
  DEFAULT_NOTICE_DOC_SETTINGS,
  DEFAULT_NOTICE_SETTINGS,
} from "../../../lib/noticeDefaults";
import { sanitizeNoticeHtml } from "../../../lib/noticeHtmlSanitizer";
import { getPageDimensionsMm, paginateNoticeSections } from "../../../lib/noticePagination";
import type {
  NoticeDocumentSettings,
  NoticeSectionTab,
  NoticeSettingsConfig,
  NoticeTableBlock,
} from "../../../types/noticeStudio";

interface DocumentPreviewPaneProps {
  memoNumber: string;
  noticeDate: string;
  sections: NoticeSectionTab[];
  docSettings?: NoticeDocumentSettings;
  padBranding?: Partial<NoticeSettingsConfig>;
  previewContainerRef?: React.RefObject<HTMLDivElement | null>;
  zoom?: number;
  onZoomChange?: (nextZoom: number) => void;
  showToolbar?: boolean;
  onPrint?: () => void;
}

export function renderPaginatedTable(
  table: NoticeTableBlock,
  rowStartIndex: number,
  showTitle: boolean,
  showHeader: boolean,
  fontSizePx: number
) {
  const borderWidth = table.borderStyle === "none" ? 0 : 1;
  const cellBorder =
    table.borderStyle === "solid"
      ? `1px solid ${table.borderColor || "#1e293b"}`
      : table.borderStyle === "minimal"
      ? `1px solid #cbd5e1`
      : "none";

  return (
    <div key={`${table.id}_${rowStartIndex}`} className="my-3 w-full">
      {showTitle && table.title && (
        <p className="font-bold text-slate-900 mb-1.5" style={{ fontSize: `${Math.max(12, fontSizePx)}px` }}>
          {table.title}
        </p>
      )}
      <table
        className="w-full border-collapse table-fixed"
        style={{
          fontSize: `${Math.max(11, fontSizePx - 1)}px`,
          border: borderWidth ? cellBorder : "none",
        }}
      >
        {showHeader && (
          <thead>
            <tr>
              {table.columns.map((col) => (
                <th
                  key={col.id}
                  style={{
                    width: `${col.widthPercent}%`,
                    textAlign: col.align || "left",
                    backgroundColor: table.headerBgColor || "#002147",
                    color: table.headerTextColor || "#ffffff",
                    padding: `${table.cellPaddingPx || 6}px`,
                    border: cellBorder,
                    fontWeight: 700,
                  }}
                >
                  {col.label}
                </th>
              ))}
            </tr>
          </thead>
        )}
        <tbody>
          {table.rows.map((row, rOffset) => {
            const globalRowIdx = rowStartIndex + rOffset;
            return (
              <tr
                key={`r_${globalRowIdx}`}
                style={{ minHeight: `${table.rowMinHeightPx || 28}px` }}
              >
                {table.columns.map((col, cIdx) => {
                  const cell = row[cIdx];
                  if (cell?.hidden) return null;
                  const cellText = col.isAutoSerial
                    ? formatSerialNumber(globalRowIdx + 1, table.autoSerialBengali)
                    : cell?.text ?? "";
                  return (
                    <td
                      key={cell?.id || `c_${globalRowIdx}_${cIdx}`}
                      colSpan={cell?.colSpan && cell.colSpan > 1 ? cell.colSpan : undefined}
                      rowSpan={cell?.rowSpan && cell.rowSpan > 1 ? cell.rowSpan : undefined}
                      style={{
                        textAlign: cell?.align || col.align || "left",
                        backgroundColor: cell?.bgColor || "transparent",
                        color: cell?.textColor || "#0f172a",
                        fontWeight: cell?.bold ? 700 : 400,
                        padding: `${table.cellPaddingPx || 6}px`,
                        border: cellBorder,
                        verticalAlign: "middle",
                        wordBreak: "break-word",
                      }}
                    >
                      {cellText}
                    </td>
                  );
                })}
              </tr>
            );
          })}
        </tbody>
      </table>
    </div>
  );
}

export function DocumentPreviewPane({
  memoNumber,
  noticeDate,
  sections,
  docSettings = DEFAULT_NOTICE_DOC_SETTINGS,
  padBranding,
  previewContainerRef,
  zoom = 0.65,
  onZoomChange,
  showToolbar = true,
  onPrint,
}: DocumentPreviewPaneProps) {
  const branding = useMemo(
    () => ({ ...DEFAULT_NOTICE_SETTINGS, ...(padBranding || {}) }),
    [padBranding]
  );

  const dims = useMemo(
    () => getPageDimensionsMm(docSettings.pageSize, docSettings.orientation),
    [docSettings.pageSize, docSettings.orientation]
  );

  const sheets = useMemo(
    () => paginateNoticeSections(sections, docSettings),
    [sections, docSettings]
  );

  const fontStack =
    docSettings.fontFamily === "Noto Sans Bengali"
      ? "'Noto Sans Bengali', 'Hind Siliguri', sans-serif"
      : docSettings.fontFamily === "Plus Jakarta Sans"
      ? "'Plus Jakarta Sans', 'Hind Siliguri', sans-serif"
      : docSettings.fontFamily === "Georgia"
      ? "Georgia, 'Hind Siliguri', serif"
      : "'Hind Siliguri', 'Noto Sans Bengali', sans-serif";

  const mmToPx = 3.7795;
  const pageWidthPx = Math.round(dims.widthMm * mmToPx);
  const pageHeightPx = Math.round(dims.heightMm * mmToPx);

  return (
    <div className="flex flex-col h-full">
      {showToolbar && (
        <div className="flex flex-wrap items-center justify-between gap-2 px-3 py-2 bg-[#061830] border-b border-white/10 text-xs text-slate-200 shrink-0">
          <div className="flex items-center gap-2 font-mono tabular-nums">
            <span className="font-bold text-[#C5A059]">
              {docSettings.pageSize} · {docSettings.orientation}
            </span>
            <span className="text-slate-400">|</span>
            <span>
              {sheets.length} {sheets.length === 1 ? "Page" : "Pages"}
            </span>
          </div>
          <div className="flex items-center gap-1.5">
            {onZoomChange && (
              <>
                <button
                  type="button"
                  onClick={() => onZoomChange(Math.max(0.4, Number((zoom - 0.1).toFixed(2))))}
                  aria-label="Zoom out preview"
                  className="p-1.5 rounded-lg bg-white/5 hover:bg-white/10 text-slate-200 cursor-pointer"
                >
                  <ZoomOut size={14} />
                </button>
                <span className="w-11 text-center font-mono tabular-nums text-[11px]">
                  {Math.round(zoom * 100)}%
                </span>
                <button
                  type="button"
                  onClick={() => onZoomChange(Math.min(1.15, Number((zoom + 0.1).toFixed(2))))}
                  aria-label="Zoom in preview"
                  className="p-1.5 rounded-lg bg-white/5 hover:bg-white/10 text-slate-200 cursor-pointer"
                >
                  <ZoomIn size={14} />
                </button>
              </>
            )}
            {onPrint && (
              <button
                type="button"
                onClick={onPrint}
                className="ml-1 px-2.5 py-1.5 rounded-lg bg-white/10 hover:bg-white/20 text-white font-semibold flex items-center gap-1 cursor-pointer"
              >
                <Printer size={13} />
                <span>Print</span>
              </button>
            )}
          </div>
        </div>
      )}

      <div className="flex-1 overflow-auto p-4 bg-slate-900/60">
        <div
          ref={previewContainerRef}
          className="flex flex-col items-center gap-6 mx-auto"
          style={{ width: `${Math.round(pageWidthPx * zoom)}px` }}
        >
          {sheets.map((sheet) => {
            const pageLabel = docSettings.useBengaliNumerals
              ? `পৃষ্ঠা ${toBengaliDigits(sheet.pageIndex + 1)} / ${toBengaliDigits(sheet.totalPages)}`
              : `Page ${sheet.pageIndex + 1} of ${sheet.totalPages}`;

            return (
              <div
                key={`sheet_${sheet.pageIndex}`}
                style={{
                  width: `${Math.round(pageWidthPx * zoom)}px`,
                  height: `${Math.round(pageHeightPx * zoom)}px`,
                  position: "relative",
                }}
              >
                <div
                  data-studio-sheet="true"
                  className="studio-page-sheet bg-white text-slate-900 shadow-xl border border-slate-300 relative overflow-hidden flex flex-col justify-between"
                  style={{
                    width: `${dims.widthMm}mm`,
                    height: `${dims.heightMm}mm`,
                    paddingTop: `${docSettings.marginTopMm}mm`,
                    paddingBottom: `${docSettings.marginBottomMm}mm`,
                    paddingLeft: `${docSettings.marginLeftMm}mm`,
                    paddingRight: `${docSettings.marginRightMm}mm`,
                    fontFamily: fontStack,
                    transform: `scale(${zoom})`,
                    transformOrigin: "top left",
                    boxSizing: "border-box",
                  }}
                >
                  {/* Centered BNCC Watermark */}
                  {docSettings.showWatermark && branding.watermarkUrl && (
                    <div
                      className="pointer-events-none select-none absolute inset-0 flex items-center justify-center z-0"
                      style={{ opacity: docSettings.watermarkOpacity ?? branding.watermarkOpacity ?? 0.07 }}
                    >
                      <img
                        src={branding.watermarkUrl}
                        alt="BNCC Watermark"
                        crossOrigin="anonymous"
                        className="w-[340px] max-w-[65%] h-auto object-contain"
                      />
                    </div>
                  )}

                  {/* Main Foreground Layer */}
                  <div className="relative z-10 flex-1 flex flex-col">
                    {/* Official Cox's Bazar City College BNCC Pad Header */}
                    {docSettings.showHeader && (
                      <header className="shrink-0">
                        <div className="flex items-center justify-between gap-4">
                          <img
                            src={branding.collegeLogoUrl}
                            alt="College Logo"
                            crossOrigin="anonymous"
                            className="w-[84px] h-[84px] object-contain shrink-0"
                          />
                          <div className="text-center flex-1 leading-tight">
                            <h2 className="text-[20px] font-bold text-[#dc2626]">
                              {branding.organizationLine1}
                            </h2>
                            <h3 className="text-[17px] font-semibold text-slate-900 mt-0.5">
                              {branding.organizationLine2}
                            </h3>
                            <h3 className="text-[16px] font-bold text-[#dc2626] mt-0.5">
                              {branding.organizationLine3}
                            </h3>
                            <p className="text-[14px] font-medium text-slate-800 mt-0.5">
                              {branding.organizationLine4}
                            </p>
                          </div>
                          <img
                            src={branding.bnccLogoUrl}
                            alt="BNCC Logo"
                            crossOrigin="anonymous"
                            className="w-[84px] h-[84px] object-contain shrink-0"
                          />
                        </div>
                        <div className="text-center text-[12px] text-slate-700 mt-1.5">
                          {branding.contactEmailLine}
                        </div>
                        <hr className="border-t-2 border-slate-900 my-2.5" />

                        {/* Memo & Date Row */}
                        <div className="flex items-center justify-between text-[13.5px] font-semibold text-slate-900 mb-3 gap-4">
                          <div className="tabular-nums">
                            সূত্র নং: {memoNumber || "____________________"}
                          </div>
                          <div className="tabular-nums">
                            তারিখ: {noticeDate || "____/____/________"}
                          </div>
                        </div>
                      </header>
                    )}

                    {/* Body Items Slice */}
                    <div
                      className="flex-1 text-slate-900"
                      style={{
                        fontSize: `${docSettings.fontSizePx}px`,
                        lineHeight: docSettings.lineHeight,
                      }}
                    >
                      {sheet.items.map((item, idx) => {
                        if (item.kind === "section_heading") {
                          return (
                            <div
                              key={`sh_${item.sectionId}_${idx}`}
                              className="mt-2 mb-1.5 pb-1 border-b border-slate-300 font-bold text-[#002147]"
                              style={{ fontSize: `${docSettings.fontSizePx + 1}px` }}
                            >
                              {item.title}
                            </div>
                          );
                        }
                        if (item.kind === "html_block") {
                          return (
                            <div
                              key={`hb_${item.sectionId}_${idx}`}
                              className="notice-rich-block"
                              style={{ marginBottom: `${docSettings.paragraphSpacingPx}px` }}
                              dangerouslySetInnerHTML={{
                                __html: sanitizeNoticeHtml(item.html),
                              }}
                            />
                          );
                        }
                        return renderPaginatedTable(
                          item.table,
                          item.rowStartIndex,
                          item.showTitle,
                          item.showHeader,
                          docSettings.fontSizePx
                        );
                      })}
                    </div>

                    {/* Authorized Signatory Block (Final Page) */}
                    {sheet.showSignatureOnPage && (
                      <div className="mt-6 pt-2 flex justify-end shrink-0">
                        <div
                          className="text-right text-slate-900"
                          style={{
                            fontSize: `${Math.max(12.5, docSettings.fontSizePx - 0.5)}px`,
                            lineHeight: 1.5,
                          }}
                        >
                          {branding.signatureUrl && (
                            <div className="flex justify-end mb-1">
                              <img
                                src={branding.signatureUrl}
                                alt="Authorized Signature"
                                crossOrigin="anonymous"
                                className="h-12 w-auto object-contain"
                              />
                            </div>
                          )}
                          <div>
                            <span className="text-[#1d4ed8] font-bold">
                              {branding.signatoryPrefix}{" "}
                            </span>
                            <span className="font-bold">{branding.signatoryName}</span>
                          </div>
                          <div>{branding.signatoryDesignation}</div>
                          <div>
                            বিএনসিসি (<span className="text-[#dc2626] font-semibold">সেনা শাখা</span>)
                          </div>
                          <div>{branding.signatoryCollege}</div>
                        </div>
                      </div>
                    )}
                  </div>

                  {/* Official Footer + Page Numbering */}
                  {(docSettings.showFooter || docSettings.showPageNumbers) && (
                    <footer className="relative z-10 mt-3 pt-2 border-t border-slate-300 flex items-center justify-between text-[11px] text-slate-600 shrink-0 gap-3">
                      <span className="truncate">
                        {docSettings.showFooter ? branding.footerMotto : ""}
                      </span>
                      {docSettings.showPageNumbers && (
                        <span className="font-semibold text-slate-700 shrink-0 tabular-nums">
                          {pageLabel}
                        </span>
                      )}
                    </footer>
                  )}
                </div>
              </div>
            );
          })}
        </div>
      </div>
    </div>
  );
}
