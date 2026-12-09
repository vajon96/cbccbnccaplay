"""System health & honest AI readiness probe service."""

from __future__ import annotations

from typing import Any, Dict

from sqlalchemy import text
from sqlalchemy.orm import Session

from app.ai.embeddings import get_embedding_service
from app.ai.model_router import ModelRouter
from app.config import get_settings
from app.database.models import (
    ConversationMemory,
    DocumentChunk,
    DocumentRecord,
    KnowledgeItem,
    SyncState,
)
from app.integrations.website_api import WebsiteApiClient


async def collect_system_status(db: Session) -> Dict[str, Any]:
    settings = get_settings()
    router = ModelRouter()
    website = WebsiteApiClient()
    embedder = get_embedding_service()

    db_connected = False
    try:
        db.execute(text("SELECT 1"))
        db_connected = True
    except Exception:
        db_connected = False

    model_status = await router.get_status()
    website_status = await website.check_health()

    total_knowledge = db.query(KnowledgeItem).filter(KnowledgeItem.is_active.is_(True)).count()
    verified_knowledge = (
        db.query(KnowledgeItem)
        .filter(KnowledgeItem.is_active.is_(True), KnowledgeItem.verification_status == "verified")
        .count()
    )
    outdated_knowledge = (
        db.query(KnowledgeItem)
        .filter(KnowledgeItem.is_active.is_(True), KnowledgeItem.verification_status == "outdated")
        .count()
    )
    unverified_knowledge = (
        db.query(KnowledgeItem)
        .filter(KnowledgeItem.is_active.is_(True), KnowledgeItem.verification_status == "unverified")
        .count()
    )
    indexed_docs = db.query(DocumentRecord).filter(DocumentRecord.is_active.is_(True)).count()
    total_chunks = db.query(DocumentChunk).count()
    pending_sync = (
        db.query(SyncState).filter(SyncState.pending_changes > 0).count()
    )
    conversations_count = db.query(ConversationMemory).count()
    failed_queries_count = (
        db.query(ConversationMemory)
        .filter(ConversationMemory.status.in_(["failed", "no_data", "blocked_injection"]))
        .count()
    )

    return {
        "service": "BNCC AI — Cox's Bazar City College BNCC Platoon",
        "version": "1.0.0",
        "online_ai_available": model_status["online_ai_available"],
        "offline_ai_ready": model_status["offline_ai_ready"],
        "ollama_reachable": model_status["ollama_reachable"],
        "installed_local_models": model_status["installed_local_models"],
        "active_local_model": model_status["active_local_model"],
        "active_mode": model_status["active_mode"],
        "offline_only_mode": settings.offline_only,
        "local_knowledge_available": total_chunks > 0,
        "database_connected": db_connected,
        "website_connected": bool(website_status.get("connected")),
        "synchronization_pending": pending_sync > 0,
        "pending_sync_targets": pending_sync,
        "embedding_backend": embedder.backend_name,
        "vector_store_backend": settings.vector_store_backend,
        "counts": {
            "knowledge_items": total_knowledge,
            "verified_items": verified_knowledge,
            "outdated_items": outdated_knowledge,
            "unverified_items": unverified_knowledge,
            "indexed_documents": indexed_docs,
            "chunks": total_chunks,
            "conversations": conversations_count,
            "failed_or_unanswered_queries": failed_queries_count,
        },
        "local_status_detail": model_status["local_status_detail"],
    }
