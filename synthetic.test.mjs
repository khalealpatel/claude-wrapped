// synthetic.test.mjs - synthetic transcript trees shared by the *.test.mjs files, so `npm test`
// proves something on a fresh clone too. It registers no tests of its own: it is named like the
// test files only so it travels with them. Every tree is written to a fresh temp directory;
// nothing here reads or writes ~/.claude, the archive, or this repository's out/.

import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { parseArgs, runArchive } from './extract.mjs';

// A projects tree from { 'relative/file.jsonl': [record | raw line, ...] }.
export function tree(files) {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'proj-'));
  for (const [rel, records] of Object.entries(files)) {
    const p = path.join(root, rel); fs.mkdirSync(path.dirname(p), { recursive: true });
    fs.writeFileSync(p, records.map((r) => (typeof r === 'string' ? r : JSON.stringify(r))).join('\n') + '\n');
  }
  return root;
}
export const asst = (ts, id, tokens, extra = {}) => ({ type: 'assistant', timestamp: ts, isSidechain: false, message: { id, model: 'claude-sonnet-5', usage: { input_tokens: tokens, output_tokens: 0, cache_read_input_tokens: 0, cache_creation_input_tokens: 0 } }, ...extra });
export const user = (ts, extra = {}) => ({ type: 'user', timestamp: ts, isSidechain: false, ...extra });
const turn = (ts, id, model, i, o, cr, cw) => ({ type: 'assistant', timestamp: ts, isSidechain: false, message: { id, model, usage: { input_tokens: i, output_tokens: o, cache_read_input_tokens: cr, cache_creation_input_tokens: cw } } });

// Three weeks of two projects and three models, with two lanes that overlap in time on most
// days (so per-file hours exceed the global timeline) and a subagent file. Deterministic.
export function syntheticProjects() {
  const models = ['claude-sonnet-5', 'claude-opus-5', 'claude-haiku-4-5-20251001']; // all on wrapped.schema.json's allowlist
  const files = {};
  for (let d = 0; d < 21; d++) {
    if (d % 6 === 5) continue; // gaps, so streaks and active days are not trivial
    const day = new Date(Date.UTC(2026, 8, 20 + d, 14, 0, 0));
    const at = (min) => new Date(day.getTime() + min * 60000).toISOString().replace(/\.\d{3}Z$/, 'Z');
    const m = models[d % 3];
    files[`-tmp-alpha/a${d}.jsonl`] = [user(at(0)), turn(at(2), `a${d}-1`, m, 100 + d, 2000 + d * 7, 50000, 3000), user(at(20)), turn(at(25), `a${d}-2`, m, 40, 900, 60000, 0), user(at(55))];
    if (d % 2 === 0) files[`-tmp-beta/b${d}.jsonl`] = [user(at(10)), turn(at(12), `b${d}-1`, models[(d + 1) % 3], 70, 1500, 20000, 1000), user(at(40))];
  }
  files['-tmp-alpha/a0/subagents/agent-s.jsonl'] = [turn('2026-09-20T14:03:00Z', 'sub-1', 'claude-sonnet-5', 5, 300, 1000, 0)].map((r) => ({ ...r, isSidechain: true }));
  return tree(files);
}
export const SYNTHETIC_NOW = '2026-10-10T18:00:00Z';

// out/wrapped.json + out/public.json + out/activity.json from an archive run over the synthetic
// tree, written to a temp --out-dir (never this repository's out/). Built once per process.
let archived = null;
export function syntheticArchive() {
  if (archived) return archived;
  const root = syntheticProjects();
  const out = fs.mkdtempSync(path.join(os.tmpdir(), 'out-'));
  const log = console.log; console.log = () => {};
  try { runArchive(parseArgs(['--archive', root, '--out-dir', out])); } finally { console.log = log; }
  archived = { root, out, publicPath: path.join(out, 'public.json'), wrappedPath: path.join(out, 'wrapped.json'), activityPath: path.join(out, 'activity.json') };
  return archived;
}

// node:test `skip` value: false when the file exists, else the reason the real-data test is skipped.
export const skipUnless = (p, how) => (fs.existsSync(p) ? false : `real data absent: ${p} (${how})`);
