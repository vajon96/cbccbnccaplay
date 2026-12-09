"""Persistent conversation memory per user & session."""

from __future__ import annotations

import json
import uuid
from typing import Dict, List

from sqlalchemy import desc, select
from sqlalchemy.orm import Session

from app.database.models import ConversationMemory
from app.security.audit import redact_sensitive_output, sanitize_text


def save_turn(
    db: Session,
    *,
    session_id: str,
    user_id: str,
    user_role: str,
    role: str,
    message: str,
    language: str,
    model_used: str = "none",
    citations: List[dict] | None = None,
    status: str = "ok",
) -> ConversationMemory:
    row = ConversationMemory(
        id=f"mem_{uuid.uuid4().hex[:16]}",
        session_id=sanitize_text(session_id, 128),
        user_id=sanitize_text(user_id, 128),
        user_role=sanitize_text(user_role, 40),
        role=role,
        message=redact_sensitive_output(sanitize_text(message, 8000)),
        language=language,
        model_used=model_used,
        citations_json=json.dumps(citations or [], ensure_ascii=False),
        status=status,
    )
    db.add(row)
    return row


def load_recent_history(
    db: Session, *, session_id: str, user_id: str, limit: int = 10
) -> List[Dict[str, str]]:
    stmt = (
        select(ConversationMemory)
        .where(
            ConversationMemory.session_id == session_id,
            ConversationMemory.user_id == user_id,
        )
        .order_by(desc(ConversationMemory.created_at))
        .limit(limit)
    )
    rows = list(db.execute(stmt).scalars())
    rows.reverse()
    return [{"role": r.role, "content": r.message} for r in rows]
