#!/usr/bin/env node
// activity.test.mjs - Stage D proof for the activity.v1 emitter (live mode).
//
// Imported by buckets.test.mjs so `npm test` runs it; also runnable alone:
//   node --test activity.test.mjs
//
// PARITY needs the frozen snapshots Stage R captured /stats against, cloned (gitignored) at
// data/snapshots/a120d and data/snapshots/b120d. They hold real transcripts and stay out of
// git, so on a clone without them each parity test is SKIPPED with the missing path as its
// reason (node:test prints it), never passed. Everything else runs on synthetic trees.

import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { spawn } from 'node:child_process';
import {
  parseArgs, runLive, collect, validate, streaks, terminalHeatmap, desktopHeatmap,
  terminalFromKey, desktopCutoffKey, localKey, writeActivity, acquireRefreshLock,
} from './extract.mjs';
import { tree, asst, user, syntheticProjects, SYNTHETIC_NOW, skipUnless } from './synthetic.test.mjs';

const HERE = path.dirname(new URL(import.meta.url).pathname);
const SCHEMA = JSON.parse(fs.readFileSync(path.join(HERE, 'reference', 'activity.v1.schema.json'), 'utf8'));
const SNAP_A = path.join(HERE, 'data', 'snapshots', 'a120d', 'projects');
const SNAP_B = path.join(HERE, 'data', 'snapshots', 'b120d', 'projects');

// Captured /stats values (Stage R, reference/DATA_SPEC.md section 5). Clone a120d, /stats sent
// 2026-10-14T18:02:32Z, capture session 51a76239 excluded. Exact integers come from the
// engine's own cache (history) and the A = B census; drawn strings match these exactly.
const TERMINAL_CAPTURE = {
  all: { sessions: 752, messages: 245838, total: 34242148957, input: 14360227, output: 170912785, cache_read: 33203739996, cache_write: 853135949, active: 65, denom: 107, longest: 6178367542, lstreak: 14, day: '2026-08-25', fav: 'claude-sonnet-5', shares: ['55.2', '16.0', '10.7', '5.4'] },
  '7d': { sessions: 17, messages: 8097, total: 890099416, input: 6964, output: 4726659, cache_read: 868713242, cache_write: 16652551, active: 3, denom: 7, longest: 104207528, lstreak: 3, day: '2026-10-14', fav: 'claude-sonnet-5-5', shares: ['53.2', '45.3', '1.4', '0.1'] },
  '30d': { sessions: 91, messages: 46596, total: 5707782476, input: 159989, output: 33194957, cache_read: 5578554950, cache_write: 95872580, active: 15, denom: 30, longest: 535417171, lstreak: 5, day: '2026-09-28', fav: 'claude-sonnet-5-5', shares: ['31.5', '22.2', '22.1', '19.4'] },
};
const CURRENT_STREAK = 3;
// Desktop screenshots (reference/raw, 2026-10-14) reproduced by replaying clone b120d as of the
// desktop worker's logged run at 09:49:49 CDT.
const DESKTOP_SHOT = { sessions: 744, messages: 207070, total: 33866582237, active: 65, peak: 15, fav: 'claude-sonnet-5', hobbit: 'You’ve used ~275,338× more tokens than The Hobbit.',
  rows: [['Sonnet 5', '55.8'], ['Opus 5', '16.2'], ['Fable 5', '10.8'], ['Fable 5.1', '5.4'], ['Sonnet 5.5', '4.5'], ['Opus 4.8', '4.0'], ['Opus 5.5', '2.9'], ['Haiku 4.5', '0.2']] };

const HOW = 'clone the Stage R snapshot there; see README';
const SKIP_A = skipUnless(SNAP_A, HOW), SKIP_B = skipUnless(SNAP_B, HOW);
function live(args) {
  const out = path.join(fs.mkdtempSync(path.join(os.tmpdir(), 'act-')), 'activity.json');
  const opts = parseArgs(['--source', 'live', '--no-cache', '--activity-out', out, ...args]);
  const origLog = console.log; console.log = () => {};
  try { runLive(opts); } finally { console.log = origLog; }
  return { payload: JSON.parse(fs.readFileSync(out, 'utf8')), out };
}

