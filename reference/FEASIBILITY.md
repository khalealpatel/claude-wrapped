# Feasibility (Stage R, 2026-10-14)

Against the plugin API of Claude Code 2.1.295: types file
`/private/tmp/claude-502/bundled-skills/2.1.295/ca0158f1b099c549ec8911014c553c75/plugin-authoring/types/claude-code.d.ts`
(21,453 lines; a verbatim excerpt of the declarations used here is saved, gitignored, at
`reference/raw/types-2.1.295-excerpt.d.ts`). Line numbers below are in that file. The 2.1.299
types the prompt author read are not on this Mac: differences from 2.1.299 are UNKNOWN.

## 1. Reuse (R2): can the mod use the engine's own /stats?

**No, not inside a panel.** Proof:

- `RenderElement` (L9370) is Box, Text, Button and the other table elements only. `Elements`
  (L3802) lists every tag a plugin can draw per surface: terminal Box, Text, Button, Input, Select,
  Link, Code, Markdown, Client, Raster, Image; desktop Box, Text, Button, Input, Select, Svg, Link,
  Code, Markdown, Client. No engine component is a drawable element.
- `RenderComponent` (L9360): AskUserQuestion, UserMessage, AssistantMessage, ToolUse, ToolResult,
  ToolGroup, ToolProgress, CommandOutput, Spinner, TurnDuration, InfoNotice, SessionMode,
  PromptHint, AbovePrompt, Pane. A hook can redraw these sites or pass `next(e)`; it cannot place
  one inside another. `CommandOutput` (L10035) is the row of a command's text output, and `/stats`
  prints no text (it opens a dialog).
- What IS possible: `$.command.run({ command: "stats" })` (L3076) runs `/stats` as if typed, so
  the engine's own dialog opens (terminal) or the desktop's own card is added to the transcript.
  It is identical by construction, but it is the built-in view, not a tab in the mod's panel.

Recommendation: the panel's IDENTICAL tab is a reimplementation from REFERENCE_SPEC, and the panel
also offers one control that runs the real `/stats` for side-by-side checking. No spec row is
covered by reuse.

## 2. Where a mod can appear

| Place | API | Terminal | Desktop |
|---|---|---|---|
| Panel | `$.ui.open({ id, title })` + `ui.render` on `Pane` (L10312) | inline above the prompt; docked beside the transcript in fullscreen from 110 columns (`placement` `inline` or `dock`) | drawn by the desktop where it has a slot for panes. Exact position: INFERRED, a panel attached to the session view; confirm by opening it in Stage M (L3) |
| Band above the prompt | `ui.render` on `AbovePrompt` (L10255) | yes, at most `maxRows` rows, `bodyColumns` wide | yes ("terminal and desktop surfaces only") |
| Command | `$.command.register` in `session.start`, answered by `command.run` | `/activity` | `/activity` |
| Home screen | none | n/a | **not a mod location.** The home screen is the desktop web app's own page and no `RenderComponent` maps to it. The built-in card returns there by itself whenever the action center is clear (REFERENCE_SPEC D-a10) |

## 3. Elements chosen

- Terminal IDENTICAL tab: a `Client` (L1499) inside the Pane. A Client's surface module draws Box
  and Text and receives raw keys through `surface.onKey` (`ClientKeyEvent`, key names include `tab`,
  `up`, `down` and typed characters; Escape never arrives). That gives `r`, Tab, up and down with
  no visible Button labels, so the drawn text can stay identical.
- Desktop IDENTICAL tab: `Svg` (L12272) for the rounded card, tiles, heatmap and chart
  (`isInteractive: true` for hover tooltips), `Button` for the two segmented controls. `BoxProps`
  (L901) has no corner radius, so Box cannot draw rounded cards. Svg markup is capped at 131,072
  characters and is drawn as an image or a script-less sandboxed frame.
- PLUS tab and band: plain Box/Text (terminal) and Box/Text/Svg (desktop).

## 4. Row map, TERMINAL

