# FE-50 — Final gate: the whole-effort exit criteria, measured and recorded

## Context

The lot's last task. It writes no feature: it runs the checks the whole effort
was defined by, and records the numbers. MIGRATION-PLAN §6's exit criteria end
with one that is a measurement rather than a pass/fail — "`tsc --noEmit` covers
`src`, `tests` and `e2e`. Today it reaches only the 54 `.js` files in `src/`; the
target covers the whole tree. **That single number is the cleanest measure of
whether this effort succeeded.**"

Two checks were deferred to here because they need real surfaces to look at: the
contrast check (DESIGN-SYSTEM §8 item 4, named a Phase 0 check but unrunnable
until the meters, the status bar, the tree and the diff exist) and the
peer-dependency confirmation (STACK §10).

Read before starting: `docs/frontend/MIGRATION-PLAN.md` §6 (the seven items and
the exit criteria), §9 (the six risks — each one gets a line here);
`docs/frontend/DESIGN-SYSTEM.md` §8 (the six design exit criteria);
`docs/frontend/ARCHITECTURE.md` §5 (the 11 invariants — the checklist), §10 (the
tsconfig settings); `docs/frontend/STACK.md` §9 (the scripts), §10 (the peer
check); and `docs/FRONTEND-MIGRATION.md` §2 (the kept list — the things that must
still work).

## Deliver — a report, plus whatever the report says is missing

Run each check, record the result, and if a check fails, fix it **inside this
task's perimeter** or open a follow-up task file (`FE-51-…`) rather than
half-fixing it.

1. **The gates**: `npm run build`, `npm run lint`, `npm run test`,
   `npm run test:e2e` — all green in the promoted `web/`.
2. **The type program**: run `tsc --noEmit --listFiles` (or the equivalent) and
   record how many files under `src`, `tests` and `e2e` it checks. Compare with
   the 54 the old tree reached. This number goes in the commit body.
3. **The file-size rule**: no file in `web/src` over 1 000 lines. Record the
   largest file and its line count.
4. **The 11 invariants** (ARCHITECTURE §5), one line each, with the rule or the
   spec that proves it. Confirm `npm run lint` still fails on a deliberate
   violation of each — including the PUA rule (invariant 11), which is the one
   that stops a decision from being re-litigated.
5. **The design exit criteria** (DESIGN-SYSTEM §8), six items: no `pico` string
   in `web/src`; `theme.css` and `monaco-pico.css` gone; every colour resolving
   through the theme; **the contrast check** on the text the app actually renders
   — the meters, the status bar, the tree, the diff — in both schemes, with the
   measured ratios recorded; the terminal's Nerd face still rendering prompt
   glyphs with Latin unaffected and being the **only** Nerd face left; no PUA
   code point outside the terminal font stack.
6. **The icon decision, still true**: the built bundle's icon payload against the
   figure `docs/frontend/ICON-BUNDLE-NOTES.md` recorded.
7. **The chunk discipline**: the default tab does not download the Editor chunk;
   Monaco and xterm appear only inside the lazy subtree. Read the built chunk
   graph (ARCHITECTURE §9: this check is manual).
8. **The peer-dependency check** (STACK §10): re-read the `npm install` output
   for MUI v9 / React 19 / Emotion 11 / `@mui/x-tree-view` 9 / ESLint 10 plugin
   peers. Any conflict that was worked around rather than resolved goes to
   `bugs.md`.
9. **The Python suite, once**: run it in full — this is the one task in the lot
   where running the whole backend suite is asked for, because the e2e specs drive
   the real app (MIGRATION-PLAN §6 item 7). Note that it is one file shorter than
   before the rewrite.
10. **The risks** (MIGRATION-PLAN §9): one line per risk saying how it turned
    out. Risk 3 — "losing an invariant that was only in a comment" — is the one
    to answer honestly: name any invariant that did not survive.

Write the report as a short section appended to
`docs/frontend/MIGRATION-PLAN.md` under "Phase 5 — results", or as
`docs/frontend/REWRITE-RESULTS.md` if appending would make that file read like a
log. Keep it to numbers and findings, not narrative.

## Files touched

`docs/frontend/REWRITE-RESULTS.md` (or the results section of
`docs/frontend/MIGRATION-PLAN.md`), `bugs.md` (only for a finding), and whatever
small fix a failed check needs.

## Rules it must not break

* AGENTS.md: "Never run all test suites unless the user asks you to do so." This
  task is the one exception the plan itself asks for (item 7 above) — run the
  Python suite **once**, not repeatedly.
* A failing check is fixed or reported; it is never silenced, and a spec is never
  deleted to make the suite pass.
* `AGENTS.md` is not edited (FE-49's flag stands until the user authorises it).
* No new dependency, no palette change, no router, no Pico — the decisions are
  closed (FRONTEND-MIGRATION §3).

## Depends on

FE-48, FE-49.

## Done when

* Every numbered check above has a recorded result.
* The type-program number, the largest file's line count, the contrast ratios and
  the icon payload figure are in the commit body.
* All four gates are green, and the Python suite is green and one file shorter.
* Any invariant that did not survive is named in the report and, if it needs
  work, has its own `FE-5x` task file.
* One commit made, then this file moved to `todos/done/`.
