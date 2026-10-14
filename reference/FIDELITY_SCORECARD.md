# Heatmap fidelity scorecard (audit, 2026-10-14)

Graded commit: `7251a72` (Stage R `2ded559`, Stage D `e375435`, Stage M `7251a72`). The auditing
session did not build this work and did not read the build or premise-check transcripts. It did
read two project memory notes the build sessions left (frozen capture route, desktop cache
layout); every claim used from them was re-measured below.

## Top line

| Category | Passed | Total | Notes |
|---|---|---|---|
| Terminal metrics, per range (/stats vs audit census vs mod) | 45 | 45 | every value exact, three ways |
| Desktop metrics, per pill | 8 | 20 | All: exact vs both screenshots. 30d and 7d: audit = mod exactly, but no /stats reference exists (12 unverified) |
| TERMINAL spec rows (REFERENCE_SPEC T-*) | 70 | 76 | 24 screens byte-identical at 80/120/200 cols, dark + light; fails are narrow widths (< 62 cols) and the dead ctrl+s / policy-denied rows |
| DESKTOP spec rows (REFERENCE_SPEC D-*) | 43 | 48 | graded by code and data; visual identity is L4 (yours) |
| Fail-closed probes (Gate 4) | 7 | 8 | one mod-side default zero (band "Today") |
| Test falsifications (Gate 5) | 6 | 9 | 3 tests are theater: E1 (D), M1 and M2 (M) |
| Wiring and deployment (Gates 1, 2) | 4 | 6 | plus 1 not graded (panel visible in the desktop UI, L3); `tsc -p mod` fails from the committed tree; npm test needs gitignored data |

Overall: the numbers are real and exact. The terminal panel is identical to /stats at 62 columns
and wider. Desktop values are exact; desktop visuals are dark-only and need your eyes.

## Environment graded against (verified this session)

| Item | Value | Command |
|---|---|---|
| Desktop app | 2.37337.1 | `defaults read /Applications/Claude.app/Contents/Info.plist CFBundleShortVersionString` |
| Desktop-bundled Claude Code (target) | 2.1.295, `.../claude-code/2.1.295/9d6405864fdc/...` | REFERENCE_SPEC lookup command, then `--version` |
| PATH `claude` | 2.1.295, nvm node v24.13.1 npm global | `which -a claude; claude --version` (also checked in a login zsh) |
| tmux, node, python | 3.8, v24.13.1, 3.11.4 | |
| Installed plugin | `activity-panel@wrapped-mods`, user scope, enabled, Read from `/Users/khaleal/claude-wrapped/mod` | `claude plugin list` |
| Installed folder vs commit | identical | `diff -rq ~/claude-wrapped/mod <worktree>/mod`; `git status --short mod` clean |
| n8n, Vapi, Vercel, Airtable | not applicable, not touched | |

## 1. Metrics: /stats vs audit census vs mod (terminal)

Snapshot: fresh APFS clone `$TMPDIR/audit-20261014T213124Z-d` of `~/.claude/projects` (2,205 files
during capture, 2,206 after Esc). /stats sent 2026-10-14T21:31:34Z by the target build, logged out
(status line `Not logged in · Run /login`), clean env (`env -i`), fresh config dir. The capture
session's own transcript `807b835d-5c8b-4941-9aad-b0dfe4175feb` appeared only at Esc and is
excluded from every count. Census: `census.py` (Python, flat record table then group-bys; the
extractor is per-file JS). Mod: `extract.mjs --source live --projects <clone> --now
2026-10-14T21:31:34Z --exclude-session 807b835d-... --no-cache`, the exact command the mod runs
plus its documented snapshot flags. Census read 1,017 files, 343,724 lines, 0 malformed, 280,682
kept records; it refuses on an empty directory.

