"""Runs the Idea2Story pipeline as a subprocess and streams progress."""
import asyncio
import json
import os
import re
import shutil
import subprocess
import sys
import threading
import time
import traceback
from pathlib import Path

from config import (
    ICLR_WS_ID,
    KG_PIPELINE_OUTPUT,
    PIPELINE_SCRIPT,
    PIPELINE_SCRIPTS_DIR,
    get_workspace_paths,
)


def _log(msg: str) -> None:
    ts = time.strftime("%H:%M:%S")
    print(f"[{ts}][PIPELINE] {msg}", flush=True)


PROGRESS_MAP = [
    (r"加载数据", "Loading data...", 5),
    (r"加载.*Pattern", "Loading patterns...", 8),
    (r"加载.*Paper", "Loading papers...", 10),
    (r"初始化召回|初始化", "Initializing recall system...", 12),
    (r"执行三路召回|运行召回", "Running 3-path recall...", 15),
    (r"召回完成|Top-\d+ Pattern", "Recall complete!", 22),
    (r"Phase 1|PatternSelector|策略选择", "Selecting research pattern...", 28),
    (r"Phase 2|StoryGenerator|生成", "Generating story draft...", 35),
    (r"Iteration [1-9]|iteration.*1|第.*1.*轮", "Review iteration 1...", 45),
    (r"Iteration [2-9]|第.*[2-9].*轮", "Review iteration...", 55),
    (r"avg_score|average.*score|评分", "Scoring story...", 60),
    (r"novelty.*check|新颖性|NoveltyCheck", "Checking novelty...", 70),
    (r"Phase 4|verification|Verification|查重", "Running verification...", 75),
    (r"collision|碰撞|similar.*detect", "Checking for collisions...", 80),
    (r"pivot|规避", "Pivoting to avoid collision...", 83),
    (r"final_story|最终.*Story|Story.*保存", "Saving final story...", 90),
    (r"pipeline_result|完整结果", "Saving results...", 95),
    (r"Results bundled|✅|成功", "Analysis complete!", 100),
]


