"""
Screening service — port of ReviewAid core logic into FastAPI.
Supports PICO-based and custom-criteria paper screening + data extraction.
"""
from __future__ import annotations

import asyncio
import hashlib
import io
import json
import re
import time
import uuid
from pathlib import Path
from typing import Any

import pdfplumber
from openai import OpenAI

from config import get_workspace_paths, read_env_settings

# In-memory job registry (keyed by  "{workspace_id}:{session_id}:{job_type}")
_jobs: dict[str, dict] = {}


# ── PDF extraction ────────────────────────────────────────────────────────────

def extract_pdf_text(pdf_bytes: bytes) -> dict:
    """Extract text + basic metadata from PDF bytes using pdfplumber."""
    text = ""
    title = "Unknown"
    author = "Unknown"
    year = "Unknown"

    try:
        with pdfplumber.open(io.BytesIO(pdf_bytes)) as pdf:
            meta = pdf.metadata or {}
            if meta.get("Title"):
                title = str(meta["Title"])[:200].strip()
            if meta.get("Author"):
                author = str(meta["Author"])[:200].strip()

            pages: list[str] = []
            for page in pdf.pages:
                pt = page.extract_text() or ""
                pages.append(pt)
            text = "\n".join(pages)
    except Exception:
        text = ""

    # Extract year
    if year == "Unknown":
        m = re.search(r"\b(19|20)\d{2}\b", text[:5000])
        if m:
            year = m.group(0)

    # Fallback title from first meaningful line
    if title == "Unknown" and text:
        for line in text[:600].strip().splitlines():
            line = line.strip()
            if 10 < len(line) < 200 and not line.startswith("http"):
                title = line
                break

    # Remove references section (only if in second half of document)
    for pat in [r"\nReferences\n", r"\nBIBLIOGRAPHY\n", r"\nREFERENCES\n"]:
        m2 = re.search(pat, text, re.IGNORECASE)
        if m2 and m2.start() > len(text) * 0.5:
            text = text[: m2.start()]
            break

    # Truncate to ~500 K chars (~125 K tokens)
    if len(text) > 500_000:
        text = text[:500_000]

    return {"text": text, "title": title, "author": author, "year": year}


# ── JSON parsing ──────────────────────────────────────────────────────────────

def _parse_llm_json(raw: str) -> dict | None:
    """Robust JSON parsing: strip markdown, try standard parse, then regex fallback."""
    if not raw:
        return None

    cleaned = re.sub(r"```json\s*", "", raw)
    cleaned = re.sub(r"```\s*", "", cleaned).strip()
    cleaned = re.sub(r"//[^\n]*", "", cleaned)
    cleaned = re.sub(r"/\*.*?\*/", "", cleaned, flags=re.DOTALL)
    cleaned = re.sub(r",\s*([}\]])", r"\1", cleaned)

    try:
        return json.loads(cleaned)
    except json.JSONDecodeError:
        pass

    m = re.search(r"\{.*\}", cleaned, re.DOTALL)
    if m:
        try:
            return json.loads(m.group(0))
        except json.JSONDecodeError:
            pass

    return None


# ── LLM call ──────────────────────────────────────────────────────────────────

def _call_llm(prompt: str, settings: dict, max_tokens: int = 2048) -> str | None:
    """Call LLM using the app's configured provider. Retries on rate limits."""
    api_key = settings.get("llm_api_key", "")
    model = settings.get("llm_model", "gpt-4o")
    base_url = settings.get("llm_base_url", "https://api.openai.com/v1")

    if not api_key:
        return None

    client = OpenAI(api_key=api_key, base_url=base_url)

    for attempt in range(4):
        try:
            resp = client.chat.completions.create(
                model=model,
                messages=[{"role": "user", "content": prompt}],
                temperature=0.1,
                max_tokens=max_tokens,
            )
            return resp.choices[0].message.content
        except Exception as e:
            err = str(e).lower()
            if "rate" in err or "429" in err:
                wait = min(15 * (2 ** attempt), 120)
                time.sleep(wait)
            elif attempt < 2:
                time.sleep(2)
            else:
                return None

    return None


