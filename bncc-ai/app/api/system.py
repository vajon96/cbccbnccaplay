"""System health, honest AI readiness status, 25-module registry, and sync routes."""

from __future__ import annotations

from typing import Optional

from fastapi import APIRouter, Depends, Header
from sqlalchemy.orm import Session

from app.database.connection import get_db
from app.integrations.module_registry import get_module_registry
from app.security.authentication import AuthenticatedActor, get_optional_actor, require_permission
from app.services.health_monitor import collect_system_status
from app.services.synchronization import SynchronizationService

router = APIRouter(prefix="/api/v1/ai", tags=["BNCC AI System"])


@router.get("/status")
async def get_ai_status(db: Session = Depends(get_db)):
    return await collect_system_status(db)


@router.get("/health")
async def get_health(db: Session = Depends(get_db)):
    status_data = await collect_system_status(db)
    return {
        "status": "ok" if status_data["database_connected"] else "degraded",
        "database_connected": status_data["database_connected"],
        "offline_ai_ready": status_data["offline_ai_ready"],
        "online_ai_available": status_data["online_ai_available"],
        "local_knowledge_available": status_data["local_knowledge_available"],
    }


@router.get("/modules")
def list_website_modules(
    actor: AuthenticatedActor = Depends(get_optional_actor),
):
    modules = get_module_registry()
    return {
        "caller_role": actor.role.value,
        "total_modules": len(modules),
        "modules": [m.model_dump() for m in modules],
    }


@router.post("/sync")
async def sync_databases(
    authorization: Optional[str] = Header(default=None),
    actor: AuthenticatedActor = Depends(require_permission("ai:sync_database")),
    db: Session = Depends(get_db),
):
    service = SynchronizationService()
    return await service.sync_portal_knowledge(
        db,
        bearer_token=authorization,
        actor_uid=actor.uid,
        actor_role=actor.role.value,
    )
