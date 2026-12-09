"""Knowledge base reindexing, optional ChromaDB sync, and backup/restoration."""

from __future__ import annotations

import json
from datetime import datetime, timezone
from pathlib import Path
from typing import Any, Dict

from sqlalchemy.orm import Session

from app.ai.embeddings import get_embedding_service, tokenize_bilingual
from app.config import get_settings
from app.database.models import DocumentChunk, DocumentRecord, KnowledgeItem
from app.knowledge.ingestion import ingest_knowledge_chunks
from app.knowledge.sources import upsert_knowledge_item
from app.security.audit import safe_confine_path, write_audit_log


def _sync_optional_chromadb(chunks: list[DocumentChunk]) -> str:
    """Optionally mirror embeddings into local ChromaDB if installed in environment."""
    settings = get_settings()
    if settings.vector_store_backend.lower() != "chromadb":
        return "sqlite_hybrid"
    try:
        import chromadb  # type: ignore

        client = chromadb.PersistentClient(path=str(settings.vector_store_dir))
        collection = client.get_or_create_collection(name="bncc_ai_knowledge")
        if chunks:
            collection.upsert(
                ids=[c.id for c in chunks],
                documents=[c.chunk_text for c in chunks],
                embeddings=[json.loads(c.embedding_json) for c in chunks],
                metadatas=[
                    {
                        "source_title": c.source_title,
                        "source_type": c.source_type,
                        "verification_status": c.verification_status,
                        "allowed_roles_csv": c.allowed_roles_csv,
                    }
                    for c in chunks
                ],
            )
        return "chromadb+sqlite_hybrid"
    except Exception:
        return "sqlite_hybrid"


def reindex_all(db: Session, *, actor_uid: str = "system", actor_role: str = "admin") -> Dict[str, Any]:
    """Recompute bilingual embeddings across all active knowledge items and document chunks."""
    embedder = get_embedding_service()
    active_items = db.query(KnowledgeItem).filter(KnowledgeItem.is_active.is_(True)).all()
    item_chunks_count = 0
    for item in active_items:
        item_chunks_count += ingest_knowledge_chunks(db, item)

    active_doc_ids = {
        d.id for d in db.query(DocumentRecord).filter(DocumentRecord.is_active.is_(True)).all()
    }
    doc_chunks = (
        db.query(DocumentChunk)
        .filter(DocumentChunk.document_id.in_(active_doc_ids))
        .all()
        if active_doc_ids
        else []
    )
    for chunk in doc_chunks:
        chunk.embedding_json = json.dumps(embedder.embed(chunk.chunk_text))
        chunk.keywords_csv = ",".join(dict.fromkeys(tokenize_bilingual(chunk.chunk_text)[:25]))

    all_chunks = db.query(DocumentChunk).all()
    vector_backend = _sync_optional_chromadb(all_chunks)
    write_audit_log(
        db,
        actor_uid=actor_uid,
        actor_role=actor_role,
        action="KNOWLEDGE_REINDEX",
        resource="vector_index",
        details=f"items={len(active_items)}, total_chunks={len(all_chunks)}, backend={vector_backend}",
    )
    db.commit()
    return {
        "knowledge_items": len(active_items),
        "knowledge_chunks": item_chunks_count,
        "document_chunks": len(doc_chunks),
        "total_chunks": len(all_chunks),
        "vector_backend": vector_backend,
    }


def export_knowledge_backup(db: Session, *, actor_uid: str, actor_role: str) -> Dict[str, Any]:
    settings = get_settings()
    stamp = datetime.now(timezone.utc).strftime("%Y%m%dT%H%M%SZ")
    filename = f"bncc_knowledge_backup_{stamp}.json"
    out_path = safe_confine_path(settings.backups_dir, filename)

    items = db.query(KnowledgeItem).all()
    payload = {
        "exported_at": datetime.now(timezone.utc).isoformat(),
        "exported_by": actor_uid,
        "count": len(items),
        "items": [
            {
                "id": i.id,
                "title": i.title,
                "category": i.category,
                "subcategory": i.subcategory,
                "language": i.language,
                "content": i.content,
                "source_type": i.source_type,
                "verification_status": i.verification_status,
                "min_role_level": i.min_role_level,
                "allowed_roles_csv": i.allowed_roles_csv,
                "source_reference": i.source_reference,
                "version": i.version,
                "is_active": i.is_active,
            }
            for i in items
        ],
    }
    out_path.write_text(json.dumps(payload, ensure_ascii=False, indent=2), encoding="utf-8")
    write_audit_log(
        db,
        actor_uid=actor_uid,
        actor_role=actor_role,
        action="KNOWLEDGE_BACKUP_EXPORT",
        resource=filename,
        details=f"items={len(items)}",
    )
    db.commit()
    return {"file_name": filename, "path": str(out_path), "count": len(items)}


def restore_knowledge_backup(
    db: Session, *, backup_filename: str, actor_uid: str, actor_role: str
) -> Dict[str, Any]:
    settings = get_settings()
    target = safe_confine_path(settings.backups_dir, backup_filename)
    if not target.exists():
        raise FileNotFoundError(f"Backup file '{backup_filename}' does not exist.")
    payload = json.loads(target.read_text(encoding="utf-8"))
    restored = 0
    for rec in payload.get("items", []):
        res = upsert_knowledge_item(
            db,
            item_id=rec.get("id"),
            title=rec.get("title", ""),
            category=rec.get("category", "general"),
            subcategory=rec.get("subcategory", "general"),
            language=rec.get("language", "bn-en"),
            content=rec.get("content", ""),
            source_type=rec.get("source_type", "verified_record"),
            verification_status=rec.get("verification_status", "verified"),
            min_role_level=int(rec.get("min_role_level", 0)),
            allowed_roles_csv=rec.get("allowed_roles_csv", "all"),
            source_reference=rec.get("source_reference", "Backup Restore"),
            updated_by=actor_uid,
        )
        ingest_knowledge_chunks(db, res["item"])
        restored += 1
    write_audit_log(
        db,
        actor_uid=actor_uid,
        actor_role=actor_role,
        action="KNOWLEDGE_BACKUP_RESTORE",
        resource=backup_filename,
        details=f"restored={restored}",
    )
    db.commit()
    return {"backup_file": backup_filename, "restored_items": restored}
