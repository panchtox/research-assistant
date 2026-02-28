import json
import re
import shutil
import uuid
from pathlib import Path

from fastapi import APIRouter, HTTPException
from pydantic import BaseModel

from config import (
    ICLR_WS_ID,
    WORKSPACES_DIR,
    ensure_workspace_dirs,
    list_workspaces,
)

router = APIRouter()


class CreateWorkspace(BaseModel):
    name: str


def _slug(name: str) -> str:
    """Convert a name to a safe directory slug."""
    slug = re.sub(r"[^\w\s-]", "", name.lower())
    slug = re.sub(r"[\s_-]+", "-", slug).strip("-")
    return slug or uuid.uuid4().hex[:8]


@router.get("")
def get_workspaces():
    """List all workspaces."""
    return list_workspaces()


@router.post("")
def create_workspace(body: CreateWorkspace):
    """Create a new named workspace."""
    name = body.name.strip()
    if not name:
        raise HTTPException(status_code=400, detail="Name cannot be empty.")

    ws_id = _slug(name)
    # Make unique if collision
    base = ws_id
    counter = 2
    while (WORKSPACES_DIR / ws_id).exists():
        ws_id = f"{base}-{counter}"
        counter += 1

    ws_dir = WORKSPACES_DIR / ws_id
    ws_dir.mkdir(parents=True, exist_ok=True)
    (ws_dir / "workspace.json").write_text(
        json.dumps({"id": ws_id, "name": name, "builtin": False}),
        encoding="utf-8",
    )
    ensure_workspace_dirs(ws_id)
    return {"id": ws_id, "name": name}


@router.delete("/{workspace_id}")
def delete_workspace(workspace_id: str):
    """Delete a workspace and all its data."""
    if workspace_id == ICLR_WS_ID:
        raise HTTPException(status_code=400, detail="Cannot delete the built-in ICLR workspace.")
    ws_dir = WORKSPACES_DIR / workspace_id
    if not ws_dir.exists():
        raise HTTPException(status_code=404, detail="Workspace not found.")
    shutil.rmtree(str(ws_dir))
    return {"ok": True}
