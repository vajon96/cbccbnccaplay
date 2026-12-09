"""Authenticated REST client connecting BNCC AI to the CBCC BNCC Express Website API."""

from __future__ import annotations

from typing import Any, Dict, List, Optional

import httpx

from app.config import get_settings


class WebsiteApiClient:
    """Connects strictly via authenticated HTTP endpoints — never raw unauthenticated DB access."""

    def __init__(self) -> None:
        self.settings = get_settings()

    def _headers(self, bearer_token: Optional[str] = None) -> Dict[str, str]:
        headers = {"Accept": "application/json"}
        if bearer_token:
            headers["Authorization"] = (
                bearer_token if bearer_token.startswith("Bearer ") else f"Bearer {bearer_token}"
            )
        elif self.settings.service_token:
            headers["Authorization"] = f"Bearer {self.settings.service_token}"
        return headers

    async def check_health(self) -> Dict[str, Any]:
        url = f"{self.settings.website_api_base_url.rstrip('/')}/api/cadet-system/org-config"
        try:
            async with httpx.AsyncClient(timeout=4.0) as client:
                res = await client.get(url)
                return {"connected": res.status_code == 200, "status_code": res.status_code}
        except Exception as exc:
            return {"connected": False, "error": str(exc)}

    async def fetch_public_notices(self) -> List[Dict[str, Any]]:
        url = f"{self.settings.website_api_base_url.rstrip('/')}/api/notices"
        try:
            async with httpx.AsyncClient(timeout=6.0) as client:
                res = await client.get(url)
                if res.status_code == 200:
                    data = res.json()
                    return data.get("notices", data if isinstance(data, list) else [])
        except Exception:
            pass
        return []

    async def fetch_authorized_cadet_accounts(self, bearer_token: Optional[str]) -> List[Dict[str, Any]]:
        if not bearer_token:
            return []
        url = f"{self.settings.website_api_base_url.rstrip('/')}/api/admin/cadet-linking/accounts"
        try:
            async with httpx.AsyncClient(timeout=8.0) as client:
                res = await client.get(url, headers=self._headers(bearer_token))
                if res.status_code == 200:
                    return res.json().get("accounts", [])
        except Exception:
            pass
        return []

    async def fetch_central_cadets(self, bearer_token: Optional[str]) -> List[Dict[str, Any]]:
        if not bearer_token:
            return []
        url = f"{self.settings.website_api_base_url.rstrip('/')}/api/admin/central-cadets"
        try:
            async with httpx.AsyncClient(timeout=8.0) as client:
                res = await client.get(url, headers=self._headers(bearer_token))
                if res.status_code == 200:
                    return res.json().get("records", [])
        except Exception:
            pass
        return []

    async def fetch_own_profile(self, user_id: str, bearer_token: Optional[str]) -> Optional[Dict[str, Any]]:
        if not user_id or not bearer_token:
            return None
        url = f"{self.settings.website_api_base_url.rstrip('/')}/api/cadet-system/profile/{user_id}"
        try:
            async with httpx.AsyncClient(timeout=8.0) as client:
                res = await client.get(url, headers=self._headers(bearer_token))
                if res.status_code == 200:
                    return res.json().get("bundle")
        except Exception:
            pass
        return None