| Rows | Element | Verdict | What differs and why |
|---|---|---|---|
| T-a1, T-a2, T-a3, T-a4 (Settings dialog, outer Status/Config/Usage/Stats row, initial `↓ stats` focus) | none | NEAR | The panel is a Pane with the engine's own frame and tab row, not the Settings dialog. Drawing a fake outer row would show tabs that do nothing. The IDENTICAL region starts at the inner `Overview Models` row; the footer starts in the stats-body state (`↑ tabs · ...`). Approved difference for the Stage M ANSI diff: lines above the inner tab row |
| T-a5 to T-a15 | Client: Box (rows, gaps, widths 28/36, margins) + Text (bold, `inverseText` on `claude`) | IDENTICAL (pending the Stage M ANSI diff) | none expected |
| T-b1 to T-b14 | Client: Text per row, glyph runs colored `#da7756`, level 0 gray | IDENTICAL (pending) | Color strings: `Color` is `ThemeKey \| string` (L1683). `#da7756` is a literal the engine accepts. The level-0 gray is chalk gray (SGR 90); the plugin form of that color (an `ansi:` name such as `ansi:blackBright`, which the engine's own theme tables use) is INFERRED until the ANSI diff passes |
| T-c1 to T-c10 | Text `color` theme keys | IDENTICAL (pending) | the engine maps keys per theme, so light, dark, daltonized and ANSI themes follow automatically |
| T-d1 to T-d10, T-d13 | Text | IDENTICAL | strings from the spec |
| T-d11 (fun fact) | Text | NEAR | the built-in picks one candidate at random on every recompute; two renders of the built-in already differ (CAP a120d vs b120d). The mod draws a candidate from the same candidate list; the ANSI diff masks that one line and checks it is one of the candidates instead |
| T-d12 (ctrl+s copy as a PNG image) | Client key + `$.ui.copy` | IMPOSSIBLE as an image; NEAR as text (built) | no plugin API writes an image to the clipboard; ctrl+s copies T-d12's content as text through `$.ui.copy`, and the footer shows T-a10's `copying…` / `copied!` / `copy failed` for 2 s |
| T-e1 to T-e7 | values from activity.json, formatted per spec | IDENTICAL | formatting functions are specified exactly (Intl compact for `Fs`) |
| T-f1, T-f2, T-f4, T-f5, T-f7 | Client `onKey` | IDENTICAL for `r`, Tab, up, down; ctrl+s per T-d12 | up at the top: the built-in focuses the outer header; the mod has none, so up does nothing there (NEAR) |
| T-f6 (outer tab switching) | none | NEAR | no outer Settings tabs (see T-a1 row) |
| T-f8 (Esc closes) | Pane `closeOnEscape` | NEAR | Esc is engine-owned for panes; it closes the pane or returns focus to the prompt |
| T-g1 to T-g3 | Client `surface.columns` / Pane `bodyColumns` | IDENTICAL inline at every width (T-g3's measured shrink rule); NEAR when docked | the built-in sizes the heatmap and both column pairs from the terminal width; the mod applies the same formulas to the terminal width when inline. Docked (fullscreen, 110+ columns) the pane body is narrower than the terminal, so the mod's columns follow the terminal width, not the dock's |
| T-h1, T-h2 (spinner) | Text | NEAR | the engine's spinner component is not a plugin element; the mod draws the same text with a static or clock-driven glyph |
| T-h3, T-h4, T-h6 | Text | IDENTICAL | |
| T-h5 (org policy denied) | none | IMPOSSIBLE in 2.1.295 | no plugin API reads the organization's policy limits (the types' only policy reads are `$.settings.read({ source: "policy" })`, managed settings, and MCP connect refusals), so the mod has no signal for when to draw it; and the reason string is not in this spec (BIN 207,606,583 was not re-read: the binary read was blocked in the Stage M session of 2026-10-14) |

## 5. Row map, DESKTOP

| Rows | Element | Verdict | What differs and why |
|---|---|---|---|
| D-a1 (placement) | Pane | NEAR | the built-in card lives in the transcript or on the home screen; the mod's lives in a pane |
| D-a2, D-a4, D-a5, D-a7 (card, tiles) | Svg | NEAR | Svg is drawn as an image; corner radii, gaps and fills can match within 0.5 CSS px, but text is laid out by the SVG renderer with a system font, not the app's font stack, so text positions can drift by more than 1 CSS px |
| D-a3, D-f1 (segmented controls) | Button x 5 | NEAR | Buttons draw the desktop's native button style, not the segmented control; Svg cannot be clicked (no scripts) and a Button cannot contain an Svg |
| D-a6, D-d1 to D-d8, D-e1 to D-e7 | Svg text | IDENTICAL strings and numbers; NEAR typography | as above |
| D-a8, D-e6, D-e7 (models chart) | Svg (`isInteractive` for per-day tooltips via `<title>`) | NEAR | native SVG tooltips, not the app's tooltip component |
| D-a9, D-a10 | n/a | n/a | history and home-screen rule; nothing to draw |
| D-b1 to D-b7 (heatmap) | Svg | NEAR (colors and geometry exact; tooltip native) | the D-b6 tooltip text is VERBATIM inside `<title>` |
| D-c1, D-c2, D-c5 (theme colors) | Svg CSS with `prefers-color-scheme` | NEAR, light UNKNOWN | the light-mode token values are not measured yet (no light screenshot); whether `prefers-color-scheme` inside an Svg image follows the app's appearance is INFERRED |
| D-d6 (books line, random once per mount) | Svg text | NEAR | random pick; same candidate rule |
| D-f2 to D-f5 (range math, 0.05% cut, Show more) | data from activity.json + Button | IDENTICAL values; NEAR control | |
| D-h1 to D-h3 | Svg | NEAR | |

Counts: TERMINAL 15 row groups IDENTICAL or IDENTICAL-pending, 9 NEAR, 1 IMPOSSIBLE (ctrl+s
image). DESKTOP 0 IDENTICAL-looking rows (values identical, presentation NEAR) because no element
can draw the desktop's own DOM card.

## 6. Band proposal (optional, off by default)

One row, both surfaces:

`░▓▒█·▒▓  Current streak: 3 days  Today: 41.2m tokens  All time: 34.3b`

- 7-day strip: the last 7 local days, glyph and color by the terminal heatmap rule (T-b7, T-b8).
- Numbers from activity.json (terminal definitions).
- Width: 7 + 2 + 22 + 2 + 19 + 2 + 18 = about 72 cells at most; at `bodyColumns` under 72 the
  `All time` part is dropped, under 40 only the strip and streak show. Height 1 row, within any
  `maxRows`. Fits the band's limits.

## 7. BUILD GAPS

1. No API draws an engine component inside a pane (Section 1): the IDENTICAL tab is a reimplementation.
2. No corner radius on desktop Box; desktop identity is limited to Svg (NEAR rows above).
3. No clipboard image API (T-d12).
4. No plugin access to the engine's spinner (T-h1, T-h2).
5. The home screen is not a mod location (Section 2).
6. Desktop pane placement is not documented in the types; it must be observed (Stage M, L3).
