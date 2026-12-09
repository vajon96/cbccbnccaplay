"""Hybrid AI model router handling automatic online/offline engine switching."""

from __future__ import annotations

from typing import Any, Dict, List

from app.ai.local_model import LocalOllamaClient
from app.ai.online_model import OnlineAIClient
from app.config import get_settings


class ModelRouter:
    """Routes inference cleanly: Local Ollama first in offline mode, Online with automatic Local failover."""

    def __init__(self) -> None:
        self.settings = get_settings()
        self.local_client = LocalOllamaClient()
        self.online_client = OnlineAIClient()

    async def get_status(self) -> Dict[str, Any]:
        local_status = await self.local_client.probe_status()
        online_configured = self.online_client.is_configured()
        active_mode = (
            "offline_ollama"
            if (self.settings.offline_only and local_status.offline_inference_ready)
            else "online_ai"
            if online_configured
            else "offline_ollama"
            if local_status.offline_inference_ready
            else "local_knowledge_rag_only"
        )
        return {
            "active_mode": active_mode,
            "offline_only_mode": self.settings.offline_only,
            "online_ai_available": online_configured,
            "online_provider": self.settings.online_ai_provider if online_configured else "none",
            "offline_ai_ready": local_status.offline_inference_ready,
            "ollama_reachable": local_status.ollama_reachable,
            "installed_local_models": local_status.installed_models,
            "active_local_model": local_status.active_model,
            "local_status_detail": local_status.detail,
        }

    async def route_completion(
        self,
        *,
        system_prompt: str,
        messages: List[Dict[str, str]],
        prefer_local: bool = False,
    ) -> Dict[str, Any]:
        if prefer_local or self.settings.offline_only:
            return await self.local_client.generate(system_prompt=system_prompt, messages=messages)

        # Try local Ollama first when available to minimize external dependency; fallback to online if configured
        local_status = await self.local_client.probe_status()
        if local_status.offline_inference_ready:
            try:
                return await self.local_client.generate(system_prompt=system_prompt, messages=messages)
            except Exception:
                pass

        if self.online_client.is_configured():
            return await self.online_client.generate(system_prompt=system_prompt, messages=messages)

        raise RuntimeError(local_status.detail)
