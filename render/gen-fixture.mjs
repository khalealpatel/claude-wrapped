#!/usr/bin/env node
// gen-fixture.mjs - generates out/fixture.json FROM wrapped.schema.json.
//
// NEVER hand-edit out/fixture.json; regenerate it with `node render/gen-fixture.mjs`.
//
// Purpose: a synthetic payload the renderer can be tested against independent of the
// real archive, exercising every rendering path the real data may or may not hit:
//   - stamped counts        ({value, measured_at})            -> measured
//   - tagged clocks         ({value, provenance})             -> measured/derived
//   - container provenance  (cost.provenance = estimated)     -> inherited by naked numbers
//   - _low/_high range pair whose base name matches a tagged field elsewhere
//   - mode:"range" method pairs
//   - an UNTAGGED naked number (must render as a withheld placeholder, never a figure)
//   - per_project rows whose naked numbers are tagged only via the schema's
//     `fields` registry (wildcard paths), exercising resolution rule 3
//   - a novel top-level section no renderer was written for (must not break anything)
//
// Every string value is drawn from the schema's exact allowlist or verified against a
// schema pattern at generation time via lit(); the generator then runs the same
// recursive allowlist walk redact.test.mjs runs and refuses to write on any violation.
// Deterministic: seeded PRNG, fixed timestamp literal, sorted keys. No Date.now().

import fs from 'node:fs';
import path from 'node:path';

const HERE = path.dirname(new URL(import.meta.url).pathname);
const ROOT = path.join(HERE, '..');
const schema = JSON.parse(fs.readFileSync(path.join(ROOT, 'wrapped.schema.json'), 'utf8'));

const EXACT = [...schema.strings.exact];
const PATTERNS = Object.entries(schema.strings.patterns).map(([name, p]) => ({ name, re: new RegExp(p) }));
const KEY_RE = new RegExp(schema.key_pattern);

