/**
 * @license
 * SPDX-License-Identifier: Apache-2.0
 */

import React, { useEffect, useMemo, useRef, useState } from "react";
import { AnimatePresence, motion } from "framer-motion";
import {
  AlertTriangle,
  CheckCircle2,
  Download,
  FileSpreadsheet,
  Image as ImageIcon,
  Loader2,
  RefreshCw,
  ShieldAlert,
  Upload,
  X,
  XCircle,
} from "lucide-react";
import {
  GalleryBulkImportFinalReport,
  GalleryExcelParseResponse,
  downloadDemoGalleryExcelTemplate,
  importGalleryExcelInChunks,
  parseGalleryExcelFile,
  revalidateGalleryExcelRows,
} from "../../services/galleryImportService";
import {
  CMSGalleryMediaItem,
  GalleryExcelPreviewRow,
  GalleryExcelValidationStatus,
  GalleryVisibility,
} from "../../types/cms";

interface GalleryExcelImportModalProps {
  open: boolean;
  onClose: () => void;
  onImportCompleted: (
    updatedGallery: CMSGalleryMediaItem[],
    report: GalleryBulkImportFinalReport
  ) => void;
  showNotification: (msg: string, type?: "success" | "error" | "info") => void;
}

const STATUS_BADGE_MAP: Record<
  GalleryExcelValidationStatus,
  { bg: string; text: string; border: string }
> = {
  Valid: {
    bg: "bg-emerald-500/15",
    text: "text-emerald-300",
    border: "border-emerald-500/35",
  },
  "Invalid URL": {
    bg: "bg-rose-500/15",
    text: "text-rose-300",
    border: "border-rose-500/35",
  },
  "Image Not Accessible": {
    bg: "bg-orange-500/15",
    text: "text-orange-300",
    border: "border-orange-500/35",
  },
  "Missing Required Field": {
    bg: "bg-rose-500/15",
    text: "text-rose-300",
    border: "border-rose-500/35",
  },
  "Duplicate Image": {
    bg: "bg-amber-500/15",
    text: "text-amber-300",
    border: "border-amber-500/35",
  },
  "Unsupported Image Format": {
    bg: "bg-purple-500/15",
    text: "text-purple-300",
    border: "border-purple-500/35",
  },
};

