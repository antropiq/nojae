# Target stack — dependency by dependency

Every package the rewritten frontend uses, with what it replaces. Versions are
the current registry latest, read from npm when this document was written.

## 1. Runtime

| Package | Version | Replaces | Notes |
|---|---|---|---|
| `react` | ^19.3 | `vue` ^3.5 | No `react-router`, no `next`. See ARCHITECTURE §7. |
| `react-dom` | ^19.3 | — | |
| `@mui/material` | ^9.6 | `@picocss/pico` ^2.1 | v9 ships `colorSchemes` for light/dark in one theme. |
| `@mui/icons-material` | ^9.6 | part of the Pico icon marks | Application chrome and the WorkBench gutter — see DESIGN-SYSTEM §4. |
| `material-icon-theme` | ^5.40 | the `JetBrains Mono Nerd Icons` face | File-type icons for the tree, as SVG. MIT, 1.68 MB unpacked — **consumed through a generated module, never imported whole.** See DESIGN-SYSTEM §4.3. |
| `@emotion/react` | ^11 | — | MUI's default engine. Required, not optional. |
| `@emotion/styled` | ^11 | — | |
| `@mui/x-tree-view` | ^9.18 | `WorkspaceTreeItem.vue` + hand-rolled tree | MIT package, virtualisation built in. |
| `@tanstack/react-query` | ^5.108 | `api-fetch.js`, `fetchWithRetry`, and the manual `*Loading` / `*Loaded` / `*Error` flags in `useAppShell.js` | |
| `zustand` | ^5.1 | the 31 `composables/*.js` singletons and their 10 `register*` hooks | |
| `zod` | ^4.6 | nothing — this is new | The API contract. See API-CONTRACT. |

**Deliberately not added:** `@mui/material-pigment-css`. Pigment CSS is the
direction MUI is pushing, but it changes the styling model at the same moment as
everything else changes. Emotion first; Pigment stays a separate, later,
reversible decision.

**Deliberately not added:** `@mui/x-data-grid`. The workspace tree is a tree, and
`x-tree-view` is the right primitive. The batch task list and the settings rows
are short lists. Nothing in this app needs a data grid.

## 2. Editor and terminal — unchanged

These stay exactly as they are. Only their wrapper changes from a `.vue` to a
`.tsx`.

| Package | Version | Wrapper |
|---|---|---|
| `monaco-editor` | ^0.57 | `MonacoEditor.tsx`, `MonacoDiffViewer.tsx` |
| `@xterm/xterm` | ^6.0 | `EditorTerminal.tsx` |
| `@xterm/addon-fit` | ^0.11 | inside `EditorTerminal.tsx` |
| `@xterm/addon-web-links` | ^0.12 | inside `EditorTerminal.tsx` |

`lib/monaco-lsp.js` and `lib/monaco-surface.js` are pure Monaco code with no Vue
in them. They are ported to TypeScript and used as-is.

## 3. Markdown and math — unchanged

| Package | Version |
|---|---|
| `marked` | ^18.1 |
| `marked-highlight` | ^2.2 |
| `marked-katex-extension` | ^5.1 |
| `highlight.js` | ^11.12 |
| `katex` | ^0.18 |
| `mermaid` | ^12.2 |
| `dompurify` | ^3.4 |

`lib/markdown.js`, `lib/markdown-preview.js`, `lib/hljs.js`, `lib/mermaid.js`,
`lib/markedKatexBrackets.js` port to TypeScript unchanged.

## 4. Fonts

| Package / asset | Version | Status |
|---|---|---|
| `@fontsource/inter` | ^5.3 | kept |
| `@fontsource/jetbrains-mono` | ^5.3 | kept — and it is what Monaco uses (§DESIGN-SYSTEM 4.5) |
| `web/src/fonts/jetbrains-nerd-*.woff2` (4 files, ~578 KB) | — | **kept** — the terminal face, the one unavoidable Nerd case |
| `web/src/fonts/nerd-icons-*.woff2` (2 files, 36 KB) | — | **deleted** — the tree moves to SVG |
| `web/src/fonts/nerd-ui-icons-*.woff2` (2 files, 2.4 KB) | — | **deleted** — the gutter moves to Material Icons |
| `web/src/fonts/nerd-fonts.css` | — | kept, reduced to the four terminal `@font-face` blocks; imported by the app shell instead of by `theme.css` |
| `tools/nerd_icons.py` | — | **deleted** — with two of three faces gone there is nothing left to generate |

