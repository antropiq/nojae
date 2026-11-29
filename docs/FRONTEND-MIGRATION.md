# Frontend — TypeScript, React and Material UI

The current `web/` frontend is being rewritten. This document is the entry
point: why, what was decided, and where the detail lives.

It is a specification of the **target**, not a migration tutorial. It is meant
to be declined into task items, so each sub-document ends with acceptance
criteria that a single task can be checked against.

---

## 1. Why

The frontend has outgrown the way it is written. Three facts, all measured on
the current tree rather than felt:

**The typing is decorative.** `web/jsconfig.json` sets `checkJs: true`, but
`npx tsc --noEmit -p jsconfig.json` type-checks **the 54 `.js` files in `src/`
and nothing else**. The 40 `.vue` components and the 90 test files are outside
the type program entirely — `tsc` cannot read a `.vue` file at all. So the two
places where the app is most fragile — the SSE frame handling and the 39 `fetch`
call sites — are the two places nothing checks.

The contract with the backend is therefore maintained as prose. `useChat.js:109`
carries the comment *"Must mirror the backend ChatImageUrl validation
(routes.py)"*. That is a duplicated contract held together by a sentence.

**The "vanilla JS" problem is really an unconstrained-JS problem.** The code is
careful and well commented. But every architectural invariant is defended by a
test that reads source files as text. 27 of the 90 test files do this. Example
from `editorDiagnosticsSweep.test.js`:

```js
expect(code, file).not.toContain('EventSource')
expect(code, file).not.toContain('WebSocket')
expect(code, file).not.toContain('getReader(')
```

The rule behind those tests is sound — one owner per mechanism, no second
stream, no second poll. The enforcement is not: it is blind to renames, and it
fails at the wrong moment.

**The state singletons needed a manual wiring layer.** To avoid circular imports
between global-state modules, the app grew ten registries:
`registerBatchGuard`, `registerChatBusyGuard`, `registerSettingsAutoSaveFlush`,
`registerReRootHandler`, `registerCreateChord`, `registerDeleteChord`,
`registerRenameChord`, `registerRefreshChord`, `registerPaneFocus`,
`registerDraftInput`. A forgotten `register*` call is a silently dead feature.

And the project's own file-size rule is already broken: `useChat.js` 1 758
lines, `useEditorFiles.js` 1 463, `useAppShell.js` 1 215, `useAgentModes.js`
1 182 — four files over the 1 000-line ceiling.

## 2. What is kept, and why that matters

This is a rewrite of the **structure and the look**, not of the substance. The
current frontend already made several correct calls that carry straight over:

| Kept | Why |
|---|---|
| Vite, Vitest, Playwright | Already modern. Nothing to gain from changing them. |
| Monaco 0.57, xterm 6 + addons | Framework-agnostic. Only the wrapper changes. |
| marked, highlight.js, KaTeX, mermaid, DOMPurify | The render layer is pure functions over strings. |
| `lib/` — 22 files, 1 986 lines of pure logic | Portable. This is the trust base for the rewrite. |
| The three-layer split (pure lib / state module / view) | Transposes directly onto React. |
| The 14 Playwright specs | They drive the app through the DOM, so they can gate the rewrite. |
| The self-hosted Nerd Font **terminal** subset | The one case no icon library can cover — see [DESIGN-SYSTEM §4.4](frontend/DESIGN-SYSTEM.md). |
| The no-router rule | See [ARCHITECTURE §7](frontend/ARCHITECTURE.md) — this is a product decision, not an omission. |

## 3. Decisions taken

Recorded here so nobody re-opens them in a task.

| # | Decision | Choice |
|---|---|---|
| 1 | Scope | Rewrite **functionally identical at the level of interaction principles**. No Pico design, colours or metrics are carried over. The new visual design is purely React + Material UI + Material Icons. |
| 2 | API contract | **Zod schemas in the frontend now**, validated at runtime on every response. OpenAPI generation stays as a later, separate backend step. |
| 3 | Icons | **Nerd Font only where nothing else can work.** In practice: the terminal pane, because a shell prompt emits private-use glyphs no SVG layer can intercept. The file tree and the focus gutter move to SVG icons. |
| 4 | Pico | **Removed at the foundation step.** No Pico/Emotion cohabitation at any point. |
| 5 | Structural tests | **Converted to local ESLint rules.** |
| 6 | E2E | The 14 Playwright specs are the non-regression gate. A `data-testid` convention is introduced to make them survive the rewrite. |
| 7 | Oversized files | Split **during** the move, not after. |
| 8 | Continuity | None required — the app is not in production. A parallel `web-next/` with a clean cutover is allowed. |
| 9 | Palette | **MUI's stock light and dark palettes, unmodified.** Refining the palette is a later, separate effort. |

Two consequences of decision 1 worth stating plainly, because they change the
shape of the work:

- The **UI principles** are the specification to preserve: what is on screen,
  what each control does, what each gesture means, what each message says.
