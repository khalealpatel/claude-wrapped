#!/usr/bin/env node
// buckets.test.mjs - G1's mechanical proof, not a comment.
//
// per_day/per_hour/per_weekday are bucketed off the SAME merged global timeline
// that produces global_timeline_hours (see extract.mjs's G1 comment block). If
// that ever regresses back to per-file bucketing (or if a future edit
// re-introduces double counting some other way), the published bars would sum
// to a number that contradicts the headline: a renderer would draw per_day bars
// that don't add up to the total hours it also shows. This file is the guard
// against that, not the extract.mjs comment describing it.
//
// RUN  node --test buckets.test.mjs

import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';

const HERE = path.dirname(new URL(import.meta.url).pathname);
const PUB_PATH = path.join(HERE, 'out', 'public.json');
const TOLERANCE_HOURS = 0.01;

function load() {
  assert.ok(fs.existsSync(PUB_PATH), 'out/public.json missing: run `npm run extract` first');
  return JSON.parse(fs.readFileSync(PUB_PATH, 'utf8'));
}

function sumActiveHours(rows) {
  return rows.reduce((acc, r) => acc + r.active_hours, 0);
}

test('per_day/per_hour/per_weekday are non-empty (anti-vacuity)', () => {
  const pub = load();
  assert.ok(pub.per_day.length > 0, 'per_day is empty: nothing to sum, this proves nothing');
  assert.ok(pub.per_hour.length === 24, `per_hour must have exactly 24 rows, got ${pub.per_hour.length}`);
  assert.ok(pub.per_weekday.length === 7, `per_weekday must have exactly 7 rows, got ${pub.per_weekday.length}`);
});

for (const bucket of ['per_day', 'per_hour', 'per_weekday']) {
  test(`sum(${bucket}[].active_hours) equals global_timeline_hours within ${TOLERANCE_HOURS}h`, () => {
    const pub = load();
    const headline = pub.hours.global_timeline_hours.value;
    const bucketSum = sumActiveHours(pub[bucket]);
    const delta = Math.abs(bucketSum - headline);
    assert.ok(
      delta <= TOLERANCE_HOURS,
      `sum(${bucket}) = ${bucketSum}h vs global_timeline_hours = ${headline}h, delta ${delta}h exceeds ${TOLERANCE_HOURS}h`,
    );
  });
}

test('per_file_per_day is NOT expected to equal global_timeline_hours (documents the bug G1 fixed)', () => {
  // wrapped.json only, not public.json: this asserts against the FULL payload to
  // prove the old per-file bucketing genuinely differs from the new headline,
  // i.e. that G1 changed real behavior rather than relabeling the same numbers.
  const fullPath = path.join(HERE, 'out', 'wrapped.json');
  assert.ok(fs.existsSync(fullPath), 'out/wrapped.json missing: run `npm run extract` first');
  const full = JSON.parse(fs.readFileSync(fullPath, 'utf8'));
  const headline = full.hours.global_timeline_hours.value;
  const perFileSum = sumActiveHours(full.per_file_per_day);
  // per-file summing double-counts concurrent lanes, so it should be >= the
  // deduplicated global figure; equality would only happen with zero overlap
  // across the whole archive, which this archive does not have (F1 measured
  // concurrency_overlap_hours > 0).
  assert.ok(
    perFileSum > headline,
    `expected per_file_per_day sum (${perFileSum}h) to exceed global_timeline_hours (${headline}h); ` +
      'if they are equal, either the archive has zero lane overlap or per_file_per_day silently started using global semantics',
  );
});
