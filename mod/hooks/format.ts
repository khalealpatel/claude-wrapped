// format.ts - pure builders: activity.v1 payload in, drawable lines (terminal) or SVG markup
// (desktop) out. No `$`, no clock, no I/O: every number comes from the payload, and every
// character, color and string from reference/REFERENCE_SPEC.md (row ids cited inline).

import type { Activity, CopyState, Line, ModelRow, Range, Seg, TerminalRange } from '../types'

// ─── shared ─────────────────────────────────────────────────────────────────

const MONTHS = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec']
const seg = (t: string, style: Omit<Seg, 't'> = {}): Seg => ({ t, ...style })
const width = (line: Line): number => line.reduce((n, s) => n + [...s.t].length, 0)
export const lineText = (line: Line): string => line.map(s => s.t).join('')

// T-e1: Intl compact, exactly one fraction digit at 1000 and above, lowercased.
const compactLo = new Intl.NumberFormat('en-US', { notation: 'compact', maximumFractionDigits: 1, minimumFractionDigits: 1 })
const compactSm = new Intl.NumberFormat('en-US', { notation: 'compact', maximumFractionDigits: 1, minimumFractionDigits: 0 })
export function fs(n: number): string {
  return (n >= 1000 ? compactLo : compactSm).format(n).toLowerCase()
}

// T-e3: durations.
export function duration(ms: number): string {
  if (ms < 60000) {
    if (ms === 0) return '0s'
    if (ms < 1) return `${(ms / 1000).toFixed(1)}s`
    return `${Math.floor(ms / 1000)}s`
  }
  let d = Math.floor(ms / 86400000), h = Math.floor((ms % 86400000) / 3600000), m = Math.floor((ms % 3600000) / 60000), s = Math.round((ms % 60000) / 1000)
  if (s === 60) { s = 0; m++ }
  if (m === 60) { m = 0; h++ }
  if (h === 24) { h = 0; d++ }
  if (d > 0) return `${d}d ${h}h ${m}m`
  if (h > 0) return `${h}h ${m}m ${s}s`
  if (m > 0) return `${m}m ${s}s`
  return `${s}s`
}

// T-e4 / D-e7: "Aug 25" from a YYYY-MM-DD key (the key is already the right calendar day).
export function dayLabel(key: string): string {
  const [, mm, dd] = key.split('-').map(Number)
  return `${MONTHS[(mm ?? 1) - 1]} ${dd}`
}

// D-e2: desktop token formatter.
export function nf(n: number): string {
  const strip = (s: string) => (s.endsWith('.0') ? s.slice(0, -2) : s)
  if (n >= 1e9) return `${strip((n / 1e9).toFixed(1))}B`
  if (n >= 1e6) { const v = Number((n / 1e6).toFixed(1)); return v >= 1e3 ? `${strip((n / 1e9).toFixed(1))}B` : `${strip(v.toFixed(1))}M` }
  if (n >= 1e3) { const v = Number((n / 1e3).toFixed(1)); return v >= 1e3 ? `${strip((n / 1e6).toFixed(1))}M` : `${strip(v.toFixed(1))}k` }
  return String(n)
}
const grouped = new Intl.NumberFormat('en-US')

export const displayName = (m: ModelRow | undefined, id: string | null): string => m?.display_name ?? id ?? ''

// ─── terminal (REFERENCE_SPEC T-a..T-h) ────────────────────────────────────

const GLYPH = ['·', '░', '▒', '▓', '█'] // T-b8
const HEAT = '#da7756' // T-b9
const LEVEL0 = 'ansi256(8)' // T-b9: the built-in's SGR 90 slot (FEASIBILITY NEAR)
const RANGE_LABEL: Record<Range, string> = { all: 'All time', '7d': 'Last 7 days', '30d': 'Last 30 days' } // T-d3
const RANGE_ORDER: Range[] = ['all', '7d', '30d'] // T-f1
export const nextRange = (r: Range): Range => RANGE_ORDER[(RANGE_ORDER.indexOf(r) + 1) % RANGE_ORDER.length] as Range

function truncate(line: Line, w: number): Line {
  if (width(line) <= w) return line
  const out: Line = []
  let left = w - 1
  for (const s of line) {
    const cs = [...s.t]
    if (cs.length <= left) { out.push(s); left -= cs.length; continue }
    if (left > 0) out.push({ ...s, t: cs.slice(0, left).join('') })
    break
  }
  const last = out[out.length - 1]
  out.push({ ...(last ?? {}), t: '…' })
  return out
}
const pad = (line: Line, w: number): Line => { const n = width(line); return n < w ? [...line, seg(' '.repeat(w - n))] : line }

