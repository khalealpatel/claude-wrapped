# /stats reference spec (Stage R, 2026-10-14)

Two renderers, two sections, never merged. TERMINAL is the Ink component inside the Claude Code
binary. DESKTOP is the web card the Claude desktop app draws, fed by the desktop app's own data
worker (see DATA_SPEC.md: the two surfaces compute their numbers differently).

## Sources and tags

| Source id | What | Identity |
|---|---|---|
| BIN | Target Claude Code build, terminal renderer and engine data functions | 2.1.295, 239,695,888 bytes, sha256 prefix `494870c9763b5ea3`. The `/stats` source region (byte 225,860,511 to 225,908,049) is byte-identical in the nvm npm 2.1.295 install (sha256 prefix of the region `03c5a158d9062288` in both) |
| WEB | Desktop card bundle `c1dad0703-C79UqDsu.js`, Cache_Data entry `a956428806fefba6_0`, entry mtime 2026-10-13, decompressed (zstd) | Offsets are character offsets into the decompressed text |
| WEB-FMT | `shared-8-BbN1NkT_.js` (`2ff0afc3d3189a60_0`), `c5220dfc1-2QVTtnfa.js` (`b1941ade1e8f0cab_0`), `shared-l-p-m-3-k6iE6ui6.js` (`510a92ddc46392c6_0`), all 2026-10-13 | Formatter, model name, hour format, date helpers imported by WEB |
| WEB-HOME | `cc43287c9-Bv7wwMgB.js` (`41b91b565c87589d_0`, 2026-10-13) | Home screen (action center) mount of the card |
| WEB-OLD | `cda1cd14c-BNuIqhYb.js` (`2d3c75559b7c582e_0`, 2026-09-15) and `cda1cd14c-B544vnaO.js` (`00009c0ca7277802_0`, 2026-09-16) | Last bundle with streak tiles, first without |
| ASAR | `/Applications/Claude.app/Contents/Resources/app.asar`, desktop app 2.37337.1, file `.vite/build/heavy-work-worker/heavyWorkWorker.js` | Desktop data worker; offsets are byte offsets into app.asar |
| CAP | `reference/cli/<width>-<tab>-<range>[.light].{ansi,txt}` (gitignored), tmux 3.8, captured 2026-10-14 18:02Z to 18:12Z from fresh APFS clones (DATA_SPEC R6b) | Line numbers below refer to `120-overview-all.txt` and `120-models-all.txt` unless named |
| SHOT | `reference/raw/desktop-overview-all-2026-10-14.png` (1032x706) and `desktop-models-all-2026-10-14.png` (1006x834), 144 dpi, device scale 2 | Coordinates in device pixels; CSS px = device px / 2 |

Tags: **EXTRACTED** (BIN/WEB/ASAR offset), **MEASURED** (CAP or SHOT with coordinates),
**INFERRED** (a guess, with what confirms it), **UNKNOWN** (no evidence). Strings marked
**VERBATIM** are copied exactly, including characters my house style otherwise avoids.
Logic is paraphrased; no Anthropic source is copied into this repo.

Target build lookup (reuse in every later stage; never hardcode the versioned path):

```
ls -d "$HOME/Library/Application Support/Claude/claude-code"/*/*/claude.app/Contents/MacOS/claude | sort -V | tail -1
```

Run it as the desktop app does: the newest versioned folder is the one the app launched this
session from (`ps -o command= -p $PPID` inside a desktop Code session printed the same path).

---

# TERMINAL (Claude Code 2.1.295)

## T-a Layout

