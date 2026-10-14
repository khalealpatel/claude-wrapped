// register.tsx - the activity-panel mod: Claude Code's /stats in a panel, identical per surface
// (reference/REFERENCE_SPEC.md), plus a PLUS tab and an optional band above the prompt.
//
// One data source: claude-wrapped's extract.mjs, run through $.process.run, its out/activity.json
// read through $.fs and validated against activity.v1 before anything draws. The mod never
// reads transcripts and never computes a metric: every number drawn comes from the payload.

import { atom, read, update } from 'claude-code'
import type { EngineInterface, Register } from 'claude-code'

import type { Activity, AutoOpen, CopyState, Line, Load, Range, Tab, View } from '../types'
import { bandLine, copyText, desktopModelsSvg, desktopOverviewAlt, desktopOverviewSvg, desktopSkeletonSvg, errorScreen, fs, loadingScreen, nextRange, rowsFor, terminalScreen } from './format'
import { validate } from './validate'

const PANE = 'activity'
const PLUS = 'activity-plus'
// Refresh period: a warm extractor scan measured 0.25-0.68 s on this Mac (Stage D), so once a
// minute costs well under 1% of a core and matches the desktop worker's own 60 s reuse window.
export const REFRESH_MS = 60_000

export const DEFAULT_VIEW: View = { tab: 'overview', range: 'all', offset: 0, deskTab: 'overview', deskRange: 'all', showAll: false, plusDay: null }
const load = atom({ plugin: 'activity-panel', key: 'load' } as const, { status: 'loading' } as Load)
const view = atom({ plugin: 'activity-panel', key: 'view' } as const, DEFAULT_VIEW)
const band = atom({ plugin: 'activity-panel', key: 'band' } as const, false)
const autoOpen = atom({ plugin: 'activity-panel', key: 'auto' } as const, 'idle' as AutoOpen)
const copyState = atom({ plugin: 'activity-panel', key: 'copy' } as const, 'idle' as CopyState)

class Failure extends Error {}

// A stable stand-in for the built-in's random pick (T-d11, D-d6): same payload and range, same line.
function picker(seed: string): (n: number) => number {
  let h = 2166136261
  for (let i = 0; i < seed.length; i++) h = Math.imul(h ^ seed.charCodeAt(i), 16777619)
  return n => (h >>> 0) % n
}

const RANGES: Range[] = ['all', '7d', '30d']
const TABS: Tab[] = ['overview', 'models']
const PROV_COLOR: Record<string, string> = { measured: 'success', derived: 'suggestion', estimated: 'warning', unknown: 'error' }

type Config = { repo: string; node: string; extra: string[] }
let running = false

// Runs the extractor, reads and validates its output, and stores the result. Top level: the
// engine only lets `$` reach functions declared at the top of the file.
async function refresh($: EngineInterface, cfg: Config): Promise<void> {
  if (running) return
  running = true
  try {
    const ran = await $.process.run([cfg.node, `${cfg.repo}/extract.mjs`, '--source', 'live', '--emit', 'activity', ...cfg.extra], { cwd: cfg.repo, timeoutMs: 120_000 })
    if (ran.exitCode !== 0) throw new Failure('the extractor exited with an error')
    let text: string, schemaText: string
    try { text = await $.fs.read(`${cfg.repo}/out/activity.json`); schemaText = await $.fs.read(`${cfg.repo}/reference/activity.v1.schema.json`) } catch { throw new Failure('activity.json could not be read') }
    let payload: unknown
    try { payload = JSON.parse(text) } catch { throw new Failure('activity.json is not JSON') }
    if (validate(JSON.parse(schemaText), payload).length > 0) throw new Failure('activity.json did not match activity.v1')
    const fetchedAt = await $.clock.now()
    await update($, load, (): Load => ({ status: 'ok', payload: payload as Activity, fetchedAt, isStale: false }))
    await $.store.set('last', { payload, fetchedAt })
  } catch (err) {
    const message = err instanceof Failure ? err.message : 'the activity data could not be loaded'
    // Fail closed (Gate 4): a failed or lock-timed-out refresh keeps the last good payload,
    // marked stale with the reason; only a session with no good payload at all shows the error.
    await update($, load, (cur): Load => (cur.status === 'ok' ? { status: 'ok', payload: cur.payload, fetchedAt: cur.fetchedAt, isStale: true, note: message } : { status: 'error', message, lastGoodAt: null }))
  } finally {
    running = false
  }
}

