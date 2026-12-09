"""Firebase Authentication verification adapter for BNCC AI."""

from __future__ import annotations

from pathlib import Path
from typing import Any, Dict, Optional

from app.config import get_settings


class FirebaseAuthAdapter:
    """Optional Firebase Admin Auth verifier when service account credentials exist on server."""

    def __init__(self) -> None:
        self.settings = get_settings()
        self._initialized = False

    def _ensure_app(self) -> bool:
        if self._initialized:
            return True
        cred_path = (self.settings.firebase_service_account_path or "").strip()
        if not cred_path or not Path(cred_path).exists():
            return False
        try:
            import firebase_admin
            from firebase_admin import credentials

            if not firebase_admin._apps:
                cred = credentials.Certificate(cred_path)
                firebase_admin.initialize_app(cred, {"projectId": self.settings.firebase_project_id})
            self._initialized = True
            return True
        except Exception:
            return False

    def verify_id_token(self, id_token: str) -> Optional[Dict[str, Any]]:
        if not id_token or not self._ensure_app():
            return None
        try:
            from firebase_admin import auth

            return auth.verify_id_token(id_token)
        except Exception:
            return None