The OFL obligations narrow rather than disappear: `OFL.txt` stays beside the four
terminal `.woff2` files and the root `NOTICE` keeps its attribution. Decision 3 is
the reason the terminal keeps a font where everything else keeps an SVG: a
job-controlling shell prompt emits private-use glyphs, the prompt is chosen
outside the app, and no component layer can substitute for them.

## 5. Build and tooling

| Package | Version | Replaces |
|---|---|---|
| `vite` | ^8.3 | kept |
| `@vitejs/plugin-react` | ^6.3 | `@vitejs/plugin-vue` ^6.0 |
| `typescript` | ^5.9 | kept, but now actually enforced |

`jsconfig.json` is deleted. One `tsconfig.json` replaces it, and it must cover
`src`, `tests` and `e2e` — the current `jsconfig.json` reaches only the 54 `.js`
files in `src/`, and that is the root of the typing problem.

Monaco keeps its current manual worker setup in `lib/monaco-surface.js`. No
Monaco Vite plugin is introduced: the worker wiring there is already correct and
is one of the things that must not regress.

## 6. Quality gates

| Package | Version | Replaces |
|---|---|---|
| `eslint` | ^10.16 | nothing — there is no linter today |
| `typescript-eslint` | ^8.74 | — |
| `eslint-plugin-react-hooks` | ^7.1 | — |
| `eslint-plugin-react-refresh` | latest | — |
| `prettier` | ^3.10 | — |

Prettier runs as its own command, not as a lint rule. ESLint 10 is flat-config
only, which is convenient: there is no legacy config to migrate. The local rules
that replace the 27 source-reading tests are written against this — see
ARCHITECTURE §6.

## 7. Tests

| Package | Version | Replaces |
|---|---|---|
| `vitest` | ^5.0 | kept |
| `jsdom` | ^30.1 | kept |
| `@vitest/coverage-v8` | ^5.0 | kept |
| `@testing-library/react` | ^16.3 | `@vue/test-utils` ^2.5 |
| `@testing-library/dom` | ^10 | transitive, pinned explicitly |
| `@testing-library/user-event` | ^14 | — |
| `@testing-library/jest-dom` | ^6 | matchers |
| `@playwright/test` | ^1.64 | kept, specs unchanged in intent |

## 8. Removed outright

| Package / file | Why |
|---|---|
| `@picocss/pico` | Decision 4: removed at the foundation step, no cohabitation. |
| `vue` | Replaced by React. |
| `@vitejs/plugin-vue` | Same. |
| `@vue/test-utils` | Same. |
| `web/src/styles/theme.css` (4 902 lines) | Decision 1: no Pico metrics carried over. |
| `web/src/styles/monaco-pico.css` | Its job is restyling Monaco's widgets to match Pico. Replaced by a Monaco theme derived from the MUI theme. |
| `web/src/fonts/nerd-icons-*.woff2`, `nerd-ui-icons-*.woff2` | Decision 3: the tree and the gutter are SVG now. |
| `tools/nerd_icons.py` | Nothing left to generate once those two faces are gone. |
| `tests/test_file_icons.py` | It holds a mapping, a subset and a `unicode-range` in step. All three are gone. |
| `web/jsconfig.json` | Replaced by `tsconfig.json`. |

## 9. Scripts

```
dev                vite
build              tsc --noEmit && vite build
preview            vite preview
typecheck          tsc --noEmit
lint               eslint .
format             prettier --write .
test               vitest run --passWithNoTests
test:watch         vitest
test:coverage      vitest run --coverage
test:e2e           playwright test --pass-with-no-tests
test:e2e:headed    playwright test --headed --pass-with-no-tests
test:e2e:report    playwright show-report
```

`tsc --noEmit` inside `build` is not negotiable. Today `checkJs` is configured
and the build never runs it, which is how the typing came to cover only the
`.js` files and none of the components.

## 10. Peer-dependency check

The versions above were read from the registry. Before Phase 0 closes,
`npm install` must be run and the peer warnings read: MUI v9, React 19, Emotion
11 and `@mui/x-tree-view` 9 have to agree, and ESLint 10 is recent enough that
plugin peers are the likeliest friction point. A conflict found there is a
finding to record, not something to silence with `--force`.