// ─── auto-open (session start) ──────────────────────────────────────────────
// `/activity auto on|off`, kept in $.store; unset is on. Unasked opens never pass `focus`, so the
// prompt keeps the keyboard. Both panes open, PLUS first and Activity last: the types draw open
// panes as tabs of one site (UiPane `isShown`: "the rest are tabs behind it").
async function autoIsOn($: EngineInterface): Promise<boolean> {
  return (await $.store.get('auto')) !== false
}

async function openUnasked($: EngineInterface): Promise<void> {
  await update($, view, (): View => DEFAULT_VIEW) // D-f1: each open starts on Overview, All
  await $.ui.open({ id: PLUS, title: 'Activity PLUS', rows: 30 })
  await $.ui.open({ id: PANE, title: 'Activity', rows: 30 })
}

// Settles a pending terminal auto-open once the terminal has said whether it docks panes: opens
// only where the pane is a sidebar (fullscreen layout), never inline on the main screen. Runs
// from a timer, not from the drawing that saw the viewport (a render hook never writes state).
async function settleTerminalAutoOpen($: EngineInterface, isFullscreen: boolean): Promise<void> {
  try {
    let isMine = false
    await update($, autoOpen, (cur): AutoOpen => { isMine = cur === 'pending'; return isMine ? (isFullscreen ? 'opened' : 'skipped') : cur })
    if (isMine && isFullscreen && (await autoIsOn($))) await openUnasked($)
  } catch { /* an auto-open never breaks the session */ }
}

// The desktop app hosts its Code sessions over the SDK (session.start: isInteractive false,
// surface null) and joins as a `desktop` surface, which docks panes; open there once.
async function desktopAutoOpen($: EngineInterface): Promise<void> {
  try {
    if (!(await autoIsOn($))) return
    let isMine = false
    await update($, autoOpen, (cur): AutoOpen => { isMine = cur !== 'opened'; return 'opened' })
    if (isMine) await openUnasked($)
  } catch { /* an auto-open never breaks the session */ }
}

// ctrl+s (T-d12, T-f7): the screen's content as text through $.ui.copy, then T-a10's note for 2 s.
async function copyNow($: EngineInterface): Promise<void> {
  const l = await read($, load)
  if (l.status !== 'ok') return
  const v = await read($, view)
  await update($, copyState, (): CopyState => 'copying')
  let isCopied = false
  try { isCopied = (await $.ui.copy({ text: copyText(l.payload, v.tab, v.range, v.offset, picker(l.payload.generated_at + v.range)), surface: 'terminal' })).isCopied } catch { isCopied = false }
  await update($, copyState, (): CopyState => (isCopied ? 'copied' : 'failed'))
  $.clock.after(2000, () => void update($, copyState, (): CopyState => 'idle'))
}

const staleLine = (l: Extract<Load, { status: 'ok' }>): string =>
  l.note ? `Last updated ${l.payload.generated_at}; the latest refresh failed (${l.note}), showing saved data` : `Last updated ${l.payload.generated_at}; showing saved data until the refresh lands`

