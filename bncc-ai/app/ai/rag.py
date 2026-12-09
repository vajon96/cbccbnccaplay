"""Retrieval-Augmented Generation (RAG) pipeline with strict citation & honesty guarantees."""

from __future__ import annotations

from typing import Any, Dict, List

from sqlalchemy.orm import Session

from app.ai.model_router import ModelRouter
from app.ai.prompt_manager import build_system_prompt, detect_language, format_grounded_prompt
from app.knowledge.retrieval import hybrid_search
from app.security.authentication import AuthenticatedActor
from app.security.audit import detect_prompt_injection, redact_sensitive_output


def _synthesize_deterministic_answer(
    question: str,
    language: str,
    contexts: List[Dict[str, Any]],
    live_context: str,
) -> str:
    """Grounded deterministic answer when no LLM (local Ollama or online) is loaded yet."""
    if not contexts and not live_context.strip():
        if language in {"bn", "mixed"}:
            return (
                "আমার যাচাইকৃত BNCC Knowledge Base ও অনুমোদিত নথিতে এই প্রশ্নের নির্ভরযোগ্য তথ্য পাওয়া যায়নি। "
                "অনুগ্রহ করে প্লাটুন অ্যাডমিনিস্ট্রেটরের সাথে যোগাযোগ করুন অথবা সংশ্লিষ্ট নথি আপলোড ও ইনডেক্স করুন।"
            )
        return (
            "Reliable information for this query was not found in the verified BNCC Knowledge Base or authorized records. "
            "Please contact Platoon Administration or upload and index the relevant official document."
        )

    bullets = []
    outdated_warnings = []
    for idx, c in enumerate(contexts[:4], start=1):
        status_note = ""
        if c["verification_status"] == "outdated":
            status_note = " [Outdated Record]"
            outdated_warnings.append(c["source_title"])
        elif c["verification_status"] == "unverified":
            status_note = " [Unverified Source]"
        bullets.append(
            f"{idx}. **{c['source_title']}** ({c['source_type']}{status_note}):\n{c['text']}"
        )

    header = (
        "যাচাইকৃত বিএনসিসি জ্ঞানভান্ডার ও অনুমোদিত তথ্যসূত্র থেকে প্রাপ্ত উত্তর:"
        if language in {"bn", "mixed"}
        else "Grounded answer from verified BNCC Knowledge Base & authorized sources:"
    )
    parts = [header]
    if live_context.strip():
        parts.append(live_context.strip())
    if bullets:
        parts.append("\n\n".join(bullets))
    if outdated_warnings:
        warn = (
            f"সতর্কতা: '{', '.join(outdated_warnings)}' তথ্যটি outdated হিসেবে চিহ্নিত।"
            if language in {"bn", "mixed"}
            else f"Notice: '{', '.join(outdated_warnings)}' is marked as outdated."
        )
        parts.append(warn)
    return "\n\n".join(parts)


class RAGEngine:
    def __init__(self) -> None:
        self.router = ModelRouter()

    async def answer(
        self,
        db: Session,
        *,
        actor: AuthenticatedActor,
        question: str,
        history: List[Dict[str, str]],
        authorized_live_context: str = "",
        prefer_local: bool = False,
    ) -> Dict[str, Any]:
        language = detect_language(question)
        if detect_prompt_injection(question):
            msg = (
                "নিরাপত্তা নীতিমালা অনুযায়ী এই অনুরোধটি প্রক্রিয়া করা সম্ভব নয়। অনুগ্রহ করে বিএনসিসি বিষয়ক বৈধ প্রশ্ন করুন।"
                if language in {"bn", "mixed"}
                else "This request cannot be processed under BNCC AI security policy."
            )
            return {
                "answer": msg,
                "language": language,
                "model_used": "security_policy_guard",
                "provider": "guardrail",
                "citations": [],
                "status": "blocked_injection",
            }

        contexts = hybrid_search(db, query_text=question, caller_role=actor.role, top_k=5)
        citations = [
            {
                "source_title": c["source_title"],
                "source_type": c["source_type"],
                "verification_status": c["verification_status"],
                "score": round(float(c["score"]), 4),
            }
            for c in contexts
        ]

        if not contexts and not authorized_live_context.strip():
            no_data = _synthesize_deterministic_answer(question, language, [], "")
            return {
                "answer": no_data,
                "language": language,
                "model_used": "knowledge_guard",
                "provider": "rag_grounding",
                "citations": [],
                "status": "no_data",
            }

        system_prompt = build_system_prompt(actor.role.value, actor.display_name, language)
        grounded_user_msg = format_grounded_prompt(question, contexts, authorized_live_context)
        messages = [*history[-8:], {"role": "user", "content": grounded_user_msg}]

        try:
            completion = await self.router.route_completion(
                system_prompt=system_prompt,
                messages=messages,
                prefer_local=prefer_local,
            )
            clean_answer = redact_sensitive_output(completion["text"])
            return {
                "answer": clean_answer,
                "language": language,
                "model_used": completion["model"],
                "provider": completion["provider"],
                "citations": citations,
                "status": "ok",
            }
        except Exception:
            fallback_answer = _synthesize_deterministic_answer(
                question, language, contexts, authorized_live_context
            )
            return {
                "answer": redact_sensitive_output(fallback_answer),
                "language": language,
                "model_used": "deterministic_local_rag",
                "provider": "local_knowledge_base",
                "citations": citations,
                "status": "ok",
            }