// T-g3, measured (tmux, 2.1.295, 40 to 200 columns): the stats body is the terminal width minus
// 4 (2 cells in on each side). Two columns of `base` cells 4 apart keep `base` while they fit;
// below that both shrink as flex items with equal bases do: the left gets ceil((body - 4) / 2),
// the right the rest. Overview tiles (base 28) start shrinking below 64 columns, the Models
// columns (base 36) below 80.
export const bodyWidth = (columns: number): number => Math.max(1, columns - 4)
export function columnWidths(columns: number, base: number): [number, number] {
  const body = bodyWidth(columns)
  if (2 * base + 4 <= body) return [base, base]
  const left = Math.max(1, Math.ceil((body - 4) / 2))
  return [left, Math.max(1, body - 4 - left)]
}
// T-a8: a row of two columns 4 apart, each cut with an ellipsis at its edge.
function pair(a: Line | null, b: Line | null, cols: [number, number]): Line {
  const left = a ? truncate(a, cols[0]) : []
  if (!b) return left
  return [...pad(left, cols[0]), seg('    '), ...truncate(b, cols[1])]
}
// Word wrap at `w` cells, as the engine's text wrap does: breaks at spaces, a word longer than
// the line is split; styles are kept per character.
function wrap(line: Line, w: number): Line[] {
  if (width(line) <= w) return [line]
  const cells: Seg[] = line.flatMap(s => [...s.t].map(ch => ({ ...s, t: ch })))
  const words: Seg[][] = []
  let cur: Seg[] = []
  for (const c of cells) { if (c.t === ' ') { if (cur.length) words.push(cur); words.push([c]); cur = [] } else cur.push(c) }
  if (cur.length) words.push(cur)
  const rows: Seg[][] = [[]]
  for (const word of words) {
    let row = rows[rows.length - 1]!
    if (word.length === 1 && word[0]!.t === ' ') { if (row.length > 0 && row.length < w) row.push(word[0]!); continue }
    if (row.length + word.length > w && row.length > 0) { while (row.length && row[row.length - 1]!.t === ' ') row.pop(); row = []; rows.push(row) }
    for (const c of word) { if (row.length === w) { row = []; rows.push(row) } row.push(c) }
  }
  return rows.map(r => r.reduce<Line>((out, c) => { const last = out[out.length - 1]; if (last && last.c === c.c && last.b === c.b && last.d === c.d && last.bg === c.bg) last.t += c.t; else out.push({ ...c }); return out }, []))
}

export function tabsLine(tab: 'overview' | 'models'): Line {
  const on = { b: true as const, c: 'inverseText', bg: 'claude' }
  return tab === 'overview' ? [seg(' Overview ', on), seg('  Models ')] : [seg(' Overview  '), seg(' Models ', on)]
}

export function rangeLine(range: Range): Line {
  const out: Line = []
  RANGE_ORDER.forEach((r, i) => {
    if (i > 0) out.push(seg(' · ', { d: true }))
    out.push(r === range ? seg(RANGE_LABEL[r], { b: true, c: 'claude' }) : seg(RANGE_LABEL[r], { d: true }))
  })
  return out
}

// T-b: the heatmap, last min(52, max(10, columns - 4)) weeks of the payload's 52.
export function heatmapLines(a: Activity, columns: number): Line[] {
  const all = a.terminal.heatmap
  const weeks = Math.min(all.weeks, Math.max(10, columns - 4))
  const days = all.days.slice((all.weeks - weeks) * 7)
  const months: number[] = []
  let prev = -1
  for (let w = 0; w < weeks; w++) {
    const d = days[w * 7]
    if (!d) continue
    const mo = Number(d.date.slice(5, 7)) - 1
    if (mo !== prev) { months.push(mo); prev = mo }
  }
  const each = Math.floor(weeks / Math.max(months.length, 1))
  const lines: Line[] = [[seg('    ' + months.map(mo => (MONTHS[mo] ?? '').padEnd(each)).join(''))]]
  const names = ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat']
  for (let row = 0; row < 7; row++) {
    const label = [1, 3, 5].includes(row) ? (names[row] ?? '').padEnd(3) : '   '
    const line: Line = [seg(label + ' ')]
    for (let w = 0; w < weeks; w++) {
      const c = days[w * 7 + row]
      if (!c) continue
      const s = c.future ? seg(' ') : seg(GLYPH[c.level] ?? '·', { c: c.level === 0 ? LEVEL0 : HEAT })
      const last = line[line.length - 1]
      if (last && last.c === s.c && last !== line[0]) last.t += s.t
      else line.push(s)
    }
    lines.push(line)
  }
  lines.push([])
  const legend: Line = [seg('    Less ')]
  GLYPH.slice(1).forEach((g, i) => { if (i > 0) legend.push(seg(' ')); legend.push(seg(g, { c: HEAT })) })
  legend.push(seg(' More'))
  lines.push(legend)
  return lines
}

