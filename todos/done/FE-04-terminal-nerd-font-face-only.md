# FE-04 — Carry the terminal's Nerd Font face and nothing else

## Context

Decision 3: Nerd Font is used **only** where nothing else can work — in practice
the terminal pane, because a job-controlling shell prompt emits private-use
glyphs no SVG layer can intercept. The other two faces (the tree's and the
WorkBench gutter's) are retired: the tree becomes SVG (FE-18) and the gutter
becomes Material Icons (FE-26).

Read before starting: `docs/frontend/DESIGN-SYSTEM.md` §4.4 (the face table, the
unicode-ranges, why the generator retires) and §4.5 (Monaco keeps plain
JetBrains Mono); `docs/frontend/STACK.md` §4 (the font asset table);
`web/src/fonts/nerd-fonts.css` — its header comment is the reasoning, and the
four `@font-face` blocks for `"JetBrains Mono Nerd"` are what you copy.

## Deliver

* `web-next/src/fonts/` containing the four terminal faces copied from
  `web/src/fonts/`: `jetbrains-nerd-400.woff2`, `jetbrains-nerd-400-italic.woff2`,
  `jetbrains-nerd-700.woff2`, `jetbrains-nerd-700.woff2`, and `OFL.txt` beside
  them (OFL condition 2: the licence file travels with the fonts).
* `web-next/src/fonts/nerd-fonts.css` reduced to **only** the four
  `"JetBrains Mono Nerd"` `@font-face` blocks, with their `unicode-range`
  (`U+2B80-2B83, U+E0A0-E0FF, U+E700-E7C0, U+F000-F2FF`), the licence header, and
  the re-subset command kept in the comment. The two tree blocks and the two UI
  blocks are **not** ported.
* The CSS is imported by the **app shell** (`main.tsx` or `providers.tsx`), not
  by a global stylesheet — that is the STACK §4 note "imported by the app shell
  instead of by `theme.css`".
* A small dev-only test page (e.g. `web-next/src/dev/terminal-font-probe.tsx`,
  reachable from a route-free button in the shell, or a standalone html entry)
  that renders a line of ordinary Latin text and a line of PUA characters from
  each of the four ranges, so a human can see the prompt glyphs draw and Latin
  stay on JetBrains Mono.
* Confirm the root `NOTICE` still covers the four files that remain. It already
  attributes the fonts; do not rewrite it, only check it is still true.

## Files touched

`web-next/src/fonts/**`, the shell file that imports the CSS, the probe page.
**Nothing under `web/`** — the two faces that get deleted are deleted in FE-48,
when `web/` stops existing.

## Rules it must not break

* Decision 3 / invariant 11: the terminal face is the **only** Nerd face in the
  new tree. Do not copy `nerd-icons-*.woff2` or `nerd-ui-icons-*.woff2`.
* DESIGN-SYSTEM §4.4: the face stays `unicode-range`-gated, so Latin text never
  falls through to it and nothing is fetched until a glyph in those ranges is
  drawn.
* DESIGN-SYSTEM §4.5: Monaco keeps plain JetBrains Mono. Do not point Monaco at
  a Nerd face.
* The terminal's font stack keeps the **plain family first**
  (`'JetBrains Mono', 'JetBrains Mono Nerd', …`) — see
  `web/src/composables/useTerminal.js`.

## Depends on

FE-01, FE-02.

## Done when

* The probe page renders PUA glyphs from all four ranges, and the Latin line is
  visibly unaffected (state this in the commit body).
* The browser's network panel shows the woff2 is fetched only when a PUA glyph
  is drawn.
* `ls web-next/src/fonts` shows four woff2 files, `OFL.txt`, `nerd-fonts.css` —
  and no `nerd-icons-*` / `nerd-ui-icons-*`.
* `npm run build`, `npm run typecheck`, `npm run lint` exit 0.
* One commit made, then this file moved to `todos/done/`.
