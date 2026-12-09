"""Authentication & caller identity extraction for BNCC AI."""

from __future__ import annotations

import base64
import hashlib
import hmac
import json
import time
from typing import Optional

import jwt
from fastapi import Depends, Header, HTTPException, status
from pydantic import BaseModel

from app.config import get_settings
from app.security.permissions import AIRole, has_permission, normalize_role


class AuthenticatedActor(BaseModel):
    uid: str
    email: Optional[str] = None
    display_name: str = "Visitor"
    role: AIRole = AIRole.PUBLIC_VISITOR
    raw_role: str = "public_visitor"
    cadet_number: Optional[str] = None
    applicant_id: Optional[str] = None
    auth_method: str = "anonymous"


def _verify_portal_hmac_token(token: str, secret: str) -> Optional[dict]:
    """Verify server-signed `b64url.hmac_sig` tokens issued by the Express CBCC BNCC portal."""
    if not secret or "." not in token or token.count(".") != 1:
        return None
    b64_part, sig_part = token.split(".", 1)
    if not b64_part or not sig_part:
        return None
    expected_digest = hmac.new(
        secret.encode("utf-8"), b64_part.encode("utf-8"), hashlib.sha256
    ).digest()
    expected_sig = base64.urlsafe_b64encode(expected_digest).decode("utf-8").rstrip("=")
    if not hmac.compare_digest(sig_part, expected_sig):
        return None
    padded = b64_part + "=" * ((4 - len(b64_part) % 4) % 4)
    try:
        payload = json.loads(base64.urlsafe_b64decode(padded).decode("utf-8"))
    except Exception:
        return None
    exp = payload.get("exp")
    if isinstance(exp, (int, float)) and exp > 0:
        # Express uses milliseconds; JWT uses seconds
        exp_ms = exp if exp > 10_000_000_000 else exp * 1000
        if time.time() * 1000 > exp_ms:
            return None
    return payload


def _verify_jwt_token(token: str, secret: str) -> Optional[dict]:
    if not secret or token.count(".") != 2:
        return None
    try:
        return jwt.decode(token, secret, algorithms=["HS256"])
    except Exception:
        return None


def resolve_actor_from_headers(
    authorization: Optional[str],
    service_token: Optional[str],
    delegated_uid: Optional[str],
    delegated_role: Optional[str],
    delegated_name: Optional[str],
    delegated_cadet_status: Optional[str],
) -> AuthenticatedActor:
    settings = get_settings()

    # 1. Trusted backend-to-backend service bridge (Express -> Python BNCC AI)
    if (
        settings.service_token
        and service_token
        and hmac.compare_digest(service_token.strip(), settings.service_token)
    ):
        role = normalize_role(delegated_role, delegated_cadet_status)
        return AuthenticatedActor(
            uid=(delegated_uid or "portal_service_bridge").strip()[:128],
            display_name=(delegated_name or "Portal Member").strip()[:160],
            role=role,
            raw_role=(delegated_role or role.value).strip()[:40],
            auth_method="service_bridge",
        )

    bearer = ""
    if authorization and authorization.lower().startswith("bearer "):
        bearer = authorization[7:].strip()

    if bearer:
        # 2. Try native BNCC AI JWT
        jwt_claims = _verify_jwt_token(bearer, settings.jwt_secret)
        if jwt_claims:
            raw_role = str(jwt_claims.get("role") or "user")
            role = normalize_role(raw_role, jwt_claims.get("cadetStatus"))
            return AuthenticatedActor(
                uid=str(jwt_claims.get("sub") or jwt_claims.get("uid") or "user"),
                email=jwt_claims.get("email"),
                display_name=str(jwt_claims.get("name") or "BNCC Member"),
                role=role,
                raw_role=raw_role,
                cadet_number=jwt_claims.get("cadetNumber"),
                applicant_id=jwt_claims.get("applicantId"),
                auth_method="jwt",
            )

        # 3. Try shared HMAC session token from Express CBCC BNCC portal
        portal_claims = _verify_portal_hmac_token(bearer, settings.portal_session_secret)
        if portal_claims:
            raw_role = str(portal_claims.get("role") or "user")
            role = normalize_role(raw_role, portal_claims.get("cadetStatus"))
            return AuthenticatedActor(
                uid=str(portal_claims.get("uid") or portal_claims.get("id") or "portal_user"),
                email=portal_claims.get("email"),
                display_name=str(portal_claims.get("name") or "BNCC Member"),
                role=role,
                raw_role=raw_role,
                cadet_number=portal_claims.get("registrationNumber"),
                auth_method="portal_hmac",
            )

        raise HTTPException(
            status_code=status.HTTP_401_UNAUTHORIZED,
            detail="Invalid or expired authentication token.",
        )

    return AuthenticatedActor(
        uid="public_visitor",
        display_name="Public Visitor",
        role=AIRole.PUBLIC_VISITOR,
        raw_role="public_visitor",
        auth_method="anonymous",
    )


async def get_optional_actor(
    authorization: Optional[str] = Header(default=None),
    x_bncc_service_token: Optional[str] = Header(default=None),
    x_bncc_user_id: Optional[str] = Header(default=None),
    x_bncc_user_role: Optional[str] = Header(default=None),
    x_bncc_user_name: Optional[str] = Header(default=None),
    x_bncc_cadet_status: Optional[str] = Header(default=None),
) -> AuthenticatedActor:
    return resolve_actor_from_headers(
        authorization=authorization,
        service_token=x_bncc_service_token,
        delegated_uid=x_bncc_user_id,
        delegated_role=x_bncc_user_role,
        delegated_name=x_bncc_user_name,
        delegated_cadet_status=x_bncc_cadet_status,
    )


def require_permission(permission: str):
    async def _dependency(actor: AuthenticatedActor = Depends(get_optional_actor)) -> AuthenticatedActor:
        if actor.role == AIRole.PUBLIC_VISITOR and permission != "ai:chat" and not permission.startswith("ai:read_public"):
            if not has_permission(actor.role, permission):
                raise HTTPException(
                    status_code=status.HTTP_401_UNAUTHORIZED,
                    detail="Authentication is required for this BNCC AI operation.",
                )
        if not has_permission(actor.role, permission):
            raise HTTPException(
                status_code=status.HTTP_403_FORBIDDEN,
                detail=f"Permission '{permission}' is required.",
            )
        return actor

    return _dependency
