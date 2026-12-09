# BNCC AI — Bangladesh National Cadet Corps Artificial Intelligence System

Central modular, bilingual (Bengali & English), offline-capable Python FastAPI intelligence engine for the **Cox's Bazar City College BNCC Platoon** portal (`cbcc-bncc-portal-db`).

## 1. Architecture Overview

```
bncc-ai/
├── app/
│   ├── main.py                # FastAPI entrypoint, CORS, tracing, rate limiter
│   ├── config.py              # Pydantic Settings & offline/online routing config
│   ├── api/                   # REST + WebSocket endpoints (/api/v1/ai/*)
│   ├── ai/                    # RAG engine, Ollama/Online router, embeddings, memory
│   ├── knowledge/             # Verified CBCC/BNCC JSON seed, chunking, hybrid retrieval
│   ├── documents/             # PDF, DOCX, XLSX, CSV, HTML, OCR reader & generators
│   ├── database/              # SQLAlchemy ORM (SQLite offline / PostgreSQL prod)
│   ├── integrations/          # 25-module registry, Express API client, Firebase/Firestore
│   ├── security/              # 8-role RBAC, HMAC/JWT auth, injection shield, audit logs
│   └── services/              # Database sync & honest readiness/health probe
├── knowledge_base/            # Seeded verified CBCC & BNCC institutional records
├── scripts/bootstrap_offline.py
├── tests/test_bncc_ai.py
├── Dockerfile
└── docker-compose.yml
```

## 2. Role-Based Access Control (8 Roles)

- `super_admin` (Platoon Commander): Full authority including staff overrides & backups
- `admin`: Knowledge CRUD, document upload/indexing, confirmation-gated tasks, dashboard, sync
- `moderator`: Cadet search, draft reports, audit logs, assigned modules
- `staff`: Assigned exam/QR/attendance workspaces & draft reports
- `cadet` / `ex_cadet`: Own linked profile, training, attendance & authorized notices
- `applicant`: Public notices, enrollment guidance (`/enroll`), own application context
- `public_visitor`: Verified public BNCC & CBCC organizational knowledge and notices only

## 3. Offline Setup (Ollama + Local Embeddings)

1. Install Python 3.12+ and dependencies:
   ```bash
   cd bncc-ai
   python -m venv .venv && source .venv/bin/activate
   pip install -r requirements.txt
   cp .env.example .env
   ```
2. Install **Ollama** (https://ollama.com) and pull a bilingual model + embedding model:
   ```bash
   ollama pull qwen2.5:7b
   ollama pull llama3.1:8b
   ollama pull nomic-embed-text
   ```
3. Bootstrap & verify readiness:
   ```bash
   python scripts/bootstrap_offline.py
   ```
4. Run the FastAPI server:
   ```bash
   uvicorn app.main:app --host 0.0.0.0 --port 8000
   ```
5. Connect the Express CBCC BNCC portal (`.env`):
   ```env
   BNCC_AI_URL=http://127.0.0.1:8000
   BNCC_AI_SERVICE_TOKEN=<shared-secret-matching-bncc-ai-.env>
   ```

> **Honest Status Guarantee:** BNCC AI never reports `offline_ai_ready: true` unless Ollama is genuinely reachable and a compatible model is loaded locally. When running inside the standalone Node portal without an external Python/Ollama container attached, the Express `/api/v1/ai/*` bridge serves RBAC-enforced RAG knowledge search, document ingestion, report generation, and admin task confirmation using the verified local data store.

## 4. Running Tests & Compilation Checks

```bash
python3 -m compileall bncc-ai
python3 bncc-ai/tests/test_bncc_ai.py
```

## 5. Production Deployment (Docker Compose)

```bash
cd bncc-ai
cp .env.example .env
docker compose up -d --build
docker exec -it cbcc-bncc-ai-ollama ollama pull qwen2.5:7b
```
