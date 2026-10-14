#!/usr/bin/env node
// redact.test.mjs - the publication ratchet.
//
// Walks out/public.json recursively and asserts EVERY string value matches the
// strict allowlist in wrapped.schema.json. Anything not on the list fails: API keys,
// Twilio SIDs, filesystem paths, project names, session ids, and raw message bodies
// all fail by construction because none of them can match an enum label or an ISO
// date. A denylist would have to anticipate every secret shape. An allowlist only has
// to enumerate the vocabulary we intend to publish, which is small and reviewable.
//
// ANTI-VACUITY: a walk that visits zero nodes is a FAILURE, not a pass. A walker that
// silently traverses nothing would green-light any payload ever written.
//
// The four negative fixtures below prove the walker can actually go red. They are the
// induced-failure proof: if any of them passes, this file is theater.
//
// RUN  node --test redact.test.mjs

import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { skipUnless, syntheticArchive } from './synthetic.test.mjs';

const HERE = path.dirname(new URL(import.meta.url).pathname);
const schema = JSON.parse(fs.readFileSync(path.join(HERE, 'wrapped.schema.json'), 'utf8'));

const EXACT = new Set(schema.strings.exact);
const PATTERNS = Object.values(schema.strings.patterns).map((p) => new RegExp(p));
const KEY_RE = new RegExp(schema.key_pattern);

function isAllowed(s) {
  if (EXACT.has(s)) return true;
  return PATTERNS.some((re) => re.test(s));
}

// Recursive walker. Returns every violation plus the node count actually visited.
export function walk(node, trail = '$', acc = { violations: [], visited: 0, strings: 0 }) {
  acc.visited++;
  if (typeof node === 'string') {
    acc.strings++;
    if (!isAllowed(node)) acc.violations.push({ path: trail, value: node.slice(0, 80) });
    return acc;
  }
  if (Array.isArray(node)) {
    node.forEach((v, i) => walk(v, `${trail}[${i}]`, acc));
    return acc;
  }
  if (node && typeof node === 'object') {
    for (const [k, v] of Object.entries(node)) {
      if (!KEY_RE.test(k)) acc.violations.push({ path: `${trail}.${k}`, value: `ILLEGAL KEY: ${k}` });
      walk(v, `${trail}.${k}`, acc);
    }
    return acc;
  }
  return acc; // number, boolean, null
}

// ─── negative fixtures: each MUST be caught ─────────────────────────────────

const FIXTURES = {
  anthropic_api_key: { schema_version: '1.0.0', leaked: 'sk-ant-api03-AAAABBBBCCCCDDDDEEEEFFFF0123456789' },
  twilio_account_sid: { schema_version: '1.0.0', leaked: 'ACxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxx' },
  filesystem_path: { schema_version: '1.0.0', leaked: '/Users/khaleal/.claude/projects/-Users-khaleal-suzy-ai-engine' },
  raw_message_body: { schema_version: '1.0.0', leaked: 'Chat name: Sonnet 5 - Session Time Measurement Lane. Repo khalealpatel/suzy-ai-engine.' },
};

for (const [name, fixture] of Object.entries(FIXTURES)) {
  test(`NEGATIVE FIXTURE caught: ${name}`, () => {
    const r = walk(fixture);
    assert.ok(r.visited > 0, 'walker visited zero nodes, so this proves nothing');
    assert.equal(r.violations.length, 1, `expected exactly 1 violation, got ${JSON.stringify(r.violations)}`);
    assert.match(r.violations[0].path, /leaked$/);
  });
}

test('all four fixture shapes are declared in the schema', () => {
  assert.deepEqual([...Object.keys(FIXTURES)].sort(), [...schema.negative_fixtures.cases].sort());
});

test('the allowlist does NOT accept a plausible-but-unlisted string', () => {
  const r = walk({ schema_version: '1.0.0', sneaky: 'claude-opus-9' });
  assert.equal(r.violations.length, 1, 'an unlisted model name must fail closed');
});

// ─── the real assertion ─────────────────────────────────────────────────────
// Run on this machine's out/public.json (skipped, with the reason, on a clone without it) and,
// always, on public.json from an archive run over the synthetic tree, so a fresh clone still
// proves the walker against a real extractor output.

const SOURCES = [
  { name: 'out/public.json', path: () => path.join(HERE, 'out', 'public.json'), skip: skipUnless(path.join(HERE, 'out', 'public.json'), 'run `npm run extract` against the archive') },
  { name: 'synthetic archive public.json', path: () => syntheticArchive().publicPath, skip: false },
];

for (const src of SOURCES) {
  test(`${src.name} contains ONLY allowlisted strings`, { skip: src.skip }, () => {
    const p = src.path();
    assert.ok(fs.existsSync(p), `${p} missing`);
    const payload = JSON.parse(fs.readFileSync(p, 'utf8'));
    const r = walk(payload);

    // ANTI-VACUITY, both axes: nodes AND strings must be non-zero.
    assert.ok(r.visited > 0, 'walk visited 0 nodes: refusing to report clean');
    assert.ok(r.strings > 0, 'walk found 0 strings: the allowlist was never exercised');

    const detail = r.violations.map((v) => `${v.path} = ${JSON.stringify(v.value)}`).join('\n  - ');
    assert.equal(r.violations.length, 0, r.violations.length ? `redaction failures:\n  - ${detail}` : '');
    console.log(`    redact (${src.name}): ${r.visited} nodes, ${r.strings} strings, 0 violations`);
  });

  test(`${src.name} leaks no known secret prefix anywhere in its raw bytes`, { skip: src.skip }, () => {
    const raw = fs.readFileSync(src.path(), 'utf8');
    assert.ok(raw.length > 0, 'empty file cannot be proven clean');
    for (const needle of ['sk-ant-', '/Users/', 'khaleal', 'suzy-ai-engine', 'AC']) {
      assert.ok(!raw.includes(needle), `raw byte scan found forbidden substring: ${needle}`);
    }
  });
}
