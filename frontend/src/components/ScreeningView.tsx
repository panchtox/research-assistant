import { useCallback, useEffect, useRef, useState } from 'react'
import {
  AlertCircle,
  CheckCircle,
  ChevronDown,
  ChevronRight,
  ClipboardList,
  Download,
  FileSearch,
  FileText,
  Loader2,
  Plus,
  Trash2,
  Upload,
  XCircle,
} from 'lucide-react'
import { screeningApi } from '../services/api'
import type {
  ScreeningCriteria,
  ScreeningEvent,
  ScreeningPaper,
  ScreeningSession,
  ScreeningSessionSummary,
  Workspace,
} from '../types'

interface Props {
  workspace: Workspace
}

// ── Helpers ───────────────────────────────────────────────────────────────────

const DEFAULT_EXTRACT_FIELDS = [
  'Study Design',
  'Sample Size',
  'Population',
  'Intervention',
  'Comparison',
  'Primary Outcome',
  'Conclusion',
]

type PicoState = {
  population_inclusion: string
  population_exclusion: string
  intervention_inclusion: string
  intervention_exclusion: string
  comparison_inclusion: string
  comparison_exclusion: string
  outcome_criteria: string
}

const EMPTY_PICO: PicoState = {
  population_inclusion: '',
  population_exclusion: '',
  intervention_inclusion: '',
  intervention_exclusion: '',
  comparison_inclusion: '',
  comparison_exclusion: '',
  outcome_criteria: '',
}

// ── Sub-components ────────────────────────────────────────────────────────────

function StatusBadge({ status }: { status: string }) {
  const map: Record<string, string> = {
    Include: 'bg-green-900/40 text-green-400 border-green-800/60',
    Exclude: 'bg-red-900/40 text-red-400 border-red-800/60',
    Maybe: 'bg-yellow-900/40 text-yellow-400 border-yellow-800/60',
    error: 'bg-gray-800 text-gray-500 border-gray-700',
  }
  const labels: Record<string, string> = {
    Include: '✓ Include',
    Exclude: '✗ Exclude',
    Maybe: '? Maybe',
    error: '⚠ Error',
  }
  return (
    <span className={`px-2 py-0.5 rounded-full text-xs font-semibold border ${map[status] ?? 'bg-gray-800 text-gray-500 border-gray-700'}`}>
      {labels[status] ?? status}
    </span>
  )
}

function ConfidenceBar({ value }: { value: number }) {
  const pct = Math.round(value * 100)
  const color = value >= 0.8 ? 'bg-green-500' : value >= 0.5 ? 'bg-yellow-500' : 'bg-red-500'
  return (
    <div className="flex items-center gap-1.5">
      <div className="w-14 h-1.5 bg-gray-700 rounded-full overflow-hidden">
        <div className={`h-full ${color} rounded-full transition-all`} style={{ width: `${pct}%` }} />
      </div>
      <span className="text-xs text-gray-400 tabular-nums">{pct}%</span>
    </div>
  )
}

// ── Create-session form ───────────────────────────────────────────────────────

interface CreateFormProps {
  onCreated: (session: ScreeningSession) => void
  onCancel: () => void
  workspaceId: string
}

