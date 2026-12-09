"""Database & website synchronization service updating BNCC AI RAG knowledge cleanly."""

from __future__ import annotations

import uuid
from datetime import datetime, timezone
from typing import Any, Dict, Optional

from sqlalchemy.orm import Session

from app.database.models import SyncState
from app.integrations.firestore import FirestoreAdapter
from app.integrations.website_api import WebsiteApiClient
from app.knowledge.ingestion import ingest_knowledge_chunks
from app.knowledge.sources import upsert_knowledge_item
from app.security.audit import write_audit_log


class SynchronizationService:
    def __init__(self) -> None:
        self.website = WebsiteApiClient()
        self.firestore = FirestoreAdapter()

    def _upsert_sync_state(
        self, db: Session, target: str, status: str, pending_changes: int = 0, error: str = ""
    ) -> SyncState:
        row = db.query(SyncState).filter(SyncState.target == target).first()
        if not row:
            row = SyncState(id=f"sync_{uuid.uuid4().hex[:12]}", target=target)
            db.add(row)
        row.last_status = status
        row.pending_changes = pending_changes
        row.last_error = error
        row.last_synced_at = datetime.now(timezone.utc)
        db.flush()
        return row

    async def sync_portal_knowledge(
        self,
        db: Session,
        *,
        bearer_token: Optional[str],
        actor_uid: str,
        actor_role: str,
    ) -> Dict[str, Any]:
        notices_synced = 0
        central_summary_synced = False
        errors = []

        # 1. Sync public notices from Express API
        try:
            notices = await self.website.fetch_public_notices()
            for n in notices[:30]:
                nid = str(n.get("id") or uuid.uuid4().hex[:10])
                title = str(n.get("title") or "BNCC Platoon Notice")
                body = str(n.get("content") or n.get("summary") or "").strip()
                if not body:
                    continue
                res = upsert_knowledge_item(
                    db,
                    item_id=f"notice_{nid}",
                    title=f"Notice: {title}",
                    category="notices",
                    subcategory=str(n.get("category") or "general"),
                    content=f"Date: {n.get('date', '')}\n\n{body}",
                    source_type="verified_record",
                    verification_status="verified",
                    min_role_level=0,
                    allowed_roles_csv="all",
                    source_reference=f"Portal Notice #{nid}",
                    updated_by=actor_uid,
                )
                ingest_knowledge_chunks(db, res["item"])
                notices_synced += 1
            self._upsert_sync_state(db, "portal_notices", "synced", 0, "")
        except Exception as exc:
            errors.append(f"notices: {exc}")
            self._upsert_sync_state(db, "portal_notices", "error", 1, str(exc))

        # 2. Sync authorized central roster aggregate summary (only aggregate counts, never PII leaks)
        try:
            central = await self.website.fetch_central_cadets(bearer_token)
            if central:
                active_count = sum(1 for r in central if not r.get("isFormerCadet"))
                former_count = sum(1 for r in central if r.get("isFormerCadet"))
                summary_text = (
                    f"Central Cadet Archive snapshot synced: Total records={len(central)}, "
                    f"Current Cadets={active_count}, Former Cadets={former_count}."
                )
                res = upsert_knowledge_item(
                    db,
                    item_id="central_roster_aggregate_snapshot",
                    title="Central Cadet Archive Aggregate Statistics",
                    category="central_archive",
                    subcategory="statistics",
                    content=summary_text,
                    source_type="verified_record",
                    verification_status="verified",
                    min_role_level=4,
                    allowed_roles_csv="staff,moderator,admin,super_admin",
                    source_reference="Live Central Cadet Database",
                    updated_by=actor_uid,
                )
                ingest_knowledge_chunks(db, res["item"])
                central_summary_synced = True
            self._upsert_sync_state(db, "central_cadets", "synced", 0, "")
        except Exception as exc:
            errors.append(f"central_cadets: {exc}")
            self._upsert_sync_state(db, "central_cadets", "error", 1, str(exc))

        # 3. Optional Firestore archive snapshot sync
        fs_docs_count = 0
        if self.firestore.is_configured():
            try:
                fs_notices = self.firestore.fetch_collection_docs("notices", limit=20)
                fs_docs_count = len(fs_notices)
                self._upsert_sync_state(db, "firestore_archive", "synced", 0, "")
            except Exception as exc:
                self._upsert_sync_state(db, "firestore_archive", "error", 1, str(exc))
        else:
            self._upsert_sync_state(db, "firestore_archive", "not_configured", 0, "")

        write_audit_log(
            db,
            actor_uid=actor_uid,
            actor_role=actor_role,
            action="DATABASE_SYNC",
            resource="portal_and_firestore",
            outcome="allowed" if not errors else "partial",
            details=f"notices_synced={notices_synced}, central_synced={central_summary_synced}, fs_docs={fs_docs_count}",
        )
        db.commit()
        return {
            "notices_synced": notices_synced,
            "central_summary_synced": central_summary_synced,
            "firestore_docs_checked": fs_docs_count,
            "errors": errors,
        }