export const register: Register = (on, options) => {
  const repo = String(options.repoPath ?? '/Users/khaleal/claude-wrapped')
  const node = String(options.nodePath ?? '/Users/khaleal/.nvm/versions/node/v24.13.1/bin/node')
  const extra = String(options.extraArgs ?? '').split(/\s+/).filter(Boolean)
  const cfg: Config = { repo, node, extra }
  on('session.start', async ($, e, next) => {
    await $.command.register({
      name: 'activity',
      description: 'Open the activity panel: /stats for this surface, plus active hours, lanes, cost and breakdowns',
      argumentHint: '[all|7d|30d] [overview|models] [plus] [band on|off] [auto on|off] [refresh]',
    })
    // Auto-open: only a person at a terminal REPL waits for the terminal's layout; a -p run or an
    // SDK host (isInteractive false, surface null) never opens unless a desktop attaches. A
    // subagent runs inside this session and raises no session.start of its own. Once per session:
    // a hot reload finds `opened` or `skipped` and leaves it.
    try {
      // the setting is read when the open settles, so `/activity auto off` before then still holds
      if (e.surface === 'terminal' && e.isInteractive) await update($, autoOpen, (cur): AutoOpen => (cur === 'idle' ? 'pending' : cur))
    } catch { /* an auto-open never breaks the session */ }
    if ((await $.store.get('band')) === true) await update($, band, () => true)
    // The last good payload is shown at once, marked stale, until the first refresh lands.
    const last = (await $.store.get('last')) as { payload?: unknown; fetchedAt?: number } | undefined
    if (last && typeof last.fetchedAt === 'number' && last.payload) {
      const lastPayload = last.payload as Activity
      const lastAt = last.fetchedAt
      await update($, load, (cur): Load => (cur.status === 'loading' ? { status: 'ok', payload: lastPayload, fetchedAt: lastAt, isStale: true } : cur))
    }
    $.clock.after(1, () => void refresh($, cfg))
    $.clock.every(REFRESH_MS, () => void refresh($, cfg))
    return next(e)
  })

  on('session.attach', { surface: 'desktop' }, async ($, e, next) => {
    await desktopAutoOpen($)
    return next(e)
  })

  on('command.run', { command: 'activity' }, async ($, e) => {
    const words = e.args.trim().toLowerCase().split(/\s+/).filter(Boolean)
    if (words[0] === 'auto') {
      const want = words[1] === 'on' ? true : words[1] === 'off' ? false : null
      if (want === null) return { text: `Usage: /activity auto on|off (now ${(await autoIsOn($)) ? 'on' : 'off'})` }
      await $.store.set('auto', want)
      return { text: want ? 'Activity panel will open at session start.' : 'Activity panel will not open at session start.' }
    }
    if (words[0] === 'band') {
      const want = words[1] === 'on' ? true : words[1] === 'off' ? false : null
      if (want === null) return { text: 'Usage: /activity band on|off' }
      await update($, band, () => want)
      await $.store.set('band', want)
      return { text: want ? 'Activity band on.' : 'Activity band off.' }
    }
    if (words.includes('refresh')) void refresh($, cfg)
    const range = RANGES.find(r => words.includes(r))
    const tab = TABS.find(t => words.includes(t))
    // D-f1: each open starts on Overview and All, unless the command names a range or tab
    await update($, view, (): View => ({ ...DEFAULT_VIEW, ...(range ? { range, deskRange: range } : {}), ...(tab ? { tab, deskTab: tab } : {}) }))
    const wantsPlus = words.includes('plus')
    // rows: the identical region is 30 lines at 80 columns and wider (T-a6, T-a11); narrower,
    // lines wrap and the pane asks for the rows the longest screen takes at this width.
    const l = await read($, load)
    const cols = e.presentation.columns
    let rows = 30
    if (l.status === 'ok') for (const t of TABS) for (const r of RANGES) rows = Math.max(rows, rowsFor(terminalScreen(l.payload, t, r, cols, 0, () => 0), cols) + (l.isStale ? 2 : 0))
    await $.ui.open({ id: wantsPlus ? PANE : PLUS, title: wantsPlus ? 'Activity' : 'Activity PLUS', rows })
    await $.ui.open({ id: wantsPlus ? PLUS : PANE, title: wantsPlus ? 'Activity PLUS' : 'Activity', focus: true, rows })
    return { text: 'Activity panel opened.' }
  })

  // Keys from the terminal Client (T-f1, T-f4, T-f5).
  on('ui.message', { requestId: PANE }, async ($, e) => {
    const d = e.data as { key?: string; ctrl?: boolean; meta?: boolean }
    if (d.key === 's' && d.ctrl && !d.meta) { await copyNow($); return {} } // T-f7
    const l = await read($, load)
    const models = l.status === 'ok' ? l.payload.terminal.ranges : null
    await update($, view, (v): View => {
      if (d.key === 'r' && !d.ctrl && !d.meta) return { ...v, range: nextRange(v.range), offset: 0 }
      if (d.key === 'tab') return { ...v, tab: v.tab === 'overview' ? ('models' as const) : ('overview' as const), offset: 0 }
      const n = models ? models[v.range].models.length : 0
      if (d.key === 'down' && v.tab === 'models' && v.offset < n - 4) return { ...v, offset: Math.min(v.offset + 2, n - 4) }
      if (d.key === 'up' && v.tab === 'models' && v.offset > 0) return { ...v, offset: Math.max(v.offset - 2, 0) }
      return v
    })
    return {}
  })

  on('ui.render', { component: 'Pane', requestId: PANE }, async ($, e) => {
    const l = await read($, load)
    const v = await read($, view)
    if (e.surface === 'terminal') {
      const { Client } = $.ui.resolve(e)
      const cols = e.viewport?.columns ?? e.props.bodyColumns
      let lines: Line[]
      if (l.status === 'loading') lines = loadingScreen
      else if (l.status === 'error') lines = errorScreen(l.message)
      else {
        lines = terminalScreen(l.payload, v.tab, v.range, cols, v.offset, picker(l.payload.generated_at + v.range), await read($, copyState))
        if (l.isStale) lines = [[{ t: staleLine(l), c: 'warning' }], ...lines]
      }
      return <Client key="stats" module="./stats-client.tsx" props={{ lines }} />
    }
    if (e.surface === 'mobile') {
      const { Text } = $.ui.resolve(e)
      return <Text>Open /activity in a terminal or the desktop app.</Text>
    }
    const { Box, Text, Button, Svg } = $.ui.resolve(e)
    if (l.status === 'loading') {
      // D-h1: header controls dimmed (no disabled state exists for a plugin Button; they do nothing), skeleton card
      const sk = desktopSkeletonSvg()
      const idle = (k: string, label: string) => <Button key={`loading-${k}`} label={label} dimColor onPress={() => undefined} />
      return (
        <Box flexDirection="column" gap={1}>
          <Box flexDirection="row" gap={1}>
            {idle('overview', 'Overview')}
            {idle('models', 'Models')}
            <Box flexGrow={1} />
            {idle('all', 'All')}
            {idle('30d', '30d')}
            {idle('7d', '7d')}
          </Box>
          <Svg source={sk.source} alt="Loading usage stats" width={480} height={sk.height} />
        </Box>
      )
    }
    if (l.status === 'error') {
      return (
        <Box flexDirection="column" gap={1}>
          <Text>Couldn’t load usage stats</Text>
          <Button key="retry" label="Retry" onPress={() => void refresh($, cfg)} />
        </Box>
      )
    }
    const a = l.payload
    const tabBtn = (t: Tab, label: string) => <Button key={`tab-${t}`} label={label} variant={v.deskTab === t ? 'primary' : 'secondary'} onPress={() => update($, view, x => ({ ...x, deskTab: t, showAll: false }))} />
    const pill = (r: Range, label: string) => <Button key={`range-${r}`} label={label} variant={v.deskRange === r ? 'primary' : 'secondary'} onPress={() => update($, view, x => ({ ...x, deskRange: r }))} />
    const card = v.deskTab === 'overview' ? desktopOverviewSvg(a, v.deskRange, picker(a.generated_at + v.deskRange)) : desktopModelsSvg(a, v.deskRange, v.showAll)
    const more: number = 'more' in card && typeof card.more === 'number' ? card.more : 0
    return (
      <Box flexDirection="column" gap={1}>
        {l.isStale && <Text color="warning">{staleLine(l)}</Text>}
        <Box flexDirection="row" gap={1}>
          {tabBtn('overview', 'Overview')}
          {tabBtn('models', 'Models')}
          <Box flexGrow={1} />
          {pill('all', 'All')}
          {pill('30d', '30d')}
          {pill('7d', '7d')}
        </Box>
        <Svg source={card.source} alt={v.deskTab === 'overview' ? desktopOverviewAlt(a, v.deskRange) : 'Daily tokens by model'} width={480} height={card.height} isInteractive />
        {v.deskTab === 'models' && more > 0 && (
          <Button key="show-more" label={v.showAll ? 'Show less' : `Show ${more} more`} plain onPress={() => update($, view, x => ({ ...x, showAll: !x.showAll }))} />
        )}
      </Box>
    )
  })

  on('ui.render', { component: 'Pane', requestId: PLUS }, async ($, e) => {
    const l = await read($, load)
    const v = await read($, view)
    const { Box, Text } = $.ui.resolve(e)
    if (l.status !== 'ok') return <Text color={l.status === 'error' ? 'error' : undefined}>{l.status === 'error' ? `Unavailable: ${l.message}` : 'Loading activity data'}</Text>
    const a = l.payload
    const pillFor = (p: string) => <Text color={PROV_COLOR[p] ?? 'subtle'}> [{p}]</Text>
    const num = (x: { value: number | 'UNKNOWN' }) => (x.value === 'UNKNOWN' ? 'UNKNOWN' : x.value)
    const usd = (x: { value: number | 'UNKNOWN' }) => (x.value === 'UNKNOWN' ? 'UNKNOWN' : `$${x.value.toLocaleString('en-US', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`)
    const c = a.plus.cost_usd
    const days = a.plus.per_day.slice(-30).reverse()
    const picked = days.find(d => d.date === v.plusDay) ?? days[0]
    const table = $.ui.resolve(e)
    const Select = 'Select' in table ? table.Select : undefined
    const projectName = (p: string) => p.replace(/^-Users-[^-]+-/, '').replace(/--claude-worktrees-/, ' / ')
    return (
      <Box flexDirection="column">
        <Text bold>Beyond /stats</Text>
        <Text>
          Active hours (global timeline, {a.plus.active_hours.threshold_minutes} min idle cut): <Text color="claude">{num(a.plus.active_hours.global_timeline_hours)}h</Text>
          {pillFor(a.plus.active_hours.global_timeline_hours.provenance)}
        </Text>
        <Text>
          Concurrent lanes: peak <Text color="claude">{num(a.plus.concurrency.peak_lanes)}</Text>
          {pillFor(a.plus.concurrency.peak_lanes.provenance)}, mean <Text color="claude">{num(a.plus.concurrency.mean_lanes)}</Text>
          {pillFor(a.plus.concurrency.mean_lanes.provenance)}
        </Text>
        <Text>
          Cost: <Text color="claude">{usd(c.low)} to {usd(c.high)}</Text>
          {pillFor(c.high.provenance)}
          {c.assumed_models.length > 0 ? <Text color="subtle"> assumed or tiered rates: {c.assumed_models.join(', ')}</Text> : null}
        </Text>
        <Text> </Text>
        <Text bold>Projects by active hours</Text>
        {a.plus.per_project.slice(0, 10).map(p => (
          <Text>
            <Text>{projectName(p.project).slice(0, 48).padEnd(50)}</Text>
            <Text color="claude">{`${p.active_hours}h`.padStart(9)}</Text>
            <Text color="subtle">{`  ${p.sessions} sessions  ${fs(p.tokens)} tokens`}</Text>
          </Text>
        ))}
        <Text> </Text>
        <Text bold>Day detail</Text>
        {Select && days.length > 0 && (
          <Select key="plus-day" label="Day" value={picked?.date} options={days.map(d => ({ label: d.date, value: d.date }))} onSelect={(value: string) => void update($, view, x => ({ ...x, plusDay: value }))} />
        )}
        {picked && (
          <Text>
            {picked.date}: <Text color="claude">{picked.sessions}</Text> sessions, <Text color="claude">{picked.active_hours}h</Text> active,{' '}
            <Text color="claude">{picked.messages.toLocaleString('en-US')}</Text> messages, <Text color="claude">{fs(picked.tokens)}</Text> tokens
            {pillFor(picked.provenance)}
          </Text>
        )}
        <Text color="subtle">Data from {a.generated_at} ({a.source.files_scanned} files)</Text>
      </Box>
    )
  })

  // Band above the prompt (FEASIBILITY section 6): off by default; when off it draws nothing.
  on('ui.render', { component: 'AbovePrompt' }, async ($, e, next) => {
    // The terminal says here whether it docks panes; a pending auto-open settles on a timer.
    const isFullscreen = e.viewport?.isFullscreen
    if (e.surface === 'terminal' && isFullscreen !== undefined && (await read($, autoOpen)) === 'pending') $.clock.after(1, () => void settleTerminalAutoOpen($, isFullscreen))
    if (e.props.hasSurvey) return next(e)
    const isOn = await read($, band)
    const l = await read($, load)
    if (!isOn || l.status !== 'ok' || l.isStale) return next(e)
    const { Box, Text } = $.ui.resolve(e)
    const line = bandLine(l.payload, e.props.bodyColumns)
    return (
      <Box>
        <Text>
          {line.map(s => {
            const style: { color?: string; bold?: boolean } = {}
            if (s.c) style.color = s.c
            if (s.b) style.bold = true
            return <Text {...style}>{s.t}</Text>
          })}
        </Text>
      </Box>
    )
  })
}
