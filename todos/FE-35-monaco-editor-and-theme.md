# FE-35 — `MonacoEditor.tsx` and the custom Monaco theme derived from MUI

## Context

`MonacoEditor.vue` is 953 lines and ARCHITECTURE §4 splits it during the move
into `MonacoEditor.tsx` + `use-monaco-models.ts` + `use-monaco-view-state.ts`.
The wrapper changes; Monaco itself does not (STACK §2). This task also lands the
Monaco theme: `monaco-pico.css` is deleted and replaced by **one custom Monaco
theme derived from the MUI palette**, because Monaco's built-in `vs` / `vs-dark`
will not match a Material surface.

Read before starting: `docs/frontend/DESIGN-SYSTEM.md` §5 (the Monaco theme, the
~60-line target, and the two renamed readers whose **purpose is preserved**: a
Monaco surface must not drift from the rest of the UI's monospace text, and the
value must be read at mount and re-read on every change because an editor can be
created long after boot), §4.5 (Monaco keeps plain JetBrains Mono), §2.1 (the
theme must expose enough of its palette as CSS variables for the Monaco theme to
be derived from it — that is the bug `monaco-surface.js:46` documents today);
`docs/frontend/ARCHITECTURE.md` §4 (the split), §2 (`buffers/MonacoEditor`);
`docs/frontend/STACK.md` §2 and §5 (the manual worker setup stays, no Monaco
Vite plugin); and the sources: `web/src/components/MonacoEditor.vue`,
`web/src/lib/monaco-surface.js` (FE-17's port), `web/src/styles/monaco-pico.css`,
plus `web/tests/monacoDiagnostics.test.js`, `web/tests/monacoRevealClamp.test.js`,
`web/tests/monacoEditorLsp.test.js`, `web/tests/probe-monaco.test.js`.

## Deliver

* `web-next/src/features/editor/buffers/MonacoEditor.tsx` — the React wrapper:
  create and dispose the view, keep the manual worker wiring FE-17 ported,
  expose the methods the rest of the feature calls (reveal, focus, model
  swap). Split the model handling into `use-monaco-models.ts` and the
  per-buffer view state (scroll, caret) into `use-monaco-view-state.ts`.
* `web-next/src/features/editor/monaco-theme.ts` — one custom Monaco theme
  registered for light and dark, derived from the MUI palette (via the theme's
  CSS variables), plus a small Emotion block for the DOM widgets Monaco cannot
  theme (find/replace, the suggest widget, the hover). Target is roughly 60
  lines, not 4 902.
* The two renamed readers from FE-17 wired in: the font family comes from the
  MUI theme token (plain JetBrains Mono), the scheme mapping reads the
  `data-theme` attribute, and both are re-read on change.
* The reveal clamp behaviour (the current `monacoRevealClamp` test) ported.
* Ported tests: `monacoDiagnostics.test.ts`, `monacoRevealClamp.test.ts`,
  `monacoEditorLsp.test.ts` (behavioural halves), and the Monaco probe
  (`probe-monaco.test.js`) if it still earns its place.

## Files touched

`web-next/src/features/editor/buffers/MonacoEditor.tsx`,
`web-next/src/features/editor/{use-monaco-models,use-monaco-view-state,monaco-theme}.ts`,
`web-next/tests/{monacoDiagnostics,monacoRevealClamp,monacoEditorLsp}.test.tsx`.

## Rules it must not break

* The worker wiring is the ported one. No Monaco Vite plugin, no change to how
  workers are created (STACK §5: it "is one of the things that must not
  regress").
* No Nerd face for Monaco (DESIGN-SYSTEM §4.5, decision 3). No PUA code point
  (invariant 11).
* The editor and the UI must not drift: one source for the monospace family and
  one for the colour scheme, both read at mount and re-read on change.
* Monaco and xterm stay inside the lazy subtree (invariant 7).
* The pane reuses one model across buffers, which is why `dirty` is the record's
  (FE-30). Do not reintroduce a per-buffer model assumption that loses it.
* The three diagnostic states (FE-38) stay distinguishable — Monaco's markers
  come from the bridge, not from a second source.
* No file over 1 000 lines: the split above is the reason.

## Depends on

FE-17, FE-30, FE-34.

## Done when

* `npm run test` passes for the ported Monaco suites, same case count as the
  originals.
* Switching light/dark re-themes a **live** editor without a reload, and the
  editor's monospace text matches the UI's.
* `wc -l` shows no file over 1 000 lines in the split.
* `npm run build`, `npm run typecheck`, `npm run lint` exit 0.
* One commit made, then this file moved to `todos/done/`.
