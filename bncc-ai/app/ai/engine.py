"""Central BNCC AI Engine coordinating RAG, authorized module context, memory, and auditing."""

from __future__ import annotations

from typing import Any, Dict, Optional

from sqlalchemy.orm import Session

from app.ai.memory import load_recent_history, save_turn
from app.ai.rag import RAGEngine
from app.integrations.website_api import WebsiteApiClient
from app.security.authentication import AuthenticatedActor
from app.security.permissions import AIRole, has_permission
from app.security.audit import sanitize_text, write_audit_log


class BNCCAIEngine:
    def __init__(self) -> None:
        self.rag = RAGEngine()
        self.website = WebsiteApiClient()

    async def _build_authorized_live_context(
        self, actor: AuthenticatedActor, question: str, bearer_token: Optional[str]
    ) -> str:
        """Fetch live module context STRICTLY after backend permission checks."""
        parts = []
        q_lower = question.lower()

        if any(k in q_lower for k in ("notice", "নোটিশ", "ভর্তি", "recruitment", "admission")):
            notices = await self.website.fetch_public_notices()
            if notices:
                lines = [
                    f"- {n.get('title', 'Notice')} ({n.get('date', '')}): {str(n.get('summary') or n.get('content') or '')[:220]}"
                    for n in notices[:3]
                ]
                parts.append("Public Notices (Live Portal):\n" + "\n".join(lines))

        if (
            actor.role in {AIRole.CURRENT_CADET, AIRole.EX_CADET}
            and has_permission(actor.role, "ai:read_own_profile")
            and any(k in q_lower for k in ("my ", "আমার", "profile", "প্রোফাইল", "rank", "training", "র‍্যাংক"))
        ):
            bundle = await self.website.fetch_own_profile(actor.uid, bearer_token)
            if bundle and bundle.get("cadetProfile"):
                cp = bundle["cadetProfile"]
                parts.append(
                    f"Authorized Personal Cadet Summary ({cp.get('cadetNumber', 'N/A')}): "
                    f"Name={cp.get('fullNameEnglish')}, Rank={cp.get('currentRank')}, "
                    f"Status={cp.get('cadetStatus')}, Wing={cp.get('wing')}, "
                    f"Battalion={cp.get('battalion')}, Company={cp.get('company')}."
                )

        if has_permission(actor.role, "ai:search_cadet_records") and any(
            k in q_lower for k in ("তালিকা", "list", "count", "কতজন", "incomplete", "duplicate", "record")
        ):
            central = await self.website.fetch_central_cadets(bearer_token)
            if central:
                parts.append(
                    f"Authorized Central Cadet Archive Summary: Total central archive records visible = {len(central)}."
                )

        return "\n\n".join(parts)

    async def process_chat(
        self,
        db: Session,
        *,
        actor: AuthenticatedActor,
        message: str,
        session_id: str,
        bearer_token: Optional[str] = None,
        prefer_local: bool = False,
        trace_id: str = "",
        ip_address: str = "",
    ) -> Dict[str, Any]:
        clean_msg = sanitize_text(message, 2000)
        clean_session = sanitize_text(session_id or f"sess_{actor.uid}", 128)

        history = load_recent_history(db, session_id=clean_session, user_id=actor.uid, limit=10)
        live_context = await self._build_authorized_live_context(actor, clean_msg, bearer_token)

        result = await self.rag.answer(
            db,
            actor=actor,
            question=clean_msg,
            history=history,
            authorized_live_context=live_context,
            prefer_local=prefer_local,
        )

        save_turn(
            db,
            session_id=clean_session,
            user_id=actor.uid,
            user_role=actor.role.value,
            role="user",
            message=clean_msg,
            language=result["language"],
            status="ok",
        )
        save_turn(
            db,
            session_id=clean_session,
            user_id=actor.uid,
            user_role=actor.role.value,
            role="assistant",
            message=result["answer"],
            language=result["language"],
            model_used=result["model_used"],
            citations=result["citations"],
            status=result["status"],
        )
        write_audit_log(
            db,
            actor_uid=actor.uid,
            actor_role=actor.role.value,
            action="AI_CHAT_QUERY",
            resource=clean_session,
            outcome="denied" if result["status"] == "blocked_injection" else "allowed",
            details=f"model={result['model_used']}, citations={len(result['citations'])}",
            trace_id=trace_id,
            ip_address=ip_address,
        )

        return {
            "session_id": clean_session,
            "role": actor.role.value,
            **result,
        }
