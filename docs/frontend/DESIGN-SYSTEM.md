# Design system: Material UI, and what is preserved

Decision 1 in one sentence: **the interaction principles are preserved, the
design is not.** Nothing from Pico — no colour, no metric, no spacing, no
component look — carries over. The new visual language is Material UI's, with
Material Icons.

This document says what that means concretely, because "use MUI" is not a design.

## 1. What "preserve the principles" means, listed

The rewrite must keep these, and each is checkable in an e2e spec or a review:

**WorkBench**
- Two columns: reasoning + tools on the left, conversation + composer on the
  right, with a caret column between them that toggles the left column.
- Four agents in the composer's dropdown: Chat, Code, Architect, Todo builder.
  Todo builder is app-owned and read-only apart from its model.
- The pencil beside the dropdown opens the Agents dialog: list, three verbs
  acting on the selected row, save-writes-one-row, dialog stays open.
- An agent with no model warns beside the pencil and cannot be sent to.
- Batch mode: one task = one turn, a task is done when its file left the folder,
  three relaunches with 5s/15s/30s waits, agent pinned at launch, conversation
  reset between tasks.
- `Enter` sends, `Shift`+`Enter` newline, and a toggle swaps the two. Per-browser
  preference.
- `Ctrl`/`Cmd`+`Enter` or **Stage** moves the draft to a numbered strip; the strip
  plus the draft send as **one** turn on one connection. Images belong to their
  message; six per turn, the seventh refused at attach.
- Restart conversation zeroes the meters; nothing else does.
- The meters describe the conversation, not one reply. The clock excludes endpoint
  waits; the turn's span keeps them; tok/s holds either way.
- A wait shows one quiet line — `Reconnecting 2/3`, the endpoint's own sentence,
  the countdown. No new message, no marker, composer stays shut, Stop ends it.
- Every reply has its own copy button, half-visible until hover. The composer's
  button copies the whole conversation as markdown.
- Markdown renders with KaTeX, highlighted code and Mermaid, always sanitised.

**Editor**
- Tree, Monaco pane, one terminal per connection, terminal header with pid / path
  / state, renew and kill buttons, and a chevron that folds the pane and restores
  its height.
- Nothing is destroyed: saves keep backups, deletes go to `.nojae/trash/` for 30
  days.
- `Ctrl`+click multi-select, right-click, *Move to…*, one request, an open file
  keeps its tab and its unsaved edits at the new path.
- The code pane is served by the same LSP servers the WorkBench tools use; a
  server off in the Tools panel is a dead `Ctrl`+click in the Editor.
- The status bar answers *is this file OK?* honestly: **analysing…** until an
  analysis exists, **no problems** only once a server judged it, and a file no
  server claims says so.
- The right edge answers *what is this buffer?* — line, column, real indentation,
  line ending, grammar name — and those fields are **absent, not stale**, for a
  diff tab, a preview or an empty pane.
- Each tab remembers its scroll line and caret.
- Editor writes are browser-only and refused while a reply streams.

**App-wide**
- The AppBar is always visible and carries navigation, indicators and controls.
- Theme choice is per-browser, resolved before first paint, and follows the OS
  until the user picks.
- Two tabs on the same address may be on two different folders. The URL bar is
  never touched.

What is **not** preserved: every colour, every pixel value, every Pico class,
every `--pico-*` variable, the whole of `theme.css` and `monaco-pico.css`.

## 2. The MUI theme

One `createTheme`, both schemes in it. **The palette is MUI's default light and
dark palette, unmodified.** No custom brand colour, no recolouring, no derived
scheme. Refining the palette is explicitly deferred (decision 9, §2.1).

```ts
// app/theme/index.ts
export const theme = createTheme({
  colorSchemes: { light: {}, dark: {} },   // MUI defaults, no palette override
  cssVariables: true,
  typography: {
    fontFamily: "'Inter', system-ui, sans-serif",
    fontSize: 14,
  },
  shape: { borderRadius: 6 },
  spacing: 8,
})
```

