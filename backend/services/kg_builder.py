"""Knowledge Graph builder from user-uploaded PDFs."""
import asyncio
import json
import os
import re
import shutil
import subprocess
import sys
import uuid
from pathlib import Path
from typing import Callable, Optional

import numpy as np


class KGBuilder:
    """Builds a knowledge graph from user-uploaded PDFs."""

    def __init__(self, output_dir: Path, scripts_dir: Path):
        self.output_dir = output_dir
        self.scripts_dir = scripts_dir

    async def build(
        self,
        pdf_paths: list[Path],
        settings: dict,
        progress_cb: Callable[[str, int], None],
    ) -> None:
        """Full KG building pipeline: PDFs → nodes → edges → indexes."""
        api_key = settings.get("llm_api_key", "")
        model = settings.get("llm_model", "gpt-4o")
        base_url = settings.get("llm_base_url", "https://api.openai.com/v1")
        embed_url = settings.get("embedding_api_url", "https://api.openai.com/v1/embeddings")
        embed_model = settings.get("embedding_model", "text-embedding-3-large")
        embed_key = settings.get("embedding_api_key") or api_key

        n = len(pdf_paths)
        loop = asyncio.get_running_loop()

        # Step 1: Extract text from PDFs
        progress_cb("Extracting text from PDFs...", 2)
        papers_raw = []
        from services.pdf_service import extract_text_from_pdf, extract_paper_metadata

        for i, pdf_path in enumerate(pdf_paths):
            pct = 2 + int((i / n) * 18)
            progress_cb(f"Reading {pdf_path.name}...", pct)
            try:
                text = await loop.run_in_executor(None, extract_text_from_pdf, pdf_path)
                papers_raw.append({"path": pdf_path, "text": text, "filename": pdf_path.name})
            except Exception as e:
                progress_cb(f"Warning: Could not read {pdf_path.name}: {e}", pct)

        if not papers_raw:
            raise RuntimeError("No text could be extracted from the uploaded PDFs.")

        # Step 2: Extract metadata via LLM — run up to 5 papers concurrently
        _total = len(papers_raw)
        progress_cb(f"Analyzing {_total} papers with AI (parallel)...", 20)
        semaphore = asyncio.Semaphore(5)
        _done: list[int] = [0]

        async def _analyze_one(paper: dict) -> dict:
            async with semaphore:
                try:
                    metadata = await loop.run_in_executor(
                        None,
                        extract_paper_metadata,
                        paper["text"],
                        api_key,
                        model,
                        base_url,
                    )
                    result: dict = {
                        "paper_id": str(uuid.uuid4())[:8],
                        "filename": paper["filename"],
                        **metadata,
                    }
                except Exception as e:
                    progress_cb(f"Warning: Could not analyze {paper['filename']}: {e}", 20)
                    result = {
                        "paper_id": str(uuid.uuid4())[:8],
                        "filename": paper["filename"],
                        "title": paper["filename"].replace(".pdf", ""),
                        "domain": "Research",
                        "sub_domains": ["General Research"],
                        "idea": "Research paper content.",
                        "base_problem": "A research problem.",
                        "solution_pattern": "A research approach.",
                        "story": "Research contribution.",
                        "application": "Research applications.",
                    }
                _done[0] += 1
                pct = 20 + int((_done[0] / _total) * 35)
                progress_cb(f"Analyzed {_done[0]}/{_total} papers...", pct)
                return result

        structured_papers = list(
            await asyncio.gather(*[_analyze_one(paper) for paper in papers_raw])
        )

        # Step 3: Cluster papers into patterns
        progress_cb("Computing paper embeddings for clustering...", 57)
        clusters = await loop.run_in_executor(
            None, self._cluster_papers, structured_papers, embed_key, embed_url, embed_model
        )
        progress_cb("Papers clustered into research patterns!", 62)

        # Step 4: Generate pattern descriptions
        progress_cb("Generating pattern descriptions...", 65)
        from services.pdf_service import generate_pattern_description

        patterns = []
        for i, (cluster_idx, cluster_papers) in enumerate(clusters.items()):
            pct = 65 + int((i / len(clusters)) * 10)
            progress_cb(f"Synthesizing pattern {i+1}/{len(clusters)}...", pct)
            try:
                desc = await loop.run_in_executor(
                    None,
                    generate_pattern_description,
                    cluster_papers,
                    api_key,
                    model,
                    base_url,
                )
            except Exception:
                desc = {
                    "name": f"Research Pattern {i+1}",
                    "representative_ideas": [p.get("idea", "") for p in cluster_papers[:3]],
                    "common_problems": [],
                    "solution_approaches": [],
                    "story": "A collection of related research.",
                }
            patterns.append({
                "cluster_idx": cluster_idx,
                "papers": cluster_papers,
                "desc": desc,
            })

        # Step 5: Build node files
        progress_cb("Building knowledge graph nodes...", 76)
        await loop.run_in_executor(
            None, self._build_node_files, structured_papers, patterns
        )

        # Step 6: Build edges
        progress_cb("Building graph edges...", 82)
        await self._run_build_edges()

        # Step 7: Build patterns_structured.json
        progress_cb("Building pattern library...", 87)
        await loop.run_in_executor(None, self._build_patterns_structured, patterns)

        # Step 8: Build search indexes
        progress_cb("Building search indexes (this may take a few minutes)...", 91)
        await self._run_build_indexes(settings)

        progress_cb("Knowledge graph ready!", 100)

    def _compute_embeddings(
        self, texts: list[str], api_key: str, embed_url: str, embed_model: str
    ) -> np.ndarray:
        """Compute embeddings for a list of texts."""
        from openai import OpenAI

        # Use base_url from embed_url (strip /embeddings suffix)
        base = embed_url.rstrip("/")
        if base.endswith("/embeddings"):
            base = base[: -len("/embeddings")]

        client = OpenAI(api_key=api_key, base_url=base)

        all_embeddings = []
        batch_size = 20
        for i in range(0, len(texts), batch_size):
            batch = texts[i : i + batch_size]
            response = client.embeddings.create(model=embed_model, input=batch)
            for item in response.data:
                all_embeddings.append(item.embedding)

        return np.array(all_embeddings, dtype=np.float32)

    def _cluster_papers(
        self,
        papers: list[dict],
        embed_key: str,
        embed_url: str,
        embed_model: str,
    ) -> dict[int, list[dict]]:
        """Cluster papers using embeddings and k-means."""
        n = len(papers)
        texts = [
            f"{p.get('title', '')} {p.get('idea', '')} {p.get('domain', '')}"
            for p in papers
        ]

        # Determine number of clusters
        if n <= 2:
            k = 1
        elif n <= 5:
            k = 2
        elif n <= 10:
            k = max(2, n // 3)
        elif n <= 30:
            k = max(3, n // 5)
        else:
            k = max(5, n // 7)

        import logging as _logging
        _log = _logging.getLogger(__name__)
        try:
            embeddings = self._compute_embeddings(texts, embed_key, embed_url, embed_model)
            _log.info(
                f"[kg_builder] Embeddings computed: shape={embeddings.shape}, "
                f"dtype={embeddings.dtype}"
            )

            if k == 1:
                labels = [0] * n
            else:
                from sklearn.cluster import KMeans
                km = KMeans(n_clusters=k, random_state=42, n_init=10)
                labels = km.fit_predict(embeddings).tolist()
            _log.info(f"[kg_builder] ✅ K-means clustering done: k={k}, n={n}")
        except Exception as exc:
            # Fallback: round-robin assignment
            _log.warning(
                f"[kg_builder] ⚠️ Clustering failed, using round-robin fallback. "
                f"Error: {exc!r}"
            )
            labels = [i % max(1, k) for i in range(n)]

        clusters: dict[int, list[dict]] = {}
        for i, label in enumerate(labels):
            clusters.setdefault(label, []).append(papers[i])

        return clusters

    def _build_node_files(self, papers: list[dict], patterns: list[dict]) -> None:
        """Build nodes_paper.json, nodes_pattern.json, nodes_idea.json, nodes_domain.json."""
        self.output_dir.mkdir(parents=True, exist_ok=True)

        # Build paper_id → pattern_id mapping
        paper_to_pattern: dict[str, str] = {}
        paper_to_cluster: dict[str, int] = {}
        for p_info in patterns:
            cluster_idx = p_info["cluster_idx"]
            pattern_id = f"pattern_{cluster_idx}"
            for paper in p_info["papers"]:
                paper_to_pattern[paper["paper_id"]] = pattern_id
                paper_to_cluster[paper["paper_id"]] = cluster_idx

        # Collect unique domains and ideas
        domain_map: dict[str, str] = {}
        idea_map: dict[str, str] = {}
        domain_counter = 0
        idea_counter = 0

        nodes_paper = []
        for paper in papers:
            # Domain
            domain_name = paper.get("domain", "Research")
            if domain_name not in domain_map:
                domain_map[domain_name] = f"domain_{domain_counter}"
                domain_counter += 1
            domain_id = domain_map[domain_name]

            # Idea
            idea_text = paper.get("idea", "")
            if idea_text not in idea_map:
                idea_map[idea_text] = f"idea_{idea_counter}"
                idea_counter += 1
            idea_id = idea_map[idea_text]

            cluster_id = paper_to_cluster.get(paper["paper_id"], 0)
            pattern_id = paper_to_pattern.get(paper["paper_id"], "pattern_0")

            nodes_paper.append({
                "paper_id": paper["paper_id"],
                "title": paper.get("title", paper.get("filename", "Unknown")),
                "global_pattern_id": f"g{cluster_id}",
                "cluster_id": cluster_id,
                "cluster_prob": 0.9,
                "domain": domain_name,
                "sub_domains": paper.get("sub_domains", []),
                "idea": paper.get("idea", ""),
                "pattern_details": {
                    "base_problem": paper.get("base_problem", ""),
                    "solution_pattern": paper.get("solution_pattern", ""),
                    "story": paper.get("story", ""),
                    "application": paper.get("application", ""),
                },
                "pattern_id": pattern_id,
                "idea_id": idea_id,
                "domain_id": domain_id,
                "review_ids": [],
            })

        # Build nodes_pattern.json
        nodes_pattern = []
        for p_info in patterns:
            cluster_idx = p_info["cluster_idx"]
            desc = p_info["desc"]
            cluster_papers = p_info["papers"]

            # Get unique domains for this pattern
            pattern_domains = list(set(p.get("domain", "Research") for p in cluster_papers))
            pattern_sub_domains = []
            for p in cluster_papers:
                pattern_sub_domains.extend(p.get("sub_domains", []))
            pattern_sub_domains = list(set(pattern_sub_domains))[:8]

            paper_ids = [p["paper_id"] for p in cluster_papers]
            idea_ids_for_pattern = [
                idea_map.get(p.get("idea", ""), f"idea_{i}")
                for i, p in enumerate(cluster_papers)
            ]
            domain_ids = [
                domain_map.get(p.get("domain", "Research"), "domain_0")
                for p in cluster_papers
            ]

            nodes_pattern.append({
                "pattern_id": f"pattern_{cluster_idx}",
                "cluster_id": cluster_idx,
                "name": desc.get("name", f"Pattern {cluster_idx}"),
                "size": len(cluster_papers),
                "domain": pattern_domains[0] if pattern_domains else "Research",
                "sub_domains": pattern_sub_domains,
                "coherence": {
                    "centroid_mean": 0.7,
                    "centroid_p50": 0.7,
                    "pairwise_sample_mean": 0.5,
                    "pairwise_sample_p50": 0.5,
                },
                "summary": {
                    "representative_ideas": desc.get("representative_ideas", []),
                    "common_problems": desc.get("common_problems", []),
                    "solution_approaches": desc.get("solution_approaches", []),
                    "story": desc.get("story", []) if isinstance(desc.get("story"), list) else [desc.get("story", "")],
                },
                "exemplar_count": min(3, len(paper_ids)),
                "exemplar_paper_ids": paper_ids[:3],
                "llm_enhanced_summary": {
                    "representative_ideas": " ".join(desc.get("representative_ideas", [])[:2]),
                    "common_problems": " ".join(desc.get("common_problems", [])[:2]),
                    "solution_approaches": " ".join(desc.get("solution_approaches", [])[:2]),
                    "story": desc.get("story", "") if isinstance(desc.get("story"), str) else (desc.get("story", [""])[0] if desc.get("story") else ""),
                },
                "llm_enhanced": True,
                "paper_ids": paper_ids,
                "idea_ids": list(set(idea_ids_for_pattern)),
                "domain_ids": list(set(domain_ids)),
                "paper_count": len(cluster_papers),
                "avg_review_score": None,
                "score_q50": None,
                "score_q75": None,
            })

        # Build nodes_idea.json
        nodes_idea = []
        for idea_text, idea_id in idea_map.items():
            # Find papers with this idea
            source_papers = [p for p in papers if p.get("idea", "") == idea_text]
            first_paper = source_papers[0] if source_papers else {}
            pattern_ids = list(set(
                paper_to_pattern.get(p["paper_id"], "pattern_0") for p in source_papers
            ))
            nodes_idea.append({
                "idea_id": idea_id,
                "description": idea_text,
                "base_problem": first_paper.get("base_problem", ""),
                "solution_pattern": first_paper.get("solution_pattern", ""),
                "story": first_paper.get("story", ""),
                "application": first_paper.get("application", ""),
                "domain": first_paper.get("domain", "Research"),
                "sub_domains": first_paper.get("sub_domains", []),
                "source_paper_ids": [p["paper_id"] for p in source_papers],
                "pattern_ids": pattern_ids,
            })

        # Build nodes_domain.json
        nodes_domain = []
        for domain_name, domain_id in domain_map.items():
            domain_papers = [p for p in papers if p.get("domain", "") == domain_name]
            pattern_ids_for_domain = list(set(
                paper_to_pattern.get(p["paper_id"], "pattern_0") for p in domain_papers
            ))
            sub_domains = []
            for p in domain_papers:
                sub_domains.extend(p.get("sub_domains", []))

            nodes_domain.append({
                "domain_id": domain_id,
                "name": domain_name,
                "paper_ids": [p["paper_id"] for p in domain_papers],
                "pattern_ids": pattern_ids_for_domain,
                "sub_domains": list(set(sub_domains))[:10],
                "paper_count": len(domain_papers),
            })

        # Write files
        (self.output_dir / "nodes_paper.json").write_text(
            json.dumps(nodes_paper, ensure_ascii=False, indent=2), encoding="utf-8"
        )
        (self.output_dir / "nodes_pattern.json").write_text(
            json.dumps(nodes_pattern, ensure_ascii=False, indent=2), encoding="utf-8"
        )
        (self.output_dir / "nodes_idea.json").write_text(
            json.dumps(nodes_idea, ensure_ascii=False, indent=2), encoding="utf-8"
        )
        (self.output_dir / "nodes_domain.json").write_text(
            json.dumps(nodes_domain, ensure_ascii=False, indent=2), encoding="utf-8"
        )

        # Write empty nodes_review.json (required by build_edges.py)
        (self.output_dir / "nodes_review.json").write_text(
            json.dumps([], ensure_ascii=False), encoding="utf-8"
        )

    def _build_patterns_structured(self, patterns: list[dict]) -> None:
        """Build patterns_structured.json from clustered patterns."""
        patterns_structured = []
        for p_info in patterns:
            cluster_idx = p_info["cluster_idx"]
            desc = p_info["desc"]
            cluster_papers = p_info["papers"]

            skeleton_examples = []
            for paper in cluster_papers[:3]:
                skeleton_examples.append({
                    "paper_id": paper["paper_id"],
                    "title": paper.get("title", "Unknown"),
                    "problem_framing": paper.get("base_problem", ""),
                    "gap_pattern": f"The paper addresses the gap by {paper.get('solution_pattern', '').lower()}.",
                    "method_story": paper.get("solution_pattern", ""),
                    "experiments_story": f"Experiments validate the proposed approach for {paper.get('application', 'the target task')}.",
                })

            patterns_structured.append({
                "pattern_id": cluster_idx,
                "pattern_name": desc.get("name", f"Pattern {cluster_idx}"),
                "pattern_summary": desc.get("story", "") if isinstance(desc.get("story"), str) else " ".join(desc.get("story", [])[:2]),
                "writing_guide": f"Papers in this cluster focus on {desc.get('story', 'research problems')}.",
                "skeleton_examples": skeleton_examples,
                "common_tricks": [],
            })

        (self.output_dir / "patterns_structured.json").write_text(
            json.dumps(patterns_structured, ensure_ascii=False, indent=2), encoding="utf-8"
        )

    async def _run_build_edges(self) -> None:
        """Run build_edges.py to create graph edges and knowledge_graph_v2.gpickle."""
        build_edges_script = self.scripts_dir / "tools" / "build_edges.py"
        if not build_edges_script.exists():
            raise RuntimeError(f"build_edges.py not found at {build_edges_script}")

        env = {
            **os.environ,
            "KG_OUTPUT_DIR": str(self.output_dir),
            "PYTHONPATH": str(self.scripts_dir / "src"),
            "PYTHONUTF8": "1",
            "PYTHONIOENCODING": "utf-8",
        }

        # Use subprocess.run in executor — asyncio.create_subprocess_exec requires
        # ProactorEventLoop on Windows, which uvicorn with --reload doesn't guarantee.
        loop = asyncio.get_running_loop()
        result = await loop.run_in_executor(
            None,
            lambda: subprocess.run(
                [sys.executable, "-X", "utf8", str(build_edges_script)],
                cwd=str(self.scripts_dir),
                env=env,
                capture_output=True,
                text=True,
                encoding="utf-8",
                errors="replace",
            ),
        )
        if result.returncode != 0:
            output = (result.stdout or "") + (result.stderr or "")
            raise RuntimeError(f"build_edges.py failed:\n{output[-2000:]}")

    async def _run_build_indexes(self, settings: dict) -> None:
        """Build novelty and recall search indexes."""
        api_key = settings.get("llm_api_key", "")
        embed_key = settings.get("embedding_api_key") or api_key
        embed_url = settings.get("embedding_api_url", "https://api.openai.com/v1/embeddings")
        embed_model = settings.get("embedding_model", "text-embedding-3-large")

        base_env = {
            **os.environ,
            "KG_OUTPUT_DIR": str(self.output_dir),
            "LLM_API_KEY": api_key,
            "EMBEDDING_API_KEY": embed_key,
            "EMBEDDING_API_URL": embed_url,
            "EMBEDDING_MODEL": embed_model,
            "I2P_NOVELTY_INDEX_DIR": str(self.output_dir / "novelty_index"),
            "I2P_RECALL_INDEX_DIR": str(self.output_dir / "recall_index"),
        }

        src_dir = self.scripts_dir / ".." / "src"
        loop = asyncio.get_running_loop()

        for script_name in ["build_novelty_index.py", "build_recall_index.py"]:
            script = self.scripts_dir / "tools" / script_name
            if not script.exists():
                continue
            env = {
                **base_env,
                "PYTHONPATH": str(src_dir.resolve()),
                "PYTHONUTF8": "1",
                "PYTHONIOENCODING": "utf-8",
            }
            # Use subprocess.run in executor — asyncio.create_subprocess_exec requires
            # ProactorEventLoop on Windows, which uvicorn with --reload doesn't guarantee.
            result = await loop.run_in_executor(
                None,
                lambda s=script: subprocess.run(
                    [sys.executable, "-X", "utf8", str(s)],
                    cwd=str(self.scripts_dir),
                    env=env,
                    capture_output=True,
                    text=True,
                    encoding="utf-8",
                    errors="replace",
                ),
            )
            # Non-fatal if index build fails — pipeline can still run without pre-built indexes
            if result.returncode != 0:
                import logging as _logging
                _log_kg = _logging.getLogger(__name__)
                output = (result.stdout or "") + (result.stderr or "")
                _log_kg.warning(
                    f"[kg_builder] {script_name} failed (non-fatal):\n{output[-1000:]}"
                )