let snapA = null;
const getA = () => (snapA ??= live(['--projects', SNAP_A, '--now', '2026-10-14T18:02:32Z', '--exclude-session', '51a76239-4a6c-43a9-a8ee-0e3f5d07261d', '--desktop-seed', 'none']).payload);

// ─── parity ─────────────────────────────────────────────────────────────────

for (const r of ['all', '7d', '30d']) {
  test(`parity: terminal ${r} equals the captured /stats exactly`, { skip: SKIP_A }, () => {
    const x = getA().terminal.ranges[r], c = TERMINAL_CAPTURE[r];
    assert.equal(x.sessions.value, c.sessions, 'sessions');
    assert.equal(x.messages.value, c.messages, 'messages');
    assert.equal(x.tokens.total.value, c.total, 'total tokens');
    assert.equal(x.tokens.input.value, c.input, 'input');
    assert.equal(x.tokens.output.value, c.output, 'output');
    assert.equal(x.tokens.cache_read.value, c.cache_read, 'cache read');
    assert.equal(x.tokens.cache_write.value, c.cache_write, 'cache write');
    assert.equal(x.active_days.value, c.active, 'active days');
    assert.equal(x.days_denominator.value, c.denom, 'days denominator');
    assert.equal(x.longest_session_ms.value, c.longest, 'longest session');
    assert.equal(x.longest_streak.value, c.lstreak, 'longest streak');
    assert.equal(x.most_active_day.value, c.day, 'most active day');
    assert.equal(x.favorite_model.value, c.fav, 'favorite model');
    assert.deepEqual(x.models.slice(0, 4).map((m) => m.share_pct), c.shares, 'model shares');
  });
}
test('parity: terminal current streak (all-time, drawn on every range)', { skip: SKIP_A }, () => {
  assert.equal(getA().terminal.current_streak.value, CURRENT_STREAK);
});
test('parity: desktop card equals both screenshots (replay of the 09:49:49 CDT worker run)', { skip: SKIP_B }, () => {
  const p = live(['--projects', SNAP_B, '--now', '2026-10-14T14:49:49Z', '--as-of', '2026-10-14T14:49:49Z', '--exclude-session', '7e51c80b-d041-456d-b3a4-f9c9d7e84a9b', '--desktop-seed', 'none']).payload;
  const a = p.desktop.ranges.all;
  assert.equal(p.desktop.window_from, '2026-04-15');
  assert.equal(a.sessions.value, DESKTOP_SHOT.sessions);
  assert.equal(a.messages.value, DESKTOP_SHOT.messages);
  assert.equal(a.total_tokens.value, DESKTOP_SHOT.total);
  assert.equal(a.active_days.value, DESKTOP_SHOT.active);
  assert.equal(p.desktop.peak_hour.value, DESKTOP_SHOT.peak);
  assert.equal(a.favorite_model.value, DESKTOP_SHOT.fav);
  assert.ok(a.books_candidates.some((b) => b.text === DESKTOP_SHOT.hobbit), 'books line');
  assert.deepEqual(a.models.map((m) => [m.display_name, m.share_pct]), DESKTOP_SHOT.rows);
});
function wrongUnit(payload) {
  for (const r of Object.values(payload.terminal.ranges)) {
    const perDay = r.daily_model_tokens.reduce((s, d) => s + Object.values(d.tokens_by_model).reduce((a, b) => a + b, 0), 0);
    const perModel = r.models.reduce((s, m) => s + m.tokens, 0);
    assert.ok(perModel > 0, 'a zero total proves nothing');
    assert.equal(perModel, perDay);
    assert.equal(perModel, r.tokens.total.value);
  }
}
test('wrong-unit: per-model token sums equal per-day sums (snapshot a120d)', { skip: SKIP_A }, () => wrongUnit(getA()));
test('wrong-unit: per-model token sums equal per-day sums (synthetic tree)', () => wrongUnit(live(['--projects', syntheticProjects(), '--now', SYNTHETIC_NOW]).payload));