const days = (n: number) => (n === 1 ? 'day' : 'days')

// T-a6 / T-a7: the Overview body for one range (heatmap is passed in: it is all-time).
export function overviewLines(a: Activity, range: Range, columns: number, pickFact: (n: number) => number): Line[] {
  const r = a.terminal.ranges[range]
  const allDaily = a.terminal.ranges.all.active_days.value
  const out: Line[] = []
  if (typeof allDaily === 'number' && allDaily > 0) { out.push(...heatmapLines(a, columns)); out.push([]) }
  out.push(rangeLine(range), [])
  const v = (x: { value: unknown }) => x.value
  const fav = r.favorite_model.value as string | null
  const favRow = r.models.find(m => m.model === fav)
  const total = v(r.tokens.total) as number
  const cols = columnWidths(columns, 28)
  out.push(pair(fav ? [seg('Favorite model: '), seg(displayName(favRow, fav), { c: 'claude', b: true })] : null, [seg('Total tokens: '), seg(fs(total), { c: 'claude' })], cols))
  out.push([])
  const longest = v(r.longest_session_ms) as number | null
  out.push(pair([seg('Sessions: '), seg(fs(v(r.sessions) as number), { c: 'claude' })], longest !== null ? [seg('Longest session: '), seg(duration(longest), { c: 'claude' })] : null, cols))
  const ls = v(r.longest_streak) as number
  out.push(pair([seg('Active days: '), seg(String(v(r.active_days)), { c: 'claude' }), seg(`/${v(r.days_denominator)}`, { c: 'subtle' })], [seg('Longest streak: '), seg(String(ls), { c: 'claude', b: true }), seg(` ${days(ls)}`)], cols))
  const peak = v(r.most_active_day) as string | null
  const cs = a.terminal.current_streak.value as number
  out.push(pair(peak ? [seg('Most active day: '), seg(dayLabel(peak), { c: 'claude' })] : [], [seg('Current streak: '), seg(String(cs), { c: 'claude', b: true }), seg(` ${days(cs)}`)], cols))
  // T-d2: one line, cut with an ellipsis at the body edge (measured below 70 columns)
  if (total > 0) out.push(truncate([seg(`Input ${fs(v(r.tokens.input) as number)} · Output ${fs(v(r.tokens.output) as number)} · Cache read ${fs(v(r.tokens.cache_read) as number)} · Cache write ${fs(v(r.tokens.cache_write) as number)}`, { c: 'subtle' })], bodyWidth(columns)))
  const facts = r.fun_fact_candidates
  if (facts.length > 0) { const f = facts[pickFact(facts.length)]; if (f) out.push([], [seg(f.text, { c: 'suggestion' })]) }
  return out
}

// asciichart's line plot (MIT), reimplemented: series colors per T-c9, labels per T-e6.
function plot(series: number[][], colors: string[], height: number): Line[] {
  let min = series[0]?.[0] ?? 0, max = min
  for (const s of series) for (const x of s) { min = Math.min(min, x); max = Math.max(max, x) }
  const range = Math.abs(max - min), offset = 3
  const ratio = range !== 0 ? height / range : 1
  const lo = Math.round(min * ratio), hi = Math.round(max * ratio), rows = Math.abs(hi - lo)
  let w = 0; for (const s of series) w = Math.max(w, s.length); w += offset
  const label = (q: number) => {
    let o: string
    if (q >= 999950000) o = (q / 1e9).toFixed(1) + 'B'
    else if (q >= 1e6) o = (q / 1e6).toFixed(1) + 'M'
    else if (q >= 1000) o = (q / 1000).toFixed(0) + 'k'
    else o = q.toFixed(0)
    return o.padStart(6)
  }
  const grid: Seg[][] = Array.from({ length: rows + 1 }, () => Array.from({ length: w }, () => seg(' ')))
  for (let y = lo; y <= hi; ++y) {
    const text = label(rows > 0 ? max - ((y - lo) * range) / rows : y)
    const row = grid[y - lo]!
    row[Math.max(offset - text.length, 0)] = seg(text)
    row[offset - 1] = seg(y === 0 ? '┼' : '┤')
  }
  series.forEach((s, i) => {
    const c = colors[i % colors.length]
    const at = (y: number, x: number, ch: string) => { const row = grid[rows - y]; if (row) row[x] = seg(ch, c ? { c } : {}) }
    at(Math.round((s[0] ?? 0) * ratio) - lo, offset - 1, '┼')
    for (let x = 0; x < s.length - 1; x++) {
      const y0 = Math.round((s[x] ?? 0) * ratio) - lo, y1 = Math.round((s[x + 1] ?? 0) * ratio) - lo
      if (y0 === y1) at(y0, x + offset, '─')
      else {
        at(y1, x + offset, y0 > y1 ? '╰' : '╭')
        at(y0, x + offset, y0 > y1 ? '╮' : '╯')
        for (let y = Math.min(y0, y1) + 1; y < Math.max(y0, y1); y++) at(y, x + offset, '│')
      }
    }
  })
  return grid.map(row => {
    const line: Line = []
    for (const s of row) { const last = line[line.length - 1]; if (last && last.c === s.c) last.t += s.t; else line.push({ ...s }) }
    return line
  })
}