Choices worth recording:

- **`colorSchemes` over two themes + a switcher.** MUI v9 handles light/dark in
  one theme object. This replaces the `data-theme` attribute dance and the two
  blocks of `--pico-*` overrides.
- **`colorSchemeSelector: 'data-theme'`.** MUI's default writes
  `data-mui-color-scheme`. Setting it to `data-theme` keeps the pre-paint script
  and Monaco's theme mapping working without a second source of truth. One
  attribute, one writer.
- **Density.** This is an IDE-like workstation used on a desktop by one person.
  The default Material density wastes vertical space in a file tree and a tool
  panel. Use `experimental_density` / a reduced `spacing` on the tree, the tab
  strip, the tool panel and the status bar. Not app-wide: the dialogs want normal
  density.
- **No `styledComponents` layer of our own on top of MUI.** Extend MUI
  components where a variant is genuinely reused; otherwise use `Stack`, `Box`,
  `Grid` and theme props. The current app's 4 902 lines of CSS are what happens
  when this rule is not held.

### 2.1 Colour — defaults now, refinement later

Decision: **ship MUI's stock light and dark palettes.** They are accessible by
construction, they are what every Material component expects, and picking a
palette is the slowest possible way to start a rewrite. Refining it is a later,
separate decision — see [MIGRATION-PLAN §10](MIGRATION-PLAN.md).

What is *not* deferred is the semantic set. The app needs these roles, and the
template must address them by role, never by a colour literal, so that the later
refinement is a theme edit and not a search-and-replace:

| Role | Used for |
|---|---|
| `primary` | the running indicator, active tab, primary action |
| `success` | `tool_result.ok === true`, clean git status |
| `error` | `ok === false`, a bad tool call badge, a real defect |
| `warning` | an agent with no model, a hub that failed to start |
| `info` | reasoning output, the reconnecting line |
| neutral surface levels | conversation cards, panels, the tree, the terminal |

Two specific things the default palette must still be checked against, because
the current app depends on them and they are easy to miss:

- **A red badge for a bad tool call** that is visually distinct from a connector's
  own badge. The backend sends `bad: true` for exactly this. MUI's default
  `error` and a `warning`-tinted connector badge satisfy it; what must not happen
  is both badges ending up the same red.
- **Syntax and diagnostic colours that Monaco can read.** The theme must expose
  enough of its palette as CSS variables for the Monaco theme to be derived from
  it (§5), or the editor and the UI will drift apart — which is the bug
  `monaco-surface.js:46` documents today.

The one real cost of taking the defaults is contrast in the dense surfaces: the
default dark `text.secondary` on the default dark surface is thin at the 11–12 px
the status bar and the meters use. That is a Phase 0 check (§8, item 4), not a reason
to design a palette now.

## 3. Pre-paint theme resolution

`index.html` currently runs an inline script that reads `localStorage`, falls back
to `prefers-color-scheme`, and sets `data-theme` before first paint. It also keeps
following the OS while nothing is stored.

That script is kept in shape and re-pointed:

- same storage key, same precedence, same live-follow-when-unstored behaviour;
- it writes the attribute MUI reads (§2), so nothing else has to change;
- it stays inline in `index.html`, because the point is that it runs before the
  bundle. A React effect is too late and the flash is the bug it exists to
  prevent.

## 4. Icons — one rule, and it is a restrictive one

**Decision 3, as fixed: Nerd Font is used only where nothing else can work.**
Everything else is an SVG icon component. This reverses the first draft of this
spec, which kept the Nerd subsets for the file tree; the tree can be served
another way, so it is.

The rule is worth stating as a test, because it is the kind of decision that
drifts back under pressure: *before adding a glyph source, ask whether an SVG
component can answer. If it can, it must.*

### 4.1 Application chrome → Material Icons

