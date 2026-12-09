"""Official BNCC Word (.docx) document & letter generator (python-docx)."""

from __future__ import annotations

from datetime import datetime, timezone
from pathlib import Path
from typing import List


def generate_official_docx(
    *,
    title: str,
    subtitle: str,
    serial_no: str,
    actor_name: str,
    paragraphs: List[str],
    table_headers: List[str] | None = None,
    table_rows: List[List[str]] | None = None,
    out_path: Path,
    requires_approval: bool = True,
) -> Path:
    from docx import Document  # type: ignore

    out_path.parent.mkdir(parents=True, exist_ok=True)
    doc = Document()

    header = doc.add_heading("Cox's Bazar City College BNCC Platoon", level=1)
    header.alignment = 1
    sub = doc.add_paragraph("Army Wing · E Company · 15 BNCC Battalion · Karnaphuli Regiment")
    sub.alignment = 1

    doc.add_heading(title, level=2)
    if subtitle:
        doc.add_paragraph(subtitle)

    approval_label = "DRAFT — PENDING APPROVAL" if requires_approval else "APPROVED OFFICIAL RECORD"
    stamp = datetime.now(timezone.utc).strftime("%Y-%m-%d %H:%M UTC")
    meta = doc.add_paragraph(
        f"Serial No: {serial_no} | Status: {approval_label} | Generated: {stamp} | By: {actor_name}"
    )
    meta.runs[0].bold = True

    for para in paragraphs:
        if para.strip():
            doc.add_paragraph(para)

    if table_headers and table_rows:
        tbl = doc.add_table(rows=1, cols=len(table_headers))
        tbl.style = "Table Grid"
        hdr_cells = tbl.rows[0].cells
        for idx, h in enumerate(table_headers):
            hdr_cells[idx].text = str(h)
        for row in table_rows:
            row_cells = tbl.add_row().cells
            for idx, val in enumerate(row[: len(table_headers)]):
                row_cells[idx].text = str(val)

    doc.save(str(out_path))
    return out_path
