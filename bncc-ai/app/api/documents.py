"""Document upload, multi-format parsing, OCR indexing & role-filtered search."""

from __future__ import annotations

from fastapi import APIRouter, Depends, File, Form, HTTPException, Query, UploadFile, status
from sqlalchemy.orm import Session

from app.database.connection import get_db
from app.database.models import DocumentRecord
from app.knowledge.indexing import reindex_all
from app.knowledge.ingestion import ingest_document_file
from app.knowledge.retrieval import hybrid_search
from app.security.authentication import AuthenticatedActor, get_optional_actor, require_permission
from app.security.permissions import can_access_record

router = APIRouter(prefix="/api/v1/ai", tags=["BNCC AI Documents"])


@router.get("/documents")
def list_documents(
    actor: AuthenticatedActor = Depends(get_optional_actor),
    db: Session = Depends(get_db),
):
    docs = (
        db.query(DocumentRecord)
        .filter(DocumentRecord.is_active.is_(True))
        .order_by(DocumentRecord.created_at.desc())
        .all()
    )
    visible = [d for d in docs if can_access_record(d.allowed_roles_csv, actor.role)]
    return {
        "count": len(visible),
        "documents": [
            {
                "id": d.id,
                "title": d.title,
                "file_name": d.file_name,
                "file_ext": d.file_ext,
                "file_size_bytes": d.file_size_bytes,
                "category": d.category,
                "verification_status": d.verification_status,
                "allowed_roles_csv": d.allowed_roles_csv,
                "version": d.version,
                "chunk_count": d.chunk_count,
                "uploaded_by": d.uploaded_by,
                "indexed_at": d.indexed_at.isoformat() if d.indexed_at else None,
            }
            for d in visible
        ],
    }


@router.post("/documents/upload")
async def upload_document(
    file: UploadFile = File(...),
    title: str = Form(default=""),
    category: str = Form(default="official_document"),
    allowed_roles_csv: str = Form(default="admin,super_admin,staff"),
    verification_status: str = Form(default="verified"),
    actor: AuthenticatedActor = Depends(require_permission("ai:upload_documents")),
    db: Session = Depends(get_db),
):
    content_bytes = await file.read()
    try:
        res = ingest_document_file(
            db,
            file_bytes=content_bytes,
            filename=file.filename or "document.txt",
            mime_type=file.content_type or "application/octet-stream",
            title=title or (file.filename or "Uploaded BNCC Document"),
            category=category,
            allowed_roles_csv=allowed_roles_csv,
            verification_status=verification_status,
            uploaded_by=actor.uid,
            actor_role=actor.role.value,
        )
    except ValueError as exc:
        raise HTTPException(status_code=status.HTTP_400_BAD_REQUEST, detail=str(exc))

    doc = res["document"]
    return {
        "status": res["status"],
        "document_id": doc.id,
        "title": doc.title,
        "version": doc.version,
        "chunks_indexed": res["chunks_indexed"],
        "used_ocr": res.get("used_ocr", False),
    }


@router.post("/documents/index")
def reindex_documents(
    actor: AuthenticatedActor = Depends(require_permission("ai:index_documents")),
    db: Session = Depends(get_db),
):
    return reindex_all(db, actor_uid=actor.uid, actor_role=actor.role.value)


@router.get("/documents/search")
def search_documents(
    q: str = Query(..., min_length=1, max_length=600),
    top_k: int = Query(default=6, ge=1, le=20),
    actor: AuthenticatedActor = Depends(get_optional_actor),
    db: Session = Depends(get_db),
):
    results = hybrid_search(db, query_text=q, caller_role=actor.role, top_k=top_k)
    doc_results = [r for r in results if r.get("document_id") is not None]
    return {"query": q, "count": len(doc_results), "results": doc_results}
