import React, { useRef, useState } from "react";
import {
  AlignCenter,
  AlignLeft,
  AlignRight,
  Bold,
  Columns,
  Download,
  FileSpreadsheet,
  Merge,
  Plus,
  Rows,
  Split,
  Table2,
  Trash2,
} from "lucide-react";
import { formatSerialNumber } from "../../../lib/bengaliNumbers";
import {
  exportNoticeTableToExcel,
  importExcelFileToNoticeTable,
} from "../../../lib/noticeExcelHelper";
import type { NoticeTableBlock, TableCellData, TableColumnConfig } from "../../../types/noticeStudio";

interface ExcelTableEditorProps {
  tables: NoticeTableBlock[];
  onChangeTables: (nextTables: NoticeTableBlock[]) => void;
  onNotify: (msg: string, type?: "success" | "error" | "info") => void;
}

export function ExcelTableEditor({ tables, onChangeTables, onNotify }: ExcelTableEditorProps) {
  const [selectedTableIdx, setSelectedTableIdx] = useState(0);
  const [selectedCell, setSelectedCell] = useState<{ row: number; col: number } | null>(null);
  const excelInputRef = useRef<HTMLInputElement | null>(null);

  const activeIdx = Math.min(selectedTableIdx, Math.max(0, tables.length - 1));
  const activeTable = tables[activeIdx];

  const updateTable = (updater: (t: NoticeTableBlock) => NoticeTableBlock) => {
    onChangeTables(tables.map((t, i) => (i === activeIdx ? updater(t) : t)));
  };

  const handleCreateBlankTable = () => {
    const newTbl: NoticeTableBlock = {
      id: `tbl_${Date.now()}`,
      title: `সারণি ${tables.length + 1}`,
      columns: [
        { id: `c_${Date.now()}_1`, label: "ক্রমিক", widthPercent: 12, align: "center", isAutoSerial: true },
        { id: `c_${Date.now()}_2`, label: "নাম / বিষয়", widthPercent: 44, align: "left" },
        { id: `c_${Date.now()}_3`, label: "বিবরণ / নং", widthPercent: 24, align: "center" },
        { id: `c_${Date.now()}_4`, label: "মন্তব্য", widthPercent: 20, align: "center" },
      ],
      rows: [
        [
          { id: `r1c1_${Date.now()}`, text: "০১", align: "center" },
          { id: `r1c2_${Date.now()}`, text: "", align: "left" },
          { id: `r1c3_${Date.now()}`, text: "", align: "center" },
          { id: `r1c4_${Date.now()}`, text: "", align: "center" },
        ],
      ],
      borderStyle: "solid",
      borderColor: "#1e293b",
      headerBgColor: "#002147",
      headerTextColor: "#ffffff",
      cellPaddingPx: 6,
      rowMinHeightPx: 28,
      autoSerialBengali: true,
      repeatHeaderOnPageBreak: true,
    };
    const next = [...tables, newTbl];
    onChangeTables(next);
    setSelectedTableIdx(next.length - 1);
    setSelectedCell({ row: 0, col: 1 });
  };

  const handleImportExcel = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    e.target.value = "";
    if (!file) return;
    try {
      const imported = await importExcelFileToNoticeTable(file);
      const next = [...tables, imported];
      onChangeTables(next);
      setSelectedTableIdx(next.length - 1);
      onNotify(`Imported "${file.name}" (${imported.rows.length} rows).`, "success");
    } catch (err: any) {
      onNotify(err?.message || "Failed to import Excel file", "error");
    }
  };

  const handleDeleteTable = () => {
    if (!activeTable) return;
    const next = tables.filter((_, i) => i !== activeIdx);
    onChangeTables(next);
    setSelectedTableIdx(Math.max(0, activeIdx - 1));
    setSelectedCell(null);
  };

  const addRow = () => {
    if (!activeTable) return;
    updateTable((t) => {
      const nextIdx = t.rows.length + 1;
      const newRow: TableCellData[] = t.columns.map((col, cIdx) => ({
        id: `cell_${Date.now()}_${nextIdx}_${cIdx}`,
        text: col.isAutoSerial ? formatSerialNumber(nextIdx, t.autoSerialBengali) : "",
        align: col.align,
      }));
      return { ...t, rows: [...t.rows, newRow] };
    });
  };

  const deleteSelectedRow = () => {
    if (!activeTable || activeTable.rows.length <= 1) return;
    const rowIdx = selectedCell ? selectedCell.row : activeTable.rows.length - 1;
    updateTable((t) => ({
      ...t,
      rows: t.rows.filter((_, idx) => idx !== rowIdx),
    }));
    setSelectedCell(null);
  };

  const addColumn = () => {
    if (!activeTable || activeTable.columns.length >= 14) return;
    updateTable((t) => {
      const newCol: TableColumnConfig = {
        id: `col_${Date.now()}`,
        label: `কলাম ${t.columns.length + 1}`,
        widthPercent: 15,
        align: "left",
      };
      const newCols = [...t.columns, newCol];
      const normalizedWidth = Math.floor(100 / newCols.length);
      const balancedCols = newCols.map((c, idx) => ({
        ...c,
        widthPercent:
          idx === newCols.length - 1
            ? 100 - normalizedWidth * (newCols.length - 1)
            : normalizedWidth,
      }));
      const newRows = t.rows.map((r, rIdx) => [
        ...r,
        { id: `cell_${Date.now()}_${rIdx}_${newCols.length}`, text: "", align: "left" as const },
      ]);
      return { ...t, columns: balancedCols, rows: newRows };
    });
  };

  const deleteSelectedColumn = () => {
    if (!activeTable || activeTable.columns.length <= 1) return;
    const colIdx = selectedCell ? selectedCell.col : activeTable.columns.length - 1;
    updateTable((t) => {
      const remaining = t.columns.filter((_, i) => i !== colIdx);
      const w = Math.floor(100 / remaining.length);
      const balanced = remaining.map((c, i) => ({
        ...c,
        widthPercent: i === remaining.length - 1 ? 100 - w * (remaining.length - 1) : w,
      }));
      return {
        ...t,
        columns: balanced,
        rows: t.rows.map((r) => r.filter((_, i) => i !== colIdx)),
      };
    });
    setSelectedCell(null);
  };

  const mergeCellRight = () => {
    if (!activeTable || !selectedCell) return;
    const { row, col } = selectedCell;
    const curr = activeTable.rows[row]?.[col];
    if (!curr || curr.hidden) return;
    const span = curr.colSpan || 1;
    const targetCol = col + span;
    if (targetCol >= activeTable.columns.length) return;
    const target = activeTable.rows[row]?.[targetCol];
    if (!target || target.hidden) return;

    updateTable((t) => ({
      ...t,
      rows: t.rows.map((r, rIdx) =>
        rIdx !== row
          ? r
          : r.map((c, cIdx) => {
              if (cIdx === col) {
                return {
                  ...c,
                  colSpan: span + (target.colSpan || 1),
                  text: [c.text, target.text].filter(Boolean).join(" ").trim(),
                };
              }
              if (cIdx === targetCol) {
                return { ...c, hidden: true, colSpan: 1, rowSpan: 1 };
              }
              return c;
            })
      ),
    }));
  };

  const splitSelectedCell = () => {
    if (!activeTable || !selectedCell) return;
    const { row, col } = selectedCell;
    const curr = activeTable.rows[row]?.[col];
    if (!curr) return;
    const spanC = curr.colSpan || 1;
    if (spanC <= 1) return;
    updateTable((t) => ({
      ...t,
      rows: t.rows.map((r, rIdx) =>
        rIdx !== row
          ? r
          : r.map((c, cIdx) => {
              if (cIdx === col) return { ...c, colSpan: 1, rowSpan: 1 };
              if (cIdx > col && cIdx < col + spanC) return { ...c, hidden: false };
              return c;
            })
      ),
    }));
  };

  const updateCell = (rowIdx: number, colIdx: number, patch: Partial<TableCellData>) => {
    updateTable((t) => ({
      ...t,
      rows: t.rows.map((r, rI) =>
        rI !== rowIdx ? r : r.map((c, cI) => (cI === colIdx ? { ...c, ...patch } : c))
      ),
    }));
  };

  const handlePasteTsv = (
    e: React.ClipboardEvent<HTMLInputElement>,
    startRow: number,
    startCol: number
  ) => {
    const pasted = e.clipboardData.getData("text");
    if (!pasted.includes("\t") && !pasted.includes("\n")) return;
    e.preventDefault();
    const lines = pasted
      .replace(/\r\n/g, "\n")
      .split("\n")
      .filter((l) => l.length > 0)
      .map((l) => l.split("\t"));
    if (lines.length === 0 || !activeTable) return;

    updateTable((t) => {
      const nextRows = t.rows.map((r) => [...r]);
      lines.forEach((cols, rOffset) => {
        const targetRowIdx = startRow + rOffset;
        while (nextRows.length <= targetRowIdx) {
          const n = nextRows.length + 1;
          nextRows.push(
            t.columns.map((col, ci) => ({
              id: `cell_${Date.now()}_${n}_${ci}`,
              text: col.isAutoSerial ? formatSerialNumber(n, t.autoSerialBengali) : "",
              align: col.align,
            }))
          );
        }
        cols.forEach((val, cOffset) => {
          const targetColIdx = startCol + cOffset;
          if (targetColIdx < t.columns.length && !t.columns[targetColIdx].isAutoSerial) {
            nextRows[targetRowIdx][targetColIdx] = {
              ...nextRows[targetRowIdx][targetColIdx],
              text: val.trim(),
            };
          }
        });
      });
      return { ...t, rows: nextRows };
    });
    onNotify(`Pasted ${lines.length} row(s) from clipboard.`, "info");
  };

  const activeCellObj =
    activeTable && selectedCell ? activeTable.rows[selectedCell.row]?.[selectedCell.col] : null;

  return (
    <div className="border border-white/15 rounded-xl bg-[#041428] p-4 space-y-3">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div className="flex items-center gap-2">
          <Table2 size={16} className="text-[#C5A059]" />
          <h4 className="text-xs font-extrabold uppercase tracking-wider text-white">
            Excel-Style Tables ({tables.length})
          </h4>
        </div>
        <div className="flex flex-wrap items-center gap-2">
          <button
            type="button"
            onClick={handleCreateBlankTable}
            className="px-3 py-1.5 rounded-lg bg-[#C5A059] hover:bg-[#d6b36c] text-[#002147] text-xs font-bold flex items-center gap-1 cursor-pointer"
          >
            <Plus size={13} /> Insert Table
          </button>
          <button
            type="button"
            onClick={() => excelInputRef.current?.click()}
            className="px-3 py-1.5 rounded-lg bg-emerald-500/20 hover:bg-emerald-500/30 text-emerald-200 border border-emerald-500/30 text-xs font-bold flex items-center gap-1 cursor-pointer"
          >
            <FileSpreadsheet size={13} /> Import Excel
          </button>
          <input
            ref={excelInputRef}
            type="file"
            accept=".xlsx,.xls,.csv"
            onChange={handleImportExcel}
            className="hidden"
          />
          {activeTable && (
            <button
              type="button"
              onClick={() => exportNoticeTableToExcel(activeTable, activeTable.title || "notice_table")}
              className="px-3 py-1.5 rounded-lg bg-white/10 hover:bg-white/20 text-slate-200 text-xs font-bold flex items-center gap-1 cursor-pointer"
            >
              <Download size={13} /> Export Excel
            </button>
          )}
        </div>
      </div>

      {tables.length === 0 ? (
        <p className="text-xs text-slate-400 py-3">
          No tables in this section yet. Click "Insert Table" or "Import Excel" to build nominal rolls, participant lists, or training schedules.
        </p>
      ) : (
        <>
          {/* Table Switcher Tabs */}
          {tables.length > 1 && (
            <div className="flex flex-wrap gap-1.5">
              {tables.map((t, i) => (
                <button
                  key={t.id}
                  type="button"
                  onClick={() => {
                    setSelectedTableIdx(i);
                    setSelectedCell(null);
                  }}
                  className={`px-3 py-1.5 rounded-lg text-xs font-bold cursor-pointer ${
                    i === activeIdx
                      ? "bg-[#C5A059] text-[#002147]"
                      : "bg-white/5 text-slate-300 hover:bg-white/10"
                  }`}
                >
                  {t.title || `Table ${i + 1}`}
                </button>
              ))}
            </div>
          )}

          {activeTable && (
            <div className="space-y-3">
              {/* Table Controls Row */}
              <div className="grid grid-cols-1 md:grid-cols-4 gap-2 bg-[#071D38] p-2.5 rounded-lg border border-white/10 text-xs">
                <div>
                  <label className="block text-[10px] text-slate-400 mb-1">Table Title</label>
                  <input
                    type="text"
                    value={activeTable.title || ""}
                    onChange={(e) => updateTable((t) => ({ ...t, title: e.target.value }))}
                    className="w-full px-2.5 py-1.5 rounded bg-[#020B18] border border-white/15 text-white"
                    placeholder="Optional table heading"
                  />
                </div>
                <div>
                  <label className="block text-[10px] text-slate-400 mb-1">Border Style</label>
                  <select
                    value={activeTable.borderStyle}
                    onChange={(e) =>
                      updateTable((t) => ({
                        ...t,
                        borderStyle: e.target.value as NoticeTableBlock["borderStyle"],
                      }))
                    }
                    className="w-full px-2 py-1.5 rounded bg-[#020B18] border border-white/15 text-white"
                  >
                    <option value="solid">Full Grid Borders</option>
                    <option value="minimal">Minimal Borders</option>
                    <option value="none">Borderless</option>
                  </select>
                </div>
                <div className="flex items-end gap-2">
                  <label className="flex items-center gap-1.5 text-slate-200 cursor-pointer pb-1.5">
                    <input
                      type="checkbox"
                      checked={activeTable.autoSerialBengali}
                      onChange={(e) =>
                        updateTable((t) => ({ ...t, autoSerialBengali: e.target.checked }))
                      }
                    />
                    <span>Bengali Serial (০১, ০২)</span>
                  </label>
                </div>
                <div className="flex items-end justify-end gap-1.5">
                  <button
                    type="button"
                    onClick={handleDeleteTable}
                    className="px-2.5 py-1.5 rounded bg-rose-500/20 hover:bg-rose-600 text-rose-200 hover:text-white font-semibold flex items-center gap-1 cursor-pointer"
                  >
                    <Trash2 size={13} /> Delete Table
                  </button>
                </div>
              </div>

              {/* Cell & Grid Actions Bar */}
              <div className="flex flex-wrap items-center gap-1.5 bg-[#071D38] p-2 rounded-lg border border-white/10 text-[11px]">
                <button
                  type="button"
                  onClick={addRow}
                  className="px-2.5 py-1 rounded bg-white/10 hover:bg-white/20 text-white font-semibold flex items-center gap-1 cursor-pointer"
                >
                  <Rows size={12} /> + Row
                </button>
                <button
                  type="button"
                  onClick={deleteSelectedRow}
                  disabled={activeTable.rows.length <= 1}
                  className="px-2.5 py-1 rounded bg-white/5 hover:bg-rose-500/20 text-slate-300 disabled:opacity-40 cursor-pointer"
                >
                  - Row
                </button>
                <button
                  type="button"
                  onClick={addColumn}
                  className="px-2.5 py-1 rounded bg-white/10 hover:bg-white/20 text-white font-semibold flex items-center gap-1 cursor-pointer"
                >
                  <Columns size={12} /> + Col
                </button>
                <button
                  type="button"
                  onClick={deleteSelectedColumn}
                  disabled={activeTable.columns.length <= 1}
                  className="px-2.5 py-1 rounded bg-white/5 hover:bg-rose-500/20 text-slate-300 disabled:opacity-40 cursor-pointer"
                >
                  - Col
                </button>

                <span className="h-4 w-px bg-white/15 mx-1" />

                <button
                  type="button"
                  onClick={mergeCellRight}
                  disabled={!selectedCell}
                  title="Merge selected cell with cell to its right"
                  className="px-2.5 py-1 rounded bg-white/10 hover:bg-white/20 text-white disabled:opacity-40 flex items-center gap-1 cursor-pointer"
                >
                  <Merge size={12} /> Merge Right
                </button>
                <button
                  type="button"
                  onClick={splitSelectedCell}
                  disabled={!activeCellObj || (activeCellObj.colSpan || 1) <= 1}
                  className="px-2.5 py-1 rounded bg-white/10 hover:bg-white/20 text-white disabled:opacity-40 flex items-center gap-1 cursor-pointer"
                >
                  <Split size={12} /> Split
                </button>

                {selectedCell && activeCellObj && (
                  <>
                    <span className="h-4 w-px bg-white/15 mx-1" />
                    <button
                      type="button"
                      onClick={() =>
                        updateCell(selectedCell.row, selectedCell.col, {
                          bold: !activeCellObj.bold,
                        })
                      }
                      className={`p-1.5 rounded cursor-pointer ${
                        activeCellObj.bold ? "bg-[#C5A059] text-[#002147]" : "bg-white/10 text-white"
                      }`}
                    >
                      <Bold size={12} />
                    </button>
                    <button
                      type="button"
                      onClick={() =>
                        updateCell(selectedCell.row, selectedCell.col, { align: "left" })
                      }
                      className="p-1.5 rounded bg-white/10 text-white cursor-pointer"
                    >
                      <AlignLeft size={12} />
                    </button>
                    <button
                      type="button"
                      onClick={() =>
                        updateCell(selectedCell.row, selectedCell.col, { align: "center" })
                      }
                      className="p-1.5 rounded bg-white/10 text-white cursor-pointer"
                    >
                      <AlignCenter size={12} />
                    </button>
                    <button
                      type="button"
                      onClick={() =>
                        updateCell(selectedCell.row, selectedCell.col, { align: "right" })
                      }
                      className="p-1.5 rounded bg-white/10 text-white cursor-pointer"
                    >
                      <AlignRight size={12} />
                    </button>
                    <label className="flex items-center gap-1 px-2 py-1 rounded bg-white/10 text-slate-200 cursor-pointer">
                      <span>Cell BG</span>
                      <input
                        type="color"
                        value={activeCellObj.bgColor || "#ffffff"}
                        onChange={(e) =>
                          updateCell(selectedCell.row, selectedCell.col, {
                            bgColor: e.target.value,
                          })
                        }
                        className="w-4 h-4 bg-transparent border-0 cursor-pointer"
                      />
                    </label>
                  </>
                )}
              </div>

              {/* Editable Spreadsheet Grid */}
              <div className="overflow-x-auto rounded-lg border border-white/15 bg-white">
                <table className="w-full border-collapse text-xs text-slate-900">
                  <thead>
                    <tr className="bg-[#002147] text-white">
                      {activeTable.columns.map((col, cIdx) => (
                        <th
                          key={col.id}
                          className="border border-slate-600 p-1.5 min-w-[100px]"
                          style={{ width: `${col.widthPercent}%` }}
                        >
                          <div className="space-y-1">
                            <input
                              type="text"
                              value={col.label}
                              onChange={(e) =>
                                updateTable((t) => ({
                                  ...t,
                                  columns: t.columns.map((c, idx) =>
                                    idx === cIdx ? { ...c, label: e.target.value } : c
                                  ),
                                }))
                              }
                              className="w-full bg-white/10 text-white px-1.5 py-1 rounded text-xs font-bold focus:outline-none"
                            />
                            <div className="flex items-center justify-between gap-1 text-[10px] text-slate-300">
                              <label className="flex items-center gap-1 cursor-pointer">
                                <input
                                  type="checkbox"
                                  checked={Boolean(col.isAutoSerial)}
                                  onChange={(e) =>
                                    updateTable((t) => ({
                                      ...t,
                                      columns: t.columns.map((c, idx) =>
                                        idx === cIdx ? { ...c, isAutoSerial: e.target.checked } : c
                                      ),
                                    }))
                                  }
                                />
                                <span>Auto #</span>
                              </label>
                              <input
                                type="number"
                                min={5}
                                max={80}
                                value={col.widthPercent}
                                onChange={(e) =>
                                  updateTable((t) => ({
                                    ...t,
                                    columns: t.columns.map((c, idx) =>
                                      idx === cIdx
                                        ? {
                                            ...c,
                                            widthPercent: Math.max(
                                              5,
                                              Math.min(80, Number(e.target.value) || 10)
                                            ),
                                          }
                                        : c
                                    ),
                                  }))
                                }
                                title="Column Width %"
                                className="w-11 bg-white/10 text-white px-1 py-0.5 rounded text-right tabular-nums"
                              />
                            </div>
                          </div>
                        </th>
                      ))}
                    </tr>
                  </thead>
                  <tbody>
                    {activeTable.rows.map((row, rIdx) => (
                      <tr key={`ed_row_${rIdx}`}>
                        {activeTable.columns.map((col, cIdx) => {
                          const cell = row[cIdx];
                          if (cell?.hidden) return null;
                          const isSelected =
                            selectedCell?.row === rIdx && selectedCell?.col === cIdx;
                          return (
                            <td
                              key={cell?.id || `ed_c_${rIdx}_${cIdx}`}
                              colSpan={cell?.colSpan && cell.colSpan > 1 ? cell.colSpan : undefined}
                              className={`border border-slate-300 p-0 ${
                                isSelected ? "ring-2 ring-inset ring-[#C5A059]" : ""
                              }`}
                              style={{ backgroundColor: cell?.bgColor || "#ffffff" }}
                            >
                              <input
                                type="text"
                                readOnly={Boolean(col.isAutoSerial)}
                                value={
                                  col.isAutoSerial
                                    ? formatSerialNumber(rIdx + 1, activeTable.autoSerialBengali)
                                    : cell?.text ?? ""
                                }
                                onFocus={() => setSelectedCell({ row: rIdx, col: cIdx })}
                                onChange={(e) =>
                                  updateCell(rIdx, cIdx, { text: e.target.value })
                                }
                                onPaste={(e) => handlePasteTsv(e, rIdx, cIdx)}
                                className={`w-full px-2 py-1.5 bg-transparent focus:outline-none text-slate-900 ${
                                  cell?.bold ? "font-bold" : ""
                                } ${col.isAutoSerial ? "bg-slate-50 text-center font-semibold" : ""}`}
                                style={{ textAlign: cell?.align || col.align || "left" }}
                              />
                            </td>
                          );
                        })}
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
              <p className="text-[11px] text-slate-400">
                Tip: Copy cells from Microsoft Excel or Google Sheets and paste directly into any cell to populate rows automatically.
              </p>
            </div>
          )}
        </>
      )}
    </div>
  );
}
