#!/usr/bin/env node
// extract.mjs - deterministic, dependency-free extractor for Claude Code transcripts.
//
// Two source modes, one walker, one parser:
//   archive (default)  a frozen archive -> out/wrapped.json + out/public.json + out/activity.json
//   live               ~/.claude/projects (or --projects PATH) -> out/activity.json only
// out/activity.json follows reference/activity.v1.schema.json in both modes.
//
// READ-ONLY on every transcript tree. This process opens transcripts with read calls only
// and never writes, moves, or deletes anything under the archive or under ~/.claude. The
// trees are treated as a secrets store: they contain live credentials in message bodies,
// so no message content, file path, session id, or project name ever reaches
// out/public.json. out/wrapped.json and out/activity.json are local-only and NOT
// publishable.
//
// DETERMINISM CONTRACT
//   Identical input bytes produce identical output bytes. All object keys are sorted
//   recursively. In archive mode there is exactly one clock and it is derived from the
//   archive's own newest mtime (clock_source=archive_max_mtime), never from Date.now().
//   Live mode uses the wall clock unless --now pins it.
//
// DEFINITIONS
//   reference/DATA_SPEC.md: D-1..D-18 (terminal /stats, Claude Code 2.1.295) and DD-1..DD-11
//   (desktop /stats worker). Every activity.v1 number is computed from transcript records
//   by those definitions.
//
// USAGE
//   node extract.mjs                                   (archive: ~/claude-archive/2026-08-24)
//   node extract.mjs --archive PATH
//   node extract.mjs --source live --emit activity     (what the claude-activity mod runs)
//   flags: --projects PATH  --now ISO  --as-of ISO  --exclude-session ID (repeatable)
//          --activity-out FILE  --cache FILE  --no-cache  --full-rebuild  --verify-cache
//          --out-dir DIR (archive: where wrapped.json, public.json and activity.json go; default out/)
//          --desktop-seed auto|none

// Every local date and hour below is America/Chicago, which is also how the engine and the
// desktop app compute local values on this Mac. Set before any Date is created.
process.env.TZ = 'America/Chicago';

import fs from 'node:fs';
import path from 'node:path';
import os from 'node:os';
import crypto from 'node:crypto';
import { fileURLToPath } from 'node:url';

// ─── configuration ──────────────────────────────────────────────────────────

const HERE = path.dirname(fileURLToPath(import.meta.url));
const DEFAULT_ARCHIVE = path.join(os.homedir(), 'claude-archive', '2026-08-24');
const DEFAULT_LIVE = path.join(os.homedir(), '.claude', 'projects');
const SCHEMA_PATH = path.join(HERE, 'reference', 'activity.v1.schema.json');
const TZ = 'America/Chicago';
const SWEEP_MINUTES = [5, 10, 15, 30];
// 30 min is carried forward from the prior art's DEFAULT_GAP_CAP_MINUTES so the two
// runs are comparable. It is a CHOICE, restated here rather than inherited silently:
// the prior deck never printed its threshold, which is defect D1's real damage.
const PRIMARY_THRESHOLD_MIN = 30;
const SWEEP_RANGE_TRIGGER = 0.15; // >15% spread across the sweep forces a range headline

// DATA_SPEC D-3 / DD-3 / DD-2 constants, as read from the 2.1.295 binary and app.asar.
const TAIL_BYTES = 104857600;
const DESKTOP_MAX_FILE = 1073741824;
const DESKTOP_MAX_LINE = 16777216;
const DESKTOP_WINDOW_MS = 157248e5; // 182 days
const STATS_TYPES = new Set(['user', 'assistant', 'attachment', 'system']); // D-4
const SYNTHETIC = '<synthetic>';
const DAY_MS = 86400000;

// DATA_SPEC section 6: display names seen in captures and screenshots. Unlisted ids -> null.
const DISPLAY_NAMES = {
  'claude-sonnet-5': 'Sonnet 5', 'claude-sonnet-5-5': 'Sonnet 5.5', 'claude-opus-5': 'Opus 5',
  'claude-opus-5-5': 'Opus 5.5', 'claude-opus-4-8': 'Opus 4.8', 'claude-fable-5': 'Fable 5',
  'claude-fable-5-1': 'Fable 5.1', 'claude-haiku-5-5': 'Haiku 5.5', 'claude-haiku-4-5-20251001': 'Haiku 4.5',
};
// REFERENCE_SPEC T-d9 / T-d10 / D-d5 (values, not code).
const BOOKS_TERMINAL = [['The Little Prince', 22000], ['The Old Man and the Sea', 35000], ['A Christmas Carol', 37000], ['Animal Farm', 39000], ['Fahrenheit 451', 60000], ['The Great Gatsby', 62000], ['Slaughterhouse-Five', 64000], ['Brave New World', 83000], ['The Catcher in the Rye', 95000], ["Harry Potter and the Philosopher's Stone", 103000], ['The Hobbit', 123000], ['1984', 123000], ['To Kill a Mockingbird', 130000], ['Pride and Prejudice', 156000], ['Dune', 244000], ['Moby-Dick', 268000], ['Crime and Punishment', 274000], ['A Game of Thrones', 381000], ['Anna Karenina', 468000], ['Don Quixote', 520000], ['The Lord of the Rings', 576000], ['The Count of Monte Cristo', 603000], ['Les Misérables', 689000], ['War and Peace', 730000]];
const ACTIVITIES = [['a TED talk', 18], ['an episode of The Office', 22], ['listening to Abbey Road', 47], ['a yoga class', 60], ['a World Cup soccer match', 90], ['a half marathon (average time)', 120], ['the movie Inception', 148], ['watching Titanic', 195], ['a transatlantic flight', 420], ['a full night of sleep', 480]];
const BOOKS_DESKTOP = [['The Little Prince', 22000], ['Animal Farm', 39000], ['The Great Gatsby', 62000], ["Harry Potter and the Philosopher's Stone", 103000], ['The Hobbit', 123000], ['Pride and Prejudice', 156000], ['Dune', 244000], ['Moby-Dick', 268000], ['The Lord of the Rings', 576000], ['War and Peace', 730000]];

export function parseArgs(argv) {
  const out = { archive: null, source: 'archive', projects: null, emit: new Set(), now: null, asOf: null, exclude: [],
    activityOut: null, outDir: null, cache: null, noCache: false, fullRebuild: false, verifyCache: false, desktopSeed: 'auto' };
  const need = (i) => { if (argv[i + 1] === undefined) throw new Error(`${argv[i]} needs a value`); return argv[i + 1]; };
  for (let i = 0; i < argv.length; i++) {
    const a = argv[i];
    if (a === '--archive') out.archive = need(i++);
    else if (a === '--source') { out.source = need(i++); if (!['archive', 'live'].includes(out.source)) throw new Error(`--source must be archive or live, got ${out.source}`); }
    else if (a === '--projects') out.projects = need(i++);
    else if (a === '--emit') { const v = need(i++); if (v !== 'activity') throw new Error(`--emit supports only activity, got ${v}`); out.emit.add(v); }
    else if (a === '--now') { out.now = Date.parse(need(i++)); if (Number.isNaN(out.now)) throw new Error('--now is not a date'); }
    else if (a === '--as-of') { out.asOf = Date.parse(need(i++)); if (Number.isNaN(out.asOf)) throw new Error('--as-of is not a date'); }
    else if (a === '--exclude-session') out.exclude.push(need(i++));
    else if (a === '--activity-out') out.activityOut = need(i++);
    else if (a === '--out-dir') out.outDir = need(i++);
    else if (a === '--cache') out.cache = need(i++);
    else if (a === '--no-cache') out.noCache = true;
    else if (a === '--full-rebuild') out.fullRebuild = true;
    else if (a === '--verify-cache') out.verifyCache = true;
    else if (a === '--desktop-seed') { out.desktopSeed = need(i++); if (!['auto', 'none'].includes(out.desktopSeed)) throw new Error('--desktop-seed must be auto or none'); }
    else throw new Error(`unknown flag: ${a}`);
  }
  if (out.source === 'live') {
    if (out.archive) throw new Error('--archive and --source live are exclusive');
    out.emit.add('activity');
  }
  return out;
}

// ─── deterministic serialization ────────────────────────────────────────────

function sortDeep(v) {
  if (Array.isArray(v)) return v.map(sortDeep);
  if (v && typeof v === 'object') {
    const o = {};
    for (const k of Object.keys(v).sort()) o[k] = sortDeep(v[k]);
    return o;
  }
  return v;
}
export const stableStringify = (v) => JSON.stringify(sortDeep(v), null, 2) + '\n';

// round to a fixed precision so float accumulation order cannot leak into bytes
const r2 = (n) => Math.round(n * 100) / 100;
const r4 = (n) => Math.round(n * 10000) / 10000;

// ─── timezone bucketing (memoized: Intl is far too slow per-timestamp) ──────

const fmt = new Intl.DateTimeFormat('en-US', {
  timeZone: TZ, year: 'numeric', month: '2-digit', day: '2-digit',
  hour: '2-digit', hour12: false, weekday: 'long',
});
const tzCache = new Map();
// DST transitions land on hour boundaries, so an hour bucket has one stable offset.
export function chicago(ms) {
  const bucket = Math.floor(ms / 3600000);
  let hit = tzCache.get(bucket);
  if (hit === undefined) {
    const p = fmt.formatToParts(new Date(bucket * 3600000));
    const g = (t) => p.find((x) => x.type === t).value;
    let hour = g('hour');
    if (hour === '24') hour = '00'; // en-US h23/h24 edge
    hit = { date: `${g('year')}-${g('month')}-${g('day')}`, hour: Number(hour), weekday: g('weekday') };
    tzCache.set(bucket, hit);
  }
  return hit;
}
// D-1: the terminal's day key is the UTC calendar date. DD-5: the desktop's is local.
export const utcKey = (ms) => new Date(ms).toISOString().slice(0, 10);
export const localKey = (ms) => chicago(ms).date;
// A local Date shifted by whole calendar days at the same wall-clock time (JS setDate).
function shiftLocalDays(ms, days) { const d = new Date(ms); d.setDate(d.getDate() + days); return d.getTime(); }
function addUtcDays(key, n) { const h = new Date(key); h.setUTCDate(h.getUTCDate() + n); return utcKey(h.getTime()); }
const localMidnight = (key) => new Date(`${key}T00:00:00`).getTime();

