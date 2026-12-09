"""Multi-format document parser & OCR extractor with prompt-injection neutralization."""

from __future__ import annotations

import csv
import io
import json
from pathlib import Path
from typing import Any, Dict

from app.security.audit import neutralize_document_instructions, validate_upload_extension

ALLOWED_DOC_EXTENSIONS = {
    ".pdf",
    ".docx",
    ".doc",
    ".xlsx",
    ".csv",
    ".txt",
    ".json",
    ".html",
    ".htm",
    ".md",
    ".png",
    ".jpg",
    ".jpeg",
    ".webp",
    ".tiff",
}


def _extract_pdf_text(data: bytes) -> tuple[str, bool]:
    used_ocr = False
    text_parts = []
    try:
        import pdfplumber  # type: ignore

        with pdfplumber.open(io.BytesIO(data)) as pdf:
            for page in pdf.pages:
                txt = page.extract_text() or ""
                if txt.strip():
                    text_parts.append(txt)
    except Exception:
        pass

    if not text_parts:
        try:
            from pypdf import PdfReader  # type: ignore

            reader = PdfReader(io.BytesIO(data))
            for page in reader.pages:
                txt = page.extract_text() or ""
                if txt.strip():
                    text_parts.append(txt)
        except Exception:
            pass

    # OCR fallback for scanned PDFs when text extraction yields nothing
    if not text_parts:
        try:
            import pytesseract  # type: ignore
            from PIL import Image  # type: ignore
            import pdfplumber  # type: ignore

            with pdfplumber.open(io.BytesIO(data)) as pdf:
                for page in pdf.pages[:15]:
                    pil_img = page.to_image(resolution=200).original
                    if isinstance(pil_img, Image.Image):
                        ocr_txt = pytesseract.image_to_string(pil_img, lang="ben+eng")
                        if ocr_txt.strip():
                            text_parts.append(ocr_txt)
                            used_ocr = True
        except Exception:
            pass

    return "\n\n".join(text_parts), used_ocr


def _extract_docx_text(data: bytes) -> str:
    from docx import Document  # type: ignore

    doc = Document(io.BytesIO(data))
    parts = [p.text.strip() for p in doc.paragraphs if p.text and p.text.strip()]
    for table in doc.tables:
        for row in table.rows:
            cells = [c.text.strip() for c in row.cells]
            if any(cells):
                parts.append(" | ".join(cells))
    return "\n".join(parts)


def _extract_xlsx_text(data: bytes) -> str:
    import openpyxl  # type: ignore

    wb = openpyxl.load_workbook(io.BytesIO(data), data_only=True, read_only=True)
    lines = []
    for sheet in wb.sheetnames:
        ws = wb[sheet]
        lines.append(f"[Sheet: {sheet}]")
        for row in ws.iter_rows(values_only=True):
            vals = [str(v).strip() if v is not None else "" for v in row]
            if any(vals):
                lines.append(" | ".join(vals))
    return "\n".join(lines)


def _extract_image_ocr(data: bytes) -> str:
    import pytesseract  # type: ignore
    from PIL import Image  # type: ignore

    img = Image.open(io.BytesIO(data))
    try:
        return pytesseract.image_to_string(img, lang="ben+eng")
    except Exception:
        return pytesseract.image_to_string(img)


def extract_text_from_bytes(data: bytes, filename: str) -> Dict[str, Any]:
    ext = validate_upload_extension(filename, ALLOWED_DOC_EXTENSIONS)
    used_ocr = False
    raw_text = ""

    if ext in {".txt", ".md"}:
        raw_text = data.decode("utf-8", errors="replace")
    elif ext == ".csv":
        decoded = data.decode("utf-8", errors="replace")
        reader = csv.reader(io.StringIO(decoded))
        raw_text = "\n".join(" | ".join(cell.strip() for cell in row) for row in reader if any(row))
    elif ext == ".json":
        decoded = data.decode("utf-8", errors="replace")
        try:
            parsed = json.loads(decoded)
            raw_text = json.dumps(parsed, ensure_ascii=False, indent=2)
        except Exception:
            raw_text = decoded
    elif ext in {".html", ".htm"}:
        decoded = data.decode("utf-8", errors="replace")
        try:
            from bs4 import BeautifulSoup  # type: ignore

            soup = BeautifulSoup(decoded, "html.parser")
            for tag in soup(["script", "style"]):
                tag.decompose()
            raw_text = soup.get_text(separator="\n")
        except Exception:
            import re

            raw_text = re.sub(r"<[^>]+>", " ", decoded)
    elif ext == ".pdf":
        raw_text, used_ocr = _extract_pdf_text(data)
    elif ext == ".docx":
        raw_text = _extract_docx_text(data)
    elif ext == ".doc":
        # Legacy binary .doc best-effort UTF-8/latin text extraction
        raw_text = data.decode("utf-8", errors="ignore")
    elif ext == ".xlsx":
        raw_text = _extract_xlsx_text(data)
    elif ext in {".png", ".jpg", ".jpeg", ".webp", ".tiff"}:
        raw_text = _extract_image_ocr(data)
        used_ocr = True

    safe_text = neutralize_document_instructions(raw_text).strip()
    if not safe_text:
        raise ValueError(
            f"Could not extract readable text from '{Path(filename).name}'. "
            "Ensure the file is not password-protected or install OCR dependencies for scanned images."
        )

    return {"text": safe_text, "extension": ext, "used_ocr": used_ocr}
