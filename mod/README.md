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

In a terminal, click inside the pane once to give it the keys; then `r` cycles All time, Last 7
days and Last 30 days, Tab switches Overview and Models, and up/down scroll the model list, as in
`/stats`. Esc returns the keys to the prompt.

## Options (`/config`, or `pluginConfigs` in settings.json)

| Field | Default | Meaning |
|---|---|---|
| `repoPath` | `/Users/khaleal/claude-wrapped` | the claude-wrapped checkout (extract.mjs, reference/, out/) |
| `nodePath` | `/Users/khaleal/.nvm/versions/node/v24.13.1/bin/node` | the node that runs extract.mjs |
| `extraArgs` | empty | extra extractor flags, for frozen-snapshot checks only (`--projects`, `--now`, `--exclude-session`) |

## What is identical and what is not

Identical, checked cell by cell in tmux against the built-in `/stats` at 80, 120 and 200 columns,
dark and light, every tab and range (36 screens, 0 differences): the inner tab row, heatmap
characters, colors and labels, every tile, number format, range line, Models chart, model blocks,
scroll hint and footer.

Approved differences (reference/FEASIBILITY.md):

- The pane's own frame replaces the Settings dialog, so the Status, Config and Usage tabs above
  `/stats` are not drawn, and the pane body is 4 columns narrower than the terminal: a line longer
  than that wraps 2 cells earlier than `/stats` would wrap it.
- The heatmap's level-0 dot is 256-color index 8, the same palette slot as `/stats`'s SGR 90.
- The fun-fact line is picked from the same candidates, but not by the same random draw.
- Keys reach the pane after one click; ctrl+s (copy as an image) is not available to plugins.
- The loading spinner is a static glyph.
- Desktop: the card is an SVG image in a pane (system font, native tooltips) with native buttons
  for the tab and range pills; it uses the dark palette measured from screenshots (light-mode
  colors were not measured yet).

## Re-install checklist

After any change to this folder:

1. `cd ~/claude-wrapped && npm test` (extractor) and `claude plugin validate mod && tsc -p mod && claude plugin test mod`.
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
