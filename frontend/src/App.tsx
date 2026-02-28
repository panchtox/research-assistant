import { useCallback, useEffect, useState } from 'react'
import { BookOpen, ClipboardList, FlaskConical, Network, Settings } from 'lucide-react'
import PaperLibrary from './components/PaperLibrary'
import AnalyzeView from './components/AnalyzeView'
import KGView from './components/KGView'
import ScreeningView from './components/ScreeningView'
import SettingsView from './components/SettingsView'
import WorkspaceSelector from './components/WorkspaceSelector'
import { workspacesApi } from './services/api'
import type { Workspace } from './types'

type Tab = 'library' | 'analyze' | 'graph' | 'screening' | 'settings'

const tabs = [
  { id: 'library'   as Tab, label: 'Library',   Icon: BookOpen },
  { id: 'analyze'   as Tab, label: 'Analyze',    Icon: FlaskConical },
  { id: 'graph'     as Tab, label: 'Graph',      Icon: Network },
  { id: 'screening' as Tab, label: 'Screening',  Icon: ClipboardList },
  { id: 'settings'  as Tab, label: 'Settings',   Icon: Settings },
]

export default function App() {
  const [activeTab, setActiveTab] = useState<Tab>('library')
  const [workspaces, setWorkspaces] = useState<Workspace[]>([])
  const [activeWorkspace, setActiveWorkspace] = useState<Workspace | null>(null)

  const loadWorkspaces = useCallback(async () => {
    try {
      const list = await workspacesApi.list()
      setWorkspaces(list)
      setActiveWorkspace(prev => {
        if (prev) {
          const refreshed = list.find(w => w.id === prev.id)
          return refreshed ?? list[0] ?? null
        }
        return list[0] ?? null
      })
    } catch {
      // server not ready yet
    }
  }, [])

  useEffect(() => {
    loadWorkspaces()
  }, [loadWorkspaces])

  const handleCreateWorkspace = async (name: string) => {
    await workspacesApi.create(name)
    await loadWorkspaces()
  }

  const handleDeleteWorkspace = async (id: string) => {
    await workspacesApi.delete(id)
    await loadWorkspaces()
  }

  const handleSelectWorkspace = (ws: Workspace) => {
    setActiveWorkspace(ws)
  }

  return (
    <div className="flex h-screen bg-gray-950 overflow-hidden">
      {/* Sidebar */}
      <nav className="w-52 bg-gray-900 border-r border-gray-800 flex flex-col">
        {/* Logo */}
        <div className="px-4 py-4 border-b border-gray-800">
          <div className="flex items-center gap-2">
            <span className="text-2xl">🔬</span>
            <div>
              <h1 className="text-sm font-bold text-white leading-tight">Research</h1>
              <h1 className="text-sm font-bold text-indigo-400 leading-tight">Assistant</h1>
            </div>
          </div>
          <p className="text-xs text-gray-500 mt-1">Powered by Idea2Paper</p>
        </div>

        {/* Workspace selector */}
        <WorkspaceSelector
          workspaces={workspaces}
          activeWorkspace={activeWorkspace}
          onSelect={handleSelectWorkspace}
          onCreate={handleCreateWorkspace}
          onDelete={handleDeleteWorkspace}
        />

        {/* Nav items */}
        <div className="flex-1 py-4 space-y-1 px-2">
          {tabs.map(({ id, label, Icon }) => (
            <button
              key={id}
              onClick={() => setActiveTab(id)}
              className={`
                w-full flex items-center gap-3 px-3 py-2.5 rounded-lg text-sm font-medium
                transition-all duration-150
                ${activeTab === id
                  ? 'bg-indigo-600 text-white shadow-lg shadow-indigo-900/40'
                  : 'text-gray-400 hover:text-white hover:bg-gray-800'}
              `}
            >
              <Icon size={16} />
              {label}
            </button>
          ))}
        </div>

        {/* Footer */}
        <div className="px-4 py-3 border-t border-gray-800">
          <p className="text-xs text-gray-600">v1.0.0</p>
        </div>
      </nav>

      {/* Main content */}
      <main className="flex-1 overflow-hidden">
        {!activeWorkspace ? (
          <div className="h-full flex items-center justify-center text-gray-600">
            <div className="text-center">
              <p className="text-sm">No workspace selected</p>
              <p className="text-xs mt-1">Create or select a workspace from the sidebar</p>
            </div>
          </div>
        ) : (
          <>
            {activeTab === 'library' && (
              <PaperLibrary
                workspace={activeWorkspace}
                onWorkspaceUpdated={loadWorkspaces}
                onNavigateToAnalyze={() => setActiveTab('analyze')}
              />
            )}
            {activeTab === 'analyze' && (
              <AnalyzeView workspace={activeWorkspace} />
            )}
            {activeTab === 'graph' && (
              <KGView workspace={activeWorkspace} />
            )}
            {activeTab === 'screening' && (
              <ScreeningView workspace={activeWorkspace} />
            )}
            {activeTab === 'settings' && <SettingsView />}
          </>
        )}
      </main>
    </div>
  )
}
