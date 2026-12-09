"""Chat & real-time WebSocket endpoints for BNCC AI."""

from __future__ import annotations

import json
import uuid
from typing import Optional

from fastapi import APIRouter, Depends, Header, Request, WebSocket, WebSocketDisconnect
from pydantic import BaseModel, Field
from sqlalchemy.orm import Session

from app.ai.engine import BNCCAIEngine
from app.database.connection import SessionLocal, get_db
from app.security.authentication import AuthenticatedActor, get_optional_actor, resolve_actor_from_headers

router = APIRouter(prefix="/api/v1/ai", tags=["BNCC AI Chat"])
_engine = BNCCAIEngine()


class ChatRequest(BaseModel):
    message: str = Field(..., min_length=1, max_length=2000)
    session_id: Optional[str] = None
    prefer_local: bool = False


@router.post("/chat")
async def post_chat(
    payload: ChatRequest,
    request: Request,
    authorization: Optional[str] = Header(default=None),
    actor: AuthenticatedActor = Depends(get_optional_actor),
    db: Session = Depends(get_db),
):
    trace_id = getattr(request.state, "trace_id", uuid.uuid4().hex[:12])
    client_ip = request.client.host if request.client else ""
    result = await _engine.process_chat(
        db,
        actor=actor,
        message=payload.message,
        session_id=payload.session_id or f"sess_{actor.uid}",
        bearer_token=authorization,
        prefer_local=payload.prefer_local,
        trace_id=trace_id,
        ip_address=client_ip,
    )
    db.commit()
    return result


@router.websocket("/ws/chat")
async def websocket_chat(websocket: WebSocket):
    await websocket.accept()
    auth_header = websocket.headers.get("authorization")
    service_token = websocket.headers.get("x-bncc-service-token")
    try:
        actor = resolve_actor_from_headers(
            authorization=auth_header,
            service_token=service_token,
            delegated_uid=websocket.headers.get("x-bncc-user-id"),
            delegated_role=websocket.headers.get("x-bncc-user-role"),
            delegated_name=websocket.headers.get("x-bncc-user-name"),
            delegated_cadet_status=websocket.headers.get("x-bncc-cadet-status"),
        )
    except Exception:
        await websocket.send_json({"error": "Authentication failed"})
        await websocket.close(code=1008)
        return

    try:
        while True:
            raw = await websocket.receive_text()
            try:
                data = json.loads(raw)
            except Exception:
                data = {"message": raw}
            msg = str(data.get("message") or "").strip()
            if not msg:
                continue
            session_id = str(data.get("session_id") or f"ws_{actor.uid}")
            prefer_local = bool(data.get("prefer_local", False))
            with SessionLocal() as db:
                result = await _engine.process_chat(
                    db,
                    actor=actor,
                    message=msg,
                    session_id=session_id,
                    bearer_token=auth_header,
                    prefer_local=prefer_local,
                    trace_id=uuid.uuid4().hex[:12],
                )
                db.commit()
            await websocket.send_json(result)
    except WebSocketDisconnect:
        return
