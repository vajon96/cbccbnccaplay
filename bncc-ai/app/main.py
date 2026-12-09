"""FastAPI entry point for BNCC AI — Bangladesh National Cadet Corps Artificial Intelligence System."""

from __future__ import annotations

import time
import uuid
from collections import defaultdict, deque
from contextlib import asynccontextmanager

from fastapi import FastAPI, Request, Response
from fastapi.middleware.cors import CORSMiddleware
from fastapi.responses import JSONResponse

from app.api import administration, chat, documents, knowledge, reports, system
from app.config import get_settings
from app.database.connection import SessionLocal, init_database
from app.knowledge.sources import seed_verified_bncc_knowledge

_rate_buckets: dict[str, deque[float]] = defaultdict(deque)


@asynccontextmanager
async def lifespan(_app: FastAPI):
    init_database()
    with SessionLocal() as db:
        seed_verified_bncc_knowledge(db)
    yield


def create_app() -> FastAPI:
    settings = get_settings()
    app = FastAPI(
        title="BNCC AI — Cox's Bazar City College BNCC Platoon",
        description="Modular bilingual (Bengali & English) offline-first AI intelligence engine for CBCC BNCC Platoon.",
        version="1.0.0",
        lifespan=lifespan,
    )

    app.add_middleware(
        CORSMiddleware,
        allow_origins=settings.cors_origins_list,
        allow_credentials=True,
        allow_methods=["GET", "POST", "PATCH", "DELETE", "OPTIONS"],
        allow_headers=["*"],
    )

    @app.middleware("http")
    async def trace_and_rate_limit(request: Request, call_next) -> Response:
        trace_id = request.headers.get("X-Request-ID") or uuid.uuid4().hex[:12]
        request.state.trace_id = trace_id

        client_ip = request.client.host if request.client else "unknown"
        now = time.time()
        bucket = _rate_buckets[client_ip]
        while bucket and now - bucket[0] > 60.0:
            bucket.popleft()
        if len(bucket) >= settings.rate_limit_per_minute:
            return JSONResponse(
                status_code=429,
                content={"detail": "Rate limit exceeded. Please retry shortly.", "trace_id": trace_id},
            )
        bucket.append(now)

        response = await call_next(request)
        response.headers["X-Request-ID"] = trace_id
        return response

    app.include_router(system.router)
    app.include_router(chat.router)
    app.include_router(knowledge.router)
    app.include_router(documents.router)
    app.include_router(administration.router)
    app.include_router(reports.router)

    return app


app = create_app()
