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
import { localKey, globalTimeline } from './extract.mjs';
// Stage D's activity.v1 tests run in the same `npm test` invocation.
import './activity.test.mjs';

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

// ─── America/Chicago day boundaries and DST (Stage D) ───────────────────────

test('boundary: 2026-10-15T04:59:59Z is Oct 14 in Chicago, 05:00:00Z is Oct 15', () => {
  assert.equal(localKey(Date.parse('2026-10-15T04:59:59Z')), '2026-10-14');
  assert.equal(localKey(Date.parse('2026-10-15T05:00:00Z')), '2026-10-15');
});

test('DST: 01:30 CDT and 01:30 CST on 2026-11-01 both land on Nov 1', () => {
  assert.equal(localKey(Date.parse('2026-11-01T06:30:00Z')), '2026-11-01'); // 01:30 CDT
  assert.equal(localKey(Date.parse('2026-11-01T07:30:00Z')), '2026-11-01'); // 01:30 CST
});

function hoursInLocalDay(key) {
  let n = 0;
  for (let t = Date.parse(`${key}T00:00:00Z`) - 12 * 3600000; t < Date.parse(`${key}T00:00:00Z`) + 36 * 3600000; t += 3600000) if (localKey(t) === key) n++;
  return n;
}
test('DST: 2026-11-01 is a 25-hour day and 2026-03-08 a 23-hour day', () => {
  assert.equal(hoursInLocalDay('2026-11-01'), 25);
  assert.equal(hoursInLocalDay('2026-03-08'), 23);
  assert.equal(hoursInLocalDay('2026-10-14'), 24);
});

for (const [from, to, day, hours] of [['2026-10-31T05:00:00Z', '2026-11-03T06:00:00Z', '2026-11-01', 25], ['2026-03-07T06:00:00Z', '2026-03-10T05:00:00Z', '2026-03-08', 23]]) {
  test(`DST: per-day hours sum to the headline across ${day} (${hours}h local day)`, () => {
    const ts = []; for (let t = Date.parse(from); t <= Date.parse(to); t += 10 * 60000) ts.push(t);
    const tl = globalTimeline([{ s: { ts } }]);
    const sum = [...tl.perDay.values()].reduce((a, b) => a + b, 0);
    assert.equal(sum, tl.primary.splitMs, 'buckets must partition the headline exactly');
    assert.equal(tl.perDay.get(day), hours * 3600000, `${day} must carry ${hours} hours of continuous activity`);
  });
}
