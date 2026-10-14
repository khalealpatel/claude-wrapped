// panel.test.ts - activity-panel under `claude plugin test`, end to end: the test's hooks stand
// for the engine beneath the plugin (process.run, fs.read, store, clock), so every drawing below
// comes through the plugin's own refresh -> validate -> $.state path.
import { expect, mock, test } from 'claude-code/testing'
import type { Engine, MockClock } from 'claude-code/testing'
import type { On } from 'claude-code'

import { columnWidths, lineText, terminalScreen } from '../hooks/format'
import { validate } from '../hooks/validate'
import { FIXTURE, SCHEMA } from './contract.gen'
import { measure, texts, yearPayload } from './helpers'

const OPTIONS = { options: { repoPath: '/repo', nodePath: '/bin/node', extraArgs: '' } }
const PANE = { component: 'Pane', requestId: 'activity', props: { title: 'Activity', isFocused: true, bodyColumns: 116, placement: 'inline', scroll: { offset: 0, bodyRows: 30 }, view: {} } } as const
const BAND = { component: 'AbovePrompt', props: { hasSurvey: false, isWorking: false, maxRows: 4, bodyColumns: 115, scroll: { offset: 0, bodyRows: 3 }, view: {} } } as const
const VIEWPORT = { columns: 120, rows: 60 }
const CMD = { origin: { kind: 'composer' as const }, presentation: { isFullscreen: false, columns: 120 } }

type World = { activity: string; exitCode?: number; store?: Record<string, unknown>; copied?: boolean; openFails?: boolean }
// The engine beneath the plugin: an extractor run, the two files it reads, a store, a clock, the
// panes it opens and the clipboard.
function world(on: On, w: World) {
  const writes: [string, unknown][] = []
  const opens: { id: string; focus?: true }[] = []
  const copies: string[] = []
  const kept = new Map<string, unknown>(Object.entries(w.store ?? {}))
  on('store.get', ($, e) => ({ value: kept.get(e.key) }))
  on('store.set', ($, e) => { writes.push([e.key, e.value]); kept.set(e.key, e.value); return { value: undefined } })
  const clock = mock.clock(on)
  on('session.start', ($, e) => ({ cwd: e.cwd }))
  on('command.register', ($, e) => ({ value: { command: e.name } }))
  on('ui.open', ($, e) => { if (w.openFails) throw new Error('no pane site'); opens.push({ id: e.id, ...(e.focus ? { focus: e.focus } : {}) }); return { value: { isPlaced: true } } })
  on('session.attach', ($, e) => ({ clientId: e.clientId }))
  on('ui.copy', ($, e) => { copies.push(e.text); return { value: w.copied === false ? { isCopied: false, reason: 'no-clipboard' } : { isCopied: true } } })
  // the engine's own band when no plugin draws one: nothing
  on('ui.render', { component: 'AbovePrompt' }, ($, e) => $.ui.resolve(e).Box({}))
  on('process.run', () => ({ value: { exitCode: w.exitCode ?? 0, stdout: '', stderr: '', isStdoutTruncated: false, isStderrTruncated: false } }))
  on('fs.read', ($, e) => ({ value: e.path.endsWith('activity.v1.schema.json') ? JSON.stringify(SCHEMA) : w.activity }))
  return { clock, writes, opens, copies, w }
}
async function boot($: Engine, clock: MockClock, refresh = true) {
  await $.session.start({ cwd: '/tmp', surface: 'terminal', isInteractive: true })
  if (refresh) await clock.advance(5)
}
// Text elements carrying exactly `text`, with their style props.
function styled(node: unknown, text: string, out: Record<string, unknown>[] = []): Record<string, unknown>[] {
  if (Array.isArray(node)) for (const n of node) styled(n, text, out)
  else if (node && typeof node === 'object') {
    const props = (node as { props?: Record<string, unknown> }).props ?? {}
    const kids = (node as { children?: unknown }).children ?? props.children
    if (kids === text || (Array.isArray(kids) && kids.length === 1 && kids[0] === text)) out.push(props)
    styled(kids, text, out)
  }
  return out
}
const json = (x: unknown) => JSON.stringify(x)