# ── Auto-exclusion heuristic ──────────────────────────────────────────────────

def _check_auto_exclusion(text: str, criteria: dict) -> tuple[bool, str]:
    """
    If ≥1 exclusion keyword matches AND 0 inclusion keywords match → auto-exclude.
    Only applies to PICO criteria (not custom).
    """
    text_lower = text.lower()

    def keywords(s: str) -> list[str]:
        if not s:
            return []
        parts = re.split(r"[,;]|\band\b|\bor\b", s, flags=re.IGNORECASE)
        return [p.strip().lower() for p in parts if len(p.strip()) > 3]

    exc_kws: list[str] = []
    for field in ["population_exclusion", "intervention_exclusion", "comparison_exclusion"]:
        exc_kws.extend(keywords(criteria.get(field, "")))

    inc_kws: list[str] = []
    for field in ["population_inclusion", "intervention_inclusion", "comparison_inclusion"]:
        inc_kws.extend(keywords(criteria.get(field, "")))

    matched_exc = [kw for kw in exc_kws if kw in text_lower]
    matched_inc = [kw for kw in inc_kws if kw in text_lower]

    if len(matched_exc) >= 1 and len(matched_inc) == 0:
        reason = (
            f"Auto-excluded: {len(matched_exc)} exclusion criteria matched: "
            + ", ".join(matched_exc[:5])
        )
        return True, reason
    return False, ""


# ── Screening prompts & logic ─────────────────────────────────────────────────

_PICO_PROMPT = """\
You are an expert systematic reviewer. Screen the paper below based on PICO criteria.

Population  — Inclusion: {pop_inc} | Exclusion: {pop_exc}
Intervention — Inclusion: {int_inc} | Exclusion: {int_exc}
Comparison  — Inclusion: {comp_inc} | Exclusion: {comp_exc}
Outcomes: {outcome}

Paper (truncated):
\"\"\"
{text}
\"\"\"

Classify as "Include", "Exclude", or "Maybe". Extract title, first author, year.
Rate confidence 0.0–1.0. Return ONLY valid JSON (no markdown):
{{"status":"Include","reason":"...","title":"...","author":"...","year":"2024","confidence":0.95}}"""

_CUSTOM_PROMPT = """\
You are an expert systematic reviewer. Screen the paper below based on these criteria:
{criteria}

Paper (truncated):
\"\"\"
{text}
\"\"\"

Classify as "Include", "Exclude", or "Maybe". Extract title, first author, year.
Rate confidence 0.0–1.0. Return ONLY valid JSON (no markdown):
{{"status":"Include","reason":"...","title":"...","author":"...","year":"2024","confidence":0.95}}"""


def screen_paper(text: str, criteria: dict, settings: dict) -> dict:
    truncated = text[:400_000]

    if criteria.get("criteria_type") == "custom":
        prompt = _CUSTOM_PROMPT.format(
            criteria=criteria.get("custom_criteria", ""),
            text=truncated,
        )
    else:
        prompt = _PICO_PROMPT.format(
            pop_inc=criteria.get("population_inclusion", "Not specified"),
            pop_exc=criteria.get("population_exclusion", "Not specified"),
            int_inc=criteria.get("intervention_inclusion", "Not specified"),
            int_exc=criteria.get("intervention_exclusion", "Not specified"),
            comp_inc=criteria.get("comparison_inclusion", "Not specified"),
            comp_exc=criteria.get("comparison_exclusion", "Not specified"),
            outcome=criteria.get("outcome_criteria", "Not specified"),
            text=truncated,
        )

    raw = _call_llm(prompt, settings, max_tokens=2048)
    if not raw:
        return {
            "status": "error",
            "reason": "LLM call failed",
            "title": "Unknown",
            "author": "Unknown",
            "year": "Unknown",
            "confidence": 0.0,
            "flags": ["llm_error"],
        }

    result = _parse_llm_json(raw)
    if not result:
        return {
            "status": "Maybe",
            "reason": f"Parse error — raw: {raw[:200]}",
            "title": "Unknown",
            "author": "Unknown",
            "year": "Unknown",
            "confidence": 0.2,
            "flags": ["parse_error"],
        }

    confidence = round(float(result.get("confidence", 0.5)), 2)
    flags: list[str] = []
    if confidence < 0.5:
        flags.append("low_confidence")

    return {
        "status": result.get("status", "Maybe"),
        "reason": str(result.get("reason", "")),
        "title": str(result.get("title", "Unknown")),
        "author": str(result.get("author", "Unknown")),
        "year": str(result.get("year", "Unknown")),
        "confidence": confidence,
        "flags": flags,
    }


