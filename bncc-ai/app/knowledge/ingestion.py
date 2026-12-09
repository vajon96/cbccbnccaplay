"""Text cleaning, multilingual chunking, deduplication & versioned document ingestion."""

from __future__ import annotations

import hashlib
import json
import re
import uuid
from datetime import datetime, timezone
from pathlib import Path
from typing import Any, Dict, List

from sqlalchemy.orm import Session

from app.ai.embeddings import get_embedding_service, tokenize_bilingual
from app.config import get_settings
from app.database.models import DocumentChunk, DocumentRecord, KnowledgeItem
from app.documents.document_reader import extract_text_from_bytes
from app.security.audit import safe_confine_path, sanitize_text, write_audit_log


def clean_text(raw: str) -> str:
    text = sanitize_text(raw, max_len=250_000)
    text = re.sub(r"[ \t]+", " ", text)
    text = re.sub(r"\n{3,}", "\n\n", text)
    return text.strip()


def compute_sha256(data: bytes) -> str:
    return hashlib.sha256(data).hexdigest()


def chunk_text(text: str, chunk_size: int = 500, overlap: int = 80) -> List[str]:
    """Paragraph- and word-aware bilingual chunker preserving Bengali & English sentences."""
    cleaned = clean_text(text)
    if not cleaned:
        return []
    if len(cleaned) <= chunk_size:
        return [cleaned]

    chunks: List[str] = []
    start = 0
    total = len(cleaned)
    safe_overlap = min(max(0, overlap), max(0, chunk_size // 3))

    while start < total:
        end = min(total, start + chunk_size)
        if end < total:
            # Prefer splitting on paragraph, sentence end, or space
            split_pos = max(
                cleaned.rfind("\n\n", start + chunk_size // 2, end),
                cleaned.rfind("। ", start + chunk_size // 2, end),
                cleaned.rfind(". ", start + chunk_size // 2, end),
                cleaned.rfind(" ", start + chunk_size // 2, end),
            )
            if split_pos > start:
                end = split_pos + 1
        piece = cleaned[start:end].strip()
        if piece:
            chunks.append(piece)
        if end >= total:
            break
        start = max(end - safe_overlap, start + 1)
    return chunks


def ingest_knowledge_chunks(db: Session, item: KnowledgeItem) -> int:
    """Replace and embed chunks for a KnowledgeItem."""
    db.query(DocumentChunk).filter(DocumentChunk.knowledge_item_id == item.id).delete()
    embedder = get_embedding_service()
    pieces = chunk_text(f"{item.title}\n\n{item.content}", chunk_size=550, overlap=80)
    for idx, piece in enumerate(pieces):
        vec = embedder.embed(piece)
        keywords = ",".join(dict.fromkeys(tokenize_bilingual(piece)[:25]))
        chunk = DocumentChunk(
            id=f"chk_{uuid.uuid4().hex[:14]}",
            knowledge_item_id=item.id,
            chunk_index=idx,
            chunk_text=piece,
            source_title=item.title,
            source_type=item.source_type,
            verification_status=item.verification_status,
            allowed_roles_csv=item.allowed_roles_csv or "all",
            embedding_json=json.dumps(vec),
            keywords_csv=keywords,
        )
        db.add(chunk)
    db.flush()
    return len(pieces)


def ingest_document_file(
    db: Session,
    *,
    file_bytes: bytes,
    filename: str,
    mime_type: str,
    title: str,
    category: str = "official_document",
    allowed_roles_csv: str = "admin,super_admin,staff",
    verification_status: str = "verified",
    uploaded_by: str,
    actor_role: str,
) -> Dict[str, Any]:
    """Validate, hash-deduplicate, version, store safely, extract text & index chunks."""
    settings = get_settings()
    max_bytes = settings.max_upload_size_mb * 1024 * 1024
    if len(file_bytes) > max_bytes:
        raise ValueError(f"File exceeds maximum allowed size of {settings.max_upload_size_mb} MB.")

    sha256 = compute_sha256(file_bytes)
    existing_same = (
        db.query(DocumentRecord)
        .filter(DocumentRecord.sha256_hash == sha256, DocumentRecord.is_active.is_(True))
        .first()
    )
    if existing_same:
        return {"document": existing_same, "status": "duplicate_skipped", "chunks_indexed": existing_same.chunk_count}

    extracted = extract_text_from_bytes(file_bytes, filename)
    clean_title = sanitize_text(title or Path(filename).stem, 240)
    safe_target = safe_confine_path(settings.storage_dir / "uploads", f"{uuid.uuid4().hex[:8]}_{filename}")
    safe_target.write_bytes(file_bytes)

    # Check if an older document with the same title & category exists for version chaining
    prior_doc = (
        db.query(DocumentRecord)
        .filter(
            DocumentRecord.title == clean_title,
            DocumentRecord.category == category,
            DocumentRecord.is_active.is_(True),
        )
        .order_by(DocumentRecord.version.desc())
        .first()
    )
    version = (prior_doc.version + 1) if prior_doc else 1
    parent_id = prior_doc.id if prior_doc else None
    if prior_doc:
        prior_doc.is_active = False

    doc = DocumentRecord(
        id=f"doc_{uuid.uuid4().hex[:14]}",
        title=clean_title,
        file_name=Path(filename).name[:240],
        mime_type=sanitize_text(mime_type or "application/octet-stream", 120),
        file_ext=extracted["extension"],
        file_size_bytes=len(file_bytes),
        sha256_hash=sha256,
        category=sanitize_text(category, 80) or "official_document",
        source_type="uploaded_document",
        verification_status=verification_status,
        allowed_roles_csv=allowed_roles_csv or "admin,super_admin,staff",
        version=version,
        parent_document_id=parent_id,
        storage_path=str(safe_target),
        extracted_char_count=len(extracted["text"]),
        chunk_count=0,
        indexed_at=datetime.now(timezone.utc),
        is_active=True,
        uploaded_by=uploaded_by,
    )
    db.add(doc)
    db.flush()

    embedder = get_embedding_service()
    pieces = chunk_text(f"{clean_title}\n\n{extracted['text']}", chunk_size=550, overlap=80)
    for idx, piece in enumerate(pieces):
        vec = embedder.embed(piece)
        keywords = ",".join(dict.fromkeys(tokenize_bilingual(piece)[:25]))
        db.add(
            DocumentChunk(
                id=f"chk_{uuid.uuid4().hex[:14]}",
                document_id=doc.id,
                chunk_index=idx,
                chunk_text=piece,
                source_title=clean_title,
                source_type="uploaded_document",
                verification_status=verification_status,
                allowed_roles_csv=doc.allowed_roles_csv,
                embedding_json=json.dumps(vec),
                keywords_csv=keywords,
            )
        )
    doc.chunk_count = len(pieces)
    write_audit_log(
        db,
        actor_uid=uploaded_by,
        actor_role=actor_role,
        action="DOCUMENT_INGESTED",
        resource=doc.id,
        details=f"file={doc.file_name}, version={version}, chunks={len(pieces)}, ocr={extracted.get('used_ocr', False)}",
    )
    db.commit()
    return {
        "document": doc,
        "status": "indexed",
        "chunks_indexed": len(pieces),
        "used_ocr": extracted.get("used_ocr", False),
    }