| Id | Detail | Value | Tag | Source |
|---|---|---|---|---|
| T-a1 | Entry point | `/stats` opens the Settings dialog with `defaultTab` "Stats"; `/usage` opens the same dialog on "Usage" | EXTRACTED | BIN 225,928,898 (command chunk `call`), 225,905,268 (`nfe`) |
| T-a2 | Outer dialog | Title "Settings", theme key `permission`, tabs in order Status, Config, Usage, Stats | EXTRACTED | BIN 225,905,268 to 225,908,049 |
| T-a3 | Outer header as drawn | `  Settings  Status   Config   Usage   Stats` under a full-width `─` rule | MEASURED | CAP lines 12 to 13 |
| T-a4 | Initial focus | Outer header focused on open; footer then reads `↓ stats`; Down moves focus into the stats body | EXTRACTED + MEASURED | BIN 225,887,759; CAP first run screen |
| T-a5 | Inner tabs | Overview, Models; tab strip theme key `claude`; selected tab drawn as ` Overview ` bold, foreground `inverseText`, background `claude` | EXTRACTED (titles, color) + MEASURED (style: dark SGR `1;38;5;16;48;5;174`, light `1;38;5;231;48;5;174`) | BIN 225,887,000 to 225,888,100; CAP `120-overview-all.ansi` line 15, `.light.ansi` line 15 |
| T-a6 | Overview order | heatmap (all-time, bottom margin 1), range selector, row 1, row 2, row 3, row 4, token breakdown line, fun fact (top margin 1) | EXTRACTED | BIN 225,889,271 (`ni`) |
| T-a7 | Overview rows | Row 1: Favorite model, Total tokens (bottom margin 1). Row 2: Sessions, Longest session. Row 3: Active days, Longest streak. Row 4: Most active day, Current streak | EXTRACTED + MEASURED | BIN 225,890,095 to 225,893,426; CAP lines 31 to 35 |
| T-a8 | Tile geometry | Each tile is a column 28 cells wide, two per row, 4 cells between, text cut with `…` at the column edge (never wrapped). The 28 is a flex basis: below 64 terminal columns both columns shrink per T-g3 | EXTRACTED + MEASURED (40 to 200 columns) | BIN 225,890,500 to 225,893,600; tmux captures 2026-10-14 (T-g3) |
| T-a9 | Body minimum height | max(8, min(terminal rows minus 4, 31)) rows | EXTRACTED | BIN 225,883,629 (`Zn`) |
| T-a10 | Footer | 2-cell left padding, dim: `↑ tabs · r to cycle dates · ctrl+s to copy`, plus ` · copying…`, ` · copied!` or ` · copy failed` for 2 s after ctrl+s | EXTRACTED + MEASURED | BIN 225,887,774, 225,902,926; CAP line 40 |
| T-a11 | Models order | "Tokens per Day" (bold), chart, x-axis labels (subtle), legend, range selector, two model columns (36 cells wide, 4 apart; below 80 terminal columns both shrink per T-g3), scroll hint | EXTRACTED + MEASURED | BIN 225,897,597 (`ii`); CAP models lines 18 to 40; tmux captures 2026-10-14 (T-g3) |
| T-a12 | Models list window | 4 models visible (first column gets ceil(n/2) of the 4); up/down scroll by 2; scroll hint only when more than 4 models | EXTRACTED + MEASURED | BIN 225,897,597; CAP models line 40 |
| T-a13 | Model block | Bullet then bold display name then subtle `(pct%)`; next line subtle `  In: X · Out: Y`; next line subtle `  Cache: X read · Y write` | EXTRACTED + MEASURED | BIN 225,900,618 (`Vo`), 225,889,152 (`oi`); CAP models lines 33 to 38 |
| T-a14 | Bullet glyph | `●` | MEASURED | CAP models line 29 and 33 |
| T-a15 | Borders | No border around stats content; the dialog's top rule only | MEASURED | CAP line 12 |

## T-b Heatmap