// D-10: from-key of the terminal's Last N days. DD-9: desktop card cutoff.
export function terminalFromKey(nowMs, n) { return utcKey(shiftLocalDays(nowMs, -(n - 1))); }
export function desktopCutoffKey(todayLocal, n) {
  const [y, m, d] = todayLocal.split('-').map(Number);
  const t = new Date(y, m - 1, d); t.setDate(t.getDate() - (n - 1));
  return localKey(t.getTime());
}

// ─── walk (one walker for both modes) ───────────────────────────────────────

// Returns every .jsonl under each project directory, in readdir order, and marks which
// ones /stats lists (DATA_SPEC D-2): a project's top-level files, plus
// <project>/<dir>/subagents/agent-*.jsonl.
export function walkJsonl(dir) {
  const main = [], sub = [], projects = [];
  for (const proj of fs.readdirSync(dir, { withFileTypes: true })) {
    if (!proj.isDirectory()) continue;
    const projPath = path.join(dir, proj.name);
    const group = { project: proj.name, mains: [], subs: [] };
    for (const e of fs.readdirSync(projPath, { withFileTypes: true })) {
      const p = path.join(projPath, e.name);
      if (e.isFile() && e.name.endsWith('.jsonl')) { const f = { file: p, project: proj.name, kind: 'main', listed: true }; main.push(f); group.mains.push(f); }
      else if (e.isDirectory()) collectSub(p, proj.name, sub, [e.name], group);
    }
    projects.push(group);
  }
  return { main, sub, projects };
}
function collectSub(dir, project, acc, rel, group) {
  for (const e of fs.readdirSync(dir, { withFileTypes: true })) {
    const p = path.join(dir, e.name);
    if (e.isDirectory()) collectSub(p, project, acc, [...rel, e.name], group);
    else if (e.isFile() && e.name.endsWith('.jsonl')) {
      const listed = rel.length === 2 && rel[1] === 'subagents' && e.name.startsWith('agent-');
      const f = { file: p, project, kind: 'sub', listed };
      acc.push(f);
      if (listed) group.subs.push(f);
    }
  }
}
// /stats file order: per project, top-level files then subagent files (engine Sr).
export function statsList(walk) {
  const out = [];
  for (const g of walk.projects) out.push(...g.mains, ...g.subs);
  return out;
}

// ─── per-file scan: one JSON.parse per line ─────────────────────────────────

const fin = (v) => (typeof v === 'number' && Number.isFinite(v) ? v : 0);
const isPlain = (o) => typeof o === 'object' && o !== null && !Array.isArray(o);
const inProto = (k) => k in Object.prototype;

// Returns a plain-JSON summary of one file that every later computation reads. Nothing in
// it depends on "now", so it is safe to cache (see loadSummaries). asOf (replay) drops
// records whose own timestamp is later than asOf.
export function scanFile(file, kind, asOf = null) {
  const buf = fs.readFileSync(file);
  const size = buf.length;
  // D-3: files over 100 MiB are read tail-only by the terminal renderer.
  let termStart = 0, tailRead = false;
  if (size > TAIL_BYTES) {
    tailRead = true;
    const s = size - TAIL_BYTES; const nl = buf.indexOf(10, s);
    termStart = nl !== -1 && nl < size - 1 ? nl + 1 : s;
  }
  const res = {
    size, tailRead, malformed: 0, lines: 0,
    ts: [], promptIds: [], queueEnqueue: 0, sidechainTrue: 0, sidechainFalse: 0, records: 0,
    t: null, d: null,
  };
  const pids = new Set();
  const termKept = []; // D-4 kept records, file order
  const desk = { first: null, days: {}, internal: 0, longLines: 0 };
  let a = 0;
  while (a < size) {
    let b = buf.indexOf(10, a); if (b === -1) b = size;
    const lineStart = a; a = b + 1;
    if (b === lineStart) continue;
    const raw = buf.toString('utf8', lineStart, b);
    const text = raw.trim();
    if (!text) continue;
    res.lines++;
    let o;
    try { o = JSON.parse(text); } catch { res.malformed++; continue; }
    if (asOf !== null && isPlain(o) && o.timestamp !== undefined) { const t = new Date(o.timestamp).getTime(); if (!Number.isNaN(t) && t > asOf) continue; }
    if (!isPlain(o)) continue;
    // archive fields (top-level fields only)
    if (typeof o.timestamp === 'string') { const ms = Date.parse(o.timestamp); if (!Number.isNaN(ms)) { res.ts.push(ms); res.records++; } }
    if (typeof o.promptId === 'string') pids.add(o.promptId);
    if (o.type === 'queue-operation' && o.operation === 'enqueue') res.queueEnqueue++;
    if (o.isSidechain === true) res.sidechainTrue++; else if (o.isSidechain === false) res.sidechainFalse++;
    // terminal kept record (D-4), inside the tail window when tail-read
    if (lineStart >= termStart && typeof o.type === 'string' && STATS_TYPES.has(o.type)) termKept.push(o);
    // desktop kept record (DD-4)
    if (raw.length > DESKTOP_MAX_LINE) { desk.longLines++; continue; }
    if (o.type !== 'user' && o.type !== 'assistant') continue;
    if (o.userType === 'ant') { desk.internal++; continue; }
    if ((kind === 'main' && o.isSidechain) || !o.timestamp) continue;
    const dt = new Date(o.timestamp).getTime(); if (Number.isNaN(dt)) continue;
    desk.first ??= o.timestamp;
    const k = localKey(dt);
    const day = (desk.days[k] ??= { m: 0, tok: {} });
    day.m++;
    if (o.type !== 'assistant') continue;
    const u = o.message?.usage, model = o.message?.model ?? 'unknown';
    if (!u || model === SYNTHETIC) continue;
    const x = (day.tok[model] ??= [0, 0, 0, 0]);
    x[0] += u.input_tokens ?? 0; x[1] += u.output_tokens ?? 0; x[2] += u.cache_read_input_tokens ?? 0; x[3] += u.cache_creation_input_tokens ?? 0;
  }
  res.promptIds = [...pids];
  res.ts.sort((x, y) => x - y);
  res.d = desk;
  // terminal summary (D-5..D-7), from the kept records in file order
  const ne = kind === 'sub' ? termKept : termKept.filter((e) => !e.isSidechain);
  if (ne.length === 0) res.t = { valid: false };
  else {
    const s = new Date(ne[0].timestamp).getTime(), z = new Date(ne.at(-1).timestamp).getTime();
    if (Number.isNaN(s) || Number.isNaN(z)) res.t = { valid: false };
    else {
      const utc = {}, loc = {};
      let tokenRecords = 0;
      for (const e of ne) {
        const q = new Date(e.timestamp).getTime(); if (Number.isNaN(q)) continue;
        const ku = utcKey(q), kl = localKey(q);
        const du = (utc[ku] ??= { m: 0, r: 0, tok: {} }), dl = (loc[kl] ??= { m: 0, n: 0 });
        du.m++; dl.m++;
        if (e.type !== 'assistant' || !e.message?.usage) continue;
        const u = e.message.usage, model = e.message.model || 'unknown';
        if (model === SYNTHETIC || inProto(model)) continue;
        const vi = fin(u.input_tokens), vo = fin(u.output_tokens), vr = fin(u.cache_read_input_tokens), vw = fin(u.cache_creation_input_tokens);
        const v1h = Math.min(vw, fin(u.cache_creation?.ephemeral_1h_input_tokens));
        const x = (du.tok[model] ??= [0, 0, 0, 0, 0]);
        x[0] += vi; x[1] += vo; x[2] += vr; x[3] += vw; x[4] += v1h;
        dl.n += vi + vo + vr + vw;
        du.r++;
        tokenRecords++;
      }
      res.t = { valid: true, startTs: ne[0].timestamp, startMs: s, startKey: utcKey(s), startLocal: localKey(s), hour: new Date(s).getHours(), duration: z - s, utc, loc, tokenRecords };
    }
  }
  return res;
}

// ─── cache (D7): path + size + mtime + inode + extractor hash ───────────────

const CODE_HASH = crypto.createHash('sha256').update(fs.readFileSync(fileURLToPath(import.meta.url))).digest('hex');

export function loadSummaries(files, opts) {
  const useCache = opts.cachePath && opts.asOf === null && !opts.noCache;
  let cache = { codeHash: CODE_HASH, entries: {} };
  if (useCache && !opts.fullRebuild && fs.existsSync(opts.cachePath)) {
    try {
      const c = JSON.parse(fs.readFileSync(opts.cachePath, 'utf8'));
      if (c.codeHash === CODE_HASH && c.entries) cache = c;
    } catch { /* unreadable cache: full rebuild */ }
  }
  const next = { codeHash: CODE_HASH, entries: {} };
  const stats = { parsed: 0, reused: 0 };
  for (const f of files) {
    const st = fs.statSync(f.file);
    f.mtimeMs = st.mtimeMs; f.ino = st.ino; f.statSize = st.size;
    const key = `${f.kind}:${f.file}`;
    const hit = cache.entries[key];
    if (hit && hit.size === st.size && hit.mtimeMs === st.mtimeMs && hit.ino === st.ino) { f.s = hit.s; stats.reused++; }
    else { f.s = scanFile(f.file, f.kind, opts.asOf); stats.parsed++; }
    if (useCache) next.entries[key] = { size: st.size, mtimeMs: st.mtimeMs, ino: st.ino, s: f.s };
  }
  if (useCache) {
    fs.mkdirSync(path.dirname(opts.cachePath), { recursive: true });
    const tmp = `${opts.cachePath}.tmp-${process.pid}`;
    fs.writeFileSync(tmp, JSON.stringify(next));
    fs.renameSync(tmp, opts.cachePath);
  }
  return stats;
}