// T-a11 / T-g2: the Models chart block (null when the built-in draws none).
export function chartLines(r: TerminalRange, columns: number): Line[] | null {
  const daysIn = r.daily_model_tokens
  if (daysIn.length < 2 || r.models.length === 0) return null
  const points = Math.min(52, Math.max(20, columns - 7))
  let k = daysIn
  if (daysIn.length >= points) k = daysIn.slice(-points)
  else { const q = Math.floor(points / daysIn.length); k = []; for (const d of daysIn) for (let i = 0; i < q; i++) k.push(d) }
  const palette = ['suggestion', 'success', 'warning']
  const series: number[][] = [], legend: { name: string; c: string }[] = []
  for (const m of r.models.slice(0, 3)) {
    const s = k.map(d => d.tokens_by_model[m.model] ?? 0)
    if (s.some(x => x > 0)) { series.push(s); legend.push({ name: m.display_name ?? m.model, c: palette[(series.length - 1) % palette.length] as string }) }
  }
  if (series.length === 0) return null
  const out: Line[] = [[seg('Tokens per Day', { b: true })], ...plot(series, legend.map(l => l.c), 8)]
  // x-axis labels
  const n = Math.min(4, Math.max(2, Math.floor(k.length / 8)))
  const step = Math.floor((k.length - 6) / (n - 1)) || 1
  let text = ' '.repeat(7), at = 0
  for (let i = 0; i < n; i++) {
    const pos = Math.min(i * step, k.length - 1)
    const lab = dayLabel(k[pos]?.date ?? '')
    text += ' '.repeat(Math.max(1, pos - at)) + lab
    at = pos + lab.length
  }
  out.push([seg(text, { c: 'subtle' })])
  const lg: Line = []
  legend.forEach((l, i) => { if (i > 0) lg.push(seg(' · ')); lg.push(seg('●', { c: l.c }), seg(` ${l.name}`)) })
  out.push(lg)
  return out
}

// T-a13 in a column `col` cells wide: the bullet holds 2 cells, the name and share wrap beside
// it; the In and Cache lines are cut with an ellipsis (measured at 40 to 70 columns).
function modelBlock(m: ModelRow, col: number): Line[] {
  const head = wrap([seg(m.display_name ?? m.model, { b: true }), seg(' '), seg(`(${m.share_pct}%)`, { c: 'subtle' })], Math.max(1, col - 2))
  return [
    ...head.map((l, i) => [seg(i === 0 ? '● ' : '  '), ...l]),
    [seg(`  In: ${fs(m.input)} · Out: ${fs(m.output)}`, { c: 'subtle' })],
    [seg(`  Cache: ${fs(m.cache_read)} read · ${fs(m.cache_write)} write`, { c: 'subtle' })],
  ]
}