| Id | Detail | Value | Tag | Source |
|---|---|---|---|---|
| T-b1 | Data | ALL-TIME daily activity, whatever range is selected | EXTRACTED | BIN 225,889,271 (`ni` passes `allTimeStats.dailyActivity`) |
| T-b2 | Value per day | that day's `messageCount` | EXTRACTED | BIN 225,860,511 (`vd`), 225,860,727 (`Fn`) |
| T-b3 | Weeks shown | min(52, max(10, terminal columns minus 4)); 52 at any width of 56 or more | EXTRACTED + MEASURED (52 at 80, 120, 200) | BIN 225,860,727; CAP `80/120/200-overview-all.txt` |
| T-b4 | Week start, grid | Columns are weeks, rows are Sunday (top) to Saturday; last column is the current week | EXTRACTED | BIN 225,860,727 |
| T-b5 | Today | local midnight today; days after today render as one space | EXTRACTED | BIN 225,860,727 |
| T-b6 | Cell date key | LOCAL calendar date of the cell, looked up in a map keyed by UTC dates (DATA_SPEC D-1): a late-evening Chicago day's messages land on the next cell | EXTRACTED | BIN 225,861,854 (`xd`) vs 225,868,958 (`Ht`) |
| T-b7 | Levels | 5 levels. Level 0 when the count is 0. Otherwise, with p25/p50/p75 taken from the ascending list of non-zero day counts at index floor(n*0.25), floor(n*0.5), floor(n*0.75): count >= p75 is 4, >= p50 is 3, >= p25 is 2, else 1 | EXTRACTED | BIN 225,860,511 (`vd`), 225,861,993 (`Md`) |
| T-b8 | Characters | 0 `·` (U+00B7), 1 `░`, 2 `▒`, 3 `▓`, 4 `█` | EXTRACTED + MEASURED | BIN 225,862,129 (`Rd`); CAP lines 19 to 25 |
| T-b9 | Cell colors | levels 1 to 4 literal hex `#da7756` (tmux stores 256-color 174); level 0 gray (SGR 90) | EXTRACTED + MEASURED | BIN 225,862,129; CAP `.ansi` line 20 |
| T-b10 | Month labels | A month is listed when its first week column's Sunday cell starts a new month; the line is 4 spaces then each 3-letter name padded to floor(weeks / number of listed months); labels are evenly spaced, not aligned to their weeks | EXTRACTED + MEASURED | BIN 225,860,727; CAP line 18 |
| T-b11 | Weekday labels | Mon, Wed, Fri on rows 1, 3, 5 (padded to 3), other rows 3 spaces; then one space, then the cells with no separator | EXTRACTED + MEASURED | BIN 225,860,727; CAP lines 19 to 25 |
| T-b12 | Legend | blank line, then 4 spaces + `Less ` + the four level glyphs separated by spaces (colored) + ` More` (uncolored) | EXTRACTED + MEASURED | BIN 225,861,756; CAP line 27 |
| T-b13 | Today marker | none | EXTRACTED | BIN 225,860,727 |
| T-b14 | Indent | everything in the stats body sits 2 cells in from the dialog edge | MEASURED | CAP lines 18 to 40 |

## T-c Colors (theme key, then RGB per theme)

| Id | Element | Key | dark | light | Tag | Source |
|---|---|---|---|---|---|---|
| T-c1 | Values (counts, tokens, durations, dates, names) | `claude` | rgb(215,119,87) | rgb(215,119,87) | EXTRACTED | BIN 190,253,349 / 190,243,755 |
| T-c2 | Favorite model, both streak counts | `claude` + bold | same | same | EXTRACTED | BIN 225,890,095, 225,892,575, 225,893,426 |
| T-c3 | `/7` `/30` `/N` after Active days, breakdown line, model In/Out/Cache lines, chart x labels, scroll hint | `subtle` | rgb(80,80,80) | rgb(175,175,175) | EXTRACTED + MEASURED (SGR 239 dark, 248 light) | BIN 225,892,183, 225,889,271; CAP `.ansi` lines 34, 36 |
| T-c4 | Fun fact | `suggestion` | rgb(177,185,249) | rgb(87,105,247) | EXTRACTED + MEASURED (153 / 105) | CAP `.ansi` line 38 |
| T-c5 | Selected range label | bold `claude` | as T-c1 | as T-c1 | EXTRACTED + MEASURED | BIN 225,888,188 (`zo`); CAP line 29 |
| T-c6 | Other range labels and separators, footer | dim (drawn as SGR 246 dark, 241 light) | | | EXTRACTED + MEASURED | BIN 225,888,188; CAP lines 29, 40 |
| T-c7 | Empty state text | `warning` | rgb(255,193,7) | rgb(150,108,30) | EXTRACTED | BIN 225,886,452 |
| T-c8 | Error text | `error` | rgb(255,107,128) | rgb(171,43,63) | EXTRACTED | BIN 225,886,145 |
| T-c9 | Models chart series 1, 2, 3 and legend bullets | `suggestion`, `success`, `warning` of the configured theme | dark success rgb(78,186,101) | light success rgb(44,122,57) | EXTRACTED | BIN 225,901,707 (`ai`) |
| T-c10 | Other themes | dark-daltonized, light-daltonized, dark-ansi, light-ansi tables exist with their own values for every key above | | | EXTRACTED | BIN 190,255,823, 190,250,876, 190,258,371 |

## T-d Copy (VERBATIM where quoted)

