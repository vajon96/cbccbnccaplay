"""Role-filtered hybrid RAG retrieval (dense embedding cosine + bilingual keyword overlap)."""

from __future__ import annotations

import json
from typing import Any, Dict, List

from sqlalchemy.orm import Session

from app.ai.embeddings import cosine_similarity, get_embedding_service, tokenize_bilingual
from app.database.models import DocumentChunk, DocumentRecord, KnowledgeItem
from app.security.permissions import AIRole, can_access_record


def hybrid_search(
    db: Session,
    *,
    query_text: str,
    caller_role: AIRole,
    top_k: int = 5,
    min_score: float = 0.08,
) -> List[Dict[str, Any]]:
    """Retrieve highest-scoring chunks strictly filtered by caller RBAC BEFORE ranking."""
    embedder = get_embedding_service()
    query_vec = embedder.embed(query_text)
    query_tokens = set(tokenize_bilingual(query_text))

    active_ki_ids = {
        k.id
        for k in db.query(KnowledgeItem.id)
        .filter(KnowledgeItem.is_active.is_(True), KnowledgeItem.verification_status != "archived")
        .all()
    }
    active_doc_ids = {
        d.id
        for d in db.query(DocumentRecord.id)
        .filter(DocumentRecord.is_active.is_(True), DocumentRecord.verification_status != "archived")
        .all()
    }

    chunks = db.query(DocumentChunk).all()
    scored: List[Dict[str, Any]] = []

    for chunk in chunks:
        # Skip chunks whose parent source is inactive/archived
        if chunk.knowledge_item_id and chunk.knowledge_item_id not in active_ki_ids:
            continue
        if chunk.document_id and chunk.document_id not in active_doc_ids:
            continue

        # Enforce backend RBAC BEFORE considering content
        if not can_access_record(chunk.allowed_roles_csv, caller_role):
            continue

        try:
            chunk_vec = json.loads(chunk.embedding_json or "[]")
        except Exception:
            chunk_vec = []

        vec_score = max(0.0, cosine_similarity(query_vec, chunk_vec))
        chunk_tokens = set(tokenize_bilingual(chunk.chunk_text + " " + chunk.source_title))
        kw_overlap = (
            len(query_tokens & chunk_tokens) / max(1, len(query_tokens))
            if query_tokens
            else 0.0
        )

        # Trust calibration: prefer verified_record slightly, down-weight outdated records
        trust_bonus = 0.05 if chunk.source_type == "verified_record" else 0.0
        if chunk.verification_status == "outdated":
            trust_bonus -= 0.08
        elif chunk.verification_status == "unverified":
            trust_bonus -= 0.03

        combined = (0.62 * vec_score) + (0.38 * kw_overlap) + trust_bonus
        if combined >= min_score or (kw_overlap >= 0.25):
            scored.append(
                {
                    "chunk_id": chunk.id,
                    "document_id": chunk.document_id,
                    "knowledge_item_id": chunk.knowledge_item_id,
                    "source_title": chunk.source_title,
                    "source_type": chunk.source_type,
                    "verification_status": chunk.verification_status,
                    "allowed_roles_csv": chunk.allowed_roles_csv,
                    "text": chunk.chunk_text,
                    "score": round(combined, 4),
                    "vector_score": round(vec_score, 4),
                    "keyword_score": round(kw_overlap, 4),
                }
            )

    scored.sort(key=lambda r: r["score"], reverse=True)
    return scored[: max(1, top_k)]