// T-a11..T-a14: the Models body for one range and scroll offset.
export function modelsLines(a: Activity, range: Range, columns: number, offset: number): Line[] {
  const r = a.terminal.ranges[range]
  if (r.models.length === 0) return [[seg('No model usage data available', { c: 'subtle' })]] // T-h6
  const out: Line[] = []
  const chart = chartLines(r, columns)
  if (chart) out.push(...chart, [])
  out.push(rangeLine(range), [])
  const shown = r.models.slice(offset, offset + 4)
  const half = Math.ceil(shown.length / 2)
  const cols = columnWidths(columns, 36)
  const left = shown.slice(0, half).flatMap(m => modelBlock(m, cols[0])), right = shown.slice(half).flatMap(m => modelBlock(m, cols[1]))
  for (let i = 0; i < Math.max(left.length, right.length); i++) out.push(pair(left[i] ?? (right[i] ? [] : null), right[i] ?? null, cols))
  if (r.models.length > 4) {
    const up = offset > 0 ? '↑' : ' ', down = offset < r.models.length - 4 ? '↓' : ' '
    out.push([], [seg(`${up} ${down} ${offset + 1}-${Math.min(offset + 4, r.models.length)} of ${r.models.length} models (↑/↓ to scroll)`, { c: 'subtle' })])
  }
  return out
}

// T-a10: the footer, and for 2 s after ctrl+s what the copy did.
const COPY_NOTE: Record<CopyState, string> = { idle: '', copying: ' · copying…', copied: ' · copied!', failed: ' · copy failed' }
export const footer = (copy: CopyState = 'idle'): Line => [seg('  '), seg(`↑ tabs · r to cycle dates · ctrl+s to copy${COPY_NOTE[copy]}`, { d: true })]
export const FOOTER: Line = footer()

// The whole identical region, inner tab row to footer (T-a6, T-a11; blank rows as captured).
export function terminalScreen(a: Activity, tab: 'overview' | 'models', range: Range, columns: number, offset: number, pickFact: (n: number) => number, copy: CopyState = 'idle'): Line[] {
  if ((a.terminal.ranges.all.sessions.value as number) === 0) return [[], [seg('No stats available yet. Start using Claude Code!', { c: 'warning' })]] // T-h3
  const body = tab === 'overview' ? overviewLines(a, range, columns, pickFact) : modelsLines(a, range, columns, offset)
  return [tabsLine(tab), [], [], ...body, [], footer(copy)]
}

// Rows the pane needs to show a screen whole at this width: each line takes as many rows as its
// wrap at the body width does (the pane asks for at least the 30 of T-a6 / T-a11).
export const rowsFor = (lines: Line[], columns: number): number => lines.reduce((n, l) => n + Math.max(1, Math.ceil(width(l) / bodyWidth(columns))), 0)

// T-d12, as text (FEASIBILITY: the built-in copies a PNG; no plugin API writes an image, so the
// same content goes to the clipboard as text). Overview: 56-column heatmap, the paired rows, the
// breakdown and fun fact, the range line, `/stats` right-aligned at column 70; Models: the drawn
// chart and model list, `/stats` at column 80. Every value comes from the payload.
export function copyText(a: Activity, tab: 'overview' | 'models', range: Range, offset: number, pickFact: (n: number) => number): string {
  const r = a.terminal.ranges[range]
  const plain = (ls: Line[]) => ls.map(lineText)
  const right = (w: number) => ' '.repeat(Math.max(0, w - '/stats'.length)) + '/stats'
  if (tab === 'models') return [...plain(modelsLines(a, range, 84, offset)), '', right(80)].join('\n')
  const v = (x: { value: unknown }) => x.value
  const row = (l: string, rr: string) => l.padEnd(34) + rr
  const longest = v(r.longest_session_ms) as number | null
  const peak = v(r.peak_hour) as number | null
  const fav = r.favorite_model.value as string | null
  const cs = a.terminal.current_streak.value as number, ls = v(r.longest_streak) as number
  const lines = [
    ...plain(heatmapLines(a, 60)), '',
    row(`Favorite model: ${fav ? displayName(r.models.find(m => m.model === fav), fav) : 'N/A'}`, `Total tokens: ${fs(v(r.tokens.total) as number)}`),
    row(`Sessions: ${fs(v(r.sessions) as number)}`, `Longest session: ${longest !== null ? duration(longest) : 'N/A'}`),
    row(`Current streak: ${cs} ${days(cs)}`, `Longest streak: ${ls} ${days(ls)}`),
    row(`Active days: ${v(r.active_days)}/${v(r.days_denominator)}`, `Peak hour: ${peak !== null ? `${peak}:00-${peak + 1}:00` : 'N/A'}`),
  ]
  if ((v(r.tokens.total) as number) > 0) lines.push(`Input ${fs(v(r.tokens.input) as number)} · Output ${fs(v(r.tokens.output) as number)} · Cache read ${fs(v(r.tokens.cache_read) as number)} · Cache write ${fs(v(r.tokens.cache_write) as number)}`)
  const facts = r.fun_fact_candidates
  const f = facts.length > 0 ? facts[pickFact(facts.length)] : undefined
  if (f) lines.push('', f.text)
  lines.push('', range === 'all' ? `Stats from the last ${v(r.days_denominator)} days` : `Stats from the last ${range === '7d' ? 7 : 30} days`, right(70))
  return lines.join('\n')
}
export const errorScreen = (message: string): Line[] => [[], [seg(`Failed to load stats: ${message}`, { c: 'error' })]] // T-h4
export const loadingScreen: Line[] = [[], [seg('·', { c: 'claude' }), seg(' Loading your Claude Code stats…')]] // T-h1 (static glyph: NEAR)

