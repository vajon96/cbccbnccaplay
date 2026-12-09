"""Verified knowledge seeding, CRUD, SHA-256 deduplication & contradiction checks."""

from __future__ import annotations

import hashlib
import json
import uuid
from difflib import SequenceMatcher
from typing import Any, Dict, List, Optional

from sqlalchemy.orm import Session

from app.config import get_settings
from app.database.models import KnowledgeItem
from app.security.audit import sanitize_text, write_audit_log
from app.security.permissions import AIRole, can_access_record


def compute_content_hash(title: str, content: str) -> str:
    normalized = f"{(title or '').strip().lower()}::{' '.join((content or '').split()).lower()}"
    return hashlib.sha256(normalized.encode("utf-8")).hexdigest()


def _detect_contradiction(db: Session, category: str, new_title: str, new_content: str, exclude_id: Optional[str] = None) -> Optional[str]:
    """Flag potential conflicting active verified records with high title similarity and differing bodies."""
    candidates = (
        db.query(KnowledgeItem)
        .filter(KnowledgeItem.is_active.is_(True), KnowledgeItem.category == category)
        .all()
    )
    new_norm = " ".join((new_content or "").split()).lower()
    for item in candidates:
        if exclude_id and item.id == exclude_id:
            continue
        title_sim = SequenceMatcher(None, (new_title or "").lower(), item.title.lower()).ratio()
        if title_sim >= 0.72:
            old_norm = " ".join(item.content.split()).lower()
            body_sim = SequenceMatcher(None, new_norm[:600], old_norm[:600]).ratio()
            if body_sim < 0.88:
                return item.id
    return None


def upsert_knowledge_item(
    db: Session,
    *,
    item_id: Optional[str] = None,
    title: str,
    category: str,
    content: str,
    subcategory: str = "general",
    language: str = "bn-en",
    source_type: str = "verified_record",
    verification_status: str = "verified",
    min_role_level: int = 0,
    allowed_roles_csv: str = "all",
    source_reference: str = "CBCC BNCC Platoon Registry",
    updated_by: str = "system",
) -> Dict[str, Any]:
    clean_title = sanitize_text(title, 240)
    clean_content = sanitize_text(content, 16000)
    if not clean_title or not clean_content:
        raise ValueError("Knowledge item title and content are required.")

    content_hash = compute_content_hash(clean_title, clean_content)
    duplicate = (
        db.query(KnowledgeItem)
        .filter(KnowledgeItem.content_hash == content_hash, KnowledgeItem.is_active.is_(True))
        .first()
    )
    if duplicate and duplicate.id != item_id:
        return {"item": duplicate, "status": "duplicate_skipped", "contradicts_id": duplicate.contradicts_id}

    existing = db.query(KnowledgeItem).filter(KnowledgeItem.id == item_id).first() if item_id else None
    contradicts_id = _detect_contradiction(db, category, clean_title, clean_content, exclude_id=item_id)

    if existing:
        existing.title = clean_title
        existing.category = sanitize_text(category, 80) or "general"
        existing.subcategory = sanitize_text(subcategory, 80) or "general"
        existing.language = sanitize_text(language, 16) or "bn-en"
        existing.content = clean_content
        existing.source_type = source_type
        existing.verification_status = verification_status
        existing.min_role_level = min_role_level
        existing.allowed_roles_csv = allowed_roles_csv or "all"
        existing.source_reference = sanitize_text(source_reference, 240)
        existing.content_hash = content_hash
        existing.version = int(existing.version or 1) + 1
        existing.contradicts_id = contradicts_id
        existing.updated_by = updated_by
        existing.is_active = True
        db.flush()
        return {"item": existing, "status": "updated", "contradicts_id": contradicts_id}

    new_id = item_id or f"ki_{uuid.uuid4().hex[:14]}"
    item = KnowledgeItem(
        id=new_id,
        title=clean_title,
        category=sanitize_text(category, 80) or "general",
        subcategory=sanitize_text(subcategory, 80) or "general",
        language=sanitize_text(language, 16) or "bn-en",
        content=clean_content,
        source_type=source_type,
        verification_status=verification_status,
        min_role_level=min_role_level,
        allowed_roles_csv=allowed_roles_csv or "all",
        source_reference=sanitize_text(source_reference, 240),
        content_hash=content_hash,
        version=1,
        is_active=True,
        contradicts_id=contradicts_id,
        updated_by=updated_by,
    )
    db.add(item)
    db.flush()
    return {"item": item, "status": "created", "contradicts_id": contradicts_id}


def seed_verified_bncc_knowledge(db: Session) -> Dict[str, int]:
    """Load `knowledge_base/bncc_core_knowledge.json` idempotently and index its chunks."""
    from app.knowledge.ingestion import ingest_knowledge_chunks

    settings = get_settings()
    seed_file = settings.knowledge_base_dir / "bncc_core_knowledge.json"
    if not seed_file.exists():
        return {"created": 0, "skipped": 0}

    records = json.loads(seed_file.read_text(encoding="utf-8"))
    created = 0
    skipped = 0
    for rec in records:
        res = upsert_knowledge_item(
            db,
            item_id=rec.get("id"),
            title=rec["title"],
            category=rec.get("category", "bncc_organization"),
            subcategory=rec.get("subcategory", "general"),
            language=rec.get("language", "bn-en"),
            content=rec["content"],
            source_type=rec.get("source_type", "verified_record"),
            verification_status=rec.get("verification_status", "verified"),
            min_role_level=int(rec.get("min_role_level", 0)),
            allowed_roles_csv=rec.get("allowed_roles_csv", "all"),
            source_reference=rec.get("source_reference", "CBCC BNCC Registry"),
            updated_by="seed_bootstrap",
        )
        if res["status"] in {"created", "updated"}:
            ingest_knowledge_chunks(db, res["item"])
            created += 1
        else:
            skipped += 1
    db.commit()
    return {"created": created, "skipped": skipped}


def list_knowledge_items(
    db: Session,
    *,
    role: AIRole,
    category: Optional[str] = None,
    include_outdated: bool = False,
) -> List[KnowledgeItem]:
    query = db.query(KnowledgeItem).filter(KnowledgeItem.is_active.is_(True))
    if category:
        query = query.filter(KnowledgeItem.category == category)
    if not include_outdated:
        query = query.filter(KnowledgeItem.verification_status != "archived")
    rows = query.order_by(KnowledgeItem.updated_at.desc()).all()
    return [r for r in rows if can_access_record(r.allowed_roles_csv, role)]


def mark_knowledge_status(
    db: Session, *, item_id: str, verification_status: str, actor_uid: str, actor_role: str
) -> Optional[KnowledgeItem]:
    if verification_status not in {"verified", "unverified", "outdated", "archived"}:
        raise ValueError("Invalid verification_status value.")
    item = db.query(KnowledgeItem).filter(KnowledgeItem.id == item_id).first()
    if not item:
        return None
    item.verification_status = verification_status
    if verification_status == "archived":
        item.is_active = False
    item.updated_by = actor_uid
    write_audit_log(
        db,
        actor_uid=actor_uid,
        actor_role=actor_role,
        action="KNOWLEDGE_STATUS_UPDATE",
        resource=item_id,
        details=f"verification_status={verification_status}",
    )
    db.flush()
    return item
