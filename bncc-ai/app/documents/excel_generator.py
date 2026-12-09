"""Official BNCC Excel (.xlsx) workbook generator (openpyxl)."""

from __future__ import annotations

from datetime import datetime, timezone
from pathlib import Path
from typing import List


def generate_official_excel(
    *,
    title: str,
    serial_no: str,
    actor_name: str,
    table_headers: List[str],
    table_rows: List[List[str]],
    out_path: Path,
    requires_approval: bool = True,
) -> Path:
    import openpyxl  # type: ignore
    from openpyxl.styles import Font, PatternFill  # type: ignore

    out_path.parent.mkdir(parents=True, exist_ok=True)
    wb = openpyxl.Workbook()
    ws = wb.active
    ws.title = "BNCC Report"

    ws["A1"] = "Cox's Bazar City College BNCC Platoon — 15 BNCC Battalion (E Company)"
    ws["A1"].font = Font(bold=True, size=13)
    ws["A2"] = f"{title} | Serial: {serial_no}"
    ws["A2"].font = Font(bold=True, size=11)
    ws["A3"] = (
        f"Generated: {datetime.now(timezone.utc).strftime('%Y-%m-%d %H:%M UTC')} | "
        f"Prepared By: {actor_name} | Status: {'DRAFT' if requires_approval else 'APPROVED'}"
    )

    start_row = 5
    header_fill = PatternFill(start_color="143628", end_color="143628", fill_type="solid")
    header_font = Font(bold=True, color="FFFFFF")

    for col_idx, header in enumerate(table_headers, start=1):
        cell = ws.cell(row=start_row, column=col_idx, value=str(header))
        cell.fill = header_fill
        cell.font = header_font

    for row_offset, row in enumerate(table_rows, start=1):
        for col_idx, value in enumerate(row, start=1):
            ws.cell(row=start_row + row_offset, column=col_idx, value=value)

    for col in ws.columns:
        max_len = max((len(str(c.value or "")) for c in col), default=12)
        ws.column_dimensions[col[0].column_letter].width = min(max(max_len + 4, 12), 48)

    wb.save(str(out_path))
    return out_path
