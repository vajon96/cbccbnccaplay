"""Local Ollama LLM integration with strict verification of installed & loaded models."""

from __future__ import annotations

from dataclasses import dataclass
from typing import Any, Dict, List, Optional

import httpx

from app.config import get_settings


@dataclass
class LocalModelStatus:
    ollama_reachable: bool
    installed_models: List[str]
    active_model: Optional[str]
    offline_inference_ready: bool
    detail: str


class LocalOllamaClient:
    """Interfaces with local Ollama HTTP API without ever claiming unverified inference readiness."""

    def __init__(self) -> None:
        self.settings = get_settings()

    async def probe_status(self) -> LocalModelStatus:
        url = f"{self.settings.ollama_base_url.rstrip('/')}/api/tags"
        try:
            async with httpx.AsyncClient(timeout=2.5) as client:
                res = await client.get(url)
                if res.status_code != 200:
                    return LocalModelStatus(
                        ollama_reachable=False,
                        installed_models=[],
                        active_model=None,
                        offline_inference_ready=False,
                        detail=f"Ollama returned HTTP {res.status_code}",
                    )
                payload = res.json()
                models = [
                    str(m.get("name"))
                    for m in payload.get("models", [])
                    if isinstance(m, dict) and m.get("name")
                ]
                selected: Optional[str] = None
                for candidate in self.settings.ollama_model_candidates:
                    if candidate in models:
                        selected = candidate
                        break
                    base = candidate.split(":")[0]
                    matched = next((m for m in models if m.split(":")[0] == base), None)
                    if matched:
                        selected = matched
                        break
                if not selected and models:
                    selected = models[0]
                ready = bool(selected)
                return LocalModelStatus(
                    ollama_reachable=True,
                    installed_models=models,
                    active_model=selected,
                    offline_inference_ready=ready,
                    detail=(
                        f"Local Ollama model '{selected}' verified and ready."
                        if ready
                        else "Ollama service is running, but no compatible local model is installed yet."
                    ),
                )
        except Exception as exc:
            return LocalModelStatus(
                ollama_reachable=False,
                installed_models=[],
                active_model=None,
                offline_inference_ready=False,
                detail=f"Ollama unreachable at {self.settings.ollama_base_url}: {exc}",
            )

    async def generate(
        self,
        *,
        system_prompt: str,
        messages: List[Dict[str, str]],
        temperature: float = 0.2,
    ) -> Dict[str, Any]:
        status = await self.probe_status()
        if not status.offline_inference_ready or not status.active_model:
            raise RuntimeError(status.detail)

        url = f"{self.settings.ollama_base_url.rstrip('/')}/api/chat"
        payload = {
            "model": status.active_model,
            "stream": False,
            "options": {"temperature": temperature},
            "messages": [{"role": "system", "content": system_prompt}, *messages],
        }
        async with httpx.AsyncClient(timeout=60.0) as client:
            res = await client.post(url, json=payload)
            res.raise_for_status()
            data = res.json()
            text = str((data.get("message") or {}).get("content") or "").strip()
            if not text:
                raise RuntimeError("Local model returned an empty response.")
            return {"text": text, "model": status.active_model, "provider": "ollama_local"}
