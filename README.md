# Research Assistant

Web app built on top of [Idea2Paper](https://github.com/AgentAlphaAGI/Idea2Paper).
Upload PDF research papers, build a domain-specific knowledge graph, visualize it, and analyze any research idea to generate a structured paper narrative.

## Features

- **Multi-workspace support** — Manage multiple independent research corpora (each with its own PDFs, KG, and analysis history)
- **Knowledge Graph builder** — Embedding-based clustering + LLM synthesis
- **KG visualization** — Interactive D3 force-directed graph (filter by node type, zoom/pan, node detail panel)
- **Idea analysis** — Runs the Idea2Paper pipeline; streams progress in real time
- **Novelty check** — Similarity check against your corpus before committing to an idea
- **Review scoring** — Bayesian pairwise comparison against anchor papers

## Quick Start

### Prerequisites
- Python 3.10+
- Node.js 18+ (for frontend build)
- The [Idea2Paper](https://github.com/AgentAlphaAGI/Idea2Paper) repo cloned alongside this one

### 1. Install backend dependencies
```bash
cd backend
pip install -r requirements.txt
```

### 2. Build the frontend
```bash
cd frontend
npm install
npm run build
```

### 3. Start the server
```bash
cd backend
python main.py
```
Or double-click `start.bat` on Windows.

The app is available at **http://localhost:8000**

### 4. Configure API Keys (Settings tab)
- **LLM**: provider, API key, model (OpenAI, Anthropic, Gemini, or any OpenAI-compatible API)
- **Embeddings**: API URL, model, API key

### 5. Create a Workspace (sidebar)
Click **+** in the sidebar, give it a name, and you're ready.

### 6. Upload Papers (Library tab)
- Drag & drop PDFs or use the folder browser
- Click **Build Knowledge Graph**

### 7. Explore the Graph (Graph tab)
- Force-directed visualization of papers, patterns, ideas, and domains
- Click any node for details

### 8. Analyze (Analyze tab)
- Enter a research idea
- Click **Analyze** — watch the pipeline run in real time
- Get: title · abstract · problem · gap · solution · method · contributions · experiments

## Architecture

```
research-app/
├── backend/                    FastAPI server (port 8000)
│   ├── main.py
│   ├── config.py               Paths + workspace helpers
│   ├── routers/
│   │   ├── workspaces.py       CRUD workspaces
│   │   ├── papers.py           PDF upload / list / delete
│   │   ├── kg.py               KG build, status, graph data
│   │   ├── analysis.py         Run pipeline + SSE stream
│   │   └── settings.py         API key persistence
│   └── services/
│       ├── pdf_service.py      PDF text extraction + LLM metadata
│       ├── kg_builder.py       KG construction pipeline
│       └── pipeline_service.py Idea2Story runner + workspace activation
│
├── frontend/                   React + TypeScript + Vite + Tailwind
│   └── src/
│       ├── components/
│       │   ├── WorkspaceSelector.tsx
│       │   ├── PaperLibrary.tsx
│       │   ├── AnalyzeView.tsx
│       │   ├── KGView.tsx      D3 force-directed graph
│       │   └── SettingsView.tsx
│       ├── services/api.ts
│       └── types.ts
│
└── storage/
    └── workspaces/
        └── {workspace_id}/
            ├── workspace.json
            ├── uploads/        PDFs
            ├── kg_output/      Built KG (nodes, edges, indexes)
            └── results/        Analysis run JSONs
```

## How the KG Builder Works

1. **Extract text** from PDFs via pdfplumber
2. **LLM metadata** per paper: title, domain, idea, problem, method
3. **Embedding-based clustering** (k-means) → groups similar papers into patterns
4. **LLM pattern synthesis** → pattern name + description per cluster
5. **Build node files** (nodes_paper, nodes_pattern, nodes_idea, nodes_domain)
6. **Build edges** — runs Idea2Paper's `build_edges.py`
7. **Build search indexes** — novelty (FAISS) and recall indexes

## Workspace Activation

Before running analysis, the active workspace's `kg_output/` is copied into the Idea2Paper pipeline's `output/` directory. This ensures the pipeline always operates on the correct corpus.