// ─── band (FEASIBILITY section 6) ──────────────────────────────────────────

export function bandLine(a: Activity, columns: number): Line {
  const cells = a.terminal.heatmap.days.filter(d => !d.future).slice(-7)
  const strip: Line = cells.map(c => seg(GLYPH[c.level] ?? '·', { c: c.level === 0 ? LEVEL0 : HEAT }))
  const cs = a.terminal.current_streak.value as number
  const today = a.plus.per_day.find(d => d.date === a.today.local_date)
  const line: Line = [...strip, seg('  Current streak: '), seg(String(cs), { c: 'claude', b: true }), seg(` ${days(cs)}`)]
  // per_day lists only days with records, so a missing today is drawn as the contract's unknown,
  // never as a number the mod made up (activity.v1: unknown is the string UNKNOWN, never 0).
  if (columns >= 40) line.push(seg('  Today: '), ...(today ? [seg(fs(today.tokens), { c: 'claude' }), seg(' tokens')] : [seg('UNKNOWN', { c: 'subtle' })]))
  if (columns >= 72) line.push(seg('  All time: '), seg(fs(a.terminal.ranges.all.tokens.total.value as number), { c: 'claude' }))
  return line
}

// ─── desktop card as SVG (REFERENCE_SPEC D-a..D-h; dark palette as measured) ─

const DK = { card: 'rgb(33,33,33)', tile: 'rgb(55,55,55)', primary: 'rgb(240,239,236)', muted: 'rgb(137,135,130)', secondary: 'rgb(195,194,184)' }
const esc = (s: string) => s.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;')
const FONT = `font-family="-apple-system, BlinkMacSystemFont, 'Segoe UI', sans-serif"`
const W = 480, PAD = 12
const SVG_MAX = 130000 // under the engine's 131,072-character Svg bound
const tooLarge = (h: number) => `<svg xmlns="http://www.w3.org/2000/svg" width="${W}" height="${h}" ${FONT}><rect width="${W}" height="${h}" rx="8" fill="${DK.card}"/><text x="${PAD}" y="24" font-size="12" fill="${DK.muted}">Too much data to draw here</text></svg>`

function hourLabel(h: number | null): string {
  if (h === null) return '—' // D-d3 VERBATIM
  const ap = h < 12 ? 'AM' : 'PM'
  return `${h % 12 === 0 ? 12 : h % 12} ${ap}`
}

