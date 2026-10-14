#!/usr/bin/env node
// desktop-drift.mjs - manual check: has the desktop app's /stats card or its data worker changed
// since reference/REFERENCE_SPEC.md (DESKTOP section) was written from the 2026-10-13 bundle?
//
// RUN BY HAND (never on a timer):  node mod/scripts/desktop-drift.mjs
//
// What it reads, read-only:
//   ~/Library/Application Support/Claude/Cache/Cache_Data: only entries whose cache KEY is an
//     https://assets-proxy.anthropic.com/... .js URL (the app's code). Every other entry, and
//     every claude.ai/api response among them, is skipped on its key and never decoded.
//   /Applications/Claude.app/Contents/Resources/app.asar: the desktop stats worker's constants.
// It never opens Cookies, Local Storage, IndexedDB, Session Storage or anything credential-shaped.
// It finds the current card bundle by its label strings, never by a cache file name (names are
// URL hashes that change with every deploy).

import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import zlib from 'node:zlib';

const CACHE = path.join(os.homedir(), 'Library', 'Application Support', 'Claude', 'Cache', 'Cache_Data');
const ASAR = '/Applications/Claude.app/Contents/Resources/app.asar';
const EOF = Buffer.from([0xd8, 0x41, 0x0d, 0x97, 0x45, 0x6f, 0xfa, 0xf4]); // simple-cache entry end
const LABELS = ['Favorite model', 'Peak hour', 'Active days', 'Total tokens'];