// ─── clustering (archive headline, PLUS active hours) ───────────────────────
//
// cap_and_sum   : activeMs += min(gap, T)   <- prior art. A 3-day walk-away still
//                 CONTRIBUTES T. It truncates gaps, it does not split sessions.
// split_and_sum : gap >= T ENDS the session and contributes ZERO.
//
// The difference between them is exactly (count of gaps >= T) * T, which is the
// inflation D1 asks to be measured directly rather than inferred.
function cluster(ts, thresholdMs) {
  let cap = 0, split = 0, over = 0;
  for (let i = 1; i < ts.length; i++) {
    const g = ts[i] - ts[i - 1];
    if (g >= thresholdMs) { cap += thresholdMs; over++; }
    else { cap += g; split += g; }
  }
  return { capMs: cap, splitMs: split, gapsOverThreshold: over };
}

// A single transcript's own split_and_sum is a "session" run: a maximal chain of
// timestamps with no gap >= threshold. The sum of (end - start) across all runs in a file
// is exactly that file's split_and_sum contribution.
function sessionIntervals(ts, thresholdMs) {
  if (ts.length === 0) return [];
  const out = [];
  let segStart = ts[0], prev = ts[0];
  for (let i = 1; i < ts.length; i++) {
    const t = ts[i];
    if (t - prev >= thresholdMs) { out.push([segStart, prev]); segStart = t; }
    prev = t;
  }
  out.push([segStart, prev]);
  return out;
}

// Sweep-line peak overlap across [start, end] intervals (inclusive): end events fire one
// ms after `end`, so a zero-width session still counts.
function peakConcurrency(intervals) {
  if (intervals.length === 0) return 0;
  const events = [];
  for (const [s, e] of intervals) { events.push([s, 1]); events.push([e + 1, -1]); }
  events.sort((a, b) => a[0] - b[0] || a[1] - b[1]);
  let cur = 0, peak = 0;
  for (const [, d] of events) { cur += d; if (cur > peak) peak = cur; }
  return peak;
}

// Global timeline over every main transcript's timestamps (F1), bucketed per local day,
// hour and weekday from the same merged gaps (G1). Shared by archive and live.
export function globalTimeline(mainFiles) {
  const primaryMs = PRIMARY_THRESHOLD_MIN * 60000;
  const all = [];
  for (const f of mainFiles) for (const t of f.s.ts) all.push(t);
  all.sort((a, b) => a - b);
  const primary = cluster(all, primaryMs);
  const perDay = new Map(), perHour = new Map(), perDow = new Map();
  for (let i = 1; i < all.length; i++) {
    const g = all[i] - all[i - 1];
    if (g >= primaryMs) continue;
    const b = chicago(all[i - 1]);
    perDay.set(b.date, (perDay.get(b.date) || 0) + g);
    perHour.set(b.hour, (perHour.get(b.hour) || 0) + g);
    perDow.set(b.weekday, (perDow.get(b.weekday) || 0) + g);
  }
  return { all, primary, perDay, perHour, perDow };
}

// ─── terminal /stats (DATA_SPEC section 1) ──────────────────────────────────

const emptyUsage = () => ({ in: 0, out: 0, cr: 0, cw: 0, cw1h: 0 });
const usageTotal = (u) => u.in + u.out + u.cr + u.cw;

// One pass of the engine's per-file scan over the /stats list (D-5..D-8, D-10, D-11).
export function terminalPass(files, from, to) {
  const days = new Map(), dtok = new Map(), sessions = [], hours = new Map(), usage = {};
  let messages = 0, tokenRecords = 0;
  for (const f of files) {
    if (from && utcKey(f.mtimeMs) < from) continue;
    const t = f.s.t;
    if (!t.valid) continue;
    if (to && to < t.startKey) continue;
    const main = f.kind === 'main';
    if (main && (!from || !(t.startKey < from))) {
      sessions.push({ id: path.basename(f.file, '.jsonl'), duration: t.duration, ts: t.startTs, project: f.project, startLocal: t.startLocal });
      const d = days.get(t.startKey) || { date: t.startKey, messageCount: 0, sessionCount: 0 }; days.set(t.startKey, d); d.sessionCount++;
      hours.set(t.hour, (hours.get(t.hour) || 0) + 1);
    }
    for (const [k, v] of Object.entries(t.utc)) {
      if (from && k < from) continue;
      if (to && to < k) continue;
      if (main) {
        let d = days.get(k); if (!d) { d = { date: k, messageCount: 0, sessionCount: 0 }; days.set(k, d); }
        d.messageCount += v.m; messages += v.m;
      }
      tokenRecords += v.r;
      for (const [m, x] of Object.entries(v.tok)) {
        const u = (usage[m] ??= emptyUsage());
        u.in += x[0]; u.out += x[1]; u.cr += x[2]; u.cw += x[3]; u.cw1h += x[4];
        const n = x[0] + x[1] + x[2] + x[3];
        if (n > 0) { const dt = dtok.get(k) || {}; dt[m] = (dt[m] || 0) + n; dtok.set(k, dt); }
      }
    }
  }
  return { days, dtok, sessions, hours, usage, messages, tokenRecords };
}
const hasData = (p) => p.sessions.length > 0 || p.days.size > 0 || p.dtok.size > 0;

// D-9: current streak counts back from today's key; longest is the longest consecutive run.
export function streaks(dates, todayKey) {
  const set = new Set(dates);
  let current = 0, p = todayKey;
  while (set.has(p)) { current++; p = addUtcDays(p, -1); }
  const arr = [...set].sort();
  let longest = 0, run = 1;
  for (let i = 1; i < arr.length; i++) {
    if (Math.round((new Date(arr[i]) - new Date(arr[i - 1])) / DAY_MS) === 1) run++;
    else { if (run > longest) longest = run; run = 1; }
  }
  if (arr.length && run > longest) longest = run;
  return { current, longest };
}
const sortedDays = (m) => [...m.values()].sort((a, b) => a.date.localeCompare(b.date));
const peakDayOf = (daily) => (daily.length ? daily.reduce((a, b) => (b.messageCount > a.messageCount ? b : a)).date : null);
function longestOf(sessions, start = null) { let l = start; for (const s of sessions) if (!l || s.duration > l.duration) l = s; return l; }

// D-11: All time with an empty cache = history through yesterday, then today's pass, merged
// the way the engine merges its cache with today (Hd).
export function terminalAll(files, nowMs) {
  const today = utcKey(nowMs), yesterday = utcKey(shiftLocalDays(nowMs, -1));
  const hist = terminalPass(files, null, yesterday);
  const tod = terminalPass(files, today, today);
  const cache = hasData(hist) ? hist : terminalPass([], null, null);
  const days = new Map(); for (const d of sortedDays(cache.days)) days.set(d.date, { ...d });
  for (const d of sortedDays(tod.days)) { const x = days.get(d.date); if (x) { x.messageCount += d.messageCount; x.sessionCount += d.sessionCount; } else days.set(d.date, { ...d }); }
  const dtok = new Map(); for (const [k, t] of cache.dtok) dtok.set(k, { ...t });
  for (const [k, t] of tod.dtok) { const x = dtok.get(k) || {}; for (const [m, n] of Object.entries(t)) x[m] = (x[m] || 0) + n; dtok.set(k, x); }
  const usage = {}; for (const src of [cache, tod]) for (const [m, u] of Object.entries(src.usage)) { const x = (usage[m] ??= emptyUsage()); for (const k of Object.keys(x)) x[k] += u[k]; }
  const hc = new Map(Object.entries(Object.fromEntries(cache.hours)).map(([k, v]) => [parseInt(k, 10), v]));
  for (const [k, v] of Object.entries(Object.fromEntries(tod.hours))) { const h = parseInt(k, 10); hc.set(h, (hc.get(h) || 0) + v); }
  let first = null; for (const s of cache.sessions) if (!first || s.ts < first) first = s.ts;
  let last = null; for (const s of tod.sessions) { if (!first || s.ts < first) first = s.ts; if (!last || s.ts > last) last = s.ts; }
  const daily = sortedDays(days);
  if (!last && daily.length) last = daily.at(-1).date;
  const peakHour = hc.size ? [...hc.entries()].reduce((a, [h, c]) => (c > a[1] ? [h, c] : a))[0] : null;
  return {
    sessions: [...cache.sessions, ...tod.sessions], messages: cache.messages + tod.messages, daily, dtok, usage,
    totalDays: first && last ? Math.ceil((new Date(last) - new Date(first)) / DAY_MS) + 1 : 0,
    longest: longestOf(tod.sessions, longestOf(cache.sessions)), peakDay: peakDayOf(daily), peakHour,
    streak: streaks(daily.map((d) => d.date), today), tokenRecords: hist.tokenRecords + tod.tokenRecords,
  };
}
// D-10 ranges (Vn + Gd).
export function terminalRange(files, nowMs, n) {
  const from = terminalFromKey(nowMs, n);
  const p = terminalPass(files, from, null);
  const daily = sortedDays(p.days);
  let lo = null, hi = null; for (const s of p.sessions) { if (!lo || s.ts < lo) lo = s.ts; if (!hi || s.ts > hi) hi = s.ts; }
  const he = Object.entries(Object.fromEntries(p.hours));
  const peakHour = he.length ? parseInt(he.reduce((a, [h, c]) => (c > parseInt(a[1].toString(), 10) ? [h, c] : a))[0], 10) : null;
  return {
    from, sessions: p.sessions, messages: p.messages, daily, dtok: p.dtok, usage: p.usage,
    totalDays: lo && hi ? Math.ceil((new Date(hi) - new Date(lo)) / DAY_MS) + 1 : 0,
    longest: longestOf(p.sessions), peakDay: peakDayOf(daily), peakHour, streak: streaks(daily.map((d) => d.date), utcKey(nowMs)),
  };
}

const m = (value, provenance = 'measured') => ({ value, provenance });
const pct = (n, total) => (total > 0 ? ((n / total) * 100).toFixed(1) : '0.0');
const dmt = (dtok, keep = null) => [...dtok.entries()].sort((a, b) => a[0].localeCompare(b[0]))
  .map(([date, t]) => ({ date, tokens_by_model: keep ? Object.fromEntries(Object.entries(t).filter(([k]) => keep.has(k))) : { ...t } }));