function CreateSessionForm({ onCreated, onCancel, workspaceId }: CreateFormProps) {
  const [name, setName] = useState('')
  const [criteriaType, setCriteriaType] = useState<'pico' | 'custom'>('pico')
  const [pico, setPico] = useState<PicoState>({ ...EMPTY_PICO })
  const [customText, setCustomText] = useState('')
  const [fieldsText, setFieldsText] = useState(DEFAULT_EXTRACT_FIELDS.join('\n'))
  const [creating, setCreating] = useState(false)
  const [error, setError] = useState('')

  const handleCreate = async () => {
    if (!name.trim()) { setError('Session name is required'); return }
    setCreating(true)
    setError('')
    try {
      const criteria: ScreeningCriteria =
        criteriaType === 'custom'
          ? { criteria_type: 'custom', custom_criteria: customText }
          : { criteria_type: 'pico', ...pico }

      const extract_fields = fieldsText
        .split('\n')
        .map(f => f.trim())
        .filter(Boolean)

      const session = await screeningApi.createSession(workspaceId, { name: name.trim(), criteria, extract_fields })
      onCreated(session)
    } catch (e: unknown) {
      setError(e instanceof Error ? e.message : 'Create failed')
    } finally {
      setCreating(false)
    }
  }

  const picoFields: Array<{ key: keyof PicoState; label: string; isExclusion?: boolean }> = [
    { key: 'population_inclusion',     label: 'Population — Inclusion' },
    { key: 'population_exclusion',     label: 'Population — Exclusion', isExclusion: true },
    { key: 'intervention_inclusion',   label: 'Intervention — Inclusion' },
    { key: 'intervention_exclusion',   label: 'Intervention — Exclusion', isExclusion: true },
    { key: 'comparison_inclusion',     label: 'Comparison — Inclusion' },
    { key: 'comparison_exclusion',     label: 'Comparison — Exclusion', isExclusion: true },
    { key: 'outcome_criteria',         label: 'Outcomes' },
  ]

  return (
    <div className="p-6 space-y-5 max-w-2xl">
      <div>
        <h3 className="text-base font-semibold text-white mb-1">New Screening Session</h3>
        <p className="text-xs text-gray-500">Define your inclusion/exclusion criteria and the fields to extract from included papers.</p>
      </div>

      {/* Name */}
      <div>
        <label className="block text-xs font-medium text-gray-400 mb-1.5">Session name *</label>
        <input
          type="text"
          value={name}
          onChange={e => setName(e.target.value)}
          placeholder="e.g. Drug Safety Systematic Review 2024"
          className="w-full bg-gray-800 border border-gray-700 rounded-lg px-3 py-2 text-sm text-white placeholder-gray-600 focus:outline-none focus:border-indigo-500"
        />
      </div>

      {/* Criteria type */}
      <div>
        <label className="block text-xs font-medium text-gray-400 mb-2">Criteria type</label>
        <div className="flex gap-2">
          {(['pico', 'custom'] as const).map(t => (
            <button
              key={t}
              onClick={() => setCriteriaType(t)}
              className={`px-4 py-1.5 rounded-lg text-xs font-medium transition-colors ${
                criteriaType === t
                  ? 'bg-indigo-600 text-white'
                  : 'bg-gray-800 text-gray-400 hover:text-white'
              }`}
            >
              {t === 'pico' ? 'PICO' : 'Custom text'}
            </button>
          ))}
        </div>
      </div>

      {/* PICO fields */}
      {criteriaType === 'pico' && (
        <div className="space-y-2.5">
          {picoFields.map(({ key, label, isExclusion }) => (
            <div key={key}>
              <label className="block text-xs text-gray-500 mb-1">
                {label}
                {isExclusion && <span className="text-red-400 ml-1">(exclusion)</span>}
              </label>
              <input
                type="text"
                value={pico[key]}
                onChange={e => setPico(prev => ({ ...prev, [key]: e.target.value }))}
                placeholder="comma-separated terms or free text"
                className="w-full bg-gray-800 border border-gray-700 rounded-lg px-3 py-1.5 text-sm text-white placeholder-gray-600 focus:outline-none focus:border-indigo-500"
              />
            </div>
          ))}
        </div>
      )}

      {/* Custom criteria */}
      {criteriaType === 'custom' && (
        <div>
          <label className="block text-xs text-gray-500 mb-1">Inclusion/exclusion criteria (free text)</label>
          <textarea
            value={customText}
            onChange={e => setCustomText(e.target.value)}
            rows={6}
            placeholder="Describe your inclusion and exclusion criteria in plain language..."
            className="w-full bg-gray-800 border border-gray-700 rounded-lg px-3 py-2 text-sm text-white placeholder-gray-600 focus:outline-none focus:border-indigo-500 resize-none font-mono"
          />
        </div>
      )}

      {/* Extraction fields */}
      <div>
        <label className="block text-xs font-medium text-gray-400 mb-1">
          Data extraction fields <span className="text-gray-600 font-normal">(one per line — applied to included papers)</span>
        </label>
        <textarea
          value={fieldsText}
          onChange={e => setFieldsText(e.target.value)}
          rows={6}
          className="w-full bg-gray-800 border border-gray-700 rounded-lg px-3 py-2 text-sm text-white placeholder-gray-600 focus:outline-none focus:border-indigo-500 resize-none font-mono"
        />
      </div>

      {error && (
        <p className="text-xs text-red-400 flex items-center gap-1.5">
          <AlertCircle size={12} /> {error}
        </p>
      )}

      <div className="flex gap-2">
        <button
          onClick={handleCreate}
          disabled={creating || !name.trim()}
          className={`flex items-center gap-2 px-5 py-2 rounded-lg text-sm font-semibold transition-all ${
            creating || !name.trim()
              ? 'bg-gray-700 text-gray-500 cursor-not-allowed'
              : 'bg-indigo-600 hover:bg-indigo-500 text-white'
          }`}
        >
          {creating ? <Loader2 size={14} className="animate-spin" /> : <Plus size={14} />}
          Create Session
        </button>
        <button
          onClick={onCancel}
          className="px-4 py-2 rounded-lg text-sm text-gray-400 hover:text-white hover:bg-gray-800"
        >
          Cancel
        </button>
      </div>
    </div>
  )
}

// ── Screen tab ────────────────────────────────────────────────────────────────

