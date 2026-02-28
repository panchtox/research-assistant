"""
Screening router — CRUD for review sessions, SSE streaming, CSV export.
"""
from __future__ import annotations

import asyncio
import csv
import io
import json
import time
import uuid
from typing import List, Optional

from fastapi import APIRouter, BackgroundTasks, File, HTTPException, UploadFile
from fastapi.responses import StreamingResponse
from pydantic import BaseModel
from sse_starlette.sse import EventSourceResponse

from services.screening_service import (
    delete_session,
    get_job,
    get_pdfs_dir,
    list_sessions,
    load_session,
    run_extraction_job,
    run_screening_job,
    save_session,
)

router = APIRouter()


# ── Request models ────────────────────────────────────────────────────────────

class CreateSessionRequest(BaseModel):
    name: str
    criteria: dict
    extract_fields: list[str] = []


# ── Session CRUD ──────────────────────────────────────────────────────────────

@router.post("/sessions")
def create_session(workspace_id: str, body: CreateSessionRequest):
    session_id = f"screen_{uuid.uuid4().hex[:8]}"
    now = time.strftime("%Y-%m-%dT%H:%M:%SZ", time.gmtime())
    session = {
        "session_id": session_id,
        "workspace_id": workspace_id,
        "name": body.name,
        "criteria": body.criteria,
        "extract_fields": body.extract_fields,
        "papers": [],
        "status": "idle",
        "created_at": now,
        "updated_at": now,
    }
    save_session(workspace_id, session)
    return session


@router.get("/sessions")
def get_sessions(workspace_id: str):
    return list_sessions(workspace_id)


@router.get("/sessions/{session_id}")
def get_session(workspace_id: str, session_id: str):
    s = load_session(workspace_id, session_id)
    if not s:
        raise HTTPException(status_code=404, detail="Session not found")
    return s


@router.delete("/sessions/{session_id}")
def remove_session(workspace_id: str, session_id: str):
    if not delete_session(workspace_id, session_id):
        raise HTTPException(status_code=404, detail="Session not found")
    return {"ok": True}


# ── Screening job ─────────────────────────────────────────────────────────────

@router.post("/sessions/{session_id}/screen")
async def start_screening(
    workspace_id: str,
    session_id: str,
    background_tasks: BackgroundTasks,
    files: List[UploadFile] = File(...),
    run_extraction: bool = False,
):
    session = load_session(workspace_id, session_id)
    if not session:
        raise HTTPException(status_code=404, detail="Session not found")

    if session.get("status") == "running":
        raise HTTPException(status_code=409, detail="Screening already in progress")

    pdfs_dir = get_pdfs_dir(workspace_id, session_id)
    pdf_files: list[tuple[str, bytes]] = []

    for f in files:
        if not f.filename or not f.filename.lower().endswith(".pdf"):
            continue
        content = await f.read()
        (pdfs_dir / f.filename).write_bytes(content)
        pdf_files.append((f.filename, content))

    if not pdf_files:
        raise HTTPException(status_code=400, detail="No valid PDF files provided")

    # Reset papers and mark running
    session["papers"] = []
    session["status"] = "running"
    save_session(workspace_id, session)

    async def do_screen():
        await run_screening_job(workspace_id, session_id, pdf_files, run_extraction)

    background_tasks.add_task(do_screen)
    return {"session_id": session_id, "paper_count": len(pdf_files)}


# ── SSE stream ────────────────────────────────────────────────────────────────

@router.get("/sessions/{session_id}/stream")
async def stream_session(workspace_id: str, session_id: str, job_type: str = "screen"):
    # Wait briefly for the job to register
    for _ in range(20):
        job = get_job(workspace_id, session_id, job_type)
        if job:
            break
        await asyncio.sleep(0.1)

    if not job:
        raise HTTPException(status_code=404, detail="No active job for this session")

    async def event_generator():
        q = job["queue"]
        while True:
            try:
                event = await asyncio.wait_for(q.get(), timeout=25.0)
            except asyncio.TimeoutError:
                yield {"event": "heartbeat", "data": ""}
                continue
            yield {"event": event.get("type", "message"), "data": json.dumps(event)}
            if event.get("type") == "done":
                break

    return EventSourceResponse(event_generator())


# ── Extraction job ────────────────────────────────────────────────────────────

@router.post("/sessions/{session_id}/extract")
async def start_extraction(
    workspace_id: str,
    session_id: str,
    background_tasks: BackgroundTasks,
    paper_filenames: Optional[List[str]] = None,
):
    session = load_session(workspace_id, session_id)
    if not session:
        raise HTTPException(status_code=404, detail="Session not found")

    if not session.get("extract_fields"):
        raise HTTPException(status_code=400, detail="No extraction fields defined for this session")

    async def do_extract():
        await run_extraction_job(workspace_id, session_id, paper_filenames)

    background_tasks.add_task(do_extract)
    return {"session_id": session_id, "status": "extracting"}


# ── Export ────────────────────────────────────────────────────────────────────

@router.get("/sessions/{session_id}/export")
def export_session(workspace_id: str, session_id: str, fmt: str = "csv"):
    session = load_session(workspace_id, session_id)
    if not session:
        raise HTTPException(status_code=404, detail="Session not found")

    papers = session.get("papers", [])

    if fmt == "json":
        content = json.dumps(papers, ensure_ascii=False, indent=2)
        return StreamingResponse(
            io.BytesIO(content.encode("utf-8")),
            media_type="application/json",
            headers={"Content-Disposition": f"attachment; filename=screening_{session_id}.json"},
        )

    # CSV (UTF-8 BOM for Excel)
    extract_fields: list[str] = session.get("extract_fields", [])
    base_fields = ["filename", "title", "author", "year", "screening_status",
                   "confidence", "flags", "screening_reason"]
    fieldnames = base_fields + extract_fields

    output = io.StringIO()
    writer = csv.DictWriter(output, fieldnames=fieldnames, extrasaction="ignore")
    writer.writeheader()

    for p in papers:
        row: dict = {
            "filename": p.get("filename", ""),
            "title": p.get("title", ""),
            "author": p.get("author", ""),
            "year": p.get("year", ""),
            "screening_status": p.get("screening_status", ""),
            "confidence": p.get("confidence", ""),
            "flags": "|".join(p.get("flags", [])),
            "screening_reason": p.get("screening_reason", ""),
        }
        extracted = p.get("extracted") or {}
        for field in extract_fields:
            row[field] = extracted.get(field, "")
        writer.writerow(row)

    csv_bytes = output.getvalue().encode("utf-8-sig")
    return StreamingResponse(
        io.BytesIO(csv_bytes),
        media_type="text/csv",
        headers={"Content-Disposition": f"attachment; filename=screening_{session_id}.csv"},
    )