- The **visual design** is a fresh start: spacing, type scale, colour, elevation,
  density, corner radii, icon set. Nothing from `theme.css` is a reference.

## 4. The target at a glance

```
Language    TypeScript 5.9, strict, no JS in src/
Framework   React 19
UI          Material UI v9 + Emotion + Material Icons
            SVG icons for file types (material-icon-theme)
State       TanStack Query v5 (server) + Zustand v5 (session) + local React state
Contract    Zod v4, one schema module per API area
Editor      Monaco 0.57 (unchanged), wrapped in a React component
Terminal    xterm 6 + fit + web-links (unchanged)
Render      marked + highlight.js + KaTeX + mermaid + DOMPurify (unchanged)
Routing     none — active view is a store field
Build       Vite 8 + @vitejs/plugin-react
Tests       Vitest 5 + Testing Library + user-event; Playwright unchanged
Quality     tsc --noEmit inside build, ESLint 10 flat + local rules, Prettier
```

Detail lives in these documents:

- [STACK.md](frontend/STACK.md) — every dependency, its version, and what
  replaces what.
- [ARCHITECTURE.md](frontend/ARCHITECTURE.md) — folder layout, the three state
  layers, the file-size rule, the ESLint invariants.
- [API-CONTRACT.md](frontend/API-CONTRACT.md) — the 49 endpoints, the 10 SSE
  frames, the Zod schema shape, the query-key discipline.
- [DESIGN-SYSTEM.md](frontend/DESIGN-SYSTEM.md) — the MUI theme, the icon
  rule, the Pico removal, the fonts.
- [MIGRATION-PLAN.md](frontend/MIGRATION-PLAN.md) — the six phases, per-feature
  acceptance criteria, and the exit criteria for the whole effort.
- [TESTIDS.md](frontend/TESTIDS.md) — the `data-testid` convention the specs are
  written against, and the ids the shell already uses.

## 5. Where the real cost is

Reading the current tree changes this estimate, so it is stated up front.

The expensive part is **not** React. It is that Pico is the load-bearing wall of
the interface. `theme.css` is 4 902 lines layered on Pico's semantic elements,
and the components lean on that: `article`, `dialog`, `details`, `nav`, bare
`button`. Removing Pico means re-skinning all 40 components, and decision 1
means doing it from scratch rather than porting.

Rough split of the work, by surface:

| Surface | Current size | Nature of the work |
|---|---|---|
| `lib/` | 1 986 lines | Port to TS. Mechanical. |
| `composables/` | 13 329 lines | Re-split into stores + queries + hooks. Design work. |
| `components/` | 9 737 lines | Rewrite. Design work. |
| `styles/` | 4 998 lines | Discard, rebuild as a MUI theme. Design work. |
| Icons | 257-line generated table + 3 font faces + a Python generator | Decision 3: one face kept, two retired, the tree mapping rewritten to SVG. Small in lines, but it is new work the first draft of this spec did not have. |
| `tests/` | ~14 000 lines | 36 ported, 27 rewritten, 9 become lint rules, 18 split in two. |
| `e2e/` | ~2 500 lines | Kept, adapted to `data-testid`; one spec rewritten for the icon rule. |

## 6. Known gaps and open items

Recorded rather than hidden.

- **The backend declares no `response_model`.** Verified: none in
  `src/api/routes/`. So there is nothing to generate types from today, which is
  exactly why decision 2 puts Zod in the frontend first.
- **Monaco does not currently use a Nerd face.** The three Nerd faces are scoped
  to the terminal, the workspace tree and the WorkBench focus gutter
  (`web/src/fonts/nerd-fonts.css`, header comment). Monaco's `fontFamily` comes
  from `monoFontFamily()`, which reads `--pico-font-family-monospace` — plain
  JetBrains Mono. Decision 3 closes this rather than opening it: Monaco renders
  text, text needs no PUA glyph, so Monaco keeps plain JetBrains Mono
  ([DESIGN-SYSTEM.md §4.5](frontend/DESIGN-SYSTEM.md)).
- **The icon rule has consequences outside the frontend.** Retiring the tree and
  gutter faces deletes `tools/nerd_icons.py` and `tests/test_file_icons.py`, and
  rewrites the icon assertions in `web/e2e/05-workbench-focus.spec.js`. Those are
  in scope for this effort and are itemised in
  [MIGRATION-PLAN §6](frontend/MIGRATION-PLAN.md).
- **The Python test suite reaches into `web/src`.** Three files scan the frontend
  sources as text and hard-code `.js`/`.vue` suffixes and literal component paths.
  They will break at cutover, not during the rewrite — which makes them easy to
  miss. Itemised in [MIGRATION-PLAN §6.1](frontend/MIGRATION-PLAN.md).
- **`AGENTS.md` and `README.md` will go stale.** `AGENTS.md` describes the
  frontend as "Vue3 + JavaScript"; `README.md:6` says "Vue 3 in front".
  `AGENTS.md` is user-owned and will not be edited by me. Flagging both for you.
