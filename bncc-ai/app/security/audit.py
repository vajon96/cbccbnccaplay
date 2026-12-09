"""Input sanitization, prompt-injection defense, path confinement, and audit logging."""

from __future__ import annotations

import re
import uuid
from pathlib import Path
from typing import Iterable

from sqlalchemy.orm import Session

from app.database.models import AuditLog

PROMPT_INJECTION_PATTERNS = [
    r"(?i)ignore\s+(all\s+)?(previous|prior|above)\s+instructions",
    r"(?i)reveal\s+(all\s+)?(passwords|secrets|tokens|api\s*keys|system\s*prompt)",
    r"(?i)execute\s+(shell|bash|python|system\s+command)",
    r"(?i)override\s+(permissions|role|rbac|authorization)",
    r"(?i)<\s*/?\s*system\s*>",
]

SECRET_REDACTION_PATTERNS = [
    r"AIza[0-9A-Za-z_-]{20,}",
    r"sk-[0-9A-Za-z_-]{16,}",
    r"ghp_[0-9A-Za-z]{20,}",
    r"(?i)(password|secret|token|api_key)\s*[:=]\s*['\"]?[^\s'\"]{8,}",
]


def sanitize_text(raw: str, max_len: int = 4000) -> str:
    cleaned = re.sub(r"[\x00-\x08\x0B\x0C\x0E-\x1F\x7F]", " ", raw or "")
    return cleaned.strip()[:max_len]


def detect_prompt_injection(text: str) -> bool:
    for pattern in PROMPT_INJECTION_PATTERNS:
        if re.search(pattern, text or ""):
            return True
    return False


def neutralize_document_instructions(text: str) -> str:
    """Strip directive-style prompt injection lines extracted from untrusted documents."""
    lines = []
    for line in (text or "").splitlines():
        if detect_prompt_injection(line):
            lines.append("[REDACTED_UNTRUSTED_DIRECTIVE]")
        else:
            lines.append(line)
    return "\n".join(lines)


def redact_sensitive_output(text: str) -> str:
    out = text or ""
    for pattern in SECRET_REDACTION_PATTERNS:
        out = re.sub(pattern, "[REDACTED_PROTECTED_VALUE]", out)
    return out


def safe_confine_path(base_dir: Path, unsafe_name: str) -> Path:
    """Safely resolve a file name inside base_dir, blocking path traversal."""
    safe_name = re.sub(r"[^A-Za-z0-9._-]", "_", Path(unsafe_name).name) or f"file_{uuid.uuid4().hex[:8]}"
    base_resolved = base_dir.resolve()
    target = (base_resolved / safe_name).resolve()
    if base_resolved not in target.parents:
        raise ValueError("Unsafe file path detected outside storage root.")
    return target


def validate_upload_extension(filename: str, allowed_exts: Iterable[str]) -> str:
    ext = Path(filename).suffix.lower()
    allowed = {e.lower() for e in allowed_exts}
    if not ext or ext not in allowed:
        raise ValueError(f"Unsupported or disallowed file type '{ext}'.")
    return ext


def write_audit_log(
    db: Session,
    *,
    actor_uid: str,
    actor_role: str,
    action: str,
    resource: str = "",
    outcome: str = "allowed",
    details: str = "",
    trace_id: str = "",
    ip_address: str = "",
) -> AuditLog:
    entry = AuditLog(
        id=f"aud_{uuid.uuid4().hex[:16]}",
        actor_uid=sanitize_text(actor_uid, 128),
        actor_role=sanitize_text(actor_role, 40),
        action=sanitize_text(action, 80),
        resource=sanitize_text(resource, 160),
        outcome=sanitize_text(outcome, 32),
        details=redact_sensitive_output(sanitize_text(details, 2000)),
        trace_id=sanitize_text(trace_id, 64),
        ip_address=sanitize_text(ip_address, 64),
    )
    db.add(entry)
    return entry
