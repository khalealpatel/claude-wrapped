# Claude Wrapped

A deterministic, dependency-free extractor and single-file renderer for a
frozen Claude Code transcript archive. It turns raw `.jsonl` session
transcripts into a redaction-gated `out/public.json` payload, and
`render/index.html` renders that payload as an 11-slide deck that opens
directly from `file://` with no build step, no CDN, and no external fonts.

## What it measures, and how

`extract.mjs` walks every `.jsonl` transcript file under the archive
directory (main session files and subagent/sidechain files, scanned
separately) and pulls timestamps, token usage, and model identifiers
directly from each line. Nothing is inferred from message content: the
redaction test (`redact.test.mjs`) walks the entire output payload and
fails the build if any string isn't on an explicit allowlist of enum
labels and ISO dates, so filesystem paths, project names, session ids, and
raw message bodies cannot leak into `out/public.json` even by accident.

Every number in the payload carries a provenance tag — `measured` (counted
directly from the archive), `derived` (computed from measured figures by a
declared rule), `estimated` (touches an assumption, always shown with the
assumption), or untagged, in which case the renderer withholds it rather
than guess. The renderer never sums numbers that would double-count time
(e.g. per-project hours are never summed to reproduce the all-projects
headline), and a range is never collapsed to a single endpoint chosen for
looking better.

Active time is computed by merging every transcript's timestamps into one
sorted global timeline and clustering it once (`split_and_sum`: a gap at or
above the threshold ends a session and contributes zero to the total).
Clustering per file instead of globally double-counts every span where two
or more Claude Code lanes ran concurrently — up to 9 peak concurrent lanes
in this archive — which is why the headline is the global timeline, not a
per-file sum.

Cost is computed by joining measured token counts against `pricing.json`,
a rate card verified line-by-line against Anthropic's official pricing
table (see the correction ledger below). Where a model's rate is assumed
rather than verified, the affected total renders as a range, never a false
single number.

## The correction ledger

Every correction below moved the numbers down, and every one replaced an
assumption with a measurement:

| Stage | Active hours | What changed |
|---|---|---|
| 1 | 285.02h | `cap_and_sum`: summed `min(gap, threshold)` over every consecutive pair — truncates a multi-day walk-away to 30 minutes instead of ending the session |
| 2 | 254.02h | `split_and_sum`, per file: a gap at or above the threshold ends a session and contributes zero, but each transcript is still clustered alone |
| 3 | **204.50h** | `split_and_sum`, global timeline: every transcript's timestamps merged into one sorted clock first, so concurrent lanes (peak 9, mean 1.24) are no longer double-counted |

| Stage | Total cost estimate | What changed |
|---|---|---|
| 1 | $20,735.24 | `claude-opus-5` and `claude-sonnet-5` were tagged `source=verified` but actually carried stale, retired-model rates (Opus 4/4.1 pricing; Sonnet 4.5/4.6 pricing) that were never re-checked against a live source |
| 2 | **$13,400.56** | Re-fetched `platform.claude.com/docs/en/about-claude/pricing` on 2026-08-25 and corrected every model row, with a URL and fetch date attached to each verified rate so the claim is falsifiable next time |

## Headline

**185.74h** on the primary project. **204.50h** across all projects
(global timeline, the number that governs everything above).

## Pre-2026-06-30 is unmeasurable

The transcript archive's coverage begins 2026-06-30. `archaeology.mjs`
attempted a commit-timestamp proxy for the period before that, calibrated
against the one window where both a commit timeline and a transcript
timeline exist. That calibration produced a **72.5% residual against a
25% ceiling** and the pre-archive figure was withheld by the script's own
rule, not omitted after the fact. This is a finding: commit cadence is not
a reliable stand-in for wall-clock presence over this period, not a gap in
effort to report on.

## Threshold sensitivity

Active hours are clustered with a 30-minute idle threshold. Across
5/10/15/30-minute thresholds the figure ranges 143.30h-204.50h; 30
minutes is published. With 9 peak concurrent agent lanes, a 20-minute
pause while lanes execute is monitoring, not absence - an argument that
holds for agentic work and not for ordinary coding, which is why it is
stated rather than assumed.

| Threshold (min) | cap_and_sum (h) | gaps ≥ threshold | inflation (h) | split_and_sum (h) |
|---|---|---|---|---|
| 5 | 178.30 | 420 | 35.00 | 143.30 |
| 10 | 207.57 | 292 | 48.67 | 158.90 |
| 15 | 229.08 | 227 | 56.75 | 172.33 |
| 30 | 272.50 | 136 | 68.00 | **204.50** |

## Current SHA-256 pairs

Computed from the archive snapshot at `measured_at: 2026-08-25T04:53:08Z`
(`clock_source: archive_max_mtime`). `out/` is gitignored — these are not
committed, and will change on the next `npm run extract`:

```
6849bb1115064d6189ff1114680fedce80eaf84c2321935830392e6434ad2eb1  out/wrapped.json
a6407bc328484c871950fb2d1217d280f50f0ff6de633643d5e0e01f9dcae6d6  out/public.json
67c855c0879aea6feb43870ca8ab1f4a821109f3608d11722ca1728e6ce1c572  out/archaeology.json
```

## Usage

```
npm run extract   # runs extract.mjs against the archive, writes out/*.json
npm test           # node --test redact.test.mjs buckets.test.mjs
node archaeology.mjs <email>   # or: AUTHOR_EMAIL=<email> node archaeology.mjs
```

Open `render/index.html` directly from `file://`, or serve the repo root
over HTTP to have it live-fetch `out/public.json` instead of its embedded
fallback snapshot. Run `node render/embed.mjs` after re-extracting to
re-sync that embedded snapshot.

## License

MIT. See [LICENSE](LICENSE). See [NOTICE](NOTICE) for third-party
attribution (there is none — this project has no dependencies).
