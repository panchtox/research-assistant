import json
from pathlib import Path

# Base paths
APP_DIR = Path(__file__).parent
RESEARCH_APP_ROOT = APP_DIR.parent
IDEA2PAPER_ROOT = RESEARCH_APP_ROOT.parent / "Idea2Paper"
KG_PIPELINE_DIR = IDEA2PAPER_ROOT / "Paper-KG-Pipeline"
KG_PIPELINE_OUTPUT = KG_PIPELINE_DIR / "output"   # where pipeline always reads/writes
PIPELINE_SCRIPTS_DIR = KG_PIPELINE_DIR / "scripts"
PIPELINE_SCRIPT = PIPELINE_SCRIPTS_DIR / "idea2story_pipeline.py"
ENV_FILE = IDEA2PAPER_ROOT / ".env"

WORKSPACES_DIR = RESEARCH_APP_ROOT / "storage" / "workspaces"
WORKSPACES_DIR.mkdir(parents=True, exist_ok=True)

ICLR_WS_ID = "iclr"


def _ensure_iclr_workspace() -> None:
    ws_dir = WORKSPACES_DIR / ICLR_WS_ID
    ws_dir.mkdir(exist_ok=True)
    (ws_dir / "uploads").mkdir(exist_ok=True)
    (ws_dir / "results").mkdir(exist_ok=True)
    meta = ws_dir / "workspace.json"
    if not meta.exists():
        meta.write_text(json.dumps({
            "id": ICLR_WS_ID,
            "name": "ICLR 2025",
            "description": "Built-in: 8,285 ICLR 2025 ML papers",
            "builtin": True,
        }), encoding="utf-8")


def get_workspace_paths(workspace_id: str) -> dict:
    """Return filesystem paths for a workspace."""
    if workspace_id == ICLR_WS_ID:
        return {
            "root": WORKSPACES_DIR / workspace_id,
            "uploads": WORKSPACES_DIR / workspace_id / "uploads",
            "kg_output": KG_PIPELINE_OUTPUT,   # in-place, never copied
            "results": WORKSPACES_DIR / workspace_id / "results",
            "builtin": True,
        }
    ws_root = WORKSPACES_DIR / workspace_id
    return {
        "root": ws_root,
        "uploads": ws_root / "uploads",
        "kg_output": ws_root / "kg_output",
        "results": ws_root / "results",
        "builtin": False,
    }


def ensure_workspace_dirs(workspace_id: str) -> None:
    paths = get_workspace_paths(workspace_id)
    paths["root"].mkdir(parents=True, exist_ok=True)
    paths["uploads"].mkdir(exist_ok=True)
    if not paths["builtin"]:
        paths["kg_output"].mkdir(exist_ok=True)
    paths["results"].mkdir(exist_ok=True)


def get_workspace_meta(workspace_id: str) -> dict:
    meta_file = WORKSPACES_DIR / workspace_id / "workspace.json"
    if meta_file.exists():
        return json.loads(meta_file.read_text(encoding="utf-8"))
    return {"id": workspace_id, "name": workspace_id, "builtin": False}


def list_workspaces() -> list[dict]:
    _ensure_iclr_workspace()
    workspaces = []
    for ws_dir in sorted(WORKSPACES_DIR.iterdir()):
        if not ws_dir.is_dir():
            continue
        ws_id = ws_dir.name
        meta = get_workspace_meta(ws_id)
        paths = get_workspace_paths(ws_id)

        uploads = paths["uploads"]
        paper_count = len(list(uploads.glob("*.pdf"))) if uploads.exists() else 0

        kg_out = paths["kg_output"]
        pattern_count = 0
        nodes_paper_count = 0
        if (kg_out / "nodes_paper.json").exists():
            try:
                papers_data = json.loads((kg_out / "nodes_paper.json").read_text(encoding="utf-8"))
                nodes_paper_count = len(papers_data)
            except Exception:
                pass
        if (kg_out / "nodes_pattern.json").exists():
            try:
                patterns_data = json.loads((kg_out / "nodes_pattern.json").read_text(encoding="utf-8"))
                pattern_count = len(patterns_data)
            except Exception:
                pass

        workspaces.append({
            "id": ws_id,
            "name": meta.get("name", ws_id),
            "description": meta.get("description", ""),
            "builtin": meta.get("builtin", False),
            "paper_count": paper_count,
            "kg_paper_count": nodes_paper_count,
            "pattern_count": pattern_count,
            "has_kg": (kg_out / "nodes_paper.json").exists(),
        })
    return workspaces