| Id | String | Tag | Source |
|---|---|---|---|
| T-d1 | `Favorite model:` + space; `Total tokens:` + space; `Sessions:` + space; `Longest session:` + space; `Active days: ` (trailing space, value, then subtle `/` + denominator); `Longest streak:` + space + N + space + `day` or `days`; `Most active day:` + space; `Current streak:` + space + N + space + `day`/`days` (`day` only when N is 1) | EXTRACTED + MEASURED | BIN 225,890,095 to 225,893,426; CAP 31 to 35 |
| T-d2 | `Input X · Output Y · Cache read Z · Cache write W` (only when total tokens > 0) | EXTRACTED + MEASURED | BIN 225,888,818 (`ei`); CAP 36 |
| T-d3 | Range labels `All time`, `Last 7 days`, `Last 30 days`, joined by ` · ` | EXTRACTED + MEASURED | BIN 225,883,106; CAP 29 |
| T-d4 | `No stats available yet. Start using Claude Code!` | EXTRACTED | BIN 225,886,452 |
| T-d5 | `Failed to load stats: ` + message | EXTRACTED | BIN 225,886,145 |
| T-d6 | ` Loading your Claude Code stats…` (outer, with spinner) and ` Loading stats…` (inner, with spinner) | EXTRACTED | BIN 225,884,518, 225,886,726 |
| T-d7 | `Tokens per Day`; `No model usage data available`; `  In: ` / ` · Out: `; `  Cache: X read · Y write`; ` of`, ` models`, `(↑/↓ to scroll)` | EXTRACTED + MEASURED | BIN 225,898,623, 225,898,260, 225,901,328, 225,889,152; CAP models 18, 34, 35, 40 |
| T-d8 | Fun fact templates: `Your input and output are ~{floor(x)}x the tokens in {book}` (x >= 2), `Your input and output are about as many tokens as {book}` (1 <= x < 2), `Your longest session is ~{floor(y)}x longer than {activity}` (y >= 2). The `x` is ASCII. The phrase "more tokens than" does NOT exist in this build's terminal renderer; it is the desktop template (D-d6) | EXTRACTED | BIN 225,896,992 (`si`) |
| T-d9 | Book table (24, tokens): The Little Prince 22,000; The Old Man and the Sea 35,000; A Christmas Carol 37,000; Animal Farm 39,000; Fahrenheit 451 60,000; The Great Gatsby 62,000; Slaughterhouse-Five 64,000; Brave New World 83,000; The Catcher in the Rye 95,000; Harry Potter and the Philosopher's Stone 103,000; The Hobbit 123,000; 1984 123,000; To Kill a Mockingbird 130,000; Pride and Prejudice 156,000; Dune 244,000; Moby-Dick 268,000; Crime and Punishment 274,000; A Game of Thrones 381,000; Anna Karenina 468,000; Don Quixote 520,000; The Lord of the Rings 576,000; The Count of Monte Cristo 603,000; Les Misérables 689,000; War and Peace 730,000 | EXTRACTED | BIN 225,895,597 (`Cm`) |
| T-d10 | Duration table (10, minutes): a TED talk 18; an episode of The Office 22; listening to Abbey Road 47; a yoga class 60; a World Cup soccer match 90; a half marathon (average time) 120; the movie Inception 148; watching Titanic 195; a transatlantic flight 420; a full night of sleep 480 | EXTRACTED | BIN 225,896,571 (`wm`) |
| T-d11 | Fun fact pick rule: token base is input + output only (not cache). Every book with base >= its tokens adds a candidate; every activity with longest-session minutes / its minutes >= 2 adds one; one candidate is picked uniformly at random each time the Overview recomputes (every open and every range change). Empty string when none | EXTRACTED + MEASURED (different picks across CAP runs) | BIN 225,896,992; CAP `120-overview-all.txt` line 38 vs `proof` run |
| T-d12 | ctrl+s copy text (not drawn on screen): 56-column heatmap, then rows `Favorite model`/`Total tokens`, `Sessions`/`Longest session` (`N/A` when none), `Current streak`/`Longest streak`, `Active days` (`N/totalDays`)/`Peak hour` (`H:00-H+1:00` or `N/A`), breakdown, fun fact, `Stats from the last N days`, then `/stats` right-aligned at column 70 (Overview) or 80 (Models). Copied as a PNG image to the clipboard | EXTRACTED | BIN 225,903,066 (`Vm`), 225,903,363 (`Hm`), 225,904,454 (`zm`) |
| T-d13 | Dismiss notice written to the transcript: `Stats dialog dismissed` (system display) | EXTRACTED + MEASURED (CAP capture-session transcript, 2 system records) | BIN 225,883,979 |

## T-e Number formatting