// What the spec extracted (REFERENCE_SPEC rows in brackets).
const CARD_CHECKS = [
  ['tile labels (D-d2)', (s) => ['Sessions', 'Messages', 'Total tokens', 'Active days', 'Peak hour', 'Favorite model'].every((l) => s.includes(`defaultMessage:"${l}"`))],
  ['no streak tiles (D-a4, D-a9)', (s) => !s.includes('Current streak') && !s.includes('Longest streak')],
  ['3-column tile grid (D-a4)', (s) => s.includes('grid grid-cols-3 gap-1')],
  ['range pills All/30d/7d with 30 and 7 days (D-f1, D-f2)', (s) => /\{all:null,"30d":30,"7d":7\}/.test(s)],
  ['heatmap hue 217 (D-b4, D-c4)', (s) => /=217[,;]/.test(s)],
  ['heatmap lightness 80 - ceil(4t)*8 (D-b4)', (s) => s.includes('80-Math.ceil(t*4)*8')],
  ['heatmap 182 days (D-b2)', (s) => /<182;/.test(s) || s.includes('-182+1')],
  ['tooltip "{date} — {count}" (D-b6)', (s) => s.includes('\\u2014 ${')], // VERBATIM spec string
  ['model rows cut at 0.05% (D-f5)', (s) => s.includes('*5e-4')],
  ['6 model rows before "Show more" (D-f5)', (s) => /sd=6[,;]/.test(s) || s.includes('Show {count} more')],
  ['books line templates (D-d6)', (s) => s.includes('more tokens than {book}.') && s.includes('about as many tokens as {book}.')],
  ['book table: 10 books, The Hobbit 123000 (D-d5)', (s) => (s.match(/\{name:"[^"]+",tokens:[0-9e.]+\}/g) ?? []).length === 10 && s.includes('{name:"The Hobbit",tokens:123e3}')],
  ['card max width 480 px (D-a2)', (s) => s.includes('max-w-[480px]')],
  ['tile radius 5 px (D-a5)', (s) => s.includes('rounded-[5px] bg-alpha-2')],
  ['error string (D-d4)', (s) => s.includes('Couldn\\u2019t load usage stats')],
];
const WORKER_CHECKS = [
  ['182-day window 157248e5 ms (DD-2)', (s) => s.includes('157248e5')],
  ['records: user and assistant only (DD-4)', (s) => s.includes('r.type!=="user"&&r.type!=="assistant"')],
  ['internal userType "ant" excluded (DD-1, DD-4)', (s) => s.includes('excludeInternal') && s.includes('"ant"')],
  ['line cap 16 MiB, file cap 1 GiB (DD-3)', (s) => s.includes('16777216') && s.includes('1073741824')],
  ['".superseded-" files skipped (DD-3)', (s) => s.includes('.superseded-')],
  ['seeds from a v5 stats-cache.json (DD-2)', (s) => s.includes('stats-cache.json') && /dailyModelTokensVersion\?\?0\)>=\w+/.test(s)],
];

function* entries() {
  for (const name of fs.readdirSync(CACHE)) {
    if (!name.endsWith('_0')) continue;
    const file = path.join(CACHE, name);
    let fd;
    try {
      fd = fs.openSync(file, 'r');
      const head = Buffer.alloc(4096);
      const n = fs.readSync(fd, head, 0, 4096, 0);
      if (n < 24) continue;
      const keyLen = head.readUInt32LE(12);
      const key = head.subarray(24, Math.min(n, 24 + keyLen)).toString('latin1');
      const url = key.split(' ').pop() ?? '';
      if (!url.includes('assets-proxy.anthropic.com/') || !url.split('?')[0].endsWith('.js')) continue; // code only
      yield { file, name, url, keyLen, mtime: fs.statSync(file).mtime };
    } finally {
      if (fd !== undefined) fs.closeSync(fd);
    }
  }
}
function body(e) {
  const buf = fs.readFileSync(e.file);
  const start = 24 + e.keyLen, end = buf.indexOf(EOF, start);
  const raw = buf.subarray(start, end < 0 ? buf.length : end);
  for (const dec of [zlib.zstdDecompressSync, zlib.brotliDecompressSync, zlib.gunzipSync]) { try { return dec(raw).toString('utf8'); } catch { /* next */ } }
  return raw.toString('utf8');
}

const hits = [];
for (const e of entries()) {
  const s = body(e);
  if (LABELS.every((l) => s.includes(l)) && s.includes('epitaxy-stats-card')) hits.push({ ...e, s });
}
if (hits.length === 0) {
  console.log('No cached bundle holds the /stats card labels. The card may have been renamed or removed: re-run Stage R (R3 desktop).');
  process.exit(2);
}
hits.sort((a, b) => b.mtime - a.mtime);
const cur = hits[0];
console.log(`current card bundle: ${cur.url.split('/').pop()} (cache entry ${cur.name}, ${cur.mtime.toISOString().slice(0, 10)}); spec was written from c1dad0703-C79UqDsu.js (2026-10-13)`);
console.log(`bundles holding the card: ${hits.length}, newest ${cur.mtime.toISOString().slice(0, 10)}, oldest ${hits.at(-1).mtime.toISOString().slice(0, 10)}`);
let changed = 0;
for (const [label, ok] of CARD_CHECKS) { const pass = ok(cur.s); if (!pass) changed++; console.log(`${pass ? 'same   ' : 'CHANGED'}  card    ${label}`); }
let asar = '';
try { asar = fs.readFileSync(ASAR, 'latin1'); } catch { console.log('CHANGED  worker  app.asar not readable at the expected path'); changed++; }
const at = asar.indexOf('/stats (worker) scanned');
const near = asar.indexOf('157248e5') >= 0 ? asar.slice(Math.max(0, asar.indexOf('157248e5') - 12000), asar.indexOf('157248e5') + 12000) + asar.slice(Math.max(0, at - 4000), at + 4000) : asar;
for (const [label, ok] of WORKER_CHECKS) { const pass = ok(near); if (!pass) changed++; console.log(`${pass ? 'same   ' : 'CHANGED'}  worker  ${label}`); }
console.log(changed === 0 ? 'No drift: the DESKTOP spec rows checked here still hold.' : `${changed} check(s) changed: treat the DESKTOP rows named above as stale and re-run Stage R (R3 desktop).`);
process.exit(changed === 0 ? 0 : 1);