def read_env_settings() -> dict:
    settings = {
        "llm_provider": "openai_compatible_chat",
        "llm_api_key": "",
        "llm_base_url": "https://api.openai.com/v1",
        "llm_model": "gpt-4o",
        "embedding_api_url": "https://api.openai.com/v1/embeddings",
        "embedding_model": "text-embedding-3-large",
        "embedding_api_key": "",
    }
    if ENV_FILE.exists():
        for line in ENV_FILE.read_text(encoding="utf-8").splitlines():
            line = line.strip()
            if not line or line.startswith("#") or "=" not in line:
                continue
            key, _, val = line.partition("=")
            key = key.strip().upper()
            val = val.strip()
            mapping = {
                "LLM_PROVIDER": "llm_provider",
                "LLM_API_KEY": "llm_api_key",
                "LLM_BASE_URL": "llm_base_url",
                "LLM_MODEL": "llm_model",
                "EMBEDDING_API_URL": "embedding_api_url",
                "EMBEDDING_MODEL": "embedding_model",
                "EMBEDDING_API_KEY": "embedding_api_key",
            }
            if key in mapping:
                settings[mapping[key]] = val
    return settings


def write_env_settings(new_settings: dict) -> None:
    key_map = {
        "llm_provider": "LLM_PROVIDER",
        "llm_api_key": "LLM_API_KEY",
        "llm_base_url": "LLM_BASE_URL",
        "llm_model": "LLM_MODEL",
        "embedding_api_url": "EMBEDDING_API_URL",
        "embedding_model": "EMBEDDING_MODEL",
        "embedding_api_key": "EMBEDDING_API_KEY",
    }
    existing_lines = []
    if ENV_FILE.exists():
        existing_lines = ENV_FILE.read_text(encoding="utf-8").splitlines()

    existing_keys: set[str] = set()
    updated_lines = []
    for line in existing_lines:
        stripped = line.strip()
        if stripped and not stripped.startswith("#") and "=" in stripped:
            env_key = stripped.split("=", 1)[0].strip().upper()
            for settings_key, env_name in key_map.items():
                if env_key == env_name and settings_key in new_settings:
                    line = f"{env_name}={new_settings[settings_key]}"
                    existing_keys.add(settings_key)
                    break
        updated_lines.append(line)

    for settings_key, env_name in key_map.items():
        if settings_key not in existing_keys and settings_key in new_settings:
            updated_lines.append(f"{env_name}={new_settings[settings_key]}")

    defaults = [
        "I2P_ENABLE_LOGGING=1", "I2P_RESULTS_ENABLE=1", "I2P_NOVELTY_ENABLE=1",
        "I2P_NOVELTY_AUTO_BUILD_INDEX=1", "I2P_NOVELTY_ACTION=pivot",
        "I2P_VERIFICATION_ENABLE=1", "I2P_INDEX_AUTO_PREPARE=1",
        "I2P_INDEX_ALLOW_BUILD=1", "I2P_RECALL_USE_OFFLINE_INDEX=1",
        "I2P_INDEX_DIR_MODE=auto_profile", "I2P_SUBDOMAIN_TAXONOMY_ENABLE=1",
        "I2P_CRITIC_STRICT_JSON=1",
    ]
    existing_text = "\n".join(updated_lines)
    for default in defaults:
        key = default.split("=")[0]
        if key not in existing_text:
            updated_lines.append(default)

    ENV_FILE.parent.mkdir(parents=True, exist_ok=True)
    ENV_FILE.write_text("\n".join(updated_lines) + "\n", encoding="utf-8")


# Initialize on import
_ensure_iclr_workspace()
