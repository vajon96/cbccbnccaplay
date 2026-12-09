"""Central configuration management for BNCC AI."""

from __future__ import annotations

import os
import secrets
from functools import lru_cache
from pathlib import Path
from typing import List

from pydantic import Field
from pydantic_settings import BaseSettings, SettingsConfigDict


BASE_DIR = Path(__file__).resolve().parent.parent


class Settings(BaseSettings):
    model_config = SettingsConfigDict(
        env_file=str(BASE_DIR / ".env"),
        env_file_encoding="utf-8",
        extra="ignore",
    )

    bncc_ai_env: str = Field(default="development", alias="BNCC_AI_ENV")
    host: str = Field(default="0.0.0.0", alias="BNCC_AI_HOST")
    port: int = Field(default=8000, alias="BNCC_AI_PORT")
    log_level: str = Field(default="INFO", alias="BNCC_AI_LOG_LEVEL")

    database_url: str = Field(
        default=f"sqlite:///{(BASE_DIR / 'storage' / 'bncc_ai.db').as_posix()}",
        alias="BNCC_AI_DATABASE_URL",
    )

    jwt_secret: str = Field(
        default_factory=lambda: os.getenv("BNCC_AI_JWT_SECRET") or secrets.token_urlsafe(32),
        alias="BNCC_AI_JWT_SECRET",
    )
    portal_session_secret: str = Field(default="", alias="BNCC_AI_PORTAL_SESSION_SECRET")
    service_token: str = Field(default="", alias="BNCC_AI_SERVICE_TOKEN")
    encryption_key: str = Field(default="", alias="BNCC_AI_ENCRYPTION_KEY")

    ollama_base_url: str = Field(default="http://127.0.0.1:11434", alias="OLLAMA_BASE_URL")
    ollama_model: str = Field(default="qwen2.5:7b", alias="OLLAMA_MODEL")
    ollama_fallback_models: str = Field(
        default="llama3.1:8b,deepseek-r1:7b", alias="OLLAMA_FALLBACK_MODELS"
    )
    ollama_embed_model: str = Field(default="nomic-embed-text", alias="OLLAMA_EMBED_MODEL")
    offline_only: bool = Field(default=False, alias="BNCC_AI_OFFLINE_ONLY")

    embedding_provider: str = Field(default="auto", alias="EMBEDDING_PROVIDER")
    sentence_transformer_model: str = Field(
        default="paraphrase-multilingual-MiniLM-L12-v2",
        alias="SENTENCE_TRANSFORMER_MODEL",
    )
    vector_store_backend: str = Field(default="sqlite_hybrid", alias="VECTOR_STORE_BACKEND")
    vector_store_dir: Path = Field(default=BASE_DIR / "vector_store", alias="VECTOR_STORE_DIR")

    online_ai_provider: str = Field(default="none", alias="ONLINE_AI_PROVIDER")
    online_ai_api_key: str = Field(default="", alias="ONLINE_AI_API_KEY")
    online_ai_model: str = Field(default="gemini-2.5-flash", alias="ONLINE_AI_MODEL")
    online_ai_base_url: str = Field(default="", alias="ONLINE_AI_BASE_URL")

    website_api_base_url: str = Field(default="http://127.0.0.1:3000", alias="WEBSITE_API_BASE_URL")
    firebase_project_id: str = Field(
        default="gen-lang-client-0584243831", alias="FIREBASE_PROJECT_ID"
    )
    firebase_database_id: str = Field(default="cbcc-bncc-portal-db", alias="FIREBASE_DATABASE_ID")
    firebase_service_account_path: str = Field(default="", alias="FIREBASE_SERVICE_ACCOUNT_PATH")

    redis_url: str = Field(default="", alias="REDIS_URL")
    cors_allowed_origins: str = Field(
        default="http://localhost:3000,http://127.0.0.1:3000",
        alias="CORS_ALLOWED_ORIGINS",
    )
    max_upload_size_mb: int = Field(default=15, alias="MAX_UPLOAD_SIZE_MB")
    rate_limit_per_minute: int = Field(default=60, alias="RATE_LIMIT_PER_MINUTE")

    storage_dir: Path = BASE_DIR / "storage"
    knowledge_base_dir: Path = BASE_DIR / "knowledge_base"
    local_models_dir: Path = BASE_DIR / "local_models"
    backups_dir: Path = BASE_DIR / "backups"
    logs_dir: Path = BASE_DIR / "logs"

    def ensure_directories(self) -> None:
        for directory in (
            self.storage_dir,
            self.storage_dir / "uploads",
            self.storage_dir / "generated_reports",
            self.vector_store_dir,
            self.knowledge_base_dir,
            self.local_models_dir,
            self.backups_dir,
            self.logs_dir,
        ):
            directory.mkdir(parents=True, exist_ok=True)

    @property
    def cors_origins_list(self) -> List[str]:
        return [o.strip() for o in self.cors_allowed_origins.split(",") if o.strip()]

    @property
    def ollama_model_candidates(self) -> List[str]:
        items = [self.ollama_model] + [
            m.strip() for m in self.ollama_fallback_models.split(",") if m.strip()
        ]
        seen = []
        for m in items:
            if m and m not in seen:
                seen.append(m)
        return seen


@lru_cache(maxsize=1)
def get_settings() -> Settings:
    settings = Settings()
    settings.ensure_directories()
    return settings
