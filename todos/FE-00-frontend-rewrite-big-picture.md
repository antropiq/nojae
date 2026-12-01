# Frontend rewrite — Vue/Pico → React/MUI/TypeScript

> User notes: Since there was an issue with task scheduling i have setted the web-next folder to be the current folder.
  The app is actually running with the new design. That can impact remaining tasks so adapt the work accordingly.

This lot rewrites the `web/` frontend as `web-next/`: TypeScript, React 19,
Material UI v9, TanStack Query, Zustand, Zod. It is a rewrite of **structure and
look**, not of substance: the interaction principles are the specification, the
visual design is a fresh start.

The full specification lives in five documents. **Read the section named in your
task before you write anything.** They are the source of truth; this file is the
map, not a summary of them.

| Document | What it decides |
|---|---|
| `docs/FRONTEND-MIGRATION.md` | the 9 decisions, what is kept, where the cost is |
| `docs/frontend/STACK.md` | every dependency and its version, what replaces what |
| `docs/frontend/ARCHITECTURE.md` | folder layout, the three state layers, the 11 invariants, the ESLint rules |
| `docs/frontend/API-CONTRACT.md` | the 49 endpoints, the 10 SSE frames, the Zod shape, query-key discipline |
| `docs/frontend/DESIGN-SYSTEM.md` | the MUI theme, the icon rule, the Pico removal, the fonts |
| `docs/frontend/MIGRATION-PLAN.md` | the six phases, per-phase exit criteria, the e2e gate, test triage, risks |

## Ground rules (MIGRATION-PLAN §0) — every task obeys these

1. **Parallel tree, clean cutover.** The rewrite lives in `web-next/`. `web/`
   stays untouched and running until task FE-48. **Never edit a file under
   `web/`** before FE-48: it is the reference, and it is what keeps the e2e gate
   usable.
2. **No mixed framework.** No Vue/React bridge, no component-by-component
   interop. The unit of migration is a **feature**, delivered whole.
3. **No JavaScript in the new tree.** `web-next/src` is `.ts` and `.tsx` only.
   No transitional `.jsx`.
4. **The old code is the specification.** Before porting behaviour, read the
   current file in `web/src/` and its comments. Those comments record the *why*
   — the invariants, the traps, the reasoning behind a number. They are the most
   valuable asset in `web/`.
5. **Design is frozen at the principle level.** A task may not change what a
   control does or what a message says. It may change how it looks entirely.
6. **`AGENTS.md` is user-owned: never edit it.** `README.md` is edited only by
   FE-49.

## Project rules that bind this lot (from `AGENTS.md`)

* "Always stick to the KISS principle." / "Use intuitive names for files and
  folders."
* Comments and docstrings: short, clarifying only, never documentation, and
  **"must not reference any plan (chapters, line numbers, dated features,
  etc.)"**. Do not write `// per ARCHITECTURE §3.4` in shipped code.
* **"File size must not exceed 1000 lines."** Four files in `web/` already
  break it; decision 7 splits them **during** the move, not after.
* Test cases: "Must be written to test features, not to test wording or comment
  availability. Must run fast." And: **"Never run all test suites unless the
  user asks you to do so"** — run only the tests inside your own task's
  perimeter.
* If you believe a bug exists, report it in `bugs.md`. Do not fix it.

## The 11 invariants (ARCHITECTURE §5)

Each task in the affected area must not break these. They are enforced by the
local ESLint rules built in FE-05, not by source-reading tests.

1. One stream owner — exactly one module reads a response body; no component
   calls `getReader()`.
2. No `EventSource`, no `WebSocket` — except the terminal's own socket inside
   `features/editor/terminal/` (that one is legitimate today:
   `web/src/composables/useTerminal.js`).
3. One poll owner — terminal and diagnostics each have one timer, one module.
4. Editor writes are browser-only, and refused while a reply streams.
5. The workspace field name is written once — `queryKeys` in the target.
6. The URL bar is never touched: no query string, no hash, no
   `history.replaceState`. There is **no router** (ARCHITECTURE §7).
7. The default tab never downloads the Editor chunk — the WorkBench must not
   import Monaco or xterm, not even for a type.
8. Both views stay mounted: `display: none`, never conditional rendering.
   `{view === 'editor' && <EditorView/>}` kills the shell session.
