import { useEffect, useRef, useState } from 'react'
import {
  AlertCircle,
  BookOpen,
  CheckCircle2,
  ChevronDown,
  ChevronUp,
  Clock,
  Loader2,
  Play,
  Star,
  XCircle,
} from 'lucide-react'
import { analysisApi } from '../services/api'
import type { AnalysisResult, ProgressEvent, Workspace } from '../types'

interface Props {
  workspace: Workspace
}

export default function AnalyzeView({ workspace }: Props) {
  const [idea, setIdea] = useState('')
  const [running, setRunning] = useState(false)
  const [progress, setProgress] = useState(0)
  const [progressMsg, setProgressMsg] = useState('')
  const [logs, setLogs] = useState<string[]>([])
  const [result, setResult] = useState<AnalysisResult | null>(null)
  const [error, setError] = useState('')
  const [expandedSection, setExpandedSection] = useState<string | null>('abstract')
  const [history, setHistory] = useState<Array<{ run_id: string; idea: string; title: string; success: boolean }>>([])
  const [elapsed, setElapsed] = useState(0)
  const esRef = useRef<EventSource | null>(null)
  const logsEndRef = useRef<HTMLDivElement>(null)
  const progressRef = useRef<HTMLDivElement>(null)
  const startTimeRef = useRef<number>(0)
  const timerRef = useRef<ReturnType<typeof setInterval> | null>(null)

  useEffect(() => {
    analysisApi.history(workspace.id).then(setHistory).catch(() => {})
  }, [workspace.id])

  useEffect(() => {
    logsEndRef.current?.scrollIntoView({ behavior: 'smooth' })
  }, [logs])

  // Scroll progress card into view as soon as analysis starts
  useEffect(() => {
    if (running) {
      setTimeout(() => progressRef.current?.scrollIntoView({ behavior: 'smooth', block: 'nearest' }), 50)
    }
  }, [running])

  // Elapsed timer — starts when running becomes true, stops when false
  useEffect(() => {
    if (!running) {
      if (timerRef.current) { clearInterval(timerRef.current); timerRef.current = null }
      return
    }
    timerRef.current = setInterval(() => {
      setElapsed(Math.floor((Date.now() - startTimeRef.current) / 1000))
    }, 1000)
    return () => { if (timerRef.current) clearInterval(timerRef.current) }
  }, [running])

  const formatElapsed = (s: number) => {
    const m = Math.floor(s / 60)
    const sec = s % 60
    return `${m}:${sec.toString().padStart(2, '0')}`
  }

  const handleRun = async () => {
    if (!idea.trim() || running) return
    startTimeRef.current = Date.now()
    setElapsed(0)
    setRunning(true)
    setError('')
    setResult(null)
    setProgress(0)
    setProgressMsg('Starting...')
    setLogs([])

    try {
      const { run_id } = await analysisApi.run(workspace.id, idea)
      esRef.current?.close()
      esRef.current = analysisApi.stream(workspace.id, run_id, (ev: ProgressEvent) => {
        if (ev.type === 'progress') {
          setProgress(ev.progress ?? 0)
          setProgressMsg(ev.message ?? '')
        } else if (ev.type === 'log' && ev.message) {
          setLogs(l => [...l.slice(-100), ev.message!])
        } else if (ev.type === 'error') {
          setError(ev.message ?? 'Analysis failed')
          setRunning(false)
        } else if (ev.type === 'result' && ev.data) {
          setResult(ev.data)
        } else if (ev.type === 'done') {
          setRunning(false)
          analysisApi.history(workspace.id).then(setHistory).catch(() => {})
        }
      })
    } catch (e: unknown) {
      setError(e instanceof Error ? e.message : 'Failed to start analysis')
      setRunning(false)
    }
  }

  const loadHistoryResult = async (runId: string) => {
    try {
      const r = await analysisApi.getResult(workspace.id, runId)
      setResult(r)
      setIdea(r.idea)
    } catch {}
  }

  const story = result?.final_story ?? {}
  const reviews = result?.review_history ?? []
  const lastReview = reviews[reviews.length - 1]

  const toggle = (section: string) =>
    setExpandedSection(expandedSection === section ? null : section)

  return (
    <div className="h-full flex overflow-hidden">
      {/* Main panel */}
      <div className="flex-1 flex flex-col overflow-hidden">
        {/* Header */}
        <div className="px-8 py-5 border-b border-gray-800 bg-gray-900/50">
          <h2 className="text-xl font-bold text-white">Analyze Research Idea</h2>
          <p className="text-sm text-gray-400 mt-0.5">
            Workspace: <span className="text-indigo-400">{workspace.name}</span>
            {!workspace.has_kg && (
              <span className="ml-2 text-yellow-500">⚠ No KG — build one in Library first</span>
            )}
          </p>
        </div>

        {/* Fixed status/error banner — always visible, never hidden by scroll */}
        {(running || error) && (
          <div className={`flex items-center justify-between px-8 py-2.5 border-b ${
            error
              ? 'bg-red-950 border-red-700'
              : 'bg-indigo-950/80 border-indigo-800/60'
          }`}>
            {error ? (
              <>
                <span className="flex items-center gap-2 text-sm text-red-300 font-semibold">
                  <AlertCircle size={14} className="text-red-400 flex-shrink-0" />
                  <span className="truncate max-w-2xl">{error.split('\n')[0]}</span>
                </span>
                <button
                  onClick={() => setError('')}
                  className="ml-4 flex-shrink-0 text-xs text-red-500 hover:text-red-300 underline"
                >
                  Dismiss
                </button>
              </>
            ) : (
              <>
                <span className="flex items-center gap-2 text-xs text-indigo-300 font-medium">
                  <Loader2 size={12} className="animate-spin text-indigo-400" />
                  {progressMsg || 'Pipeline running…'}
                </span>
                <div className="flex items-center gap-4 text-xs text-gray-500">
                  <span className="flex items-center gap-1">
                    <Clock size={10} />
                    {formatElapsed(elapsed)}
                  </span>
                  <div className="w-24 h-1.5 bg-indigo-900 rounded-full overflow-hidden">
                    <div
                      className={`h-full bg-indigo-500 rounded-full transition-all duration-700 ${progress < 5 ? 'animate-pulse' : ''}`}
                      style={{ width: `${Math.max(progress, 4)}%` }}
                    />
                  </div>
                  <span className="font-mono">{progress}%</span>
                </div>
              </>
            )}
          </div>
        )}

        <div className="flex-1 overflow-y-auto px-8 py-6 space-y-6">
          {/* Idea Input */}
          <div className="bg-gray-900 border border-gray-800 rounded-xl p-5">
            <label className="block text-sm font-semibold text-gray-300 mb-2">
              Research Idea
            </label>
            <textarea
              value={idea}
              onChange={e => setIdea(e.target.value)}
              placeholder="Describe your research idea in detail. For example: 'A method for improving transformer efficiency in long-context tasks by using sparse attention with learned importance scores, applied to document summarization.'"
              className="w-full h-28 bg-gray-800 border border-gray-700 rounded-lg px-4 py-3 text-sm text-white placeholder-gray-600 focus:outline-none focus:border-indigo-500 resize-none"
            />
            <div className="mt-3 flex items-center justify-between">
              <p className="text-xs text-gray-600">
                The more specific you are, the better the generated paper narrative.
              </p>
              <button
                onClick={handleRun}
                disabled={!idea.trim() || running || !workspace.has_kg}
                className={`
                  flex items-center gap-2 px-5 py-2.5 rounded-lg text-sm font-semibold
                  transition-all duration-150
                  ${!idea.trim() || running || !workspace.has_kg
                    ? 'bg-gray-700 text-gray-500 cursor-not-allowed'
                    : 'bg-indigo-600 hover:bg-indigo-500 text-white shadow-lg shadow-indigo-900/40'}
                `}
              >
                {running ? <Loader2 size={15} className="animate-spin" /> : <Play size={15} />}
                {running ? 'Analyzing...' : 'Analyze'}
              </button>
            </div>
          </div>

          {/* Progress */}
          {running && (
            <div ref={progressRef} className="bg-gray-900 border border-indigo-900/60 rounded-xl p-5 ring-1 ring-indigo-800/20">
              {/* Header row */}
              <div className="flex items-center justify-between text-sm mb-3">
                <span className="text-indigo-300 flex items-center gap-2 font-medium">
                  <Loader2 size={14} className="animate-spin text-indigo-400 flex-shrink-0" />
                  {progressMsg || 'Initializing pipeline...'}
                </span>
                <div className="flex items-center gap-3 flex-shrink-0">
                  <span className="text-gray-500 text-xs flex items-center gap-1">
                    <Clock size={10} />
                    {formatElapsed(elapsed)}
                  </span>
                  <span className="text-gray-400 font-mono text-xs">{progress}%</span>
                </div>
              </div>
              {/* Progress bar — pulses when still initializing */}
              <div className="h-2 bg-gray-800 rounded-full overflow-hidden">
                <div
                  className={`h-full bg-indigo-500 rounded-full transition-all duration-700 ${progress < 5 ? 'animate-pulse' : ''}`}
                  style={{ width: `${Math.max(progress, 2)}%` }}
                />
              </div>
              {/* Log area — always visible while running */}
              <div className="mt-3 bg-gray-950 rounded-lg p-3 h-36 overflow-y-auto font-mono text-xs">
                {logs.length === 0 ? (
                  <span className="text-gray-700 italic">Waiting for pipeline output…</span>
                ) : (
                  logs.map((l, i) => <div key={i} className="text-gray-500 leading-relaxed">{l}</div>)
                )}
                <div ref={logsEndRef} />
              </div>
            </div>
          )}

          {/* Error */}
          {error && !running && (
            <div className="flex items-start gap-3 bg-red-900/20 border border-red-800/50 rounded-xl p-4 text-red-300 text-sm">
              <AlertCircle size={16} className="flex-shrink-0 mt-0.5" />
              <div>
                <p className="font-semibold">Analysis failed</p>
                <p className="mt-1 text-xs text-red-400">{error}</p>
              </div>
            </div>
          )}

          {/* Results */}
          {result && (
            <div className="space-y-4">
              {/* Success banner */}
              <div className={`flex items-center gap-3 rounded-xl p-4 ${
                result.success
                  ? 'bg-green-900/20 border border-green-800/50'
                  : 'bg-yellow-900/20 border border-yellow-800/50'
              }`}>
                {result.success
                  ? <CheckCircle2 size={18} className="text-green-400" />
                  : <AlertCircle size={18} className="text-yellow-400" />}
                <div>
                  <p className={`text-sm font-semibold ${result.success ? 'text-green-300' : 'text-yellow-300'}`}>
                    {result.success ? 'Paper narrative generated successfully' : 'Analysis completed with issues'}
                  </p>
                  <p className="text-xs text-gray-400 mt-0.5">
                    {result.iterations} iteration{result.iterations !== 1 ? 's' : ''} &nbsp;|&nbsp;
                    Final score: {lastReview?.avg_score?.toFixed(2) ?? 'N/A'}
                  </p>
                </div>
              </div>

              {/* Story title */}
              {story.title && (
                <div className="bg-gray-900 border border-gray-800 rounded-xl p-5">
                  <h3 className="text-lg font-bold text-white">{story.title}</h3>
                </div>
              )}

              {/* Sections */}
              {[
                { key: 'abstract',  label: 'Abstract',          content: story.abstract },
                { key: 'problem',   label: 'Problem Statement', content: story.problem_framing ?? story.problem },
                { key: 'gap',       label: 'Research Gap',      content: story.gap_pattern },
                { key: 'solution',  label: 'Proposed Solution', content: story.solution },
                { key: 'method',    label: 'Method',            content: story.method_skeleton ?? story.method },
                {
                  key: 'contributions',
                  label: 'Contributions',
                  content: (() => {
                    const c = story.innovation_claims ?? story.contributions
                    return Array.isArray(c) ? c.join('\n') : c
                  })(),
                },
                { key: 'experiments', label: 'Experiments', content: story.experiments_plan ?? story.experiments },
              ].filter(s => s.content).map(({ key, label, content }) => (
                <div key={key} className="bg-gray-900 border border-gray-800 rounded-xl overflow-hidden">
                  <button
                    onClick={() => toggle(key)}
                    className="w-full flex items-center justify-between px-5 py-3.5 hover:bg-gray-800/50"
                  >
                    <span className="text-sm font-semibold text-gray-200">{label}</span>
                    {expandedSection === key
                      ? <ChevronUp size={15} className="text-gray-400" />
                      : <ChevronDown size={15} className="text-gray-400" />}
                  </button>
                  {expandedSection === key && (
                    <div className="px-5 pb-5">
                      <div className="text-sm text-gray-300 leading-relaxed whitespace-pre-wrap border-t border-gray-800 pt-4">
                        {content as string}
                      </div>
                    </div>
                  )}
                </div>
              ))}

              {/* Review Scores */}
              {reviews.length > 0 && (
                <div className="bg-gray-900 border border-gray-800 rounded-xl overflow-hidden">
                  <button
                    onClick={() => toggle('reviews')}
                    className="w-full flex items-center justify-between px-5 py-3.5 hover:bg-gray-800/50"
                  >
                    <span className="text-sm font-semibold text-gray-200 flex items-center gap-2">
                      <Star size={14} className="text-yellow-400" />
                      Review Scores
                    </span>
                    {expandedSection === 'reviews'
                      ? <ChevronUp size={15} className="text-gray-400" />
                      : <ChevronDown size={15} className="text-gray-400" />}
                  </button>
                  {expandedSection === 'reviews' && (
                    <div className="px-5 pb-5 border-t border-gray-800 pt-4">
                      <div className="space-y-3">
                        {reviews.slice(-3).map((rev, i) => (
                          <div key={i} className="flex items-center gap-3">
                            <span className="text-xs text-gray-500 w-20">
                              Iteration {rev.iteration ?? i + 1}
                            </span>
                            <div className="flex-1 h-2 bg-gray-800 rounded-full overflow-hidden">
                              <div
                                className={`h-full rounded-full transition-all ${
                                  rev.avg_score >= 7 ? 'bg-green-500' :
                                  rev.avg_score >= 5 ? 'bg-yellow-500' : 'bg-red-500'
                                }`}
                                style={{ width: `${(rev.avg_score / 10) * 100}%` }}
                              />
                            </div>
                            <span className={`text-xs font-mono w-8 text-right ${
                              rev.avg_score >= 7 ? 'text-green-400' :
                              rev.avg_score >= 5 ? 'text-yellow-400' : 'text-red-400'
                            }`}>
                              {rev.avg_score?.toFixed(1)}
                            </span>
                          </div>
                        ))}
                      </div>
                    </div>
                  )}
                </div>
              )}

              {/* Novelty */}
              {result.novelty_report && (
                <div className="bg-gray-900 border border-gray-800 rounded-xl overflow-hidden">
                  <button
                    onClick={() => toggle('novelty')}
                    className="w-full flex items-center justify-between px-5 py-3.5 hover:bg-gray-800/50"
                  >
                    <span className="text-sm font-semibold text-gray-200 flex items-center gap-2">
                      <BookOpen size={14} className="text-blue-400" />
                      Novelty Check
                    </span>
                    {expandedSection === 'novelty'
                      ? <ChevronUp size={15} className="text-gray-400" />
                      : <ChevronDown size={15} className="text-gray-400" />}
                  </button>
                  {expandedSection === 'novelty' && (
                    <div className="px-5 pb-5 border-t border-gray-800 pt-4 space-y-2">
                      <div className="flex items-center gap-2">
                        <span className="text-xs text-gray-500">Risk level:</span>
                        <span className={`text-xs font-semibold px-2 py-0.5 rounded ${
                          result.novelty_report.risk === 'high'
                            ? 'bg-red-900/40 text-red-400'
                            : result.novelty_report.risk === 'medium'
                            ? 'bg-yellow-900/40 text-yellow-400'
                            : 'bg-green-900/40 text-green-400'
                        }`}>
                          {result.novelty_report.risk ?? 'low'}
                        </span>
                      </div>
                      {result.novelty_report.max_similarity != null && (
                        <p className="text-xs text-gray-500">
                          Max similarity: {(result.novelty_report.max_similarity * 100).toFixed(1)}%
                        </p>
                      )}
                    </div>
                  )}
                </div>
              )}
            </div>
          )}
        </div>
      </div>

      {/* History sidebar */}
      {history.length > 0 && (
        <div className="w-64 border-l border-gray-800 bg-gray-900/30 overflow-y-auto">
          <div className="px-4 py-4 border-b border-gray-800">
            <h3 className="text-sm font-semibold text-gray-400">Recent Analyses</h3>
          </div>
          <div className="py-2">
            {history.map(h => (
              <button
                key={h.run_id}
                onClick={() => loadHistoryResult(h.run_id)}
                className="w-full text-left px-4 py-3 hover:bg-gray-800/50 border-b border-gray-800/50"
              >
                <div className="flex items-center gap-1.5 mb-1">
                  {h.success
                    ? <CheckCircle2 size={11} className="text-green-400 flex-shrink-0" />
                    : <XCircle size={11} className="text-red-400 flex-shrink-0" />}
                  <span className="text-xs font-medium text-gray-300 truncate">
                    {h.title || 'Untitled'}
                  </span>
                </div>
                <p className="text-xs text-gray-600 line-clamp-2 pl-4">{h.idea}</p>
              </button>
            ))}
          </div>
        </div>
      )}
    </div>
  )
}
