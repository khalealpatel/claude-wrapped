// panel.test.ts - activity-panel under `claude plugin test`, end to end: the test's hooks stand
// for the engine beneath the plugin (process.run, fs.read, store, clock), so every drawing below
// comes through the plugin's own refresh -> validate -> $.state path.
import { expect, mock, test } from 'claude-code/testing'
import type { Engine, MockClock } from 'claude-code/testing'
import type { On } from 'claude-code'

import { lineText, terminalScreen } from '../hooks/format'
import { validate } from '../hooks/validate'
import { FIXTURE, SCHEMA } from './contract.gen'
import { measure, texts, yearPayload } from './helpers'

const OPTIONS = { options: { repoPath: '/repo', nodePath: '/bin/node', extraArgs: '' } }
const PANE = { component: 'Pane', requestId: 'activity', props: { title: 'Activity', isFocused: true, bodyColumns: 116, placement: 'inline', scroll: { offset: 0, bodyRows: 30 }, view: {} } } as const
const BAND = { component: 'AbovePrompt', props: { hasSurvey: false, isWorking: false, maxRows: 4, bodyColumns: 115, scroll: { offset: 0, bodyRows: 3 }, view: {} } } as const
const VIEWPORT = { columns: 120, rows: 60 }
const CMD = { origin: { kind: 'composer' as const }, presentation: { isFullscreen: false, columns: 120 } }

type World = { activity: string; exitCode?: number; store?: Record<string, unknown> }
// The engine beneath the plugin: an extractor run, the two files it reads, a store, a clock.
function world(on: On, w: World) {
  const writes: [string, unknown][] = []
  const kept = new Map<string, unknown>(Object.entries(w.store ?? {}))
  on('store.get', ($, e) => ({ value: kept.get(e.key) }))
  on('store.set', ($, e) => { writes.push([e.key, e.value]); kept.set(e.key, e.value); return { value: undefined } })
  const clock = mock.clock(on)
  on('session.start', ($, e) => ({ cwd: e.cwd }))
  on('command.register', ($, e) => ({ value: { command: e.name } }))
  on('ui.open', () => ({ value: { isPlaced: true } }))
  // the engine's own band when no plugin draws one: nothing
  on('ui.render', { component: 'AbovePrompt' }, ($, e) => $.ui.resolve(e).Box({}))
  on('process.run', () => ({ value: { exitCode: w.exitCode ?? 0, stdout: '', stderr: '', isStdoutTruncated: false, isStderrTruncated: false } }))
  on('fs.read', ($, e) => ({ value: e.path.endsWith('activity.v1.schema.json') ? JSON.stringify(SCHEMA) : w.activity }))
  return { clock, writes }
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
