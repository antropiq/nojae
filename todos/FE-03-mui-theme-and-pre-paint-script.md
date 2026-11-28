# FE-03 — MUI theme with both colour schemes, and the pre-paint script

## Context

Decision 1: nothing from Pico's design carries over. Decision 9: MUI's **stock**
light and dark palettes ship unmodified. This task establishes the single theme
object every later component reads from, plus the theme resolution that must
happen before first paint.

Read before starting: `docs/frontend/DESIGN-SYSTEM.md` §2 (the theme, the four
recorded choices), §2.1 (the semantic colour roles), §3 (pre-paint resolution);
`docs/frontend/ARCHITECTURE.md` §2 (`app/theme/`, `app/pre-paint.ts`); and the
inline script in `web/index.html` (that is the behaviour to keep).

## Deliver

* `web-next/src/app/theme/index.ts` — one `createTheme` with
  `colorSchemes: { light: {}, dark: {} }` (no palette override),
  `cssVariables: true`, `typography.fontFamily: "'Inter', system-ui, sans-serif"`,
  `typography.fontSize: 14`, `shape.borderRadius: 6`, `spacing: 8`, and
  `colorSchemeSelector: 'data-theme'`.
* A documented place for the **density** exception: DESIGN-SYSTEM §2 says the
  tree, the tab strip, the tool panel and the status bar are denser than Material
  default, and that dialogs keep normal density. Do not style those surfaces yet
  (they do not exist); expose what later tasks need — a small set of spacing
  tokens or a documented convention — and say in the file which surfaces use it.
* The **semantic colour roles** of DESIGN-SYSTEM §2.1 (`primary`, `success`,
  `error`, `warning`, `info`, neutral surface levels). Later components address
  colour by role only, never by a literal, so that the deferred palette
  refinement is a theme edit. Export a small named map or document the role each
  MUI token answers, so a reviewer can grep for a colour literal and find none.
* `web-next/src/app/pre-paint.ts` **and** the inline script in
  `web-next/index.html`: same storage key (`nojae:theme`), same precedence
  (stored choice wins, else `prefers-color-scheme`), same live-follow-while-
  unstored behaviour, writing the attribute MUI reads (`data-theme`). It stays
  **inline in `index.html`** — a React effect is too late and the flash is the
  bug it exists to prevent.
* A theme toggle control in the shell (MUI `IconButton` + a Material icon) that
  writes the same key and flips the attribute without a reload.

## Files touched

`web-next/src/app/theme/index.ts` (plus any sibling files under `app/theme/`),
`web-next/src/app/pre-paint.ts`, `web-next/index.html`,
`web-next/src/app/providers.tsx`, the shell's toggle component.

## Rules it must not break

* Decision 9: **no palette customisation at all.** Not a brand colour, not a
  derived scheme.
* DESIGN-SYSTEM §8 item 1: no file in `web-next/src` contains the string
  `pico`.
* DESIGN-SYSTEM §2: no `styledComponents` layer of our own on top of MUI.
* One attribute, one writer: `data-theme` is written by the pre-paint script and
  by the theme mechanism only.
* AGENTS.md: comments short, no reference to a plan or task number.

## Depends on

FE-01, FE-02.

## Done when

* Light and dark both switch **without a reload and without a flash**, on MUI's
  default palettes (MIGRATION-PLAN §1 exit criterion — check it in a browser
  with the network throttled).
* `grep -rn "pico" web-next/src` returns nothing.
* `grep -rnE "#[0-9a-fA-F]{3,8}" web-next/src` returns no colour outside
  `app/theme/` (the "colour resolves through the theme" check, DESIGN-SYSTEM §8
  item 3).
* `npm run build`, `npm run typecheck`, `npm run lint` all exit 0.
* One commit made, then this file moved to `todos/done/`.
