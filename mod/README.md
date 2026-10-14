# activity-panel

Claude Code's `/stats`, always one command away: a panel that draws the same dashboard `/stats`
draws on each surface, plus a PLUS tab with what `/stats` cannot show (real active hours from the
global timeline, concurrent lanes, cost as a range, per-project and per-day detail), and an
optional one-line band above the prompt.

Every number comes from `out/activity.json`, written by the repository's `extract.mjs` in live
mode and checked against `reference/activity.v1.schema.json` before anything draws. The mod never
reads transcripts itself and never computes a metric.

The name is `activity-panel` because plugin names starting with `claude-` are reserved.

## Install (terminal, at user scope)

```
claude plugin marketplace add ~/claude-wrapped/mod
claude plugin install activity-panel@wrapped-mods --scope user
```

Then run `/reload-plugins` in any open session. `claude plugin list` should show the plugin
`Read from: /Users/khaleal/claude-wrapped/mod`: an edit to this folder reaches a session through
`/reload-plugins`, with no reinstall.

Desktop app: a plugin installed at user scope from a terminal also loads in the desktop app's
Code sessions. To check it there, click **+** next to the prompt box, then **Plugins**, and look for
`activity-panel`.

## Use

| Command | What it does |
|---|---|
| `/activity` | opens the Activity pane (identical to `/stats`) and the Activity PLUS pane |
| `/activity 7d models` | same, starting on that range and tab (`all`, `7d`, `30d`; `overview`, `models`) |
| `/activity plus` | opens with the PLUS pane in front |
| `/activity refresh` | re-runs the extractor now (it also runs at session start and every 60 s) |
| `/activity band on` / `/activity band off` | the one-line band above the prompt (off by default, remembered) |
| `/activity auto on` / `/activity auto off` | open the panel by itself at session start (on by default, remembered) |

Each `/activity` starts on Overview and All time unless it names a range or tab.

In a terminal, click inside the pane once to give it the keys; then `r` cycles All time, Last 7
days and Last 30 days, Tab switches Overview and Models, up/down scroll the model list, and
ctrl+s copies the screen as text, as in `/stats`. Esc returns the keys to the prompt.

## Opening by itself

With `auto` on (the default), the Activity pane opens once per session, with Activity PLUS as a
second tab behind it, and never takes the keyboard from the prompt:

- Desktop app: when the app attaches to the session. The app runs its Code sessions over the SDK
  (no terminal), so this is the `session.attach` of the `desktop` surface, not `session.start`.
- Terminal: only in the fullscreen layout, where the pane docks beside the transcript as a
  sidebar. On the main screen (tmux by default, `CLAUDE_CODE_NO_FLICKER=0`) it would sit inline
  over the prompt, so it stays closed; `/activity` still opens it. The engine also keeps an unasked
  pane undrawn below 144 columns (110 once you have opened it yourself).
- Never in `claude -p` or an SDK run with no surface attached, and never for a subagent (it runs
  inside the session and starts nothing of its own).

## Several sessions at once

Every open session refreshes every 60 s. The extractor takes a lock beside its output
(`out/activity.json.lock`, owner pid and start time): a refresh that finds it held waits for the
owner and reuses what it wrote, so sessions that refresh together cost one scan. A lock whose
process is gone, or older than 5 minutes, is taken over. Both files are written to a temp file and
renamed into place. A refresh that fails, or cannot get the lock within 100 s, keeps the last good
payload on screen, marked stale with the reason.

## Options (`/config`, or `pluginConfigs` in settings.json)

| Field | Default | Meaning |
|---|---|---|
| `repoPath` | `/Users/khaleal/claude-wrapped` | the claude-wrapped checkout (extract.mjs, reference/, out/) |
| `nodePath` | `/Users/khaleal/.nvm/versions/node/v24.13.1/bin/node` | the node that runs extract.mjs |
| `extraArgs` | empty | extra extractor flags, for frozen-snapshot checks only (`--projects`, `--now`, `--exclude-session`) |

## What is identical and what is not