// One terminal range in activity.v1 shape, with the wrong-unit check (per-model == per-day).
function terminalRangeOut(r, denominator, fromKey) {
  const models = Object.entries(r.usage).sort(([, a], [, b]) => usageTotal(b) - usageTotal(a));
  const total = models.reduce((s, [, u]) => s + usageTotal(u), 0);
  const perDay = [...r.dtok.values()].reduce((s, t) => s + Object.values(t).reduce((a, b) => a + b, 0), 0);
  const perDayMsg = r.daily.reduce((s, d) => s + d.messageCount, 0);
  if (total !== perDay) throw new Error(`wrong-unit check failed: per-model tokens ${total} != per-day tokens ${perDay}`);
  if (perDayMsg !== r.messages) throw new Error(`wrong-unit check failed: messages ${r.messages} != per-day messages ${perDayMsg}`);
  const sum = (k) => models.reduce((s, [, u]) => s + u[k], 0);
  const io = sum('in') + sum('out');
  const facts = [];
  if (io > 0) for (const [name, tokens] of BOOKS_TERMINAL) if (io >= tokens) {
    const k = io / tokens;
    facts.push({ kind: 'tokens', subject: name, multiple: Math.floor(k), text: k >= 2 ? `Your input and output are ~${Math.floor(k)}x the tokens in ${name}` : `Your input and output are about as many tokens as ${name}` });
  }
  if (r.longest) {
    const mins = r.longest.duration / 60000;
    for (const [name, minutes] of ACTIVITIES) { const k = mins / minutes; if (k >= 2) facts.push({ kind: 'duration', subject: name, multiple: Math.floor(k), text: `Your longest session is ~${Math.floor(k)}x longer than ${name}` }); }
  }
  return {
    from_key: fromKey,
    sessions: m(r.sessions.length), messages: m(r.messages),
    tokens: { total: m(total), input: m(sum('in')), output: m(sum('out')), cache_read: m(sum('cr')), cache_write: m(sum('cw')) },
    longest_session_ms: m(r.longest ? r.longest.duration : null), active_days: m(r.daily.length),
    days_denominator: m(denominator, 'derived'), longest_streak: m(r.streak.longest, 'derived'),
    most_active_day: m(r.peakDay, 'derived'), peak_hour: m(r.peakHour, 'derived'), favorite_model: m(models[0]?.[0] ?? null, 'derived'),
    models: models.map(([id, u]) => ({ model: id, display_name: DISPLAY_NAMES[id] ?? null, tokens: usageTotal(u), input: u.in, output: u.out, cache_read: u.cr, cache_write: u.cw, share_pct: pct(usageTotal(u), total) })),
    daily_model_tokens: dmt(r.dtok), fun_fact_candidates: facts,
  };
}

// T-b: 52 Sunday-start weeks ending with the current local week; cells keyed by LOCAL date
// but looked up in the UTC-keyed daily map (T-b6); levels from p25/p50/p75 (T-b7).
export function terminalHeatmap(daily, nowMs, weeks = 52) {
  const byKey = new Map(daily.map((d) => [d.date, d.messageCount]));
  const nz = daily.map((d) => d.messageCount).filter((c) => c > 0).sort((a, b) => a - b);
  const pc = nz.length ? { p25: nz[Math.floor(nz.length * 0.25)], p50: nz[Math.floor(nz.length * 0.5)], p75: nz[Math.floor(nz.length * 0.75)] } : null;
  const level = (c) => (c === 0 || !pc ? 0 : c >= pc.p75 ? 4 : c >= pc.p50 ? 3 : c >= pc.p25 ? 2 : 1);
  const today = new Date(nowMs); today.setHours(0, 0, 0, 0);
  const start = new Date(today); start.setDate(today.getDate() - today.getDay()); start.setDate(start.getDate() - (weeks - 1) * 7);
  const days = [];
  const q = new Date(start);
  for (let i = 0; i < weeks * 7; i++) {
    const future = q > today;
    const key = localKey(q.getTime());
    const count = future ? 0 : byKey.get(key) || 0;
    days.push({ date: key, count, level: future ? 0 : level(count), future });
    q.setDate(q.getDate() + 1);
  }
  return { weeks, percentiles: pc, days };
}

// ─── desktop /stats worker (DATA_SPEC section 2) ────────────────────────────

function readDesktopSeed(projectsDir, mode) {
  if (mode === 'none') return null;
  try {
    const c = JSON.parse(fs.readFileSync(path.join(path.dirname(projectsDir), 'stats-cache.json'), 'utf8'));
    return Array.isArray(c.dailyActivity) && (c.dailyModelTokensVersion ?? 0) >= 5 ? c : null;
  } catch { return null; }
}
function desktopWorker(projectsDir, walk, nowMs, seed) {
  const nextDay = (k) => { const t = new Date(`${k}T00:00:00`); t.setDate(t.getDate() + 1); return localKey(t.getTime()); };
  const from = seed?.lastComputedDate ? nextDay(seed.lastComputedDate) : localKey(nowMs - DESKTOP_WINDOW_MS);
  const fromMs = localMidnight(from);
  const days = new Map(); for (const e of seed?.dailyActivity ?? []) if (e.date < from) days.set(e.date, { date: e.date, messageCount: e.messageCount ?? 0, sessionCount: e.sessionCount ?? 0 });
  const dtok = new Map(); for (const e of seed?.dailyModelTokens ?? []) if (e.date < from) dtok.set(e.date, { ...e.tokensByModel });
  const usage = {}; for (const [k, u] of Object.entries(seed?.modelUsage ?? {})) usage[k] = { in: u.inputTokens ?? 0, out: u.outputTokens ?? 0, cr: u.cacheReadInputTokens ?? 0, cw: u.cacheCreationInputTokens ?? 0 };
  const hours = new Map(); for (const [k, v] of Object.entries(seed?.hourCounts ?? {})) hours.set(Number(k), v);
  let sessions = seed?.totalSessions ?? 0, messages = seed?.totalMessages ?? 0, internal = 0, oversized = 0;
  const files = [];
  for (const g of walk.projects) {
    files.push(...g.mains.filter((f) => !path.basename(f.file).includes('.superseded-')), ...g.subs);
  }
  for (const f of files) {
    if (f.mtimeMs < fromMs) continue;
    if (f.statSize > DESKTOP_MAX_FILE) { oversized++; continue; }
    const d = f.s.d;
    internal += d.internal;
    const inWin = Object.entries(d.days).filter(([k]) => !(k < from));
    if (d.first === null || inWin.length === 0) continue;
    const sub = f.kind === 'sub';
    const fd = localKey(new Date(d.first).getTime());
    if (!sub && fd >= from) {
      const e = days.get(fd) ?? { date: fd, messageCount: 0, sessionCount: 0 }; sessions++; e.sessionCount++; days.set(fd, e);
      const h = new Date(d.first).getHours(); hours.set(h, (hours.get(h) ?? 0) + 1);
    }
    for (const [k, v] of inWin) {
      if (!sub) { const e = days.get(k) ?? { date: k, messageCount: 0, sessionCount: 0 }; messages += v.m; e.messageCount += v.m; days.set(k, e); }
      for (const [model, x] of Object.entries(v.tok)) {
        const u = (usage[model] ??= { in: 0, out: 0, cr: 0, cw: 0 }); u.in += x[0]; u.out += x[1]; u.cr += x[2]; u.cw += x[3];
        const n = x[0] + x[1] + x[2] + x[3];
        if (n > 0) { const t = dtok.get(k) ?? {}; t[model] = (t[model] ?? 0) + n; dtok.set(k, t); }
      }
    }
  }
  let peak = null, pc = 0; for (const [h, c] of hours) if (c > pc) { pc = c; peak = h; }
  return { from, seeded: !!seed, daily: sortedDays(days), dtok, usage, sessions, messages, peakHour: peak, internal, oversized };
}
// DD-1: a seeded run that met internal lines is redone unseeded.
export function desktopStats(projectsDir, walk, nowMs, seedMode) {
  const seed = readDesktopSeed(projectsDir, seedMode);
  const r = desktopWorker(projectsDir, walk, nowMs, seed);
  return seed && r.internal > 0 ? desktopWorker(projectsDir, walk, nowMs, null) : r;
}
function localStreaks(daily, nowMs) {
  const set = new Set(daily.map((d) => d.date));
  const t = new Date(nowMs); t.setHours(0, 0, 0, 0);
  let current = 0; while (set.has(localKey(t.getTime()))) { current++; t.setDate(t.getDate() - 1); }
  const arr = [...set].sort(); let longest = 1, run = 1;
  if (!arr.length) return { current: 0, longest: 0 };
  for (let i = 1; i < arr.length; i++) { if (Math.round((new Date(arr[i]) - new Date(arr[i - 1])) / DAY_MS) === 1) run++; else { longest = Math.max(longest, run); run = 1; } }
  return { current, longest: Math.max(longest, run) };
}
// DD-9 / DD-10: the card's range math over the worker payload.
function desktopRangeOut(w, todayLocal, n) {
  const cut = n ? desktopCutoffKey(todayLocal, n) : null;
  const keep = (k) => !cut || k >= cut;
  let sessions = 0, messages = 0; const daily = w.daily.filter((d) => keep(d.date));
  for (const d of daily) { sessions += d.sessionCount; messages += d.messageCount; }
  const days = [...w.dtok.entries()].sort((a, b) => a[0].localeCompare(b[0])).filter(([k]) => keep(k));
  const totals = new Map(); for (const [, t] of days) for (const [k, v] of Object.entries(t)) totals.set(k, (totals.get(k) ?? 0) + v);
  const rows = [...totals.entries()].sort((a, b) => b[1] - a[1]);
  const total = rows.reduce((s, [, v]) => s + v, 0);
  const perDay = days.reduce((s, [, t]) => s + Object.values(t).reduce((a, b) => a + b, 0), 0);
  if (total !== perDay) throw new Error(`desktop wrong-unit check failed: ${total} != ${perDay}`);
  const kept = rows.filter(([, v]) => v >= total * 5e-4);
  const keys = new Set(kept.map(([k]) => k));
  const denom = total || 1;
  return {
    from_key: cut, sessions: m(sessions), messages: m(messages), total_tokens: m(total), active_days: m(daily.length),
    favorite_model: m(kept[0]?.[0] ?? null, 'derived'),
    models: kept.map(([id, v]) => { const u = w.usage[id] ?? { in: 0, out: 0, cr: 0, cw: 0 }; return { model: id, display_name: DISPLAY_NAMES[id] ?? null, tokens: v, input: u.in, output: u.out, cache_read: u.cr, cache_write: u.cw, share_pct: ((v / denom) * 100).toFixed(1) }; }),
    chart_days: dmt(new Map(days), keys),
    books_candidates: BOOKS_DESKTOP.filter(([, t]) => total >= t).map(([book, t]) => { const times = Math.floor(total / t); return { book, times, text: times >= 2 ? `You’ve used ~${times.toLocaleString('en-US')}× more tokens than ${book}.` : `You’ve used about as many tokens as ${book}.` }; }),
  };
}
// D-b: 182 cells ending the Saturday of the current local week; lightness 80 - ceil(4t)*8.
export function desktopHeatmap(daily, todayLocal) {
  const byKey = new Map(daily.map((d) => [d.date, d.messageCount]));
  const [y, mo, d] = todayLocal.split('-').map(Number);
  const end = new Date(y, mo - 1, d); end.setDate(end.getDate() + (6 - end.getDay()));
  const start = new Date(end); start.setDate(end.getDate() - 182 + 1);
  const cells = []; let max = 0;
  for (let i = 0; i < 182; i++) { const t = new Date(start); t.setDate(start.getDate() + i); const key = localKey(t.getTime()); const c = byKey.get(key) ?? 0; max = Math.max(max, c); cells.push({ date: key, count: c, future: key > todayLocal }); }
  return { days: cells.map((c) => { const t = max === 0 ? 0 : c.count / max; return { ...c, lightness: t === 0 ? null : 80 - Math.ceil(t * 4) * 8 }; }) };
}