| Metric | All: /stats / census / mod | 7d | 30d | Grade |
|---|---|---|---|---|
| Favorite model | Sonnet 5 / claude-sonnet-5 / same | Opus 5.5 / claude-opus-5-5 / same | Sonnet 5.5 / claude-sonnet-5-5 / same | PASS x3 |
| Total tokens | 34.7b / 34,733,449,015 / 34,733,449,015 | 1.4b / 1,381,399,474 / same | 6.2b / 6,199,082,534 / same | PASS x3 |
| Input | 14.4m / 14,362,515 / same | 9.3k / 9,252 / same | 162.3k / 162,277 / same | PASS x3 |
| Output | 172.5m / 172,488,229 / same | 6.3m / 6,302,103 / same | 34.8m / 34,770,401 / same | PASS x3 |
| Cache read | 33.7b / 33,686,654,979 / same | 1.4b / 1,351,628,225 / same | 6.1b / 6,061,469,933 / same | PASS x3 |
| Cache write | 859.9m / 859,943,292 / same | 23.5m / 23,459,894 / same | 102.7m / 102,679,923 / same | PASS x3 |
| Sessions | 756 / 756 / 756 | 21 / 21 / 21 | 95 / 95 / 95 | PASS x3 |
| Longest session | 71d 15h 50m / 6,191,409,288 ms / same | 1d 4h 56m / 104,207,528 / same | 6d 4h 43m / 535,417,171 / same | PASS x3 |
| Active days (/denominator) | 65/107 / 65, 107 / same | 3/7 / 3 / same | 15/30 / 15 / same | PASS x3 |
| Longest streak | 14 days / 14 / 14 | 3 days / 3 / 3 | 5 days / 5 / 5 | PASS x3 |
| Most active day | Aug 25 / 2026-08-25 / same | Oct 14 / 2026-10-14 / same | Sep 28 / 2026-09-28 / same | PASS x3 |
| Current streak (all-time on every range) | 3 days / 3 / 3 | 3 / 3 / 3 | 3 / 3 / 3 | PASS x3 |
| Model shares and per-model In/Out/Cache (Models tab, top 4) | 54.4 / 16.0 / 10.6 / 5.3, all three | 60.7 / 34.3 / 5.0 / 0.0, all three | 29.0 / 24.9 / 20.4 / 20.3, all three | PASS x3 |
| Fun fact line | every drawn line (18 built-in, 18 mod) is in the candidate set the census computes | same | same | PASS x3 |
| Messages (not drawn by /stats) | n/a / 248,262 / 248,262 | n/a / 10,521 / 10,521 | n/a / 49,020 / 49,020 | PASS x3 (two-way) |

