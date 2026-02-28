import asyncio
import json
import shutil
import uuid
from pathlib import Path

from fastapi import APIRouter, BackgroundTasks, HTTPException
from sse_starlette.sse import EventSourceResponse

from config import (
    ICLR_WS_ID,
    KG_PIPELINE_DIR,
    get_workspace_paths,
    read_env_settings,
)
from services.kg_builder import KGBuilder

router = APIRouter()

_jobs: dict[str, dict] = {}


def _get_kg_info(workspace_id: str) -> dict:
    paths = get_workspace_paths(workspace_id)
    kg_out = paths["kg_output"]
    nodes_paper = kg_out / "nodes_paper.json"
    nodes_pattern = kg_out / "nodes_pattern.json"

    if not nodes_paper.exists():
        return {"paper_count": 0, "pattern_count": 0, "has_kg": False}

    paper_count = 0
    pattern_count = 0
    try:
        paper_count = len(json.loads(nodes_paper.read_text(encoding="utf-8")))
    except Exception:
        pass
    try:
        pattern_count = len(json.loads(nodes_pattern.read_text(encoding="utf-8"))) if nodes_pattern.exists() else 0
    except Exception:
        pass

    return {"paper_count": paper_count, "pattern_count": pattern_count, "has_kg": True}


@router.get("/info")
def kg_info(workspace_id: str):
    return _get_kg_info(workspace_id)


@router.post("/build")
async def build_kg(workspace_id: str, background_tasks: BackgroundTasks):
    if workspace_id == ICLR_WS_ID:
        raise HTTPException(status_code=400, detail="Cannot rebuild the built-in ICLR workspace.")

    paths = get_workspace_paths(workspace_id)
    pdf_paths = list(paths["uploads"].glob("*.pdf")) if paths["uploads"].exists() else []
    if not pdf_paths:
        raise HTTPException(status_code=400, detail="No PDFs uploaded to this workspace.")

    settings = read_env_settings()
    if not settings.get("llm_api_key"):
        raise HTTPException(status_code=400, detail="LLM API key not configured. Go to Settings.")

    job_id = str(uuid.uuid4())[:8]
    queue: asyncio.Queue = asyncio.Queue()
    _jobs[job_id] = {"queue": queue, "status": "running", "error": None}

    async def run_build():
        builder = KGBuilder(
            output_dir=paths["kg_output"],
            scripts_dir=KG_PIPELINE_DIR / "scripts",
        )
        try:
            def progress_cb(message: str, pct: int):
                queue.put_nowait({"type": "progress", "message": message, "progress": pct})

            await builder.build(pdf_paths, settings, progress_cb)
            _jobs[job_id]["status"] = "completed"
            await queue.put({"type": "progress", "message": "Knowledge graph ready!", "progress": 100})
        except Exception as e:
            _jobs[job_id]["status"] = "error"
            _jobs[job_id]["error"] = str(e)
            await queue.put({"type": "error", "message": str(e), "progress": 0})
        finally:
            await queue.put({"type": "done"})

    background_tasks.add_task(run_build)
    return {"job_id": job_id, "paper_count": len(pdf_paths)}


@router.get("/graph")
def kg_graph(workspace_id: str):
    """Return all nodes and edges for KG visualization."""
    paths = get_workspace_paths(workspace_id)
    kg_out = paths["kg_output"]

    nodes: list[dict] = []
    for fname, node_type in [
        ("nodes_domain.json",  "domain"),
        ("nodes_pattern.json", "pattern"),
        ("nodes_idea.json",    "idea"),
        ("nodes_paper.json",   "paper"),
    ]:
        path = kg_out / fname
        if not path.exists():
            continue
        try:
            for item in json.loads(path.read_text(encoding="utf-8")):
                node_id = (
                    item.get("paper_id")
                    or item.get("pattern_id")
                    or item.get("idea_id")
                    or item.get("domain_id", "")
                )
                nodes.append({**item, "id": node_id, "node_type": node_type})
        except Exception:
            pass

    edges: list[dict] = []
    edges_path = kg_out / "edges.json"
    if edges_path.exists():
        try:
            edges = json.loads(edges_path.read_text(encoding="utf-8"))
        except Exception:
            pass

    return {"nodes": nodes, "edges": edges}


@router.get("/build/{job_id}/stream")
async def stream_build_progress(workspace_id: str, job_id: str):
    job = _jobs.get(job_id)
    if not job:
        raise HTTPException(status_code=404, detail="Build job not found")

    async def event_generator():
        q = job["queue"]
        while True:
            try:
                event = await asyncio.wait_for(q.get(), timeout=25.0)
            except asyncio.TimeoutError:
                yield {"event": "heartbeat", "data": ""}
                continue
            yield {"event": event["type"], "data": json.dumps(event)}
            if event["type"] == "done":
                break

    return EventSourceResponse(event_generator())