// ─── deterministic PRNG ─────────────────────────────────────────────────────
function mulberry32(a) {
  return function () {
    a |= 0; a = (a + 0x6D2B79F5) | 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}
const rnd = mulberry32(0x5eed);
const ri = (lo, hi) => lo + Math.floor(rnd() * (hi - lo + 1));
const rf = (lo, hi, dp = 2) => Number((lo + rnd() * (hi - lo)).toFixed(dp));

// ─── schema-sourced vocabulary ──────────────────────────────────────────────
const pick = (re) => EXACT.filter((s) => re.test(s));
// lit(): a string literal is only usable if the schema itself accepts it.
function lit(s) {
  if (EXACT.includes(s)) return s;
  if (PATTERNS.some((p) => p.re.test(s))) return s;
  throw new Error(`fixture literal rejected by schema allowlist: ${JSON.stringify(s)}`);
}
function key(k) {
  if (!KEY_RE.test(k)) throw new Error(`fixture key rejected by schema key_pattern: ${k}`);
  return k;
}

const DT = lit('2026-01-01T00:00:00Z');
const stamp = (v) => ({ value: v, measured_at: DT });

const MODELS = pick(/^claude-/);
const TIMEZONES = pick(/^[A-Za-z]+\/[A-Za-z_]+$/);
// weekday names derived from the platform locale, then intersected with the allowlist
// (2024-01-01 is a Monday; UTC keeps it deterministic)
const dowFmt = new Intl.DateTimeFormat('en-US', { weekday: 'long', timeZone: 'UTC' });
const WEEKDAYS = [...Array(7)].map((_, i) => dowFmt.format(new Date(Date.UTC(2024, 0, 1 + i))))
  .filter((w) => EXACT.includes(w));

if (MODELS.length < 2) throw new Error('schema vocabulary lists fewer than 2 model names');
if (WEEKDAYS.length !== 7) throw new Error('schema vocabulary does not carry all 7 weekday names');
if (TIMEZONES.length < 1) throw new Error('schema vocabulary carries no timezone label');

// ─── build the fixture ──────────────────────────────────────────────────────
const perHour = [...Array(24)].map((_, h) => ({
  [key('hour')]: h,
  [key('active_hours')]: rf(0, 20, 2),
  [key('record_count')]: ri(0, 15000),
}));
const perWeekday = WEEKDAYS.map((w) => ({
  [key('weekday')]: w,
  [key('active_hours')]: rf(5, 90, 2),
  [key('record_count')]: ri(1000, 50000),
}));
const perDay = [...Array(12)].map((_, i) => ({
  [key('date')]: lit(`2026-01-${String(i + 1).padStart(2, '0')}`),
  [key('active_hours')]: rf(0, 20, 2),
  [key('record_count')]: ri(0, 16000),
}));

// rank mirrors G4: sorted by hours descending, rank 1 dominant on purpose
const perProject = [rf(100, 200, 2), ...[...Array(7)].map(() => rf(0, 10, 2))]
  .sort((a, b) => b - a)
  .map((h, i) => ({
    [key('rank')]: i + 1,
    [key('label')]: i === 0 ? lit('primary_project') : lit('other'),
    [key('global_timeline_hours')]: h,
  }));

const spanLow = rf(180, 220, 2);
const spanHigh = rf(240, 280, 2);
const ccHours = rf(spanHigh, spanHigh + 40, 2);

const costRows = MODELS.map((m, i) => {
  const verified = i % 2 === 0;
  return {
    [key('model')]: m,
    [key('rate_source')]: verified ? lit('verified') : lit('assumed'),
    [key('provenance')]: verified ? lit('measured') : lit('estimated'),
    [key('tokens')]: ri(1e6, 5e9),
    [key('usd')]: rf(1, 9000, 2),
  };
});
const usdVerified = Number(costRows.filter((r) => r.rate_source === 'verified')
  .reduce((s, r) => s + r.usd, 0).toFixed(2));
const usdAll = Number(costRows.reduce((s, r) => s + r.usd, 0).toFixed(2));

const byPromptId = ri(500, 900);
const byQueueOp = byPromptId + ri(50, 400);

const tokensByType = {
  [key('input_tokens')]: stamp(ri(1e6, 2e7)),
  [key('output_tokens')]: stamp(ri(1e7, 2e8)),
  [key('cache_read_input_tokens')]: stamp(ri(1e10, 3e10)),
  [key('cache_creation_input_tokens')]: stamp(ri(1e8, 9e8)),
};
const tokenTotal = Object.values(tokensByType).reduce((s, t) => s + t.value, 0);

const fixture = {
  [key('schema_version')]: lit('1.0.0'),
  [key('generated_at')]: DT,
  [key('clock_source')]: lit('archive_max_mtime'),
  [key('timezone')]: TIMEZONES[0],
  [key('archive')]: {
    [key('main_session_files')]: stamp(ri(100, 900)),
    [key('subagent_files')]: stamp(ri(50, 500)),
    [key('total_jsonl_files')]: stamp(ri(600, 1500)),
    [key('project_directories')]: stamp(ri(5, 99)),
    [key('timestamped_records')]: stamp(ri(50000, 300000)),
  },
  [key('hours')]: {
    // UNTAGGED on purpose: a naked config number. The renderer must WITHHOLD it.
    [key('primary_threshold_minutes')]: 30,
    [key('headline_mode')]: lit('range'),
    // _low/_high pair whose base name matches the tagged clocks field below
    // -> renderer's base-name rule should resolve these to "measured".
    [key('wall_clock_active_hours_low')]: spanLow,
    [key('wall_clock_active_hours_high')]: spanHigh,
    [key('split_and_sum_hours')]: stamp(spanHigh),
    [key('cap_and_sum_hours')]: stamp(ccHours),
    [key('gaps_over_threshold')]: stamp(ri(20, 300)),
    [key('inflation_hours')]: stamp(rf(10, 40, 2)),
    // UNTAGGED rows on purpose: the whole sweep table must render withheld.
    [key('sweep')]: [5, 10, 15, 30].map((m) => ({
      [key('threshold_minutes')]: m,
      [key('cap_and_sum_hours')]: rf(200, 300, 2),
      [key('split_and_sum_hours')]: rf(180, 260, 2),
      [key('gaps_over_threshold')]: ri(50, 300),
      [key('inflation_hours')]: rf(10, 40, 2),
    })),
  },
  [key('clocks')]: {
    [key('wall_clock_active_hours')]: { value: spanHigh, [key('provenance')]: lit('measured') },
    [key('cc_hours')]: { value: ccHours, [key('provenance')]: lit('derived') },
    [key('clock_ratio')]: { value: Number((ccHours / spanHigh).toFixed(4)), [key('provenance')]: lit('measured') },
  },
  [key('prompts')]: {
    [key('by_promptid')]: stamp(byPromptId),
    [key('by_queue_operation')]: stamp(byQueueOp),
    [key('delta')]: stamp(byQueueOp - byPromptId),
    [key('mode')]: lit('range'),
  },
  [key('subagents')]: {
    [key('by_path')]: stamp(ri(100, 400)),
    [key('by_sidechain')]: stamp(ri(100, 400)),
    [key('agreement')]: lit('disagree'),
  },
  [key('tokens')]: {
    [key('by_type')]: tokensByType,
    [key('total')]: stamp(tokenTotal),
    [key('assistant_messages')]: stamp(ri(50000, 150000)),
  },
  [key('cost')]: {
    [key('by_model')]: costRows,
    // naked numbers under a provenance-tagged container -> inherited "estimated"
    [key('total_usd_low')]: usdVerified,
    [key('total_usd_high')]: usdAll,
    [key('provenance')]: lit('estimated'),
  },
  [key('per_day')]: perDay,
  [key('per_hour')]: perHour,
  [key('per_weekday')]: perWeekday,
  [key('per_project')]: perProject,
  // A section no renderer was written for. Added-field resilience test:
  // the page must surface it generically and must not break.
  [key('novel_dimension')]: {
    [key('widget_count')]: stamp(ri(1, 500)),
    [key('untagged_scalar')]: ri(1000, 99999),
    [key('label')]: lit('unknown'),
  },
};

// ─── validate against the schema, exactly as redact.test.mjs would ──────────
function walk(node, trail = '$', acc = { violations: [], visited: 0, strings: 0 }) {
  acc.visited++;
  if (typeof node === 'string') {
    acc.strings++;
    const ok = EXACT.includes(node) || PATTERNS.some((p) => p.re.test(node));
    if (!ok) acc.violations.push({ path: trail, value: node });
    return acc;
  }
  if (Array.isArray(node)) { node.forEach((v, i) => walk(v, `${trail}[${i}]`, acc)); return acc; }
  if (node && typeof node === 'object') {
    for (const [k, v] of Object.entries(node)) {
      if (!KEY_RE.test(k)) acc.violations.push({ path: `${trail}.${k}`, value: `ILLEGAL KEY: ${k}` });
      walk(v, `${trail}.${k}`, acc);
    }
    return acc;
  }
  return acc;
}

const r = walk(fixture);
if (r.visited === 0 || r.strings === 0) throw new Error('vacuous fixture walk; refusing to write');
if (r.violations.length) {
  throw new Error(`fixture violates the schema allowlist:\n${r.violations.map((v) => `  ${v.path} = ${v.value}`).join('\n')}`);
}

// ─── deterministic write ────────────────────────────────────────────────────
function sortDeep(v) {
  if (Array.isArray(v)) return v.map(sortDeep);
  if (v && typeof v === 'object') {
    const o = {};
    for (const k of Object.keys(v).sort()) o[k] = sortDeep(v[k]);
    return o;
  }
  return v;
}
const outPath = path.join(ROOT, 'out', 'fixture.json');
fs.mkdirSync(path.dirname(outPath), { recursive: true });
fs.writeFileSync(outPath, JSON.stringify(sortDeep(fixture), null, 2) + '\n');
console.log(`fixture: ${r.visited} nodes, ${r.strings} strings, 0 violations -> ${path.relative(ROOT, outPath)}`);