interface ScreenTabProps {
  session: ScreeningSession
  screenFiles: File[]
  isDragging: boolean
  setIsDragging: (v: boolean) => void
  fileInputRef: React.RefObject<HTMLInputElement>
  onFilesChange: (files: FileList | File[]) => void
  isScreening: boolean
  progress: number
  progressMsg: string
  screenError: string
  onStart: () => void
  onClearFiles: () => void
}

function ScreenTab({
  session, screenFiles, isDragging, setIsDragging,
  fileInputRef, onFilesChange, isScreening,
  progress, progressMsg, screenError, onStart, onClearFiles,
}: ScreenTabProps) {
  const criteriaLabel = session.criteria.criteria_type === 'pico' ? 'PICO' : 'Custom'

  return (
    <div className="space-y-5">
      {/* Criteria summary */}
      <div className="bg-gray-800/50 border border-gray-700 rounded-xl p-4">
        <div className="flex items-center gap-2 mb-2">
          <ClipboardList size={14} className="text-indigo-400" />
          <span className="text-xs font-semibold text-gray-300">{criteriaLabel} Criteria</span>
        </div>
        {session.criteria.criteria_type === 'pico' ? (
          <div className="space-y-1 text-xs">
            {[
              ['Population', session.criteria.population_inclusion, session.criteria.population_exclusion],
              ['Intervention', session.criteria.intervention_inclusion, session.criteria.intervention_exclusion],
              ['Comparison', session.criteria.comparison_inclusion, session.criteria.comparison_exclusion],
            ].map(([label, inc, exc]) => (inc || exc) && (
              <div key={label as string} className="flex gap-2">
                <span className="text-gray-500 w-20 flex-shrink-0">{label as string}</span>
                {inc && <span className="text-green-400">+ {inc as string}</span>}
                {inc && exc && <span className="text-gray-600">|</span>}
                {exc && <span className="text-red-400">− {exc as string}</span>}
              </div>
            ))}
            {session.criteria.outcome_criteria && (
              <div className="flex gap-2">
                <span className="text-gray-500 w-20 flex-shrink-0">Outcomes</span>
                <span className="text-gray-300">{session.criteria.outcome_criteria}</span>
              </div>
            )}
          </div>
        ) : (
          <p className="text-xs text-gray-400 whitespace-pre-wrap line-clamp-4">
            {session.criteria.custom_criteria}
          </p>
        )}
      </div>

      {/* Upload zone */}
      <div>
        <div
          onDragOver={e => { e.preventDefault(); setIsDragging(true) }}
          onDragLeave={() => setIsDragging(false)}
          onDrop={e => { e.preventDefault(); setIsDragging(false); onFilesChange(e.dataTransfer.files) }}
          onClick={() => fileInputRef.current?.click()}
          className={`border-2 border-dashed rounded-xl p-8 text-center cursor-pointer transition-all ${
            isDragging
              ? 'border-indigo-500 bg-indigo-900/10'
              : 'border-gray-700 hover:border-gray-500 hover:bg-gray-900/30'
          }`}
        >
          <input
            ref={fileInputRef}
            type="file"
            accept=".pdf"
            multiple
            className="hidden"
            onChange={e => e.target.files && onFilesChange(e.target.files)}
          />
          <Upload size={28} className="mx-auto text-gray-500 mb-2" />
          <p className="text-sm text-gray-400">Drag & drop PDFs to screen, or click to browse</p>
          <p className="text-xs text-gray-600 mt-1">Up to 20 PDFs per session</p>
        </div>
      </div>

      {/* Selected files list */}
      {screenFiles.length > 0 && (
        <div className="space-y-1.5">
          <div className="flex items-center justify-between">
            <p className="text-xs text-gray-400">{screenFiles.length} PDF{screenFiles.length > 1 ? 's' : ''} ready</p>
            <button onClick={onClearFiles} className="text-xs text-gray-600 hover:text-gray-300">Clear</button>
          </div>
          <div className="max-h-36 overflow-y-auto space-y-1">
            {screenFiles.map(f => (
              <div key={f.name} className="flex items-center gap-2 px-3 py-1.5 bg-gray-800/50 rounded-lg">
                <FileText size={12} className="text-indigo-400 flex-shrink-0" />
                <span className="text-xs text-gray-300 truncate flex-1">{f.name}</span>
                <span className="text-xs text-gray-600">{(f.size / 1024).toFixed(0)} KB</span>
              </div>
            ))}
          </div>
        </div>
      )}

      {/* Start button */}
      <button
        onClick={onStart}
        disabled={isScreening || screenFiles.length === 0}
        className={`w-full py-2.5 rounded-lg text-sm font-semibold flex items-center justify-center gap-2 transition-all ${
          isScreening || screenFiles.length === 0
            ? 'bg-gray-700 text-gray-500 cursor-not-allowed'
            : 'bg-indigo-600 hover:bg-indigo-500 text-white'
        }`}
      >
        {isScreening
          ? <><Loader2 size={15} className="animate-spin" /> Screening…</>
          : <><FileSearch size={15} /> Start Screening ({screenFiles.length} PDFs)</>
        }
      </button>

      {/* Progress */}
      {isScreening && (
        <div className="space-y-1.5">
          <div className="flex items-center justify-between text-xs">
            <span className="text-gray-300">{progressMsg}</span>
            <span className="text-gray-500">{progress}%</span>
          </div>
          <div className="h-1.5 bg-gray-800 rounded-full overflow-hidden">
            <div
              className="h-full bg-indigo-500 rounded-full transition-all duration-500"
              style={{ width: `${progress}%` }}
            />
          </div>
        </div>
      )}

      {screenError && (
        <div className="flex items-start gap-2 text-red-400 text-xs bg-red-900/20 rounded-lg p-3 border border-red-800/50">
          <AlertCircle size={14} className="mt-0.5 flex-shrink-0" />
          {screenError}
        </div>
      )}
    </div>
  )
}