`@mui/icons-material` for everything that is interface: the AppBar, buttons,
toggles, chevrons, the tree's expand arrows, dialog close, copy, stage, stop,
pause, restart, settings, theme, sound, attach, search, quick-open, git status
markers.

Pick one style and stay in it. **Outlined** is the choice for this app: it reads
better at the small sizes the tree and the status bar use.

### 4.2 The WorkBench focus gutter → Material Icons

The gutter's six marks are currently Nerd glyphs from the generated
`JetBrains Mono Nerd Icons UI` face (`UI_GLYPHS` in `tools/nerd_icons.py`). They
are pure interface icons, so under the rule they move to Material Icons, and the
UI face is retired.

| Current mark | Material Icons |
|---|---|
| `fa-eye` | `Visibility` |
| `fa-eye_slash` | `VisibilityOff` |
| `fa-expand` | `OpenInFull` |
| `fa-compress` | `CloseFullscreen` |
| `fa-chevron_left` | `ChevronLeft` |
| `fa-chevron_right` | `ChevronRight` |

All six have a direct counterpart, so nothing is lost semantically. The one thing
the Nerd face was doing that has to be re-established by other means is
centring: the face was subset from the *Propo* variant so each advance equals its
own ink, which is what made `place-items: center` centre the mark and not an
empty box (`tools/nerd_icons.py`, `ui_marks_are_centred`). An `SvgIcon` has no
advance at all — it is a box — so the marks centre by their own bounds once the
`<SvgIcon>` is the flex item. The old trap disappears with the mechanism, but the
e2e spec that guards it must be rewritten rather than deleted (§4.6).

### 4.3 The file tree → SVG, not Nerd

The tree's ~100 file-type marks are currently PUA glyphs from
`JetBrains Mono Nerd Icons`, generated by `tools/nerd_icons.py` from the tables
in `lib/file-icons.js`. Under the rule they become **SVG components**.

This is the largest icon decision in the rewrite, and it costs more than the
gutter one, so the trade is stated plainly.

**What is given up.** The Seti / Devicons / Font Awesome / Codicons vocabulary the
current mapping uses is the most familiar file-icon language in editors, and the
generated subset is a genuinely good pipeline: the shipped font is exactly the set
the code can ask for, and a code point with no glyph fails the suite instead of
rendering tofu.

**What is gained.** No font face to generate, subset, unicode-range-gate, licence
and test. No PUA code points in the DOM. Icons inherit colour and size from the
theme instead of from a font stack, which is what makes them legible in both
colour schemes without a second glyph set. And the tree's icons stop being the
reason a Python tool exists in the frontend build.

**Recommended source: `material-icon-theme` 5.40.0** (MIT, ~1 393 files,
1.68 MB unpacked on the registry). It is the VS Code Material Icon Theme, shipped
as an npm package with a name→icon manifest (`dist/material-icons.json`) and
typed helpers. It covers the same question the current table answers — *what is
this file?* — with per-extension and per-basename icons, plus folder states.

Two things to verify before it is adopted, both cheap:

1. **Tree-shaking.** The package is an icon *theme*, not a component library. The
   frontend must not end up bundling 1.68 MB. The answer is to **generate a
   module from the manifest at build time** — the same shape as today's
   `lib/file-icons.js`, but emitting an import path or an inlined SVG per entry,
   and importing only those. That keeps the tree's icon payload near what it is
   today (the two tree subsets are 36 KB).
2. **Licence.** MIT, so the OFL obligations on the fonts (§4.4) shrink to the
   terminal face alone.

**Fallback if that does not hold:** keep the current three-table lookup
(`BY_NAME` → `BY_STEM` → `BY_EXTENSION`) — which is good design and should be
kept regardless — and swap only the *value* of each entry from a code point to an
SVG. That is more manual work per icon but no new dependency.

**Independent of either choice:** the lookup order, the `hasOwn` guard against
`Object.prototype` keys, and the comment explaining that an icon answers a
different question from the backend's `LANGUAGE_BY_EXTENSION` all survive. Only
what a table entry *points at* changes.

