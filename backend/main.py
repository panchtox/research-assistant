import sys
from pathlib import Path

# Add backend dir to path
sys.path.insert(0, str(Path(__file__).parent))

from fastapi import FastAPI
from fastapi.middleware.cors import CORSMiddleware
from fastapi.staticfiles import StaticFiles
from fastapi.responses import FileResponse

from routers import papers, kg, analysis, settings as settings_router, workspaces as workspaces_router, embed_proxy, screening as screening_router

app = FastAPI(title="Research Assistant API", version="1.0.0")

app.add_middleware(
    CORSMiddleware,
    allow_origins=["*"],
    allow_credentials=True,
    allow_methods=["*"],
    allow_headers=["*"],
)

app.include_router(workspaces_router.router, prefix="/api/workspaces", tags=["workspaces"])
app.include_router(papers.router, prefix="/api/papers", tags=["papers"])
app.include_router(kg.router, prefix="/api/kg", tags=["kg"])
app.include_router(analysis.router, prefix="/api/analysis", tags=["analysis"])
app.include_router(settings_router.router, prefix="/api/settings", tags=["settings"])
app.include_router(embed_proxy.router, prefix="/api/google-embeddings", tags=["embed-proxy"])
app.include_router(screening_router.router, prefix="/api/screening", tags=["screening"])


@app.get("/api/health")
def health():
    return {"status": "ok"}


# Serve React frontend (production build)
FRONTEND_DIST = Path(__file__).parent.parent / "frontend" / "dist"
if FRONTEND_DIST.exists():
    app.mount("/assets", StaticFiles(directory=str(FRONTEND_DIST / "assets")), name="assets")

    @app.get("/{full_path:path}")
    async def serve_spa(full_path: str):
        index = FRONTEND_DIST / "index.html"
        return FileResponse(str(index))


if __name__ == "__main__":
    import uvicorn
    uvicorn.run("main:app", host="0.0.0.0", port=8000, reload=True)
