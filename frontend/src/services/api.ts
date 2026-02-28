import type { AnalysisResult, AppSettings, KGGraph, KGInfo, Paper, ProgressEvent, ScreeningCriteria, ScreeningEvent, ScreeningSession, ScreeningSessionSummary, Workspace } from '../types'

const BASE = '/api'

function qs(workspaceId: string): string {
  return `?workspace_id=${encodeURIComponent(workspaceId)}`
}

async function get<T>(path: string): Promise<T> {
  const res = await fetch(`${BASE}${path}`)
  if (!res.ok) {
    const err = await res.json().catch(() => ({ detail: res.statusText }))
    throw new Error(err.detail ?? 'Request failed')
  }
  return res.json()
}

async function post<T>(path: string, body?: unknown): Promise<T> {
  const res = await fetch(`${BASE}${path}`, {
    method: 'POST',
    headers: body ? { 'Content-Type': 'application/json' } : undefined,
    body: body ? JSON.stringify(body) : undefined,
  })
  if (!res.ok) {
    const err = await res.json().catch(() => ({ detail: res.statusText }))
    throw new Error(err.detail ?? 'Request failed')
  }
  return res.json()
}

async function put<T>(path: string, body: unknown): Promise<T> {
  const res = await fetch(`${BASE}${path}`, {
    method: 'PUT',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(body),
  })
  if (!res.ok) {
    const err = await res.json().catch(() => ({ detail: res.statusText }))
    throw new Error(err.detail ?? 'Request failed')
  }
  return res.json()
}

async function del<T>(path: string): Promise<T> {
  const res = await fetch(`${BASE}${path}`, { method: 'DELETE' })
  if (!res.ok) throw new Error(res.statusText)
  return res.json()
}

// Workspaces
export const workspacesApi = {
  list: (): Promise<Workspace[]> => get('/workspaces'),
  create: (name: string): Promise<{ id: string; name: string }> =>
    post('/workspaces', { name }),
  delete: (workspaceId: string): Promise<{ ok: boolean }> =>
    del(`/workspaces/${encodeURIComponent(workspaceId)}`),
}

// Papers
export const papersApi = {
  browseFolder: (): Promise<{ path: string | null; cancelled: boolean }> =>
    get('/papers/browse-folder'),
  upload: async (workspaceId: string, files: File[]): Promise<{ uploaded: Paper[]; errors: string[] }> => {
    const form = new FormData()
    files.forEach(f => form.append('files', f))
    const res = await fetch(`${BASE}/papers/upload${qs(workspaceId)}`, { method: 'POST', body: form })
    if (!res.ok) {
      const err = await res.json().catch(() => ({ detail: res.statusText }))
      throw new Error(err.detail ?? 'Upload failed')
    }
    return res.json()
  },
  list: (workspaceId: string): Promise<Paper[]> => get(`/papers${qs(workspaceId)}`),
  delete: (workspaceId: string, filename: string): Promise<void> =>
    del(`/papers/${encodeURIComponent(filename)}${qs(workspaceId)}`),
  ingestFolder: (
    workspaceId: string,
    folderPath: string,
    recursive: boolean,
  ): Promise<{ copied: Array<{ filename: string; size: number }>; skipped: string[]; errors: string[] }> =>
    post(`/papers/ingest-folder${qs(workspaceId)}`, { folder_path: folderPath, recursive }),
}

// KG
export const kgApi = {
  info: (workspaceId: string): Promise<KGInfo> => get(`/kg/info${qs(workspaceId)}`),
  graph: (workspaceId: string): Promise<KGGraph> => get(`/kg/graph${qs(workspaceId)}`),
  build: (workspaceId: string): Promise<{ job_id: string; paper_count: number }> =>
    post(`/kg/build${qs(workspaceId)}`),
  streamBuild: (workspaceId: string, jobId: string, onEvent: (e: ProgressEvent) => void): EventSource => {
    const es = new EventSource(`${BASE}/kg/build/${jobId}/stream${qs(workspaceId)}`)
    let completed = false
    es.addEventListener('progress', e => onEvent(JSON.parse(e.data)))
    es.addEventListener('error', () => {
      if (!completed && es.readyState === EventSource.CLOSED) {
        onEvent({ type: 'error', message: 'Connection error' })
      }
    })
    es.addEventListener('done', () => { completed = true; es.close(); onEvent({ type: 'done' }) })
    return es
  },
}

