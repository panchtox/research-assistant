import asyncio
import json
import uuid

from fastapi import APIRouter, BackgroundTasks, HTTPException
from pydantic import BaseModel
from sse_starlette.sse import EventSourceResponse

from config import get_workspace_paths, read_env_settings
from services.pipeline_service import pipeline_service

router = APIRouter()


class RunRequest(BaseModel):
    idea: str


@router.post("/run")
async def run_analysis(workspace_id: str, body: RunRequest, background_tasks: BackgroundTasks):
    idea = body.idea.strip()
    if not idea:
        raise HTTPException(status_code=400, detail="Idea cannot be empty.")

    paths = get_workspace_paths(workspace_id)
    if not (paths["kg_output"] / "nodes_paper.json").exists():
        raise HTTPException(
            status_code=400,
            detail="No knowledge graph found for this workspace. Build the KG first."
        )

    settings = read_env_settings()
    if not settings.get("llm_api_key"):
        raise HTTPException(status_code=400, detail="LLM API key not configured. Go to Settings.")

    run_id = f"run_{uuid.uuid4().hex[:8]}"

    async def do_run():
        await pipeline_service.run(idea, run_id, workspace_id, settings)

    background_tasks.add_task(do_run)
    return {"run_id": run_id}


@router.get("/{run_id}/stream")
async def stream_analysis(workspace_id: str, run_id: str):
    for _ in range(20):
        job = pipeline_service.get_job(workspace_id, run_id)
        if job:
            break
        await asyncio.sleep(0.1)

    if not job:
        raise HTTPException(status_code=404, detail="Run not found")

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


@router.get("/{run_id}/result")
def get_result(workspace_id: str, run_id: str):
    paths = get_workspace_paths(workspace_id)
    result_file = paths["results"] / f"{run_id}.json"
    if result_file.exists():
        return json.loads(result_file.read_text(encoding="utf-8"))

    job = pipeline_service.get_job(workspace_id, run_id)
    if not job:
        raise HTTPException(status_code=404, detail="Run not found")

    if job["status"] == "running":
        return {"status": "running", "run_id": run_id}

    result = job.get("result")
    if result:
        return result

    raise HTTPException(status_code=500, detail=job.get("error", "Unknown error"))


@router.get("/history/list")
def list_history(workspace_id: str):
    return pipeline_service.list_history(workspace_id)
