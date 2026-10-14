# Claude Wrapped

A deterministic, dependency-free extractor and single-file renderer for
Claude Code transcripts. Over a frozen archive it turns raw `.jsonl` session
transcripts into a redaction-gated `out/public.json` payload, and
`render/index.html` renders that payload as an 11-slide deck that opens
directly from `file://` with no build step, no CDN, and no external fonts.
Over the live `~/.claude/projects` tree it emits `out/activity.json`, the
`activity.v1` payload behind the claude-activity panel: the numbers Claude
Code's `/stats` shows on the terminal and on the desktop app, exactly, plus
active hours, lanes, cost and per-project and per-day breakdowns.

## What it measures, and how

`extract.mjs` walks every `.jsonl` transcript file under a transcript tree
(main session files and subagent/sidechain files) with one walker, and parses
every line once as JSON. Nothing is inferred from message content: the
redaction test (`redact.test.mjs`) walks the entire public payload and fails
the build if any string isn't on an explicit allowlist of enum labels and ISO
dates, so filesystem paths, project names, session ids, and raw message
bodies cannot leak into `out/public.json` even by accident.
`out/wrapped.json` and `out/activity.json` are local-only and never published.

Every number in the payload carries a provenance tag: `measured` (counted
directly from the transcripts), `derived` (computed from measured figures by
a declared rule), `estimated` (touches an assumption, always shown with the
assumption), `unknown` (could not be computed honestly; the value is the
string `UNKNOWN`, never 0), or untagged, in which case the renderer withholds
it rather than guess. The renderer never sums numbers that would double-count
time (e.g. per-project hours are never summed to reproduce the all-projects
headline), and a range is never collapsed to a single endpoint chosen for
looking better.

Active time is computed by merging every transcript's timestamps into one
sorted global timeline and clustering it once (`split_and_sum`: a gap at or
above the threshold ends a session and contributes zero to the total).
Clustering per file instead of globally double-counts every span where two
or more Claude Code lanes ran concurrently (up to 9 peak concurrent lanes in
the archive), which is why the headline is the global timeline, not a
per-file sum.

Tokens follow the `/stats` definition extracted from Claude Code 2.1.295
(`reference/DATA_SPEC.md`, D-7): every assistant record with
`message.usage` in the files `/stats` lists, subagent transcripts included,
`<synthetic>` skipped, no dedupe. Cost joins those tokens against
`pricing.json`, a rate card verified line by line against Anthropic's
official pricing table (see the correction ledger below). Where a model's
rate is assumed rather than verified, or a verified rate has an assumed tier,
the affected total renders as a range, never a false single number.

## The correction ledger

Each correction replaced an assumption with a measurement. The hour and
first cost corrections moved numbers down; the token correction moved them
up, because the extractor had been skipping work that really happened.

| Stage | Active hours | What changed |
|---|---|---|
| 1 | 285.02h | `cap_and_sum`: summed `min(gap, threshold)` over every consecutive pair, truncating a multi-day walk-away to 30 minutes instead of ending the session |
| 2 | 254.02h | `split_and_sum`, per file: a gap at or above the threshold ends a session and contributes zero, but each transcript is still clustered alone |
| 3 | **204.50h** | `split_and_sum`, global timeline: every transcript's timestamps merged into one sorted clock first, so concurrent lanes (peak 9, mean 1.24) are no longer double-counted |

| Stage | Archive tokens | What changed |
|---|---|---|
| 1 | 23,426,681,538 | regex scan of main session files only |
| 2 | **25,588,058,357** | `/stats` definition (D-7): subagent transcripts counted (they hold all `claude-haiku-4-5-20251001` usage), one JSON parse per line (the regex lost `output_tokens` on records whose usage puts the nested `cache_creation` object first), 117,881 usage records |

| Stage | Total cost estimate | What changed |
|---|---|---|
| 1 | $20,735.24 | `claude-opus-5` and `claude-sonnet-5` were tagged `source=verified` but actually carried stale, retired-model rates (Opus 4/4.1 pricing; Sonnet 4.5/4.6 pricing) that were never re-checked against a live source |
| 2 | $13,400.56 | Re-fetched `platform.claude.com/docs/en/about-claude/pricing` on 2026-08-25 and corrected every model row, with a URL and fetch date attached to each verified rate so the claim is falsifiable next time |
| 3 | **$16,843.52** | Re-fetched on 2026-10-14: every earlier row still matches; five rows added (`claude-fable-5-1`, `claude-opus-5-5`, `claude-sonnet-5-5`, `claude-haiku-4-5-20251001`, `claude-haiku-5-5`), each with its own cache-hit rate (the page prices Fable 5.1 cache hits at 0.025x and Opus 5.5 / Sonnet 5.5 at 0.05x input); subagent tokens now billed; cache writes recorded as 1-hour billed at the 1-hour rate. The archive uses only verified rates, so its cost is a point; live data with `claude-haiku-5-5` (tiered pricing) is a range |

