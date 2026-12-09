"""Official BNCC report & document draft generation endpoints (PDF, DOCX, XLSX, Markdown)."""

from __future__ import annotations

import uuid
from datetime import datetime, timezone
from typing import List, Optional

from fastapi import APIRouter, Depends, HTTPException, status
from fastapi.responses import FileResponse
from pydantic import BaseModel, Field
from sqlalchemy.orm import Session

from app.config import get_settings
from app.database.connection import get_db
from app.documents.excel_generator import generate_official_excel
from app.documents.pdf_generator import generate_official_pdf
from app.documents.word_generator import generate_official_docx
from app.security.authentication import AuthenticatedActor, require_permission
from app.security.audit import safe_confine_path, sanitize_text, write_audit_log

router = APIRouter(prefix="/api/v1/ai", tags=["BNCC AI Reports"])


class ReportGeneratePayload(BaseModel):
    report_type: str = Field(
        default="notice",
        description="notice | cadet_list | attendance_report | training_report | event_report | recruitment_report | certificate_draft | id_card_sheet | official_letter",
    )
    format: str = Field(default="pdf", pattern="^(pdf|docx|xlsx|markdown)$")
    title: str = Field(..., min_length=3, max_length=200)
    subtitle: str = Field(default="Cox's Bazar City College BNCC Platoon — 15 BNCC Battalion")
    paragraphs: List[str] = Field(default_factory=list)
    table_headers: List[str] = Field(default_factory=list)
    table_rows: List[List[str]] = Field(default_factory=list)
    mark_approved: bool = False


@router.post("/reports/generate")
def generate_report(
    payload: ReportGeneratePayload,
    actor: AuthenticatedActor = Depends(require_permission("ai:generate_draft_reports")),
    db: Session = Depends(get_db),
):
    settings = get_settings()
    serial_no = f"CBCC-BNCC-{datetime.now(timezone.utc).strftime('%Y%m%d')}-{uuid.uuid4().hex[:6].upper()}"
    safe_type = sanitize_text(payload.report_type, 40).replace(" ", "_")
    requires_approval = not (
        payload.mark_approved and actor.role.value in {"admin", "super_admin"}
    )

    clean_title = sanitize_text(payload.title, 200)
    clean_sub = sanitize_text(payload.subtitle, 240)
    clean_paras = [sanitize_text(p, 4000) for p in payload.paragraphs if p.strip()]
    if not clean_paras:
        clean_paras = [
            f"Prepared under CBCC BNCC Platoon ({safe_type}) workflow. Requires authorized officer review prior to official publication."
        ]

    ext = "md" if payload.format == "markdown" else payload.format
    out_name = f"{safe_type}_{serial_no}.{ext}"
    out_path = safe_confine_path(settings.storage_dir / "generated_reports", out_name)

    if payload.format == "pdf":
        generate_official_pdf(
            title=clean_title,
            subtitle=clean_sub,
            serial_no=serial_no,
            actor_name=actor.display_name,
            paragraphs=clean_paras,
            table_headers=payload.table_headers or None,
            table_rows=payload.table_rows or None,
            out_path=out_path,
            requires_approval=requires_approval,
        )
    elif payload.format == "docx":
        generate_official_docx(
            title=clean_title,
            subtitle=clean_sub,
            serial_no=serial_no,
            actor_name=actor.display_name,
            paragraphs=clean_paras,
            table_headers=payload.table_headers or None,
            table_rows=payload.table_rows or None,
            out_path=out_path,
            requires_approval=requires_approval,
        )
    elif payload.format == "xlsx":
        headers = payload.table_headers or ["Field", "Value"]
        rows = payload.table_rows or [[clean_title, p] for p in clean_paras]
        generate_official_excel(
            title=clean_title,
            serial_no=serial_no,
            actor_name=actor.display_name,
            table_headers=headers,
            table_rows=rows,
            out_path=out_path,
            requires_approval=requires_approval,
        )
    else:
        md_lines = [
            f"# {clean_title}",
            f"_{clean_sub}_",
            "",
            f"- **Serial No:** `{serial_no}`",
            f"- **Status:** {'DRAFT (Requires Official Approval)' if requires_approval else 'APPROVED'}",
            f"- **Prepared By:** {actor.display_name}",
            "",
            *clean_paras,
        ]
        if payload.table_headers and payload.table_rows:
            md_lines.append("")
            md_lines.append("| " + " | ".join(payload.table_headers) + " |")
            md_lines.append("| " + " | ".join(["---"] * len(payload.table_headers)) + " |")
            for r in payload.table_rows:
                md_lines.append("| " + " | ".join(str(x) for x in r) + " |")
        out_path.write_text("\n".join(md_lines), encoding="utf-8")

    write_audit_log(
        db,
        actor_uid=actor.uid,
        actor_role=actor.role.value,
        action="REPORT_GENERATED",
        resource=out_name,
        details=f"type={safe_type}, format={payload.format}, draft={requires_approval}",
    )
    db.commit()
    return {
        "serial_no": serial_no,
        "report_type": safe_type,
        "format": payload.format,
        "file_name": out_name,
        "download_url": f"/api/v1/ai/reports/download/{out_name}",
        "requires_approval": requires_approval,
    }


@router.get("/reports/download/{file_name}")
def download_report(
    file_name: str,
    actor: AuthenticatedActor = Depends(require_permission("ai:generate_draft_reports")),
):
    settings = get_settings()
    try:
        target = safe_confine_path(settings.storage_dir / "generated_reports", file_name)
    except ValueError as exc:
        raise HTTPException(status_code=status.HTTP_400_BAD_REQUEST, detail=str(exc))
    if not target.exists():
        raise HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail="Generated report not found.")
    return FileResponse(path=str(target), filename=target.name)