Identical, checked cell by cell (character and SGR style) in tmux against the built-in `/stats`
from one frozen transcript copy: at 60, 80, 120 and 200 columns, dark, every tab and range
(24 screens, 0 differences, 2026-10-14), and at 120 light (the audit's run): the inner tab row,
heatmap characters, colors and labels, every tile, number format, range line, Models chart, model
blocks, scroll hint and footer. Below 80 columns the tile and model columns narrow and cut with
`…` exactly as `/stats` does (REFERENCE_SPEC T-g3, measured from 40 to 200 columns).

Approved differences (reference/FEASIBILITY.md):

- The pane's own frame replaces the Settings dialog, so the Status, Config and Usage tabs above
  `/stats` are not drawn. Inline, the pane body and the `/stats` body are both the terminal width
  minus 4, so lines wrap at the same cell; docked beside a fullscreen transcript the pane is
  narrower than the terminal and long lines wrap earlier there.
- The heatmap's level-0 dot is 256-color index 8, the same palette slot as `/stats`'s SGR 90.
- The fun-fact line is picked from the same candidates, but not by the same random draw.
- Keys reach the pane after one click; ctrl+s copies the screen as text (T-d12's content), since no
  plugin API puts an image on the clipboard.
- The loading spinner is a static glyph.
- Desktop: the card is an SVG image in a pane (system font, native tooltips) with native buttons
  for the tab and range pills; it uses the dark palette measured from screenshots (light-mode
  colors were not measured yet).

## Re-install checklist

After any change to this folder:

1. `cd ~/claude-wrapped && npm test` (extractor) and
   `claude plugin validate mod && node mod/scripts/typecheck.mjs && claude plugin test mod`.

   Type checking needs the engine's types in `mod/.claude-plugin/types/`. The engine writes them
   when an interactive session loads this folder; they are generated per build and ignored by git,
   so a fresh clone has none. `node mod/scripts/typecheck.mjs` runs `tsc -p mod` when they are
   there, and otherwise exits 1 saying so: open one session with the plugin loaded
   (`claude --plugin-dir ~/claude-wrapped/mod`, or any session where the installed plugin is read
   from this folder), quit it, and run it again. It never reports a pass it did not check.

   `npm test` runs on a fresh clone too: the tests that need this machine's real data (the parity
   snapshots, `out/`) are skipped with the missing path printed, and the same checks run on
   synthetic transcripts built in a temp folder.
2. `/reload-plugins` in each open session.

After the desktop app updates Claude Code (its bundled build path changes on every update):

1. Find the build the desktop app runs:
   `ls -d "$HOME/Library/Application Support/Claude/claude-code"/*/*/claude.app/Contents/MacOS/claude | sort -V | tail -1`
   and `"<that path>" --version`.
2. Align the terminal's `claude` to the same version, under the same node:
   `source ~/.nvm/nvm.sh && nvm use 24.13.1 && npm install -g @anthropic-ai/claude-code@<version>`.
   Switching nvm versions changes which `claude` runs.
3. If the version changed, re-run Stage R's checks on the new build (the `/stats` source can move):
   compare `/stats` against `reference/REFERENCE_SPEC.md` (TERMINAL) and re-run the parity tests
   (`npm test`), then `claude plugin test mod`.
4. Run the desktop drift check below.
5. `/reload-plugins`.

## Desktop drift check (manual, never automatic)

```
node ~/claude-wrapped/mod/scripts/desktop-drift.mjs
```

The desktop card is web code the app downloads and caches; it can change with any deploy, with no
app update. The script finds the current card bundle in the app's cache by its label strings
(cache file names change with every deploy), reads only cached code entries (never API responses
or any credential store), checks the values `reference/REFERENCE_SPEC.md` extracted (tile set, no
streak tiles, pills, heatmap rule, books table, model-row cut) and the desktop data worker's
constants in `app.asar`, and prints what changed. A change means the DESKTOP spec rows it names
are stale.

## Tests

`claude plugin test mod` runs `tests/panel.test.ts` against the engine on the terminal and desktop
surfaces, end to end through the plugin's own refresh (the tests answer `process.run`, `fs.read`,
the store and the clock beneath it). `tests/contract.gen.ts` embeds the schema and fixture: after
changing either, run `node mod/scripts/gen-test-data.mjs`.