# ── Extraction prompt & logic ─────────────────────────────────────────────────

_EXTRACT_PROMPT = """\
Extract the following fields from the research paper below.

Fields:
{fields}

Paper (truncated):
\"\"\"
{text}
\"\"\"

Return ONLY valid JSON (no markdown). Use "Not Found" for missing fields.
Include a confidence score 0.0–1.0.
{{"extracted":{{"Field1":"value"}},"confidence":0.85}}"""


def extract_paper_data(text: str, fields: list[str], settings: dict) -> dict:
    truncated = text[:400_000]
    fields_text = "\n".join(f"- {f}" for f in fields)
    prompt = _EXTRACT_PROMPT.format(fields=fields_text, text=truncated)

    raw = _call_llm(prompt, settings, max_tokens=4096)
    if not raw:
        return {
            "extracted": {f: "Error: LLM call failed" for f in fields},
            "confidence": 0.0,
            "flags": ["llm_error"],
        }

    result = _parse_llm_json(raw)
    if not result:
        return {
            "extracted": {f: "Error: Parse failed" for f in fields},
            "confidence": 0.2,
            "flags": ["parse_error"],
        }

    extracted = result.get("extracted", {})
    for f in fields:
        if f not in extracted:
            extracted[f] = "Not Found"

    return {
        "extracted": extracted,
        "confidence": round(float(result.get("confidence", 0.5)), 2),
        "flags": [],
    }


# ── Session persistence ───────────────────────────────────────────────────────

def _sessions_dir(workspace_id: str) -> Path:
    paths = get_workspace_paths(workspace_id)
    d = paths["root"] / "screening"
    d.mkdir(exist_ok=True)
    return d


def get_pdfs_dir(workspace_id: str, session_id: str) -> Path:
    d = _sessions_dir(workspace_id) / session_id / "pdfs"
    d.mkdir(parents=True, exist_ok=True)
    return d


def _session_file(workspace_id: str, session_id: str) -> Path:
    return _sessions_dir(workspace_id) / f"{session_id}.json"


def save_session(workspace_id: str, session: dict) -> None:
    f = _session_file(workspace_id, session["session_id"])
    f.write_text(json.dumps(session, ensure_ascii=False, indent=2), encoding="utf-8")


def load_session(workspace_id: str, session_id: str) -> dict | None:
    f = _session_file(workspace_id, session_id)
    if not f.exists():
        return None
    try:
        return json.loads(f.read_text(encoding="utf-8"))
    except Exception:
        return None


def list_sessions(workspace_id: str) -> list[dict]:
    d = _sessions_dir(workspace_id)
    result: list[dict] = []
    for f in sorted(d.glob("*.json")):
        try:
            s = json.loads(f.read_text(encoding="utf-8"))
            papers = s.get("papers", [])
            result.append(
                {
                    "session_id": s["session_id"],
                    "name": s.get("name", "Unnamed"),
                    "criteria_type": s.get("criteria", {}).get("criteria_type", "pico"),
                    "paper_count": len(papers),
                    "included": sum(1 for p in papers if p.get("screening_status") == "Include"),
                    "excluded": sum(1 for p in papers if p.get("screening_status") == "Exclude"),
                    "maybe": sum(1 for p in papers if p.get("screening_status") == "Maybe"),
                    "status": s.get("status", "idle"),
                    "created_at": s.get("created_at", ""),
                }
            )
        except Exception:
            pass
    return sorted(result, key=lambda x: x.get("created_at", ""), reverse=True)