export function desktopOverviewSvg(a: Activity, range: Range, pickBook: (n: number) => number): { source: string; height: number } {
  const d = a.desktop, r = d.ranges[range]
  const fav = r.favorite_model.value as string | null
  const favRow = r.models.find(m => m.model === fav)
  const tiles: [string, string, boolean][] = [
    ['Sessions', grouped.format(r.sessions.value as number), false],
    ['Messages', grouped.format(r.messages.value as number), false],
    ['Total tokens', nf(r.total_tokens.value as number), false],
    ['Active days', String(r.active_days.value), false],
    ['Peak hour', hourLabel(d.peak_hour.value as number | null), false],
    ['Favorite model', fav ? displayName(favRow, fav) : '—', true], // D-d3 VERBATIM
  ]
  const inner = W - 2 * PAD, gap = 4, tw = (inner - 2 * gap) / 3, th = 44
  let y = 8, body = ''
  tiles.forEach(([label, value, small], i) => {
    const x = PAD + (i % 3) * (tw + gap), ty = y + Math.floor(i / 3) * (th + gap)
    body += `<rect x="${x}" y="${ty}" width="${tw}" height="${th}" rx="5" fill="${DK.tile}"/>`
    body += `<text x="${x + 4}" y="${ty + 17}" font-size="12" fill="${DK.muted}">${esc(label)}</text>`
    body += `<text x="${x + 4}" y="${ty + 36}" font-size="${small ? 12 : 14}" font-weight="${small ? 400 : 600}" fill="${DK.primary}">${esc(value)}</text>`
  })
  y += 2 * th + gap + 4
  const cells = d.heatmap.days, cw = (inner - 25 * 3) / 26
  body += `<g role="img" aria-label="Daily activity heatmap">` // D-d8
  cells.forEach((c, i) => {
    const col = Math.floor(i / 7), row = i % 7
    if (c.future) return
    const fill = c.lightness === null ? DK.tile : `hsl(217 70% ${c.lightness}%)`
    // tooltip text is D-b6, VERBATIM (em dash)
    body += `<rect x="${(PAD + col * (cw + 3)).toFixed(2)}" y="${(y + row * (cw + 3)).toFixed(2)}" width="${cw.toFixed(2)}" height="${cw.toFixed(2)}" rx="2" fill="${fill}"><title>${esc(`${dayLabel(c.date)} — ${grouped.format(c.count)}`)}</title></rect>` // D-b6 VERBATIM
  })
  body += '</g>'
  y += 7 * cw + 6 * 3
  const books = r.books_candidates
  if (books.length > 0) {
    const b = books[pickBook(books.length)]
    if (b) { y += 4 + 14; body += `<text x="${PAD}" y="${y}" font-size="12" fill="${DK.muted}">${esc(b.text)}</text>` }
  }
  const height = Math.ceil(y + PAD)
  let source = `<svg xmlns="http://www.w3.org/2000/svg" width="${W}" height="${height}" viewBox="0 0 ${W} ${height}" ${FONT}><rect width="${W}" height="${height}" rx="8" fill="${DK.card}"/>${body}</svg>`
  if (source.length > SVG_MAX) source = source.replace(/<title>[^<]*<\/title>/g, '')
  if (source.length > SVG_MAX) source = tooLarge(height)
  return { source, height }
}

// The overview card is an image, so its alt carries what the built-in's DOM exposes: the six
// tiles' labels and values, then the heatmap's accessible label (D-d8).
export function desktopOverviewAlt(a: Activity, range: Range): string {
  const d = a.desktop, r = d.ranges[range]
  const fav = r.favorite_model.value as string | null
  return [
    `Sessions ${grouped.format(r.sessions.value as number)}`, `Messages ${grouped.format(r.messages.value as number)}`,
    `Total tokens ${nf(r.total_tokens.value as number)}`, `Active days ${r.active_days.value}`,
    `Peak hour ${hourLabel(d.peak_hour.value as number | null)}`, `Favorite model ${fav ? displayName(r.models.find(m => m.model === fav), fav) : '—'}`, // D-d3 VERBATIM
  ].join(', ') + '. Daily activity heatmap'
}

// D-h1: the loading card: 6 skeleton tiles 44 px tall, a 120 px block, a 12 x 240 px line.
export function desktopSkeletonSvg(): { source: string; height: number } {
  const inner = W - 2 * PAD, gap = 4, tw = (inner - 2 * gap) / 3, th = 44
  let body = '', y = 8
  for (let i = 0; i < 6; i++) body += `<rect x="${(PAD + (i % 3) * (tw + gap)).toFixed(2)}" y="${y + Math.floor(i / 3) * (th + gap)}" width="${tw.toFixed(2)}" height="${th}" rx="5" fill="${DK.tile}"/>`
  y += 2 * th + gap + 4
  body += `<rect x="${PAD}" y="${y}" width="${inner}" height="120" rx="5" fill="${DK.tile}"/>`
  y += 120 + 8
  body += `<rect x="${PAD}" y="${y}" width="240" height="12" rx="3" fill="${DK.tile}"/>`
  const height = y + 12 + PAD
  return { source: `<svg xmlns="http://www.w3.org/2000/svg" width="${W}" height="${height}" viewBox="0 0 ${W} ${height}"><rect width="${W}" height="${height}" rx="8" fill="${DK.card}"/>${body}</svg>`, height }
}

function ticks(max: number): number[] {
  if (max <= 0) return []
  const t = 10 ** Math.floor(Math.log10(max / 6))
  const pick = [1, 2, 5, 10, 20, 50].map(n => { const step = Math.max(1, n * t); return { step, steps: Math.ceil(max / step) } }).filter(s => s.steps <= 6)
    .reduce((a, b) => { const x = b.step * b.steps, y = a.step * a.steps; return x < y || (x === y && Math.abs(b.steps - 4) < Math.abs(a.steps - 4)) ? b : a })
  return Array.from({ length: pick.steps + 1 }, (_, i) => i * pick.step)
}
const seriesColor = (i: number) => `hsl(217 70% ${Math.min(88, 58 + i * 7)}%)` // D-c4

