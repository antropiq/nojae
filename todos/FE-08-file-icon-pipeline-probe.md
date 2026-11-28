# FE-08 — Prove the file-icon pipeline: generated SVG module and measured bundle

## Context

This is decision 3's one open risk, and MIGRATION-PLAN §1 makes it a **Phase 0
exit criterion** precisely because discovering it in Phase 3 is expensive (risk
§9 item 6). The tree's ~100 file-type marks stop being Nerd Font code points and
become SVG. The recommended source is `material-icon-theme` (MIT, ~1 393 files,
1.68 MB unpacked) — which must **never** be imported whole.

Read before starting: `docs/frontend/DESIGN-SYSTEM.md` §4.3 (the trade stated
plainly, the two things to verify, and the named fallback), §4.6 (what has to be
touched, not just re-drawn); `docs/frontend/MIGRATION-PLAN.md` §1 deliverable 7
and §9 risk 6; `docs/frontend/STACK.md` §1 (`material-icon-theme` "consumed
through a generated module, never imported whole"); and
`web/src/lib/file-icons.js` + `tools/nerd_icons.py` — the pipeline being
replaced, whose three-table lookup and `hasOwn` guard survive.

## Deliver

A **decision, with a number attached**, plus the probe that produced it.

1. Inspect `material-icon-theme`'s `dist/material-icons.json` manifest and its
   typed helpers. Write a generator (Node script under `web-next/tools/`) that
   reads the manifest and emits a module mapping name → icon, **importing only
   the entries it emits** (an import path per entry, or an inlined SVG per
   entry). The emitted module is committed, so the build never walks 1.68 MB.
2. Build a probe page in `web-next/` that renders a representative set of tree
   rows (source files, config files, dotfiles, images, archives, folders) with
   the generated icons, at the tree's size, in both colour schemes.
3. **Measure**: run `npm run build`, record the icon module's contribution to
   the bundle (the built chunk size with and without it), and write the number
   into `docs/frontend/ICON-BUNDLE-NOTES.md` — a short new document, a few
   lines, with the measurement command and the result. The target stated in
   DESIGN-SYSTEM §4.3 is "near what it is today (the two tree subsets are
   36 KB)".
4. Record the **choice**: the generated-module route, or the named fallback
   (keep the current three-table lookup `BY_NAME` → `BY_STEM` → `BY_EXTENSION`
   and swap only each entry's *value* from a code point to an SVG). Whichever
   holds, say so in `docs/frontend/ICON-BUNDLE-NOTES.md`, because FE-18 builds
   on that answer and nobody else will re-run this probe.
5. Keep the licence honest: MIT for the icons, and note in the same document
   that the OFL obligations narrow to the four terminal files.

Do **not** rewrite `shared/domain/file-icons.ts` for the app yet — that is
FE-18's job, and it depends on this answer.

## Files touched

`web-next/tools/**` (the generator), `web-next/src/shared/domain/file-icons-probe.*`
or a probe entry under `web-next/src/dev/`, the generated module it emits,
`docs/frontend/ICON-BUNDLE-NOTES.md`. Nothing under `web/`, and `tools/nerd_icons.py`
stays where it is until FE-48.

## Rules it must not break

* Never import `material-icon-theme` whole. If the probe does, the probe has
  failed and the fallback is the answer.
* No PUA code point in the probe (invariant 11) — the icons are SVG.
* The lookup order, the `hasOwn` guard against `Object.prototype` keys, and the
  independence from the backend's `LANGUAGE_BY_EXTENSION` survive regardless of
  which route is chosen (DESIGN-SYSTEM §4.3, last paragraph).
* Do not delete `tools/nerd_icons.py` or the two retired woff2 faces yet — that
  is FE-48, at cutover.

## Depends on

FE-01, FE-02, FE-03 (the theme supplies the colour the icons inherit).

## Done when

* `docs/frontend/ICON-BUNDLE-NOTES.md` exists, names the chosen route, and
  carries the measured byte figure for the icon module in the built bundle.
* The measurement is reproducible: the document states the command.
* If the figure is not near 36 KB, the document says the fallback is chosen —
  **here**, not in Phase 3 (MIGRATION-PLAN §1 exit criterion).
* `npm run build`, `npm run typecheck`, `npm run lint` exit 0.
* One commit made, then this file moved to `todos/done/`.
