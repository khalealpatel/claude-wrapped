#!/usr/bin/env node
// extract.mjs - deterministic, dependency-free extractor for a frozen Claude Code
// transcript archive.
//
// READ-ONLY on the archive. This process opens files with fs.readFileSync only and
// never writes, moves, or deletes anything under ARCHIVE_DIR. The archive is treated
// as a secrets store: it contains live credentials in message bodies, so no message
// content, file path, session id, or project name ever reaches out/public.json.
// out/wrapped.json is the full payload and is NOT publishable.
//
// DETERMINISM CONTRACT
//   Identical input bytes produce identical output bytes. All object keys are sorted
//   recursively. There is exactly one clock in the payload and it is derived from the
//   archive's own newest mtime (clock_source=archive_max_mtime), never from
//   Date.now(). This resolves the direct conflict between the "no timestamps in the
//   payload" determinism rule and the D6 "every count carries measured_at" rule:
//   measured_at is a property of the frozen snapshot, not of the run.
//
// USAGE
//   node extract.mjs                 (reads ~/claude-archive/2026-08-24)
//   node extract.mjs --archive PATH

import fs from 'node:fs';
import path from 'node:path';
import os from 'node:os';

// ─── configuration ──────────────────────────────────────────────────────────

const DEFAULT_ARCHIVE = path.join(os.homedir(), 'claude-archive', '2026-08-24');
const TZ = 'America/Chicago';
const SWEEP_MINUTES = [5, 10, 15, 30];
// 30 min is carried forward from the prior art's DEFAULT_GAP_CAP_MINUTES so the two
// runs are comparable. It is a CHOICE, restated here rather than inherited silently:
// the prior deck never printed its threshold, which is defect D1's real damage.
const PRIMARY_THRESHOLD_MIN = 30;
const SWEEP_RANGE_TRIGGER = 0.15; // >15% spread across the sweep forces a range headline

function parseArgs(argv) {
  const out = { archive: DEFAULT_ARCHIVE };
  for (let i = 0; i < argv.length; i++) {
    if (argv[i] === '--archive') out.archive = argv[++i];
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
const stableStringify = (v) => JSON.stringify(sortDeep(v), null, 2) + '\n';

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
function chicago(ms) {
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

// ─── archive walk ───────────────────────────────────────────────────────────

function walkJsonl(dir) {
  const main = [], sub = [];
  for (const proj of fs.readdirSync(dir, { withFileTypes: true })) {
    if (!proj.isDirectory()) continue;
    const projPath = path.join(dir, proj.name);
    for (const e of fs.readdirSync(projPath, { withFileTypes: true })) {
      const p = path.join(projPath, e.name);
      if (e.isFile() && e.name.endsWith('.jsonl')) main.push({ file: p, project: proj.name });
      else if (e.isDirectory()) collectSub(p, proj.name, sub);
    }
  }
  return { main, sub };
}
function collectSub(dir, project, acc) {
  for (const e of fs.readdirSync(dir, { withFileTypes: true })) {
    const p = path.join(dir, e.name);
    if (e.isDirectory()) collectSub(p, project, acc);
    else if (e.isFile() && e.name.endsWith('.jsonl')) acc.push({ file: p, project });
  }
}

// ─── per-file scan ──────────────────────────────────────────────────────────

const RE_TS = /"timestamp":"([^"]+)"/;
const RE_PID = /"promptId":"([^"]+)"/;
const RE_MODEL = /"model":"([^"]+)"/;
const RE_USAGE = /"usage":\{([^}]*)\}/;
const USAGE_KEYS = ['input_tokens', 'output_tokens', 'cache_read_input_tokens', 'cache_creation_input_tokens'];

function num(body, key) {
  const m = body.match(new RegExp(`"${key}":(\\d+)`));
  return m ? Number(m[1]) : 0;
}

