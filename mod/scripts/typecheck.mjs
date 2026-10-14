#!/usr/bin/env node
// typecheck.mjs - `tsc -p mod`, refusing to run without the engine's types.
//
// mod/tsconfig.json extends mod/.claude-plugin/types/tsconfig.json, which the engine writes (with
// the API, tool and MCP declarations) when an interactive session loads this folder. Those types
// are generated per build and ignore themselves in git, so a fresh clone has none. Without them
// this script exits 1 and says how to get them; it never reports a pass it did not check.
//
// USAGE  node mod/scripts/typecheck.mjs

import fs from 'node:fs';
import path from 'node:path';
import { spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';

const MOD = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const TYPES = path.join(MOD, '.claude-plugin', 'types', 'tsconfig.json');

if (!fs.existsSync(TYPES)) {
  console.error(`typecheck: ${path.relative(process.cwd(), TYPES)} is missing, so nothing was type-checked.`);
  console.error('The engine writes it when an interactive session loads this plugin. Open one session with it loaded, then run this again:');
  console.error(`  claude --plugin-dir ${MOD}`);
  console.error('(or any session where the installed plugin is read from this folder; quit once it has started)');
  process.exit(1);
}
const r = spawnSync('tsc', ['-p', MOD], { stdio: 'inherit' });
if (r.error) { console.error(`typecheck: could not run tsc: ${r.error.message}`); process.exit(1); }
if (r.status === 0) console.log('typecheck: tsc -p mod, 0 errors');
process.exit(r.status ?? 1);