class PipelineService:
    def __init__(self):
        self._jobs: dict[str, dict[str, dict]] = {}

    def get_job(self, workspace_id: str, run_id: str) -> dict | None:
        return self._jobs.get(workspace_id, {}).get(run_id)

    async def run(self, idea: str, run_id: str, workspace_id: str, settings: dict) -> None:
        _log("=" * 50)
        _log(f"NEW RUN  id={run_id}  workspace={workspace_id}")
        _log(f"Idea: {idea[:120]}")
        _log("=" * 50)

        queue: asyncio.Queue = asyncio.Queue()
        self._jobs.setdefault(workspace_id, {})[run_id] = {
            "queue": queue,
            "result": None,
            "status": "running",
            "idea": idea,
            "started_at": time.time(),
        }
        try:
            await self._run_pipeline(idea, run_id, workspace_id, settings, queue)
        except Exception as e:
            _log(f"RUN FAILED: {type(e).__name__}: {e}")
            traceback.print_exc()
            self._jobs[workspace_id][run_id]["status"] = "error"
            self._jobs[workspace_id][run_id]["error"] = str(e)
            await queue.put({"type": "error", "message": str(e), "progress": 0})
        finally:
            _log(f"Run {run_id} finished — sending done")
            await queue.put({"type": "done"})

    async def _activate_workspace(self, workspace_id: str) -> None:
        if workspace_id == ICLR_WS_ID:
            _log("ICLR workspace — skipping KG copy")
            return
        paths = get_workspace_paths(workspace_id)
        kg_src = paths["kg_output"]
        _log(f"KG source: {kg_src}")
        _log(f"KG dest:   {KG_PIPELINE_OUTPUT}")
        if not kg_src.exists() or not (kg_src / "nodes_paper.json").exists():
            raise RuntimeError(
                f"Workspace '{workspace_id}' has no knowledge graph. Build it first."
            )
        def _clean_copy():
            # Remove destination first so stale files from other workspaces
            # (e.g. ICLR patterns) don't bleed into the active workspace.
            if KG_PIPELINE_OUTPUT.exists():
                shutil.rmtree(str(KG_PIPELINE_OUTPUT))
            shutil.copytree(str(kg_src), str(KG_PIPELINE_OUTPUT))

        await asyncio.get_event_loop().run_in_executor(None, _clean_copy)
        _log("KG copy done (clean replace)")

    async def _run_pipeline(
        self,
        idea: str,
        run_id: str,
        workspace_id: str,
        settings: dict,
        queue: asyncio.Queue,
    ) -> None:
        _log(f"Pipeline script: {PIPELINE_SCRIPT}")
        _log(f"Script exists:   {PIPELINE_SCRIPT.exists()}")
        if not PIPELINE_SCRIPT.exists():
            raise RuntimeError(f"Pipeline script not found: {PIPELINE_SCRIPT}")

        await queue.put({"type": "progress", "message": "Activating workspace KG...", "progress": 1})
        await self._activate_workspace(workspace_id)

        api_key   = settings.get("llm_api_key", "")
        model     = settings.get("llm_model", "gpt-4o")
        base_url  = settings.get("llm_base_url", "https://api.openai.com/v1")
        provider  = settings.get("llm_provider", "openai_compatible_chat")
        embed_url = settings.get("embedding_api_url", "https://api.openai.com/v1/embeddings")
        embed_model = settings.get("embedding_model", "text-embedding-3-large")
        embed_key   = settings.get("embedding_api_key") or api_key

        _log(f"LLM model:    {model}")
        _log(f"LLM provider: {provider}")
        _log(f"LLM base_url: {base_url}")
        _log(f"Embed model:  {embed_model}")
        _log(f"API key set:  {bool(api_key)}")

        env = {
            **os.environ,
            "LLM_API_KEY":      api_key,
            "LLM_PROVIDER":     provider,
            "LLM_MODEL":        model,
            "LLM_BASE_URL":     base_url,
            "LLM_API_URL":      f"{base_url.rstrip('/')}/chat/completions",
            "EMBEDDING_API_URL":   embed_url,
            "EMBEDDING_MODEL":     embed_model,
            "EMBEDDING_API_KEY":   embed_key,
            "I2P_ENABLE_LOGGING":           "1",
            "I2P_RESULTS_ENABLE":           "1",
            "I2P_NOVELTY_ENABLE":           "1",
            "I2P_NOVELTY_AUTO_BUILD_INDEX": "1",
            "I2P_NOVELTY_ACTION":           "pivot",
            "I2P_VERIFICATION_ENABLE":      "1",
            "I2P_INDEX_AUTO_PREPARE":       "1",
            "I2P_INDEX_ALLOW_BUILD":        "1",
            "I2P_RECALL_USE_OFFLINE_INDEX": "1",
            "I2P_INDEX_DIR_MODE":           "auto_profile",
            "I2P_SUBDOMAIN_TAXONOMY_ENABLE":"1",
            "I2P_CRITIC_STRICT_JSON":       "1",
            "PYTHONUTF8":       "1",
            "PYTHONIOENCODING": "utf-8",
        }

        await queue.put({"type": "progress", "message": "Starting pipeline...", "progress": 3})

        # Use subprocess.Popen + a reader thread instead of asyncio.create_subprocess_exec
        # because asyncio subprocess requires ProactorEventLoop on Windows, which uvicorn
        # with --reload doesn't guarantee.
        _log(f"Launching subprocess: {sys.executable} -X utf8 {PIPELINE_SCRIPT.name}")
        proc = subprocess.Popen(
            [sys.executable, "-X", "utf8", str(PIPELINE_SCRIPT), idea],
            cwd=str(PIPELINE_SCRIPTS_DIR),
            env=env,
            stdout=subprocess.PIPE,
            stderr=subprocess.STDOUT,
        )
        _log(f"Subprocess started  PID={proc.pid}")

        # Reader thread: pushes decoded lines into an asyncio.Queue via run_coroutine_threadsafe
        loop = asyncio.get_running_loop()
        line_queue: asyncio.Queue = asyncio.Queue()

        def _reader():
            try:
                assert proc.stdout is not None
                for raw in proc.stdout:
                    line = raw.decode("utf-8", errors="replace").rstrip()
                    asyncio.run_coroutine_threadsafe(line_queue.put(line), loop)
            finally:
                asyncio.run_coroutine_threadsafe(line_queue.put(None), loop)  # sentinel

        reader_thread = threading.Thread(target=_reader, daemon=True)
        reader_thread.start()

        last_progress = 3
        output_lines: list[str] = []

        while True:
            line = await line_queue.get()
            if line is None:          # sentinel — stdout closed
                break
            if not line:
                continue

            output_lines.append(line)
            print(f"  [subprocess] {line}", flush=True)

            for pattern, message, pct in PROGRESS_MAP:
                if re.search(pattern, line, re.IGNORECASE):
                    if pct > last_progress:
                        last_progress = pct
                        await queue.put({
                            "type": "progress",
                            "message": message,
                            "progress": pct,
                            "log": line,
                        })
                    break
            else:
                if len(line) > 3 and not line.startswith("  "):
                    await queue.put({"type": "log", "message": line, "progress": last_progress})

        # Wait for the process to fully exit (it should already be done when stdout closed)
        await asyncio.get_event_loop().run_in_executor(None, proc.wait)
        _log(f"Subprocess exited  returncode={proc.returncode}")

        if proc.returncode != 0:
            error_tail = "\n".join(output_lines[-30:])
            _log("SUBPROCESS FAILED — last output:")
            for ln in output_lines[-10:]:
                print(f"  {ln}", flush=True)
            raise RuntimeError(
                f"Pipeline failed (exit code {proc.returncode}).\nLast output:\n{error_tail}"
            )

        result = self._read_results(run_id, workspace_id, idea)
        self._jobs[workspace_id][run_id]["result"] = result
        self._jobs[workspace_id][run_id]["status"] = "completed"

        await queue.put({"type": "progress", "message": "Analysis complete!", "progress": 100})
        await queue.put({"type": "result", "data": result})

    def _read_results(self, run_id: str, workspace_id: str, idea: str) -> dict:
        result = {
            "run_id": run_id,
            "workspace_id": workspace_id,
            "idea": idea,
            "success": False,
            "final_story": {},
            "review_history": [],
            "iterations": 0,
            "novelty_report": None,
            "verification_summary": {},
        }
        for fname in ("final_story.json", "pipeline_result.json"):
            path = KG_PIPELINE_OUTPUT / fname
            if path.exists():
                try:
                    data = json.loads(path.read_text(encoding="utf-8"))
                    if fname == "final_story.json":
                        result["final_story"] = data
                        result["success"] = True
                    else:
                        result["review_history"] = data.get("review_history", [])
                        result["iterations"]      = data.get("iterations", 0)
                        result["novelty_report"]  = data.get("novelty_report")
                        result["verification_summary"] = data.get("verification_summary", {})
                        result["selected_patterns"]    = data.get("selected_patterns", [])
                except Exception:
                    pass

        paths = get_workspace_paths(workspace_id)
        paths["results"].mkdir(parents=True, exist_ok=True)
        result_file = paths["results"] / f"{run_id}.json"
        try:
            result_file.write_text(
                json.dumps(result, ensure_ascii=False, indent=2), encoding="utf-8"
            )
        except Exception:
            pass
        return result

    def list_history(self, workspace_id: str) -> list[dict]:
        paths = get_workspace_paths(workspace_id)
        results_dir = paths["results"]
        if not results_dir.exists():
            return []
        history = []
        for f in sorted(results_dir.glob("*.json"), key=lambda x: x.stat().st_mtime, reverse=True):
            try:
                data = json.loads(f.read_text(encoding="utf-8"))
                history.append({
                    "run_id": data.get("run_id", f.stem),
                    "idea":   data.get("idea", ""),
                    "success": data.get("success", False),
                    "title":  data.get("final_story", {}).get("title", ""),
                })
            except Exception:
                pass
        return history[:20]


pipeline_service = PipelineService()
