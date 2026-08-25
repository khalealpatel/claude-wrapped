#!/usr/bin/env node
// embed.mjs - re-syncs the embedded fallback snapshot inside render/index.html with
// the current wrapped.schema.json, out/public.json, and pricing.json.
//
// NOT a build step. render/index.html opens from file:// and renders fragment- and
// file-loaded payloads without ever running this. The embedded blocks are only the
// last-resort fallback payload; run this when the extractor has produced a newer
// out/public.json and you want the file's default view to carry it.

import fs from 'node:fs';
import path from 'node:path';

const HERE = path.dirname(new URL(import.meta.url).pathname);
const ROOT = path.join(HERE, '..');
const HTML = path.join(HERE, 'index.html');

const BLOCKS = [
  ['schema-json', 'wrapped.schema.json'],
  ['pricing-json', 'pricing.json'],
  ['payload-json', 'out/public.json'],
];

let html = fs.readFileSync(HTML, 'utf8');
for (const [id, file] of BLOCKS) {
  const raw = fs.readFileSync(path.join(ROOT, file), 'utf8');
  JSON.parse(raw); // must be valid JSON before it goes anywhere near the page
  if (raw.includes('</scr' + 'ipt>')) throw new Error(file + ' contains a script-close sequence; refusing to embed');
  const marker = '<script type="application/json" id="' + id + '">';
  const start = html.indexOf(marker);
  if (start < 0) throw new Error('block not found in index.html: ' + id);
  const end = html.indexOf('</scr' + 'ipt>', start);
  html = html.slice(0, start + marker.length) + '\n' + raw.trim() + '\n' + html.slice(end);
  console.log('embedded ' + file + ' -> #' + id + ' (' + raw.length + ' bytes)');
}
fs.writeFileSync(HTML, html);
console.log('render/index.html updated');