// ─── synthetic transcripts ──────────────────────────────────────────────────

test('dedupe: none, exactly as extracted (two records of one message.id both count)', () => {
  const root = tree({ 'p/s1.jsonl': [user('2026-10-10T15:00:00Z'), asst('2026-10-10T15:00:01Z', 'msg_1', 100), asst('2026-10-10T15:00:02Z', 'msg_1', 100)] });
  const p = live(['--projects', root, '--now', '2026-10-10T18:00:00Z']).payload;
  assert.equal(p.terminal.ranges.all.tokens.total.value, 200);
  assert.equal(p.terminal.ranges.all.messages.value, 3);
});
test('subagent files count for tokens but not messages or sessions; unlisted files ignored', () => {
  const root = tree({
    'p/s1.jsonl': [user('2026-10-10T15:00:00Z'), asst('2026-10-10T15:00:01Z', 'a', 10)],
    'p/s1/subagents/agent-x.jsonl': [asst('2026-10-10T15:01:00Z', 'b', 1000, { isSidechain: true })],
    'p/s1/journal.jsonl': [asst('2026-10-10T15:02:00Z', 'c', 99999)],
  });
  const r = live(['--projects', root, '--now', '2026-10-10T18:00:00Z']).payload.terminal.ranges.all;
  assert.equal(r.tokens.total.value, 1010);
  assert.equal(r.messages.value, 2);
  assert.equal(r.sessions.value, 1);
});
test('malformed lines are counted, never silently dropped', () => {
  const root = tree({ 'p/s1.jsonl': [user('2026-10-10T15:00:00Z'), '{not json', asst('2026-10-10T15:00:01Z', 'a', 10)] });
  const p = live(['--projects', root, '--now', '2026-10-10T18:00:00Z']).payload;
  assert.equal(p.source.malformed_line_count, 1);
  assert.equal(p.terminal.ranges.all.messages.value, 2);
});
test('anti-vacuity: an empty projects directory throws', () => {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'empty-'));
  assert.throws(() => collect(root, { exclude: [], cachePath: null, noCache: true, asOf: null }), /0 main session files/);
});
test('fail closed: the writer refuses an invalid payload and the previous file is untouched', () => {
  const root = tree({ 'p/s1.jsonl': [user('2026-10-10T15:00:00Z')] });
  const { out, payload } = live(['--projects', root, '--now', '2026-10-10T18:00:00Z']);
  const before = fs.readFileSync(out, 'utf8');
  const bad = structuredClone(payload);
  bad.terminal.ranges.all.sessions = { value: 0, provenance: 'unknown' };
  // the payload goes through the real writer, the one runLive and runArchive call
  assert.throws(() => writeActivity(bad, out), /activity\.v1 validation failed/);
  assert.equal(fs.readFileSync(out, 'utf8'), before);
  assert.deepEqual(fs.readdirSync(path.dirname(out)), ['activity.json'], 'no temp file left behind');
});

// ─── streaks, windows, heatmaps ─────────────────────────────────────────────

