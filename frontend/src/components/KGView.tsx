import { useEffect, useRef, useState, useCallback } from 'react'
import * as d3 from 'd3'
import { Network, X, RefreshCw, Info } from 'lucide-react'
import { kgApi } from '../services/api'
import type { KGGraph, KGNode, KGEdge, Workspace } from '../types'

// ── Visual constants ──────────────────────────────────────────────────────────

const NODE_COLOR: Record<string, string> = {
  domain:  '#f59e0b',  // amber
  pattern: '#818cf8',  // indigo
  idea:    '#2dd4bf',  // teal
  paper:   '#60a5fa',  // blue
}

const NODE_RADIUS: Record<string, number> = {
  domain:  22,
  pattern: 14,
  idea:    9,
  paper:   5,
}

const EDGE_COLOR: Record<string, string> = {
  in_domain:        '#6b7280',
  uses_pattern:     '#818cf8',
  implements:       '#2dd4bf',
  belongs_to:       '#f59e0b',
  works_well_in:    '#f97316',
  similar_to_paper: '#34d399',
}

type NodeType = 'domain' | 'pattern' | 'idea' | 'paper'

interface Filters {
  domain:  boolean
  pattern: boolean
  idea:    boolean
  paper:   boolean
}

// ── Helpers ───────────────────────────────────────────────────────────────────

function nodeLabel(n: KGNode): string {
  const raw =
    (n as any).title ??
    (n as any).name ??
    (n as any).description ??
    n.id
  return typeof raw === 'string' && raw.length > 28 ? raw.slice(0, 26) + '…' : (raw ?? '')
}

function typeLabel(t: NodeType) {
  return { domain: 'Domain', pattern: 'Pattern', idea: 'Idea', paper: 'Paper' }[t]
}

// ── Detail panel ──────────────────────────────────────────────────────────────

function NodeDetail({ node, onClose }: { node: KGNode; onClose: () => void }) {
  const fields: [string, unknown][] = []

  if (node.node_type === 'paper') {
    fields.push(
      ['Title',    node.title],
      ['Domain',   node.domain],
      ['Idea',     node.idea],
      ['Sub-domains', node.sub_domains?.join(', ')],
      ['Pattern',  node.pattern_id],
    )
  } else if (node.node_type === 'pattern') {
    fields.push(
      ['Name',         node.name],
      ['Domain',       node.domain],
      ['Papers',       node.paper_count],
      ['Sub-domains',  node.sub_domains?.join(', ')],
      ['Rep. ideas',   node.summary?.representative_ideas?.slice(0, 2).join(' · ')],
      ['Problems',     node.summary?.common_problems?.slice(0, 2).join(' · ')],
      ['Approaches',   node.summary?.solution_approaches?.slice(0, 2).join(' · ')],
    )
  } else if (node.node_type === 'idea') {
    fields.push(
      ['Description',      node.description],
      ['Base problem',     node.base_problem],
      ['Solution pattern', node.solution_pattern],
      ['Application',      node.application],
      ['Domain',           node.domain],
    )
  } else if (node.node_type === 'domain') {
    fields.push(
      ['Name',        node.name],
      ['Papers',      node.paper_count],
      ['Sub-domains', node.sub_domains?.join(', ')],
    )
  }

  return (
    <div className="w-72 flex-shrink-0 bg-gray-900 border-l border-gray-800 flex flex-col overflow-hidden">
      {/* Header */}
      <div className="flex items-center justify-between px-4 py-3 border-b border-gray-800">
        <div className="flex items-center gap-2">
          <span
            className="w-2.5 h-2.5 rounded-full flex-shrink-0"
            style={{ background: NODE_COLOR[node.node_type] }}
          />
          <span className="text-xs font-semibold text-gray-400 uppercase tracking-wide">
            {typeLabel(node.node_type)}
          </span>
        </div>
        <button onClick={onClose} className="text-gray-500 hover:text-gray-300">
          <X size={14} />
        </button>
      </div>

      {/* Fields */}
      <div className="flex-1 overflow-y-auto px-4 py-3 space-y-3 text-xs">
        {fields.map(([label, val]) =>
          val ? (
            <div key={label}>
              <p className="text-gray-500 font-medium uppercase tracking-wide mb-0.5">{label}</p>
              <p className="text-gray-200 leading-relaxed break-words">{String(val)}</p>
            </div>
          ) : null,
        )}
      </div>

      {/* ID */}
      <div className="px-4 py-2 border-t border-gray-800">
        <p className="text-gray-600 text-xs font-mono truncate">{node.id}</p>
      </div>
    </div>
  )
}

