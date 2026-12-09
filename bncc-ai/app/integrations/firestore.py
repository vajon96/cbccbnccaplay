"""Firestore database adapter targeting `cbcc-bncc-portal-db` via authorized credentials."""

from __future__ import annotations

from pathlib import Path
from typing import Any, Dict, List

from app.config import get_settings


class FirestoreAdapter:
    """Read-only authorized adapter for syncing approved Firestore collections into RAG."""

    def __init__(self) -> None:
        self.settings = get_settings()

    def is_configured(self) -> bool:
        cred_path = (self.settings.firebase_service_account_path or "").strip()
        return bool(cred_path and Path(cred_path).exists())

    def fetch_collection_docs(self, collection_name: str, limit: int = 100) -> List[Dict[str, Any]]:
        if not self.is_configured():
            return []
        try:
            import firebase_admin
            from firebase_admin import credentials, firestore

            if not firebase_admin._apps:
                cred = credentials.Certificate(self.settings.firebase_service_account_path)
                firebase_admin.initialize_app(cred, {"projectId": self.settings.firebase_project_id})
            client = firestore.client(database_id=self.settings.firebase_database_id)
            docs = client.collection(collection_name).limit(limit).stream()
            return [{"id": d.id, **(d.to_dict() or {})} for d in docs]
        except Exception:
            return []