| Id | Detail | Value | Tag | Source |
|---|---|---|---|---|
| T-e1 | Counts and tokens (`Fs`) | n >= 1000: Intl compact en-US, exactly 1 fraction digit, lowercased (`34.2b`, `853.1m`, `14.4m`, `7.0k`, `1.2k`); n < 1000: compact with 0 to 1 fraction digits (`752`) | EXTRACTED + MEASURED | BIN 186,920,648; CAP 31, 33, 36 |
| T-e2 | Sessions use `Fs` too | 1000 sessions would draw `1.0k` | EXTRACTED | BIN 225,891,316 |
| T-e3 | Durations (`rn`) | under 60 s: `Ns` (`0s` for 0); else days `Xd Yh Zm`, hours `Xh Ym Zs`, minutes `Xm Ys`, seconds `Xs`; seconds rounded, carrying 60 into the next unit | EXTRACTED + MEASURED (`71d 12h 12m`, `1d 4h 56m`) | BIN 186,919,416; CAP 33 |
| T-e4 | Dates (`Js`) | local `toLocaleDateString("en-US", {month:"short", day:"numeric"})` of `<key>T00:00:00` (`Aug 25`) | EXTRACTED + MEASURED | BIN 225,883,000; CAP 35 |
| T-e5 | Model share | (model tokens / all tokens * 100).toFixed(1) + `%`; `0.0` when total is 0 | EXTRACTED + MEASURED | BIN 225,889,084; CAP models 33 |
| T-e6 | Chart y-axis | >= 999,950,000: `/1e9` 1 decimal + `B`; >= 1e6: 1 decimal + `M`; >= 1000: 0 decimals + `k`; else integer; padded to 6 | EXTRACTED + MEASURED (`1.7B`, `864.6M`) | BIN 225,901,707; CAP models 19 to 27 |
| T-e7 | Active days | `{activeDays}/{denominator}`: denominator 7, 30, or for All the total-days span (DATA_SPEC D-12) | EXTRACTED + MEASURED (`65/107`, `3/7`, `15/30`) | BIN 225,889,271; CAP 34 |

## T-f Ranges and keys

| Id | Detail | Value | Tag | Source |
|---|---|---|---|---|
| T-f1 | Range cycle | `r` (without ctrl or meta) cycles All time, Last 7 days, Last 30 days, All time | EXTRACTED + MEASURED (CAP run order) | BIN 225,883,170, 225,883,192, 225,884,857 |
| T-f2 | Range state | shared by Overview and Models; non-All ranges load lazily with a spinner beside the labels | EXTRACTED | BIN 225,884,857, 225,888,188 |
| T-f3 | Window edges | DATA_SPEC D-10 and D-11 (7 calendar days including today, UTC date keys) | EXTRACTED | BIN 225,880,471 |
| T-f4 | Up | in the stats body: focus the outer header (footer turns to `↓ stats`); in Models: scroll up first, header when at the top | EXTRACTED | BIN 225,884,857, 225,897,597 |
| T-f5 | Tab | switches Overview and Models | MEASURED | CAP run script (Tab produced each models capture) |
| T-f6 | Left/Right with the outer header focused | switch the outer Settings tab (Status, Config, Usage, Stats) | MEASURED | CAP probe (Right from Stats showed Status) |
| T-f7 | ctrl+s | copy (T-d12) | EXTRACTED | BIN 225,884,857 |
| T-f8 | Esc | closes the dialog | EXTRACTED | BIN 225,883,629 |

## T-g Responsive rules

| Id | Detail | Value | Tag | Source |
|---|---|---|---|---|
| T-g1 | Heatmap | weeks per T-b3; at 80, 120 and 200 columns the Overview is identical apart from the dialog rule's length | EXTRACTED + MEASURED | CAP 80/120/200 |
| T-g2 | Models chart width | data points = min(52, max(20, columns minus 7)); with fewer days than that, each day repeats floor(points / days) times; x-axis shows min(4, max(2, floor(points / 8))) labels | EXTRACTED | BIN 225,901,707, 225,902,573 |
| T-g3 | Narrow widths | The stats body is the terminal width W minus 4 (2 cells in on each side). Two columns of basis B (tiles 28, model columns 36) 4 apart keep B while 2B + 4 <= W - 4; below that both shrink as equal flex items: left = ceil((W - 8) / 2), right = W - 8 - left. So tiles shrink below 64 columns, model columns below 80. Measured right-column start (cells from the left edge, indent included): tiles 40:22, 46:25, 50:27, 54:29, 56:30, 58:31, 60:32, 61:33, 62:33, 64:34, 70+:34; models 60:32, 61:33, 62:33, 64:34, 70:37, 120:42. Inside a column: tile text, the model `In:` and `Cache:` lines are cut with `…`; the model name and share wrap beside a 2-cell bullet. The breakdown line (T-d2) is cut with `…` at W - 4. The fun fact, footer and heatmap rows wrap at W - 4 | MEASURED (logged-out frozen-clone captures at 40, 46, 50, 54, 56, 58, 60, 61, 62, 64, 70, 80, 120, 200 columns, 2026-10-14) | BIN 225,890,500; tmux `capture-pane -e` |