test('streak: today with no activity yet breaks the current streak (D-9)', () => {
  assert.deepEqual(streaks(['2026-10-12', '2026-10-13'], '2026-10-14'), { current: 0, longest: 2 });
  assert.deepEqual(streaks(['2026-10-12', '2026-10-13', '2026-10-14'], '2026-10-14'), { current: 3, longest: 3 });
  assert.deepEqual(streaks(['2026-10-10', '2026-10-12', '2026-10-13'], '2026-10-13'), { current: 2, longest: 2 });
});
test('range edges: terminal from-key is the UTC date of now minus N-1 local days (D-10)', () => {
  assert.equal(terminalFromKey(Date.parse('2026-10-14T18:02:32Z'), 7), '2026-10-08');
  assert.equal(terminalFromKey(Date.parse('2026-10-14T18:02:32Z'), 30), '2026-09-15');
  // 23:30 CDT on Oct 14 is 04:30Z Oct 15: six local days back is Oct 8 23:30 CDT = Oct 9 UTC
  assert.equal(terminalFromKey(Date.parse('2026-10-15T04:30:00Z'), 7), '2026-10-09');
});
test('range edges: desktop cutoff is today minus N-1 local days (DD-9)', () => {
  assert.equal(desktopCutoffKey('2026-10-14', 7), '2026-10-08');
  assert.equal(desktopCutoffKey('2026-10-14', 30), '2026-09-15');
  assert.equal(desktopCutoffKey('2026-03-09', 2), '2026-03-08');
});
test('heatmaps: week columns roll over correctly at year end', () => {
  const t = terminalHeatmap([{ date: '2027-01-02', messageCount: 5, sessionCount: 1 }], Date.parse('2027-01-02T18:00:00Z'));
  assert.equal(t.days.length, 52 * 7);
  const last = t.days.slice(-7).map((d) => d.date);
  assert.deepEqual(last, ['2026-12-27', '2026-12-28', '2026-12-29', '2026-12-30', '2026-12-31', '2027-01-01', '2027-01-02']);
  for (let i = 0; i < t.days.length; i += 7) assert.equal(new Date(`${t.days[i].date}T12:00:00`).getDay(), 0, 'every column starts on Sunday');
  assert.equal(t.days.at(-1).level, 4);
  const d = desktopHeatmap([{ date: '2026-12-31', messageCount: 4 }], '2026-12-31');
  assert.equal(d.days.length, 182);
  assert.deepEqual(d.days.slice(-7).map((x) => x.date), ['2026-12-27', '2026-12-28', '2026-12-29', '2026-12-30', '2026-12-31', '2027-01-01', '2027-01-02']);
  assert.deepEqual(d.days.slice(-3).map((x) => x.future), [false, true, true]); // today is Thu Dec 31
  assert.equal(d.days.at(-3).lightness, 48); // the max day: t = 1, L = 80 - 32
  assert.equal(d.days.at(-4).lightness, null);
});
test('terminal heatmap: local cell date looks up the UTC-keyed day map (T-b6)', () => {
  // a message at 20:00 CDT on Oct 13 is keyed 2026-10-14 (UTC) and draws in the Oct 14 cell
  const root = tree({ 'p/s1.jsonl': [user('2026-10-14T01:00:00Z')] });
  const p = live(['--projects', root, '--now', '2026-10-14T18:00:00Z']).payload;
  const cell = (k) => p.terminal.heatmap.days.find((d) => d.date === k);
  assert.equal(localKey(Date.parse('2026-10-14T01:00:00Z')), '2026-10-13');
  assert.equal(cell('2026-10-14').count, 1);
  assert.equal(cell('2026-10-13').count, 0);
});

// ─── cache and schema ───────────────────────────────────────────────────────