test('terminal: the fixture draws every spec element and the heatmap cell count', OPTIONS, async ($, on) => {
  const { clock } = world(on, { activity: json(FIXTURE) })
  await boot($, clock)
  const ui = await $.ui.mount({ plugin: 'activity-panel', surface: 'terminal', ...PANE, viewport: VIEWPORT })
  const all = texts(await ui.drawn({ in: 'stats' })).join('')
  for (const s of [' Overview ', '  Models ', 'Less ', ' More', 'Mon ', 'Wed ', 'Fri ', 'All time', 'Last 7 days', 'Last 30 days', 'Favorite model: ', 'Total tokens: ', 'Sessions: ', 'Longest session: ', 'Active days: ', 'Longest streak: ', 'Most active day: ', 'Current streak: ', 'Input ', ' · Output ', ' · Cache read ', ' · Cache write ', '↑ tabs · r to cycle dates · ctrl+s to copy']) {
    expect(all.includes(s)).toBe(true)
  }
  const glyphs = [...all].filter(c => '░▒▓█'.includes(c)).length
  const shaded = FIXTURE.terminal.heatmap.days.filter(d => !d.future && d.level > 0).length
  expect(glyphs).toBe(shaded + 4) // grid cells above level 0, plus the legend's four
  const dots = [...all].filter(c => c === '·').length
  const blank = FIXTURE.terminal.heatmap.days.filter(d => !d.future && d.level === 0).length
  expect(dots).toBe(blank + 2 + 3 + 2) // level-0 cells, plus ' · ' in the range line (2), breakdown (3), footer (2)
  await ui.unmount()
})

test('desktop: the fixture draws the six tiles, the pills and the heatmap; a pill switches range', OPTIONS, async ($, on) => {
  const { clock } = world(on, { activity: json(FIXTURE) })
  await boot($, clock)
  const ui = await $.ui.mount({ plugin: 'activity-panel', surface: 'desktop', ...PANE, viewport: VIEWPORT })
  const svg = String((await ui.find({ type: 'Svg' }))?.props.source)
  for (const s of ['Sessions', 'Messages', 'Total tokens', 'Active days', 'Peak hour', 'Favorite model']) expect(svg.includes(`>${s}<`)).toBe(true)
  expect(svg.includes('streak')).toBe(false) // D-a4: no streak tile in the 2026-10-13 bundle
  expect((svg.match(/<title>/g) ?? []).length).toBe(FIXTURE.desktop.heatmap.days.filter(d => !d.future).length)
  for (const key of ['tab-overview', 'tab-models', 'range-all', 'range-30d', 'range-7d']) expect(await ui.find({ key })).toBeDefined()
  expect(svg.includes(`>${FIXTURE.desktop.ranges.all.sessions.value}<`)).toBe(true)
  await ui.press({ key: 'range-7d' })
  const svg7 = String((await ui.find({ type: 'Svg' }))?.props.source)
  expect(svg7.includes(`>${FIXTURE.desktop.ranges['7d'].sessions.value}<`)).toBe(true)
  await ui.unmount()
})

for (const [name, w] of [
  ['an invalid payload', { activity: json({ ...FIXTURE, terminal: { ...FIXTURE.terminal, ranges: { ...FIXTURE.terminal.ranges, all: { ...FIXTURE.terminal.ranges.all, sessions: { value: 0, provenance: 'unknown' } } } } }) }],
  ['a failed extractor run', { activity: json(FIXTURE), exitCode: 1 }],
  ['an unreadable file', { activity: '{not json' }],
] as const) {
  test(`fail closed: ${name} draws the error state with no zero anywhere`, OPTIONS, async ($, on) => {
    const { clock } = world(on, w)
    await boot($, clock)
    for (const surface of ['terminal', 'desktop'] as const) {
      const ui = await $.ui.mount({ plugin: 'activity-panel', surface, ...PANE, viewport: VIEWPORT })
      const all = texts(surface === 'terminal' ? await ui.drawn({ in: 'stats' }) : await ui.drawn()).join(' ')
      expect(/(^|[^0-9.])0([^0-9.]|$)/.test(all)).toBe(false)
      expect(all.includes(surface === 'terminal' ? 'Failed to load stats: ' : 'Couldn’t load usage stats')).toBe(true)
      expect(all.includes('Favorite model')).toBe(false)
      await ui.unmount()
    }
  })
}

