"""Optional online AI provider integration (Gemini or OpenAI-compatible)."""

from __future__ import annotations

from typing import Any, Dict, List

import httpx

from app.config import get_settings


class OnlineAIClient:
    """Strictly optional online inference provider. Disabled automatically in offline mode."""

    def __init__(self) -> None:
        self.settings = get_settings()

    def is_configured(self) -> bool:
        if self.settings.offline_only:
            return False
        provider = (self.settings.online_ai_provider or "none").strip().lower()
        return provider in {"gemini", "openai", "deepseek"} and bool(
            (self.settings.online_ai_api_key or "").strip()
        )

    async def generate(
        self,
        *,
        system_prompt: str,
        messages: List[Dict[str, str]],
        temperature: float = 0.2,
    ) -> Dict[str, Any]:
        if not self.is_configured():
            raise RuntimeError("Online AI provider is disabled or unconfigured.")

        provider = self.settings.online_ai_provider.strip().lower()
        api_key = self.settings.online_ai_api_key.strip()
        model = self.settings.online_ai_model.strip()

        if provider == "gemini":
            url = (
                f"https://generativelanguage.googleapis.com/v1beta/models/"
                f"{model}:generateContent"
            )
            contents = [
                {
                    "role": "model" if m["role"] == "assistant" else "user",
                    "parts": [{"text": m["content"]}],
                }
                for m in messages
            ]
            payload = {
                "system_instruction": {"parts": [{"text": system_prompt}]},
                "contents": contents,
                "generationConfig": {"temperature": temperature},
            }
            async with httpx.AsyncClient(timeout=20.0) as client:
                res = await client.post(
                    url,
                    headers={"x-goog-api-key": api_key, "Content-Type": "application/json"},
                    json=payload,
                )
                res.raise_for_status()
                data = res.json()
                candidates = data.get("candidates") or []
                parts = ((candidates[0].get("content") or {}).get("parts") or []) if candidates else []
                text = "".join(str(p.get("text") or "") for p in parts).strip()
                if not text:
                    raise RuntimeError("Online Gemini response was empty.")
                return {"text": text, "model": model, "provider": "online_gemini"}

        # OpenAI-compatible (OpenAI / DeepSeek API)
        base_url = (
            self.settings.online_ai_base_url.strip()
            or ("https://api.deepseek.com/v1" if provider == "deepseek" else "https://api.openai.com/v1")
        ).rstrip("/")
        async with httpx.AsyncClient(timeout=20.0) as client:
            res = await client.post(
                f"{base_url}/chat/completions",
                headers={
                    "Authorization": f"Bearer {api_key}",
                    "Content-Type": "application/json",
                },
                json={
                    "model": model,
                    "temperature": temperature,
                    "messages": [{"role": "system", "content": system_prompt}, *messages],
                },
            )
            res.raise_for_status()
            data = res.json()
            text = str((((data.get("choices") or [{}])[0].get("message") or {}).get("content")) or "").strip()
            if not text:
                raise RuntimeError("Online provider returned an empty completion.")
            return {"text": text, "model": model, "provider": f"online_{provider}"}
