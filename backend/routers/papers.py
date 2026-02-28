import asyncio
import json
import shutil
from pathlib import Path

from fastapi import APIRouter, File, HTTPException, UploadFile
from pydantic import BaseModel

from config import ICLR_WS_ID, get_workspace_paths

router = APIRouter()


@router.get("/browse-folder")
async def browse_folder():
    """Open a native OS folder picker dialog and return the selected path."""
    def _pick() -> str | None:
        try:
            import tkinter as tk
            from tkinter import filedialog
            root = tk.Tk()
            root.withdraw()
            root.wm_attributes("-topmost", True)
            path = filedialog.askdirectory(title="Select folder with PDF papers")
            root.destroy()
            return path or None
        except Exception as e:
            raise RuntimeError(f"Could not open folder picker: {e}")

    loop = asyncio.get_event_loop()
    path = await loop.run_in_executor(None, _pick)
    if not path:
        return {"path": None, "cancelled": True}
    return {"path": path, "cancelled": False}


def _uploads_dir(workspace_id: str) -> Path:
    d = get_workspace_paths(workspace_id)["uploads"]
    d.mkdir(parents=True, exist_ok=True)
    return d


@router.post("/upload")
async def upload_papers(workspace_id: str, files: list[UploadFile] = File(...)):
    if workspace_id == ICLR_WS_ID:
        raise HTTPException(status_code=400, detail="Cannot upload to the built-in ICLR workspace.")
    uploads = _uploads_dir(workspace_id)
    uploaded, errors = [], []
    for file in files:
        if not file.filename.lower().endswith(".pdf"):
            errors.append(f"{file.filename}: not a PDF")
            continue
        try:
            content = await file.read()
            (uploads / file.filename).write_bytes(content)
            uploaded.append({"filename": file.filename, "size": len(content)})
        except Exception as e:
            errors.append(f"{file.filename}: {e}")
    return {"uploaded": uploaded, "errors": errors}


class IngestFolderRequest(BaseModel):
    folder_path: str
    recursive: bool = False


@router.post("/ingest-folder")
def ingest_folder(workspace_id: str, body: IngestFolderRequest):
    """Copy PDFs from a local folder into the workspace uploads directory."""
    if workspace_id == ICLR_WS_ID:
        raise HTTPException(status_code=400, detail="Cannot modify the built-in ICLR workspace.")

    folder = Path(body.folder_path)
    if not folder.exists():
        raise HTTPException(status_code=400, detail=f"Folder not found: {body.folder_path}")
    if not folder.is_dir():
        raise HTTPException(status_code=400, detail=f"Not a directory: {body.folder_path}")

    pattern = "**/*.pdf" if body.recursive else "*.pdf"
    pdfs = list(folder.glob(pattern))
    if not pdfs:
        raise HTTPException(status_code=400, detail="No PDF files found in the specified folder.")

    uploads = _uploads_dir(workspace_id)
    copied, skipped, errors = [], [], []
    for pdf in pdfs:
        dest = uploads / pdf.name
        try:
            if dest.exists():
                skipped.append(pdf.name)
            else:
                shutil.copy2(str(pdf), str(dest))
                copied.append({"filename": pdf.name, "size": pdf.stat().st_size})
        except Exception as e:
            errors.append(f"{pdf.name}: {e}")

    return {"copied": copied, "skipped": skipped, "errors": errors}


@router.get("")
def list_papers(workspace_id: str):
    uploads = _uploads_dir(workspace_id)
    papers = []
    for pdf in sorted(uploads.glob("*.pdf"), key=lambda f: f.stat().st_mtime, reverse=True):
        meta_file = uploads / (pdf.stem + "_meta.json")
        meta: dict = {}
        if meta_file.exists():
            try:
                meta = json.loads(meta_file.read_text(encoding="utf-8"))
            except Exception:
                pass
        papers.append({
            "filename": pdf.name,
            "size": pdf.stat().st_size,
            "title": meta.get("title", pdf.stem),
            "domain": meta.get("domain", ""),
            "idea": meta.get("idea", ""),
        })
    return papers


@router.delete("/{filename}")
def delete_paper(workspace_id: str, filename: str):
    if workspace_id == ICLR_WS_ID:
        raise HTTPException(status_code=400, detail="Cannot delete from the built-in ICLR workspace.")
    uploads = _uploads_dir(workspace_id)
    pdf = uploads / filename
    if not pdf.exists():
        raise HTTPException(status_code=404, detail="Paper not found")
    pdf.unlink()
    meta = uploads / (pdf.stem + "_meta.json")
    if meta.exists():
        meta.unlink()
    return {"ok": True}
