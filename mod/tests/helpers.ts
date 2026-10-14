// Test helpers: a synthetic full-year payload built from the fixture, and tree readers.
import type { Activity } from '../types'
import { FIXTURE } from './contract.gen'

const day = (i: number) => new Date(Date.UTC(2025, 9, 19) + i * 86400000).toISOString().slice(0, 10)

export function yearPayload(): Activity {
  const y = structuredClone(FIXTURE)
  y.terminal.heatmap.weeks = 52
  y.terminal.heatmap.days = Array.from({ length: 364 }, (_, i) => ({ date: day(i), count: (i * 37) % 900, level: (i * 7) % 5, future: i > 360 }))
  y.desktop.heatmap.days = Array.from({ length: 182 }, (_, i) => ({ date: day(182 + i), count: (i * 37) % 900, lightness: i % 3 === 0 ? null : ([72, 64, 56, 48][i % 4] as number), future: i > 178 }))
  const models = Array.from({ length: 12 }, (_, i) => ({ model: `claude-model-${i}`, display_name: `Model ${i}`, tokens: 1000000 * (12 - i), input: 1000 * i, output: 20000 * i, cache_read: 900000 * (12 - i), cache_write: 10000 * i, share_pct: (100 / 12).toFixed(1) }))
  for (const r of Object.values(y.terminal.ranges)) {
    r.models = models
    r.daily_model_tokens = Array.from({ length: 365 }, (_, i) => ({ date: day(i), tokens_by_model: Object.fromEntries(models.map((m, k) => [m.model, (i + 1) * (k + 1) * 1000])) }))
  }
  for (const r of Object.values(y.desktop.ranges)) {
    r.models = models
    r.chart_days = Array.from({ length: 182 }, (_, i) => ({ date: day(182 + i), tokens_by_model: Object.fromEntries(models.map((m, k) => [m.model, (i + 1) * (k + 1) * 1000])) }))
  }
  y.plus.per_day = Array.from({ length: 365 }, (_, i) => ({ date: day(i), sessions: i % 9, messages: i * 11, tokens: i * 100000, active_hours: (i % 12) / 2, provenance: 'measured' as const }))
  return y
}

// Every string a drawn tree holds (children, labels, Svg sources and alts), in order.
export function texts(node: unknown, out: string[] = []): string[] {
  if (typeof node === 'string') out.push(node)
  else if (typeof node === 'number') out.push(String(node))
  else if (Array.isArray(node)) for (const n of node) texts(n, out)
  else if (node && typeof node === 'object') {
    const props = (node as { props?: Record<string, unknown> }).props ?? {}
    for (const k of ['label', 'source', 'alt']) if (typeof props[k] === 'string') out.push(props[k] as string)
    texts((node as { children?: unknown }).children ?? props.children, out)
  }
  return out
}

// Node count and depth of a drawn tree.
export function measure(node: unknown, depth = 1): { nodes: number; depth: number } {
  if (Array.isArray(node)) return node.reduce((a: { nodes: number; depth: number }, n) => { const m = measure(n, depth); return { nodes: a.nodes + m.nodes, depth: Math.max(a.depth, m.depth) } }, { nodes: 0, depth })
  if (node && typeof node === 'object') {
    const n = node as { children?: unknown; props?: { children?: unknown } }
    const kids = measure(n.children ?? n.props?.children ?? [], depth + 1)
    return { nodes: 1 + kids.nodes, depth: Math.max(depth, kids.depth) }
  }
  return { nodes: node === null || node === undefined || node === false ? 0 : 1, depth }
}
