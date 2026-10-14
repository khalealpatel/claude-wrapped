# /stats data spec (Stage R, 2026-10-14)

Every definition below is paraphrased from the code with its offset (sources as in
REFERENCE_SPEC.md: BIN, WEB, ASAR). Every number is tagged **verified** (measured in this session,
with its command or capture) or **modeled**. Field names come from the binary or from parsed
records (census in section 4), never from docs.

The two surfaces do NOT share data. The terminal computes from transcripts inside the engine.
The desktop app computes from the same transcripts in its own main-process worker, with
different rules (section 2). A mod that wants to be identical on both must compute both.

## 1. TERMINAL definitions (engine 2.1.295)

| Id | Metric | Definition | Source | Extractor function today |
|---|---|---|---|---|
| D-1 | Day key | UTC calendar date of the record's `timestamp` (ISO string cut at `T`). "Today" is today's UTC date. Not America/Chicago | BIN 225,868,958 (`Ht`), 225,869,063 (`Un`) | none (extract.mjs buckets by America/Chicago via `chicago()`); does not exist yet |
| D-2 | Files read | `<config>/projects/<dir>/*.jsonl` (top level of each project directory) plus `<config>/projects/<dir>/<sub>/subagents/agent-*.jsonl`. Nothing else (no `journal.jsonl`, no deeper files). `<config>` is `CLAUDE_CONFIG_DIR` or `~/.claude` | BIN 225,874,653 (`Sr`), 190,870,827 (`Cu`), 186,223,600 (`Ee`) | `walkJsonl` lists every `.jsonl` under a session folder (1,076 live files vs 1,014 here); needs a /stats-scoped filter |
| D-3 | Reader | Whole file when size <= 104,857,600 bytes; otherwise only the last 104,857,600 bytes, minus the first partial line. Lines trimmed, blank lines skipped, unparseable lines silently dropped | BIN 187,643,366 (`Vdt`) | `scanFile` reads whole files with regexes; replace with per-line JSON parse |
| D-4 | Record kept | plain object whose `type` is `user`, `assistant`, `attachment` or `system`. No `isMeta`, `userType` or `entrypoint` filter | BIN 190,025,996 (`Lgr`) | none |
| D-5 | Session | one main (non-subagent) file with at least one kept non-sidechain record whose first and last kept records have valid timestamps. Its id is the file name; its start is the FIRST kept record in file order (not the earliest); duration = last minus first in file order. Counted in the day of its start (D-1). No dedupe across resumed sessions | BIN 225,871,909 (`Fo`) | none |
| D-6 | Message | each kept record in a main file with `isSidechain` not true and a valid timestamp. Subagent files add no messages. Tool results, meta records, attachments and system records all count | BIN 225,871,909 | none (extract.mjs counts records with a timestamp) |
| D-7 | Tokens | for each kept `assistant` record (main or subagent) with `message.usage`: input_tokens + output_tokens + cache_read_input_tokens + cache_creation_input_tokens (non-finite read as 0). Model = `message.model` or `unknown`; `<synthetic>` skipped. No dedupe by `message.id` or `requestId`: every record counts. Subagent records count (all records of a subagent file, sidechain or not) | BIN 225,871,909, 187,099,473 | `tokensByModel` accumulator, main files only (defect 1); regex misses `output_tokens` on 22 records whose usage puts `cache_creation` before it (verified) |
| D-8 | Active days | number of day keys with any session start or message (subagent-only days do not create a day) | BIN 225,877,058 (`Hd`), 225,880,717 (`Gd`) | none |
| D-9 | Streaks | current: count back from UTC today while each day key is active (an inactive today means 0). Longest: longest run of consecutive active day keys. The Overview shows the CURRENT streak from all-time data whatever the range, and the LONGEST streak from the selected range | BIN 225,881,734 (`Cr`), 225,889,271 | none |
| D-10 | Last 7 days / Last 30 days | from-key = UTC date of (now minus 6 or 29 local calendar days, same clock time). A file is skipped when the UTC date of its mtime is before the from-key; a session counts when its start key >= from-key; a message or token counts when its key >= from-key. Includes today. No upper bound | BIN 225,880,471 (`Vn`) | none |
| D-11 | All time | cache through yesterday plus a fresh pass for today. With an empty cache (fresh config dir) this equals: pass over everything up to yesterday's key, plus a today pass (files with mtime today, sessions starting today, records dated today), merged. Yesterday's key = UTC date of now minus 1 local day | BIN 225,879,311 (`Kd`), 225,877,058 | none |
| D-12 | Total days (All) | ceil((latest session start among TODAY's sessions, else the last active day key at UTC midnight) minus (first session start ever)) / 1 day) + 1. For 7d/30d: span between first and last session start in the range (drawn denominator is 7 or 30 instead) | BIN 225,877,058, 225,880,717 | none |
| D-13 | Longest session | max D-5 duration in the range | BIN 225,877,058 | none |
| D-14 | Most active day | day key with the highest message count, earliest wins ties | BIN 225,877,058 | none |
| D-15 | Peak hour | hour (LOCAL time, America/Chicago here) of each session's start, counted once per session; the hour with the most sessions, lowest hour wins ties. Drawn only in the ctrl+s copy text | BIN 225,871,909 (`getHours`), 225,881,000 | none |
| D-16 | Favorite model and shares | models sorted by D-7 tokens (descending); favorite = first; share = model tokens / all tokens | BIN 225,888,683 (`ho`), 225,889,084 | `tokensByModel` (needs subagents) |
| D-17 | Daily model tokens | per day key, per model, D-7 sum when > 0; drives the Models chart | BIN 225,871,909 | none |
| D-18 | Fun fact base | input + output tokens only (books); longest session minutes (activities) | BIN 225,896,992 | none |

### Where /stats reads from, and why stats-cache.json froze (verified)

- Live transcripts, every time (D-2). The aggregate cache is only a speedup for days before today.
- Cache location: `Fe.state("stats-cache")` through the session's storage layer when the host provides one (`storageV5`); otherwise `<config>/stats-cache.json`. Format version 5 (`dailyModelTokensVersion` 5). BIN 225,864,675, 225,865,768, 225,866,637.
- `~/.claude/stats-cache.json` is version 2 with `lastComputedDate` 2026-02-19. A 2.1.295 `/stats` run against `~/.claude` without a storage layer would migrate and rewrite it to version 5 (BIN 225,865,768). It has not been rewritten since 2026-02-19, so no build that writes that file has run `/stats` against `~/.claude` since then. A desktop session passes its own storage layer, so its cache goes there, not to this file. Verified: no other file under `~/.claude` (outside `projects/` and `file-history/`) contains `lastComputedDate`.
- Caution for later stages: running the target build's `/stats` in a plain terminal against the real `~/.claude` would write a version-5 `stats-cache.json`, and the desktop worker then starts seeding from it (DD-2), changing the desktop's All range. The frozen route below never touches `~/.claude`.

## 2. DESKTOP definitions (desktop app 2.37337.1 worker + web card 2026-10-13)

| Id | Metric | Definition | Source |
|---|---|---|---|
| DD-1 | Worker | `/stats` in a desktop session asks the app's heavy-work worker for `codeStats` with the config dir, `excludeInternal: true`, and an `entrypoint` filter only for third-party providers; the payload is reused for 60 s. The app log records each run: `[CCD] /stats (worker) scanned N/N transcript files since <date>` | ASAR 3,592,320 to 3,593,023 |
| DD-2 | Window | if `<config>/stats-cache.json` has `dailyModelTokensVersion` >= 5, seed from it and start the day after its `lastComputedDate`; otherwise start at the LOCAL date of (now minus 182 days). Here: unseeded (cache is v2); log shows `since 2026-04-15` today (verified, ~/Library/Logs/Claude/main.log) | ASAR 1,758,982, 1,762,892, 1,762,989 |
| DD-3 | Files | same layout as D-2, but main files whose name contains `.superseded-` are skipped; files whose mtime is before the window start are skipped; files over 1 GiB are skipped; lines over 16 MiB are skipped | ASAR 1,758,805, 1,759,336, 1,760,711 |
| DD-4 | Record kept | `type` `user` or `assistant` ONLY; `userType` `ant` skipped (internal); main files skip `isSidechain` records; a `timestamp` is required | ASAR 1,760,711 |
| DD-5 | Day key | LOCAL calendar date (America/Chicago here) | ASAR 1,758,847 (`mo`) |
| DD-6 | Session | a main file with at least one kept record in the window; start = first kept record in file order; counted on its local start date if that date is in the window; peak hour from the local hour of that start | ASAR 1,763,800 to 1,765,000 |
| DD-7 | Message | each kept main-file record dated in the window | ASAR 1,760,711 |
| DD-8 | Tokens | same four usage fields as D-7, per record, no dedupe, `<synthetic>` skipped, subagents included, local day keys | ASAR 1,760,711 |
| DD-9 | Ranges (card) | All = the worker window; 30d/7d keep days whose local key >= today minus 29 / 6 days. Sessions, Messages, Total tokens, Active days, Favorite model and model rows are ranged; Peak hour and the heatmap are not | WEB `Vu` (86,778 onward) |
| DD-10 | Model rows | models under 0.05% of the range's token total are dropped; share = tokens / range total | WEB `Vu` |
| DD-11 | Streaks | computed by the worker (local today backwards, longest run) but not drawn by the 2026-10-13 card | ASAR 1,762,262 (`bo`); WEB-OLD |

## 3. Frozen route (R6b) and what it proved

Procedure (verified, scratch scripts `capture.sh`, `census.mjs`, `cmp.mjs` in the session scratchpad):

1. Per capture: `cp -cR ~/.claude/projects $TMPDIR/hw-r/snap-<UTC timestamp>-<tag>/projects` (APFS clone, 0.9 s for 1.3 GB).
2. Write only `.claude.json` into that config dir with `hasCompletedOnboarding: true`, the theme, and folder trust for the empty scratch folder `capcwd`. No credential was copied, linked or created: the REPL starts logged out (`Not logged in · Run /login`) and `/stats` works logged out, so the credential question never arose.
3. Launch the target build (lookup command in REFERENCE_SPEC) in a detached tmux session with `CLAUDE_CONFIG_DIR` set, send `/stats`, Down, then capture Overview and Models for All, `r`, 7d, `r`, 30d with `tmux capture-pane -e -p`.
4. The capture session writes exactly one transcript into the clone, under `projects/-private-var-folders-...-hw-r-capcwd/`, with 2 `system` records, at dismissal (Esc), after every computation. `/stats` therefore did NOT count its own session; every comparison excludes that session id.
5. Census, extractor and later the mod run against that same post-capture clone.

| Run | Clone | /stats sent (UTC) | Width, theme | Files before / after capture (before Esc) | Excluded own session |
|---|---|---|---|---|---|
| a120d | snap-20261014T180228Z-a120d | 18:02:32 | 120, dark | 2,185 / 2,185 | 51a76239-4a6c-43a9-a8ee-0e3f5d07261d |
| a80d | snap-20261014T180754Z-a80d | 18:07:58 | 80, dark | 2,185 / 2,185 | 2340d3c3-a775-42e0-b425-883047d445c3 |
| a200d | snap-20261014T180841Z-a200d | 18:08:45 | 200, dark | 2,185 / 2,185 | f39d4646-74e3-4ac2-a30a-d2d65f72824f |
| a80l | snap-20261014T180927Z-a80l | 18:09:31 | 80, light | 2,185 / 2,185 | 63821313-dae4-4af5-8c64-c32106366dd0 |
| a120l | snap-20261014T181013Z-a120l | 18:10:17 | 120, light | 2,185 / 2,185 | 16fd7c2f-5b22-4a06-9b21-7809f25110e9 |
| a200l | snap-20261014T181100Z-a200l | 18:11:04 | 200, light | 2,185 / 2,185 | 323751c2-a780-47d2-95fd-50cb45145805 |
| b120d (route proof) | snap-20261014T180653Z-b120d | 18:06:57 | 120, dark | 2,185 / 2,185 | 7e51c80b-d041-456d-b3a4-f9c9d7e84a9b |

Route proof (verified): a120d and b120d come from two fresh clones 4 minutes apart. Between them
the only change is this BUILD session's own transcript (+40 messages, +8,013,503 tokens by
census). `/stats` moved by exactly that: 34.2b to 34.3b, 890.1m to 898.1m, Output 170.9m to
171.0m; sessions, days, streaks and durations unchanged. Each run reproduces exactly from its own
clone (section 5).

## 4. Census (verified, clone a120d, every line parsed as JSON)

- Files in the /stats list (D-2): 1,013 after excluding the capture session (1,014 with it). Lines parsed 340,329; malformed lines 0; files over 100 MiB 0 (so the tail-read rule never triggered).
- Top-level `type` counts: assistant 154,278; user 85,614; attachment 37,427; last-prompt 20,710; ai-title 12,467; custom-title 9,949; atis-latch 6,522; queue-operation 3,628; bridge-session 2,840; agent-name 2,665; pr-link 1,503; system 941; file-history-delta 726; mode 668; file-history-snapshot 210; permission-mode 92; cost-state 89; progress 6.
- Fields seen (records carrying them): sessionId 339,399; timestamp 284,123; uuid 278,266; isSidechain 278,266; userType 278,266; entrypoint 278,266; isMeta 635; message.model 154,278; message.usage 154,278.
- `<synthetic>` model rows: 40 (skipped by both surfaces).
- Kept records (D-4, non-sidechain in main files, all in subagent files): 278,258.
- Empty directory: the census refuses (`refusing: 0 transcript files`), verified.
- Committed extractor on the same day (live, different minute): 31,767,280,193 tokens, i.e. it is short by the subagent tokens (D-7), and it scans 1,076 files (D-2 difference).

## 5. Parity (verified)

### Terminal, exact against the engine's own numbers

Through yesterday (2026-10-13), my pass vs the `stats-cache.json` the target build wrote into the
a120d config dir during capture: sessions 744 = 744; messages 241,904 = 241,904; tokens
33,781,685,392 = 33,781,685,392; every day's message/session/tool-call counts equal; every
day x model token cell equal (0 differences); hour counts equal; longest session
e2d41f5c... 6,178,367,542 ms equal.

Drawn values, clone a120d (captured 18:02:32Z), census excluding the capture session. Method A is
a per-file pass; method B an independent flat event table with group-by. A = B = /stats for every
row:

| Metric | All: /stats | All: census | 7d: /stats | 7d: census | 30d: /stats | 30d: census | Match |
|---|---|---|---|---|---|---|---|
| Favorite model | Sonnet 5 | claude-sonnet-5 | Sonnet 5.5 | claude-sonnet-5-5 | Sonnet 5.5 | claude-sonnet-5-5 | yes |
| Total tokens | 34.2b | 34,242,148,957 | 890.1m | 890,099,416 | 5.7b | 5,707,782,476 | yes |
| Sessions | 752 | 752 | 17 | 17 | 91 | 91 | yes |
| Longest session | 71d 12h 12m | 6,178,367,542 ms | 1d 4h 56m | 104,207,528 ms | 6d 4h 43m | 535,417,171 ms | yes |
| Active days | 65/107 | 65, 107 | 3/7 | 3 | 15/30 | 15 | yes |
| Longest streak | 14 days | 14 | 3 days | 3 | 5 days | 5 | yes |
| Most active day | Aug 25 | 2026-08-25 | Oct 14 | 2026-10-14 | Sep 28 | 2026-09-28 | yes |
| Current streak (all-time on every range) | 3 days | 3 | 3 days | 3 | 3 days | 3 | yes |
| Input / Output / Cache read / Cache write | 14.4m / 170.9m / 33.2b / 853.1m | 14,360,227 / 170,912,785 / 33,203,739,996 / 853,135,949 | 7.0k / 4.7m / 868.7m / 16.7m | 6,964 / 4,726,659 / 868,713,242 / 16,652,551 | 160.0k / 33.2m / 5.6b / 95.9m | 159,989 / 33,194,957 / 5,578,554,950 / 95,872,580 | yes |
| Model shares, top 4 (Models tab) | 55.2 / 16.0 / 10.7 / 5.4 | same | 53.2 / 45.3 / 1.4 / 0.1 | same | 31.5 / 22.2 / 22.1 / 19.4 | same | yes |
| Messages (not drawn) | n/a | 245,838 (A = B) | n/a | 8,097 | n/a | 46,596 | history exact vs cache |
| Peak hour (copy text only) | n/a | 15 | n/a | 10 | n/a | 15 | not drawn |

Mechanical check `cmp.mjs` (37 exact substrings per run): a120d, a80d, a200d, a80l, a120l, a200l
and b120d each 37 pass, 0 fail.

Display precision note: tokens on screen are rounded (`34.2b`); exact token parity comes from the
cache comparison above and from the A = B and per-model = per-day agreement (34,242,148,957 both
ways).

### Desktop, exact against both screenshots

The desktop worker ran today at 09:21:19, 09:44:01, 09:49:49 and 10:43:29 CDT (app log).
Replaying the b120d clone as of each moment (records with later timestamps ignored; transcripts
are append-only) with DD-1 to DD-10 (`desk-census.mjs`): only 09:49:49 reproduces the screenshots,
and it reproduces every value on them:

| Value | Screenshot | Replay at 14:49:49Z | Match |
|---|---|---|---|
| Sessions | 744 | 744 | yes |
| Messages | 207,070 | 207,070 | yes |
| Total tokens | 33.9B | 33,866,582,237 | yes |
| Books line | ~275,338x The Hobbit | floor(33,866,582,237 / 123,000) = 275,338 | yes |
| Active days | 65 | 65 | yes |
| Peak hour | 3 PM | 15 | yes |
| Favorite model | Sonnet 5 | claude-sonnet-5 | yes |
| Models rows (8) | 55.8% 7.4M/78.8M, 16.2% 718.1k/29.7M, 10.8% 4.1M/17.6M, 5.4% 193.1k/21M, 4.5% 12.8k/7.3M, 4.0% 1.8M/9.7M, 2.9% 9.6k/4.5M, 0.2% 77.5k/147.2k | identical | yes |

The other three moments give 743 / 743 / 745 sessions, so the match is not a coincidence. The
prompt's 33,866,574,000 was the books lower bound (275,338 x 123,000); the exact total is
33,866,582,237.

### Induced failures (verified)

- Day keys switched from UTC to local (`--local-days`): 11 of 37 drawn values stop matching (All: Longest streak 20, Most active day Aug 24; 30d: tokens 5.5b, sessions 87, active days 14/30, ...).
- Subagent files dropped (`--no-subagents`): 14 of 37 stop matching; All tokens fall by 2,503,045,065 (7.31%) to 31.7b.
- Empty directory: refuses with an error.

## 6. Model display names (verified from captures and screenshots)

claude-sonnet-5 Sonnet 5; claude-sonnet-5-5 Sonnet 5.5; claude-opus-5 Opus 5; claude-opus-5-5
Opus 5.5; claude-opus-4-8 Opus 4.8; claude-fable-5 Fable 5; claude-fable-5-1 Fable 5.1;
claude-haiku-5-5 Haiku 5.5; claude-haiku-4-5-20251001 Haiku 4.5. The engine's name function
(BIN 189,074,788, `Wo`) consults a model catalog; an id not in this list is INFERRED until seen.

## 7. Extractor timing (R6e, verified)

`node extract.mjs --archive ~/.claude/projects` from a scratch copy (no repo output touched), live
data, 1,076 files: 8.09 s, 7.21 s, 8.26 s wall clock. The /stats-equivalent census (full JSON
parse, both methods) took 9.6 s wall clock on 1,014 files.

## 8. Reconciliation with existing mechanisms (Gate 1)

| Existing in extract.mjs | Today | Stage D plan |
|---|---|---|
| `walkJsonl` / `collectSub` | every `.jsonl` under a session folder | keep for archive mode; add the D-2/DD-3 file filters as a selection over the same walk, not a second walker |
| `scanFile` | regex per line | switch to one JSON parse per line, keeping its outputs, and add the kept-record stream both surfaces need |
| `chicago()` | America/Chicago bucketing | keep for PLUS and desktop (local); add a UTC key function for terminal metrics |
| `tokensByModel` accumulator | main files only | include subagent files (D-7), add per-day per-model maps keyed both ways |
| `globalTimelineHours`, `per_day` / `per_hour` / `per_weekday`, `peakConcurrency` | archive headline | reused for PLUS active hours and lanes |
| cost (`pricing.json`) | 5 models substituted or missing | PLUS cost range; assumed rows stay a range |
| redaction gate (`redact.test.mjs`) | public.json only | activity.json is local-only (project names allowed); public.json unchanged |
| render/ deck | static deck | reference for provenance pills only; not reused as a renderer |