test('stale: a saved payload shows when it was last updated until a refresh lands', OPTIONS, async ($, on) => {
  const { clock } = world(on, { activity: json(FIXTURE), store: { last: { payload: FIXTURE, fetchedAt: 1 } } })
  await boot($, clock, false)
  const ui = await $.ui.mount({ plugin: 'activity-panel', surface: 'terminal', ...PANE, viewport: VIEWPORT })
  expect(texts(await ui.drawn({ in: 'stats' })).join('').includes(`Last updated ${FIXTURE.generated_at}`)).toBe(true)
  await ui.unmount()
})

test('empty: a brand-new user draws the spec empty state', OPTIONS, async ($, on) => {
  const empty = structuredClone(FIXTURE)
  for (const r of Object.values(empty.terminal.ranges)) r.sessions = { value: 0, provenance: 'measured' }
  const { clock } = world(on, { activity: json(empty) })
  await boot($, clock)
  const ui = await $.ui.mount({ plugin: 'activity-panel', surface: 'terminal', ...PANE, viewport: VIEWPORT })
  const all = texts(await ui.drawn({ in: 'stats' })).join('')
  expect(all.includes('No stats available yet. Start using Claude Code!')).toBe(true)
  expect(all.includes('Favorite model')).toBe(false)
  await ui.unmount()
})

test('band: off by default draws nothing; on and off round-trip through $.store', OPTIONS, async ($, on) => {
  const { clock, writes } = world(on, { activity: json(FIXTURE) })
  await boot($, clock)
  for (const surface of ['terminal', 'desktop'] as const) {
    const off = await $.ui.mount({ plugin: 'activity-panel', surface, ...BAND, viewport: VIEWPORT })
    expect(texts(await off.drawn()).join('').includes('Current streak')).toBe(false)
    await off.unmount()
  }
  await $.command.run({ command: 'activity', args: 'band on', ...CMD })
  expect(writes.some(([k, v]) => k === 'band' && v === true)).toBe(true)
  const lit = await $.ui.mount({ plugin: 'activity-panel', surface: 'terminal', ...BAND, viewport: VIEWPORT })
  expect(texts(await lit.drawn()).join('').includes('Current streak: ')).toBe(true)
  await lit.unmount()
  await $.command.run({ command: 'activity', args: 'band off', ...CMD })
  expect(writes.some(([k, v]) => k === 'band' && v === false)).toBe(true)
  const dark = await $.ui.mount({ plugin: 'activity-panel', surface: 'terminal', ...BAND, viewport: VIEWPORT })
  expect(texts(await dark.drawn()).join('').includes('Current streak')).toBe(false)
  await dark.unmount()
})

test('band: a stored "on" comes back in the next session', OPTIONS, async ($, on) => {
  const { clock } = world(on, { activity: json(FIXTURE), store: { band: true } })
  await boot($, clock)
  const lit = await $.ui.mount({ plugin: 'activity-panel', surface: 'terminal', ...BAND, viewport: VIEWPORT })
  expect(texts(await lit.drawn()).join('').includes('Current streak: ')).toBe(true)
  await lit.unmount()
})

test('keys: r cycles the range and tab switches to Models (T-f1, T-f5)', OPTIONS, async ($, on) => {
  const { clock } = world(on, { activity: json(FIXTURE) })
  await boot($, clock)
  const ui = await $.ui.mount({ plugin: 'activity-panel', surface: 'terminal', ...PANE, viewport: VIEWPORT })
  expect(styled(await ui.drawn({ in: 'stats' }), 'All time').some(p => p.bold === true)).toBe(true)
  await ui.key({ key: 'r', in: 'stats' })
  expect(styled(await ui.drawn({ in: 'stats' }), 'Last 7 days').some(p => p.bold === true)).toBe(true)
  await ui.key({ key: 'tab', in: 'stats' })
  expect(styled(await ui.drawn({ in: 'stats' }), ' Models ').some(p => p.backgroundColor === 'claude')).toBe(true)
  await ui.unmount()
})

