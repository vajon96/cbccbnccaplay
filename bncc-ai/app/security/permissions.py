"""Role-based access control (RBAC) for BNCC AI — enforced strictly on the backend."""

from __future__ import annotations

from enum import Enum
from typing import Dict, Iterable, Set


class AIRole(str, Enum):
    SUPER_ADMIN = "super_admin"
    ADMIN = "admin"
    MODERATOR = "moderator"
    STAFF = "staff"
    CURRENT_CADET = "cadet"
    EX_CADET = "ex_cadet"
    APPLICANT = "applicant"
    PUBLIC_VISITOR = "public_visitor"


ROLE_LEVEL: Dict[AIRole, int] = {
    AIRole.PUBLIC_VISITOR: 0,
    AIRole.APPLICANT: 1,
    AIRole.EX_CADET: 2,
    AIRole.CURRENT_CADET: 3,
    AIRole.STAFF: 4,
    AIRole.MODERATOR: 5,
    AIRole.ADMIN: 6,
    AIRole.SUPER_ADMIN: 7,
}

ROLE_PERMISSIONS: Dict[AIRole, Set[str]] = {
    AIRole.PUBLIC_VISITOR: {
        "ai:chat",
        "ai:read_public_knowledge",
        "ai:read_public_notices",
        "ai:read_public_recruitment",
        "ai:read_status",
    },
    AIRole.APPLICANT: {
        "ai:chat",
        "ai:read_public_knowledge",
        "ai:read_public_notices",
        "ai:read_public_recruitment",
        "ai:read_own_application",
        "ai:read_status",
    },
    AIRole.EX_CADET: {
        "ai:chat",
        "ai:read_public_knowledge",
        "ai:read_public_notices",
        "ai:read_own_profile",
        "ai:read_historical_own_records",
        "ai:read_status",
    },
    AIRole.CURRENT_CADET: {
        "ai:chat",
        "ai:read_public_knowledge",
        "ai:read_public_notices",
        "ai:read_own_profile",
        "ai:read_own_training",
        "ai:read_own_records",
        "ai:read_authorized_notices",
        "ai:read_status",
    },
    AIRole.STAFF: {
        "ai:chat",
        "ai:read_public_knowledge",
        "ai:read_authorized_notices",
        "ai:read_assigned_modules",
        "ai:generate_draft_reports",
        "ai:read_status",
        "ai:read_modules",
    },
    AIRole.MODERATOR: {
        "ai:chat",
        "ai:read_public_knowledge",
        "ai:read_authorized_notices",
        "ai:read_assigned_modules",
        "ai:search_cadet_records",
        "ai:generate_draft_reports",
        "ai:read_audit_logs",
        "ai:read_status",
        "ai:read_modules",
    },
    AIRole.ADMIN: {
        "ai:chat",
        "ai:read_public_knowledge",
        "ai:read_authorized_notices",
        "ai:manage_knowledge",
        "ai:upload_documents",
        "ai:index_documents",
        "ai:search_cadet_records",
        "ai:generate_draft_reports",
        "ai:admin_tasks",
        "ai:confirm_admin_tasks",
        "ai:read_audit_logs",
        "ai:read_dashboard",
        "ai:sync_database",
        "ai:read_status",
        "ai:read_modules",
    },
    AIRole.SUPER_ADMIN: {
        "*",
    },
}


def normalize_role(raw_role: str | None, cadet_status: str | None = None) -> AIRole:
    cleaned = (raw_role or "").strip().lower()
    if cleaned in {"super_admin", "platoon_commander"}:
        return AIRole.SUPER_ADMIN
    if cleaned in {"admin"}:
        return AIRole.ADMIN
    if cleaned in {"moderator", "admin2", "sub_admin"}:
        return AIRole.MODERATOR
    if cleaned in {"staff", "exam_admin", "qr_admin", "attendance_officer"}:
        return AIRole.STAFF
    if cleaned in {"ex_cadet", "ex-cadet"} or (
        cleaned == "cadet" and (cadet_status or "").strip().lower() == "ex-cadet"
    ):
        return AIRole.EX_CADET
    if cleaned in {"cadet", "current_cadet"}:
        return AIRole.CURRENT_CADET
    if cleaned in {"applicant", "user"}:
        return AIRole.APPLICANT
    return AIRole.PUBLIC_VISITOR


def has_permission(role: AIRole, permission: str) -> bool:
    perms = ROLE_PERMISSIONS.get(role, set())
    return "*" in perms or permission in perms


def allowed_knowledge_roles(role: AIRole) -> Set[str]:
    """Return tags matching knowledge items visible to the caller's role."""
    visible = {"all", "public", "public_visitor", role.value}
    if ROLE_LEVEL[role] >= ROLE_LEVEL[AIRole.APPLICANT]:
        visible.add("applicant")
    if ROLE_LEVEL[role] >= ROLE_LEVEL[AIRole.EX_CADET]:
        visible.add("ex_cadet")
    if ROLE_LEVEL[role] >= ROLE_LEVEL[AIRole.CURRENT_CADET]:
        visible.add("cadet")
    if ROLE_LEVEL[role] >= ROLE_LEVEL[AIRole.STAFF]:
        visible.update({"staff", "moderator"})
    if ROLE_LEVEL[role] >= ROLE_LEVEL[AIRole.ADMIN]:
        visible.update({"admin", "super_admin"})
    return visible


def can_access_record(allowed_roles_csv: str, caller_role: AIRole) -> bool:
    tags: Iterable[str] = [t.strip().lower() for t in (allowed_roles_csv or "all").split(",") if t.strip()]
    permitted = allowed_knowledge_roles(caller_role)
    return any(tag in permitted for tag in tags)
