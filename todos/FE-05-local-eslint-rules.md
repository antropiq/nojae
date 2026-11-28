# FE-05 — Local ESLint rules that replace the 27 source-reading tests

## Context

Decision 5: the architectural invariants stop being enforced by tests that read
source files as text, and become ESLint rules that fire while you type. This is
the task that makes every later task's `npm run lint` mean something.

Read before starting: `docs/frontend/ARCHITECTURE.md` §5 (the 11 invariants) and
§6 (the rule table, the tooling constraint, and which three rules need a
hand-written plugin); `docs/frontend/MIGRATION-PLAN.md` §8 (the triage: 9 files
are pure source-reading, 18 mix behaviour with structure); and
`web/tests/editorDiagnosticsSweep.test.js` — the clearest example of the
mechanism being replaced, including its comment-stripping trick that shows why
grep-based enforcement is fragile.

## Deliver

`web-next/eslint-local-rules/` — a small local plugin, wired into
`web-next/eslint.config.mjs` — plus the stock rules from the ARCHITECTURE §6
table:

| Rule | Enforces |
|---|---|
| `no-restricted-imports` / `no-restricted-globals` | `EventSource`; `WebSocket` **except inside `features/editor/terminal/`** — both are browser globals, so use the core rule that fits a global rather than an import |
| local rule | `.getReader(` outside `shared/stream/` |
| `no-restricted-syntax` on `CallExpression` | `fetch(` outside `shared/api/` and `shared/stream/` |
| `no-restricted-syntax` | `history.replaceState`, `history.pushState`, `location.hash =` |
| `no-restricted-imports` with `patterns` | `monaco-editor` and `@xterm/*` outside `features/editor/` |
| `no-restricted-imports` with `patterns` | any import of `features/editor/**` from outside it (the WorkBench must not reach the lazy subtree, not even for a type) |
| `no-restricted-imports` with `patterns` | feature A importing feature B's internals — only `store/` and `shared/` are shared |
| local rule | markdown reaching the DOM without the sanitizer (a required wrapper, not a ban on raw `innerHTML`) |
| local rule | a string literal whose value is a **private-use code point**, outside the terminal's font stack |

Three of those are hand-written rules (ARCHITECTURE §6 names them: `getReader`
ownership, the sanitizer being *required*, and the PUA range, which matches a
literal's *value*). Each gets a message that names the decision it protects —
the PUA one especially: ARCHITECTURE §6 says it is the rule worth writing first
because it is the only one that stops something from coming back.

Unit-test the plugin with `RuleTester` (or the ESLint 9/10 equivalent): valid and
invalid cases per rule. That is a normal test, not a source-reading test.

Also add the ESLint config entries that keep the config honest: the React hooks
rules on, and the local rules applied to `src/**` only.

## Files touched

`web-next/eslint-local-rules/**`, `web-next/eslint.config.mjs`,
`web-next/tests/eslint-local-rules.test.ts` (or beside the plugin).

## Rules it must not break

* Do **not** add `eslint-plugin-import`: ARCHITECTURE §6 says the vendor-module
  boundary and the feature-boundary rule are both covered by core
  `no-restricted-imports` with `patterns`, to avoid a plugin whose semantics
  overlap ESLint's own. `no-restricted-modules` no longer exists.
* The `WebSocket` rule must allow the terminal's own socket: today
  `web/src/composables/useTerminal.js` is the one legitimate owner, and
  invariant 2 forbids a *second* one, not that one.
* Prettier stays its own command, not a lint rule (STACK §6).
* AGENTS.md: "Test cases must be written to test features, not to test wording
  or comment availability." The plugin's tests assert rule behaviour.

## Depends on

FE-01. (FE-02's folder layout helps but is not required: the rules are written
against the layout ARCHITECTURE §2 names, not against files that exist yet.)

## Done when

* `npm run lint` exits 0 on the current (near-empty) tree.
* **A deliberate violation of each rule fails `npm run lint`** — this is a
  MIGRATION-PLAN §1 exit criterion. Add each violation one at a time, confirm
  the failure and the message, then remove it. List every check and its result in
  the commit body.
* The plugin's own unit tests pass under `npm run test`.
* One commit made, then this file moved to `todos/done/`.