// ── Results tab ───────────────────────────────────────────────────────────────

interface ResultsTabProps {
  papers: ScreeningPaper[]
  allPapers: ScreeningPaper[]
  stats: { include: number; exclude: number; maybe: number }
  filter: 'all' | 'Include' | 'Exclude' | 'Maybe'
  setFilter: (v: 'all' | 'Include' | 'Exclude' | 'Maybe') => void
  expandedRow: string | null
  setExpandedRow: (v: string | null) => void
}

function ResultsTab({ papers, allPapers, stats, filter, setFilter, expandedRow, setExpandedRow }: ResultsTabProps) {
  if (allPapers.length === 0) {
    return (
      <div className="text-center py-16 text-gray-600">
        <FileText size={40} className="mx-auto mb-3 opacity-30" />
        <p className="text-sm">No papers screened yet</p>
        <p className="text-xs mt-1">Upload PDFs in the Screen tab to get started</p>
      </div>
    )
  }

  return (
    <div className="space-y-4">
      {/* Stats */}
      <div className="grid grid-cols-3 gap-3">
        {[
          { label: 'Include', count: stats.include, color: 'text-green-400', icon: CheckCircle, bg: 'bg-green-900/20 border-green-800/40' },
          { label: 'Exclude', count: stats.exclude, color: 'text-red-400', icon: XCircle, bg: 'bg-red-900/20 border-red-800/40' },
          { label: 'Maybe', count: stats.maybe, color: 'text-yellow-400', icon: AlertCircle, bg: 'bg-yellow-900/20 border-yellow-800/40' },
        ].map(({ label, count, color, icon: Icon, bg }) => (
          <div key={label} className={`rounded-xl border p-3 ${bg}`}>
            <div className="flex items-center gap-2">
              <Icon size={16} className={color} />
              <span className={`text-xl font-bold ${color}`}>{count}</span>
            </div>
            <p className="text-xs text-gray-500 mt-1">{label}</p>
          </div>
        ))}
      </div>

      {/* Filter */}
      <div className="flex gap-1">
        {(['all', 'Include', 'Exclude', 'Maybe'] as const).map(f => (
          <button
            key={f}
            onClick={() => setFilter(f)}
            className={`px-3 py-1 rounded-lg text-xs font-medium transition-colors ${
              filter === f
                ? 'bg-indigo-600 text-white'
                : 'bg-gray-800 text-gray-400 hover:text-white'
            }`}
          >
            {f === 'all' ? `All (${allPapers.length})` : f}
          </button>
        ))}
      </div>

      {/* Table */}
      <div className="border border-gray-800 rounded-xl overflow-hidden">
        <table className="w-full text-xs">
          <thead>
            <tr className="bg-gray-800/70 text-gray-400 text-left">
              <th className="px-3 py-2.5 font-medium w-6"></th>
              <th className="px-3 py-2.5 font-medium">Title / File</th>
              <th className="px-3 py-2.5 font-medium w-28">Author</th>
              <th className="px-3 py-2.5 font-medium w-16">Year</th>
              <th className="px-3 py-2.5 font-medium w-24">Status</th>
              <th className="px-3 py-2.5 font-medium w-24">Confidence</th>
            </tr>
          </thead>
          <tbody className="divide-y divide-gray-800/50">
            {papers.map(p => (
              <>
                <tr
                  key={p.filename}
                  className="hover:bg-gray-800/30 cursor-pointer transition-colors"
                  onClick={() => setExpandedRow(expandedRow === p.filename ? null : p.filename)}
                >
                  <td className="px-3 py-2.5 text-gray-600">
                    {expandedRow === p.filename
                      ? <ChevronDown size={12} />
                      : <ChevronRight size={12} />
                    }
                  </td>
                  <td className="px-3 py-2.5">
                    <p className="text-white font-medium line-clamp-1">{p.title !== 'Unknown' ? p.title : p.filename}</p>
                    {p.title !== 'Unknown' && <p className="text-gray-600 mt-0.5 truncate">{p.filename}</p>}
                  </td>
                  <td className="px-3 py-2.5 text-gray-400 truncate">{p.author}</td>
                  <td className="px-3 py-2.5 text-gray-400">{p.year}</td>
                  <td className="px-3 py-2.5"><StatusBadge status={p.screening_status} /></td>
                  <td className="px-3 py-2.5"><ConfidenceBar value={p.confidence} /></td>
                </tr>
                {expandedRow === p.filename && (
                  <tr key={`${p.filename}-detail`} className="bg-gray-800/20">
                    <td colSpan={6} className="px-4 py-3">
                      <p className="text-xs text-gray-300 leading-relaxed">{p.screening_reason}</p>
                      {p.flags.length > 0 && (
                        <div className="flex gap-1.5 mt-2">
                          {p.flags.map(flag => (
                            <span key={flag} className="px-2 py-0.5 rounded text-xs bg-gray-700 text-gray-400">{flag}</span>
                          ))}
                        </div>
                      )}
                    </td>
                  </tr>
                )}
              </>
            ))}
          </tbody>
        </table>
      </div>
    </div>
  )
}