9. Every markdown render goes through the sanitizer (DOMPurify).
10. Chat image validation mirrors the backend — a shared Zod schema, not a
    comment.
11. Nerd Font is the exception, not a source: no private-use code point anywhere
    in `src/` outside the terminal's font stack.

## Target folder layout (ARCHITECTURE §2)

```
web-next/src/
  main.tsx
  app/        App.tsx, providers.tsx, theme/, pre-paint.ts
  shared/     api/ (client.ts, keys.ts, schema/), stream/ (frames.ts, reader.ts,
              reasoning-buffer.ts), render/, domain/, hooks/
  store/      workspace, session, chat, composer, batch, editor, notices, …
  features/   workbench/, editor/, settings/
```

Naming: `kebab-case` for files, `PascalCase` for components.

## The `data-testid` convention (MIGRATION-PLAN §7.1)

Shape `<feature>-<role>[-<qualifier>]`, kebab-case, on the element the user acts
on or whose state is asserted. Four rules: names describe the user's word, never
a Material class, prefer role+name and add a testid only where that is
ambiguous, and a testid is a contract — renaming one means editing the specs in
the same change. Unit tests use the same names as the e2e specs.

## Task numbering and phase map

| Tasks | Phase (MIGRATION-PLAN) | Deliverable |
|---|---|---|
| FE-01 → FE-10 | Phase 0 — Foundation | scaffold, theme, lint rules, api/stream core, icon probe, e2e harness |
| FE-11 → FE-18 | Phase 1 — `shared/` | the 22 `lib/*.js` files as TypeScript |
| FE-19 → FE-29 | Phase 2 — WorkBench | stores, conversation, composer, tools, meters, batch |
| FE-30 → FE-41 | Phase 3 — Editor | tree, buffers, Monaco, terminal, diagnostics, search |
| FE-42 → FE-47 | Phase 4 — Dialogs | settings, agents, helpers, wizard |
| FE-48 → FE-50 | Phase 5 — Cleanup and cutover | promote `web-next/`, docs, final gate |

Within a phase, tasks are ordered by dependency; a task lists the task numbers
it needs. Tasks marked as parallel-safe can run concurrently with their
neighbours.

## How every task ends

1. Run the checks your task names (frontend unit tests for the files you
   touched, `npm run typecheck`, `npm run lint`). Do **not** run the whole
   Python suite unless your task says so.
2. `git add` the files you touched and **create one commit** with a short
   message describing the perimeter you completed (e.g.
   `web-next: SSE frame union and stream reader`). One commit per task.
3. Only then move your task file into `todos/done/`.

A task is not done if the build, the type-check or the lint gate is red, or if
the commit is missing.

## Non-negotiable quality gates (STACK §9, ARCHITECTURE §10)

* `npm run build` runs `tsc --noEmit && vite build`. That is not negotiable —
  it is how the old tree came to type-check only 54 `.js` files.
* One `tsconfig.json` covering `src`, `tests` and `e2e`, with `strict`,
  `noUncheckedIndexedAccess`, `noImplicitOverride`, `exactOptionalPropertyTypes`,
  `isolatedModules`, `jsx: react-jsx`.
* `npm run lint` runs ESLint 10 (flat config) with the local rules active.
* Prettier is its own command, not a lint rule.
* `@picocss/pico` is absent from the dependency tree from FE-01 onwards
  (decision 4 — no Pico/Emotion cohabitation at any point).

## What is deliberately out of scope (MIGRATION-PLAN §10)

Any UX change beyond the visual language; backend changes including
`response_model`; refining the colour palette (decision 9: MUI's stock light and
dark palettes ship unmodified — but colour is only ever reached through a
*role*, so the later refinement is a theme edit); Monaco using a Nerd face
(it keeps plain JetBrains Mono, DESIGN-SYSTEM §4.5); routing and deep links;
mobile or narrow-viewport layouts.

## The two traps most likely to cost a rewrite

* **The streaming path** (ARCHITECTURE §3.4). The old code mutates the
  transcript in place; in React that renders nothing. Coalescing stays in the
  store, each flush produces a new immutable transcript reference, and a
  `MessageCard` subscribes to its own message by id.
* **The retry budget** (API-CONTRACT §7, ARCHITECTURE §11). The browser retries
  **transport failures only**. The `--network-max-retry` budget sits between the
  server and the model endpoint; a frontend retry on top doubles it and corrupts
  the batch lot's outcome accounting.