### 4.4 The terminal → Nerd Font, the one unavoidable case

This is the only place the rule permits Nerd, and the reason is technical, not
taste. A job-controlling shell prompt (Starship, powerlevel10k) emits private-use
area glyphs. The app bundles plain JetBrains Mono, which has no glyph for them,
so xterm draws its missing-glyph box stamping the code point inside it. The
prompt is chosen by the user outside the app; no SVG layer can intercept it.

| Face | unicode-range | Files | Status |
|---|---|---|---|
| `JetBrains Mono Nerd` | `U+2B80-2B83, U+E0A0-E0FF, U+E700-E7C0, U+F000-F2FF` | `jetbrains-nerd-{400,700}[-italic].woff2`, ~578 KB | **kept** |
| `JetBrains Mono Nerd Icons` | the tree's ~100 code points | `nerd-icons-{400,700}.woff2`, 36 KB | **retired** |
| `JetBrains Mono Nerd Icons UI` | `U+F053-F054, U+F065-F066, U+F06E, U+F070` | `nerd-ui-icons-{400,700}.woff2`, 2.4 KB | **retired** |

The terminal face stays exactly as it is: `unicode-range`-gated, so Latin text
never falls through to it and nothing is fetched until a glyph in those ranges is
drawn. `useTerminal.js` keeps its font stack — `'JetBrains Mono', 'JetBrains Mono
Nerd', …` — with the plain family first.

**The generator retires with the other two faces.** `tools/nerd_icons.py` exists
to keep three things in step: a JS table, a woff2 subset, and a `unicode-range`.
The terminal face has no table — its ranges are the blocks prompts emit, written
by hand in the CSS header with the `fonttools subset` command beside them. So
there is nothing left to generate and nothing left to drift:

- `tools/nerd_icons.py` is **deleted**.
- `web/src/fonts/nerd-fonts.css` keeps only the four terminal `@font-face` blocks
  and its header comment, and is imported by the app shell instead of by
  `theme.css`.
- `tests/test_file_icons.py` is **deleted** — its five tests assert the coherence
  of a mapping, a subset and a range that no longer coexist.
- The OFL obligations narrow to the four terminal files: `OFL.txt` stays beside
  them, the root `NOTICE` keeps its attribution.

That is a real gain and should not be lost in the noise: an entire
cross-language coherence test goes away because the thing it guarded goes away.
It is not the only Python test that reads frontend source — two others do, and
they survive the rewrite. They are itemised in
[MIGRATION-PLAN §6.1](MIGRATION-PLAN.md).

### 4.5 Monaco's font — settled by the rule

An earlier draft left this open, on the assumption that Monaco already used a Nerd
face for glyphs it lacks. It does not: `monoFontFamily()` reads
`--pico-font-family-monospace`, which is plain JetBrains Mono
(`lib/monaco-surface.js:48`). The three Nerd faces are scoped to the terminal, the
tree and the gutter.

Decision 3 settles the question without needing a new decision: Monaco renders
text, and text needs no PUA glyph, so **Monaco keeps plain JetBrains Mono** and
inherits the family from the MUI theme token rather than from a Pico variable.

If a Nerd glyph is ever wanted inside the editor, that is an explicit exception to
decision 3 and needs its own case: a fourth subset, ligature behaviour, and
Monaco's glyph-width assumptions.

### 4.6 What has to be touched, not just re-drawn

Three places assert on the icon *mechanism* rather than on the icon, and they will
fail on the new tree for reasons that are not bugs:

| Where | What it asserts | What to do |
|---|---|---|
| `web/e2e/05-workbench-focus.spec.js` | the gutter marks are one glyph of the `JetBrains Mono Nerd Icons UI` face, and each is centred on its own ink | rewrite as: each mark is one `SvgIcon`, each state draws a different one, the mark's box is centred. Keep the behaviour, drop the font. |
| `web/tests/workbenchGutter.test.js` | the generated `BI-UI-GLYPHS` block is present in the component | becomes a normal component test on the six icons |
| `tests/test_file_icons.py` | mapping ↔ subset ↔ range coherence, and mark centring | deleted with the generator (§4.4) |

