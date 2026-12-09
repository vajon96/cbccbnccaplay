"""Confirmation-gated admin AI operations & Admin AI Dashboard analytics."""

from __future__ import annotations

import json
import uuid
from typing import Any, Dict, List, Optional

from fastapi import APIRouter, Depends, Header, HTTPException, status
from pydantic import BaseModel, Field
from sqlalchemy.orm import Session

from app.database.connection import get_db
from app.database.models import (
    AdminTaskRequest,
    AuditLog,
    ConversationMemory,
    DocumentRecord,
    KnowledgeItem,
    SyncState,
)
from app.integrations.website_api import WebsiteApiClient
from app.knowledge.ingestion import ingest_knowledge_chunks
from app.knowledge.sources import upsert_knowledge_item
from app.security.authentication import AuthenticatedActor, require_permission
from app.security.audit import sanitize_text, write_audit_log
from app.services.health_monitor import collect_system_status

router = APIRouter(prefix="/api/v1/ai", tags=["BNCC AI Administration"])

READ_ONLY_TASKS = {
    "find_incomplete_records",
    "find_duplicate_cadet_numbers",
    "analyze_attendance",
    "search_cadets",
    "explain_database_structure",
}
CONFIRMATION_REQUIRED_TASKS = {
    "prepare_official_notice",
    "publish_notice",
    "update_knowledge_record",
    "approve_draft",
}


class AdminTaskPayload(BaseModel):
    task_type: str = Field(..., min_length=3, max_length=80)
    params: Dict[str, Any] = Field(default_factory=dict)
    confirm_execution: bool = False
    task_request_id: Optional[str] = None


