import React, { useEffect, useMemo, useState } from "react";
import * as XLSX from "xlsx";
import { AnimatePresence, motion } from "framer-motion";
import {
  AlertTriangle,
  CheckCircle2,
  Download,
  FileSpreadsheet,
  Image as ImageIcon,
  Loader2,
  Upload,
  User,
  X,
} from "lucide-react";
import { resolveMediaUrl } from "../../lib/api";
import {
  BulkPhotoImportResponse,
  adminBulkImportCadetPhotos,
  normalizeSubmittedPhotoUrl,
} from "../../services/centralCadetService";
import { CentralCadetRecord } from "../../types/centralCadet";

interface ParsedExcelRow {
  rowIndex: number;
  cells: Record<string, string>;
}

interface CadetPhotoExcelModalProps {
  open: boolean;
  onClose: () => void;
  centralCadets: CentralCadetRecord[];
  onCompleted: (result: BulkPhotoImportResponse, updatedRecords: CentralCadetRecord[]) => Promise<void> | void;
  showNotification: (msg: string, type?: "success" | "error" | "info") => void;
}

function normalizeHeaderKey(h: string): string {
  return String(h || "")
    .toLowerCase()
    .replace(/[\s._-]+/g, " ")
    .trim();
}

function guessColumns(headers: string[]): {
  cadetNumberCol: string;
  exCadetNumberCol: string;
  fullNameCol: string;
  imageUrlCol: string;
} {
  let cadetNumberCol = "";
  let exCadetNumberCol = "";
  let fullNameCol = "";
  let imageUrlCol = "";

  for (const h of headers) {
    const n = normalizeHeaderKey(h);
    if (!cadetNumberCol && /^(cadet ?no|cadet ?number|official ?cadet ?number|cadet ?id|reg ?no|roll|id)$/.test(n)) {
      cadetNumberCol = h;
      continue;
    }
    if (!exCadetNumberCol && /^(ex ?cadet ?no|ex ?cadet ?number|ex ?no)$/.test(n)) {
      exCadetNumberCol = h;
      continue;
    }
    if (!fullNameCol && /^(full ?name|name|cadet ?name|english ?name)$/.test(n)) {
      fullNameCol = h;
      continue;
    }
    if (
      !imageUrlCol &&
      /(image ?url|image ?link|photo ?url|photo ?link|profile ?photo|img ?url|picture ?url|photo|image|img|avatar|url|link)/.test(n)
    ) {
      imageUrlCol = h;
    }
  }

  // Secondary fuzzy pass if strict exact patterns didn't match
  if (!cadetNumberCol) {
    cadetNumberCol =
      headers.find((h) => /cadet|number|roll|id/i.test(h) && !/photo|image|url|link|ex/i.test(h)) || "";
  }
  if (!fullNameCol) {
    fullNameCol = headers.find((h) => /name/i.test(h) && !/file|user/i.test(h)) || "";
  }
  if (!imageUrlCol) {
    imageUrlCol =
      headers.find((h) => /image|photo|pic|img|url|link|src/i.test(h)) || "";
  }

  return { cadetNumberCol, exCadetNumberCol, fullNameCol, imageUrlCol };
}

