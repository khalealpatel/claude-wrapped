#!/usr/bin/env node
// archaeology.mjs — commit-timestamp proxy for the pre-archive period of
// suzy-ai-engine (before the transcript archive's coverage begins).
//
// SCOPE: reads ~/claude-wrapped/data/commits.txt (produced by one read-only
// `git log` against ~/suzy-ai-engine, already run and frozen — this script
// never touches that repo) and the existing transcript archive under
// ~/claude-archive. Writes only under ~/claude-wrapped/out/.
//
// METHOD: reuses the extractor's own cluster() function verbatim (30-minute
// threshold, split_and_sum semantics: a gap >= threshold ends a session and
// contributes zero) so the commit-derived proxy and the transcript-measured
// hours are clustered identically and are actually comparable.
//
// This is a PROXY, not a measurement. It is calibrated against the one
// window where both a commit timeline and a transcript timeline exist
// (the post-archive-start period) and ships nothing if that calibration
// residual exceeds 25%.

import fs from 'node:fs';
import path from 'node:path';
import os from 'node:os';

const COMMITS_FILE = path.join(os.homedir(), 'claude-wrapped', 'data', 'commits.txt');
const ARCHIVE_DIR = path.join(os.homedir(), 'claude-archive', '2026-08-24');
const WRAPPED_JSON = path.join(os.homedir(), 'claude-wrapped', 'out', 'wrapped.json');
const OUT_FILE = path.join(os.homedir(), 'claude-wrapped', 'out', 'archaeology.json');

const REPO = 'suzy-ai-engine';
const AUTHOR_EMAIL = process.argv[2] || process.env.AUTHOR_EMAIL;
const PRIMARY_THRESHOLD_MIN = 30; // same as extract.mjs PRIMARY_THRESHOLD_MIN
const RESIDUAL_SHIP_CEILING = 0.25;

if (!AUTHOR_EMAIL) {
  throw new Error('missing author email: pass as `node archaeology.mjs <email>` or set AUTHOR_EMAIL');
}

const r2 = (n) => Math.round(n * 100) / 100;
const r4 = (n) => Math.round(n * 10000) / 10000;

// ─── verbatim from extract.mjs (D1: split_and_sum semantics) ───────────────
function cluster(ts, thresholdMs) {
  let cap = 0, split = 0, over = 0;
  for (let i = 1; i < ts.length; i++) {
    const g = ts[i] - ts[i - 1];
    if (g >= thresholdMs) { cap += thresholdMs; over++; }
    else { cap += g; split += g; }
  }
  return { capMs: cap, splitMs: split, gapsOverThreshold: over };
}

// ─── commits.txt: hash|iso8601|email ────────────────────────────────────────
function loadCommits() {
  if (!fs.existsSync(COMMITS_FILE)) throw new Error(`missing ${COMMITS_FILE}`);
  const lines = fs.readFileSync(COMMITS_FILE, 'utf8').split('\n').filter((l) => l.length > 0);
  const all = [];
  for (const line of lines) {
    const parts = line.split('|');
    if (parts.length !== 3) continue;
    const [hash, iso, email] = parts;
    const ms = Date.parse(iso);
    if (Number.isNaN(ms)) continue;
    all.push({ hash, ms, email });
  }
  return all;
}

// ─── transcript archive: main-file timestamps for the suzy-ai-engine family
// (the main project dir plus every worktree dir — a git worktree shares one
// repo history, so all of them belong to the same commit timeline). Mirrors
// extract.mjs's per-file scan (RE_TS) and its "main files only, not
// subagent/sidechain" scope, since that is what global_timeline_hours means. ──
const RE_TS = /"timestamp":"([^"]+)"/;

function scanTsFile(file) {
  const raw = fs.readFileSync(file, 'utf8');
  const ts = [];
  for (const line of raw.split('\n')) {
    if (line.length < 10 || !line.includes('"timestamp"')) continue;
    const m = RE_TS.exec(line);
    if (m) {
      const ms = Date.parse(m[1]);
      if (!Number.isNaN(ms)) ts.push(ms);
    }
  }
  return ts;
}

