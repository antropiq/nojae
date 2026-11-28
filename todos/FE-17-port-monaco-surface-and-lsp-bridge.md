# FE-17 — Port the Monaco surface and the LSP bridge to TypeScript

## Context

`lib/monaco-surface.js` and `lib/monaco-lsp.js` are pure Monaco code with no Vue
in them, and STACK §2 says they are ported to TypeScript and used as-is. They
are also two of the things most likely to regress: the worker wiring in
`monaco-surface.js` is already correct and must not change, and the language
map is what keeps Monaco's grammar choice and the tree's icon choice
independent.

Read before starting: `docs/frontend/STACK.md` §2 (the port list, and "Monaco
keeps its current manual worker setup… No Monaco Vite plugin is introduced");
`docs/frontend/DESIGN-SYSTEM.md` §4.5 (Monaco keeps plain JetBrains Mono) and §5
(the Monaco theme derived from MUI, and the drift bug `monaco-surface.js:46`
documents); `docs/frontend/MIGRATION-PLAN.md` §2 (the `monacoLanguageMap` test is
in this phase) and §9 risk 5; and the sources: `web/src/lib/monaco-surface.js`,
`web/src/lib/monaco-lsp.js`, `web/tests/monacoLanguageMap.test.js`,
`web/tests/monacoLsp.test.js`, `web/tests/monacoLspUri.test.js`.

## Deliver

* `web-next/src/features/editor/monaco-surface.ts` — the worker wiring, the
  language map, and the font-family/theme readers. **The worker setup is copied,
  not redesigned.**
* `web-next/src/features/editor/monaco-lsp.ts` — the bridge between Monaco and
  the `/api/lsp/query` hub, ported unchanged in behaviour.
* Rename the two Pico-coupled helpers, keeping their purpose (DESIGN-SYSTEM §5):
  `monoFontFamily()` reads the **MUI theme token** (plain JetBrains Mono), and
  the theme mapping reads the `data-theme` attribute. Both are read at mount and
  re-read on every change, because an editor can be created long after boot.
  The actual custom Monaco theme is FE-35's job; here, only the readers.
* Ported tests: `monacoLanguageMap.test.ts`, `monacoLsp.test.ts`,
  `monacoLspUri.test.ts`.

## Files touched

`web-next/src/features/editor/{monaco-surface,monaco-lsp}.ts`,
`web-next/tests/{monacoLanguageMap,monacoLsp,monacoLspUri}.test.ts`.

## Rules it must not break

* These two modules live **inside `features/editor/`**: the FE-05 rule forbids
  importing `monaco-editor` outside that subtree, and invariant 7 says the
  WorkBench must never reach it, not even for a type.
* No Monaco Vite plugin. No change to the worker wiring.
* No Nerd face for Monaco (DESIGN-SYSTEM §4.5, decision 3). No PUA code point
  (invariant 11).
* The language map stays independent of the icon table: the backend's
  `LANGUAGE_BY_EXTENSION` says which grammar Monaco gets and is deliberately
  coarse; an icon answers a different question.
* No `any` except at a documented boundary — Monaco's own types are the usual
  place a boundary comment is needed.

## Depends on

FE-01, FE-03, FE-05, FE-11.

## Done when

* `npm run test` passes for the three ported suites, same case count as the
  originals.
* `npm run typecheck` and `npm run lint` exit 0, and importing `monaco-editor`
  from `shared/` fails lint.
* `grep -rn "pico" web-next/src` still returns nothing.
* One commit made, then this file moved to `todos/done/`.
