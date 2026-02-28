import { useCallback, useEffect, useRef, useState } from 'react'
import {
  AlertCircle,
  Database,
  FileText,
  FolderOpen,
  Loader2,
  RefreshCw,
  Trash2,
  Upload,
  Zap,
} from 'lucide-react'
import { kgApi, papersApi } from '../services/api'
import type { KGInfo, Paper, ProgressEvent, Workspace } from '../types'

interface Props {
  workspace: Workspace
  onWorkspaceUpdated: () => void
  onNavigateToAnalyze: () => void
}

export default function PaperLibrary({ workspace, onWorkspaceUpdated, onNavigateToAnalyze }: Props) {
  const [papers, setPapers] = useState<Paper[]>([])
  const [kgInfo, setKgInfo] = useState<KGInfo | null>(null)
  const [isDragging, setIsDragging] = useState(false)
  const [uploading, setUploading] = useState(false)
  const [uploadError, setUploadError] = useState('')
  const [building, setBuilding] = useState(false)
  const [buildProgress, setBuildProgress] = useState(0)
  const [buildMessage, setBuildMessage] = useState('')
  const [buildError, setBuildError] = useState('')
  const [folderPath, setFolderPath] = useState('')
  const [folderRecursive, setFolderRecursive] = useState(false)
  const [ingesting, setIngesting] = useState(false)
  const [ingestResult, setIngestResult] = useState<{ copied: number; skipped: number; errors: string[] } | null>(null)
  const [ingestError, setIngestError] = useState('')
  const fileInputRef = useRef<HTMLInputElement>(null)
  const esRef = useRef<EventSource | null>(null)

  const loadData = useCallback(async () => {
    const [p, k] = await Promise.all([
      workspace.builtin ? Promise.resolve([]) : papersApi.list(workspace.id).catch(() => []),
      kgApi.info(workspace.id).catch(() => null),
    ])
    setPapers(p)
    setKgInfo(k)
  }, [workspace.id, workspace.builtin])

  useEffect(() => {
    loadData()
    return () => esRef.current?.close()
  }, [loadData])

  const handleFiles = async (files: FileList | File[]) => {
    const pdfs = Array.from(files).filter(f => f.name.endsWith('.pdf'))
    if (!pdfs.length) { setUploadError('Only PDF files are accepted.'); return }
    setUploading(true)
    setUploadError('')
    try {
      const res = await papersApi.upload(workspace.id, pdfs)
      if (res.errors.length) setUploadError(res.errors.join('; '))
      await loadData()
    } catch (e: unknown) {
      setUploadError(e instanceof Error ? e.message : 'Upload failed')
    } finally {
      setUploading(false)
    }
  }

  const handleDrop = useCallback((e: React.DragEvent) => {
    e.preventDefault()
    setIsDragging(false)
    handleFiles(e.dataTransfer.files)
  }, [workspace.id])

  const handleDelete = async (filename: string) => {
    await papersApi.delete(workspace.id, filename).catch(console.error)
    await loadData()
  }

  const handleBrowseFolder = async () => {
    try {
      const res = await papersApi.browseFolder()
      if (!res.cancelled && res.path) setFolderPath(res.path)
    } catch {
      // fallback: user types manually
    }
  }

  const handleIngestFolder = async () => {
    if (!folderPath.trim() || ingesting) return
    setIngesting(true)
    setIngestError('')
    setIngestResult(null)
    try {
      const res = await papersApi.ingestFolder(workspace.id, folderPath.trim(), folderRecursive)
      setIngestResult({ copied: res.copied.length, skipped: res.skipped.length, errors: res.errors })
      if (res.copied.length > 0) await loadData()
    } catch (e: unknown) {
      setIngestError(e instanceof Error ? e.message : 'Ingest failed')
    } finally {
      setIngesting(false)
    }
  }

  const handleBuildKG = async () => {
    if (building) return
    setBuildError('')
    setBuildProgress(0)
    setBuildMessage('Initiating build...')
    try {
      const { job_id } = await kgApi.build(workspace.id)
      setBuilding(true)
      esRef.current?.close()
      esRef.current = kgApi.streamBuild(workspace.id, job_id, (ev: ProgressEvent) => {
        if (ev.type === 'progress') {
          setBuildProgress(ev.progress ?? 0)
          setBuildMessage(ev.message ?? '')
        } else if (ev.type === 'error') {
          setBuildError(ev.message ?? 'Build failed')
          setBuilding(false)
        } else if (ev.type === 'done') {
          setBuilding(false)
          loadData()
          onWorkspaceUpdated()
        }
      })
    } catch (e: unknown) {
      setBuildError(e instanceof Error ? e.message : 'Build failed')
    }
  }

  const kgLabel = kgInfo?.has_kg
    ? `${kgInfo.paper_count.toLocaleString()} papers, ${kgInfo.pattern_count} patterns`
    : 'No KG built yet'

  return (
    <div className="h-full flex flex-col overflow-hidden">
      {/* Header */}
      <div className="px-8 py-5 border-b border-gray-800 bg-gray-900/50 flex items-center justify-between">
        <div>
          <h2 className="text-xl font-bold text-white">Paper Library</h2>
          <p className="text-sm text-gray-400 mt-0.5">
            {workspace.builtin
              ? `Built-in dataset — ${workspace.description || workspace.name}`
              : 'Upload research papers to build your knowledge graph'}
          </p>
        </div>
        <button onClick={loadData} className="p-2 text-gray-400 hover:text-white rounded-lg hover:bg-gray-800">
          <RefreshCw size={16} />
        </button>
      </div>

      <div className="flex-1 overflow-y-auto px-8 py-6 space-y-6">
        {/* KG Status Card */}
        <div className="bg-gray-900 border border-gray-800 rounded-xl p-5">
          <div className="flex items-start justify-between">
            <div className="flex items-center gap-3">
              <div className={`p-2.5 rounded-lg ${kgInfo?.has_kg ? 'bg-green-500/10' : 'bg-gray-800'}`}>
                <Database size={20} className={kgInfo?.has_kg ? 'text-green-400' : 'text-gray-500'} />
              </div>
              <div>
                <h3 className="font-semibold text-white text-sm">Knowledge Graph</h3>
                {kgInfo ? (
                  <p className="text-xs text-gray-400 mt-0.5">{kgLabel}</p>
                ) : (
                  <p className="text-xs text-gray-500">Loading...</p>
                )}
              </div>
            </div>

            {kgInfo?.has_kg && (
              <div className="flex items-center gap-2">
                {!workspace.builtin && !building && (
                  <button
                    onClick={handleBuildKG}
                    title="Rebuild Knowledge Graph"
                    className="text-xs px-2.5 py-1.5 rounded-lg bg-gray-800 text-gray-300 hover:bg-gray-700 flex items-center gap-1"
                  >
                    <RefreshCw size={11} />
                    Rebuild
                  </button>
                )}
                <button
                  onClick={onNavigateToAnalyze}
                  className="text-xs px-3 py-1.5 rounded-lg bg-indigo-600 text-white hover:bg-indigo-500 flex items-center gap-1.5"
                >
                  <Zap size={12} />
                  Analyze Idea
                </button>
              </div>
            )}
          </div>

          {/* Build Progress */}
          {building && (
            <div className="mt-4 space-y-2">
              <div className="flex items-center justify-between text-xs">
                <span className="text-gray-300 flex items-center gap-1.5">
                  <Loader2 size={12} className="animate-spin" />
                  {buildMessage}
                </span>
                <span className="text-gray-400">{buildProgress}%</span>
              </div>
              <div className="h-1.5 bg-gray-800 rounded-full overflow-hidden">
                <div
                  className="h-full bg-indigo-500 rounded-full transition-all duration-500"
                  style={{ width: `${buildProgress}%` }}
                />
              </div>
            </div>
          )}

          {buildError && (
            <div className="mt-3 flex items-start gap-2 text-red-400 text-xs bg-red-900/20 rounded-lg p-3 border border-red-800/50">
              <AlertCircle size={14} className="mt-0.5 flex-shrink-0" />
              <span>{buildError}</span>
            </div>
          )}

          {!workspace.builtin && !building && !kgInfo?.has_kg && papers.length > 0 && (
            <div className="mt-4 pt-4 border-t border-gray-800">
              <button
                onClick={handleBuildKG}
                className="w-full py-2.5 bg-indigo-600 hover:bg-indigo-500 text-white text-sm font-medium rounded-lg flex items-center justify-center gap-2"
              >
                <Database size={15} />
                Build Knowledge Graph from {papers.length} Papers
              </button>
            </div>
          )}
        </div>

        {/* Upload Area — hidden for builtin workspaces */}
        {!workspace.builtin && (
          <div>
            <h3 className="text-sm font-semibold text-gray-300 mb-3">Upload Papers</h3>
            <div
              onDragOver={e => { e.preventDefault(); setIsDragging(true) }}
              onDragLeave={() => setIsDragging(false)}
              onDrop={handleDrop}
              onClick={() => fileInputRef.current?.click()}
              className={`
                border-2 border-dashed rounded-xl p-8 text-center cursor-pointer transition-all
                ${isDragging
                  ? 'border-indigo-500 bg-indigo-900/10'
                  : 'border-gray-700 hover:border-gray-500 hover:bg-gray-900/50'}
              `}
            >
              <input
                ref={fileInputRef}
                type="file"
                accept=".pdf"
                multiple
                className="hidden"
                onChange={e => e.target.files && handleFiles(e.target.files)}
              />
              {uploading ? (
                <Loader2 size={28} className="mx-auto text-indigo-400 animate-spin mb-2" />
              ) : (
                <Upload size={28} className="mx-auto text-gray-500 mb-2" />
              )}
              <p className="text-sm text-gray-400">
                {uploading ? 'Uploading...' : 'Drag & drop PDFs here or click to browse'}
              </p>
              <p className="text-xs text-gray-600 mt-1">Academic papers in PDF format</p>
            </div>
            {uploadError && (
              <p className="mt-2 text-xs text-red-400 flex items-center gap-1.5">
                <AlertCircle size={12} /> {uploadError}
              </p>
            )}
          </div>
        )}

        {/* Folder Ingest */}
        {!workspace.builtin && (
          <div>
            <h3 className="text-sm font-semibold text-gray-300 mb-3 flex items-center gap-2">
              <FolderOpen size={14} className="text-gray-400" />
              Import from Local Folder
            </h3>
            <div className="bg-gray-900 border border-gray-800 rounded-xl p-4 space-y-3">
              <div>
                <label className="block text-xs text-gray-500 mb-1.5">Folder path on this machine</label>
                <div className="flex gap-2">
                  <input
                    type="text"
                    value={folderPath}
                    onChange={e => setFolderPath(e.target.value)}
                    onKeyDown={e => e.key === 'Enter' && handleIngestFolder()}
                    placeholder="C:\Users\you\papers  or  /home/you/papers"
                    className="flex-1 bg-gray-800 border border-gray-700 rounded-lg px-3 py-2 text-sm text-white placeholder-gray-600 focus:outline-none focus:border-indigo-500 font-mono"
                  />
                  <button
                    onClick={handleBrowseFolder}
                    className="px-3 py-2 bg-gray-700 hover:bg-gray-600 text-gray-300 hover:text-white rounded-lg text-xs font-medium flex items-center gap-1.5 whitespace-nowrap transition-colors"
                  >
                    <FolderOpen size={13} />
                    Browse…
                  </button>
                </div>
              </div>
              <div className="flex items-center justify-between">
                <label className="flex items-center gap-2 cursor-pointer text-xs text-gray-400 select-none">
                  <input
                    type="checkbox"
                    checked={folderRecursive}
                    onChange={e => setFolderRecursive(e.target.checked)}
                    className="w-3.5 h-3.5 accent-indigo-500"
                  />
                  Include subfolders
                </label>
                <button
                  onClick={handleIngestFolder}
                  disabled={!folderPath.trim() || ingesting}
                  className={`flex items-center gap-2 px-4 py-1.5 rounded-lg text-xs font-semibold transition-all ${
                    !folderPath.trim() || ingesting
                      ? 'bg-gray-700 text-gray-500 cursor-not-allowed'
                      : 'bg-indigo-600 hover:bg-indigo-500 text-white'
                  }`}
                >
                  {ingesting
                    ? <><Loader2 size={12} className="animate-spin" /> Copying...</>
                    : <><FolderOpen size={12} /> Import PDFs</>}
                </button>
              </div>

              {ingestResult && (
                <div className="text-xs rounded-lg p-2.5 bg-gray-800 border border-gray-700 space-y-0.5">
                  {ingestResult.copied > 0 && (
                    <p className="text-green-400">✓ {ingestResult.copied} PDF{ingestResult.copied !== 1 ? 's' : ''} copied</p>
                  )}
                  {ingestResult.skipped > 0 && (
                    <p className="text-gray-500">{ingestResult.skipped} already existed (skipped)</p>
                  )}
                  {ingestResult.errors.map((e, i) => (
                    <p key={i} className="text-red-400">{e}</p>
                  ))}
                  {ingestResult.copied === 0 && ingestResult.errors.length === 0 && (
                    <p className="text-gray-500">No new PDFs to copy.</p>
                  )}
                </div>
              )}
              {ingestError && (
                <p className="text-xs text-red-400 flex items-center gap-1.5">
                  <AlertCircle size={12} /> {ingestError}
                </p>
              )}
            </div>
          </div>
        )}

        {/* Papers List */}
        {!workspace.builtin && papers.length > 0 && (
          <div>
            <div className="flex items-center justify-between mb-3">
              <h3 className="text-sm font-semibold text-gray-300">
                Uploaded Papers ({papers.length})
              </h3>
              {!building && (
                <button
                  onClick={handleBuildKG}
                  className="text-xs px-3 py-1.5 bg-indigo-600 hover:bg-indigo-500 text-white rounded-lg flex items-center gap-1.5"
                >
                  <Database size={12} />
                  {kgInfo?.has_kg ? 'Rebuild KG' : 'Build KG'}
                </button>
              )}
            </div>
            <div className="space-y-2">
              {papers.map(paper => (
                <div
                  key={paper.filename}
                  className="flex items-start gap-3 bg-gray-900 border border-gray-800 rounded-lg p-3.5 group"
                >
                  <FileText size={16} className="text-indigo-400 mt-0.5 flex-shrink-0" />
                  <div className="flex-1 min-w-0">
                    <p className="text-sm font-medium text-white truncate">
                      {paper.title || paper.filename}
                    </p>
                    {paper.domain && (
                      <p className="text-xs text-gray-500 mt-0.5">{paper.domain}</p>
                    )}
                    {paper.idea && (
                      <p className="text-xs text-gray-600 mt-0.5 line-clamp-2">{paper.idea}</p>
                    )}
                    <p className="text-xs text-gray-600 mt-0.5">
                      {(paper.size / 1024).toFixed(0)} KB
                    </p>
                  </div>
                  <button
                    onClick={() => handleDelete(paper.filename)}
                    className="opacity-0 group-hover:opacity-100 p-1.5 text-gray-500 hover:text-red-400 rounded"
                  >
                    <Trash2 size={14} />
                  </button>
                </div>
              ))}
            </div>
          </div>
        )}

        {!workspace.builtin && papers.length === 0 && !uploading && (
          <div className="text-center py-12 text-gray-600">
            <FileText size={40} className="mx-auto mb-3 opacity-30" />
            <p className="text-sm">No papers uploaded yet</p>
            <p className="text-xs mt-1">Upload PDFs to start building your knowledge graph</p>
          </div>
        )}
      </div>
    </div>
  )
}