// ─── cost (pricing.json) ────────────────────────────────────────────────────

export function costRows(usage, pricing) {
  const rows = [];
  let low = 0, high = 0;
  const bill = (u, r) => (u.in * r.input + u.out * r.output + u.cr * r.cache_read + (u.cw - u.cw1h) * r.cache_write + u.cw1h * (r.cache_write_1h ?? r.input * 2)) / 1e6;
  for (const model of Object.keys(usage).sort()) {
    const u = usage[model];
    const known = Object.prototype.hasOwnProperty.call(pricing.models, model);
    const rate = known ? pricing.models[model] : pricing.models.unknown;
    const lo = bill(u, rate);
    const tier = rate.tiers ? Object.values(rate.tiers)[0] : null;
    const hi = tier ? bill(u, tier) : lo;
    const assumed = rate.source !== 'verified';
    if (!assumed) low += lo;
    high += hi;
    rows.push({ model, usd: r2(lo), usd_high: r2(hi), rate_source: assumed ? 'assumed' : 'verified', tiered: !!tier,
      provenance: assumed || tier ? 'estimated' : 'measured', tokens: usageTotal(u) });
  }
  const estimated = rows.some((c) => c.provenance === 'estimated');
  return { rows, low, high, estimated, assumedModels: rows.filter((c) => c.rate_source === 'assumed' || c.tiered).map((c) => c.model) };
}

// ─── activity.v1 ────────────────────────────────────────────────────────────

export function buildActivity({ walk, projectsDir, nowMs, mode, label, desktopSeed }) {
  const listed = statsList(walk);
  const all = terminalAll(listed, nowMs);
  const r7 = terminalRange(listed, nowMs, 7), r30 = terminalRange(listed, nowMs, 30);
  const todayLocal = localKey(nowMs);
  const w = desktopStats(projectsDir, walk, nowMs, desktopSeed);
  const tl = globalTimeline(walk.main);
  const primaryMs = PRIMARY_THRESHOLD_MIN * 60000;
  const perFileSplit = walk.main.reduce((s, f) => s + cluster(f.s.ts, primaryMs).splitMs, 0);
  const intervals = []; for (const f of walk.main) for (const iv of sessionIntervals(f.s.ts, primaryMs)) intervals.push(iv);
  const pricing = JSON.parse(fs.readFileSync(path.join(HERE, 'pricing.json'), 'utf8'));
  const cost = costRows(all.usage, pricing);
  // PLUS per project and per local day, from the same file summaries.
  const proj = new Map();
  for (const f of listed) {
    const t = f.s.t; if (!t.valid) continue;
    const p = proj.get(f.project) ?? { project: f.project, sessions: 0, tokens: 0, ts: [] }; proj.set(f.project, p);
    for (const v of Object.values(t.utc)) for (const x of Object.values(v.tok)) p.tokens += x[0] + x[1] + x[2] + x[3];
  }
  for (const s of all.sessions) proj.get(s.project).sessions++;
  for (const f of walk.main) { const p = proj.get(f.project); if (p) for (const t of f.s.ts) p.ts.push(t); }
  const perProject = [...proj.values()].map((p) => ({ project: p.project, sessions: p.sessions, tokens: p.tokens, active_hours: r2(cluster(p.ts.sort((a, b) => a - b), primaryMs).splitMs / 3600000), provenance: 'measured' }))
    .sort((a, b) => b.active_hours - a.active_hours || a.project.localeCompare(b.project));
  const perDay = new Map();
  const day = (k) => { let d = perDay.get(k); if (!d) { d = { date: k, sessions: 0, messages: 0, tokens: 0, active_hours: 0, provenance: 'measured' }; perDay.set(k, d); } return d; };
  for (const s of all.sessions) day(s.startLocal).sessions++;
  for (const f of listed) { const t = f.s.t; if (!t.valid) continue; for (const [k, v] of Object.entries(t.loc)) { if (f.kind === 'main') day(k).messages += v.m; if (v.n) day(k).tokens += v.n; } }
  for (const [k, ms] of tl.perDay) day(k).active_hours = r4(ms / 3600000);
  return {
    schema_version: '1.0.0',
    generated_at: new Date(Math.floor(nowMs / 1000) * 1000).toISOString().replace(/\.\d{3}Z$/, 'Z'),
    timezone: TZ,
    source: { mode, projects_label: label, files_scanned: walk.main.length + walk.sub.length, malformed_line_count: [...walk.main, ...walk.sub].reduce((s, f) => s + f.s.malformed, 0), tail_read_files: listed.filter((f) => f.s.tailRead).length },
    today: { utc_date: utcKey(nowMs), local_date: todayLocal },
    terminal: {
      definition: 'claude-code-2.1.295', day_key: 'utc', current_streak: m(all.streak.current, 'derived'),
      ranges: { all: terminalRangeOut(all, all.totalDays, null), '7d': terminalRangeOut(r7, 7, r7.from), '30d': terminalRangeOut(r30, 30, r30.from) },
      heatmap: terminalHeatmap(all.daily, nowMs),
    },
    desktop: {
      definition: 'claude-desktop-2.37337.1+web-2026-10-13', day_key: 'local', window_from: w.from, seeded_from_cache: w.seeded,
      peak_hour: m(w.peakHour, 'derived'), streaks: (() => { const s = localStreaks(w.daily, nowMs); return { current: m(s.current, 'derived'), longest: m(s.longest, 'derived') }; })(),
      ranges: { all: desktopRangeOut(w, todayLocal, null), '30d': desktopRangeOut(w, todayLocal, 30), '7d': desktopRangeOut(w, todayLocal, 7) },
      heatmap: desktopHeatmap(w.daily, todayLocal),
    },
    plus: {
      active_hours: { global_timeline_hours: m(r2(tl.primary.splitMs / 3600000)), threshold_minutes: PRIMARY_THRESHOLD_MIN },
      concurrency: { peak_lanes: m(peakConcurrency(intervals)), mean_lanes: tl.primary.splitMs === 0 ? { value: 'UNKNOWN', provenance: 'unknown' } : m(r2(perFileSplit / tl.primary.splitMs), 'derived') },
      cost_usd: { low: m(r2(cost.low), cost.estimated ? 'estimated' : 'measured'), high: m(r2(cost.high), cost.estimated ? 'estimated' : 'measured'), assumed_models: cost.assumedModels, pricing_source: `pricing.json ${pricing.version}, ${pricing.verified_source.url}, fetched ${pricing.verified_source.fetched_date}` },
      per_project: perProject,
      per_day: [...perDay.values()].sort((a, b) => a.date.localeCompare(b.date)),
    },
  };
}

// ─── schema validation (subset: the keywords activity.v1 declares) ──────────

export function validate(schema, doc) {
  const errs = [];
  const typeOk = (t, x) => (t === 'integer' ? Number.isInteger(x) : t === 'number' ? typeof x === 'number' && Number.isFinite(x) : t === 'null' ? x === null : t === 'array' ? Array.isArray(x) : t === 'object' ? isPlain(x) : typeof x === t);
  function v(s, x, p, out) {
    if (s.$ref) return v(schema.$defs[s.$ref.replace('#/$defs/', '')], x, p, out);
    if (s.anyOf) { if (!s.anyOf.some((a) => { const e = []; v(a, x, p, e); return e.length === 0; })) out.push(`${p}: no anyOf branch matches`); return; }
    if ('const' in s && x !== s.const) out.push(`${p}: expected ${JSON.stringify(s.const)}`);
    if (s.enum && !s.enum.includes(x)) out.push(`${p}: ${JSON.stringify(x)} not in enum`);
    if (s.type && !typeOk(s.type, x)) { out.push(`${p}: expected ${s.type}`); return; }
    if (typeof x === 'number') { if ('minimum' in s && x < s.minimum) out.push(`${p}: below minimum`); if ('maximum' in s && x > s.maximum) out.push(`${p}: above maximum`); }
    if (typeof x === 'string' && s.pattern && !new RegExp(s.pattern).test(x)) out.push(`${p}: pattern`);
    if (Array.isArray(x)) { if ('minItems' in s && x.length < s.minItems) out.push(`${p}: minItems`); if ('maxItems' in s && x.length > s.maxItems) out.push(`${p}: maxItems`); if (s.items) x.forEach((y, i) => v(s.items, y, `${p}[${i}]`, out)); }
    if (isPlain(x)) {
      for (const r of s.required || []) if (!(r in x)) out.push(`${p}: missing ${r}`);
      for (const [k, y] of Object.entries(x)) { if (s.properties && k in s.properties) v(s.properties[k], y, `${p}.${k}`, out); else if (s.additionalProperties === false) out.push(`${p}: unexpected ${k}`); }
    }
  }
  v(schema, doc, '$', errs);
  return errs;
}