def delete_session(workspace_id: str, session_id: str) -> bool:
    import shutil

    f = _session_file(workspace_id, session_id)
    if not f.exists():
        return False
    f.unlink()
    d = _sessions_dir(workspace_id) / session_id
    if d.exists():
        shutil.rmtree(str(d))
    return True


# ── Background job helpers ────────────────────────────────────────────────────

def get_job(workspace_id: str, session_id: str, job_type: str = "screen") -> dict | None:
    return _jobs.get(f"{workspace_id}:{session_id}:{job_type}")


# ── Screening background task ─────────────────────────────────────────────────

async def run_screening_job(
    workspace_id: str,
    session_id: str,
    pdf_files: list[tuple[str, bytes]],
    run_extraction: bool = False,
) -> None:
    key = f"{workspace_id}:{session_id}:screen"
    queue: asyncio.Queue = asyncio.Queue()
    _jobs[key] = {"queue": queue, "status": "running"}

    async def emit(event_type: str, **kwargs: Any) -> None:
        await queue.put({"type": event_type, **kwargs})

    try:
        session = load_session(workspace_id, session_id)
        if not session:
            await emit("error", message="Session not found")
            return

        settings = read_env_settings()
        criteria = session.get("criteria", {})
        extract_fields = session.get("extract_fields", [])
        total = len(pdf_files)

        await emit("progress", message=f"Screening {total} papers…", progress=0)

        for idx, (filename, pdf_bytes) in enumerate(pdf_files):
            prog = int(idx / total * (80 if (run_extraction and extract_fields) else 100))
            await emit("progress", message=f"Screening {filename} ({idx + 1}/{total})…", progress=prog)

            pdf_info = extract_pdf_text(pdf_bytes)
            text = pdf_info["text"]
            file_hash = hashlib.sha256(pdf_bytes).hexdigest()

            if not text or len(text) < 30:
                paper_result: dict[str, Any] = {
                    "filename": filename,
                    "file_hash": file_hash,
                    "screening_status": "error",
                    "screening_reason": "Could not extract text from PDF",
                    "title": pdf_info["title"],
                    "author": pdf_info["author"],
                    "year": pdf_info["year"],
                    "confidence": 0.0,
                    "flags": ["extract_error"],
                    "extracted": None,
                }
            else:
                auto_exc, auto_reason = (
                    _check_auto_exclusion(text, criteria)
                    if criteria.get("criteria_type") != "custom"
                    else (False, "")
                )

                if auto_exc:
                    paper_result = {
                        "filename": filename,
                        "file_hash": file_hash,
                        "screening_status": "Exclude",
                        "screening_reason": auto_reason,
                        "title": pdf_info["title"],
                        "author": pdf_info["author"],
                        "year": pdf_info["year"],
                        "confidence": 1.0,
                        "flags": ["auto_excluded"],
                        "extracted": None,
                    }
                else:
                    loop = asyncio.get_event_loop()
                    sr = await loop.run_in_executor(
                        None,
                        lambda t=text, c=criteria, s=settings: screen_paper(t, c, s),
                    )
                    paper_result = {
                        "filename": filename,
                        "file_hash": file_hash,
                        "screening_status": sr["status"],
                        "screening_reason": sr["reason"],
                        "title": sr.get("title") or pdf_info["title"],
                        "author": sr.get("author") or pdf_info["author"],
                        "year": sr.get("year") or pdf_info["year"],
                        "confidence": sr["confidence"],
                        "flags": sr.get("flags", []),
                        "extracted": None,
                    }

            # Append and persist
            session = load_session(workspace_id, session_id) or session
            session["papers"].append(paper_result)
            save_session(workspace_id, session)

            await emit(
                "paper_done",
                filename=filename,
                status=paper_result["screening_status"],
                confidence=paper_result["confidence"],
            )

        # Optionally run extraction on included papers
        if run_extraction and extract_fields:
            session = load_session(workspace_id, session_id) or session
            included = [p for p in session["papers"] if p.get("screening_status") == "Include"]
            n_inc = len(included)
            await emit("progress", message=f"Extracting from {n_inc} included papers…", progress=80)

            for idx2, paper in enumerate(included):
                prog2 = 80 + int(idx2 / max(n_inc, 1) * 20)
                await emit(
                    "progress",
                    message=f"Extracting: {paper['filename']} ({idx2 + 1}/{n_inc})…",
                    progress=prog2,
                )
                pdf_path = get_pdfs_dir(workspace_id, session_id) / paper["filename"]
                if pdf_path.exists():
                    pb = pdf_path.read_bytes()
                    pi = extract_pdf_text(pb)
                    loop2 = asyncio.get_event_loop()
                    er = await loop2.run_in_executor(
                        None,
                        lambda t=pi["text"], f=extract_fields, s=settings: extract_paper_data(t, f, s),
                    )
                    session = load_session(workspace_id, session_id) or session
                    for p in session["papers"]:
                        if p["filename"] == paper["filename"]:
                            p["extracted"] = er["extracted"]
                            p["extraction_confidence"] = er["confidence"]
                            break
                    save_session(workspace_id, session)

        # Mark done
        session = load_session(workspace_id, session_id) or session
        session["status"] = "done"
        session["updated_at"] = time.strftime("%Y-%m-%dT%H:%M:%SZ", time.gmtime())
        save_session(workspace_id, session)

        await emit("progress", message="Complete!", progress=100)
        await emit("done")

    except Exception as e:
        await emit("error", message=str(e))
    finally:
        _jobs[key]["status"] = "done"