test('cache equivalence: a warm-cache run is byte-identical to a full rebuild', () => {
  const root = tree({ 'p/s1.jsonl': [user('2026-10-10T15:00:00Z'), asst('2026-10-10T15:00:01Z', 'a', 10)], 'q/s2.jsonl': [user('2026-10-11T15:00:00Z')] });
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'cache-'));
  const cache = path.join(dir, 'c.json'), warm = path.join(dir, 'warm.json'), full = path.join(dir, 'full.json');
  const run = (extra, out) => { const o = parseArgs(['--source', 'live', '--projects', root, '--now', '2026-10-11T18:00:00Z', '--activity-out', out, ...extra]); const l = console.log; console.log = () => {}; try { runLive(o); } finally { console.log = l; } };
  run(['--cache', cache], warm); // cold, writes cache
  fs.appendFileSync(path.join(root, 'q', 's2.jsonl'), JSON.stringify(asst('2026-10-11T15:00:05Z', 'b', 7)) + '\n');
  run(['--cache', cache], warm); // warm: one file re-parsed
  run(['--no-cache'], full);
  assert.equal(fs.readFileSync(warm, 'utf8'), fs.readFileSync(full, 'utf8'));
  assert.equal(JSON.parse(fs.readFileSync(full, 'utf8')).terminal.ranges.all.tokens.total.value, 17);
});
test('schema: the fixture validates', () => {
  const fx = JSON.parse(fs.readFileSync(path.join(HERE, 'reference', 'activity.fixture.json'), 'utf8'));
  assert.deepEqual(validate(SCHEMA, fx), []);
});
test('schema: out/activity.json validates', { skip: skipUnless(path.join(HERE, 'out', 'activity.json'), 'run `npm run extract` or open a session with the mod') }, () => {
  const p = path.join(HERE, 'out', 'activity.json');
  assert.deepEqual(validate(SCHEMA, JSON.parse(fs.readFileSync(p, 'utf8'))), []);
});
test('schema: the validator rejects a fake zero, a bad level and an extra key', () => {
  const fx = JSON.parse(fs.readFileSync(path.join(HERE, 'reference', 'activity.fixture.json'), 'utf8'));
  const a = structuredClone(fx); a.terminal.ranges.all.sessions = { value: 0, provenance: 'unknown' };
  const b = structuredClone(fx); b.terminal.heatmap.days[0].level = 5;
  const c = structuredClone(fx); c.extra = 1;
  for (const bad of [a, b, c]) assert.ok(validate(SCHEMA, bad).length > 0);
});
test('cost: an assumed rate turns cost into a range', () => {
  const root = tree({ 'p/s1.jsonl': [user('2026-10-10T15:00:00Z'), { ...asst('2026-10-10T15:00:01Z', 'a', 1000000), message: { id: 'a', model: 'claude-not-in-pricing', usage: { input_tokens: 1000000, output_tokens: 0, cache_read_input_tokens: 0, cache_creation_input_tokens: 0 } } }] });
  const c = live(['--projects', root, '--now', '2026-10-10T18:00:00Z']).payload.plus.cost_usd;
  assert.equal(c.low.value, 0);
  assert.equal(c.high.value, 2);
  assert.equal(c.high.provenance, 'estimated');
  assert.deepEqual(c.assumed_models, ['claude-not-in-pricing']);
});

// ─── concurrency: several sessions refresh the same out/ at once ────────────

const EXTRACT = path.join(HERE, 'extract.mjs');
function child(args) {
  return new Promise((resolve) => {
    const p = spawn(process.execPath, [EXTRACT, '--source', 'live', ...args], { stdio: ['ignore', 'pipe', 'pipe'] });
    let out = '', err = '';
    p.stdout.on('data', (d) => { out += d; }); p.stderr.on('data', (d) => { err += d; });
    p.on('close', (code) => resolve({ code, out, err }));
  });
}
const waitFor = async (ms) => new Promise((r) => setTimeout(r, ms));

