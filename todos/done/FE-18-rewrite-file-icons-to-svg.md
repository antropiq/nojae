# FE-18 — Rewrite the file-icon table to SVG (not a port)

## Context

The one Phase 1 file that is **rewritten, not ported** (MIGRATION-PLAN §2, the
"Icons" row). The three-table lookup and the `hasOwn` guard are kept; the values
become SVG. This task consumes the decision FE-08 recorded, and it is what makes
the tree's icons theme-colourable in both schemes without a second glyph set.

Read before starting: `docs/frontend/DESIGN-SYSTEM.md` §4.3 in full (what is
given up, what is gained, the recommended source, the named fallback, and the
"Independent of either choice" paragraph), §4.6 (the three places that assert on
the icon *mechanism*); `docs/frontend/MIGRATION-PLAN.md` §1 deliverable 7 and
§9 risk 6; `docs/frontend/ICON-BUNDLE-NOTES.md` (FE-08's answer — which route,
and the measured bundle figure); and `web/src/lib/file-icons.js` — read its
header comment: it explains why the icon is keyed on the *name* the tree has and
never on the server's language id.

## Deliver

* `web-next/src/shared/domain/file-icons.ts` — a name → SVG icon resolver that
  keeps, unchanged in shape:
  - the three-table lookup order `BY_NAME` → `BY_STEM` → `BY_EXTENSION`;
  - the `hasOwn` guard against `Object.prototype` keys;
  - the comment explaining that an icon answers a different question from the
    backend's `LANGUAGE_BY_EXTENSION`, and that the two stay independent.
  Only what a table entry *points at* changes: a code point becomes an SVG.
* The module is **generated** (FE-08's generator) or hand-built from the
  fallback route — whichever FE-08 chose. Do not re-litigate that choice here;
  read `docs/frontend/ICON-BUNDLE-NOTES.md` and follow it.
* A test that a lookup returns an icon for the same representative set the old
  table covered (source files, config, dotfiles, images, archives), returns the
  default for an unknown name, and never returns anything for an
  `Object.prototype` key such as `constructor` or `toString`.
* A test that no value in the module is a private-use code point.

## Files touched

`web-next/src/shared/domain/file-icons.ts` (generated), the generator's output
under `web-next/`, `web-next/tests/fileIcons.test.ts`.

## Rules it must not break

* Invariant 11 / decision 3: **no PUA code point anywhere in `src/`** outside
  the terminal's font stack. The FE-05 PUA lint rule must be green on this file.
* Never import `material-icon-theme` whole (STACK §1).
* Keep the tree rows' `aria-hidden` discipline when FE-31 renders them: an icon
  is decoration, a screen reader must not announce it.
* Do not delete `web/src/lib/file-icons.js`, `tools/nerd_icons.py`,
  `tests/test_file_icons.py`, or the two retired woff2 faces — that is FE-48, at
  cutover. `web/` is untouched until then.
* Phase 1 exit criteria: no React import in `shared/`, no `any`.

## Depends on

FE-08 (the route and the measurement), FE-11, FE-12.

## Done when

* `npm run test` passes for `fileIcons.test.ts`.
* `npm run lint` is green, and pasting a `'\ue606'` literal into the module makes
  it fail (prove it, note it in the commit body).
* The built bundle's icon payload matches what FE-08 measured (re-run the
  measurement command from `docs/frontend/ICON-BUNDLE-NOTES.md`).
* `npm run build` and `npm run typecheck` exit 0.
* One commit made, then this file moved to `todos/done/`.