// Analysis
export const analysisApi = {
  run: (workspaceId: string, idea: string): Promise<{ run_id: string }> =>
    post(`/analysis/run${qs(workspaceId)}`, { idea }),
  getResult: (workspaceId: string, runId: string): Promise<AnalysisResult> =>
    get(`/analysis/${runId}/result${qs(workspaceId)}`),
  history: (workspaceId: string): Promise<Array<{ run_id: string; idea: string; success: boolean; title: string }>> =>
    get(`/analysis/history/list${qs(workspaceId)}`),
  stream: (workspaceId: string, runId: string, onEvent: (e: ProgressEvent) => void): EventSource => {
    const es = new EventSource(`${BASE}/analysis/${runId}/stream${qs(workspaceId)}`)
    let completed = false
    es.addEventListener('progress', e => onEvent(JSON.parse(e.data)))
    es.addEventListener('log', e => onEvent(JSON.parse(e.data)))
    es.addEventListener('error', (e) => {
      // Named SSE 'error' events from the pipeline carry a data payload (MessageEvent)
      // Browser-level connection errors have no data
      const data = (e as MessageEvent).data
      if (data) {
        try { onEvent(JSON.parse(data)) }
        catch { onEvent({ type: 'error', message: 'Pipeline error' }) }
      } else if (!completed && es.readyState === EventSource.CLOSED) {
        onEvent({ type: 'error', message: 'Connection error' })
      }
    })
    es.addEventListener('result', e => onEvent({ ...JSON.parse(e.data), type: 'result' }))
    es.addEventListener('done', () => { completed = true; es.close(); onEvent({ type: 'done' }) })
    return es
  },
}

// Settings
export const settingsApi = {
  get: (): Promise<AppSettings> => get('/settings'),
  save: (s: AppSettings): Promise<{ ok: boolean }> => put('/settings', s),
}

// Screening
export const screeningApi = {
  listSessions: (workspaceId: string): Promise<ScreeningSessionSummary[]> =>
    get(`/screening/sessions${qs(workspaceId)}`),

  createSession: (
    workspaceId: string,
    body: { name: string; criteria: ScreeningCriteria; extract_fields: string[] },
  ): Promise<ScreeningSession> =>
    post(`/screening/sessions${qs(workspaceId)}`, body),

  getSession: (workspaceId: string, sessionId: string): Promise<ScreeningSession> =>
    get(`/screening/sessions/${sessionId}${qs(workspaceId)}`),

  deleteSession: (workspaceId: string, sessionId: string): Promise<{ ok: boolean }> =>
    del(`/screening/sessions/${sessionId}${qs(workspaceId)}`),

  screen: async (
    workspaceId: string,
    sessionId: string,
    files: File[],
    runExtraction = false,
  ): Promise<{ session_id: string; paper_count: number }> => {
    const form = new FormData()
    files.forEach(f => form.append('files', f))
    const res = await fetch(
      `${BASE}/screening/sessions/${sessionId}/screen${qs(workspaceId)}&run_extraction=${runExtraction}`,
      { method: 'POST', body: form },
    )
    if (!res.ok) {
      const err = await res.json().catch(() => ({ detail: res.statusText }))
      throw new Error(err.detail ?? 'Screening failed')
    }
    return res.json()
  },

  streamSession: (
    workspaceId: string,
    sessionId: string,
    jobType: string,
    onEvent: (e: ScreeningEvent) => void,
  ): EventSource => {
    const es = new EventSource(
      `${BASE}/screening/sessions/${sessionId}/stream${qs(workspaceId)}&job_type=${jobType}`,
    )
    let completed = false
    es.addEventListener('progress', e => onEvent(JSON.parse((e as MessageEvent).data)))
    es.addEventListener('paper_done', e =>
      onEvent({ ...JSON.parse((e as MessageEvent).data), type: 'paper_done' }),
    )
    es.addEventListener('error', e => {
      const data = (e as MessageEvent).data
      if (data) {
        try { onEvent(JSON.parse(data)) }
        catch { onEvent({ type: 'error', message: 'Streaming error' }) }
      } else if (!completed && es.readyState === EventSource.CLOSED) {
        onEvent({ type: 'error', message: 'Connection error' })
      }
    })
    es.addEventListener('done', () => { completed = true; es.close(); onEvent({ type: 'done' }) })
    return es
  },

  extract: (
    workspaceId: string,
    sessionId: string,
  ): Promise<{ session_id: string; status: string }> =>
    post(`/screening/sessions/${sessionId}/extract${qs(workspaceId)}`),

  exportUrl: (workspaceId: string, sessionId: string, fmt = 'csv'): string =>
    `${BASE}/screening/sessions/${sessionId}/export${qs(workspaceId)}&fmt=${fmt}`,
}