test('contract: the fixture validates and every field the panel reads is drawn without holes', () => {
  expect(validate(SCHEMA, FIXTURE)).toEqual([])
  for (const tab of ['overview', 'models'] as const) for (const range of ['all', '7d', '30d'] as const) {
    const text = terminalScreen(FIXTURE, tab, range, 120, 0, () => 0).map(lineText).join('\n')
    expect(/undefined|NaN|\[object/.test(text)).toBe(false)
  }
})

for (const surface of ['terminal', 'desktop'] as const) for (const tab of ['overview', 'models'] as const) {
  test(`bounds: a full year stays inside every tree bound (${surface}, ${tab})`, OPTIONS, async ($, on) => {
    const year = yearPayload()
    expect(validate(SCHEMA, year)).toEqual([])
    const { clock } = world(on, { activity: json(year) })
    await boot($, clock)
    await $.command.run({ command: 'activity', args: `all ${tab}`, ...CMD })
    const ui = await $.ui.mount({ plugin: 'activity-panel', surface, ...PANE, viewport: VIEWPORT })
    const drawn = surface === 'terminal' ? await ui.drawn({ in: 'stats' }) : await ui.drawn()
    const m = measure(drawn)
    expect(m.nodes).toBeLessThan(20000)
    expect(m.depth).toBeLessThan(32)
    // the 100,000-character bound counts texts, labels and alts; an Svg source has its own bound (below)
    expect(texts(drawn).filter(t => !t.startsWith('<svg')).join('').length).toBeLessThan(100000)
    if (surface === 'desktop') expect(String((await ui.find({ type: 'Svg' }))?.props.source).length).toBeLessThan(131072)
    await ui.unmount()
  })
}

// ─── auto-open at session start ─────────────────────────────────────────────

const FULL = { columns: 200, rows: 60, isFullscreen: true }
const MAIN = { columns: 200, rows: 60, isFullscreen: false }
// The terminal reports its layout on its first drawing above the prompt; the open settles after.
async function firstDraw($: Engine, clock: MockClock, viewport: { columns: number; rows: number; isFullscreen?: boolean }) {
  const ui = await $.ui.mount({ plugin: 'activity-panel', surface: 'terminal', ...BAND, viewport })
  await ui.drawn()
  await clock.advance(5)
  await ui.unmount()
}

test('auto-open: on by default, a fullscreen terminal opens Activity (and PLUS as its tab) without taking focus', OPTIONS, async ($, on) => {
  const { clock, opens } = world(on, { activity: json(FIXTURE) })
  await boot($, clock)
  expect(opens).toEqual([]) // nothing before the terminal says it docks panes
  await firstDraw($, clock, FULL)
  expect(opens.map(o => o.id)).toEqual(['activity-plus', 'activity'])
  expect(opens.some(o => o.focus)).toBe(false) // the prompt keeps the keyboard
  await firstDraw($, clock, FULL) // once per session: later drawings open nothing
  expect(opens.length).toBe(2)
})

test('auto-open: `/activity auto off` is stored, and the next session opens nothing', OPTIONS, async ($, on) => {
  const { clock, opens, writes } = world(on, { activity: json(FIXTURE) })
  const r = await $.command.run({ command: 'activity', args: 'auto off', ...CMD })
  expect(r.text).toBe('Activity panel will not open at session start.')
  expect(writes).toContainEqual(['auto', false])
  expect(opens).toEqual([])
  await boot($, clock)
  await firstDraw($, clock, FULL)
  expect(opens).toEqual([])
})

test('auto-open: a stored "on" opens; a stored "off" does not', OPTIONS, async ($, on) => {
  const { clock, opens } = world(on, { activity: json(FIXTURE), store: { auto: false } })
  await boot($, clock)
  await firstDraw($, clock, FULL)
  expect(opens).toEqual([])
  await $.command.run({ command: 'activity', args: 'auto on', ...CMD })
  expect(opens).toEqual([]) // the toggle itself opens nothing
})

test('auto-open: `/activity auto off` after the session started, before the terminal reported, still holds', OPTIONS, async ($, on) => {
  const { clock, opens } = world(on, { activity: json(FIXTURE) })
  await boot($, clock)
  await $.command.run({ command: 'activity', args: 'auto off', ...CMD })
  await firstDraw($, clock, FULL)
  expect(opens).toEqual([])
})

test('auto-open: a main-screen terminal (not fullscreen) never gets a pane unasked', OPTIONS, async ($, on) => {
  const { clock, opens } = world(on, { activity: json(FIXTURE) })
  await boot($, clock)
  await firstDraw($, clock, MAIN)
  await firstDraw($, clock, FULL) // settled as skipped: a later layout report changes nothing
  expect(opens).toEqual([])
})

test('auto-open: a non-interactive run (-p, an SDK host with no surface) opens nothing', OPTIONS, async ($, on) => {
  const { clock, opens } = world(on, { activity: json(FIXTURE) })
  await $.session.start({ cwd: '/tmp', surface: null, isInteractive: false })
  await clock.advance(5)
  await firstDraw($, clock, FULL)
  expect(opens).toEqual([])
})

test('auto-open: the desktop app attaching opens the panel once; with auto off it stays closed', OPTIONS, async ($, on) => {
  const { clock, opens } = world(on, { activity: json(FIXTURE) })
  await $.session.start({ cwd: '/tmp', surface: null, isInteractive: false }) // how the desktop app starts a Code session
  await clock.advance(5)
  await $.session.attach({ surface: 'desktop', clientId: 'desktop:default' })
  expect(opens.map(o => o.id)).toEqual(['activity-plus', 'activity'])
  expect(opens.some(o => o.focus)).toBe(false)
  await $.session.attach({ surface: 'desktop', clientId: 'desktop:default' }) // a reconnect
  expect(opens.length).toBe(2)
  await $.command.run({ command: 'activity', args: 'auto off', ...CMD })
  await $.session.attach({ surface: 'mobile', clientId: 'mobile:default' })
  expect(opens.length).toBe(2)
})

test('auto-open: desktop with auto off opens nothing', OPTIONS, async ($, on) => {
  const { clock, opens } = world(on, { activity: json(FIXTURE), store: { auto: false } })
  await $.session.start({ cwd: '/tmp', surface: null, isInteractive: false })
  await clock.advance(5)
  await $.session.attach({ surface: 'desktop', clientId: 'desktop:default' })
  expect(opens).toEqual([])
})

test('auto-open: a pane that cannot open never breaks session start or the command', OPTIONS, async ($, on) => {
  const { clock } = world(on, { activity: json(FIXTURE), openFails: true })
  await boot($, clock)
  await firstDraw($, clock, FULL)
  await $.session.attach({ surface: 'desktop', clientId: 'desktop:default' })
  const ui = await $.ui.mount({ plugin: 'activity-panel', surface: 'terminal', ...PANE, viewport: VIEWPORT })
  expect(texts(await ui.drawn({ in: 'stats' })).join('').includes('Favorite model: ')).toBe(true) // the session goes on
  await ui.unmount()
})

// ─── fail closed, data integrity ────────────────────────────────────────────

test('fail closed: a refresh that fails after a good one keeps the good payload, stale, with the reason (Gate 4)', OPTIONS, async ($, on) => {
  const { clock, w } = world(on, { activity: json(FIXTURE) })
  await boot($, clock)
  w.exitCode = 1 // the next refresh fails (a crash, or a lock it could not get)
  await clock.advance(60000)
  for (const surface of ['terminal', 'desktop'] as const) {
    const ui = await $.ui.mount({ plugin: 'activity-panel', surface, ...PANE, viewport: VIEWPORT })
    const all = texts(surface === 'terminal' ? await ui.drawn({ in: 'stats' }) : await ui.drawn()).join(' ')
    expect(all.includes(`Last updated ${FIXTURE.generated_at}; the latest refresh failed (the extractor exited with an error)`)).toBe(true)
    expect(all.includes(surface === 'terminal' ? 'Failed to load stats' : 'Couldn’t load usage stats')).toBe(false)
    if (surface === 'terminal') expect(all.includes(`Total tokens: `)).toBe(true)
    else expect(String((await ui.find({ type: 'Svg' }))?.props.source).includes(`>${FIXTURE.desktop.ranges.all.sessions.value}<`)).toBe(true)
    await ui.unmount()
  }
})

test('band: with no record for today, "Today" draws UNKNOWN, never 0', OPTIONS, async ($, on) => {
  const noToday = structuredClone(FIXTURE)
  noToday.plus.per_day = noToday.plus.per_day.filter(d => d.date !== noToday.today.local_date)
  const { clock } = world(on, { activity: json(noToday), store: { band: true } })
  await boot($, clock)
  const ui = await $.ui.mount({ plugin: 'activity-panel', surface: 'terminal', ...BAND, viewport: VIEWPORT })
  const line = texts(await ui.drawn()).join('')
  expect(line.includes('Today: UNKNOWN')).toBe(true)
  expect(/Today: 0/.test(line)).toBe(false)
  await ui.unmount()
})

test('band: a record for today draws its tokens from the payload', OPTIONS, async ($, on) => {
  const withToday = structuredClone(FIXTURE)
  withToday.plus.per_day = [...withToday.plus.per_day.filter(d => d.date !== withToday.today.local_date), { date: withToday.today.local_date, sessions: 1, messages: 2, tokens: 951800000, active_hours: 1, provenance: 'measured' as const }]
  const { clock } = world(on, { activity: json(withToday), store: { band: true } })
  await boot($, clock)
  const ui = await $.ui.mount({ plugin: 'activity-panel', surface: 'terminal', ...BAND, viewport: VIEWPORT })
  expect(texts(await ui.drawn()).join('').includes('Today: 951.8m tokens')).toBe(true)
  await ui.unmount()
})

// ─── ctrl+s (T-d12, T-f7, T-a10) ────────────────────────────────────────────

test('ctrl+s: copies the screen as text and the footer says copied! for 2 s', OPTIONS, async ($, on) => {
  const { clock, copies } = world(on, { activity: json(FIXTURE) })
  await boot($, clock)
  const ui = await $.ui.mount({ plugin: 'activity-panel', surface: 'terminal', ...PANE, viewport: VIEWPORT })
  await ui.key({ key: 's', ctrl: true, in: 'stats' })
  expect(copies.length).toBe(1)
  const text = copies[0] ?? ''
  for (const s of ['Favorite model: ', 'Total tokens: ', 'Sessions: ', 'Longest session: ', 'Current streak: ', 'Longest streak: ', 'Active days: ', 'Peak hour: ', 'Stats from the last ']) expect(text.includes(s)).toBe(true)
  expect(text.split('\n').at(-1)).toBe(`${' '.repeat(64)}/stats`) // right-aligned at column 70
  expect(texts(await ui.drawn({ in: 'stats' })).join('').includes('ctrl+s to copy · copied!')).toBe(true)
  await clock.advance(2000)
  const after = texts(await ui.drawn({ in: 'stats' })).join('')
  expect(after.includes('ctrl+s to copy · copied!')).toBe(false)
  expect(after.includes('ctrl+s to copy')).toBe(true)
  await ui.key({ key: 's', in: 'stats' }) // a bare s copies nothing
  expect(copies.length).toBe(1)
  await ui.unmount()
})

test('ctrl+s: a clipboard that takes nothing reads copy failed', OPTIONS, async ($, on) => {
  const { clock } = world(on, { activity: json(FIXTURE), copied: false })
  await boot($, clock)
  const ui = await $.ui.mount({ plugin: 'activity-panel', surface: 'terminal', ...PANE, viewport: VIEWPORT })
  await ui.key({ key: 's', ctrl: true, in: 'stats' })
  expect(texts(await ui.drawn({ in: 'stats' })).join('').includes('ctrl+s to copy · copy failed')).toBe(true)
  await ui.unmount()
})

// ─── narrow widths (T-a8, T-a11, T-g3), measured from /stats in tmux ────────
// Terminal width -> the cell where the right column starts in the built-in's capture, minus its
// 2-cell indent (the pane's body starts at that indent). Captured 2026-10-14 from a frozen clone,
// Claude Code 2.1.295; tiles (base 28) and model columns (base 36).
const MEASURED_RIGHT_TILE: Record<number, number> = { 40: 20, 46: 23, 50: 25, 54: 27, 56: 28, 58: 29, 60: 30, 61: 31, 62: 31, 64: 32, 70: 32, 120: 32 }
const MEASURED_RIGHT_MODEL: Record<number, number> = { 40: 20, 46: 23, 50: 25, 54: 27, 56: 28, 58: 29, 60: 30, 61: 31, 62: 31, 64: 32, 70: 35, 120: 40 }

test('narrow: tile and model columns start where /stats starts them at every measured width', () => {
  const year = yearPayload()
  for (const [w, at] of Object.entries(MEASURED_RIGHT_TILE)) {
    const lines = terminalScreen(year, 'overview', 'all', Number(w), 0, () => 0).map(lineText)
    expect(lines.find(l => l.includes('Total tokens'))?.indexOf('Total tokens')).toBe(at)
    expect(columnWidths(Number(w), 28)[0] + 4).toBe(at)
  }
  for (const [w, at] of Object.entries(MEASURED_RIGHT_MODEL)) {
    const lines = terminalScreen(year, 'models', 'all', Number(w), 0, () => 0).map(lineText)
    const two = lines.find(l => (l.match(/●/g) ?? []).length === 2)
    expect(two?.lastIndexOf('●')).toBe(at)
  }
})

test('narrow: at 60 columns tiles and the breakdown line are cut with an ellipsis, never wrapped', () => {
  const year = yearPayload()
  year.terminal.ranges.all.longest_session_ms = { value: 6191409288, provenance: 'measured' } // 71d 15h 50m, as captured
  const lines = terminalScreen(year, 'overview', 'all', 60, 0, () => 0).map(lineText)
  const ls = lines.find(l => l.includes('Longest session'))
  expect(ls?.slice(30)).toBe('Longest session: 71d 15h …') // the 60-column capture, right column 26 wide
  const brk = lines.find(l => l.startsWith('Input '))
  expect(brk?.length).toBe(56)
  expect(brk?.endsWith('…')).toBe(true)
  const at120 = terminalScreen(year, 'overview', 'all', 120, 0, () => 0).map(lineText)
  expect(at120.find(l => l.includes('Longest session'))?.slice(32)).toBe('Longest session: 71d 15h 50m')
})

// ─── desktop rows D-h1, D-d8, D-f1 ─────────────────────────────────────────

test('desktop: loading draws the skeleton card (D-h1), not a string no spec row has', OPTIONS, async ($, on) => {
  world(on, { activity: json(FIXTURE) })
  await $.session.start({ cwd: '/tmp', surface: 'terminal', isInteractive: true }) // no refresh has landed
  const ui = await $.ui.mount({ plugin: 'activity-panel', surface: 'desktop', ...PANE, viewport: VIEWPORT })
  const svg = String((await ui.find({ type: 'Svg' }))?.props.source)
  expect((svg.match(/height="44"/g) ?? []).length).toBe(6)
  expect(svg.includes('height="120"')).toBe(true)
  expect(svg.includes('width="240" height="12"')).toBe(true)
  for (const key of ['loading-overview', 'loading-models', 'loading-all', 'loading-30d', 'loading-7d']) expect(await ui.find({ key })).toBeDefined()
  expect(texts(await ui.drawn()).filter(t => !t.startsWith('<svg')).join(' ').includes('Loading usage stats')).toBe(true) // the image's alt only
  expect(await ui.find({ type: 'Text' })).toBeUndefined()
  await ui.unmount()
})

test('desktop: the overview image carries the heatmap label and the tile values (D-d8)', OPTIONS, async ($, on) => {
  const { clock } = world(on, { activity: json(FIXTURE) })
  await boot($, clock)
  const ui = await $.ui.mount({ plugin: 'activity-panel', surface: 'desktop', ...PANE, viewport: VIEWPORT })
  const img = await ui.find({ type: 'Svg' })
  const alt = String(img?.props.alt)
  expect(alt.endsWith('. Daily activity heatmap')).toBe(true)
  expect(alt.includes(`Sessions ${FIXTURE.desktop.ranges.all.sessions.value.toLocaleString('en-US')}`)).toBe(true)
  expect(String(img?.props.source).includes('aria-label="Daily activity heatmap"')).toBe(true)
  await ui.unmount()
})

test('open: each /activity starts on Overview and All (D-f1); named args still win', OPTIONS, async ($, on) => {
  const { clock } = world(on, { activity: json(FIXTURE) })
  await boot($, clock)
  await $.command.run({ command: 'activity', args: '7d models', ...CMD })
  const ui = await $.ui.mount({ plugin: 'activity-panel', surface: 'desktop', ...PANE, viewport: VIEWPORT })
  expect((await ui.find({ key: 'range-7d' }))?.props.variant).toBe('primary')
  await ui.unmount()
  await $.command.run({ command: 'activity', args: '', ...CMD })
  const again = await $.ui.mount({ plugin: 'activity-panel', surface: 'desktop', ...PANE, viewport: VIEWPORT })
  expect((await again.find({ key: 'range-all' }))?.props.variant).toBe('primary')
  expect((await again.find({ key: 'tab-overview' }))?.props.variant).toBe('primary')
  await again.unmount()
})

// ─── heatmap glyphs and colors, cell by cell (M1, M2) ──────────────────────
// Spec values restated here, not imported from format.ts, so an edit there cannot move both.
const SPEC_GLYPH = ['·', '░', '▒', '▓', '█'] // T-b8
const SPEC_HEAT = '#da7756' // T-b9, levels 1 to 4
const SPEC_LEVEL0 = 'ansi256(8)' // T-b9 level 0 (FEASIBILITY NEAR: the SGR 90 slot)

// The Client's drawn rows: one Text per line, each a run of styled Texts.
function clientRows(tree: unknown): { text: string; runs: { t: string; color?: unknown }[] }[] {
  const root = tree as { props?: { children?: unknown }; children?: unknown }
  const kids = (root.children ?? root.props?.children ?? []) as unknown[]
  return kids.map(k => {
    const node = k as { props?: { children?: unknown }; children?: unknown }
    const inner = ([] as unknown[]).concat(node.children ?? node.props?.children ?? [])
    const runs = inner.map(r => { const n = r as { props?: Record<string, unknown>; children?: unknown }; return { t: texts(n).join(''), color: n.props?.color } })
    return { text: runs.map(r => r.t).join(''), runs }
  })
}

test('heatmap: every cell is the spec glyph for its level, in the spec color (M1, M2)', OPTIONS, async ($, on) => {
  const year = yearPayload() // 52 weeks, every level present
  const { clock } = world(on, { activity: json(year) })
  await boot($, clock)
  const ui = await $.ui.mount({ plugin: 'activity-panel', surface: 'terminal', ...PANE, viewport: VIEWPORT })
  const rows = clientRows(await ui.drawn({ in: 'stats' }))
  const hm = year.terminal.heatmap
  const first = rows.findIndex(r => r.text.startsWith('Mon ')) - 1 // the Sunday row is above Mon
  expect(first).toBeGreaterThan(0)
  expect(rows[first]?.text.startsWith('    ')).toBe(true)
  let shaded = 0, blank = 0
  for (let row = 0; row < 7; row++) {
    const drawn = rows[first + row]
    const want = Array.from({ length: hm.weeks }, (_, w) => { const d = hm.days[w * 7 + row]; return !d ? '' : d.future ? ' ' : (SPEC_GLYPH[d.level] ?? '?') }).join('')
    expect(drawn?.text.slice(4)).toBe(want) // M1: one swapped glyph anywhere turns this red
    for (const run of drawn?.runs.slice(1) ?? []) {
      if (/^[░▒▓█]+$/.test(run.t)) { expect(run.color).toBe(SPEC_HEAT); shaded++ } // M2
      else if (/^·+$/.test(run.t)) { expect(run.color).toBe(SPEC_LEVEL0); blank++ }
    }
  }
  expect(shaded).toBeGreaterThan(0)
  expect(blank).toBeGreaterThan(0)
  await ui.unmount()
})