// ── Extract tab ───────────────────────────────────────────────────────────────

interface ExtractTabProps {
  session: ScreeningSession
  papers: ScreeningPaper[]
  extractFields: string[]
  isExtracting: boolean
  extractProgress: number
  extractMsg: string
  extractError: string
  onRunExtraction: () => void
  hasExtracted: boolean
}

function ExtractTab({
  session, papers, extractFields, isExtracting,
  extractProgress, extractMsg, extractError, onRunExtraction, hasExtracted,
}: ExtractTabProps) {
  const includedCount = papers.filter(p => p.screening_status === 'Include').length
  const extractedCount = papers.filter(p => p.extracted !== null).length

  return (
    <div className="space-y-5">
      {/* Fields list */}
      <div className="bg-gray-800/50 border border-gray-700 rounded-xl p-4">
        <p className="text-xs font-medium text-gray-400 mb-2">Fields to extract</p>
        <div className="flex flex-wrap gap-1.5">
          {extractFields.map(f => (
            <span key={f} className="px-2 py-0.5 rounded bg-indigo-900/40 text-indigo-300 text-xs border border-indigo-800/40">{f}</span>
          ))}
        </div>
      </div>

      {/* Run button */}
      <div className="flex items-center gap-4">
        <button
          onClick={onRunExtraction}
          disabled={isExtracting || includedCount === 0}
          className={`flex items-center gap-2 px-5 py-2.5 rounded-lg text-sm font-semibold transition-all ${
            isExtracting || includedCount === 0
              ? 'bg-gray-700 text-gray-500 cursor-not-allowed'
              : 'bg-teal-600 hover:bg-teal-500 text-white'
          }`}
        >
          {isExtracting
            ? <><Loader2 size={15} className="animate-spin" /> Extracting…</>
            : <>Extract from {includedCount} included papers</>
          }
        </button>
        {extractedCount > 0 && (
          <span className="text-xs text-gray-500">{extractedCount} already extracted</span>
        )}
      </div>

      {/* Progress */}
      {isExtracting && (
        <div className="space-y-1.5">
          <div className="flex justify-between text-xs">
            <span className="text-gray-300">{extractMsg}</span>
            <span className="text-gray-500">{extractProgress}%</span>
          </div>
          <div className="h-1.5 bg-gray-800 rounded-full overflow-hidden">
            <div className="h-full bg-teal-500 rounded-full transition-all duration-500" style={{ width: `${extractProgress}%` }} />
          </div>
        </div>
      )}

      {extractError && (
        <div className="flex items-start gap-2 text-red-400 text-xs bg-red-900/20 rounded-lg p-3 border border-red-800/50">
          <AlertCircle size={14} className="mt-0.5 flex-shrink-0" />
          {extractError}
        </div>
      )}

      {/* Extracted data table */}
      {hasExtracted && (
        <div>
          <p className="text-xs font-medium text-gray-400 mb-2">Extracted data</p>
          <div className="border border-gray-800 rounded-xl overflow-x-auto">
            <table className="text-xs min-w-full">
              <thead>
                <tr className="bg-gray-800/70 text-gray-400 text-left">
                  <th className="px-3 py-2.5 font-medium whitespace-nowrap">Title / File</th>
                  {extractFields.map(f => (
                    <th key={f} className="px-3 py-2.5 font-medium whitespace-nowrap">{f}</th>
                  ))}
                  <th className="px-3 py-2.5 font-medium w-20">Confidence</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-gray-800/50">
                {papers
                  .filter(p => p.extracted !== null && p.screening_status === 'Include')
                  .map(p => (
                    <tr key={p.filename} className="hover:bg-gray-800/20">
                      <td className="px-3 py-2.5">
                        <p className="text-white line-clamp-1 max-w-[180px]">{p.title !== 'Unknown' ? p.title : p.filename}</p>
                      </td>
                      {extractFields.map(f => (
                        <td key={f} className="px-3 py-2.5 text-gray-300 max-w-[200px]">
                          <p className="line-clamp-2">{p.extracted?.[f] ?? '—'}</p>
                        </td>
                      ))}
                      <td className="px-3 py-2.5">
                        {p.extraction_confidence !== undefined && (
                          <ConfidenceBar value={p.extraction_confidence} />
                        )}
                      </td>
                    </tr>
                  ))
                }
              </tbody>
            </table>
          </div>
        </div>
      )}
    </div>
  )
}