export function desktopModelsSvg(a: Activity, range: Range, showAll: boolean): { source: string; height: number; more: number } {
  const r = a.desktop.ranges[range]
  const keys = r.models.map(m => m.model)
  const daysIn = r.chart_days
  let max = 0
  for (const day of daysIn) { const s = keys.reduce((n, k) => n + (day.tokens_by_model[k] ?? 0), 0); max = Math.max(max, s) }
  const tk = ticks(max), top = tk[tk.length - 1] ?? 1
  const chartH = 160, labelW = 44, x0 = PAD + labelW, plotW = W - PAD - x0, plotH = chartH - 28
  let body = ''
  tk.forEach(v => { const y = 8 + plotH - (v / top) * plotH; body += `<text x="${x0 - 8}" y="${(y + 4).toFixed(1)}" font-size="11" text-anchor="end" fill="${DK.secondary}">${esc(nf(v))}</text>` })
  const bw = daysIn.length ? plotW / daysIn.length : 0
  // One path per model (stacked bars), one hover target per day: keeps the markup inside the
  // Svg bound (131,072 characters) for a full year of days and a dozen models.
  const r1 = (n: number) => Math.round(n * 10) / 10
  const paths: string[] = keys.map(() => '')
  let hovers = ''
  daysIn.forEach((day, i) => {
    let yb = 8 + plotH
    const x = r1(x0 + i * bw + bw * 0.14), w = r1(bw * 0.72)
    keys.forEach((k, ki) => {
      const v = day.tokens_by_model[k] ?? 0
      if (v <= 0) return
      const h = (v / top) * plotH; yb -= h
      paths[ki] += `M${x} ${r1(yb)}h${w}v${r1(h)}h${-w}z`
    })
    const tip = [dayLabel(day.date), ...keys.filter(k => (day.tokens_by_model[k] ?? 0) > 0).map(k => `${displayName(r.models.find(m => m.model === k), k)}: ${nf(day.tokens_by_model[k] ?? 0)}`)].join('\n')
    hovers += `<rect x="${r1(x0 + i * bw)}" y="8" width="${r1(bw)}" height="${plotH}" fill="transparent"><title>${esc(tip)}</title></rect>`
  })
  paths.forEach((d, ki) => { if (d) body += `<path d="${d}" fill="${seriesColor(ki)}"/>` })
  body += hovers
  const every = Math.max(1, Math.ceil(daysIn.length / Math.max(2, Math.floor(plotW / 48))))
  daysIn.forEach((day, i) => { if (i % every === 0) body += `<text x="${(x0 + i * bw + bw / 2).toFixed(1)}" y="${8 + plotH + 18}" font-size="11" text-anchor="middle" fill="${DK.secondary}">${esc(dayLabel(day.date))}</text>` })
  let y = 8 + chartH + 10
  const rows = showAll ? r.models : r.models.slice(0, 6)
  if (r.models.length === 0) { y += 14; body += `<text x="${PAD}" y="${y}" font-size="12" fill="${DK.muted}">No model usage in this range</text>` }
  rows.forEach((m, i) => {
    y += 18
    body += `<rect x="${PAD}" y="${y - 9}" width="8" height="8" rx="2" fill="${seriesColor(i)}"/>`
    body += `<text x="${PAD + 14}" y="${y}" font-size="12" fill="${DK.primary}">${esc(m.display_name ?? m.model)}</text>`
    body += `<text x="${W - PAD - 64}" y="${y}" font-size="12" text-anchor="end" fill="${DK.muted}">${esc(`${nf(m.input)} in · ${nf(m.output)} out`)}</text>`
    body += `<text x="${W - PAD}" y="${y}" font-size="12" text-anchor="end" fill="${DK.primary}">${esc(m.share_pct)}%</text>`
  })
  const height = Math.ceil(y + PAD)
  let source = `<svg xmlns="http://www.w3.org/2000/svg" width="${W}" height="${height}" viewBox="0 0 ${W} ${height}" ${FONT}><rect width="${W}" height="${height}" rx="8" fill="${DK.card}"/>${body}</svg>`
  if (source.length > SVG_MAX) source = source.replace(/<title>[^<]*<\/title>/g, '') // drop tooltips before the bound
  if (source.length > SVG_MAX) source = tooLarge(height)
  return { source, height, more: Math.max(0, r.models.length - 6) }
}
