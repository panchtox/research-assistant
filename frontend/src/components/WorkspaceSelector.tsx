import { useState } from 'react'
import {
  ChevronDown,
  ChevronUp,
  Database,
  FolderOpen,
  Plus,
  Trash2,
} from 'lucide-react'
import type { Workspace } from '../types'

interface Props {
  workspaces: Workspace[]
  activeWorkspace: Workspace | null
  onSelect: (ws: Workspace) => void
  onCreate: (name: string) => Promise<void>
  onDelete: (id: string) => Promise<void>
}

export default function WorkspaceSelector({
  workspaces,
  activeWorkspace,
  onSelect,
  onCreate,
  onDelete,
}: Props) {
  const [open, setOpen] = useState(false)
  const [creating, setCreating] = useState(false)
  const [newName, setNewName] = useState('')
  const [saving, setSaving] = useState(false)

  const handleCreate = async () => {
    const name = newName.trim()
    if (!name) return
    setSaving(true)
    try {
      await onCreate(name)
      setNewName('')
      setCreating(false)
    } finally {
      setSaving(false)
    }
  }

  const handleDelete = async (e: React.MouseEvent, id: string) => {
    e.stopPropagation()
    if (!confirm('Delete this workspace and all its data?')) return
    await onDelete(id)
  }

  return (
    <div className="border-b border-gray-800">
      {/* Active workspace button */}
      <button
        onClick={() => setOpen(o => !o)}
        className="w-full px-3 py-3 flex items-center gap-2 hover:bg-gray-800/60 transition-colors"
      >
        <FolderOpen size={14} className="text-indigo-400 flex-shrink-0" />
        <span className="flex-1 text-left text-xs font-semibold text-gray-200 truncate">
          {activeWorkspace?.name ?? 'Select workspace'}
        </span>
        {open
          ? <ChevronUp size={13} className="text-gray-500 flex-shrink-0" />
          : <ChevronDown size={13} className="text-gray-500 flex-shrink-0" />}
      </button>

      {/* Dropdown */}
      {open && (
        <div className="bg-gray-950 border-t border-gray-800">
          {workspaces.map(ws => (
            <div
              key={ws.id}
              onClick={() => { onSelect(ws); setOpen(false) }}
              className={`
                group flex items-center gap-2 px-3 py-2.5 cursor-pointer transition-colors
                ${activeWorkspace?.id === ws.id
                  ? 'bg-indigo-900/30 text-indigo-300'
                  : 'text-gray-400 hover:bg-gray-800/60 hover:text-gray-200'}
              `}
            >
              <Database size={12} className="flex-shrink-0 opacity-60" />
              <div className="flex-1 min-w-0">
                <p className="text-xs font-medium truncate">{ws.name}</p>
                <p className="text-[10px] text-gray-600 leading-tight">
                  {ws.has_kg
                    ? `${ws.kg_paper_count.toLocaleString()} papers · ${ws.pattern_count} patterns`
                    : ws.paper_count > 0
                    ? `${ws.paper_count} PDF${ws.paper_count !== 1 ? 's' : ''} · no KG`
                    : 'Empty'}
                </p>
              </div>
              {!ws.builtin && (
                <button
                  onClick={e => handleDelete(e, ws.id)}
                  className="opacity-0 group-hover:opacity-100 p-1 text-gray-600 hover:text-red-400 rounded transition-all"
                >
                  <Trash2 size={11} />
                </button>
              )}
            </div>
          ))}

          {/* Create new */}
          {creating ? (
            <div className="px-3 py-2 border-t border-gray-800">
              <input
                autoFocus
                type="text"
                value={newName}
                onChange={e => setNewName(e.target.value)}
                onKeyDown={e => {
                  if (e.key === 'Enter') handleCreate()
                  if (e.key === 'Escape') { setCreating(false); setNewName('') }
                }}
                placeholder="Workspace name..."
                className="w-full bg-gray-800 border border-gray-700 rounded px-2 py-1.5 text-xs text-white placeholder-gray-600 focus:outline-none focus:border-indigo-500"
              />
              <div className="flex gap-1.5 mt-1.5">
                <button
                  onClick={handleCreate}
                  disabled={!newName.trim() || saving}
                  className="flex-1 py-1 text-xs bg-indigo-600 hover:bg-indigo-500 text-white rounded disabled:opacity-50"
                >
                  {saving ? 'Creating...' : 'Create'}
                </button>
                <button
                  onClick={() => { setCreating(false); setNewName('') }}
                  className="flex-1 py-1 text-xs bg-gray-800 hover:bg-gray-700 text-gray-300 rounded"
                >
                  Cancel
                </button>
              </div>
            </div>
          ) : (
            <button
              onClick={() => setCreating(true)}
              className="w-full flex items-center gap-2 px-3 py-2.5 text-xs text-gray-500 hover:text-gray-300 hover:bg-gray-800/60 border-t border-gray-800 transition-colors"
            >
              <Plus size={12} />
              New workspace
            </button>
          )}
        </div>
      )}
    </div>
  )
}
