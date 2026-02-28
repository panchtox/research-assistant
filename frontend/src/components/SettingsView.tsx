import { useEffect, useState } from 'react'
import { CheckCircle2, Eye, EyeOff, Loader2, Save } from 'lucide-react'
import { settingsApi } from '../services/api'
import type { AppSettings } from '../types'

const PROVIDERS = [
  { value: 'openai_compatible_chat', label: 'OpenAI Compatible' },
  { value: 'anthropic', label: 'Anthropic' },
  { value: 'openai_responses', label: 'OpenAI Responses API' },
]

const MODEL_SUGGESTIONS: Record<string, string[]> = {
  openai_compatible_chat: ['gpt-4o', 'gpt-4o-mini', 'gemini-2.0-flash', 'gemini-1.5-pro', 'gemini-1.5-flash', 'o1-mini'],
  anthropic: ['claude-opus-4-6', 'claude-sonnet-4-6', 'claude-haiku-4-5-20251001'],
  openai_responses: ['gpt-4o', 'gpt-4o-mini'],
}

const DEFAULT_BASE_URLS: Record<string, string> = {
  openai_compatible_chat: 'https://api.openai.com/v1',
  anthropic: 'https://api.anthropic.com/v1',
  openai_responses: 'https://api.openai.com/v1',
}

// Quick-fill presets for common providers
const QUICK_PRESETS = [
  {
    label: '🆓 Google Gemini',
    provider: 'openai_compatible_chat',
    base_url: 'https://generativelanguage.googleapis.com/v1beta/openai/',
    model: 'gemini-2.0-flash',
  },
  {
    label: 'OpenAI',
    provider: 'openai_compatible_chat',
    base_url: 'https://api.openai.com/v1',
    model: 'gpt-4o',
  },
  {
    label: 'Anthropic',
    provider: 'anthropic',
    base_url: 'https://api.anthropic.com/v1',
    model: 'claude-sonnet-4-6',
  },
]