// ── Main component ────────────────────────────────────────────────────────────

export default function ScreeningView({ workspace }: Props) {
  const [sessions, setSessions] = useState<ScreeningSessionSummary[]>([])
  const [activeSessionId, setActiveSessionId] = useState<string | null>(null)
  const [session, setSession] = useState<ScreeningSession | null>(null)
  const [showCreate, setShowCreate] = useState(false)

  // Screen state
  const [screenFiles, setScreenFiles] = useState<File[]>([])
  const [isDragging, setIsDragging] = useState(false)
  const [isScreening, setIsScreening] = useState(false)
  const [progress, setProgress] = useState(0)
  const [progressMsg, setProgressMsg] = useState('')
  const [screenError, setScreenError] = useState('')

  // Extract state
  const [isExtracting, setIsExtracting] = useState(false)
  const [extractProgress, setExtractProgress] = useState(0)
  const [extractMsg, setExtractMsg] = useState('')
  const [extractError, setExtractError] = useState('')

  // UI state
  const [activeTab, setActiveTab] = useState<'screen' | 'results' | 'extract'>('screen')
  const [filter, setFilter] = useState<'all' | 'Include' | 'Exclude' | 'Maybe'>('all')
  const [expandedRow, setExpandedRow] = useState<string | null>(null)

  const fileInputRef = useRef<HTMLInputElement>(null)
  const esRef = useRef<EventSource | null>(null)

  // ── Data loading ────────────────────────────────────────────────────────────

  const loadSessions = useCallback(async () => {
    try {
      const list = await screeningApi.listSessions(workspace.id)
      setSessions(list)
    } catch { /* ignore */ }
  }, [workspace.id])

  const loadSession = useCallback(async (id: string) => {
    try {
      const s = await screeningApi.getSession(workspace.id, id)
      setSession(s)
    } catch { /* ignore */ }
  }, [workspace.id])

  useEffect(() => {
    loadSessions()
    return () => esRef.current?.close()
  }, [loadSessions])

  useEffect(() => {
    if (!activeSessionId) { setSession(null); return }
    loadSession(activeSessionId)
    setActiveTab('screen')
    setScreenFiles([])
    setScreenError('')
    setExpandedRow(null)
    setFilter('all')
  }, [activeSessionId, loadSession])

  // ── Screening ───────────────────────────────────────────────────────────────

  const handleStartScreening = async () => {
    if (!session || !screenFiles.length || isScreening) return
    setIsScreening(true)
    setScreenError('')
    setProgress(0)
    setProgressMsg('Starting…')

    try {
      await screeningApi.screen(workspace.id, session.session_id, screenFiles)
      esRef.current?.close()
      esRef.current = screeningApi.streamSession(
        workspace.id, session.session_id, 'screen',
        (ev: ScreeningEvent) => {
          if (ev.type === 'progress') {
            setProgress(ev.progress ?? 0)
            setProgressMsg(ev.message ?? '')
          } else if (ev.type === 'paper_done') {
            loadSession(session.session_id)
            loadSessions()
          } else if (ev.type === 'error') {
            setScreenError(ev.message ?? 'Screening failed')
            setIsScreening(false)
          } else if (ev.type === 'done') {
            setIsScreening(false)
            setProgress(100)
            setProgressMsg('Complete!')
            loadSession(session.session_id)
            loadSessions()
            setActiveTab('results')
          }
        },
      )
    } catch (e: unknown) {
      setScreenError(e instanceof Error ? e.message : 'Screening failed')
      setIsScreening(false)
    }
  }

  // ── Extraction ──────────────────────────────────────────────────────────────

  const handleRunExtraction = async () => {
    if (!session || isExtracting) return
    setIsExtracting(true)
    setExtractError('')
    setExtractProgress(0)
    setExtractMsg('Starting extraction…')

    try {
      await screeningApi.extract(workspace.id, session.session_id)
      esRef.current?.close()
      esRef.current = screeningApi.streamSession(
        workspace.id, session.session_id, 'extract',
        (ev: ScreeningEvent) => {
          if (ev.type === 'progress') {
            setExtractProgress(ev.progress ?? 0)
            setExtractMsg(ev.message ?? '')
          } else if (ev.type === 'paper_done') {
            loadSession(session.session_id)
          } else if (ev.type === 'error') {
            setExtractError(ev.message ?? 'Extraction failed')
            setIsExtracting(false)
          } else if (ev.type === 'done') {
            setIsExtracting(false)
            setExtractProgress(100)
            setExtractMsg('Complete!')
            loadSession(session.session_id)
          }
        },
      )
    } catch (e: unknown) {
      setExtractError(e instanceof Error ? e.message : 'Extraction failed')
      setIsExtracting(false)
    }
  }

  // ── Delete ──────────────────────────────────────────────────────────────────

  const handleDelete = async () => {
    if (!session) return
    if (!confirm(`Delete screening session "${session.name}"? This cannot be undone.`)) return
    await screeningApi.deleteSession(workspace.id, session.session_id)
    setActiveSessionId(null)
    await loadSessions()
  }

  // ── Computed ────────────────────────────────────────────────────────────────

  const papers = session?.papers ?? []
  const filteredPapers = filter === 'all' ? papers : papers.filter(p => p.screening_status === filter)
  const stats = {
    include: papers.filter(p => p.screening_status === 'Include').length,
    exclude: papers.filter(p => p.screening_status === 'Exclude').length,
    maybe: papers.filter(p => p.screening_status === 'Maybe').length,
  }
  const hasExtracted = papers.some(p => p.extracted !== null)
  const extractFields = session?.extract_fields ?? []

  // ── Render ──────────────────────────────────────────────────────────────────

  return (
    <div className="flex h-full overflow-hidden">
      {/* ── Left sidebar: sessions ───────────────────────────────────────── */}
      <aside className="w-60 flex-shrink-0 bg-gray-900 border-r border-gray-800 flex flex-col">
        <div className="px-4 py-4 border-b border-gray-800 flex items-center justify-between">
          <h3 className="text-sm font-semibold text-white">Sessions</h3>
          <button
            onClick={() => { setShowCreate(true); setActiveSessionId(null) }}
            className="p-1.5 rounded-lg bg-indigo-600 hover:bg-indigo-500 text-white transition-colors"
            title="New session"
          >
            <Plus size={14} />
          </button>
        </div>

        <div className="flex-1 overflow-y-auto py-2 space-y-0.5 px-2">
          {sessions.length === 0 && !showCreate && (
            <div className="text-center py-8">
              <ClipboardList size={28} className="mx-auto text-gray-700 mb-2" />
              <p className="text-xs text-gray-600">No sessions yet</p>
              <p className="text-xs text-gray-700 mt-0.5">Click + to create one</p>
            </div>
          )}
          {sessions.map(s => (
            <button
              key={s.session_id}
              onClick={() => { setActiveSessionId(s.session_id); setShowCreate(false) }}
              className={`w-full text-left px-3 py-2.5 rounded-lg transition-all ${
                activeSessionId === s.session_id
                  ? 'bg-indigo-600 text-white'
                  : 'text-gray-400 hover:bg-gray-800 hover:text-white'
              }`}
            >
              <div className="flex items-center gap-1">
                <span className="text-xs font-medium truncate flex-1">{s.name}</span>
                {s.status === 'running' && <Loader2 size={10} className="animate-spin flex-shrink-0" />}
              </div>
              {s.paper_count > 0 && (
                <div className="flex items-center gap-2 mt-0.5 text-xs opacity-60">
                  <span className="text-green-400">{s.included}✓</span>
                  <span className="text-red-400">{s.excluded}✗</span>
                  <span className="text-yellow-400">{s.maybe}?</span>
                  <span className="text-gray-500">/ {s.paper_count}</span>
                </div>
              )}
            </button>
          ))}
        </div>
      </aside>

      {/* ── Main panel ──────────────────────────────────────────────────── */}
      <main className="flex-1 overflow-hidden flex flex-col">
        {/* Header */}
        <div className="px-6 py-4 border-b border-gray-800 bg-gray-900/50 flex items-center justify-between flex-shrink-0">
          <div>
            <h2 className="text-xl font-bold text-white flex items-center gap-2">
              <FileSearch size={20} className="text-indigo-400" />
              Systematic Review Screening
            </h2>
            <p className="text-xs text-gray-500 mt-0.5">{workspace.name}</p>
          </div>
          {session && (
            <div className="flex items-center gap-2">
              <a
                href={screeningApi.exportUrl(workspace.id, session.session_id, 'csv')}
                download
                className="flex items-center gap-1.5 px-3 py-1.5 rounded-lg bg-gray-800 hover:bg-gray-700 text-xs text-gray-300 transition-colors"
              >
                <Download size={12} />
                Export CSV
              </a>
              <button
                onClick={handleDelete}
                className="p-1.5 rounded-lg text-gray-600 hover:text-red-400 hover:bg-gray-800 transition-colors"
                title="Delete session"
              >
                <Trash2 size={14} />
              </button>
            </div>
          )}
        </div>

        {/* Content */}
        <div className="flex-1 overflow-y-auto">
          {/* Create form */}
          {showCreate && (
            <CreateSessionForm
              workspaceId={workspace.id}
              onCreated={s => {
                setShowCreate(false)
                setActiveSessionId(s.session_id)
                setSession(s)
                loadSessions()
              }}
              onCancel={() => setShowCreate(false)}
            />
          )}

          {/* Empty state */}
          {!showCreate && !session && (
            <div className="h-full flex items-center justify-center">
              <div className="text-center text-gray-600">
                <ClipboardList size={52} className="mx-auto mb-3 opacity-20" />
                <p className="text-sm">Select a session or create a new one</p>
                <p className="text-xs mt-1 text-gray-700">Use the + button in the sidebar</p>
              </div>
            </div>
          )}

          {/* Session detail */}
          {!showCreate && session && (
            <div className="p-6 space-y-5">
              {/* Session header */}
              <div className="flex items-center justify-between">
                <div>
                  <h3 className="text-lg font-semibold text-white">{session.name}</h3>
                  <p className="text-xs text-gray-500 mt-0.5">
                    {session.criteria.criteria_type === 'pico' ? 'PICO' : 'Custom'} criteria
                    {extractFields.length > 0 && ` · ${extractFields.length} extraction fields`}
                  </p>
                </div>
                {session.status !== 'idle' && (
                  <span className={`px-2.5 py-1 rounded-full text-xs font-semibold border ${
                    session.status === 'running'
                      ? 'bg-blue-900/40 text-blue-400 border-blue-800/50'
                      : 'bg-green-900/40 text-green-400 border-green-800/50'
                  }`}>
                    {session.status === 'running' ? '⏳ Running' : '✓ Done'}
                  </span>
                )}
              </div>

              {/* Tabs */}
              <div className="flex gap-0.5 border-b border-gray-800">
                {(['screen', 'results'] as const).map(tab => (
                  <button
                    key={tab}
                    onClick={() => setActiveTab(tab)}
                    className={`px-4 py-2 text-sm font-medium transition-colors border-b-2 -mb-px ${
                      activeTab === tab
                        ? 'border-indigo-500 text-white'
                        : 'border-transparent text-gray-500 hover:text-gray-300'
                    }`}
                  >
                    {tab === 'screen' ? '📋 Screen' : `📊 Results (${papers.length})`}
                  </button>
                ))}
                {extractFields.length > 0 && (
                  <button
                    onClick={() => setActiveTab('extract')}
                    className={`px-4 py-2 text-sm font-medium transition-colors border-b-2 -mb-px ${
                      activeTab === 'extract'
                        ? 'border-teal-500 text-white'
                        : 'border-transparent text-gray-500 hover:text-gray-300'
                    }`}
                  >
                    🔬 Extract
                  </button>
                )}
              </div>

              {/* Tab content */}
              {activeTab === 'screen' && (
                <ScreenTab
                  session={session}
                  screenFiles={screenFiles}
                  isDragging={isDragging}
                  setIsDragging={setIsDragging}
                  fileInputRef={fileInputRef}
                  onFilesChange={files => setScreenFiles(Array.from(files).filter(f => f.name.toLowerCase().endsWith('.pdf')))}
                  isScreening={isScreening}
                  progress={progress}
                  progressMsg={progressMsg}
                  screenError={screenError}
                  onStart={handleStartScreening}
                  onClearFiles={() => setScreenFiles([])}
                />
              )}

              {activeTab === 'results' && (
                <ResultsTab
                  papers={filteredPapers}
                  allPapers={papers}
                  stats={stats}
                  filter={filter}
                  setFilter={setFilter}
                  expandedRow={expandedRow}
                  setExpandedRow={setExpandedRow}
                />
              )}

              {activeTab === 'extract' && (
                <ExtractTab
                  session={session}
                  papers={papers}
                  extractFields={extractFields}
                  isExtracting={isExtracting}
                  extractProgress={extractProgress}
                  extractMsg={extractMsg}
                  extractError={extractError}
                  onRunExtraction={handleRunExtraction}
                  hasExtracted={hasExtracted}
                />
              )}
            </div>
          )}
        </div>
      </main>
    </div>
  )
}
