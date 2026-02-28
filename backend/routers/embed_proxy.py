"""
Google Embeddings → OpenAI-compatible proxy.

Set EMBEDDING_API_URL = http://localhost:8000/api/google-embeddings/embeddings
Set EMBEDDING_MODEL   = gemini-embedding-001
Set EMBEDDING_API_KEY = <your Google API key>  (or leave blank to reuse LLM key)

Translates OpenAI-format embedding requests to Google's embedContent API
using the current authentication format (x-goog-api-key header).
"""
import asyncio
import logging

import httpx
from fastapi import APIRouter, HTTPException, Request

logger = logging.getLogger(__name__)

router = APIRouter()

# Current Google embedding REST endpoint (v1beta, x-goog-api-key header)
_GOOGLE_EMBED_URL = (
    "https://generativelanguage.googleapis.com/v1beta"
    "/models/{model}:embedContent"
)


@router.get("/health")
async def embed_proxy_health():
    """Sanity-check: confirms the proxy route is registered and reachable."""
    return {"status": "ok", "proxy": "google-embeddings"}


@router.post("/embeddings")
async def google_embed_proxy(request: Request):
    auth = request.headers.get("Authorization", "")
    api_key = auth.removeprefix("Bearer ").strip()
    if not api_key:
        raise HTTPException(status_code=401, detail="No Google API key in Authorization header.")

    body = await request.json()
    texts = body.get("input", [])
    if isinstance(texts, str):
        texts = [texts]
    model = body.get("model", "gemini-embedding-001")

    logger.info(f"[embed_proxy] Embedding {len(texts)} texts with model={model}")

    url = _GOOGLE_EMBED_URL.format(model=model)
    headers = {
        "Content-Type": "application/json",
        "x-goog-api-key": api_key,
    }

    # Free tier: 100 req/min. Keep concurrency low and retry on 429.
    sem = asyncio.Semaphore(3)

    async def _embed_one(client: httpx.AsyncClient, text: str) -> list[float]:
        async with sem:
            payload = {"content": {"parts": [{"text": text}]}}
            for attempt in range(8):
                resp = await client.post(url, headers=headers, json=payload)
                if resp.status_code == 429:
                    # Parse suggested wait time from Google's error message
                    wait = 15.0
                    try:
                        import re
                        msg = resp.json().get("error", {}).get("message", "")
                        m = re.search(r"retry in ([\d.]+)s", msg)
                        if m:
                            wait = float(m.group(1)) + 1.0
                    except Exception:
                        pass
                    logger.warning(
                        f"[embed_proxy] Rate limited (429), waiting {wait:.1f}s "
                        f"(attempt {attempt + 1}/8)"
                    )
                    await asyncio.sleep(wait)
                    continue
                if not resp.is_success:
                    error_detail = resp.text[:500]
                    logger.error(
                        f"[embed_proxy] Google embedContent error "
                        f"{resp.status_code}: {error_detail}"
                    )
                    raise HTTPException(
                        status_code=resp.status_code,
                        detail=f"Google API error {resp.status_code}: {error_detail}",
                    )
                return resp.json().get("embedding", {}).get("values", [])
            raise HTTPException(status_code=429, detail="Google rate limit: max retries exceeded")

    async with httpx.AsyncClient(timeout=60.0) as client:
        embedding_lists = await asyncio.gather(
            *[_embed_one(client, t) for t in texts]
        )

    logger.info(f"[embed_proxy] Got {len(embedding_lists)} embeddings from Google")
    return {
        "object": "list",
        "data": [
            {"object": "embedding", "index": i, "embedding": emb}
            for i, emb in enumerate(embedding_lists)
        ],
        "model": model,
        "usage": {"prompt_tokens": 0, "total_tokens": 0},
    }
