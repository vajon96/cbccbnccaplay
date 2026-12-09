"""Offline bootstrap CLI: initializes database, seeds verified BNCC knowledge, verifies Ollama & embeddings."""

from __future__ import annotations

import asyncio
import json
import sys
from pathlib import Path

ROOT = Path(__file__).resolve().parent.parent
if str(ROOT) not in sys.path:
    sys.path.insert(0, str(ROOT))

from app.ai.model_router import ModelRouter
from app.database.connection import SessionLocal, init_database
from app.knowledge.sources import seed_verified_bncc_knowledge
from app.services.health_monitor import collect_system_status


async def _bootstrap() -> None:
    print("[BNCC AI] Initializing SQLite/SQLAlchemy database...")
    init_database()

    with SessionLocal() as db:
        seed_result = seed_verified_bncc_knowledge(db)
        print(
            f"[BNCC AI] Verified BNCC knowledge seeded: "
            f"created/updated={seed_result['created']}, skipped={seed_result['skipped']}"
        )
        status = await collect_system_status(db)
        router = ModelRouter()
        model_info = await router.get_status()

    print("\n[BNCC AI] Readiness Summary:")
    print(json.dumps({**status, "router_detail": model_info}, indent=2, ensure_ascii=False))
    if not status["offline_ai_ready"]:
        print(
            "\n[Action Needed for Offline LLM Inference]\n"
            "Local Ollama was not detected or has no compatible model loaded yet.\n"
            "Install Ollama and pull a recommended bilingual model:\n"
            "  ollama pull qwen2.5:7b\n"
            "  ollama pull nomic-embed-text"
        )


if __name__ == "__main__":
    asyncio.run(_bootstrap())
