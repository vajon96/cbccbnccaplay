"""Knowledge Center CRUD, semantic search, backup & restore endpoints."""

from __future__ import annotations

from typing import Optional

from fastapi import APIRouter, Depends, HTTPException, Query, status
from pydantic import BaseModel, Field
from sqlalchemy.orm import Session

from app.database.connection import get_db
from app.database.models import KnowledgeItem
from app.knowledge.indexing import export_knowledge_backup, reindex_all, restore_knowledge_backup
from app.knowledge.ingestion import ingest_knowledge_chunks
from app.knowledge.retrieval import hybrid_search
from app.knowledge.sources import list_knowledge_items, mark_knowledge_status, upsert_knowledge_item
from app.security.authentication import AuthenticatedActor, get_optional_actor, require_permission
from app.security.audit import write_audit_log

router = APIRouter(prefix="/api/v1/ai", tags=["BNCC AI Knowledge"])


class KnowledgeUpsertPayload(BaseModel):
    id: Optional[str] = None
    title: str = Field(..., min_length=2, max_length=240)
    category: str = Field(default="bncc_organization", max_length=80)
    subcategory: str = Field(default="general", max_length=80)
    language: str = Field(default="bn-en", max_length=16)
    content: str = Field(..., min_length=5, max_length=16000)
    source_type: str = Field(default="verified_record")
    verification_status: str = Field(default="verified")
    allowed_roles_csv: str = Field(default="all")
    source_reference: str = Field(default="CBCC BNCC Platoon Registry")


class KnowledgeStatusPatch(BaseModel):
    verification_status: str = Field(..., pattern="^(verified|unverified|outdated|archived)$")


class SearchPayload(BaseModel):
    query: str = Field(..., min_length=1, max_length=1000)
    top_k: int = Field(default=5, ge=1, le=20)


class RestoreBackupPayload(BaseModel):
    backup_filename: str = Field(..., min_length=5, max_length=180)


@router.get("/knowledge")
def get_knowledge(
    category: Optional[str] = Query(default=None),
    include_outdated: bool = Query(default=True),
    actor: AuthenticatedActor = Depends(get_optional_actor),
    db: Session = Depends(get_db),
):
    items = list_knowledge_items(
        db, role=actor.role, category=category, include_outdated=include_outdated
    )
    return {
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
                "allowed_roles_csv": i.allowed_roles_csv,
                "source_reference": i.source_reference,
                "version": i.version,
                "contradicts_id": i.contradicts_id,
                "updated_by": i.updated_by,
                "updated_at": i.updated_at.isoformat() if i.updated_at else None,
            }
            for i in items
        ],
    }


@router.post("/knowledge")
def create_or_update_knowledge(
    payload: KnowledgeUpsertPayload,
    actor: AuthenticatedActor = Depends(require_permission("ai:manage_knowledge")),
    db: Session = Depends(get_db),
):
    res = upsert_knowledge_item(
        db,
        item_id=payload.id,
        title=payload.title,
        category=payload.category,
        subcategory=payload.subcategory,
        language=payload.language,
        content=payload.content,
        source_type=payload.source_type,
        verification_status=payload.verification_status,
        allowed_roles_csv=payload.allowed_roles_csv,
        source_reference=payload.source_reference,
        updated_by=actor.uid,
    )
    chunks = 0
    if res["status"] in {"created", "updated"}:
        chunks = ingest_knowledge_chunks(db, res["item"])
    write_audit_log(
        db,
        actor_uid=actor.uid,
        actor_role=actor.role.value,
        action="KNOWLEDGE_UPSERT",
        resource=res["item"].id,
        details=f"status={res['status']}, chunks={chunks}, contradicts={res['contradicts_id']}",
    )
    db.commit()
    return {
        "status": res["status"],
        "id": res["item"].id,
        "version": res["item"].version,
        "chunks_indexed": chunks,
        "contradicts_id": res["contradicts_id"],
    }


@router.patch("/knowledge/{item_id}")
def patch_knowledge_status(
    item_id: str,
    payload: KnowledgeStatusPatch,
    actor: AuthenticatedActor = Depends(require_permission("ai:manage_knowledge")),
    db: Session = Depends(get_db),
):
    item = mark_knowledge_status(
        db,
        item_id=item_id,
        verification_status=payload.verification_status,
        actor_uid=actor.uid,
        actor_role=actor.role.value,
    )
    if not item:
        raise HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail="Knowledge item not found.")
    ingest_knowledge_chunks(db, item)
    db.commit()
    return {"id": item.id, "verification_status": item.verification_status, "is_active": item.is_active}


@router.delete("/knowledge/{item_id}")
def archive_knowledge_item(
    item_id: str,
    actor: AuthenticatedActor = Depends(require_permission("ai:manage_knowledge")),
    db: Session = Depends(get_db),
):
    item = db.query(KnowledgeItem).filter(KnowledgeItem.id == item_id).first()
    if not item:
        raise HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail="Knowledge item not found.")
    item.is_active = False
    item.verification_status = "archived"
    item.updated_by = actor.uid
    write_audit_log(
        db,
        actor_uid=actor.uid,
        actor_role=actor.role.value,
        action="KNOWLEDGE_ARCHIVE",
        resource=item_id,
    )
    db.commit()
    return {"status": "archived", "id": item_id}


@router.post("/search")
def search_knowledge(
    payload: SearchPayload,
    actor: AuthenticatedActor = Depends(get_optional_actor),
    db: Session = Depends(get_db),
):
    results = hybrid_search(
        db, query_text=payload.query, caller_role=actor.role, top_k=payload.top_k
    )
    return {"query": payload.query, "role": actor.role.value, "results": results}


@router.post("/knowledge/reindex")
def trigger_reindex(
    actor: AuthenticatedActor = Depends(require_permission("ai:manage_knowledge")),
    db: Session = Depends(get_db),
):
    return reindex_all(db, actor_uid=actor.uid, actor_role=actor.role.value)


@router.post("/knowledge/backup")
def create_backup(
    actor: AuthenticatedActor = Depends(require_permission("ai:manage_knowledge")),
    db: Session = Depends(get_db),
):
    return export_knowledge_backup(db, actor_uid=actor.uid, actor_role=actor.role.value)


@router.post("/knowledge/restore")
def restore_backup(
    payload: RestoreBackupPayload,
    actor: AuthenticatedActor = Depends(require_permission("ai:manage_knowledge")),
    db: Session = Depends(get_db),
):
    try:
        return restore_knowledge_backup(
            db,
            backup_filename=payload.backup_filename,
            actor_uid=actor.uid,
            actor_role=actor.role.value,
        )
    except FileNotFoundError as exc:
        raise HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail=str(exc))
    except ValueError as exc:
        raise HTTPException(status_code=status.HTTP_400_BAD_REQUEST, detail=str(exc))