export function writeActivity(payload, outFile, lock = null) {
  const schema = JSON.parse(fs.readFileSync(SCHEMA_PATH, 'utf8'));
  const errs = validate(schema, payload);
  if (errs.length) throw new Error(`activity.v1 validation failed (${errs.length}); ${outFile} left untouched:\n  ${errs.slice(0, 10).join('\n  ')}`);
  fs.mkdirSync(path.dirname(outFile), { recursive: true });
  const tmp = `${outFile}.tmp-${process.pid}`;
  fs.writeFileSync(tmp, stableStringify(payload));
  if (lock && !lock.isHeld()) { fs.rmSync(tmp, { force: true }); throw new Error(`refresh lock ${lock.path} was taken over mid-run; ${outFile} left untouched`); }
  fs.renameSync(tmp, outFile);
}

// ─── refresh lock (several sessions refresh the same out/ at once) ──────────
// One live refresh per output file at a time. The lock is a file created with O_EXCL beside
// the output, holding the owner's pid and start time. A run that finds it held waits for the
// owner, then reuses what the owner wrote (single flight: N sessions refreshing together cost
// one scan). A lock whose pid is gone, or older than LOCK_STALE_MS, is taken over. Both
// writes (cache and activity.json) are already temp file plus rename in the same directory.

const LOCK_STALE_MS = 300000; // a cold full scan takes well under this on this Mac
const LOCK_WAIT_MS = 100000; // under the mod's 120 s process timeout
const sleepMs = (ms) => Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, ms);
const pidAlive = (pid) => { try { process.kill(pid, 0); return true; } catch (e) { return e.code === 'EPERM'; } };

function readLock(file) {
  let text;
  try { text = fs.readFileSync(file, 'utf8'); } catch (e) { if (e.code === 'ENOENT') return null; throw e; }
  try { const j = JSON.parse(text); if (Number.isInteger(j.pid) && typeof j.started === 'number') return j; } catch { /* half-written */ }
  // created but not yet written (or garbage): no pid to check, so it is stale only by age
  try { return { pid: 0, started: fs.statSync(file).mtimeMs }; } catch { return null; }
}

// Returns { acquired: true, isHeld, release } or { acquired: false, joined: holder } when another
// run finished while we waited and left a fresh output. Throws when the wait runs out.
export function acquireRefreshLock(outFile, { staleMs = LOCK_STALE_MS, waitMs = LOCK_WAIT_MS } = {}) {
  const file = `${outFile}.lock`;
  fs.mkdirSync(path.dirname(file), { recursive: true });
  const me = JSON.stringify({ pid: process.pid, started: Date.now() });
  const deadline = Date.now() + waitMs;
  let waitedOn = null;
  const ownerWrote = () => waitedOn !== null && fs.existsSync(outFile) && fs.statSync(outFile).mtimeMs >= waitedOn.started;
  for (;;) {
    // the owner we waited on finished and wrote after it began: reuse that, scan nothing
    if (ownerWrote() && readLock(file) === null) return { acquired: false, joined: waitedOn };
    try {
      fs.writeFileSync(file, me, { flag: 'wx' });
      return { acquired: true, path: file, isHeld: () => { try { return fs.readFileSync(file, 'utf8') === me; } catch { return false; } }, release: () => { try { if (fs.readFileSync(file, 'utf8') === me) fs.rmSync(file); } catch { /* already gone */ } } };
    } catch (e) {
      if (e.code !== 'EEXIST') throw e;
    }
    const holder = readLock(file);
    if (holder === null) continue; // released between our create and our read: look again
    const stale = (holder.pid > 0 && !pidAlive(holder.pid)) || Date.now() - holder.started > staleMs;
    if (stale) { fs.rmSync(file, { force: true }); continue; }
    waitedOn ??= holder;
    if (Date.now() > deadline) throw new Error(`another refresh (pid ${holder.pid}) still holds ${file}; ${outFile} left as it was`);
    sleepMs(50);
  }
}

// ─── run ────────────────────────────────────────────────────────────────────

export function collect(root, opts) {
  if (!fs.existsSync(root)) throw new Error(`transcript tree not found: ${root}`);
  const walk = walkJsonl(root);
  const drop = (f) => opts.exclude.some((id) => path.basename(f.file, '.jsonl') === id || f.file.includes(`${path.sep}${id}${path.sep}`));
  if (opts.exclude.length) {
    walk.main = walk.main.filter((f) => !drop(f)); walk.sub = walk.sub.filter((f) => !drop(f));
    for (const g of walk.projects) { g.mains = g.mains.filter((f) => !drop(f)); g.subs = g.subs.filter((f) => !drop(f)); }
  }
  // ANTI-VACUITY: a scan of zero files is a FAILURE, never a clean zero.
  if (walk.main.length === 0) throw new Error(`refusing to report: 0 main session files under ${root}`);
  const loaded = loadSummaries([...walk.main, ...walk.sub], opts);
  return { walk, loaded };
}

export function runLive(opts) {
  const out = opts.activityOut ?? path.join(HERE, 'out', 'activity.json');
  const lock = acquireRefreshLock(out);
  if (!lock.acquired) {
    console.log(`live: joined the refresh pid ${lock.joined.pid} ran; ${path.relative(process.cwd(), out) || out} is its output`);
    return JSON.parse(fs.readFileSync(out, 'utf8'));
  }
  try { return runLiveLocked(opts, out, lock); } finally { lock.release(); }
}

function runLiveLocked(opts, out, lock) {
  const root = opts.projects ?? DEFAULT_LIVE;
  const cachePath = opts.cache ?? path.join(HERE, 'out', 'activity-cache.json');
  const { walk, loaded } = collect(root, { ...opts, cachePath });
  const nowMs = opts.now ?? Date.now();
  const payload = buildActivity({ walk, projectsDir: root, nowMs, mode: 'live', label: opts.projects ? 'snapshot' : 'live', desktopSeed: opts.desktopSeed });
  if (opts.verifyCache) {
    const fresh = collect(root, { ...opts, cachePath: null, noCache: true });
    const again = buildActivity({ walk: fresh.walk, projectsDir: root, nowMs, mode: 'live', label: opts.projects ? 'snapshot' : 'live', desktopSeed: opts.desktopSeed });
    if (stableStringify(again) !== stableStringify(payload)) throw new Error('cache verification failed: cached output differs from a full rebuild');
  }
  writeActivity(payload, out, lock);
  const t = payload.terminal.ranges.all, d = payload.desktop.ranges.all;
  console.log(`live: ${payload.source.files_scanned} files (${loaded.parsed} parsed, ${loaded.reused} from cache), malformed lines ${payload.source.malformed_line_count}`);
  console.log(`terminal all: sessions ${t.sessions.value}, messages ${t.messages.value}, tokens ${t.tokens.total.value}; desktop all (since ${payload.desktop.window_from}): sessions ${d.sessions.value}, messages ${d.messages.value}, tokens ${d.total_tokens.value}`);
  console.log(`wrote ${path.relative(process.cwd(), out) || out}`);
  return payload;
}