The e2e one matters most: it is the only spec in the 14 that depends on how an
icon is drawn, and [MIGRATION-PLAN §7](MIGRATION-PLAN.md) says specs are never
deleted to make the suite pass. Here the *assertion* changes because the
mechanism changed deliberately — which is a decision to record, and this is that
record.

## 5. Monaco's theme

`monaco-pico.css` exists to restyle Monaco's widgets — find/replace, the suggest
widget, the hover — so they match Pico, and `picoMonacoTheme()` maps Pico's
`data-theme` onto Monaco's `vs` / `vs-dark`.

In the target:

- Define **one custom Monaco theme** derived from the MUI palette, registered for
  light and dark. Monaco's built-in `vs` / `vs-dark` are not used directly,
  because they will not match a Material surface.
- The widget restyling becomes part of that theme where Monaco supports it, and
  a small Emotion block for the DOM widgets it does not. The target is roughly
  60 lines, not 4 902.
- `monoFontFamily()` and `picoMonacoTheme()` are renamed to read the MUI theme
  and the `data-theme` attribute. Their **purpose is preserved**: a Monaco
  surface must not drift from the rest of the UI's monospace text, and the value
  must be read at mount and re-read on every change, because an editor can be
  created long after boot.

## 6. Layout primitives

The current app hand-rolls its layout in CSS. The target uses MUI's:

| Need | Primitive |
|---|---|
| The two-column WorkBench with a collapsible left column | `Stack` + a splitter hook, with widths in the session store |
| The Editor's tree / pane / terminal split | `Stack` + the same splitter hook |
| The AppBar | `AppBar` + `Toolbar` |
| The tab strip | `Tabs` is **not** used — the strip is a scrollable list with a wheel-to-horizontal hook (`lib/tab-strip-wheel.js`, ported). `Tabs` fights the overflow behaviour this app needs. |
| The workspace tree | `@mui/x-tree-view` `SimpleTreeView` with virtualisation |
| Modal dialogs | `Dialog` — Settings, Agents, Wizard, Batch, QuickOpen, Search, Move |
| The status bar | `Stack` in a fixed-height bar, not a Material `BottomNavigation` |
| Notices | `Snackbar` / a custom stack — the current `EditorNoticeStack` behaviour (queue, dismissal) is a principle to preserve, its look is not |
| Tooltips on the meters and the status bar | `Tooltip` |
| The lightbox | `Dialog` with `maxWidth: false` and no padding |

## 7. Accessibility

MUI gives accessible primitives, which is a real gain over hand-rolled `details`
and `dialog`. Two things to keep in mind because the current app has behaviour
that depends on focus:

- The settings disclosure focus test and the pane-focus registry both assert where
  the caret lands. Those are interaction principles and they survive; the
  implementation moves to MUI's focus handling plus explicit `ref` management.
- The tree's keyboard navigation comes from `x-tree-view` for free. Do not
  re-implement it.

## 8. What "done" looks like for the design

The design step is finished when:

1. No file in `web-next/src` contains the string `pico`, and `@picocss/pico` is
   not a dependency.
2. `theme.css` and `monaco-pico.css` are deleted, and the theme lives in
   `app/theme/`.
3. Every colour used anywhere resolves through the theme, not a literal.
4. The light and dark schemes both pass a contrast check on the text the app
   actually renders — the meters, the status bar, the tree, the diff.
5. The terminal's Nerd face still renders prompt glyphs, with Latin text
   unaffected — and it is the **only** Nerd face left.
6. No PUA code point appears anywhere in `web-next/src` outside the terminal
   font stack. That single grep is the checkable form of decision 3.