## T-h States

| Id | State | Drawn | Tag | Source |
|---|---|---|---|---|
| T-h1 | Loading (first open) | spinner + ` Loading your Claude Code stats…` | EXTRACTED | BIN 225,884,518 |
| T-h2 | Loading (inside) | spinner + ` Loading stats…` | EXTRACTED | BIN 225,886,726 |
| T-h3 | Empty | All-time sessions = 0: `No stats available yet. Start using Claude Code!` in `warning` | EXTRACTED | BIN 225,883,254, 225,886,452 |
| T-h4 | Error | `Failed to load stats: <message>` in `error` | EXTRACTED | BIN 225,886,145 |
| T-h5 | Policy denied | the org policy `allow_stats_transcript_scan` reason, dim, wrapped | EXTRACTED | BIN 207,606,583 |
| T-h6 | Models empty | `No model usage data available` in `subtle` | EXTRACTED | BIN 225,898,260 |

---

# DESKTOP (Claude desktop app 2.37337.1, web bundle of 2026-10-13)

The desktop card can change with any web deploy, with no app update. Every DESKTOP row is pinned
to WEB (2026-10-13). Re-check with the drift script before trusting a row on a later date.

## D-a Layout and tile set

| Id | Detail | Value | Tag | Source |
|---|---|---|---|---|
| D-a1 | Where it shows | (1) the `/stats` command's card in a session transcript (surface `outline`), (2) the home screen action center, only while it is clear (D-a10), surface `fill` | EXTRACTED | WEB 88,170 (`Uu` surface default `outline`); WEB-HOME `surface:"fill"` |
| D-a2 | Card box | vertical stack, 20 px gap, 12 px padding with 8 px top padding, large rounded corners, max width 480 px; background `bg-alpha-1` (fill) or an outline style (outline) | EXTRACTED + MEASURED (card fill rgb(33,33,33) on page rgb(21,21,21); 12 CSS px padding) | WEB ~87,900 (`Hu`); SHOT overview x=30..54 |
| D-a3 | Header row | segmented control Overview/Models, flexible spacer, segmented control All/30d/7d; small gap; the selected segment has a filled highlight | EXTRACTED + MEASURED | WEB `Gu`, `Zu`, `td`; SHOT overview y=62..101 |
| D-a4 | Tile set (Overview) | exactly 6 tiles in a 3-column grid, 4 px gap, in this order: Sessions, Messages, Total tokens, Active days, Peak hour, Favorite model. No streak tile in any state of this bundle | EXTRACTED + MEASURED | WEB `nd` (grid-cols-3 gap-1); SHOT overview y=142..325 |
| D-a5 | Tile box | label over value, 2 px gap, small padding, 5 px corner radius, `bg-alpha-2` background; tile 149.5 x 44 CSS px at this card width | EXTRACTED + MEASURED (rgb(55,55,55); x=54..352, y=142..229 device) | WEB `ad`; SHOT overview |
| D-a6 | Tile text | label: footnote size, muted, truncated; value: body semibold, primary, tabular digits, truncated; Favorite model value uses footnote size | EXTRACTED | WEB `ad` |
| D-a7 | Overview order | tile grid, heatmap, books line | EXTRACTED | WEB `nd` |
| D-a8 | Models order | stacked bar chart (160 px tall), then model rows | EXTRACTED | WEB `md`, `hd` |
| D-a9 | Streak history | Bundles up to 2026-09-15 drew 8 tiles in a 4-column grid including `Current streak` and `Longest streak` (value `{n}d`); from 2026-09-16 the streak tiles are gone. The worker still computes streaks (D-data) | EXTRACTED | WEB-OLD |
| D-a10 | Home screen rule | the action center shows the card only when it has 0 attention sessions, 0 in-flight projects and 0 active pull requests; the header then reads `What’s up next?` (or `What’s up next, {name}?`) instead of `Welcome back` | EXTRACTED | WEB-HOME `mz`, `yz` |