// ── Main component ────────────────────────────────────────────────────────────

interface Props {
  workspace: Workspace
}

export default function KGView({ workspace }: Props) {
  const svgRef   = useRef<SVGSVGElement>(null)
  const wrapRef  = useRef<HTMLDivElement>(null)

  const [graph,        setGraph]        = useState<KGGraph | null>(null)
  const [loading,      setLoading]      = useState(true)
  const [error,        setError]        = useState('')
  const [selectedNode, setSelectedNode] = useState<KGNode | null>(null)
  const [filters,      setFilters]      = useState<Filters>({
    domain: true, pattern: true, idea: true, paper: true,
  })

  // ── Load data ────────────────────────────────────────────────────────────────

  const loadGraph = useCallback(() => {
    setLoading(true)
    setError('')
    setSelectedNode(null)
    kgApi.graph(workspace.id)
      .then(g => setGraph(g))
      .catch(e => setError(e.message))
      .finally(() => setLoading(false))
  }, [workspace.id])

  useEffect(() => { loadGraph() }, [loadGraph])

  // ── D3 force simulation ───────────────────────────────────────────────────

  useEffect(() => {
    if (!graph || !svgRef.current || !wrapRef.current) return

    const svg    = d3.select(svgRef.current)
    const width  = wrapRef.current.clientWidth
    const height = wrapRef.current.clientHeight

    svg.selectAll('*').remove()

    // Filter
    const visNodes = graph.nodes.filter(n => filters[n.node_type as NodeType])
    const nodeById = new Map(visNodes.map(n => [n.id, n]))
    const visEdges = graph.edges.filter(
      e => nodeById.has(e.source as string) && nodeById.has(e.target as string),
    )

    // D3 simulation nodes (mutable shallow copy)
    type SimNode = KGNode & d3.SimulationNodeDatum
    const simNodes: SimNode[] = visNodes.map(n => ({
      ...n,
      x: width  / 2 + (Math.random() - 0.5) * 300,
      y: height / 2 + (Math.random() - 0.5) * 300,
    }))
    const simById = new Map(simNodes.map(n => [n.id, n]))

    type SimLink = Omit<KGEdge, 'source' | 'target'> & d3.SimulationLinkDatum<SimNode>
    const simLinks: SimLink[] = visEdges
      .map(e => ({ ...e, source: simById.get(e.source as string)!, target: simById.get(e.target as string)! }))
      .filter(e => e.source && e.target)

    // ── zoom / pan ──────────────────────────────────────────────────────────
    const g    = svg.append('g')
    const zoom = d3.zoom<SVGSVGElement, unknown>()
      .scaleExtent([0.08, 5])
      .on('zoom', ev => g.attr('transform', ev.transform))
    svg.call(zoom)

    // Click background = deselect
    svg.on('click', () => setSelectedNode(null))

    // ── edges ───────────────────────────────────────────────────────────────
    const linkSel = g.append('g')
      .selectAll<SVGLineElement, SimLink>('line')
      .data(simLinks)
      .join('line')
      .attr('stroke', d => EDGE_COLOR[d.relation] ?? '#374151')
      .attr('stroke-width', 1)
      .attr('stroke-opacity', 0.4)

    // ── nodes ───────────────────────────────────────────────────────────────
    const nodeSel = g.append('g')
      .selectAll<SVGGElement, SimNode>('g')
      .data(simNodes)
      .join('g')
      .attr('cursor', 'pointer')
      .on('click', (ev, d) => { ev.stopPropagation(); setSelectedNode(d) })
      .call(
        d3.drag<SVGGElement, SimNode>()
          .on('start', (ev, d) => {
            if (!ev.active) sim.alphaTarget(0.3).restart()
            d.fx = d.x; d.fy = d.y
          })
          .on('drag',  (ev, d) => { d.fx = ev.x; d.fy = ev.y })
          .on('end',   (ev, d) => {
            if (!ev.active) sim.alphaTarget(0)
            d.fx = null; d.fy = null
          }),
      )

    nodeSel.append('circle')
      .attr('r',            d => NODE_RADIUS[d.node_type] ?? 5)
      .attr('fill',         d => NODE_COLOR[d.node_type])
      .attr('fill-opacity', 0.88)
      .attr('stroke',       d => NODE_COLOR[d.node_type])
      .attr('stroke-width', 1.5)

    // Labels: pattern + domain + idea (not paper — too many)
    nodeSel.filter(d => d.node_type !== 'paper')
      .append('text')
      .attr('dy',           d => (NODE_RADIUS[d.node_type] ?? 9) + 11)
      .attr('text-anchor',  'middle')
      .attr('font-size',    d => d.node_type === 'domain' ? '11px' : '9px')
      .attr('font-weight',  d => d.node_type === 'domain' ? '600' : '400')
      .attr('fill',         d => NODE_COLOR[d.node_type])
      .attr('pointer-events', 'none')
      .text(d => nodeLabel(d))

    // ── simulation ──────────────────────────────────────────────────────────
    const sim = d3.forceSimulation<SimNode>(simNodes)
      .force(
        'link',
        d3.forceLink<SimNode, SimLink>(simLinks)
          .id(d => d.id)
          .distance(d => {
            const st = (d.source as SimNode).node_type
            const tt = (d.target as SimNode).node_type
            if (st === 'domain' || tt === 'domain') return 140
            if (st === 'pattern' || tt === 'pattern') return 80
            return 45
          }),
      )
      .force(
        'charge',
        d3.forceManyBody<SimNode>().strength(d => {
          if (d.node_type === 'domain')  return -600
          if (d.node_type === 'pattern') return -250
          if (d.node_type === 'idea')    return -120
          return -40
        }),
      )
      .force('center',  d3.forceCenter(width / 2, height / 2))
      .force('collide', d3.forceCollide<SimNode>()
        .radius(d => (NODE_RADIUS[d.node_type] ?? 5) + 6))

    sim.on('tick', () => {
      linkSel
        .attr('x1', d => (d.source as SimNode).x ?? 0)
        .attr('y1', d => (d.source as SimNode).y ?? 0)
        .attr('x2', d => (d.target as SimNode).x ?? 0)
        .attr('y2', d => (d.target as SimNode).y ?? 0)

      nodeSel.attr('transform', d => `translate(${d.x ?? 0},${d.y ?? 0})`)
    })

    return () => { sim.stop() }
  }, [graph, filters])

  // ── counts ────────────────────────────────────────────────────────────────
  const counts = graph
    ? (['domain', 'pattern', 'idea', 'paper'] as NodeType[]).reduce(
        (acc, t) => ({ ...acc, [t]: graph.nodes.filter(n => n.node_type === t).length }),
        {} as Record<NodeType, number>,
      )
    : null

  // ── render ────────────────────────────────────────────────────────────────
  return (
    <div className="flex flex-col h-full bg-gray-950">
      {/* Toolbar */}
      <div className="flex items-center justify-between px-6 py-3 border-b border-gray-800 flex-shrink-0">
        <div className="flex items-center gap-3">
          <Network size={16} className="text-indigo-400" />
          <span className="text-sm font-semibold text-white">Knowledge Graph</span>
          {counts && (
            <span className="text-xs text-gray-500">
              {graph!.nodes.length} nodes · {graph!.edges.length} edges
            </span>
          )}
        </div>

        <div className="flex items-center gap-3">
          {/* Filter chips */}
          {counts && (['domain', 'pattern', 'idea', 'paper'] as NodeType[]).map(t => (
            <button
              key={t}
              onClick={() => setFilters(f => ({ ...f, [t]: !f[t] }))}
              className={`flex items-center gap-1.5 px-2.5 py-1 rounded-full text-xs font-medium border transition-all ${
                filters[t]
                  ? 'border-transparent text-gray-900'
                  : 'bg-transparent text-gray-600 border-gray-700 hover:border-gray-500'
              }`}
              style={filters[t] ? { background: NODE_COLOR[t] } : {}}
            >
              <span
                className="w-1.5 h-1.5 rounded-full"
                style={{ background: filters[t] ? 'rgba(0,0,0,0.3)' : NODE_COLOR[t] }}
              />
              {typeLabel(t)}
              {counts[t] > 0 && <span className="opacity-70">{counts[t]}</span>}
            </button>
          ))}

          <button
            onClick={loadGraph}
            className="text-gray-500 hover:text-gray-300 p-1 rounded transition-colors"
            title="Reload"
          >
            <RefreshCw size={14} />
          </button>
        </div>
      </div>

      {/* Body */}
      <div className="flex flex-1 overflow-hidden">
        {/* Canvas */}
        <div ref={wrapRef} className="flex-1 relative overflow-hidden">
          {loading && (
            <div className="absolute inset-0 flex items-center justify-center bg-gray-950/80 z-10">
              <div className="flex flex-col items-center gap-3">
                <div className="w-8 h-8 border-2 border-indigo-500 border-t-transparent rounded-full animate-spin" />
                <p className="text-sm text-gray-400">Loading knowledge graph…</p>
              </div>
            </div>
          )}

          {error && (
            <div className="absolute inset-0 flex items-center justify-center z-10">
              <div className="text-center">
                <p className="text-sm text-red-400 mb-3">{error}</p>
                <button
                  onClick={loadGraph}
                  className="px-4 py-2 bg-indigo-600 text-white text-sm rounded-lg hover:bg-indigo-500"
                >
                  Retry
                </button>
              </div>
            </div>
          )}

          {!loading && !error && graph && graph.nodes.length === 0 && (
            <div className="absolute inset-0 flex items-center justify-center z-10">
              <div className="text-center text-gray-500">
                <Info size={24} className="mx-auto mb-2 opacity-50" />
                <p className="text-sm">No knowledge graph found.</p>
                <p className="text-xs mt-1">Build the KG in the Library tab first.</p>
              </div>
            </div>
          )}

          <svg
            ref={svgRef}
            className="w-full h-full"
            style={{ display: loading || error ? 'none' : 'block' }}
          />

          {/* Legend */}
          {!loading && !error && graph && graph.nodes.length > 0 && (
            <div className="absolute bottom-4 left-4 bg-gray-900/90 border border-gray-800 rounded-lg px-3 py-2 text-xs space-y-1">
              {(['domain', 'pattern', 'idea', 'paper'] as NodeType[]).map(t => (
                <div key={t} className="flex items-center gap-2">
                  <span className="w-2 h-2 rounded-full" style={{ background: NODE_COLOR[t] }} />
                  <span className="text-gray-400">{typeLabel(t)}</span>
                </div>
              ))}
              <p className="text-gray-600 mt-1 border-t border-gray-800 pt-1">
                Scroll to zoom · Drag to pan
              </p>
            </div>
          )}
        </div>

        {/* Detail panel */}
        {selectedNode && (
          <NodeDetail node={selectedNode} onClose={() => setSelectedNode(null)} />
        )}
      </div>
    </div>
  )
}
