# FE-38 — Diagnostics: the honest status bar, the triggers, the overview ruler

## Context

The status bar answers *is this file OK?* and it must answer honestly:
**analysing…** until an analysis exists, **no problems** only once a server
judged it, and a file no server claims says so. The three states are
`no_server` / `unknown` / `analysed`, and the current composable is emphatic
that an empty squiggle set is a claim about the code that may only be made when
an analysis was actually reached. This is also the surface whose structural
source-grep test (`editorDiagnosticsSweep.test.js`) is the poster child for
decision 5 — its intent becomes lint rules here.

Read before starting: `docs/frontend/ARCHITECTURE.md` §2 (`diagnostics/`:
`DiagnosticsStrip`, triggers), §5 invariants 3 and 4, §6 (the sweep test's
intent: one poll owner, one owner per mechanism), §10 (why
`exactOptionalPropertyTypes` is on: the diagnostics status bar relies on
"absent — not stale"); `docs/frontend/DESIGN-SYSTEM.md` §1 Editor (the status
bar's honesty rule, and the right edge answering *what is this buffer?* — line,
column, real indentation, line ending, grammar name — with those fields **absent,
not stale** for a diff tab, a preview or an empty pane), §6 (the status bar is a
`Stack` in a fixed-height bar, not a `BottomNavigation`), §2 (density);
`docs/frontend/MIGRATION-PLAN.md` §8 (the sweep test's fate); and the sources:
`web/src/composables/useEditorDiagnostics.js` (read the whole header: the three
states, and why it has its own state and token rather than reusing the LSP
gesture slot), `web/src/composables/useEditorStatus.js` (same reasoning for the
server field), `web/src/components/EditorStatusBar.vue`,
`web/tests/editorDiagnostics.test.js`, `editorDiagnosticsTriggers.test.js`,
`editorDiagnosticsWiring.test.js`, `editorDiagnosticsSweep.test.js`,
`editorStatusBar.test.js`.

## Deliver

* `web-next/src/features/editor/diagnostics/DiagnosticsStrip.tsx` — the status
  bar: the diagnostic state in its three honest forms, the server field, and the
  buffer facts (line, column, real indentation, line ending, grammar name).
* `web-next/src/store/diagnostics.ts` — the diagnostics state with **its own
  token**, separate from the LSP gesture slot: a status read fired on every
  buffer switch must not discard a definition request the user is waiting on.
  The answer is keyed by the path it was asked about, and the stored pair is
  cleared the same tick the active buffer changes.
* The triggers: asked when the buffer on screen changes (a tab switch, an open, a
  close that reveals its neighbour) and once on first mount. **Never per
  keystroke, never on a timer** (invariant 3: one poll owner).
* The marker feed to Monaco (FE-35) coming from the same answer as the counts, so
  a number and the squiggles beside it cannot disagree.
* The overview ruler behaviour the current component has.
* The reads are quiet: a refusal, an unreachable API, a hub that is not there
  each store one short reason in the field and raise nothing —
  `EditorNoticeStack` stays reserved for write refusals.
* Ported tests: `editorDiagnostics.test.ts`, `editorDiagnosticsTriggers.test.ts`,
  `editorDiagnosticsWiring.test.ts`, `editorStatusBar.test.ts`.
* `editorDiagnosticsSweep.test.js` is **not ported**. Its five questions become
  lint rules or store-level invariants: no stream in the feature (FE-05 already
  covers `EventSource`/`WebSocket`/`getReader`), no second interval or animation
  frame, the status question spelled in one file only, the diagnostics question
  spelled in one file only, and one severity-counting function. Add the two
  "spelled in one file only" rules to the FE-05 plugin if they are not covered,
  and say in the commit body which of the five became which rule.

## Files touched

`web-next/src/features/editor/diagnostics/**`, `web-next/src/store/diagnostics.ts`,
`web-next/tests/{editorDiagnostics,editorDiagnosticsTriggers,editorDiagnosticsWiring,editorStatusBar}.test.tsx`,
`web-next/eslint-local-rules/**` (only if the two single-spelling rules are needed).

## Rules it must not break

* The three states are never confused, and `unknown` with no request in flight is
  still **not** clean.
* The status bar's buffer fields are **absent, not stale**, for a diff tab, a
  preview or an empty pane.
* One poll owner; no second timer, no second mechanism beside the debounce, no
  second severity count.
* The counts and the Monaco markers come from one answer.
* The bar's reads never raise and never push a notice.
* Density: the status bar is one of the four dense surfaces, and its text is the
  11–12 px DESIGN-SYSTEM §2.1 warns is thin against the default dark
  `text.secondary` — that is a Phase 0 contrast check (FE-50), not a licence to
  hard-code a colour here. Colour stays by role.

## Depends on

FE-05, FE-30, FE-35.

## Done when

* `npm run test` passes for the four ported suites, same case count as the
  originals.
* A test drives all three states and proves `unknown` never renders as "no
  problems".
* `npm run lint` fails on a second `setInterval` in the feature and on a second
  spelling of the status/diagnostics action (prove both, note them in the commit
  body).
* `npm run typecheck` exit 0.
* One commit made, then this file moved to `todos/done/`.