function scanFile(file) {
  const raw = fs.readFileSync(file, 'utf8');
  const res = {
    ts: [], promptIds: new Set(), queueEnqueue: 0, sidechainTrue: 0, sidechainFalse: 0,
    records: 0, tokensByModel: new Map(), assistantMsgs: 0,
  };
  for (const line of raw.split('\n')) {
    if (line.length < 10) continue;
    if (line.includes('"timestamp"')) {
      const m = RE_TS.exec(line);
      if (m) {
        const ms = Date.parse(m[1]);
        if (!Number.isNaN(ms)) { res.ts.push(ms); res.records++; }
      }
    }
    if (line.includes('"promptId"')) {
      const m = RE_PID.exec(line);
      if (m) res.promptIds.add(m[1]);
    }
    if (line.includes('"type":"queue-operation"') && line.includes('"operation":"enqueue"')) res.queueEnqueue++;
    if (line.includes('"isSidechain":true')) res.sidechainTrue++;
    else if (line.includes('"isSidechain":false')) res.sidechainFalse++;
    if (line.includes('"usage"')) {
      const u = RE_USAGE.exec(line);
      if (u) {
        res.assistantMsgs++;
        const mm = RE_MODEL.exec(line);
        const model = mm ? mm[1] : 'unknown';
        let acc = res.tokensByModel.get(model);
        if (!acc) { acc = {}; for (const k of USAGE_KEYS) acc[k] = 0; res.tokensByModel.set(model, acc); }
        for (const k of USAGE_KEYS) acc[k] += num(u[1], k);
      }
    }
  }
  res.ts.sort((a, b) => a - b);
  return res;
}

// ─── D1: the two clustering semantics ───────────────────────────────────────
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

// ─── F1: global timeline, and per-lane concurrency ──────────────────────────
//
// A single transcript's own split_and_sum is a "session" run: a maximal chain of
// timestamps with no gap >= threshold. sessionIntervals returns the [start, end]
// span (ms) of every such run in one file. The sum of (end - start) across all
// runs in a file is exactly that file's split_and_sum contribution (telescoping
// sum of the same sub-threshold gaps cluster() already sums), so mean concurrency
// below is computed from numbers already on hand rather than re-derived.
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

// Sweep-line peak overlap across a set of [start, end] intervals (inclusive).
// End events are ordered before start events at the same instant is NOT what we
// want here (that would undercount a lane ending exactly as another begins), so
// end events fire one ms after `end`, guaranteeing an instant inside every
// interval is counted, including a single-timestamp (zero-width) session.
function peakConcurrency(intervals) {
  if (intervals.length === 0) return 0;
  const events = [];
  for (const [s, e] of intervals) { events.push([s, 1]); events.push([e + 1, -1]); }
  events.sort((a, b) => a[0] - b[0] || a[1] - b[1]);
  let cur = 0, peak = 0;
  for (const [, d] of events) { cur += d; if (cur > peak) peak = cur; }
  return peak;
}

// ─── main ───────────────────────────────────────────────────────────────────

