# FE-40 — Editor LSP wiring: the shared-server rule

## Context

The code pane is served by the **same** LSP servers the WorkBench tools use, so a
server switched off in the Tools panel is a dead `Ctrl`+click in the Editor. That
is an interaction principle (DESIGN-SYSTEM §1 Editor), and it is the one thing
most likely to be quietly broken by a rewrite that wires the editor to its own
connection.

Read before starting: `docs/frontend/DESIGN-SYSTEM.md` §1 Editor (the shared
server rule); `docs/frontend/ARCHITECTURE.md` §2 (`features/editor/`), §5
invariants 3 and 4; `docs/frontend/API-CONTRACT.md` §2 (`POST /api/lsp/query`,
`GET /api/lsp/log`) and §5 (the hub reads are **install-scoped** for the list,
workspace-scoped for the panel snapshot); and the sources:
`web/src/composables/useEditorLsp.js` (read its header: one answer for one
gesture, and an older in-flight answer dropped on purpose — that is right for
`Ctrl`+click and wrong for the diagnostics loop, which is why FE-38 has its own
slot), `web/src/lib/monaco-lsp.js` (FE-17's port),
`web/tests/useEditorLsp.test.js`, `web/tests/editorLspWiring.test.js`,
`web/tests/monacoEditorLsp.test.js`, `web/tests/monacoLspUri.test.js`.

## Deliver

* `web-next/src/features/editor/lsp/` — the wiring that registers the LSP-backed
  Monaco features: definition (`Ctrl`+click), hover, references, and the URI
  mapping the current `monacoLspUri` test pins.
* The gesture slot: one answer per gesture, an older in-flight answer dropped on
  purpose — the current contract, kept as it documents itself.
* The gate: a server that is off in the Tools panel (FE-26's hub state) is dead
  here too, and the Editor says so rather than hanging.
* The reads go through `POST /api/lsp/query` with the same envelope the current
  code uses; the route and the envelope are untouched.
* Ported tests: `useEditorLsp.test.ts`, `editorLspWiring.test.ts`,
  `monacoEditorLsp.test.ts` (behavioural half — its marker-owner scan becomes a
  lint rule or a deliberate drop, per MIGRATION-PLAN §8), `monacoLspUri.test.ts`.

## Files touched

`web-next/src/features/editor/lsp/**`,
`web-next/tests/{useEditorLsp,editorLspWiring,monacoEditorLsp,monacoLspUri}.test.tsx`.

## Rules it must not break

* One owner per mechanism: the marker feed belongs to FE-38's diagnostics answer,
  the gesture answer belongs here, and neither counts severities on its own.
* The Editor never opens its own language server: the hub is the WorkBench's and
  the Settings' server, reached through `/api/lsp/query`.
* Everything here stays inside the lazy Editor subtree (invariant 7).
* Editor writes stay browser-only (invariant 4) — an LSP edit (rename, code
  action) must go through the same guarded save path as a typed edit, not around
  it.
* No second spelling of the query action (FE-38's lint rule).

## Depends on

FE-17, FE-26, FE-35, FE-38.

## Done when

* `npm run test` passes for the four ported suites, same case count as the
  originals.
* Against a real backend with a language server on: `Ctrl`+click jumps to a
  definition, hover shows, references list. With that server switched off in the
  Tools panel, the same gesture is dead in the Editor and says so (record both
  outcomes in the commit body).
* `npm run typecheck`, `npm run lint` exit 0.
* One commit made, then this file moved to `todos/done/`.
