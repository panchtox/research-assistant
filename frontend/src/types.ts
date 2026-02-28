export interface Workspace {
  id: string
  name: string
  description?: string
  builtin: boolean
  paper_count: number
  kg_paper_count: number
  pattern_count: number
  has_kg: boolean
}

export interface Paper {
  filename: string
  size: number
  title: string
  domain: string
  idea: string
}

export interface KGInfo {
  paper_count: number
  pattern_count: number
  has_kg: boolean
}

export interface ReviewScore {
  role: string
  score: number
  feedback: string
}

export interface FinalStory {
  title?: string
  abstract?: string
  problem?: string
  method?: string
  contributions?: string[]
  experiments?: string
  [key: string]: unknown
}

export interface AnalysisResult {
  run_id: string
  idea: string
  success: boolean
  final_story: FinalStory
  review_history: Array<{
    iteration: number
    avg_score: number
    scores?: Record<string, number>
    reviews?: ReviewScore[]
  }>
  iterations: number
  novelty_report?: {
    risk?: string
    max_similarity?: number
    similar_papers?: Array<{ title: string; similarity: number }>
  } | null
  verification_summary?: {
    collision_detected?: boolean
    max_similarity?: number
  }
  selected_patterns?: string[]
}

export interface ProgressEvent {
  type: 'progress' | 'log' | 'error' | 'result' | 'done'
  message?: string
  progress?: number
  data?: AnalysisResult
  log?: string
}

// ── Knowledge Graph visualization types ──────────────────────────────────────

export interface KGPaperNode {
  node_type: 'paper'
  id: string
  paper_id: string
  title: string
  cluster_id: number
  domain: string
  sub_domains: string[]
  idea: string
  pattern_id: string
  pattern_details?: Record<string, string>
}

export interface KGPatternNode {
  node_type: 'pattern'
  id: string
  pattern_id: string
  name: string
  size: number
  domain: string
  sub_domains: string[]
  paper_count: number
  summary?: {
    representative_ideas?: string[]
    common_problems?: string[]
    solution_approaches?: string[]
    story?: string | string[]
  }
}

export interface KGIdeaNode {
  node_type: 'idea'
  id: string
  idea_id: string
  description: string
  base_problem?: string
  solution_pattern?: string
  application?: string
  domain: string
}

export interface KGDomainNode {
  node_type: 'domain'
  id: string
  domain_id: string
  name: string
  paper_count: number
  sub_domains: string[]
}

export type KGNode = KGPaperNode | KGPatternNode | KGIdeaNode | KGDomainNode

export interface KGEdge {
  source: string
  target: string
  relation: string
  weight?: number
  quality?: number
  similarity?: number
}

export interface KGGraph {
  nodes: KGNode[]
  edges: KGEdge[]
}

// ── Screening types ───────────────────────────────────────────────────────────

export interface ScreeningCriteria {
  criteria_type: 'pico' | 'custom'
  population_inclusion?: string
  population_exclusion?: string
  intervention_inclusion?: string
  intervention_exclusion?: string
  comparison_inclusion?: string
  comparison_exclusion?: string
  outcome_criteria?: string
  custom_criteria?: string
}

export interface ScreeningPaper {
  filename: string
  file_hash: string
  screening_status: 'Include' | 'Exclude' | 'Maybe' | 'error'
  screening_reason: string
  title: string
  author: string
  year: string
  confidence: number
  flags: string[]
  extracted: Record<string, string> | null
  extraction_confidence?: number
}

export interface ScreeningSession {
  session_id: string
  workspace_id: string
  name: string
  criteria: ScreeningCriteria
  extract_fields: string[]
  papers: ScreeningPaper[]
  status: 'idle' | 'running' | 'done'
  created_at: string
  updated_at: string
}

export interface ScreeningSessionSummary {
  session_id: string
  name: string
  criteria_type: 'pico' | 'custom'
  paper_count: number
  included: number
  excluded: number
  maybe: number
  status: 'idle' | 'running' | 'done'
  created_at: string
}

export interface ScreeningEvent {
  type: 'progress' | 'paper_done' | 'error' | 'done' | 'heartbeat'
  message?: string
  progress?: number
  filename?: string
  status?: string
  confidence?: number
}

// ─────────────────────────────────────────────────────────────────────────────

export interface AppSettings {
  llm_provider: string
  llm_api_key: string
  llm_base_url: string
  llm_model: string
  embedding_api_url: string
  embedding_model: string
  embedding_api_key: string
}