A smaller side effect of parsing JSON instead of regexes: 25 archive records
are `file-history-snapshot` lines with no top-level `timestamp`, only a
nested one, which the old first-match regex counted. `timestamped_records`
moved from 175,589 to 175,564 and a handful of per-day/per-hour
`record_count` values moved with it; every hour figure is unchanged.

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
(`clock_source: archive_max_mtime`), two consecutive runs identical.
`out/` is gitignored, so these are not committed and will change when the
extractor's definitions change. `archaeology.json` comes from
`archaeology.mjs`, which this change did not touch.

```
d82c822d8302a2052e6769d79e28f4779466d89b6d0d61352b4b31bb1f46b51d  out/wrapped.json
69fa1451aef1f3f71ba642b920610f41087ce8ef63aadad58eb0a9b56cb0a5e6  out/public.json
0d8ac68597ce77c443f89b44dea4841aba196fa1a1dec0edec071f163495dc52  out/activity.json
67c855c0879aea6feb43870ca8ab1f4a821109f3608d11722ca1728e6ce1c572  out/archaeology.json
```

## Usage

```
npm run extract   # archive mode: writes out/wrapped.json, out/public.json, out/activity.json
npm test          # node --test redact.test.mjs buckets.test.mjs (buckets imports activity.test.mjs)
node archaeology.mjs <email>   # or: AUTHOR_EMAIL=<email> node archaeology.mjs
```

### Live mode (the claude-activity panel's data)

```
node extract.mjs --source live --emit activity
```

Reads `~/.claude/projects` read-only and writes only `out/activity.json`
(never `wrapped.json` or `public.json`, and never anything under `~/.claude`).
The payload is validated against `reference/activity.v1.schema.json` before it
is written; an invalid payload exits nonzero and leaves the previous
`out/activity.json` untouched. It carries two blocks with different
definitions, because the two `/stats` renderers compute differently
(`reference/DATA_SPEC.md`): `terminal` (UTC day keys, Claude Code 2.1.295)
and `desktop` (local day keys, the desktop app's own stats worker, 182-day
window). Desktop model rows show the window's input and output tokens next
to the ranged share, as the desktop card does.

| Flag | Meaning |
|---|---|
| `--projects PATH` | read another tree, e.g. an APFS clone (`cp -cR ~/.claude/projects ...`) |
| `--now ISO` | pin "now" (ranges, today, generated_at); default is the wall clock |
| `--as-of ISO` | replay: ignore records timestamped after ISO; disables the cache |
| `--exclude-session ID` | drop one session's transcript and its subagents (repeatable) |
| `--activity-out FILE` | write somewhere other than `out/activity.json` |
| `--cache FILE` / `--no-cache` / `--full-rebuild` | incremental cache, default `out/activity-cache.json` (gitignored), keyed by path, size, mtime, inode and the SHA-256 of `extract.mjs` |
| `--verify-cache` | also run a full rebuild and fail if the output differs |
| `--desktop-seed auto\|none` | `auto` (default) seeds the desktop block from `<config>/stats-cache.json` when it is version 5, as the desktop app does; `none` never seeds |

Measured on this Mac (node v24.13.1, 1,077 live files): cold full scan
3.70-4.40 s, warm scan with no changes 0.25 s, warm scan after one file grows
0.42-0.68 s.

### Parity snapshots

The parity tests compare against the `/stats` values captured in Stage R from
frozen APFS clones. Those clones hold real transcripts, so they live only in
the gitignored `data/snapshots/a120d` and `data/snapshots/b120d`; a missing
snapshot fails the parity tests rather than skipping them.

Open `render/index.html` directly from `file://`, or serve the repo root
over HTTP to have it live-fetch `out/public.json` instead of its embedded
fallback snapshot. Run `node render/embed.mjs` after re-extracting to
re-sync that embedded snapshot.

## License

MIT. See [LICENSE](LICENSE). See [NOTICE](NOTICE) for third-party
attribution (there is none: this project has no dependencies).
