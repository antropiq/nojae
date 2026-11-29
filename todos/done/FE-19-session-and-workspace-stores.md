# FE-19 — Session and workspace stores: the tab's own folder, no URL

## Context

Phase 2 opens with the two Zustand slices everything else reads. The workspace
rule is the one the current code argues for at length: a tab's folder lives in
`sessionStorage`, the address bar is **never** touched, and two tabs on the same
address may be on two different folders. This is also where `withWorkspace(url)`
dies: the workspace becomes part of the query key (FE-06).

Read before starting: `docs/frontend/ARCHITECTURE.md` §3.2 (session state →
Zustand, and the table showing what each of the ten `register*` hooks becomes),
§7 (no router), §2 (`store/session.ts`, `store/workspace.ts`);
`docs/frontend/API-CONTRACT.md` §5 (workspace-scoped vs install-scoped keys);
`docs/frontend/DESIGN-SYSTEM.md` §1 App-wide; and `web/src/composables/useWorkspaceSession.js`
— read its whole header comment: the storage choice and its reasons, the two
keys, the "canonical text the server answered, never what was typed" rule, the
"the refusal is an answer, shown verbatim, the previous folder stays" rule, and
the "no cross-tab machinery" rule. Also `web/tests/useWorkspaceSession.test.js`
and `web/tests/useWorkspaceSwitch.test.js`.

## Deliver

* `web-next/src/store/session.ts` — extend FE-02's slice: `activeView`, the
  panel widths the splitter hook persists, the left column's visibility, and
  whatever the WorkBench layout needs (the caret column state, FE-25).
* `web-next/src/store/workspace.ts` — the tab's folder: the canonical value, the
  field's in-edit value (two slots on purpose, so a canonicalised path does not
  leave the Set button spuriously enabled), the loading/saving flags, the
  server's error sentence kept verbatim, `loadWorkspace()`, `setWorkspace()`.
  Storage: `sessionStorage`, keys `nojae:workspace` and `nojae:agent` named in
  one place.
* The reads go through TanStack Query with the keys from FE-06: `GET /api/workspace`
  and the `POST` that sets it as a mutation. Changing the workspace invalidates
  the **workspace-scoped key group** and nothing else (API-CONTRACT §5) — that
  replaces `registerReRootHandler`.
* Boot order preserved from `web/src/App.vue`: the two installation-scoped reads
  first (they need no folder), then `await loadWorkspace()`, then the
  workspace-scoped hub reads. A tab whose folder has gone away still gets the
  install-scoped ones, and a folder that has gone away is **reported, not
  repaired**.
* Ported tests: `useWorkspaceSession.test.ts` (behavioural half),
  `useWorkspaceSwitch.test.ts`.

## Files touched

`web-next/src/store/session.ts`, `web-next/src/store/workspace.ts`,
`web-next/src/app/App.tsx`, `web-next/tests/{workspaceSession,workspaceSwitch}.test.ts`.

## Rules it must not break

* Invariant 6: no query string, no hash, no `history.replaceState`, no router.
  The FE-05 rule must be green.
* **No cross-tab machinery**: no `storage` listener, no broadcast channel, no
  polling. Two tabs on one folder are last-write-wins with a stale tree until the
  user refreshes — that is the accepted behaviour, do not "improve" it.
* `localStorage` never holds a tab key. That is the invariant the Python suite
  guards (`tests/test_workspace_acceptance.py`), and it is why FE-48 must keep
  that scan honest.
* `state.workspace` holds the **canonical** text the server answered, never what
  was typed.
* No `register*` wiring layer: a slice that needs another's answer selects it.

## Depends on

FE-02, FE-06, FE-16.

## Done when

* `npm run test` passes for the two ported suites, same case count as the
  originals.
* Two browser tabs on the same URL can be set to two different folders, and
  neither address changes (check by hand, note it in the commit body).
* A reload returns a tab to its folder; a new tab lands on the installation
  folder; a folder that has gone away shows the server's sentence and keeps the
  previous folder.
* `npm run typecheck`, `npm run lint` exit 0.
* One commit made, then this file moved to `todos/done/`.