# ── Extraction background task ────────────────────────────────────────────────

async def run_extraction_job(
    workspace_id: str,
    session_id: str,
    paper_filenames: list[str] | None = None,
) -> None:
    key = f"{workspace_id}:{session_id}:extract"
    queue: asyncio.Queue = asyncio.Queue()
    _jobs[key] = {"queue": queue, "status": "running"}

    async def emit(event_type: str, **kwargs: Any) -> None:
        await queue.put({"type": event_type, **kwargs})

    try:
        session = load_session(workspace_id, session_id)
        if not session:
            await emit("error", message="Session not found")
            return

        settings = read_env_settings()
        extract_fields = session.get("extract_fields", [])

        if not extract_fields:
            await emit("error", message="No extraction fields defined")
            return

        papers = session.get("papers", [])
        to_extract = (
            [p for p in papers if p["filename"] in paper_filenames]
            if paper_filenames
            else [p for p in papers if p.get("screening_status") == "Include"]
        )
        total = len(to_extract)
        await emit("progress", message=f"Extracting from {total} papers…", progress=0)

        for idx, paper in enumerate(to_extract):
            prog = int(idx / max(total, 1) * 100)
            await emit(
                "progress",
                message=f"Extracting: {paper['filename']} ({idx + 1}/{total})…",
                progress=prog,
            )
            pdf_path = get_pdfs_dir(workspace_id, session_id) / paper["filename"]
            if not pdf_path.exists():
                continue

            pb = pdf_path.read_bytes()
            pi = extract_pdf_text(pb)

            loop = asyncio.get_event_loop()
            er = await loop.run_in_executor(
                None,
                lambda t=pi["text"], f=extract_fields, s=settings: extract_paper_data(t, f, s),
            )

            session = load_session(workspace_id, session_id) or session
            for p in session["papers"]:
                if p["filename"] == paper["filename"]:
                    p["extracted"] = er["extracted"]
                    p["extraction_confidence"] = er["confidence"]
                    break
            save_session(workspace_id, session)

            await emit(
                "paper_done",
                filename=paper["filename"],
                progress=int((idx + 1) / max(total, 1) * 100),
            )

        session = load_session(workspace_id, session_id) or session
        session["updated_at"] = time.strftime("%Y-%m-%dT%H:%M:%SZ", time.gmtime())
        save_session(workspace_id, session)

        await emit("progress", message="Extraction complete!", progress=100)
        await emit("done")

    except Exception as e:
        await emit("error", message=str(e))
    finally:
        _jobs[key]["status"] = "done"