@router.post("/admin/tasks")
async def run_admin_task(
    payload: AdminTaskPayload,
    authorization: Optional[str] = Header(default=None),
    actor: AuthenticatedActor = Depends(require_permission("ai:admin_tasks")),
    db: Session = Depends(get_db),
):
    task_type = payload.task_type.strip()
    website = WebsiteApiClient()

    if task_type in READ_ONLY_TASKS:
        central = await website.fetch_central_cadets(authorization)
        if task_type == "find_incomplete_records":
            incomplete = [
                {
                    "id": r.get("id"),
                    "cadetNumber": r.get("cadetNumber"),
                    "fullNameEnglish": r.get("fullNameEnglish"),
                    "missingFields": [
                        f
                        for f in ("fatherName", "motherName", "dateOfBirth", "mobileNumber", "department", "currentRank")
                        if not r.get(f)
                    ],
                }
                for r in central
                if any(
                    not r.get(f)
                    for f in ("fatherName", "motherName", "dateOfBirth", "mobileNumber", "department", "currentRank")
                )
            ]
            result = {"total_checked": len(central), "incomplete_count": len(incomplete), "records": incomplete[:50]}
        elif task_type == "find_duplicate_cadet_numbers":
            seen: Dict[str, List[str]] = {}
            for r in central:
                num = str(r.get("cadetNumber") or "").strip().upper()
                if num:
                    seen.setdefault(num, []).append(str(r.get("fullNameEnglish") or r.get("id")))
            dups = [{"cadetNumber": k, "names": v} for k, v in seen.items() if len(v) > 1]
            result = {"total_checked": len(central), "duplicate_count": len(dups), "duplicates": dups}
        elif task_type == "search_cadets":
            query = str(payload.params.get("query") or "").strip().lower()
            matches = [
                {
                    "id": r.get("id"),
                    "cadetNumber": r.get("cadetNumber"),
                    "fullNameEnglish": r.get("fullNameEnglish"),
                    "currentRank": r.get("currentRank"),
                    "cadetStatus": "Ex-Cadet" if r.get("isFormerCadet") else "Current Cadet",
                }
                for r in central
                if not query
                or query in str(r.get("cadetNumber") or "").lower()
                or query in str(r.get("fullNameEnglish") or "").lower()
            ]
            result = {"query": query, "count": len(matches), "matches": matches[:50]}
        elif task_type == "analyze_attendance":
            result = {
                "total_central_records": len(central),
                "note": "Detailed per-parade attendance logs are linked inside Cadet Attendance Management.",
            }
        else:
            result = {
                "tables": [
                    "knowledge_items",
                    "document_records",
                    "document_chunks",
                    "conversation_memory",
                    "admin_task_requests",
                    "audit_logs",
                    "sync_state",
                    "system_config",
                ],
                "portal_stores": [
                    "CentralCadetRecord",
                    "UserAccountRecord",
                    "CadetProfileRecord",
                    "CertificateRequestRecord",
                    "NoticeRecord",
                ],
            }

        write_audit_log(
            db,
            actor_uid=actor.uid,
            actor_role=actor.role.value,
            action=f"ADMIN_TASK:{task_type}",
            resource="central_cadets",
            details=f"read_only=true",
        )
        db.commit()
        return {"status": "completed", "requires_confirmation": False, "task_type": task_type, "result": result}

    if task_type not in CONFIRMATION_REQUIRED_TASKS:
        raise HTTPException(
            status_code=status.HTTP_400_BAD_REQUEST,
            detail=f"Unknown or unsupported admin task '{task_type}'.",
        )

    # Step 1: Preview & Queue Confirmation Request
    if not payload.confirm_execution:
        task_req = AdminTaskRequest(
            id=f"tsk_{uuid.uuid4().hex[:14]}",
            task_type=task_type,
            requested_by_uid=actor.uid,
            requested_by_role=actor.role.value,
            payload_json=json.dumps(payload.params, ensure_ascii=False),
            preview_summary=sanitize_text(
                f"Confirmation required before executing '{task_type}' with keys: {', '.join(payload.params.keys())}",
                500,
            ),
            requires_confirmation=True,
            status="pending_confirmation",
        )
        db.add(task_req)
        write_audit_log(
            db,
            actor_uid=actor.uid,
            actor_role=actor.role.value,
            action="ADMIN_TASK_PREVIEW",
            resource=task_req.id,
            details=f"task_type={task_type}",
        )
        db.commit()
        return {
            "status": "pending_confirmation",
            "requires_confirmation": True,
            "task_request_id": task_req.id,
            "preview_summary": task_req.preview_summary,
            "task_type": task_type,
            "message": "Explicit administrator confirmation (confirm_execution=true) is required to apply this action.",
        }

    # Step 2: Confirmed Execution
    task_req = None
    if payload.task_request_id:
        task_req = (
            db.query(AdminTaskRequest)
            .filter(AdminTaskRequest.id == payload.task_request_id)
            .first()
        )
    params = (
        json.loads(task_req.payload_json)
        if task_req and not payload.params
        else payload.params
    )

    execution_result: Dict[str, Any] = {}
    if task_type in {"prepare_official_notice", "publish_notice", "update_knowledge_record"}:
        title = str(params.get("title") or "Official CBCC BNCC Notice")
        content = str(params.get("content") or "")
        if not content.strip():
            raise HTTPException(status_code=400, detail="Content is required to save notice or knowledge record.")
        res = upsert_knowledge_item(
            db,
            item_id=params.get("id"),
            title=title,
            category=str(params.get("category") or "notices"),
            content=content,
            source_type="verified_record",
            verification_status="verified",
            allowed_roles_csv=str(params.get("allowed_roles_csv") or "all"),
            source_reference=f"Confirmed Admin Task ({task_type})",
            updated_by=actor.uid,
        )
        chunks = ingest_knowledge_chunks(db, res["item"])
        execution_result = {
            "knowledge_item_id": res["item"].id,
            "status": res["status"],
            "chunks_indexed": chunks,
        }
    elif task_type == "approve_draft":
        execution_result = {
            "approved": True,
            "approved_by": actor.uid,
            "draft_id": params.get("draft_id"),
        }

    if task_req:
        task_req.status = "executed"
        task_req.confirmed_by_uid = actor.uid
        task_req.result_json = json.dumps(execution_result, ensure_ascii=False)

    write_audit_log(
        db,
        actor_uid=actor.uid,
        actor_role=actor.role.value,
        action=f"ADMIN_TASK_EXECUTED:{task_type}",
        resource=task_req.id if task_req else task_type,
        details=json.dumps(execution_result, ensure_ascii=False),
    )
    db.commit()
    return {
        "status": "executed",
        "requires_confirmation": False,
        "task_type": task_type,
        "result": execution_result,
    }