test('concurrency: 5 refreshes at once leave one valid payload, byte-identical to a single run', async () => {
  const root = syntheticProjects();
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'conc-'));
  const args = (sub) => ['--projects', root, '--now', SYNTHETIC_NOW, '--activity-out', path.join(dir, sub, 'activity.json'), '--cache', path.join(dir, sub, 'cache.json')];
  const single = await child(args('single'));
  assert.equal(single.code, 0, single.err);
  const runs = await Promise.all(Array.from({ length: 5 }, () => child(args('shared'))));
  for (const r of runs) assert.equal(r.code, 0, r.err);
  const bytes = fs.readFileSync(path.join(dir, 'shared', 'activity.json'), 'utf8');
  assert.equal(bytes, fs.readFileSync(path.join(dir, 'single', 'activity.json'), 'utf8'));
  assert.deepEqual(validate(SCHEMA, JSON.parse(bytes)), []);
  // every run either scanned under the lock or joined one that did; nothing is left behind
  for (const r of runs) assert.ok(/^live: \d+ files/m.test(r.out) || /^live: joined the refresh pid \d+/m.test(r.out), r.out);
  assert.deepEqual(fs.readdirSync(path.join(dir, 'shared')).sort(), ['activity.json', 'cache.json']);
});

test('concurrency: while the lock is held no refresh scans; when it lands, all of them reuse it', async () => {
  const root = syntheticProjects();
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'held-'));
  const out = path.join(dir, 'activity.json');
  const reference = live(['--projects', root, '--now', SYNTHETIC_NOW]).out;
  const lock = acquireRefreshLock(out); // this test process is the live owner
  assert.equal(lock.acquired, true);
  const waiting = Array.from({ length: 5 }, () => child(['--projects', root, '--now', SYNTHETIC_NOW, '--activity-out', out, '--no-cache']));
  await waitFor(1500);
  assert.equal(fs.existsSync(out), false, 'a refresh wrote while another held the lock');
  fs.copyFileSync(reference, out); // the owner's output lands, then the owner lets go
  lock.release();
  const runs = await Promise.all(waiting);
  for (const r of runs) {
    assert.equal(r.code, 0, r.err);
    assert.match(r.out, new RegExp(`^live: joined the refresh pid ${process.pid}`, 'm'), 'it scanned instead of reusing the owner\'s output');
  }
  assert.equal(fs.readFileSync(out, 'utf8'), fs.readFileSync(reference, 'utf8'));
  assert.equal(fs.existsSync(`${out}.lock`), false);
});

test('concurrency: a lock left by a dead process is taken over; a live one times out and fails closed', () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'stale-'));
  const out = path.join(dir, 'activity.json');
  fs.writeFileSync(out, 'previous');
  // a pid that is not running (pids are below 2^22 on macOS and Linux)
  fs.writeFileSync(`${out}.lock`, JSON.stringify({ pid: 4194303, started: Date.now() }));
  const taken = acquireRefreshLock(out, { waitMs: 200 });
  assert.equal(taken.acquired, true);
  assert.equal(taken.isHeld(), true);
  // now held by this live process: a second taker waits, then throws and leaves the output alone
  assert.throws(() => acquireRefreshLock(out, { waitMs: 200 }), /still holds/);
  assert.equal(fs.readFileSync(out, 'utf8'), 'previous');
  taken.release();
  assert.equal(fs.existsSync(`${out}.lock`), false);
});

test('entry: run through a symlinked path the extractor still runs and writes (no silent exit 0)', async () => {
  const root = tree({ 'p/s1.jsonl': [user('2026-10-10T15:00:00Z')] });
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'link-'));
  const link = path.join(dir, 'extract.mjs');
  fs.symlinkSync(EXTRACT, link);
  const out = path.join(dir, 'out', 'activity.json');
  const r = await new Promise((resolve) => {
    const p = spawn(process.execPath, [link, '--source', 'live', '--projects', root, '--now', '2026-10-10T18:00:00Z', '--activity-out', out, '--no-cache'], { stdio: ['ignore', 'pipe', 'pipe'] });
    let o = ''; p.stdout.on('data', (d) => { o += d; }); p.on('close', (code) => resolve({ code, o }));
  });
  assert.equal(r.code, 0);
  assert.match(r.o, /^live: 1 files/m);
  assert.deepEqual(validate(SCHEMA, JSON.parse(fs.readFileSync(out, 'utf8'))), []);
});