function loadSuzyTranscriptTs() {
  if (!fs.existsSync(ARCHIVE_DIR)) throw new Error(`missing archive dir ${ARCHIVE_DIR}`);
  const all = [];
  let filesScanned = 0;
  for (const proj of fs.readdirSync(ARCHIVE_DIR, { withFileTypes: true })) {
    if (!proj.isDirectory()) continue;
    if (!proj.name.includes('suzy-ai-engine')) continue;
    const projPath = path.join(ARCHIVE_DIR, proj.name);
    for (const e of fs.readdirSync(projPath, { withFileTypes: true })) {
      if (!e.isFile() || !e.name.endsWith('.jsonl')) continue; // main files only, no recursion into subagent dirs
      all.push(...scanTsFile(path.join(projPath, e.name)));
      filesScanned++;
    }
  }
  all.sort((a, b) => a - b);
  return { ts: all, filesScanned };
}

function loadArchiveClock() {
  if (!fs.existsSync(WRAPPED_JSON)) return null;
  const w = JSON.parse(fs.readFileSync(WRAPPED_JSON, 'utf8'));
  return w?.archive?.main_session_files?.measured_at ?? null;
}

// ─── main ────────────────────────────────────────────────────────────────

function main() {
  const commitsAll = loadCommits();
  const excludedOtherAuthor = commitsAll.filter((c) => c.email !== AUTHOR_EMAIL);
  const commits = commitsAll.filter((c) => c.email === AUTHOR_EMAIL).map((c) => c.ms).sort((a, b) => a - b);
  if (commits.length === 0) throw new Error('refusing to report: 0 commits after author filter');

  const { ts: transcriptTs, filesScanned } = loadSuzyTranscriptTs();
  if (transcriptTs.length === 0) throw new Error('refusing to report: 0 transcript timestamps for suzy-ai-engine family');

  const windowStartMs = transcriptTs[0];
  const windowEndMs = transcriptTs[transcriptTs.length - 1];

  const measuredHours = cluster(transcriptTs, PRIMARY_THRESHOLD_MIN * 60000).splitMs / 3600000;

  // calibration set: commits inside the exact window the transcript archive covers
  const calibrationCommits = commits.filter((t) => t >= windowStartMs && t <= windowEndMs);
  const derivedCalibrationHours = cluster(calibrationCommits, PRIMARY_THRESHOLD_MIN * 60000).splitMs / 3600000;

  const residual = measuredHours > 0 ? Math.abs(derivedCalibrationHours - measuredHours) / measuredHours : null;
  const reliable = residual !== null && residual <= RESIDUAL_SHIP_CEILING;

  // reconstruction target: everything strictly before the archive's own earliest timestamp
  const preArchiveCommits = commits.filter((t) => t < windowStartMs);
  const derivedPreArchiveHours = cluster(preArchiveCommits, PRIMARY_THRESHOLD_MIN * 60000).splitMs / 3600000;

  // ── required console output, in the order the prompt asks for ──
  console.log(`derived post-archive hours (commit proxy, ${calibrationCommits.length} commits): ${r2(derivedCalibrationHours)}h`);
  console.log(`measured post-archive hours (transcript archive, ${transcriptTs.length} timestamps, ${filesScanned} files): ${r2(measuredHours)}h`);
  console.log(`calibration residual: ${r4(residual)} (${(residual * 100).toFixed(1)}%) — ${reliable ? 'within 25% ceiling, shipping figure' : 'EXCEEDS 25% ceiling, method unreliable, NOT shipping a headline figure'}`);
  if (reliable) {
    console.log(`reconstructed pre-archive total (${preArchiveCommits.length} commits, ${new Date(preArchiveCommits[0]).toISOString().slice(0, 10)} to ${new Date(windowStartMs).toISOString().slice(0, 10)}): ${r2(derivedPreArchiveHours)}h`);
  } else {
    console.log(`reconstructed pre-archive total: WITHHELD, residual too large to trust the method (would have been ${r2(derivedPreArchiveHours)}h from ${preArchiveCommits.length} commits)`);
  }

  const archiveClock = loadArchiveClock();

  const payload = {
    schema_version: { value: '1.0.0', provenance: 'derived' },
    method: {
      value: 'commit-timestamp proxy for wall-clock work time, clustered with the transcript extractor\'s own 30-minute split_and_sum semantics (a gap >= threshold ends a session and contributes zero). This measures commit CADENCE, not presence: a commit is a save point, not a continuous activity signal the way a transcript message is, so this proxy is expected to systematically undercount relative to the transcript method whenever real work produced no commit for a stretch, and can overcount if commits land far apart within one still-open editing session.',
      provenance: 'derived',
    },
    repo: { value: REPO, provenance: 'derived' },
    author_email_filter: { value: AUTHOR_EMAIL, provenance: 'derived' },
    excluded_commits_other_author: {
      value: excludedOtherAuthor.length,
      note: 'commits authored by a placeholder identity (you@example.com), not the operator; excluded so the total is not contaminated by non-operator commits',
      provenance: 'derived',
    },
    threshold_minutes: { value: PRIMARY_THRESHOLD_MIN, provenance: 'derived' },
    clustering_semantics: { value: 'split_and_sum', provenance: 'derived' },
    source_commit_count_total: { value: commitsAll.length, provenance: 'derived' },
    source_commit_count_author_filtered: { value: commits.length, provenance: 'derived' },
    calibration: {
      window_start_iso: { value: new Date(windowStartMs).toISOString(), provenance: 'derived' },
      window_end_iso: { value: new Date(windowEndMs).toISOString(), provenance: 'derived' },
      transcript_timestamps_scanned: { value: transcriptTs.length, provenance: 'derived' },
      transcript_main_files_scanned: { value: filesScanned, provenance: 'derived' },
      calibration_commit_count: { value: calibrationCommits.length, provenance: 'derived' },
      derived_post_archive_hours: { value: r2(derivedCalibrationHours), provenance: 'derived' },
      measured_post_archive_hours: { value: r2(measuredHours), provenance: 'derived' },
      residual_fraction: { value: r4(residual), provenance: 'derived' },
      residual_ceiling: { value: RESIDUAL_SHIP_CEILING, provenance: 'derived' },
      reliable: { value: reliable, provenance: 'derived' },
    },
    reconstruction: {
      pre_archive_commit_count: { value: preArchiveCommits.length, provenance: 'derived' },
      pre_archive_window_start_iso: {
        value: preArchiveCommits.length ? new Date(preArchiveCommits[0]).toISOString() : null,
        provenance: 'derived',
      },
      pre_archive_window_end_iso: { value: new Date(windowStartMs).toISOString(), provenance: 'derived' },
      derived_pre_archive_hours: {
        value: reliable ? r2(derivedPreArchiveHours) : null,
        withheld_value_if_unreliable: r2(derivedPreArchiveHours),
        provenance: 'derived',
      },
      shipped: { value: reliable, provenance: 'derived' },
    },
    caveats: {
      value: [
        'This is a commit-timestamp proxy, not a wall-clock measurement. It is not comparable to transcript_active_hours or global_timeline_hours as a MEASURED figure anywhere else in this project — every number in this file is provenance=derived, including the transcript-sourced calibration reference.',
        'Squashed, rebased, or batch-imported commits collapse real elapsed work into a single timestamp; this proxy has no way to detect that and will undercount those stretches.',
        'A commit with no nearby sibling commit contributes zero session time under split_and_sum, even if real work happened around it; this is the same conservative bias the transcript method applies to message gaps.',
        'The calibration window is bounded by the EARLIEST and LATEST transcript timestamps actually observed for the suzy-ai-engine family in the archive, not by the archive\'s stated 2026-06-30 start date; the two may differ by hours.',
      ],
      provenance: 'derived',
    },
    archive_clock_source_measured_at: { value: archiveClock, provenance: 'derived' },
  };

  fs.writeFileSync(OUT_FILE, JSON.stringify(payload, null, 2) + '\n');
  console.log(`\nwrote ${OUT_FILE}`);
}

main();