## D-b Heatmap

| Id | Detail | Value | Tag | Source |
|---|---|---|---|---|
| D-b1 | Data | all-time `dailyActivity` from the desktop worker (local-date keys), whatever pill is selected | EXTRACTED | WEB `nd` passes `t.dailyActivity` |
| D-b2 | Span | 182 days = 26 week columns; the last column is the current week; columns run Sunday (top) to Saturday | EXTRACTED + MEASURED (26 columns, last column has 4 cells on Wed Oct 14) | WEB `od`; SHOT overview y=338..578 |
| D-b3 | Value and scale | messageCount; intensity t = count / max count in the window; t = 0 draws the empty cell | EXTRACTED | WEB `od` |
| D-b4 | Colors | non-empty: `hsl(217 70% L%)` with L = 80 minus ceil(4t) * 8, so 72, 64, 56 or 48; empty: `bg-alpha-2`; future days: no fill | EXTRACTED + MEASURED (screenshot pixels (142,171,229), (110,147,222), (79,123,215), (56,101,201): within about 8 units of the hsl values after display color management) | WEB `Fu`, `od`; SHOT overview |
| D-b5 | Cells | square, slightly rounded, 3 px gap, columns share the width equally | EXTRACTED + MEASURED (29 to 30 device px cells, 6 device px gaps) | WEB `od`; SHOT overview y=355 |
| D-b6 | Tooltip | after the first pointer enter: `{Mon D} — {count}` | EXTRACTED, VERBATIM (em dash) | WEB `od`, `Bu` |
| D-b7 | Labels and legend | none (no month, weekday or legend text) | EXTRACTED + MEASURED | WEB `od`; SHOT overview |

## D-c Colors

| Id | Element | Value | Tag | Source |
|---|---|---|---|---|
| D-c1 | Card, tiles, empty cells | design tokens `bg-alpha-1`, `bg-alpha-2` (dark measured rgb(33,33,33), rgb(55,55,55)) | EXTRACTED + MEASURED (dark only) | WEB; SHOT |
| D-c2 | Text | `text-primary` (dark measured rgb(240,239,236)), `text-muted` | EXTRACTED + MEASURED (dark only) | WEB; SHOT overview x=68 y=79 |
| D-c3 | Heatmap | D-b4 | EXTRACTED | WEB |
| D-c4 | Models series i (0-based, by token rank) | `hsl(217 70% min(88, 58 + 7i)%)` | EXTRACTED | WEB `Iu` |
| D-c5 | Light mode | token values in light mode | UNKNOWN: no light screenshot; close with a light-mode screenshot (FEASIBILITY gap list) | |

## D-d Copy

| Id | String | Tag | Source |
|---|---|---|---|
| D-d1 | Tabs `Overview`, `Models`; pills `All`, `30d`, `7d`; accessible labels `Stats view`, `Date range` | EXTRACTED + MEASURED | WEB `Gu`; SHOT |
| D-d2 | Tile labels `Sessions`, `Messages`, `Total tokens`, `Active days`, `Peak hour`, `Favorite model` | EXTRACTED + MEASURED | WEB `nd`; SHOT |
| D-d3 | Missing favorite model or peak hour: `—` | EXTRACTED, VERBATIM (em dash U+2014) | WEB `nd` |
| D-d4 | `Couldn’t load usage stats` (U+2019) + a retry control | EXTRACTED, VERBATIM | WEB `ed` |
| D-d5 | Book table (10): The Little Prince 22,000; Animal Farm 39,000; The Great Gatsby 62,000; Harry Potter and the Philosopher's Stone 103,000; The Hobbit 123,000; Pride and Prejudice 156,000; Dune 244,000; Moby-Dick 268,000; The Lord of the Rings 576,000; War and Peace 730,000 | EXTRACTED | WEB `rd` |
| D-d6 | Books line: `You’ve used ~{times}× more tokens than {book}.` when times >= 2, else `You’ve used about as many tokens as {book}.`; times = floor(ranged total tokens / book tokens), en-US grouped (`275,338`); book picked at random once per mount among books with total >= tokens; no line when none qualify | EXTRACTED + MEASURED, VERBATIM (U+2019, U+00D7) | WEB `id`; SHOT overview y=616 |
| D-d7 | Models rows: `{in} in · {out} out`; `No model usage in this range`; `Show {count} more`; `Show less`; chart label `Daily tokens by model`; chart tooltip `{model}: {tokens}` under the bold date | EXTRACTED + MEASURED | WEB `md`, `hd`, `_d`; SHOT models |
| D-d8 | Heatmap label `Daily activity heatmap` (accessible) | EXTRACTED | WEB `od` |

