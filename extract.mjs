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

  for (const { file } of mainFiles) {
    const s = scanFile(file);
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
  let subSidechainFiles = 0;
  for (const { file } of subFiles) {
    const raw = fs.readFileSync(file, 'utf8');
    if (raw.includes('"isSidechain":true')) subSidechainFiles++;
  }
  const byPath = subFiles.length;
  const bySidechain = subSidechainFiles + mainSidechainFiles;
  const subAgree = byPath === bySidechain;

  // ── D1 headline + inflation ──
  const primary = sweep.get(PRIMARY_THRESHOLD_MIN);
  const capHours = primary.capMs / 3600000;
  const splitHours = primary.splitMs / 3600000;
  const inflationHours = (primary.gapsOverThreshold * primaryMs) / 3600000;

  // ── D2: sensitivity sweep ──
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
  const splitVals = sweepRows.map((r) => r.split_and_sum_hours);
  const sMin = Math.min(...splitVals), sMax = Math.max(...splitVals);
  const spread = sMax === 0 ? 0 : (sMax - sMin) / sMax;
  const headlineMode = spread > SWEEP_RANGE_TRIGGER ? 'range' : 'point';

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

  // ── PART 4C: two clocks, declared, never blended ──
  const clockRatio = splitHours === 0 ? 0 : capHours / splitHours;

  const tokenTotals = {};
  for (const k of USAGE_KEYS) tokenTotals[k] = 0;
  for (const t of tokensByModel.values()) for (const k of USAGE_KEYS) tokenTotals[k] += t[k];
  const grandTokens = USAGE_KEYS.reduce((s, k) => s + tokenTotals[k], 0);

  const dayRows = [...perDayMs.keys()].sort().map((d) => ({
    date: d, active_hours: r2((perDayMs.get(d) || 0) / 3600000), record_count: perDayRec.get(d) || 0,
  }));
  const hourRows = [...Array(24).keys()].map((h) => ({
    hour: h, active_hours: r2((perHourMs.get(h) || 0) / 3600000), record_count: perHourRec.get(h) || 0,
  }));
  const DOW = ['Monday', 'Tuesday', 'Wednesday', 'Thursday', 'Friday', 'Saturday', 'Sunday'];
  const dowRows = DOW.map((d) => ({
    weekday: d, active_hours: r2((perDowMs.get(d) || 0) / 3600000), record_count: perDowRec.get(d) || 0,
  }));

  const full = {
    schema_version: '1.0.0',
    generated_at: MEASURED_AT,
    clock_source: 'archive_max_mtime',
    timezone: TZ,
    definitions: {
      cap_and_sum: 'prior-art semantics: activeMs += min(gap, threshold). A gap of any size still contributes up to threshold. Does NOT split sessions.',
      split_and_sum: 'a gap >= threshold ENDS the session and contributes ZERO. This is the measured wall-clock figure.',
      inflation_hours: 'exactly (gaps_over_threshold * threshold). The arithmetic difference cap_and_sum - split_and_sum.',
      wall_clock_active_hours: 'MEASURED. split_and_sum at the primary threshold.',
      cc_hours: 'DERIVED, declared by this extractor because PART 4C left it undefined: cap_and_sum at the primary threshold, i.e. session-attributable hours including idle credited up to the cap. Never summed with or compared against wall_clock_active_hours.',
      clock_ratio: 'cc_hours / wall_clock_active_hours, MEASURED from this archive. Not assumed.',
      bucket_attribution: 'each counted gap is attributed to the America/Chicago bucket of its EARLIER timestamp; gaps straddling a boundary are not subdivided.',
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
      cap_and_sum_hours: stamp(r2(capHours)),
      split_and_sum_hours: stamp(r2(splitHours)),
      gaps_over_threshold: stamp(primary.gapsOverThreshold),
      inflation_hours: stamp(r2(inflationHours)),
      headline_mode: headlineMode,
      sweep_spread_fraction: r4(spread),
      sweep: sweepRows,
    },
    clocks: {
      wall_clock_active_hours: { value: r2(splitHours), provenance: 'measured' },
      cc_hours: { value: r2(capHours), provenance: 'derived' },
      clock_ratio: { value: r4(clockRatio), provenance: 'measured' },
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
  };

  // ── public subset: numbers + allowlisted enum labels ONLY ──
  // No project names, no session ids, no file paths, no free text. Definitions and
  // the pricing note are deliberately dropped: prose cannot pass the allowlist.
  const pub = {
    schema_version: '1.0.0',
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
      wall_clock_active_hours_low: r2(sMin),
      wall_clock_active_hours_high: r2(sMax),
      split_and_sum_hours: full.hours.split_and_sum_hours,
      cap_and_sum_hours: full.hours.cap_and_sum_hours,
      gaps_over_threshold: full.hours.gaps_over_threshold,
      inflation_hours: full.hours.inflation_hours,
      sweep: sweepRows,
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
  };

  const outDir = new URL('./out/', import.meta.url);
  fs.mkdirSync(outDir, { recursive: true });
  fs.writeFileSync(new URL('wrapped.json', outDir), stableStringify(full));
  fs.writeFileSync(new URL('public.json', outDir), stableStringify(pub));

  console.log(`scanned ${mainFiles.length} main + ${subFiles.length} subagent = ${mainFiles.length + subFiles.length} files`);
  console.log(`D1  cap_and_sum ${r2(capHours)}h | split_and_sum ${r2(splitHours)}h | gaps>=${PRIMARY_THRESHOLD_MIN}m ${primary.gapsOverThreshold} | INFLATION ${r2(inflationHours)}h`);
  console.log(`D2  sweep spread ${(spread * 100).toFixed(1)}% -> headline_mode=${headlineMode}`);
  console.log(`D4  prompts promptId=${promptIds.size} queueOp=${queueEnqueue} delta=${promptDelta} mode=${promptMode}`);
  console.log(`D5  subagents byPath=${byPath} bySidechain=${bySidechain} ${subAgree ? 'AGREE' : 'DISAGREE'}`);
  console.log(`cost $${r2(totalVerified)} (verified only) .. $${r2(totalAll)} (incl assumed) provenance=${anyAssumed ? 'estimated' : 'measured'}`);
  console.log(`wrote out/wrapped.json and out/public.json`);
}

main();