function extractSheetRows(wb: XLSX.WorkBook, sheetName: string): {
  headers: string[];
  rows: ParsedExcelRow[];
} {
  const ws = wb.Sheets[sheetName];
  if (!ws || !ws["!ref"]) return { headers: [], rows: [] };
  const range = XLSX.utils.decode_range(ws["!ref"]);

  const rawHeaders: string[] = [];
  const seenHeaders = new Map<string, number>();
  for (let c = range.s.c; c <= range.e.c; c++) {
    const addr = XLSX.utils.encode_cell({ r: range.s.r, c });
    const cell = ws[addr];
    const base = String(cell?.w ?? cell?.v ?? `Column_${c + 1}`).trim() || `Column_${c + 1}`;
    const count = (seenHeaders.get(base) || 0) + 1;
    seenHeaders.set(base, count);
    rawHeaders.push(count === 1 ? base : `${base} (${count})`);
  }

  const rows: ParsedExcelRow[] = [];
  for (let r = range.s.r + 1; r <= range.e.r; r++) {
    const cells: Record<string, string> = {};
    let hasValue = false;

    for (let c = range.s.c; c <= range.e.c; c++) {
      const header = rawHeaders[c - range.s.c];
      const addr = XLSX.utils.encode_cell({ r, c });
      const cell = ws[addr] as XLSX.CellObject | undefined;
      if (!cell) {
        cells[header] = "";
        continue;
      }

      // Prefer Excel hyperlink target when the cell stores a clickable hyperlink or HYPERLINK() formula
      let extracted = "";
      if (cell.l && typeof cell.l.Target === "string" && cell.l.Target.trim()) {
        extracted = cell.l.Target.trim();
      } else if (typeof cell.f === "string") {
        const hyperMatch = cell.f.match(/HYPERLINK\(\s*"([^"]+)"/i);
        if (hyperMatch?.[1]) {
          extracted = hyperMatch[1].trim();
        }
      }

      if (!extracted) {
        extracted = String(cell.v ?? cell.w ?? "").trim();
      }

      if (extracted) hasValue = true;
      cells[header] = extracted;
    }

    if (hasValue) {
      rows.push({
        rowIndex: r + 1,
        cells,
      });
    }
  }

  return { headers: rawHeaders, rows };
}

export function downloadSampleCadetPhotoExcel(centralCadets: CentralCadetRecord[]) {
  const sourceRows =
    centralCadets.length > 0
      ? centralCadets.map((rec) => ({
          "Cadet Number": rec.cadetNumber || "",
          "Official Cadet Number": rec.officialCadetNumber || rec.cadetNumber || "",
          "Ex-Cadet Number": rec.exCadetNumber || "",
          "Full Name": rec.fullName || "",
          Batch: rec.batch || "",
          "Image URL": rec.currentPhotoUrl || rec.originalPhotoUrl || rec.profilePhotoUrl || "",
        }))
      : [
          {
            "Cadet Number": "23154352",
            "Official Cadet Number": "23154352",
            "Ex-Cadet Number": "",
            "Full Name": "Sajon Dey",
            Batch: "2023",
            "Image URL": "https://example.com/cadets/23154352.jpg",
          },
          {
            "Cadet Number": "26154370",
            "Official Cadet Number": "26154370",
            "Ex-Cadet Number": "",
            "Full Name": "Sample Cadet",
            Batch: "2026",
            "Image URL": "https://example.com/cadets/26154370.jpg",
          },
        ];

  const ws = XLSX.utils.json_to_sheet(sourceRows);
  ws["!cols"] = [
    { wch: 16 },
    { wch: 20 },
    { wch: 18 },
    { wch: 28 },
    { wch: 12 },
    { wch: 56 },
  ];
  const wb = XLSX.utils.book_new();
  XLSX.utils.book_append_sheet(wb, ws, "Cadet_Image_Links");
  XLSX.writeFile(wb, `BNCC_Cadet_Photos_Sample_${new Date().toISOString().slice(0, 10)}.xlsx`);
}

