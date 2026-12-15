import * as XLSX from "xlsx";
import { formatSerialNumber } from "./bengaliNumbers";
import type { NoticeTableBlock, TableCellData, TableColumnConfig } from "../types/noticeStudio";

export function exportNoticeTableToExcel(
  table: NoticeTableBlock,
  fileName = "BNCC_Notice_Table.xlsx"
): void {
  const headers = table.columns.map((c) => c.label);
  const rows = table.rows.map((row, rIdx) =>
    table.columns.map((col, cIdx) => {
      if (col.isAutoSerial) {
        return formatSerialNumber(rIdx + 1, table.autoSerialBengali);
      }
      return row[cIdx]?.text ?? "";
    })
  );
  const aoa = [headers, ...rows];
  const ws = XLSX.utils.aoa_to_sheet(aoa);
  ws["!cols"] = table.columns.map((c) => ({
    wch: Math.max(10, Math.round((c.widthPercent || 15) * 0.9)),
  }));
  const wb = XLSX.utils.book_new();
  XLSX.utils.book_append_sheet(wb, ws, (table.title || "Notice Table").slice(0, 31));
  XLSX.writeFile(wb, fileName.endsWith(".xlsx") ? fileName : `${fileName}.xlsx`);
}

export async function importExcelFileToNoticeTable(
  file: File,
  options?: { autoSerialBengali?: boolean }
): Promise<NoticeTableBlock> {
  const buf = await file.arrayBuffer();
  const wb = XLSX.read(buf, { type: "array" });
  const firstSheetName = wb.SheetNames[0];
  if (!firstSheetName) {
    throw new Error("The selected spreadsheet does not contain any worksheets.");
  }
  const sheet = wb.Sheets[firstSheetName];
  const aoa = XLSX.utils.sheet_to_json<any[]>(sheet, { header: 1, defval: "" });
  const nonEmptyRows = aoa.filter(
    (r) => Array.isArray(r) && r.some((cell) => String(cell ?? "").trim() !== "")
  );
  if (nonEmptyRows.length === 0) {
    throw new Error("The selected Excel worksheet is empty.");
  }

  const maxCols = Math.min(
    14,
    Math.max(1, ...nonEmptyRows.map((r) => (Array.isArray(r) ? r.length : 1)))
  );
  const headerRow = nonEmptyRows[0] || [];
  const dataRows = nonEmptyRows.slice(1, 300);

  const evenWidth = Math.max(6, Math.floor(100 / maxCols));
  const columns: TableColumnConfig[] = Array.from({ length: maxCols }, (_, i) => {
    const rawLabel = String(headerRow[i] ?? "").trim() || `Column ${i + 1}`;
    const isAutoSerial =
      i === 0 && /^(sl|sr|no|ক্রমিক|নং|serial|#)/i.test(rawLabel);
    return {
      id: `col_${Date.now()}_${i}`,
      label: rawLabel.slice(0, 80),
      widthPercent: i === maxCols - 1 ? 100 - evenWidth * (maxCols - 1) : evenWidth,
      align: isAutoSerial ? "center" : "left",
      isAutoSerial,
    };
  });

  const rows: TableCellData[][] = dataRows.map((rawRow, rIdx) =>
    columns.map((col, cIdx) => ({
      id: `cell_${Date.now()}_${rIdx}_${cIdx}`,
      text: col.isAutoSerial
        ? formatSerialNumber(rIdx + 1, options?.autoSerialBengali ?? true)
        : String(rawRow[cIdx] ?? "").trim().slice(0, 500),
      align: col.align,
    }))
  );

  return {
    id: `tbl_${Date.now()}`,
    title: file.name.replace(/\.(xlsx|xls|csv)$/i, "").slice(0, 100),
    columns,
    rows,
    borderStyle: "solid",
    borderColor: "#1e293b",
    headerBgColor: "#002147",
    headerTextColor: "#ffffff",
    cellPaddingPx: 6,
    rowMinHeightPx: 28,
    autoSerialBengali: options?.autoSerialBengali ?? true,
    repeatHeaderOnPageBreak: true,
  };
}