@router.get("/dashboard")
async def get_admin_dashboard(
    actor: AuthenticatedActor = Depends(require_permission("ai:read_dashboard")),
    db: Session = Depends(get_db),
):
    status_snapshot = await collect_system_status(db)
    recent_conversations = (
        db.query(ConversationMemory)
        .order_by(ConversationMemory.created_at.desc())
        .limit(20)
        .all()
    )
    failed_queries = (
        db.query(ConversationMemory)
        .filter(ConversationMemory.status.in_(["failed", "no_data", "blocked_injection"]))
        .order_by(ConversationMemory.created_at.desc())
        .limit(15)
        .all()
    )
    audit_logs = (
        db.query(AuditLog).order_by(AuditLog.created_at.desc()).limit(30).all()
    )
    pending_tasks = (
        db.query(AdminTaskRequest)
        .filter(AdminTaskRequest.status == "pending_confirmation")
        .order_by(AdminTaskRequest.created_at.desc())
        .all()
    )
    sync_states = db.query(SyncState).all()
    recent_docs = (
        db.query(DocumentRecord)
        .filter(DocumentRecord.is_active.is_(True))
        .order_by(DocumentRecord.created_at.desc())
        .limit(15)
        .all()
    )
    outdated_items = (
        db.query(KnowledgeItem)
        .filter(
            KnowledgeItem.is_active.is_(True),
            KnowledgeItem.verification_status.in_(["outdated", "unverified"]),
        )
        .all()
    )

    return {
        "viewer": {"uid": actor.uid, "role": actor.role.value, "name": actor.display_name},
        "system_status": status_snapshot,
        "recent_conversations": [
            {
                "id": c.id,
                "session_id": c.session_id,
                "user_role": c.user_role,
                "role": c.role,
                "message": c.message[:220],
                "model_used": c.model_used,
                "status": c.status,
                "created_at": c.created_at.isoformat() if c.created_at else None,
            }
            for c in recent_conversations
        ],
        "failed_queries": [
            {
                "id": f.id,
                "user_role": f.user_role,
                "message": f.message[:220],
                "status": f.status,
                "created_at": f.created_at.isoformat() if f.created_at else None,
            }
            for f in failed_queries
        ],
        "audit_logs": [
            {
                "id": a.id,
                "actor_uid": a.actor_uid,
                "actor_role": a.actor_role,
                "action": a.action,
                "resource": a.resource,
                "outcome": a.outcome,
                "details": a.details,
                "created_at": a.created_at.isoformat() if a.created_at else None,
            }
            for a in audit_logs
        ],
        "pending_tasks": [
            {
                "id": t.id,
                "task_type": t.task_type,
                "requested_by_uid": t.requested_by_uid,
                "preview_summary": t.preview_summary,
                "created_at": t.created_at.isoformat() if t.created_at else None,
            }
            for t in pending_tasks
        ],
        "sync_states": [
            {
                "target": s.target,
                "pending_changes": s.pending_changes,
                "last_status": s.last_status,
                "last_synced_at": s.last_synced_at.isoformat() if s.last_synced_at else None,
            }
            for s in sync_states
        ],
        "recent_documents": [
            {"id": d.id, "title": d.title, "version": d.version, "chunks": d.chunk_count}
            for d in recent_docs
        ],
        "flagged_knowledge": [
            {
                "id": k.id,
                "title": k.title,
                "verification_status": k.verification_status,
                "contradicts_id": k.contradicts_id,
            }
            for k in outdated_items
        ],
    }