export default function SettingsView() {
  const [settings, setSettings] = useState<AppSettings>({
    llm_provider: 'openai_compatible_chat',
    llm_api_key: '',
    llm_base_url: 'https://api.openai.com/v1',
    llm_model: 'gpt-4o',
    embedding_api_url: 'https://api.openai.com/v1/embeddings',
    embedding_model: 'text-embedding-3-large',
    embedding_api_key: '',
  })
  const [loading, setLoading] = useState(true)
  const [saving, setSaving] = useState(false)
  const [saved, setSaved] = useState(false)
  const [error, setError] = useState('')
  const [showKey, setShowKey] = useState(false)
  const [showEmbedKey, setShowEmbedKey] = useState(false)

  useEffect(() => {
    settingsApi.get()
      .then(setSettings)
      .catch(() => {})
      .finally(() => setLoading(false))
  }, [])

  const handleProviderChange = (provider: string) => {
    setSettings(s => ({
      ...s,
      llm_provider: provider,
      llm_base_url: DEFAULT_BASE_URLS[provider] ?? s.llm_base_url,
      llm_model: MODEL_SUGGESTIONS[provider]?.[0] ?? s.llm_model,
    }))
  }

  const handleSave = async () => {
    setSaving(true)
    setError('')
    setSaved(false)
    try {
      await settingsApi.save(settings)
      setSaved(true)
      setTimeout(() => setSaved(false), 3000)
    } catch (e: unknown) {
      setError(e instanceof Error ? e.message : 'Failed to save settings')
    } finally {
      setSaving(false)
    }
  }

  if (loading) {
    return (
      <div className="h-full flex items-center justify-center">
        <Loader2 size={24} className="animate-spin text-gray-500" />
      </div>
    )
  }

  return (
    <div className="h-full overflow-y-auto">
      <div className="px-8 py-5 border-b border-gray-800 bg-gray-900/50">
        <h2 className="text-xl font-bold text-white">Settings</h2>
        <p className="text-sm text-gray-400 mt-0.5">Configure AI API credentials</p>
      </div>

      <div className="px-8 py-8 max-w-2xl space-y-8">
        {/* LLM Settings */}
        <section>
          <h3 className="text-sm font-semibold text-gray-200 mb-3 flex items-center gap-2">
            <span className="w-6 h-6 bg-indigo-600/20 border border-indigo-600/40 rounded text-indigo-400 text-xs flex items-center justify-center font-bold">1</span>
            Language Model (LLM)
          </h3>

          {/* Quick presets */}
          <div className="flex gap-2 mb-4">
            {QUICK_PRESETS.map(p => {
              const active =
                settings.llm_base_url === p.base_url && settings.llm_model === p.model
              return (
                <button
                  key={p.label}
                  onClick={() =>
                    setSettings(s => ({
                      ...s,
                      llm_provider: p.provider,
                      llm_base_url: p.base_url,
                      llm_model: p.model,
                    }))
                  }
                  className={`flex-1 py-2 px-2 text-xs font-medium rounded-lg border transition-all ${
                    active
                      ? 'bg-indigo-600/20 border-indigo-600/50 text-indigo-300'
                      : 'bg-gray-800 border-gray-700 text-gray-400 hover:text-gray-200 hover:border-gray-500'
                  }`}
                >
                  {p.label}
                </button>
              )
            })}
          </div>

          <div className="space-y-4">
            {/* Provider */}
            <div>
              <label className="block text-xs font-medium text-gray-400 mb-1.5">Protocol / Format</label>
              <select
                value={settings.llm_provider}
                onChange={e => handleProviderChange(e.target.value)}
                className="w-full bg-gray-800 border border-gray-700 rounded-lg px-3 py-2.5 text-sm text-white focus:outline-none focus:border-indigo-500"
              >
                {PROVIDERS.map(p => (
                  <option key={p.value} value={p.value}>{p.label}</option>
                ))}
              </select>
            </div>

            {/* API Key */}
            <div>
              <label className="block text-xs font-medium text-gray-400 mb-1.5">API Key</label>
              <div className="relative">
                <input
                  type={showKey ? 'text' : 'password'}
                  value={settings.llm_api_key}
                  onChange={e => setSettings(s => ({ ...s, llm_api_key: e.target.value }))}
                  placeholder="sk-..."
                  className="w-full bg-gray-800 border border-gray-700 rounded-lg px-3 py-2.5 pr-10 text-sm text-white placeholder-gray-600 focus:outline-none focus:border-indigo-500 font-mono"
                />
                <button
                  onClick={() => setShowKey(!showKey)}
                  className="absolute right-3 top-1/2 -translate-y-1/2 text-gray-500 hover:text-gray-300"
                >
                  {showKey ? <EyeOff size={14} /> : <Eye size={14} />}
                </button>
              </div>
            </div>

            {/* Base URL */}
            <div>
              <label className="block text-xs font-medium text-gray-400 mb-1.5">Base URL</label>
              <input
                type="text"
                value={settings.llm_base_url}
                onChange={e => setSettings(s => ({ ...s, llm_base_url: e.target.value }))}
                className="w-full bg-gray-800 border border-gray-700 rounded-lg px-3 py-2.5 text-sm text-white placeholder-gray-600 focus:outline-none focus:border-indigo-500 font-mono"
              />
            </div>

            {/* Model */}
            <div>
              <label className="block text-xs font-medium text-gray-400 mb-1.5">Model</label>
              <input
                type="text"
                value={settings.llm_model}
                onChange={e => setSettings(s => ({ ...s, llm_model: e.target.value }))}
                list="model-suggestions"
                className="w-full bg-gray-800 border border-gray-700 rounded-lg px-3 py-2.5 text-sm text-white placeholder-gray-600 focus:outline-none focus:border-indigo-500 font-mono"
              />
              <datalist id="model-suggestions">
                {(MODEL_SUGGESTIONS[settings.llm_provider] ?? []).map(m => (
                  <option key={m} value={m} />
                ))}
              </datalist>
              {MODEL_SUGGESTIONS[settings.llm_provider] && (
                <div className="mt-1.5 flex flex-wrap gap-1.5">
                  {MODEL_SUGGESTIONS[settings.llm_provider].map(m => (
                    <button
                      key={m}
                      onClick={() => setSettings(s => ({ ...s, llm_model: m }))}
                      className={`text-xs px-2 py-0.5 rounded border transition-all ${
                        settings.llm_model === m
                          ? 'bg-indigo-600/30 border-indigo-600/60 text-indigo-300'
                          : 'bg-gray-800 border-gray-700 text-gray-500 hover:text-gray-300'
                      }`}
                    >
                      {m}
                    </button>
                  ))}
                </div>
              )}
            </div>
          </div>
        </section>

        {/* Divider */}
        <div className="border-t border-gray-800" />

        {/* Embedding Settings */}
        <section>
          <h3 className="text-sm font-semibold text-gray-200 mb-4 flex items-center gap-2">
            <span className="w-6 h-6 bg-indigo-600/20 border border-indigo-600/40 rounded text-indigo-400 text-xs flex items-center justify-center font-bold">2</span>
            Embeddings
          </h3>
          <p className="text-xs text-gray-500 mb-2">
            Used for building the knowledge graph and recall index.
          </p>

          {/* Quick presets */}
          <div className="flex gap-2 mb-4">
            <button
              onClick={() => setSettings(s => ({
                ...s,
                embedding_api_url: 'http://localhost:8000/api/google-embeddings/embeddings',
                embedding_model: 'gemini-embedding-001',
              }))}
              className={`flex-1 py-2 px-3 text-xs font-medium rounded-lg border transition-all ${
                settings.embedding_api_url.includes('google-embeddings')
                  ? 'bg-green-600/20 border-green-600/50 text-green-300'
                  : 'bg-gray-800 border-gray-700 text-gray-400 hover:text-gray-200 hover:border-gray-500'
              }`}
            >
              🆓 Google (gemini-embedding-001)
            </button>
            <button
              onClick={() => setSettings(s => ({
                ...s,
                embedding_api_url: 'https://api.openai.com/v1/embeddings',
                embedding_model: 'text-embedding-3-small',
              }))}
              className={`flex-1 py-2 px-3 text-xs font-medium rounded-lg border transition-all ${
                settings.embedding_api_url === 'https://api.openai.com/v1/embeddings' && settings.embedding_model === 'text-embedding-3-small'
                  ? 'bg-indigo-600/20 border-indigo-600/50 text-indigo-300'
                  : 'bg-gray-800 border-gray-700 text-gray-400 hover:text-gray-200 hover:border-gray-500'
              }`}
            >
              💲 OpenAI ($0.02/M tokens)
            </button>
          </div>

          {settings.embedding_api_url.includes('google-embeddings') && (
            <div className="mb-4 px-3 py-2.5 bg-green-900/20 border border-green-800/40 rounded-lg text-xs text-green-400 space-y-1">
              <p className="font-semibold">Google Embeddings — Free tier</p>
              <p className="text-green-500">Uses your Google API key via a local proxy (no data leaves your machine to a third party other than Google). 1,500 requests/min on the free tier.</p>
              <p className="text-green-600">Set your Google API key in the field below (or leave blank to reuse the LLM key above).</p>
            </div>
          )}
          <div className="space-y-4">
            <div>
              <label className="block text-xs font-medium text-gray-400 mb-1.5">Embeddings API URL</label>
              <input
                type="text"
                value={settings.embedding_api_url}
                onChange={e => setSettings(s => ({ ...s, embedding_api_url: e.target.value }))}
                className="w-full bg-gray-800 border border-gray-700 rounded-lg px-3 py-2.5 text-sm text-white placeholder-gray-600 focus:outline-none focus:border-indigo-500 font-mono"
              />
            </div>

            <div>
              <label className="block text-xs font-medium text-gray-400 mb-1.5">Embedding Model</label>
              <input
                type="text"
                value={settings.embedding_model}
                onChange={e => setSettings(s => ({ ...s, embedding_model: e.target.value }))}
                className="w-full bg-gray-800 border border-gray-700 rounded-lg px-3 py-2.5 text-sm text-white placeholder-gray-600 focus:outline-none focus:border-indigo-500 font-mono"
              />
              <p className="text-xs text-gray-600 mt-1">
                Recommended: text-embedding-3-large (OpenAI) or text-embedding-ada-002
              </p>
            </div>

            <div>
              <label className="block text-xs font-medium text-gray-400 mb-1.5">
                Embeddings API Key
                <span className="text-gray-600 font-normal ml-2">(optional, uses LLM key if empty)</span>
              </label>
              <div className="relative">
                <input
                  type={showEmbedKey ? 'text' : 'password'}
                  value={settings.embedding_api_key}
                  onChange={e => setSettings(s => ({ ...s, embedding_api_key: e.target.value }))}
                  placeholder="Leave empty to use LLM API key"
                  className="w-full bg-gray-800 border border-gray-700 rounded-lg px-3 py-2.5 pr-10 text-sm text-white placeholder-gray-600 focus:outline-none focus:border-indigo-500 font-mono"
                />
                <button
                  onClick={() => setShowEmbedKey(!showEmbedKey)}
                  className="absolute right-3 top-1/2 -translate-y-1/2 text-gray-500 hover:text-gray-300"
                >
                  {showEmbedKey ? <EyeOff size={14} /> : <Eye size={14} />}
                </button>
              </div>
            </div>
          </div>
        </section>

        {/* Save Button */}
        <div className="flex items-center gap-3 pt-2">
          <button
            onClick={handleSave}
            disabled={saving}
            className={`flex items-center gap-2 px-6 py-2.5 rounded-lg text-sm font-semibold transition-all ${
              saving
                ? 'bg-gray-700 text-gray-400 cursor-not-allowed'
                : 'bg-indigo-600 hover:bg-indigo-500 text-white'
            }`}
          >
            {saving
              ? <Loader2 size={15} className="animate-spin" />
              : saved
              ? <CheckCircle2 size={15} />
              : <Save size={15} />}
            {saved ? 'Saved!' : saving ? 'Saving...' : 'Save Settings'}
          </button>

          {error && (
            <p className="text-xs text-red-400">{error}</p>
          )}
          {saved && (
            <p className="text-xs text-green-400 flex items-center gap-1">
              <CheckCircle2 size={12} /> Settings saved to .env
            </p>
          )}
        </div>

        <div className="bg-gray-900/50 border border-gray-800 rounded-xl p-4 text-xs text-gray-500 space-y-1">
          <p className="font-medium text-gray-400">Note</p>
          <p>Settings are saved to <code className="text-gray-400">Idea2Paper/.env</code> and are used by both the KG builder and the analysis pipeline.</p>
          <p>API keys are stored locally on your machine and never sent to any server other than the configured AI provider.</p>
        </div>
      </div>
    </div>
  )
}
