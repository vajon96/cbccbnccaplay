"""Multilingual (Bengali + English) embedding generator with offline SentenceTransformers & hashed fallback."""

from __future__ import annotations

import hashlib
import math
import re
from typing import List, Optional

from app.config import get_settings

TOKEN_RE = re.compile(r"[\w\u0980-\u09FF]+", re.UNICODE)


def tokenize_bilingual(text: str) -> List[str]:
    return [t.lower() for t in TOKEN_RE.findall(text or "") if len(t) >= 2]


def hashed_bilingual_embedding(text: str, dim: int = 256) -> List[float]:
    """Deterministic local multilingual embedding (word + character 3-grams for Bengali/English)."""
    vec = [0.0] * dim
    tokens = tokenize_bilingual(text)
    if not tokens:
        return vec

    features: List[str] = list(tokens)
    for tok in tokens:
        if len(tok) >= 3:
            for i in range(len(tok) - 2):
                features.append(f"g:{tok[i:i+3]}")

    for feat in features:
        digest = hashlib.blake2b(feat.encode("utf-8"), digest_size=8).digest()
        idx = int.from_bytes(digest[:4], "little") % dim
        sign = 1.0 if (digest[4] & 1) == 0 else -1.0
        weight = 1.5 if not feat.startswith("g:") else 0.5
        vec[idx] += sign * weight

    norm = math.sqrt(sum(v * v for v in vec)) or 1.0
    return [round(v / norm, 6) for v in vec]


def cosine_similarity(a: List[float], b: List[float]) -> float:
    if not a or not b or len(a) != len(b):
        return 0.0
    dot = sum(x * y for x, y in zip(a, b))
    na = math.sqrt(sum(x * x for x in a))
    nb = math.sqrt(sum(y * y for y in b))
    if na == 0.0 or nb == 0.0:
        return 0.0
    return max(-1.0, min(1.0, dot / (na * nb)))


class EmbeddingService:
    """Uses local SentenceTransformers when installed; falls back cleanly to hashed multilingual vectors."""

    def __init__(self) -> None:
        self.settings = get_settings()
        self._st_model: Optional[object] = None
        self._st_checked = False
        self.backend_name = "bilingual_hashed_vector"

    def _load_sentence_transformer(self) -> Optional[object]:
        if self._st_checked:
            return self._st_model
        self._st_checked = True
        if self.settings.embedding_provider == "hashed":
            return None
        try:
            from sentence_transformers import SentenceTransformer  # type: ignore

            self._st_model = SentenceTransformer(
                self.settings.sentence_transformer_model,
                cache_folder=str(self.settings.local_models_dir),
                local_files_only=self.settings.offline_only,
            )
            self.backend_name = f"sentence_transformers:{self.settings.sentence_transformer_model}"
        except Exception:
            self._st_model = None
            self.backend_name = "bilingual_hashed_vector"
        return self._st_model

    def embed(self, text: str) -> List[float]:
        model = self._load_sentence_transformer()
        if model is not None:
            try:
                vec = model.encode(text or "", normalize_embeddings=True)  # type: ignore[attr-defined]
                return [float(x) for x in vec.tolist()]
            except Exception:
                pass
        return hashed_bilingual_embedding(text or "")


_embedding_service: Optional[EmbeddingService] = None


def get_embedding_service() -> EmbeddingService:
    global _embedding_service
    if _embedding_service is None:
        _embedding_service = EmbeddingService()
    return _embedding_service