function main() {
  const opts = parseArgs(process.argv.slice(2));
  if (!fs.existsSync(opts.archive)) throw new Error(`archive not found: ${opts.archive}`);

  const { main: mainFiles, sub: subFiles } = walkJsonl(opts.archive);

  // ANTI-VACUITY: a scan of zero files is a FAILURE, never a clean zero.
  if (mainFiles.length === 0) throw new Error(`refusing to report: 0 main session files under ${opts.archive}`);
  if (mainFiles.length + subFiles.length === 0) throw new Error('refusing to report: 0 .jsonl files scanned');

  // deterministic clock: newest mtime across the frozen archive
  let maxMtime = 0;
  for (const { file } of [...mainFiles, ...subFiles]) {
    const t = fs.statSync(file).mtimeMs;
    if (t > maxMtime) maxMtime = t;
  }
  const MEASURED_AT = new Date(Math.floor(maxMtime / 1000) * 1000).toISOString().replace(/\.\d{3}Z$/, 'Z');
  const stamp = (value) => ({ value, measured_at: MEASURED_AT }); // D6

  // ── scan main sessions ──
  const perDayMs = new Map(), perHourMs = new Map(), perDowMs = new Map();
  const perDayRec = new Map(), perHourRec = new Map(), perDowRec = new Map();
  const tokensByModel = new Map();
  const promptIds = new Set();
  let queueEnqueue = 0, records = 0, assistantMsgs = 0;
  let mainSidechainFiles = 0, sessionsWithTs = 0;
  const sweep = new Map(SWEEP_MINUTES.map((m) => [m, { capMs: 0, splitMs: 0, gapsOverThreshold: 0 }]));
  const primaryMs = PRIMARY_THRESHOLD_MIN * 60000;
  // F1: every timestamp from every main transcript, merged, for the global timeline.
  const allMainTs = [];
  // F1: per-file session spans (primary threshold only), for peak/mean concurrency.
  const mainIntervals = [];
  // G4: per-project timestamps, for a per-project global-timeline breakdown.
  const perProjectTs = new Map();

  for (const { file, project } of mainFiles) {
    const s = scanFile(file);
    let projTs = perProjectTs.get(project);
    if (!projTs) { projTs = []; perProjectTs.set(project, projTs); }
    for (const t of s.ts) projTs.push(t);
    records += s.records; assistantMsgs += s.assistantMsgs; queueEnqueue += s.queueEnqueue;
    for (const p of s.promptIds) promptIds.add(p);
    if (s.sidechainTrue > 0) mainSidechainFiles++;
    for (const [m, acc] of s.tokensByModel) {
      let t = tokensByModel.get(m);
      if (!t) { t = {}; for (const k of USAGE_KEYS) t[k] = 0; tokensByModel.set(m, t); }
      for (const k of USAGE_KEYS) t[k] += acc[k];
    }
    if (s.ts.length >= 2) sessionsWithTs++;
    for (const mins of SWEEP_MINUTES) {
      const c = cluster(s.ts, mins * 60000);
      const agg = sweep.get(mins);
      agg.capMs += c.capMs; agg.splitMs += c.splitMs; agg.gapsOverThreshold += c.gapsOverThreshold;
    }
    for (const t of s.ts) allMainTs.push(t);
    for (const iv of sessionIntervals(s.ts, primaryMs)) mainIntervals.push(iv);
    // D3: per-bucket ACTIVE HOURS, split_and_sum at the primary threshold.
    // Each counted gap is attributed to the bucket of its EARLIER timestamp.
    // Gaps straddling a bucket boundary are not subdivided; documented, not hidden.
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
  // G3: byPath(297) vs bySidechain(290) disagree by exactly 7 files. Direct
  // inspection of those 7 (not assumed from the prior report) shows all 7 are
  // "journal.jsonl" workflow-bookkeeping files: first record type "started", no
  // "isSidechain" field at all, no "timestamp" field at all. transcript_active_hours
  // (G2's rename of cc_hours) must count real subagent TRANSCRIPTS, not every
  // .jsonl path under a session directory, so the discriminator is isSidechain,
  // never the path glob that produced `subFiles`. subAgentActiveMsAll is kept
  // and printed purely to prove the before/after delta is what it should be
  // (currently zero, because journal.jsonl has no "timestamp" field for cluster()
  // to sum, but the filter is now real rather than accidental).
  let subSidechainFiles = 0;
  let subAgentActiveMsAll = 0; // before: every path under a session dir, unfiltered
  let subAgentActiveMsSidechain = 0; // after: isSidechain-confirmed transcripts only
  for (const { file } of subFiles) {
    const s = scanFile(file);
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
  const splitHours = primary.splitMs / 3600000; // per_file_split_and_sum
  const inflationHours = (primary.gapsOverThreshold * primaryMs) / 3600000;

  // ── D2: sensitivity sweep, per-file ──
  const sweepRows = SWEEP_MINUTES.map((m) => {
    const a = sweep.get(m);
    return {
      threshold_minutes: m,
      cap_and_sum_hours: r2(a.capMs / 3600000),
      split_and_sum_hours: r2(a.splitMs / 3600000),
      gaps_over_threshold: a.gapsOverThreshold,
      inflation_hours: r2((a.gapsOverThreshold * m * 60000) / 3600000),
    };
  });

  // ── F1: GLOBAL TIMELINE, the real fix ──────────────────────────────────────
  // Every timestamp from every main transcript, merged and sorted once, then
  // clustered once with the same split_and_sum semantics. A gap only counts as
  // idle if NOTHING was happening in ANY transcript, which fixes both errors at
  // once: it stops double-counting concurrent lanes, and it stops scoring a lane
  // as idle just because it personally had no message while a sibling lane did.
  allMainTs.sort((a, b) => a - b);
  const globalSweep = new Map(SWEEP_MINUTES.map((m) => [m, cluster(allMainTs, m * 60000)]));
  const globalPrimary = globalSweep.get(PRIMARY_THRESHOLD_MIN);
  const globalTimelineHours = globalPrimary.splitMs / 3600000; // the new headline

  // G1: per_day/per_hour/per_weekday, rebucketed off the SAME global merged
  // timeline instead of per-file. Identical loop shape to the old D3 per-file
  // bucketing below, just walking allMainTs (already deduplicated of concurrent
  // lanes) instead of one file's s.ts at a time. Because this is the exact same
  // set of sub-threshold gaps cluster() already sums into globalPrimary.splitMs,
  // just partitioned by calendar bucket instead of totalled, sum(bucket ms)
  // equals globalPrimary.splitMs up to floating-point reordering (mechanically
  // asserted in buckets.test.mjs, not just claimed here).
  const perDayMsGlobal = new Map(), perHourMsGlobal = new Map(), perDowMsGlobal = new Map();
  for (let i = 1; i < allMainTs.length; i++) {
    const g = allMainTs[i] - allMainTs[i - 1];
    if (g >= primaryMs) continue;
    const b = chicago(allMainTs[i - 1]);
    perDayMsGlobal.set(b.date, (perDayMsGlobal.get(b.date) || 0) + g);
    perHourMsGlobal.set(b.hour, (perHourMsGlobal.get(b.hour) || 0) + g);
    perDowMsGlobal.set(b.weekday, (perDowMsGlobal.get(b.weekday) || 0) + g);
  }

  // G4: per-project global_timeline_hours. Each project's OWN timestamps merged
  // and clustered the same way as the all-projects headline, so a project's
  // figure is directly comparable in method, not just in scale. NOTE (honest
  // gap, not hidden): summed across projects this will NOT equal
  // globalTimelineHours if the operator worked two projects within one
  // threshold window of each other - that is the same concurrency-double-count
  // shape F1 fixed at the file level, just recurring one level up at the
  // project level. Sorted by hours desc, tie-broken by project name asc so
  // output order (and therefore output bytes) stays deterministic across runs
  // even though the project name itself is never published.
  const projectRows = [...perProjectTs.entries()]
    .map(([project, ts]) => {
      const sorted = [...ts].sort((a, b) => a - b);
      return { project, global_timeline_hours: r2(cluster(sorted, primaryMs).splitMs / 3600000) };
    })
    .sort((a, b) => b.global_timeline_hours - a.global_timeline_hours || a.project.localeCompare(b.project))
    .map((row, i) => ({ rank: i + 1, ...row }));
  // pub: project directory names are filesystem paths and are NOT publishable
  // (schema's own filesystem_path negative fixture proves the walker rejects
  // them). Only rank + hours are numbers; the only string is a fixed,
  // allowlisted label - "primary_project" for rank 1, "other" for every other
  // rank - never the actual name.
  const pubProjectRows = projectRows.map((r) => ({
    rank: r.rank,
    label: r.rank === 1 ? 'primary_project' : 'other',
    global_timeline_hours: r.global_timeline_hours,
  }));

  const globalSweepRows = SWEEP_MINUTES.map((m) => {
    const a = globalSweep.get(m);
    return {
      threshold_minutes: m,
      cap_and_sum_hours: r2(a.capMs / 3600000),
      split_and_sum_hours: r2(a.splitMs / 3600000),
      gaps_over_threshold: a.gapsOverThreshold,
      inflation_hours: r2((a.gapsOverThreshold * m * 60000) / 3600000),
    };
  });
  const globalSplitVals = globalSweepRows.map((r) => r.split_and_sum_hours);
  const gMin = Math.min(...globalSplitVals), gMax = Math.max(...globalSplitVals);
  const spread = gMax === 0 ? 0 : (gMax - gMin) / gMax;
  // The headline metric is now global_timeline, so headline_mode is driven by
  // ITS sweep spread, not the per-file sweep's spread.
  const headlineMode = spread > SWEEP_RANGE_TRIGGER ? 'range' : 'point';

  // concurrency_overlap_hours: the hours per_file_split_and_sum double-counts by
  // summing lanes independently instead of merging them. Never blended into
  // either input figure; reported alongside both.
  const concurrencyOverlapHours = r2(splitHours - globalTimelineHours);

  // peak/mean concurrent MAIN lanes (not subagents: this is about the operator's
  // parallel Claude Code sessions). mean is exact, not resampled: the sum of each
  // file's own session-run durations equals per_file split_and_sum by
  // construction (see sessionIntervals), so mean = per_file / global directly.
  const peakConcurrentLanes = peakConcurrency(mainIntervals);
  const meanConcurrentLanes = globalPrimary.splitMs === 0 ? 0 : r2(primary.splitMs / globalPrimary.splitMs);

  // ── D4: prompt count, two independent methods ──
  const promptDelta = Math.abs(promptIds.size - queueEnqueue);
  const promptMode = promptIds.size === queueEnqueue ? 'point' : 'range';

  // ── cost ──
  const pricing = JSON.parse(fs.readFileSync(new URL('./pricing.json', import.meta.url), 'utf8'));
  const costRows = [];
  let totalAll = 0, totalVerified = 0;
  for (const model of [...tokensByModel.keys()].sort()) {
    const t = tokensByModel.get(model);
    const rate = pricing.models[model] || pricing.models.unknown;
    const usd = (t.input_tokens * rate.input + t.output_tokens * rate.output
      + t.cache_read_input_tokens * rate.cache_read + t.cache_creation_input_tokens * rate.cache_write) / 1e6;
    totalAll += usd;
    if (rate.source === 'verified') totalVerified += usd;
    costRows.push({
      model, usd: r2(usd), rate_source: rate.source,
      provenance: rate.source === 'verified' ? 'measured' : 'estimated',
      tokens: t.input_tokens + t.output_tokens + t.cache_read_input_tokens + t.cache_creation_input_tokens,
    });
  }
  const anyAssumed = costRows.some((c) => c.rate_source === 'assumed');

  // ── G2: cc_hours / clock_ratio RENAMED, not just redefined. 289.42h / 204.5h
  // = 1.4152 is "mean transcripts simultaneously active, including subagents" -
  // a CONCURRENCY measure. It is not, and cannot become, a measure of how much
  // output the operator's work produced per wall-clock hour: that is a claim
  // about RESULTS, and nothing in a timestamp says whether a message advanced
  // the work or not. Naming it cc_hours/clock_ratio invited exactly that
  // misreading, so the field names now say what they measure:
  //   transcript_active_hours    (was cc_hours)
  //   mean_transcript_concurrency (was clock_ratio)
  // work_output_multiplier stays UNKNOWN below, explicitly, rather than publish
  // a number under a name that reads as though it answers the productivity
  // question it does not.
  //
  // G3: uses subAgentActiveMsSidechain (isSidechain-confirmed only), not
  // subAgentActiveMsAll (which would silently include the 7 non-transcript
  // journal.jsonl files if any of them ever gained a timestamp field).
  const transcriptActiveMs = primary.splitMs + subAgentActiveMsSidechain;
  const transcriptActiveHours = r2(transcriptActiveMs / 3600000);
  const meanTranscriptConcurrency = globalPrimary.splitMs === 0 ? 0 : transcriptActiveMs / globalPrimary.splitMs;
  // reported for G3's before/after proof only, not published
  const transcriptActiveHoursBeforeSidechainFilter = r2((primary.splitMs + subAgentActiveMsAll) / 3600000);

  const tokenTotals = {};
  for (const k of USAGE_KEYS) tokenTotals[k] = 0;
  for (const t of tokensByModel.values()) for (const k of USAGE_KEYS) tokenTotals[k] += t[k];
  const grandTokens = USAGE_KEYS.reduce((s, k) => s + tokenTotals[k], 0);

  // G1: published per_day/per_hour/per_weekday are GLOBAL-timeline-consistent
  // (rounding is r4, not the usual r2 display precision, specifically so that
  // summing ~dozens of already-rounded bucket rows cannot drift past the 0.01h
  // tolerance buckets.test.mjs asserts against the r2 headline; record_count is
  // an actual count of records, unaffected by which clustering method is used,
  // so it is shared unchanged between the global and per-file variants).
  const DOW = ['Monday', 'Tuesday', 'Wednesday', 'Thursday', 'Friday', 'Saturday', 'Sunday'];
  const dayRows = [...perDayMsGlobal.keys()].sort().map((d) => ({
    date: d, active_hours: r4((perDayMsGlobal.get(d) || 0) / 3600000), record_count: perDayRec.get(d) || 0,
  }));
  const hourRows = [...Array(24).keys()].map((h) => ({
    hour: h, active_hours: r4((perHourMsGlobal.get(h) || 0) / 3600000), record_count: perHourRec.get(h) || 0,
  }));
  const dowRows = DOW.map((d) => ({
    weekday: d, active_hours: r4((perDowMsGlobal.get(d) || 0) / 3600000), record_count: perDowRec.get(d) || 0,
  }));

  // OLD per-file-summed bucketing, kept in wrapped.json ONLY (not published) for
  // comparison. Does NOT sum to global_timeline_hours by construction (that is
  // the exact double-count/undercount bug F1 fixed for the headline figure).
  const dayRowsPerFile = [...perDayMs.keys()].sort().map((d) => ({
    date: d, active_hours: r2((perDayMs.get(d) || 0) / 3600000), record_count: perDayRec.get(d) || 0,
  }));
  const hourRowsPerFile = [...Array(24).keys()].map((h) => ({
    hour: h, active_hours: r2((perHourMs.get(h) || 0) / 3600000), record_count: perHourRec.get(h) || 0,
  }));
  const dowRowsPerFile = DOW.map((d) => ({
    weekday: d, active_hours: r2((perDowMs.get(d) || 0) / 3600000), record_count: perDowRec.get(d) || 0,
  }));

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
      mean_concurrent_lanes: 'MEASURED. per_file_split_and_sum_hours / global_timeline_hours: the time-weighted average number of main transcripts simultaneously active across all globally-active time. Exact, not resampled: a file\'s own session-span durations sum to exactly its split_and_sum contribution by construction.',
      wall_clock_active_hours: 'alias for global_timeline_hours: the real, deduplicated hours the operator was present in ANY lane.',
      transcript_active_hours: 'RENAMED from cc_hours (G2: the old name was misleading, not just the old cap_and_sum definition, which F2 had already fixed). Sum of each transcript\'s OWN split_and_sum active time, per-file, across ALL transcripts INCLUDING subagents, restricted to isSidechain-confirmed subagent transcripts only (G3; excludes journal.jsonl workflow-bookkeeping files, which are not transcripts). Deliberately does NOT merge concurrent lanes.',
      mean_transcript_concurrency: 'RENAMED from clock_ratio (G2). transcript_active_hours / global_timeline_hours: the average number of transcripts (main + subagent) simultaneously active per hour of global wall-clock time. This is a CONCURRENCY measure, not a productivity multiplier: it answers "how many transcripts overlapped," not "how much output resulted." provenance=derived because transcript_active_hours itself is a derived, not directly-measured, unit.',
      work_output_multiplier: 'UNKNOWN, by design (G2). The operator\'s working belief - roughly 2.5 to 3 CC hours of WORK produced per wall-clock hour present - is a claim about OUTPUT, and nothing in a timestamp says whether a given message advanced the work. mean_transcript_concurrency (how many transcripts overlapped) is frequently misread as an answer to this belief; it is not, it measures a different thing. This field exists so that misreading has somewhere to be corrected instead of silently persisting: the honest answer is UNKNOWN, not an estimate, because no timestamp-derived quantity can measure output.',
      bucket_attribution: 'each counted gap is attributed to the America/Chicago bucket of its EARLIER timestamp; gaps straddling a boundary are not subdivided. G1: per_day/per_hour/per_weekday are now bucketed from the GLOBAL merged timeline (concurrency-deduplicated, consistent with the global_timeline_hours headline); the OLD per-file-summed bucketing (which does not sum to global_timeline_hours) survives only as per_file_per_day/per_file_per_hour/per_file_per_weekday, wrapped.json only, for comparison.',
      per_project: 'G4: global_timeline_hours computed the SAME way as the all-projects headline, but merging only one project directory\'s own main-transcript timestamps. Honest gap: summed across projects this will NOT equal the all-projects global_timeline_hours if the operator worked two projects within one threshold window of each other, the same concurrency-double-count shape F1 fixed at the file level, recurring here one level up. wrapped.json carries the real project directory name (not publishable: it is a filesystem path); public.json carries only rank + hours, plus the fixed label "primary_project" for rank 1 and "other" for everything else.',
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
    prompts: {
      by_promptid: stamp(promptIds.size),
      by_queue_operation: stamp(queueEnqueue),
      delta: stamp(promptDelta),
      mode: promptMode,
    },
    subagents: {
      by_path: stamp(byPath),
      by_sidechain: stamp(bySidechain),
      agreement: subAgree ? 'agree' : 'disagree',
      main_files_containing_sidechain_records: stamp(mainSidechainFiles),
    },
    tokens: {
      by_type: Object.fromEntries(USAGE_KEYS.map((k) => [k, stamp(tokenTotals[k])])),
      total: stamp(grandTokens),
      assistant_messages: stamp(assistantMsgs),
    },
    cost: {
      by_model: costRows,
      total_usd_including_assumed: r2(totalAll),
      total_usd_verified_only: r2(totalVerified),
      provenance: anyAssumed ? 'estimated' : 'measured',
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
  // No project names, no session ids, no file paths, no free text. Definitions and
  // the pricing note are deliberately dropped: prose cannot pass the allowlist.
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
    subagents: {
      by_path: full.subagents.by_path,
      by_sidechain: full.subagents.by_sidechain,
      agreement: full.subagents.agreement,
    },
    tokens: full.tokens,
    cost: {
      by_model: costRows.map((c) => ({
        model: c.model, usd: c.usd, rate_source: c.rate_source, provenance: c.provenance, tokens: c.tokens,
      })),
      total_usd_low: r2(totalVerified),
      total_usd_high: r2(totalAll),
      provenance: anyAssumed ? 'estimated' : 'measured',
    },
    per_day: dayRows,
    per_hour: hourRows,
    per_weekday: dowRows,
    per_project: pubProjectRows,
  };

  const outDir = new URL('./out/', import.meta.url);
  fs.mkdirSync(outDir, { recursive: true });
  fs.writeFileSync(new URL('wrapped.json', outDir), stableStringify(full));
  fs.writeFileSync(new URL('public.json', outDir), stableStringify(pub));

  const dayGlobalSumHours = r2([...perDayMsGlobal.values()].reduce((a, b) => a + b, 0) / 3600000);

  console.log(`scanned ${mainFiles.length} main + ${subFiles.length} subagent = ${mainFiles.length + subFiles.length} files`);
  console.log(`F1  GLOBAL_TIMELINE ${r2(globalTimelineHours)}h (headline_mode=${headlineMode}, sweep spread ${(spread * 100).toFixed(1)}%) | per_file_split_and_sum ${r2(splitHours)}h | concurrency_overlap ${concurrencyOverlapHours}h`);
  console.log(`F1  peak_concurrent_lanes ${peakConcurrentLanes} | mean_concurrent_lanes ${meanConcurrentLanes}`);
  console.log(`G1  sum(per_day global active_hours) ${dayGlobalSumHours}h vs global_timeline_hours ${r2(globalTimelineHours)}h | delta ${r2(Math.abs(dayGlobalSumHours - globalTimelineHours))}h (asserted <=0.01h in buckets.test.mjs)`);
  console.log(`G2  transcript_active_hours(concurrency-inclusive, main+sub) ${transcriptActiveHours}h | mean_transcript_concurrency ${r4(meanTranscriptConcurrency)} | work_output_multiplier=UNKNOWN (not derivable from timestamps)`);
  console.log(`G3  subagent active ms: before(byPath=297,unfiltered) ${transcriptActiveHoursBeforeSidechainFilter}h -> after(isSidechain-confirmed=${subSidechainFiles}) ${transcriptActiveHours}h`);
  console.log(`G4  per_project global_timeline_hours, top 5 of ${projectRows.length}: ${projectRows.slice(0, 5).map((r) => `#${r.rank} ${r.project}=${r.global_timeline_hours}h`).join(' | ')}`);
  console.log(`D1  per-file: cap_and_sum ${r2(capHours)}h | split_and_sum ${r2(splitHours)}h | gaps>=${PRIMARY_THRESHOLD_MIN}m ${primary.gapsOverThreshold} | INFLATION ${r2(inflationHours)}h`);
  console.log(`D4  prompts promptId=${promptIds.size} queueOp=${queueEnqueue} delta=${promptDelta} mode=${promptMode}`);
  console.log(`D5  subagents byPath=${byPath} bySidechain=${bySidechain} ${subAgree ? 'AGREE' : 'DISAGREE'}`);
  console.log(`cost $${r2(totalVerified)} (verified only) .. $${r2(totalAll)} (incl assumed) provenance=${anyAssumed ? 'estimated' : 'measured'}`);
  console.log(`wrote out/wrapped.json and out/public.json`);
}

main();