export function runArchive(opts) {
  const archive = opts.archive ?? DEFAULT_ARCHIVE;
  const { walk } = collect(archive, { ...opts, cachePath: null, noCache: true });
  const { main: mainFiles, sub: subFiles } = walk;
  if (mainFiles.length + subFiles.length === 0) throw new Error('refusing to report: 0 .jsonl files scanned');

  // deterministic clock: newest mtime across the frozen archive
  let maxMtime = 0;
  for (const f of [...mainFiles, ...subFiles]) if (f.mtimeMs > maxMtime) maxMtime = f.mtimeMs;
  const MEASURED_AT = new Date(Math.floor(maxMtime / 1000) * 1000).toISOString().replace(/\.\d{3}Z$/, 'Z');
  const nowMs = Date.parse(MEASURED_AT);
  const stamp = (value) => ({ value, measured_at: MEASURED_AT }); // D6

  // ── main sessions ──
  const perDayMs = new Map(), perHourMs = new Map(), perDowMs = new Map();
  const perDayRec = new Map(), perHourRec = new Map(), perDowRec = new Map();
  const promptIds = new Set();
  let queueEnqueue = 0, records = 0;
  let mainSidechainFiles = 0, sessionsWithTs = 0;
  const sweep = new Map(SWEEP_MINUTES.map((mm) => [mm, { capMs: 0, splitMs: 0, gapsOverThreshold: 0 }]));
  const primaryMs = PRIMARY_THRESHOLD_MIN * 60000;
  const mainIntervals = [];
  const perProjectTs = new Map();

  for (const { s, project } of mainFiles) {
    let projTs = perProjectTs.get(project);
    if (!projTs) { projTs = []; perProjectTs.set(project, projTs); }
    for (const t of s.ts) projTs.push(t);
    records += s.records; queueEnqueue += s.queueEnqueue;
    for (const p of s.promptIds) promptIds.add(p);
    if (s.sidechainTrue > 0) mainSidechainFiles++;
    if (s.ts.length >= 2) sessionsWithTs++;
    for (const mins of SWEEP_MINUTES) {
      const c = cluster(s.ts, mins * 60000);
      const agg = sweep.get(mins);
      agg.capMs += c.capMs; agg.splitMs += c.splitMs; agg.gapsOverThreshold += c.gapsOverThreshold;
    }
    for (const iv of sessionIntervals(s.ts, primaryMs)) mainIntervals.push(iv);
    // D3: per-bucket ACTIVE HOURS, split_and_sum at the primary threshold, per file.
    // Each counted gap is attributed to the bucket of its EARLIER timestamp.
    for (let i = 1; i < s.ts.length; i++) {
      const g = s.ts[i] - s.ts[i - 1];
      if (g >= primaryMs) continue;
      const b = chicago(s.ts[i - 1]);
      perDayMs.set(b.date, (perDayMs.get(b.date) || 0) + g);
      perHourMs.set(b.hour, (perHourMs.get(b.hour) || 0) + g);
      perDowMs.set(b.weekday, (perDowMs.get(b.weekday) || 0) + g);
    }
    for (const t of s.ts) {
      const b = chicago(t);
      perDayRec.set(b.date, (perDayRec.get(b.date) || 0) + 1);
      perHourRec.set(b.hour, (perHourRec.get(b.hour) || 0) + 1);
      perDowRec.set(b.weekday, (perDowRec.get(b.weekday) || 0) + 1);
    }
  }

  // ── D5: subagent split, two independent methods ──
  // byPath counts every .jsonl under a session folder; bySidechain counts files that carry
  // isSidechain records. They disagree by the workflow-bookkeeping journal.jsonl files,
  // which have no isSidechain field and no timestamps. transcript_active_hours counts
  // isSidechain-confirmed transcripts only, never the path glob.
  let subSidechainFiles = 0, subAgentActiveMsAll = 0, subAgentActiveMsSidechain = 0;
  for (const { s } of subFiles) {
    const active = cluster(s.ts, primaryMs).splitMs;
    subAgentActiveMsAll += active;
    if (s.sidechainTrue > 0) { subSidechainFiles++; subAgentActiveMsSidechain += active; }
  }
  const byPath = subFiles.length;
  const bySidechain = subSidechainFiles + mainSidechainFiles;
  const subAgree = byPath === bySidechain;

  // ── D1: per-file split_and_sum + inflation (kept for comparison, NOT the headline) ──
  const primary = sweep.get(PRIMARY_THRESHOLD_MIN);
  const capHours = primary.capMs / 3600000;
  const splitHours = primary.splitMs / 3600000;
  const inflationHours = (primary.gapsOverThreshold * primaryMs) / 3600000;
  const sweepRows = SWEEP_MINUTES.map((mm) => {
    const a = sweep.get(mm);
    return { threshold_minutes: mm, cap_and_sum_hours: r2(a.capMs / 3600000), split_and_sum_hours: r2(a.splitMs / 3600000), gaps_over_threshold: a.gapsOverThreshold, inflation_hours: r2((a.gapsOverThreshold * mm * 60000) / 3600000) };
  });

  // ── F1/G1: GLOBAL TIMELINE (shared with live mode) ──
  const tl = globalTimeline(mainFiles);
  const allMainTs = tl.all;
  const globalSweep = new Map(SWEEP_MINUTES.map((mm) => [mm, cluster(allMainTs, mm * 60000)]));
  const globalPrimary = tl.primary;
  const globalTimelineHours = globalPrimary.splitMs / 3600000;
  const perDayMsGlobal = tl.perDay, perHourMsGlobal = tl.perHour, perDowMsGlobal = tl.perDow;

  // G4: per-project global_timeline_hours (never summed: two projects inside one gap
  // window would double count, the same shape F1 fixed one level down).
  const projectRows = [...perProjectTs.entries()]
    .map(([project, ts]) => ({ project, global_timeline_hours: r2(cluster([...ts].sort((a, b) => a - b), primaryMs).splitMs / 3600000) }))
    .sort((a, b) => b.global_timeline_hours - a.global_timeline_hours || a.project.localeCompare(b.project))
    .map((row, i) => ({ rank: i + 1, ...row }));
  const pubProjectRows = projectRows.map((r) => ({ rank: r.rank, label: r.rank === 1 ? 'primary_project' : 'other', global_timeline_hours: r.global_timeline_hours }));

  const globalSweepRows = SWEEP_MINUTES.map((mm) => {
    const a = globalSweep.get(mm);
    return { threshold_minutes: mm, cap_and_sum_hours: r2(a.capMs / 3600000), split_and_sum_hours: r2(a.splitMs / 3600000), gaps_over_threshold: a.gapsOverThreshold, inflation_hours: r2((a.gapsOverThreshold * mm * 60000) / 3600000) };
  });
  const globalSplitVals = globalSweepRows.map((r) => r.split_and_sum_hours);
  const gMin = Math.min(...globalSplitVals), gMax = Math.max(...globalSplitVals);
  const spread = gMax === 0 ? 0 : (gMax - gMin) / gMax;
  const headlineMode = spread > SWEEP_RANGE_TRIGGER ? 'range' : 'point';
  const concurrencyOverlapHours = r2(splitHours - globalTimelineHours);
  const peakConcurrentLanes = peakConcurrency(mainIntervals);
  const meanConcurrentLanes = globalPrimary.splitMs === 0 ? 0 : r2(primary.splitMs / globalPrimary.splitMs);

  // ── D4: prompt count, two independent methods ──
  const promptDelta = Math.abs(promptIds.size - queueEnqueue);
  const promptMode = promptIds.size === queueEnqueue ? 'point' : 'range';

  // ── tokens + cost: DATA_SPEC D-7 (subagent files included, <synthetic> skipped) ──
  const termAll = terminalAll(statsList(walk), nowMs);
  const pricing = JSON.parse(fs.readFileSync(path.join(HERE, 'pricing.json'), 'utf8'));
  const cost = costRows(termAll.usage, pricing);
  const anyAssumed = cost.rows.some((c) => c.rate_source === 'assumed');

  // ── G2: renamed clocks (concurrency measures, not productivity) ──
  const transcriptActiveMs = primary.splitMs + subAgentActiveMsSidechain;
  const transcriptActiveHours = r2(transcriptActiveMs / 3600000);
  const meanTranscriptConcurrency = globalPrimary.splitMs === 0 ? 0 : transcriptActiveMs / globalPrimary.splitMs;
  const transcriptActiveHoursBeforeSidechainFilter = r2((primary.splitMs + subAgentActiveMsAll) / 3600000);

  const USAGE_KEYS = ['input_tokens', 'output_tokens', 'cache_read_input_tokens', 'cache_creation_input_tokens'];
  const UK = { input_tokens: 'in', output_tokens: 'out', cache_read_input_tokens: 'cr', cache_creation_input_tokens: 'cw' };
  const tokenTotals = {};
  for (const k of USAGE_KEYS) tokenTotals[k] = Object.values(termAll.usage).reduce((s, u) => s + u[UK[k]], 0);
  const grandTokens = USAGE_KEYS.reduce((s, k) => s + tokenTotals[k], 0);

  const DOW = ['Monday', 'Tuesday', 'Wednesday', 'Thursday', 'Friday', 'Saturday', 'Sunday'];
  const dayRows = [...perDayMsGlobal.keys()].sort().map((d) => ({ date: d, active_hours: r4((perDayMsGlobal.get(d) || 0) / 3600000), record_count: perDayRec.get(d) || 0 }));
  const hourRows = [...Array(24).keys()].map((h) => ({ hour: h, active_hours: r4((perHourMsGlobal.get(h) || 0) / 3600000), record_count: perHourRec.get(h) || 0 }));
  const dowRows = DOW.map((d) => ({ weekday: d, active_hours: r4((perDowMsGlobal.get(d) || 0) / 3600000), record_count: perDowRec.get(d) || 0 }));
  const dayRowsPerFile = [...perDayMs.keys()].sort().map((d) => ({ date: d, active_hours: r2((perDayMs.get(d) || 0) / 3600000), record_count: perDayRec.get(d) || 0 }));
  const hourRowsPerFile = [...Array(24).keys()].map((h) => ({ hour: h, active_hours: r2((perHourMs.get(h) || 0) / 3600000), record_count: perHourRec.get(h) || 0 }));
  const dowRowsPerFile = DOW.map((d) => ({ weekday: d, active_hours: r2((perDowMs.get(d) || 0) / 3600000), record_count: perDowRec.get(d) || 0 }));
  const costRowsOut = cost.rows.map((c) => ({ model: c.model, usd: c.usd, rate_source: c.rate_source, provenance: c.provenance, tokens: c.tokens }));

  const full = {
    schema_version: '1.1.0',
    generated_at: MEASURED_AT,
    clock_source: 'archive_max_mtime',
    timezone: TZ,
    definitions: {
      cap_and_sum: 'prior-art semantics: activeMs += min(gap, threshold). A gap of any size still contributes up to threshold. Does NOT split sessions.',
      split_and_sum: 'a gap >= threshold ENDS the session and contributes ZERO.',
      inflation_hours: 'exactly (gaps_over_threshold * threshold). The arithmetic difference cap_and_sum - split_and_sum, at whatever grouping (per-file or global) it is reported under.',
      per_file_split_and_sum_hours: 'split_and_sum applied independently to EACH main transcript, then summed. Double-counts hours when lanes run in parallel, AND undercounts a lane as idle if it personally had no message while a sibling lane did. Kept for comparison; NOT the headline.',
      global_timeline_hours: 'F1, the real fix, and the headline. Every timestamp from every main transcript merged into one sorted timeline, then split_and_sum clustered ONCE. A gap counts as idle only if nothing was happening in ANY transcript. MEASURED.',
      concurrency_overlap_hours: 'per_file_split_and_sum_hours minus global_timeline_hours. The hours per-file summing double-counted by treating concurrent lanes as independent instead of merging them.',
      peak_concurrent_lanes: 'MEASURED via sweep-line over each main transcript\'s own split_and_sum session spans (primary threshold). The largest number of main transcripts simultaneously inside an active session at any one instant.',
      mean_concurrent_lanes: 'MEASURED. per_file_split_and_sum_hours / global_timeline_hours: the time-weighted average number of main transcripts simultaneously active across all globally-active time.',
      wall_clock_active_hours: 'alias for global_timeline_hours: the real, deduplicated hours the operator was present in ANY lane.',
      transcript_active_hours: 'Sum of each transcript\'s OWN split_and_sum active time, per-file, across ALL transcripts INCLUDING subagents, restricted to isSidechain-confirmed subagent transcripts only (excludes journal.jsonl workflow-bookkeeping files, which are not transcripts). Deliberately does NOT merge concurrent lanes.',
      mean_transcript_concurrency: 'transcript_active_hours / global_timeline_hours: the average number of transcripts (main + subagent) simultaneously active per hour of global wall-clock time. A CONCURRENCY measure, not a productivity multiplier.',
      work_output_multiplier: 'UNKNOWN, by design. Output per wall-clock hour is a claim about results, and nothing in a timestamp says whether a message advanced the work.',
      bucket_attribution: 'each counted gap is attributed to the America/Chicago bucket of its EARLIER timestamp; gaps straddling a boundary are not subdivided. per_day/per_hour/per_weekday are bucketed from the GLOBAL merged timeline; the per-file bucketing survives only as per_file_per_*, wrapped.json only, for comparison.',
      per_project: 'global_timeline_hours computed the SAME way as the all-projects headline, merging only one project directory\'s own main-transcript timestamps. Summed across projects this can exceed the headline. wrapped.json carries the real project directory name; public.json only rank + hours + a fixed label.',
      tokens: 'DATA_SPEC D-7, the terminal /stats definition: every assistant record with message.usage in the files /stats lists (top-level session files and <session>/subagents/agent-*.jsonl), main-file sidechain records excluded, <synthetic> skipped, no dedupe. Subagent transcripts are included.',
      cost: 'tokens x pricing.json. cache_creation.ephemeral_1h_input_tokens billed at the 1-hour rate where a record carries the breakdown. Assumed rates enter only the high end; tiered rows enter low tier low, high tier high.',
    },
    archive: {
      main_session_files: stamp(mainFiles.length),
      subagent_files: stamp(subFiles.length),
      total_jsonl_files: stamp(mainFiles.length + subFiles.length),
      project_directories: stamp(new Set(mainFiles.map((f) => f.project)).size),
      sessions_with_two_or_more_timestamps: stamp(sessionsWithTs),
      timestamped_records: stamp(records),
    },
    hours: {
      primary_threshold_minutes: PRIMARY_THRESHOLD_MIN,
      headline_mode: headlineMode,
      per_file_split_and_sum_hours: stamp(r2(splitHours)),
      per_file_cap_and_sum_hours: stamp(r2(capHours)),
      per_file_gaps_over_threshold: stamp(primary.gapsOverThreshold),
      per_file_inflation_hours: stamp(r2(inflationHours)),
      per_file_sweep: sweepRows,
      global_timeline_hours: stamp(r2(globalTimelineHours)),
      global_timeline_gaps_over_threshold: stamp(globalPrimary.gapsOverThreshold),
      global_timeline_sweep_spread_fraction: r4(spread),
      global_timeline_sweep: globalSweepRows,
      concurrency_overlap_hours: stamp(concurrencyOverlapHours),
      peak_concurrent_lanes: stamp(peakConcurrentLanes),
      mean_concurrent_lanes: stamp(meanConcurrentLanes),
    },
    clocks: {
      wall_clock_active_hours: { value: r2(globalTimelineHours), provenance: 'measured' },
      transcript_active_hours: { value: transcriptActiveHours, provenance: 'derived' },
      mean_transcript_concurrency: { value: r4(meanTranscriptConcurrency), provenance: 'derived' },
      work_output_multiplier: { value: 'UNKNOWN', provenance: 'unmeasurable' },
    },
    prompts: { by_promptid: stamp(promptIds.size), by_queue_operation: stamp(queueEnqueue), delta: stamp(promptDelta), mode: promptMode },
    subagents: { by_path: stamp(byPath), by_sidechain: stamp(bySidechain), agreement: subAgree ? 'agree' : 'disagree', main_files_containing_sidechain_records: stamp(mainSidechainFiles) },
    tokens: {
      by_type: Object.fromEntries(USAGE_KEYS.map((k) => [k, stamp(tokenTotals[k])])),
      total: stamp(grandTokens),
      assistant_messages: stamp(termAll.tokenRecords),
    },
    cost: {
      by_model: costRowsOut,
      total_usd_including_assumed: r2(cost.high),
      total_usd_verified_only: r2(cost.low),
      provenance: cost.estimated ? 'estimated' : 'measured',
      pricing_table: pricing,
    },
    per_day: dayRows,
    per_hour: hourRows,
    per_weekday: dowRows,
    per_file_per_day: dayRowsPerFile,
    per_file_per_hour: hourRowsPerFile,
    per_file_per_weekday: dowRowsPerFile,
    per_project: projectRows, // internal only: carries real project directory names
  };

  // ── public subset: numbers + allowlisted enum labels ONLY ──
  const pub = {
    schema_version: '1.1.0',
    generated_at: MEASURED_AT,
    clock_source: 'archive_max_mtime',
    timezone: TZ,
    archive: {
      main_session_files: full.archive.main_session_files,
      subagent_files: full.archive.subagent_files,
      total_jsonl_files: full.archive.total_jsonl_files,
      project_directories: full.archive.project_directories,
      timestamped_records: full.archive.timestamped_records,
    },
    hours: {
      primary_threshold_minutes: PRIMARY_THRESHOLD_MIN,
      headline_mode: headlineMode,
      global_timeline_hours_low: r2(gMin),
      global_timeline_hours_high: r2(gMax),
      global_timeline_hours: full.hours.global_timeline_hours,
      global_timeline_gaps_over_threshold: full.hours.global_timeline_gaps_over_threshold,
      global_timeline_sweep: globalSweepRows,
      per_file_split_and_sum_hours: full.hours.per_file_split_and_sum_hours,
      per_file_cap_and_sum_hours: full.hours.per_file_cap_and_sum_hours,
      per_file_gaps_over_threshold: full.hours.per_file_gaps_over_threshold,
      per_file_inflation_hours: full.hours.per_file_inflation_hours,
      per_file_sweep: sweepRows,
      concurrency_overlap_hours: full.hours.concurrency_overlap_hours,
      peak_concurrent_lanes: full.hours.peak_concurrent_lanes,
      mean_concurrent_lanes: full.hours.mean_concurrent_lanes,
    },
    clocks: full.clocks,
    prompts: full.prompts,
    subagents: { by_path: full.subagents.by_path, by_sidechain: full.subagents.by_sidechain, agreement: full.subagents.agreement },
    tokens: full.tokens,
    cost: { by_model: costRowsOut, total_usd_low: r2(cost.low), total_usd_high: r2(cost.high), provenance: cost.estimated ? 'estimated' : 'measured' },
    per_day: dayRows,
    per_hour: hourRows,
    per_weekday: dowRows,
    per_project: pubProjectRows,
  };

  const outDir = opts.outDir ?? path.join(HERE, 'out');
  fs.mkdirSync(outDir, { recursive: true });
  fs.writeFileSync(path.join(outDir, 'wrapped.json'), stableStringify(full));
  fs.writeFileSync(path.join(outDir, 'public.json'), stableStringify(pub));

  const dayGlobalSumHours = r2([...perDayMsGlobal.values()].reduce((a, b) => a + b, 0) / 3600000);
  console.log(`scanned ${mainFiles.length} main + ${subFiles.length} subagent = ${mainFiles.length + subFiles.length} files`);
  console.log(`F1  GLOBAL_TIMELINE ${r2(globalTimelineHours)}h (headline_mode=${headlineMode}, sweep spread ${(spread * 100).toFixed(1)}%) | per_file_split_and_sum ${r2(splitHours)}h | concurrency_overlap ${concurrencyOverlapHours}h`);
  console.log(`F1  peak_concurrent_lanes ${peakConcurrentLanes} | mean_concurrent_lanes ${meanConcurrentLanes}`);
  console.log(`G1  sum(per_day global active_hours) ${dayGlobalSumHours}h vs global_timeline_hours ${r2(globalTimelineHours)}h | delta ${r2(Math.abs(dayGlobalSumHours - globalTimelineHours))}h (asserted <=0.01h in buckets.test.mjs)`);
  console.log(`G2  transcript_active_hours(concurrency-inclusive, main+sub) ${transcriptActiveHours}h | mean_transcript_concurrency ${r4(meanTranscriptConcurrency)} | work_output_multiplier=UNKNOWN (not derivable from timestamps)`);
  console.log(`G3  subagent active ms: before(byPath=${byPath},unfiltered) ${transcriptActiveHoursBeforeSidechainFilter}h -> after(isSidechain-confirmed=${subSidechainFiles}) ${transcriptActiveHours}h`);
  console.log(`G4  per_project global_timeline_hours, top 5 of ${projectRows.length}: ${projectRows.slice(0, 5).map((r) => `#${r.rank} ${r.project}=${r.global_timeline_hours}h`).join(' | ')}`);
  console.log(`D1  per-file: cap_and_sum ${r2(capHours)}h | split_and_sum ${r2(splitHours)}h | gaps>=${PRIMARY_THRESHOLD_MIN}m ${primary.gapsOverThreshold} | INFLATION ${r2(inflationHours)}h`);
  console.log(`D4  prompts promptId=${promptIds.size} queueOp=${queueEnqueue} delta=${promptDelta} mode=${promptMode}`);
  console.log(`D5  subagents byPath=${byPath} bySidechain=${bySidechain} ${subAgree ? 'AGREE' : 'DISAGREE'}`);
  console.log(`tok total ${grandTokens} (D-7, ${termAll.tokenRecords} assistant usage records, subagents included)`);
  console.log(`cost $${r2(cost.low)} (verified only) .. $${r2(cost.high)} (incl assumed/tier high) provenance=${cost.estimated ? 'estimated' : 'measured'}${anyAssumed ? ` assumed: ${cost.assumedModels.join(',')}` : ''}`);
  console.log('wrote out/wrapped.json and out/public.json');

  {
    // archive mode always emits activity.json as well (desktop seeding off: no config dir)
    const payload = buildActivity({ walk, projectsDir: archive, nowMs: opts.now ?? nowMs, mode: 'archive', label: 'archive', desktopSeed: 'none' });
    const out = opts.activityOut ?? path.join(outDir, 'activity.json');
    writeActivity(payload, out);
    console.log(`wrote ${path.relative(process.cwd(), out) || out}`);
  }
}

export function main(argv = process.argv.slice(2)) {
  const opts = parseArgs(argv);
  return opts.source === 'live' ? runLive(opts) : runArchive(opts);
}

// Real paths on both sides: run through a symlink, a plain compare never matched, so the process
// exited 0 having written nothing (a silent success the mod would have trusted).
const isEntry = () => { try { return fs.realpathSync(process.argv[1]) === fs.realpathSync(fileURLToPath(import.meta.url)); } catch { return false; } };
if (process.argv[1] && isEntry()) {
  try { main(); } catch (e) { console.error(`extract.mjs: ${e.message}`); process.exit(1); }
}