export const CadetPhotoExcelModal: React.FC<CadetPhotoExcelModalProps> = ({
  open,
  onClose,
  centralCadets,
  onCompleted,
  showNotification,
}) => {
  const [workbook, setWorkbook] = useState<XLSX.WorkBook | null>(null);
  const [sheetNames, setSheetNames] = useState<string[]>([]);
  const [selectedSheet, setSelectedSheet] = useState<string>("");
  const [fileName, setFileName] = useState<string>("");
  const [headers, setHeaders] = useState<string[]>([]);
  const [rows, setRows] = useState<ParsedExcelRow[]>([]);

  const [cadetNumberCol, setCadetNumberCol] = useState<string>("");
  const [exCadetNumberCol, setExCadetNumberCol] = useState<string>("");
  const [fullNameCol, setFullNameCol] = useState<string>("");
  const [imageUrlCol, setImageUrlCol] = useState<string>("");
  const [overwriteExisting, setOverwriteExisting] = useState<boolean>(true);
  const [submitting, setSubmitting] = useState<boolean>(false);
  const [brokenPreviewRows, setBrokenPreviewRows] = useState<Record<number, boolean>>({});
  const [uploadReport, setUploadReport] = useState<BulkPhotoImportResponse | null>(null);

  useEffect(() => {
    if (!open) {
      setBrokenPreviewRows({});
      setUploadReport(null);
    }
  }, [open]);

  const applySheet = (wb: XLSX.WorkBook, sheet: string) => {
    const parsed = extractSheetRows(wb, sheet);
    setSelectedSheet(sheet);
    setHeaders(parsed.headers);
    setRows(parsed.rows);
    const guessed = guessColumns(parsed.headers);
    setCadetNumberCol(guessed.cadetNumberCol);
    setExCadetNumberCol(guessed.exCadetNumberCol);
    setFullNameCol(guessed.fullNameCol);
    setImageUrlCol(guessed.imageUrlCol);
    setBrokenPreviewRows({});
    setUploadReport(null);
  };

  const handleFileChange = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    e.target.value = "";
    if (!file) return;
    try {
      const buf = await file.arrayBuffer();
      const wb = XLSX.read(buf, { type: "array" });
      if (!wb.SheetNames || wb.SheetNames.length === 0) {
        showNotification("নির্বাচিত Excel ফাইলে কোনো শীট পাওয়া যায়নি", "error");
        return;
      }
      setWorkbook(wb);
      setSheetNames(wb.SheetNames);
      setFileName(file.name);
      applySheet(wb, wb.SheetNames[0]);
    } catch (err: any) {
      showNotification(err?.message || "Excel ফাইল পড়তে সমস্যা হয়েছে", "error");
    }
  };

  // Lookup indexes matching backend matching rules for live preview
  const lookupIndexes = useMemo(() => {
    const byCadetNo = new Map<string, CentralCadetRecord>();
    const byExNo = new Map<string, CentralCadetRecord>();
    const byNameCounts = new Map<string, CentralCadetRecord[]>();

    for (const rec of centralCadets) {
      [rec.cadetNumber, rec.officialCadetNumber, rec.linkedProfileCadetNumber, rec.internalRecordId]
        .filter(Boolean)
        .forEach((n) => byCadetNo.set(String(n).trim().toUpperCase(), rec));
      if (rec.exCadetNumber) {
        byExNo.set(rec.exCadetNumber.trim().toUpperCase(), rec);
      }
      const cleanName = String(rec.fullName || "")
        .toLowerCase()
        .replace(/\s+/g, " ")
        .trim();
      if (cleanName) {
        const list = byNameCounts.get(cleanName) || [];
        list.push(rec);
        byNameCounts.set(cleanName, list);
      }
    }
    return { byCadetNo, byExNo, byNameCounts };
  }, [centralCadets]);

  const previewRows = useMemo(() => {
    return rows.map((row) => {
      const cadetNumber = cadetNumberCol ? (row.cells[cadetNumberCol] || "").trim() : "";
      const exCadetNumber = exCadetNumberCol ? (row.cells[exCadetNumberCol] || "").trim() : "";
      const fullName = fullNameCol ? (row.cells[fullNameCol] || "").trim() : "";
      const rawUrl = imageUrlCol ? (row.cells[imageUrlCol] || "").trim() : "";
      const normalizedUrl = normalizeSubmittedPhotoUrl(rawUrl);

      let matched: CentralCadetRecord | undefined;
      if (cadetNumber && lookupIndexes.byCadetNo.has(cadetNumber.toUpperCase())) {
        matched = lookupIndexes.byCadetNo.get(cadetNumber.toUpperCase());
      } else if (exCadetNumber && lookupIndexes.byExNo.has(exCadetNumber.toUpperCase())) {
        matched = lookupIndexes.byExNo.get(exCadetNumber.toUpperCase());
      } else if (cadetNumber && lookupIndexes.byExNo.has(cadetNumber.toUpperCase())) {
        matched = lookupIndexes.byExNo.get(cadetNumber.toUpperCase());
      } else if (fullName) {
        const cleanName = fullName.toLowerCase().replace(/\s+/g, " ").trim();
        const hits = lookupIndexes.byNameCounts.get(cleanName) || [];
        if (hits.length === 1) matched = hits[0];
      }

      const prevPhoto = matched
        ? String(matched.currentPhotoUrl || matched.originalPhotoUrl || matched.profilePhotoUrl || "").trim()
        : "";

      let status: "ready" | "unchanged" | "unmatched" | "invalid_url" = "ready";
      if (!normalizedUrl) {
        status = "invalid_url";
      } else if (!matched) {
        status = "unmatched";
      } else if (prevPhoto === normalizedUrl || (prevPhoto && !overwriteExisting)) {
        status = "unchanged";
      }

      return {
        rowIndex: row.rowIndex,
        cadetNumber,
        exCadetNumber,
        fullName,
        rawUrl,
        normalizedUrl,
        matched,
        prevPhoto,
        status,
      };
    });
  }, [rows, cadetNumberCol, exCadetNumberCol, fullNameCol, imageUrlCol, lookupIndexes, overwriteExisting]);

  const summary = useMemo(() => {
    return {
      total: previewRows.length,
      ready: previewRows.filter((r) => r.status === "ready").length,
      unchanged: previewRows.filter((r) => r.status === "unchanged").length,
      unmatched: previewRows.filter((r) => r.status === "unmatched").length,
      invalid: previewRows.filter((r) => r.status === "invalid_url").length,
    };
  }, [previewRows]);

  const handleApplyUpload = async () => {
    if (previewRows.length === 0) {
      showNotification("প্রথমে একটি Excel ফাইল নির্বাচন করুন", "error");
      return;
    }
    if (!imageUrlCol || (!cadetNumberCol && !exCadetNumberCol && !fullNameCol)) {
      showNotification("অনুগ্রহ করে Cadet Identifier এবং Image URL কলাম নির্বাচন করুন", "error");
      return;
    }
    setSubmitting(true);
    try {
      const items = previewRows.map((r) => ({
        rowIndex: r.rowIndex,
        internalRecordId: r.matched?.internalRecordId,
        cadetNumber: r.cadetNumber,
        exCadetNumber: r.exCadetNumber,
        fullName: r.fullName,
        imageUrl: r.normalizedUrl || r.rawUrl,
      }));
      const res = await adminBulkImportCadetPhotos({
        items,
        fileName: fileName || "Cadet_Photos.xlsx",
        overwriteExisting,
      });
      setUploadReport(res);
      await onCompleted(res, res.updatedRecords || []);
      showNotification(
        `${res.updatedCount} জন ক্যাডেটের ছবি Central Cadet Database-এ সফলভাবে সংরক্ষণ করা হয়েছে!`,
        res.updatedCount > 0 ? "success" : "info"
      );
    } catch (err: any) {
      showNotification(err?.message || "Excel থেকে ছবি আপডেট করতে সমস্যা হয়েছে", "error");
    } finally {
      setSubmitting(false);
    }
  };

  if (!open) return null;

  return (
    <AnimatePresence>
      <div className="fixed inset-0 z-50 flex items-center justify-center p-4 bg-black/80 backdrop-blur-sm">
        <motion.div
          initial={{ scale: 0.96, opacity: 0 }}
          animate={{ scale: 1, opacity: 1 }}
          exit={{ scale: 0.96, opacity: 0 }}
          className="bg-slate-900 border border-emerald-500/35 rounded-3xl max-w-5xl w-full max-h-[92vh] flex flex-col overflow-hidden shadow-2xl"
        >
          {/* Header */}
          <div className="p-5 sm:p-6 border-b border-slate-800 flex flex-wrap items-center justify-between gap-3 bg-slate-950/60">
            <div className="flex items-center gap-3">
              <div className="p-2.5 rounded-2xl bg-emerald-500/15 border border-emerald-500/30 text-emerald-300">
                <FileSpreadsheet size={20} />
              </div>
              <div>
                <h3 className="text-base font-extrabold text-white">
                  Excel দিয়ে ক্যাডেট ছবির লিংক আপলোড (Central Cadet Database)
                </h3>
                <p className="text-xs text-slate-400">
                  Excel / CSV ফাইলের Image URL লিংকগুলো স্বয়ংক্রিয়ভাবে ক্যাডেট নম্বর বা নাম অনুযায়ী Central DB ও ডিরেক্টরিতে যুক্ত হবে।
                </p>
              </div>
            </div>
            <button
              type="button"
              onClick={onClose}
              className="p-2 rounded-xl text-slate-400 hover:text-white hover:bg-slate-800 cursor-pointer"
              aria-label="Close modal"
            >
              <X size={18} />
            </button>
          </div>

          {/* Body */}
          <div className="p-5 sm:p-6 overflow-y-auto space-y-5 text-xs flex-1">
            {/* Step 1: Sample Excel & File Picker */}
            <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
              <div className="p-4 rounded-2xl bg-slate-950 border border-slate-800 flex flex-col justify-between gap-3">
                <div className="space-y-1">
                  <p className="font-bold text-amber-300 flex items-center gap-1.5">
                    <Download size={14} />
                    <span>১. স্যাম্পল Excel ফাইল (Sample Template)</span>
                  </p>
                  <p className="text-slate-400 leading-relaxed">
                    আপনার ডাটাবেজের বর্তমান ক্যাডেটদের তালিকা সহ স্যাম্পল Excel ডাউনলোড করে <span className="font-mono text-slate-200">Image URL</span> কলামে ছবির লিংক বসিয়ে আপলোড করতে পারেন।
                  </p>
                </div>
                <button
                  type="button"
                  onClick={() => downloadSampleCadetPhotoExcel(centralCadets)}
                  className="px-4 py-2.5 rounded-xl bg-amber-400/15 hover:bg-amber-400/25 border border-amber-400/35 text-amber-300 font-bold inline-flex items-center justify-center gap-2 cursor-pointer"
                >
                  <Download size={14} />
                  <span>স্যাম্পল Excel ডাউনলোড করুন (.xlsx)</span>
                </button>
              </div>

              <label className="p-4 rounded-2xl bg-slate-950 border-2 border-dashed border-emerald-500/35 hover:border-emerald-400/60 transition-colors flex flex-col items-center justify-center text-center gap-2 cursor-pointer">
                <Upload size={24} className="text-emerald-400" />
                <span className="font-extrabold text-white">
                  {fileName ? `নির্বাচিত ফাইল: ${fileName}` : "২. ছবির লিংকসহ Excel ফাইল নির্বাচন করুন"}
                </span>
                <span className="text-[11px] text-slate-400">
                  সমর্থিত ফরম্যাট: .xlsx, .xls, .csv (হাইপারলিংক ও ডাইরেক্ট URL সমর্থিত)
                </span>
                <input
                  type="file"
                  accept=".xlsx,.xls,.csv"
                  onChange={handleFileChange}
                  className="hidden"
                />
              </label>
            </div>

            {/* Step 2: Column Mapping */}
            {headers.length > 0 && (
              <div className="p-4 rounded-2xl bg-slate-950 border border-slate-800 space-y-4">
                <div className="flex flex-wrap items-center justify-between gap-3">
                  <p className="font-bold text-white flex items-center gap-2">
                    <ImageIcon size={15} className="text-emerald-400" />
                    <span>কলাম ম্যাপিং ও অপশন ({rows.length}টি সারি পাওয়া গেছে)</span>
                  </p>
                  {sheetNames.length > 1 && (
                    <div className="flex items-center gap-2">
                      <span className="text-slate-400 font-bold">Sheet:</span>
                      <select
                        value={selectedSheet}
                        onChange={(e) => workbook && applySheet(workbook, e.target.value)}
                        className="px-2.5 py-1.5 rounded-lg bg-slate-900 border border-slate-700 text-white"
                      >
                        {sheetNames.map((s) => (
                          <option key={s} value={s}>
                            {s}
                          </option>
                        ))}
                      </select>
                    </div>
                  )}
                </div>

                <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-3">
                  <div>
                    <label className="block text-slate-300 font-bold mb-1">
                      Cadet Number কলাম *
                    </label>
                    <select
                      value={cadetNumberCol}
                      onChange={(e) => setCadetNumberCol(e.target.value)}
                      className="w-full p-2 rounded-xl bg-slate-900 border border-slate-700 text-white"
                    >
                      <option value="">-- নির্বাচন করুন --</option>
                      {headers.map((h) => (
                        <option key={h} value={h}>
                          {h}
                        </option>
                      ))}
                    </select>
                  </div>

                  <div>
                    <label className="block text-slate-300 font-bold mb-1">
                      Ex-Cadet Number কলাম
                    </label>
                    <select
                      value={exCadetNumberCol}
                      onChange={(e) => setExCadetNumberCol(e.target.value)}
                      className="w-full p-2 rounded-xl bg-slate-900 border border-slate-700 text-white"
                    >
                      <option value="">-- ঐচ্ছিক --</option>
                      {headers.map((h) => (
                        <option key={h} value={h}>
                          {h}
                        </option>
                      ))}
                    </select>
                  </div>

                  <div>
                    <label className="block text-slate-300 font-bold mb-1">
                      Full Name কলাম (বিকল্প ম্যাচ)
                    </label>
                    <select
                      value={fullNameCol}
                      onChange={(e) => setFullNameCol(e.target.value)}
                      className="w-full p-2 rounded-xl bg-slate-900 border border-slate-700 text-white"
                    >
                      <option value="">-- ঐচ্ছিক --</option>
                      {headers.map((h) => (
                        <option key={h} value={h}>
                          {h}
                        </option>
                      ))}
                    </select>
                  </div>

                  <div>
                    <label className="block text-emerald-300 font-bold mb-1">
                      Image URL / Link কলাম *
                    </label>
                    <select
                      value={imageUrlCol}
                      onChange={(e) => setImageUrlCol(e.target.value)}
                      className="w-full p-2 rounded-xl bg-slate-900 border border-emerald-500/40 text-white"
                    >
                      <option value="">-- নির্বাচন করুন --</option>
                      {headers.map((h) => (
                        <option key={h} value={h}>
                          {h}
                        </option>
                      ))}
                    </select>
                  </div>
                </div>

                <label className="inline-flex items-center gap-2 text-slate-300 cursor-pointer select-none pt-1">
                  <input
                    type="checkbox"
                    checked={overwriteExisting}
                    onChange={(e) => setOverwriteExisting(e.target.checked)}
                    className="rounded border-slate-600 bg-slate-900 text-emerald-500"
                  />
                  <span>আগে থেকে থাকা ছবিগুলোও নতুন Excel লিংক দিয়ে আপডেট (Overwrite) করুন</span>
                </label>
              </div>
            )}

            {/* Step 3: Live Preview Table */}
            {previewRows.length > 0 && (
              <div className="space-y-3">
                <div className="flex flex-wrap items-center gap-2">
                  <span className="px-2.5 py-1 rounded-lg bg-slate-800 text-slate-200 font-bold">
                    মোট সারি: {summary.total}
                  </span>
                  <span className="px-2.5 py-1 rounded-lg bg-emerald-500/15 border border-emerald-500/30 text-emerald-300 font-bold">
                    আপডেট হবে: {summary.ready}
                  </span>
                  <span className="px-2.5 py-1 rounded-lg bg-sky-500/15 border border-sky-500/30 text-sky-300 font-bold">
                    অপরিবর্তিত: {summary.unchanged}
                  </span>
                  <span className="px-2.5 py-1 rounded-lg bg-amber-500/15 border border-amber-500/30 text-amber-300 font-bold">
                    ম্যাচ পাওয়া যায়নি: {summary.unmatched}
                  </span>
                  <span className="px-2.5 py-1 rounded-lg bg-rose-500/15 border border-rose-500/30 text-rose-300 font-bold">
                    ভুল/খালি লিংক: {summary.invalid}
                  </span>
                </div>

                <div className="border border-slate-800 rounded-2xl overflow-hidden bg-slate-950">
                  <div className="max-h-72 overflow-y-auto">
                    <table className="w-full text-left border-collapse">
                      <thead className="sticky top-0 bg-slate-900 text-slate-400 text-[11px] uppercase border-b border-slate-800">
                        <tr>
                          <th className="p-3">#</th>
                          <th className="p-3">Excel শনাক্তকারী</th>
                          <th className="p-3">Central DB ক্যাডেট</th>
                          <th className="p-3">নতুন ছবির প্রিভিউ</th>
                          <th className="p-3">Image URL</th>
                          <th className="p-3">অবস্থা</th>
                        </tr>
                      </thead>
                      <tbody className="divide-y divide-slate-900">
                        {previewRows.slice(0, 200).map((row) => (
                          <tr key={row.rowIndex} className="hover:bg-slate-900/50">
                            <td className="p-3 font-mono text-slate-500">{row.rowIndex}</td>
                            <td className="p-3">
                              <div className="font-mono text-amber-300 font-bold">
                                {row.cadetNumber || row.exCadetNumber || "—"}
                              </div>
                              {row.fullName && (
                                <div className="text-[11px] text-slate-400">{row.fullName}</div>
                              )}
                            </td>
                            <td className="p-3">
                              {row.matched ? (
                                <div>
                                  <div className="font-bold text-white">{row.matched.fullName}</div>
                                  <div className="text-[10px] font-mono text-slate-400">
                                    #{row.matched.cadetNumber} · Batch {row.matched.batch || "—"}
                                  </div>
                                </div>
                              ) : (
                                <span className="text-amber-400 font-semibold">ম্যাচ নেই</span>
                              )}
                            </td>
                            <td className="p-3">
                              {row.normalizedUrl && !brokenPreviewRows[row.rowIndex] ? (
                                <img
                                  src={resolveMediaUrl(row.normalizedUrl)}
                                  alt={row.matched?.fullName || "Preview"}
                                  referrerPolicy="no-referrer"
                                  onError={() =>
                                    setBrokenPreviewRows((prev) => ({
                                      ...prev,
                                      [row.rowIndex]: true,
                                    }))
                                  }
                                  className="w-10 h-10 rounded-lg object-cover object-top border border-emerald-500/40 bg-slate-900"
                                />
                              ) : (
                                <div className="w-10 h-10 rounded-lg bg-slate-900 border border-slate-800 flex items-center justify-center text-slate-600">
                                  <User size={16} />
                                </div>
                              )}
                            </td>
                            <td className="p-3 max-w-[240px]">
                              <div
                                className="font-mono text-[10px] text-slate-300 truncate"
                                title={row.normalizedUrl || row.rawUrl}
                              >
                                {row.normalizedUrl || row.rawUrl || "—"}
                              </div>
                              {brokenPreviewRows[row.rowIndex] && (
                                <span className="text-[10px] text-amber-400 inline-flex items-center gap-1 mt-0.5">
                                  <AlertTriangle size={10} /> প্রিভিউ লোড হয়নি (তবু সেভ করা যাবে)
                                </span>
                              )}
                            </td>
                            <td className="p-3">
                              {row.status === "ready" && (
                                <span className="px-2 py-0.5 rounded bg-emerald-500/20 text-emerald-300 border border-emerald-500/30 font-bold text-[10px]">
                                  আপডেট হবে
                                </span>
                              )}
                              {row.status === "unchanged" && (
                                <span className="px-2 py-0.5 rounded bg-sky-500/20 text-sky-300 border border-sky-500/30 font-bold text-[10px]">
                                  অপরিবর্তিত
                                </span>
                              )}
                              {row.status === "unmatched" && (
                                <span className="px-2 py-0.5 rounded bg-amber-500/20 text-amber-300 border border-amber-500/30 font-bold text-[10px]">
                                  ক্যাডেট নেই
                                </span>
                              )}
                              {row.status === "invalid_url" && (
                                <span className="px-2 py-0.5 rounded bg-rose-500/20 text-rose-300 border border-rose-500/30 font-bold text-[10px]">
                                  লিংক ত্রুটি
                                </span>
                              )}
                            </td>
                          </tr>
                        ))}
                      </tbody>
                    </table>
                  </div>
                </div>
              </div>
            )}

            {/* Result Summary Banner */}
            {uploadReport && (
              <div className="p-4 rounded-2xl bg-emerald-950/60 border border-emerald-500/40 flex flex-wrap items-center justify-between gap-3">
                <div className="flex items-center gap-2.5 text-emerald-200">
                  <CheckCircle2 size={18} className="text-emerald-400 shrink-0" />
                  <div>
                    <p className="font-bold">
                      আপলোড সম্পন্ন: {uploadReport.updatedCount}টি ক্যাডেট ছবি সংরক্ষিত হয়েছে
                    </p>
                    <p className="text-[11px] text-emerald-200/80">
                      অপরিবর্তিত: {uploadReport.unchangedCount} · ম্যাচ হয়নি: {uploadReport.unmatchedCount} · ভুল লিংক: {uploadReport.invalidCount}
                    </p>
                  </div>
                </div>
              </div>
            )}
          </div>

          {/* Footer */}
          <div className="p-5 sm:p-6 border-t border-slate-800 flex flex-wrap items-center justify-between gap-3 bg-slate-950/60">
            <span className="text-[11px] text-slate-400">
              সকল ছবি স্বয়ংক্রিয়ভাবে Central Cadet Database ও লোকাল ক্যাডেট ডিরেক্টরিতে যুক্ত হবে।
            </span>
            <div className="flex items-center gap-2.5">
              <button
                type="button"
                onClick={onClose}
                className="px-4 py-2 rounded-xl bg-slate-800 hover:bg-slate-700 text-slate-300 text-xs font-bold cursor-pointer"
              >
                বন্ধ করুন
              </button>
              <button
                type="button"
                disabled={submitting || summary.ready === 0}
                onClick={() => void handleApplyUpload()}
                className="px-5 py-2.5 rounded-xl bg-emerald-500 hover:bg-emerald-400 text-slate-950 text-xs font-black inline-flex items-center gap-2 cursor-pointer disabled:opacity-50"
              >
                {submitting ? <Loader2 size={14} className="animate-spin" /> : <Upload size={14} />}
                <span>
                  {submitting
                    ? "সংরক্ষণ হচ্ছে..."
                    : `ছবিগুলো ডাটাবেজে সেভ করুন (${summary.ready})`}
                </span>
              </button>
            </div>
          </div>
        </motion.div>
      </div>
    </AnimatePresence>
  );
};