## D-e Number formatting

| Id | Detail | Value | Tag | Source |
|---|---|---|---|---|
| D-e1 | Sessions, Messages, book multiple | Intl number format of the UI locale (`744`, `207,070`, `275,338`) | EXTRACTED + MEASURED | WEB `nd`; SHOT |
| D-e2 | Tokens (`NF`) | >= 1e9: 1 decimal + `B`; >= 1e6: 1 decimal + `M` (rolls to `B` at 1000M); >= 1e3: 1 decimal + `k` (rolls to `M`); a trailing `.0` is dropped (`21M`, `1B`); else plain integer. Uppercase B and M, lowercase k | EXTRACTED + MEASURED (`33.9B`, `78.8M`, `718.1k`, `21M`) | WEB-FMT shared-8 370,778; SHOT |
| D-e3 | Active days | plain integer | EXTRACTED | WEB `nd` |
| D-e4 | Peak hour | locale time with hour only (`3 PM`); if the locale prints digits only, hour and minutes | EXTRACTED + MEASURED | WEB-FMT c5220dfc1 83,029; SHOT |
| D-e5 | Model share | (tokens / range total * 100).toFixed(1) + `%` | EXTRACTED + MEASURED (`55.8%`) | WEB `md`; SHOT models |
| D-e6 | Chart y ticks | nice steps of 1, 2, 5, 10, 20 or 50 times a power of ten, at most 6 steps, preferring 4; labels in `NF` | EXTRACTED + MEASURED (`0` to `2.5B`) | WEB `fd`; SHOT models |
| D-e7 | Chart x labels and tooltip dates | `Mon D` in UTC formatting of the date key; every u-th day where u keeps labels from overlapping | EXTRACTED + MEASURED | WEB `hd`, `Bu`; SHOT models |

## D-f Ranges and controls

| Id | Detail | Value | Tag | Source |
|---|---|---|---|---|
| D-f1 | Pills | All, 30d, 7d; default All; tabs default Overview; both reset on each mount | EXTRACTED | WEB `td` |
| D-f2 | Range math | computed in the card from the worker's all-time payload: keep days whose local date key >= today minus (N minus 1) days (N = 30 or 7); All keeps everything | EXTRACTED | WEB `Pu`, `zu`, `Vu` |
| D-f3 | Ranged values | Sessions, Messages, Total tokens, Active days, Favorite model, model rows, chart, books line | EXTRACTED | WEB `Vu`, `nd` |
| D-f4 | Unranged values | Peak hour and the heatmap always use the all-time payload | EXTRACTED | WEB `nd` |
| D-f5 | Model rows | models under 0.05% of the range total are dropped; 6 shown, then `Show {count} more` | EXTRACTED + MEASURED (8 rows plus `Show less` in SHOT models) | WEB `Vu`, `md` |
| D-f6 | Keys | none beyond standard focus and click | EXTRACTED | WEB |

## D-g Responsive rules

| Id | Detail | Value | Tag | Source |
|---|---|---|---|---|
| D-g1 | Width | card is at most 480 CSS px wide; tiles and heatmap columns flex to the card width | EXTRACTED | WEB `Hu`, `od` |
| D-g2 | Chart labels | label count adapts to measured chart width | EXTRACTED | WEB `gd` |

## D-h States

| Id | State | Drawn | Tag | Source |
|---|---|---|---|---|
| D-h1 | Loading | header controls disabled at 50% opacity, 6 skeleton tiles (44 px), a 120 px skeleton block, a 12 x 240 px skeleton line | EXTRACTED | WEB `$u` |
| D-h2 | Error | `Couldn’t load usage stats` + retry | EXTRACTED, VERBATIM | WEB `ed` |
| D-h3 | Empty (no sessions) | no dedicated empty state: zeros, `—`, an all-empty heatmap, no books line | EXTRACTED, VERBATIM (em dash) (code has no empty branch); appearance UNKNOWN | WEB `td`, `nd` |
