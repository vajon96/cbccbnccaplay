"""Official BNCC PDF document & report generator (ReportLab)."""

from __future__ import annotations

from datetime import datetime, timezone
from pathlib import Path
from typing import List


def generate_official_pdf(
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
    from reportlab.lib import colors  # type: ignore
    from reportlab.lib.pagesizes import A4  # type: ignore
    from reportlab.lib.styles import getSampleStyleSheet  # type: ignore
    from reportlab.platypus import Paragraph, SimpleDocTemplate, Spacer, Table, TableStyle  # type: ignore

    out_path.parent.mkdir(parents=True, exist_ok=True)
    doc = SimpleDocTemplate(str(out_path), pagesize=A4, title=title)
    styles = getSampleStyleSheet()
    story = []

    story.append(
        Paragraph("<b>COX'S BAZAR CITY COLLEGE BNCC PLATOON</b>", styles["Heading2"])
    )
    story.append(
        Paragraph(
            "Army Wing · E Company · 15 BNCC Battalion · Karnaphuli Regiment",
            styles["Normal"],
        )
    )
    story.append(Spacer(1, 8))
    story.append(Paragraph(f"<b>{title}</b>", styles["Heading1"]))
    if subtitle:
        story.append(Paragraph(subtitle, styles["Italic"]))

    approval_label = "DRAFT — PENDING OFFICIAL APPROVAL" if requires_approval else "AUTHORIZED OFFICIAL RECORD"
    stamp = datetime.now(timezone.utc).strftime("%Y-%m-%d %H:%M UTC")
    story.append(
        Paragraph(
            f"Serial No: <b>{serial_no}</b> | Status: <b>{approval_label}</b> | Generated: {stamp} by {actor_name}",
            styles["BodyText"],
        )
    )
    story.append(Spacer(1, 12))

    for para in paragraphs:
        if para.strip():
            story.append(Paragraph(para.replace("\n", "<br/>"), styles["BodyText"]))
            story.append(Spacer(1, 6))

    if table_headers and table_rows:
        data = [table_headers] + table_rows
        tbl = Table(data, repeatRows=1)
        tbl.setStyle(
            TableStyle(
                [
                    ("BACKGROUND", (0, 0), (-1, 0), colors.HexColor("#143628")),
                    ("TEXTCOLOR", (0, 0), (-1, 0), colors.whitesmoke),
                    ("FONTNAME", (0, 0), (-1, 0), "Helvetica-Bold"),
                    ("GRID", (0, 0), (-1, -1), 0.5, colors.HexColor("#CBD5E1")),
                    ("ROWBACKGROUNDS", (0, 1), (-1, -1), [colors.white, colors.HexColor("#F8FAFC")]),
                    ("FONTSIZE", (0, 0), (-1, -1), 9),
                    ("PADDING", (0, 0), (-1, -1), 5),
                ]
            )
        )
        story.append(Spacer(1, 8))
        story.append(tbl)

    doc.build(story)
    return out_path