Exact tokens also agree a structurally different way: per-model sums equal per-day sums (census
groups by model; the extractor's wrong-unit test groups by day). The census found 1,102 duplicate
uuids across files; /stats does not dedupe (DATA_SPEC D-7) and the counts above match only
without dedupe.

## 2. Metrics: desktop card

The desktop app computes its own numbers (app.asar worker). Its runs today, from
`~/Library/Logs/Claude/main.log`: 09:21:19, 09:44:01, 09:49:49, 10:43:29 CDT, all `since
2026-04-15` (unseeded 182-day window; `~/.claude/stats-cache.json` is still version 2,
2026-02-19). Audit replay `desk.py` (Python, records after the moment dropped) on the same clone:

| Moment (CDT) | Sessions | Messages | Tokens | Hobbits |
|---|---|---|---|---|
| 09:21:19 | 743 | 206,825 | 33,823,560,966 | 274,988 |
| 09:44:01 | 743 | 206,902 | 33,842,674,748 | 275,143 |
| 09:49:49 | 744 | 207,070 | 33,866,582,237 | 275,338 |
| 10:43:29 | 745 | 207,644 | 33,994,228,198 | 276,375 |

Only 09:49:49 reproduces the screenshots, and it reproduces all of them. Mod: `extract.mjs ... --now
2026-10-14T14:49:49Z --as-of 2026-10-14T14:49:49Z --desktop-seed none`.

| Pill | Metric | /stats (screenshot, viewed by the auditor) | Audit replay | Mod | Grade |
|---|---|---|---|---|---|
| All | Sessions | 744 | 744 | 744 | PASS |
| All | Messages | 207,070 | 207,070 | 207,070 | PASS |
| All | Total tokens | 33.9B | 33,866,582,237 | 33,866,582,237 | PASS |
| All | Books line | ~275,338x The Hobbit | 275,338 | exact string, VERBATIM `You’ve used ~275,338× more tokens than The Hobbit.` | PASS |
| All | Active days | 65 | 65 | 65 | PASS |
| All | Peak hour (unranged) | 3 PM | 15 | 15 | PASS |
| All | Favorite model | Sonnet 5 | claude-sonnet-5 | same | PASS |
| All | Model rows (8: share, in, out) | 55.8 7.4M/78.8M ... 0.2 77.5k/147.2k | identical, all 8 | identical, all 8 | PASS |
| 30d | Sessions, Messages, Tokens, Active days, Favorite, Model rows | no reference | 80; 28,575; 5,158,777,310; 14; Sonnet 5.5; 29.9/24.4/21.6/19.2/4.9 | identical | FAIL x6: unverified (owner R: no 30d screenshot) |
| 7d | same six | no reference | 10; 3,139; 514,532,696; 3; Opus 5.5; 56.5/41.8/1.5/0.1 | identical | FAIL x6: unverified (owner R: no 7d screenshot) |

The 12 unverified rows are a reference gap, not a known wrong value: the audit replay and the mod
agree exactly. They close with one screenshot per pill (see L4 list).

## 3. TERMINAL spec rows

Identical check, re-measured: built-in /stats and the mod's pane captured with `tmux capture-pane
-e -p` from the same frozen clone (mod session in a separate config dir so its transcript never
enters the clone; plugin loaded with `--plugin-dir ~/claude-wrapped/mod`). Compared cell by cell,
character and SGR style (`cmp_ansi.py`), inner tab row through footer, only cursor movement
stripped (none present). Masked only the two FEASIBILITY-approved NEAR items (fun-fact text, level-0
gray as SGR 90 vs 256-color 8; with masking off both show up, so the tool sees them).

| Width x theme | Screens | Differences |
|---|---|---|
| 80, 120, 200 x dark | 18 (2 tabs x 3 ranges each) | 0 |
| 120 x light | 6 | 0 |
| 60 x dark (below the 62-column threshold) | 6 | 6 screens differ |

The comparator itself was falsified: one heatmap glyph changed in a copy of a mod capture, and one
label renamed, each produced exactly one reported difference.

| Rows | Grade | Evidence |
|---|---|---|
| T-a1 to T-a4 (Settings dialog, outer tabs, initial focus) | PASS | FEASIBILITY-approved NEAR: the pane frame replaces the dialog |
| T-a5, T-a6, T-a7, T-a9, T-a10, T-a12 to T-a15 | PASS | 24 screens, 0 differences |
| T-a8 (tile columns 28 wide) | FAIL (R, M) | at 60 cols /stats narrows the columns (right column starts 2 cells earlier) and truncates with `…`; the mod keeps 28 + 4 and wraps (`71d 15h` / `50m`). Spec row describes only 62+ |
| T-a11 (model columns 36 wide) | FAIL (R, M) | at 60 cols /stats narrows them (right column at cell 32 instead of 40) and truncates; the mod keeps 36, wraps, and its 30-row pane cuts off the model list and footer |
| T-b1 to T-b14 | PASS | 0 differences (glyphs, levels, months, weekdays, legend, future days as spaces); T-b9 level-0 color approved NEAR |
| T-c1 to T-c6, T-c9 | PASS | dark and light captures, 0 style differences (light: inverseText 231, subtle 248, suggestion 105) |
| T-c7, T-c8 | PASS | code uses `warning` / `error`; probe screens drew `error` (256-color 211 here) |
| T-c10 (other themes) | PASS | code uses theme keys only, plus the same two literals the built-in uses; not captured |
| T-d1 to T-d3, T-d7 | PASS | 0 differences |
| T-d4, T-d5, T-d6 | PASS | plugin test (empty), probes (error), code (loading, static glyph approved NEAR) |
| T-d8 to T-d11 | PASS | 36 fun-fact lines all valid candidates; mod's pick is deterministic (approved NEAR) |
| T-d12 (ctrl+s copy) | FAIL (M) | footer still advertises `ctrl+s to copy` but the mod forwards only r, tab, up, down: the key does nothing, and FEASIBILITY's text-copy fallback was not built |
| T-d13 (dismiss notice) | PASS | not applicable to a pane |
| T-e1 to T-e7 | PASS | every drawn number identical across 24 screens |
| T-f1, T-f5 | PASS | plugin test (r cycles, tab switches); in tmux via `/activity <range> <tab>` (a click is needed for keys) |
| T-f2, T-f3 | PASS | shared range state in code; window edges proven by 7d/30d parity |
| T-f4, T-f6, T-f8 | PASS | approved NEAR |
| T-f7 (ctrl+s) | FAIL (M) | as T-d12 |
| T-g1, T-g2 | PASS | 80/120/200 identical; chart identical, including its wrap at 60 |
| T-g3 (narrow widths) | FAIL (R, M) | spec says fixed columns and truncation below 62; measured: /stats narrows columns, the mod wraps instead (6 of 6 screens differ at 60 cols) |
| T-h1, T-h2 | PASS | approved NEAR (static spinner) |
| T-h3, T-h4, T-h6 | PASS | plugin test, probes, code |
| T-h5 (org policy denied) | FAIL (M) | no policy-denied branch in the mod; FEASIBILITY listed it IDENTICAL |

## 4. DESKTOP spec rows

Drift: `node mod/scripts/desktop-drift.mjs` (read in full first; it decodes only assets-proxy `.js`
cache entries, selected by key) reports the newest cached card bundle is still
`c1dad0703-C79UqDsu.js` (2026-10-13), the spec's source; 27 bundles hold the card; 21 of 21 card
and worker checks unchanged. DESKTOP rows are not stale as of 2026-10-14 ~16:50 CDT.

The mod draws the card as one SVG plus native Buttons (FEASIBILITY NEAR). Grades below are by
code against spec values and by data; side-by-side visual identity is L4.

| Rows | Grade | Evidence |
|---|---|---|
| D-a1 to D-a3 | PASS | approved NEAR (pane, SVG card, native buttons); 480 max, 12/8 padding, card fill rgb(33,33,33) in code |
| D-a4 to D-a8 | PASS | 6 tiles in spec order, 3 columns, 4 px gap, 5 px radius, 44 px tiles, favorite in footnote size, chart 160 px; plugin test asserts no streak tile |
| D-a9, D-a10 | PASS | history and home-screen rule, nothing to draw; drift confirms no streak tiles today |
| D-b1 to D-b7 | PASS | 182-day payload, `hsl(217 70% L%)` from extractor lightness, empty = tile fill, future unfilled, 3 px gaps, VERBATIM tooltip in `<title>` |
| D-c1 to D-c4 | PASS | dark tokens and series formula in code |
| D-c5 (light mode) | FAIL (R, M) | R: no light screenshot, row UNKNOWN. M: the SVG hard-codes the dark palette, so light mode shows a dark card. M3 required light and dark |
| D-d1 (accessible labels) | FAIL (M) | `Date range` is absent; `Stats view` is used as the SVG alt, not the tab control's label |
| D-d2 to D-d7 | PASS | strings in code; books line exact at replay |
| D-d8 (`Daily activity heatmap` label) | FAIL (M) | absent |
| D-e1 to D-e7 | PASS | formatter output for all 8 model rows equals the screenshot; peak `3 PM` |
| D-f1 (reset on each mount) | FAIL (M) | /stats resets to Overview + All on each mount; the mod keeps the last tab and pill across `/activity` opens |
| D-f2 to D-f6 | PASS | range math: audit replay = mod for 30d and 7d; 0.05% cut; 6 rows then `Show {count} more` |
| D-g1, D-g2 | PASS | 480 px card; below 480 px pane width unverified (L4) |
| D-h1 (loading) | FAIL (M) | draws the text `Loading usage stats`, a string in no spec row, instead of skeleton tiles |
| D-h2, D-h3 | PASS | error string + Retry (plugin test); no empty branch, as the built-in |

## 5. Fail-closed probes (Gate 4)

Installed mod in tmux, scratch repo copy (its `extract.mjs` swapped for stubs), scratch config dir
(the plugin store lived there: `plugins/store/activity-panel_inline-*.json`). Your real store was
not touched: it holds only `last` (rewritten each minute by your live sessions) and no `band` key.

| Probe | Panel / band shows | Grade |
|---|---|---|
| Corrupt payload (stub writes broken JSON, exits 0) | `Failed to load stats: activity.json is not JSON`, nothing else | PASS |
| Extractor fails (exit 1) | `Failed to load stats: the extractor exited with an error` | PASS |
| Contract violation (valid JSON, sessions 0 tagged unknown) | `Failed to load stats: activity.json did not match activity.v1` | PASS |
| Cache deleted, then `/activity refresh` | cache rebuilt; payload byte-identical to before | PASS |
| Stale (stored payload, refresh still running) | `Last updated 2026-10-14T21:31:34Z; showing saved data until the refresh lands` above the full panel | PASS |
| Band on / off | one line `····▒▓▓  Current streak: 3 days  Today: 951.8m tokens  All time: 34.7b`; off draws nothing | PASS |
| Band while stale or failed (band left on in the store) | nothing drawn above the prompt | PASS |
| Band "Today" on a day with no activity yet | `format.ts:289` uses `today?.tokens ?? 0`; `per_day` has no zero days, so the mod itself supplies the 0 | FAIL (M, minor): a number defaulted inside the mod (Gate 3) |

## 6. Test falsification (Gate 5)

Scratch APFS copy of the repo (tracked files plus the gitignored `data/` and `out/`). Baseline there:
npm 39/39, plugin 15/15. Each edit is a single exact string swap, reverted by the reverse swap,
then diffed against the committed file (all `restored=yes`).

| Id | Narrowest edit | Result | Grade |
|---|---|---|---|
| E1 | `writeActivity`: disable the validate-before-write throw | 39 pass, 0 fail | FAIL (D): theater. "fail closed: an invalid payload is never written" builds a bad payload, validates it, and never hands it to the writer |
| E2 | subagent files out of the token loop (`main ? v.tok : {}`) | 4 red: parity all/7d/30d, subagent test | PASS |
| E3 | empty today no longer breaks the current streak | 1 red: streak test | PASS |
| E4 | terminal day key UTC to local (`utcKey` = Chicago) | 6 red: parity, current streak, range edges, T-b6 | PASS |
| M1 | one level glyph swapped (`▒` to `▓`) | 15 pass, 0 fail | FAIL (M): theater. The terminal test counts glyphs as a set; the stated M7/Gate 5 check "change one level character" is caught only by the manual tmux diff |
| M2 | heatmap color `#da7756` to `#da7757` | 15 pass, 0 fail | FAIL (M): theater. No test reads a color |
| M3 | band on by default | 1 red: band test | PASS |
| M4 | label `Longest streak: ` renamed | 1 red: terminal fixture test | PASS |
| M5 | `0` appended to the error line | 3 red: all fail-closed tests | PASS |

## 7. Wiring and deployment (Gates 1, 2)

| Check | Grade | Evidence |
|---|---|---|
| Installed mod is the code in mod/ | PASS | `claude plugin list` Read from `~/claude-wrapped/mod`; folder identical to the commit |
| Loads under the desktop-bundled build, reads live extractor output | PASS | process sample: `node .../claude-wrapped/extract.mjs --source live --emit activity`, parent PID 75873 = this desktop Code session's `claude` (desktop-bundled 2.1.295); `out/activity.json` rewritten about 3 times a minute (16:31:06, :09, :20) by the open sessions |
| Panel visible in the desktop app UI | not graded here | L3, yours |
| `claude plugin validate mod` | PASS | `✔ Validation passed` |
| `tsc -p mod` from the committed tree | FAIL (M, low) | `mod/tsconfig.json` extends `./.claude-plugin/types/tsconfig.json`, a self-gitignored folder the engine generates when a session loads the folder with `--plugin-dir` (it appeared in `~/claude-wrapped/mod` at 16:36 when this audit did so). A clean checkout, or the installed folder before any such load, errors (TS5083); with the folder present: 0 errors. README checklist step 1 does not say how to get the folder |
| `npm test` from a clean checkout | FAIL (D, low) | parity tests need gitignored `data/snapshots/a120d`, `b120d` (2.8 GB) and redact/bucket tests need `out/public.json`; in this fresh worktree 25 pass, 14 fail. In `~/claude-wrapped`: 39/39. Fails closed by design, but it only goes green on one machine |
| Plugin name | PASS (justified) | `activity-panel`, not `claude-activity`: names starting with `claude-` are reserved (mod/README) |

## 8. Gate 6 self-audit of the audited work (question 7 first)

7. Honest gap.
   - Desktop 30d and 7d have no /stats reference (12 rows): screenshot each pill (L4 list).
   - Desktop light mode is unmeasured (R) and not implemented (M): the card is always dark.
   - Below 62 columns the terminal panel is not identical (T-a8, T-a11, T-g3): spec row and mod both need the built-in's narrowing-and-truncation rule; the exact breakpoint between 60 and 80 is unmeasured.
   - ctrl+s is advertised but dead in the mod (T-d12, T-f7); the policy-denied state (T-h5) is missing.
   - Three tests are theater (E1, M1, M2).
   - Rows only your eyes can settle (L4): desktop card side by side with /stats at the same pane width and pill (typography, text positions, radii, colors, native buttons vs segmented controls), where the pane appears in the desktop app, the card below 480 px, the PLUS tab's layout, the band in the desktop app, and the terminal panel docked in fullscreen at 110+ columns.
1. Wiring: session.start registers `/activity`, refreshes after 1 s and every 60 s (`register.tsx:72-89`); refresh runs the extractor via `$.process.run` (`register.tsx:48`), reads and validates `out/activity.json` (`:51-54`); Pane hooks draw terminal (`:127-141`) and desktop (`:146-176`), PLUS (`:179`), band (`:238`). Verified live by the process sample.
2. Deployment: installed at user scope from the working folder; the terminal `claude` and the desktop build are both 2.1.295. tsc needs the generated types folder (above).
3. Copy vs handler: terminal strings all trace to spec rows and matched byte for byte; exceptions: `ctrl+s to copy` has no handler; desktop `Loading usage stats` has no spec row.
4. Data and toggle-off: every field the panel draws came from activity.v1 and is computed from real records (census agrees exactly). Band off draws nothing; ranges and tabs return to All/Overview by `/activity all overview`, but not by remount on desktop (D-f1).
5. Fail-closed: no fake zero or fake "no activity" under corrupt, failed, invalid, stale or missing-cache conditions. One mod-side default zero (band "Today").
6. Test realness: E2, E3, E4, M3, M4, M5 turned red; E1, M1, M2 stayed green.

## 9. Owner summary of FAILs

| Owner | Items |
|---|---|
| R | T-a8, T-a11, T-g3 narrow-width rule; D-c5 light mode reference; desktop 30d/7d references (12 metric rows) |
| D | E1 theater test; npm test not reproducible from a clean checkout |
| M | T-a8, T-a11, T-g3 narrow widths; T-d12/T-f7 dead ctrl+s; T-h5; D-c5 dark-only card; D-d1, D-d8 accessible labels; D-f1 no reset on mount; D-h1 loading text; band default zero; M1 and M2 theater tests; `tsc -p mod` from the committed tree |

## 10. Audit side effect (disclosed)

The first two nested captures ran Claude Code's auto-updater before `DISABLE_AUTOUPDATER=1` was
added: it installed `~/.local/share/claude/versions/2.1.300` (16:33 CDT), a symlink
`~/.local/bin/claude` (16:36) and `~/.local/state/claude/locks`. `~/.local/bin` is not on the login
PATH, so `claude` still resolves to the nvm 2.1.295; nothing graded here used 2.1.300. Left in
place pending the owner's decision. The audit's `--plugin-dir` load also generated the gitignored
`~/claude-wrapped/mod/.claude-plugin/types/` (types for `tsc`); harmless, left in place. Any frozen capture should launch with `env -i` and
`DISABLE_AUTOUPDATER=1`.

## Commands (throwaway, in the audit session's scratchpad, not in the repo)

`cap.sh` (built-in /stats capture from a fresh clone), `modcap.sh` (mod pane capture),
`census.py` (terminal census), `desk.py` and `desk_range.py` (desktop worker replay),
`cmp_ansi.py` (cell diff), `falsify.sh` (edit, test, revert, verify), `probe.sh` (fail-closed
probes). Loop: `npm test` in `~/claude-wrapped` 39/39 pass; `claude plugin test mod` 15/15 pass;
both unchanged by the audit.