export const GalleryExcelImportModal: React.FC<GalleryExcelImportModalProps> = ({
  open,
  onClose,
  onImportCompleted,
  showNotification,
}) => {
  const fileInputRef = useRef<HTMLInputElement | null>(null);
  const [selectedFile, setSelectedFile] = useState<File | null>(null);
  const [isDragging, setIsDragging] = useState(false);
  const [downloadingTemplate, setDownloadingTemplate] = useState(false);
  const [parsing, setParsing] = useState(false);
  const [revalidating, setRevalidating] = useState(false);
  const [importing, setImporting] = useState(false);

  const [parseResult, setParseResult] = useState<GalleryExcelParseResponse | null>(null);
  const [rows, setRows] = useState<GalleryExcelPreviewRow[]>([]);
  const [hasUnsavedRowEdits, setHasUnsavedRowEdits] = useState(false);
  const [statusFilter, setStatusFilter] = useState<"all" | "valid" | "invalid" | "duplicate">("all");
  const [skipInvalid, setSkipInvalid] = useState(true);
  const [brokenThumbs, setBrokenThumbs] = useState<Record<number, boolean>>({});
  const [progress, setProgress] = useState<{ processed: number; total: number } | null>(null);
  const [finalReport, setFinalReport] = useState<GalleryBulkImportFinalReport | null>(null);

  useEffect(() => {
    if (!open) {
      setIsDragging(false);
    }
  }, [open]);

  const resetWorkflow = () => {
    setSelectedFile(null);
    setParseResult(null);
    setRows([]);
    setHasUnsavedRowEdits(false);
    setBrokenThumbs({});
    setProgress(null);
    setFinalReport(null);
    setStatusFilter("all");
  };

  const summary = useMemo(() => {
    const totalRows = rows.length;
    const validCount = rows.filter((r) => r.status === "Valid").length;
    const duplicateCount = rows.filter((r) => r.status === "Duplicate Image").length;
    const invalidCount = rows.filter(
      (r) => r.status !== "Valid" && r.status !== "Duplicate Image"
    ).length;
    return {
      totalRows,
      validCount,
      invalidCount,
      duplicateCount,
      readyCount: validCount,
    };
  }, [rows]);

  const filteredRows = useMemo(() => {
    if (statusFilter === "valid") return rows.filter((r) => r.status === "Valid");
    if (statusFilter === "duplicate") return rows.filter((r) => r.status === "Duplicate Image");
    if (statusFilter === "invalid") {
      return rows.filter((r) => r.status !== "Valid" && r.status !== "Duplicate Image");
    }
    return rows;
  }, [rows, statusFilter]);

  const activeStep = useMemo(() => {
    if (finalReport) return 6;
    if (importing) return 5;
    if (rows.length > 0) return 4;
    return 1;
  }, [finalReport, importing, rows.length]);

  const handleDownloadTemplate = async () => {
    setDownloadingTemplate(true);
    try {
      await downloadDemoGalleryExcelTemplate();
      showNotification("Demo Excel template (.xlsx) downloaded successfully.", "success");
    } catch (err: any) {
      showNotification(err?.message || "Failed to download Excel template.", "error");
    } finally {
      setDownloadingTemplate(false);
    }
  };

  const processUploadedFile = async (file: File, sheetName?: string) => {
    if (!/\.(xlsx|xls)$/i.test(file.name)) {
      showNotification("Please upload a valid .xlsx or .xls Excel file.", "error");
      return;
    }
    setSelectedFile(file);
    setParsing(true);
    setFinalReport(null);
    setBrokenThumbs({});
    setHasUnsavedRowEdits(false);
    try {
      const parsed = await parseGalleryExcelFile(file, sheetName);
      setParseResult(parsed);
      setRows(parsed.rows);
      if (parsed.duplicateFileWarning) {
        showNotification(
          `Warning: "${parsed.fileName}" matches a previous import batch (${parsed.duplicateFileWarning.importBatchId}). Duplicate URLs are flagged below.`,
          "info"
        );
      } else {
        showNotification(
          `Parsed ${parsed.summary.totalRows} row(s): ${parsed.summary.validCount} valid, ${parsed.summary.invalidCount} invalid, ${parsed.summary.duplicateCount} duplicate.`,
          "info"
        );
      }
    } catch (err: any) {
      showNotification(err?.message || "Failed to process Excel file.", "error");
    } finally {
      setParsing(false);
    }
  };

  const handleFileInput = (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    e.target.value = "";
    if (file) void processUploadedFile(file);
  };

  const handleDrop = (e: React.DragEvent<HTMLDivElement>) => {
    e.preventDefault();
    e.stopPropagation();
    setIsDragging(false);
    const file = e.dataTransfer.files?.[0];
    if (file) void processUploadedFile(file);
  };

  const updatePreviewRow = (
    rowNumber: number,
    patch: Partial<GalleryExcelPreviewRow>
  ) => {
    setRows((prev) =>
      prev.map((row) => (row.rowNumber === rowNumber ? { ...row, ...patch } : row))
    );
    if ("imageUrl" in patch) {
      setBrokenThumbs((prev) => {
        const copy = { ...prev };
        delete copy[rowNumber];
        return copy;
      });
    }
    setHasUnsavedRowEdits(true);
  };

  const handleRevalidate = async () => {
    if (rows.length === 0) return;
    setRevalidating(true);
    try {
      const res = await revalidateGalleryExcelRows(rows);
      setRows(res.rows);
      setHasUnsavedRowEdits(false);
      setBrokenThumbs({});
      showNotification(
        `Re-validated ${res.summary.totalRows} rows: ${res.summary.validCount} ready to import.`,
        res.summary.validCount > 0 ? "success" : "info"
      );
    } catch (err: any) {
      showNotification(err?.message || "Failed to re-validate rows.", "error");
    } finally {
      setRevalidating(false);
    }
  };

  const handleImportValidImages = async () => {
    let workingRows = rows;
    if (hasUnsavedRowEdits) {
      setRevalidating(true);
      try {
        const reval = await revalidateGalleryExcelRows(rows);
        workingRows = reval.rows;
        setRows(reval.rows);
        setHasUnsavedRowEdits(false);
      } catch (err: any) {
        setRevalidating(false);
        showNotification(err?.message || "Re-validation before import failed.", "error");
        return;
      }
      setRevalidating(false);
    }

    const readyRows = workingRows.filter((r) => r.status === "Valid");
    if (readyRows.length === 0) {
      showNotification("No valid images available to import.", "error");
      return;
    }

    setImporting(true);
    setProgress({ processed: 0, total: readyRows.length });
    try {
      const report = await importGalleryExcelInChunks({
        fileName: parseResult?.fileName || selectedFile?.name || "Gallery_Import.xlsx",
        fileHash: parseResult?.fileHash,
        allRows: workingRows,
        skipInvalid,
        onProgress: (processed, total) => setProgress({ processed, total }),
      });
      setFinalReport(report);
      onImportCompleted(report.gallery, report);
      showNotification(
        `Bulk import complete: ${report.importedCount} image(s) added to Gallery.`,
        report.importedCount > 0 ? "success" : "info"
      );
    } catch (err: any) {
      showNotification(err?.message || "Bulk gallery import failed.", "error");
    } finally {
      setImporting(false);
    }
  };

  if (!open) return null;

  return (
    <AnimatePresence>
      <div className="fixed inset-0 z-50 flex items-center justify-center p-3 sm:p-5 bg-black/80 backdrop-blur-sm">
        <motion.div
          initial={{ scale: 0.96, opacity: 0 }}
          animate={{ scale: 1, opacity: 1 }}
          exit={{ scale: 0.96, opacity: 0 }}
          className="bg-slate-900 border border-amber-400/35 rounded-3xl max-w-6xl w-full max-h-[94vh] flex flex-col overflow-hidden shadow-2xl"
        >
          {/* Header */}
          <div className="p-5 sm:p-6 border-b border-slate-800 flex flex-wrap items-center justify-between gap-3 bg-slate-950/70">
            <div className="flex items-center gap-3">
              <div className="p-2.5 rounded-2xl bg-amber-400/15 border border-amber-400/35 text-amber-300">
                <FileSpreadsheet size={22} />
              </div>
              <div>
                <h3 className="text-base sm:text-lg font-extrabold text-white">
                  IMPORT IMAGES FROM EXCEL — Gallery Bulk Importer
                </h3>
                <p className="text-xs text-slate-400">
                  Upload hundreds of gallery image URLs from Excel (.xlsx / .xls), validate live previews, and publish safely.
                </p>
              </div>
            </div>
            <button
              type="button"
              onClick={onClose}
              disabled={importing}
              className="p-2 rounded-xl text-slate-400 hover:text-white hover:bg-slate-800 cursor-pointer disabled:opacity-40"
              aria-label="Close Excel import modal"
            >
              <X size={18} />
            </button>
          </div>

          {/* Stepper Bar */}
          <div className="px-5 py-3 border-b border-slate-800/80 bg-slate-950/40 overflow-x-auto">
            <div className="flex items-center gap-2 min-w-max text-[11px] font-bold">
              {[
                { step: 1, label: "1. Download Template" },
                { step: 2, label: "2. Fill URLs & Info" },
                { step: 3, label: "3. Upload Excel" },
                { step: 4, label: "4. Preview & Validate" },
                { step: 5, label: "5. Bulk Import" },
                { step: 6, label: "6. Import Report" },
              ].map((s) => {
                const done = activeStep > s.step || (s.step === 6 && Boolean(finalReport));
                const current = activeStep === s.step;
                return (
                  <div
                    key={s.step}
                    className={`px-3 py-1.5 rounded-lg border flex items-center gap-1.5 ${
                      done
                        ? "bg-emerald-500/15 border-emerald-500/35 text-emerald-300"
                        : current
                        ? "bg-amber-400/15 border-amber-400/40 text-amber-300"
                        : "bg-slate-900 border-slate-800 text-slate-500"
                    }`}
                  >
                    {done && <CheckCircle2 size={12} />}
                    <span>{s.label}</span>
                  </div>
                );
              })}
            </div>
          </div>

          {/* Body */}
          <div className="p-5 sm:p-6 overflow-y-auto space-y-5 text-xs flex-1">
            {/* Step 1-3: Template Download & Drag-Drop Upload */}
            {!finalReport && (
              <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
                <div className="p-4 rounded-2xl bg-slate-950 border border-slate-800 flex flex-col justify-between gap-3">
                  <div className="space-y-1.5">
                    <p className="font-extrabold text-amber-300 flex items-center gap-1.5">
                      <Download size={14} />
                      <span>STEP 1 & 2 · Download Demo Excel Template</span>
                    </p>
                    <p className="text-slate-400 leading-relaxed">
                      Includes formatted columns (<span className="text-slate-200 font-semibold">Image URL, Image Title, Description, Category / Album, Event Date, Alt Text, Display Order, Visibility</span>), a <span className="text-slate-200 font-semibold">Sample Data</span> sheet, <span className="text-slate-200 font-semibold">Visibility dropdown</span>, and <span className="text-slate-200 font-semibold">Instructions</span>.
                    </p>
                  </div>
                  <button
                    type="button"
                    disabled={downloadingTemplate}
                    onClick={() => void handleDownloadTemplate()}
                    className="px-4 py-2.5 rounded-xl bg-amber-400 hover:bg-amber-300 text-slate-950 font-black inline-flex items-center justify-center gap-2 cursor-pointer disabled:opacity-50 shadow-lg shadow-amber-400/15"
                  >
                    {downloadingTemplate ? (
                      <Loader2 size={15} className="animate-spin" />
                    ) : (
                      <Download size={15} />
                    )}
                    <span>DOWNLOAD DEMO EXCEL TEMPLATE</span>
                  </button>
                </div>

                <div
                  onDragOver={(e) => {
                    e.preventDefault();
                    setIsDragging(true);
                  }}
                  onDragLeave={() => setIsDragging(false)}
                  onDrop={handleDrop}
                  onClick={() => !parsing && !importing && fileInputRef.current?.click()}
                  className={`p-5 rounded-2xl border-2 border-dashed transition-all flex flex-col items-center justify-center text-center gap-2 cursor-pointer ${
                    isDragging
                      ? "bg-emerald-500/10 border-emerald-400"
                      : "bg-slate-950 border-emerald-500/35 hover:border-emerald-400/70"
                  }`}
                >
                  {parsing ? (
                    <>
                      <Loader2 size={26} className="text-emerald-400 animate-spin" />
                      <span className="font-extrabold text-white">
                        Parsing & Validating HTTPS Image URLs...
                      </span>
                      <span className="text-[11px] text-slate-400">
                        Checking URL safety, image reachability, formats, and duplicates
                      </span>
                    </>
                  ) : (
                    <>
                      <Upload size={26} className="text-emerald-400" />
                      <span className="font-extrabold text-white">
                        {selectedFile
                          ? `Selected: ${selectedFile.name}`
                          : "STEP 3 · Drop Excel File Here or Click to Browse"}
                      </span>
                      <span className="text-[11px] text-slate-400">
                        Supported: .xlsx, .xls (max 10 MB, up to 2,000 rows · Never auto-publishes before preview)
                      </span>
                    </>
                  )}
                  <input
                    ref={fileInputRef}
                    type="file"
                    accept=".xlsx,.xls"
                    onChange={handleFileInput}
                    className="hidden"
                  />
                </div>
              </div>
            )}

            {/* Duplicate Excel File Warning */}
            {parseResult?.duplicateFileWarning && !finalReport && (
              <div className="p-3.5 rounded-2xl bg-amber-500/10 border border-amber-400/40 flex flex-wrap items-center justify-between gap-2 text-amber-200">
                <div className="flex items-center gap-2.5">
                  <ShieldAlert size={18} className="text-amber-300 shrink-0" />
                  <div>
                    <p className="font-bold">
                      {parseResult.duplicateFileWarning.exactHashMatch
                        ? "This exact Excel file was already imported previously!"
                        : `An Excel file named "${parseResult.duplicateFileWarning.fileName}" was imported earlier.`}
                    </p>
                    <p className="text-[11px] text-amber-200/80">
                      Batch {parseResult.duplicateFileWarning.importBatchId} ·{" "}
                      {new Date(parseResult.duplicateFileWarning.importDate).toLocaleString()}. Duplicate URLs are automatically flagged below.
                    </p>
                  </div>
                </div>
              </div>
            )}

            {/* Step 4: Preview & Validation Summary + Table */}
            {rows.length > 0 && !finalReport && (
              <div className="space-y-4">
                <div className="flex flex-wrap items-center justify-between gap-3">
                  <div className="flex flex-wrap items-center gap-2">
                    <span className="px-3 py-1.5 rounded-xl bg-slate-800 text-slate-200 font-bold">
                      Total Excel Rows: {summary.totalRows}
                    </span>
                    <span className="px-3 py-1.5 rounded-xl bg-emerald-500/15 border border-emerald-500/35 text-emerald-300 font-bold">
                      Valid Images: {summary.validCount}
                    </span>
                    <span className="px-3 py-1.5 rounded-xl bg-rose-500/15 border border-rose-500/35 text-rose-300 font-bold">
                      Invalid Images: {summary.invalidCount}
                    </span>
                    <span className="px-3 py-1.5 rounded-xl bg-amber-500/15 border border-amber-500/35 text-amber-300 font-bold">
                      Duplicate Images: {summary.duplicateCount}
                    </span>
                    <span className="px-3 py-1.5 rounded-xl bg-sky-500/15 border border-sky-500/35 text-sky-300 font-bold">
                      Ready to Import: {summary.readyCount}
                    </span>
                  </div>

                  <div className="flex flex-wrap items-center gap-2">
                    {parseResult && parseResult.sheetNames.length > 1 && selectedFile && (
                      <select
                        value={parseResult.selectedSheet}
                        onChange={(e) => void processUploadedFile(selectedFile, e.target.value)}
                        disabled={parsing || importing}
                        className="px-2.5 py-1.5 rounded-xl bg-slate-950 border border-slate-700 text-white font-semibold"
                        aria-label="Select worksheet"
                      >
                        {parseResult.sheetNames.map((s) => (
                          <option key={s} value={s}>
                            Sheet: {s}
                          </option>
                        ))}
                      </select>
                    )}

                    <button
                      type="button"
                      disabled={revalidating || importing}
                      onClick={() => void handleRevalidate()}
                      className={`px-3 py-1.5 rounded-xl font-bold inline-flex items-center gap-1.5 cursor-pointer border ${
                        hasUnsavedRowEdits
                          ? "bg-amber-400 text-slate-950 border-amber-300"
                          : "bg-slate-800 hover:bg-slate-700 text-slate-200 border-slate-700"
                      }`}
                    >
                      {revalidating ? (
                        <Loader2 size={13} className="animate-spin" />
                      ) : (
                        <RefreshCw size={13} />
                      )}
                      <span>{hasUnsavedRowEdits ? "Re-validate Edited Rows *" : "Re-validate"}</span>
                    </button>
                  </div>
                </div>

                {/* Filter tabs & Skip Invalid Toggle */}
                <div className="flex flex-wrap items-center justify-between gap-3">
                  <div className="flex items-center gap-1.5">
                    {(
                      [
                        { id: "all", label: `All (${summary.totalRows})` },
                        { id: "valid", label: `Valid (${summary.validCount})` },
                        { id: "invalid", label: `Invalid (${summary.invalidCount})` },
                        { id: "duplicate", label: `Duplicates (${summary.duplicateCount})` },
                      ] as const
                    ).map((f) => (
                      <button
                        key={f.id}
                        type="button"
                        onClick={() => setStatusFilter(f.id)}
                        className={`px-3 py-1.5 rounded-lg font-bold cursor-pointer ${
                          statusFilter === f.id
                            ? "bg-amber-400 text-slate-950"
                            : "bg-slate-950 text-slate-400 hover:text-white border border-slate-800"
                        }`}
                      >
                        {f.label}
                      </button>
                    ))}
                  </div>

                  <label className="inline-flex items-center gap-2 text-slate-300 cursor-pointer select-none">
                    <input
                      type="checkbox"
                      checked={skipInvalid}
                      onChange={(e) => setSkipInvalid(e.target.checked)}
                      className="rounded border-slate-600 bg-slate-900 text-emerald-500"
                    />
                    <span>Skip invalid & duplicate rows automatically during import</span>
                  </label>
                </div>

                {/* Preview Table */}
                <div className="border border-slate-800 rounded-2xl overflow-hidden bg-slate-950">
                  <div className="max-h-[380px] overflow-auto">
                    <table className="w-full text-left border-collapse min-w-[960px]">
                      <thead className="sticky top-0 z-10 bg-slate-900 text-slate-400 text-[11px] uppercase border-b border-slate-800">
                        <tr>
                          <th className="p-3 w-14">Row #</th>
                          <th className="p-3 w-20">Thumbnail</th>
                          <th className="p-3 w-44">Image Title</th>
                          <th className="p-3 min-w-[230px]">Image URL</th>
                          <th className="p-3 w-36">Category</th>
                          <th className="p-3 w-32">Event Date</th>
                          <th className="p-3 w-28">Visibility</th>
                          <th className="p-3 w-48">Validation Status</th>
                        </tr>
                      </thead>
                      <tbody className="divide-y divide-slate-900">
                        {filteredRows.map((row) => {
                          const badge = STATUS_BADGE_MAP[row.status];
                          const previewSrc = row.normalizedUrl || row.imageUrl;
                          const canShowThumb =
                            previewSrc.startsWith("https://") && !brokenThumbs[row.rowNumber];
                          return (
                            <tr key={row.rowNumber} className="hover:bg-slate-900/50 align-top">
                              <td className="p-2.5 font-mono text-slate-400">{row.rowNumber}</td>
                              <td className="p-2.5">
                                {canShowThumb ? (
                                  <img
                                    src={previewSrc}
                                    alt={row.altText || row.title}
                                    referrerPolicy="no-referrer"
                                    onError={() =>
                                      setBrokenThumbs((prev) => ({
                                        ...prev,
                                        [row.rowNumber]: true,
                                      }))
                                    }
                                    className="w-12 h-12 rounded-lg object-cover border border-slate-700 bg-slate-900"
                                  />
                                ) : (
                                  <div className="w-12 h-12 rounded-lg bg-slate-900 border border-slate-800 flex items-center justify-center text-slate-600">
                                    <ImageIcon size={16} />
                                  </div>
                                )}
                              </td>
                              <td className="p-2.5">
                                <input
                                  type="text"
                                  value={row.title}
                                  disabled={importing}
                                  onChange={(e) =>
                                    updatePreviewRow(row.rowNumber, { title: e.target.value })
                                  }
                                  className="w-full px-2 py-1.5 rounded-lg bg-slate-900 border border-slate-800 focus:border-amber-400 text-white text-xs"
                                />
                              </td>
                              <td className="p-2.5">
                                <input
                                  type="text"
                                  value={row.imageUrl}
                                  disabled={importing}
                                  onChange={(e) =>
                                    updatePreviewRow(row.rowNumber, { imageUrl: e.target.value })
                                  }
                                  className="w-full px-2 py-1.5 rounded-lg bg-slate-900 border border-slate-800 focus:border-amber-400 text-slate-200 font-mono text-[11px]"
                                />
                              </td>
                              <td className="p-2.5">
                                <input
                                  type="text"
                                  value={row.category}
                                  disabled={importing}
                                  onChange={(e) =>
                                    updatePreviewRow(row.rowNumber, { category: e.target.value })
                                  }
                                  className="w-full px-2 py-1.5 rounded-lg bg-slate-900 border border-slate-800 focus:border-amber-400 text-slate-200 text-xs"
                                />
                              </td>
                              <td className="p-2.5">
                                <input
                                  type="text"
                                  value={row.eventDate}
                                  disabled={importing}
                                  placeholder="YYYY-MM-DD"
                                  onChange={(e) =>
                                    updatePreviewRow(row.rowNumber, { eventDate: e.target.value })
                                  }
                                  className="w-full px-2 py-1.5 rounded-lg bg-slate-900 border border-slate-800 focus:border-amber-400 text-slate-200 font-mono text-[11px]"
                                />
                              </td>
                              <td className="p-2.5">
                                <select
                                  value={row.visibility}
                                  disabled={importing}
                                  onChange={(e) =>
                                    updatePreviewRow(row.rowNumber, {
                                      visibility: e.target.value as GalleryVisibility,
                                    })
                                  }
                                  className="w-full px-2 py-1.5 rounded-lg bg-slate-900 border border-slate-800 text-white text-xs"
                                >
                                  <option value="Public">Public</option>
                                  <option value="Private">Private</option>
                                </select>
                              </td>
                              <td className="p-2.5 space-y-1">
                                <span
                                  className={`inline-flex items-center gap-1 px-2 py-0.5 rounded-md border font-bold text-[10px] ${badge.bg} ${badge.text} ${badge.border}`}
                                >
                                  {row.status === "Valid" ? (
                                    <CheckCircle2 size={11} />
                                  ) : row.status === "Duplicate Image" ? (
                                    <AlertTriangle size={11} />
                                  ) : (
                                    <XCircle size={11} />
                                  )}
                                  <span>{row.status}</span>
                                </span>
                                <p className="text-[10px] text-slate-400 leading-snug">
                                  {row.reason}
                                </p>
                              </td>
                            </tr>
                          );
                        })}
                      </tbody>
                    </table>
                  </div>
                </div>
              </div>
            )}

            {/* Step 5: Progress Bar */}
            {importing && progress && (
              <div className="p-4 rounded-2xl bg-slate-950 border border-emerald-500/35 space-y-2">
                <div className="flex items-center justify-between text-xs font-bold">
                  <span className="text-emerald-300 flex items-center gap-2">
                    <Loader2 size={14} className="animate-spin" />
                    <span>
                      Importing {progress.processed} of {progress.total} valid images...
                    </span>
                  </span>
                  <span className="font-mono text-slate-300">
                    {Math.round((progress.processed / Math.max(1, progress.total)) * 100)}%
                  </span>
                </div>
                <div className="h-2.5 rounded-full bg-slate-900 overflow-hidden">
                  <div
                    className="h-full bg-emerald-500 transition-all duration-300"
                    style={{
                      width: `${Math.round((progress.processed / Math.max(1, progress.total)) * 100)}%`,
                    }}
                  />
                </div>
              </div>
            )}

            {/* Step 6: Final Import Report */}
            {finalReport && (
              <div className="space-y-4">
                <div className="p-5 rounded-2xl bg-emerald-950/40 border border-emerald-500/40 space-y-4">
                  <div className="flex flex-wrap items-center justify-between gap-3">
                    <div className="flex items-center gap-2.5">
                      <CheckCircle2 size={22} className="text-emerald-400" />
                      <div>
                        <h4 className="text-sm font-black text-white">
                          Bulk Import Completed — Batch {finalReport.importBatchId}
                        </h4>
                        <p className="text-[11px] text-emerald-200/80">
                          File: {finalReport.batchRecord.fileName} · Imported by {finalReport.batchRecord.importedBy}
                        </p>
                      </div>
                    </div>
                    <button
                      type="button"
                      onClick={resetWorkflow}
                      className="px-3.5 py-2 rounded-xl bg-slate-900 hover:bg-slate-800 border border-slate-700 text-slate-200 font-bold cursor-pointer"
                    >
                      Import Another Excel File
                    </button>
                  </div>

                  <div className="grid grid-cols-2 sm:grid-cols-5 gap-3">
                    <div className="p-3 rounded-xl bg-slate-950 border border-emerald-500/30">
                      <div className="text-[11px] text-slate-400">Successfully Imported</div>
                      <div className="text-xl font-black text-emerald-300">
                        {finalReport.importedCount}
                      </div>
                    </div>
                    <div className="p-3 rounded-xl bg-slate-950 border border-rose-500/30">
                      <div className="text-[11px] text-slate-400">Failed</div>
                      <div className="text-xl font-black text-rose-300">
                        {finalReport.failedCount}
                      </div>
                    </div>
                    <div className="p-3 rounded-xl bg-slate-950 border border-slate-700">
                      <div className="text-[11px] text-slate-400">Skipped</div>
                      <div className="text-xl font-black text-slate-200">
                        {finalReport.skippedCount}
                      </div>
                    </div>
                    <div className="p-3 rounded-xl bg-slate-950 border border-amber-500/30">
                      <div className="text-[11px] text-slate-400">Duplicates</div>
                      <div className="text-xl font-black text-amber-300">
                        {finalReport.duplicateCount}
                      </div>
                    </div>
                    <div className="p-3 rounded-xl bg-slate-950 border border-sky-500/30">
                      <div className="text-[11px] text-slate-400">Total Processed</div>
                      <div className="text-xl font-black text-sky-300">
                        {finalReport.totalProcessed}
                      </div>
                    </div>
                  </div>
                </div>

                {finalReport.rowReports.length > 0 && (
                  <div className="border border-slate-800 rounded-2xl overflow-hidden bg-slate-950 max-h-64 overflow-y-auto">
                    <table className="w-full text-left border-collapse text-xs">
                      <thead className="sticky top-0 bg-slate-900 text-slate-400 border-b border-slate-800">
                        <tr>
                          <th className="p-2.5">Row #</th>
                          <th className="p-2.5">Title</th>
                          <th className="p-2.5">Image URL</th>
                          <th className="p-2.5">Outcome</th>
                          <th className="p-2.5">Details</th>
                        </tr>
                      </thead>
                      <tbody className="divide-y divide-slate-900">
                        {finalReport.rowReports.map((rep) => (
                          <tr key={`${rep.rowNumber}_${rep.imageUrl}`}>
                            <td className="p-2.5 font-mono text-slate-500">{rep.rowNumber}</td>
                            <td className="p-2.5 font-semibold text-white">{rep.title}</td>
                            <td className="p-2.5 font-mono text-[10px] text-slate-400 max-w-[260px] truncate">
                              {rep.imageUrl || "—"}
                            </td>
                            <td className="p-2.5">
                              <span
                                className={`px-2 py-0.5 rounded font-bold text-[10px] uppercase ${
                                  rep.status === "imported"
                                    ? "bg-emerald-500/20 text-emerald-300"
                                    : rep.status === "duplicate"
                                    ? "bg-amber-500/20 text-amber-300"
                                    : "bg-rose-500/20 text-rose-300"
                                }`}
                              >
                                {rep.status}
                              </span>
                            </td>
                            <td className="p-2.5 text-slate-400">{rep.reason || "—"}</td>
                          </tr>
                        ))}
                      </tbody>
                    </table>
                  </div>
                )}
              </div>
            )}
          </div>

          {/* Footer */}
          <div className="p-5 sm:p-6 border-t border-slate-800 flex flex-wrap items-center justify-between gap-3 bg-slate-950/70">
            <span className="text-[11px] text-slate-400">
              All validated images are stored in the existing Gallery database and appear automatically on the public Gallery page when set to Public.
            </span>
            <div className="flex items-center gap-2.5">
              <button
                type="button"
                disabled={importing}
                onClick={onClose}
                className="px-4 py-2 rounded-xl bg-slate-800 hover:bg-slate-700 text-slate-300 text-xs font-bold cursor-pointer disabled:opacity-40"
              >
                {finalReport ? "Done & View Gallery" : "Close"}
              </button>
              {!finalReport && (
                <button
                  type="button"
                  disabled={importing || revalidating || parsing || summary.readyCount === 0}
                  onClick={() => void handleImportValidImages()}
                  className="px-5 py-2.5 rounded-xl bg-emerald-500 hover:bg-emerald-400 text-slate-950 text-xs font-black inline-flex items-center gap-2 cursor-pointer disabled:opacity-40 shadow-lg shadow-emerald-500/20"
                >
                  {importing ? <Loader2 size={14} className="animate-spin" /> : <Upload size={14} />}
                  <span>
                    {importing
                      ? "IMPORTING..."
                      : `IMPORT ALL VALID IMAGES (${summary.readyCount})`}
                  </span>
                </button>
              )}
            </div>
          </div>
        </motion.div>
      </div>
    </AnimatePresence>
  );
};
