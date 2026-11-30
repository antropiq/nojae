# FE-34 — Tab strip and editor area: buffers, close, read-only gate

## Context

The Editor's centre-top. The tab strip is **not** a Material `Tabs` component
(DESIGN-SYSTEM §6: "`Tabs` fights the overflow behaviour this app needs") — it is
a scrollable list with the wheel-to-horizontal hook ported in FE-16. The editor
area is where invariant 4 is enforced: the pane is read/write only while the chat
is idle.

Read before starting: `docs/frontend/DESIGN-SYSTEM.md` §6 (the tab strip row) and
§1 Editor (each tab remembers its scroll line and caret; Editor writes are
browser-only and refused while a reply streams); `docs/frontend/ARCHITECTURE.md`
§2 (`buffers/`: `TabStrip`, `EditorArea`, `MonacoEditor`, `MonacoDiffViewer`),
§5 invariants 4, 7, 8; and the sources: `web/src/components/EditorArea.vue`,
`web/src/composables/useEditorFiles.js` (the `requestCloseTab` and the
read-only rule — "EditorArea owns that rule"), `web/src/lib/tab-strip-wheel.js`,
plus `web/tests/editorTabStripShape.test.js`, `web/tests/tabStripWheel.test.js`,
`web/tests/useEditorWrite.test.js`, `web/tests/useEditorWriteMatrix.test.js`,
`web/tests/useEditorFilesPreview.test.js`.

## Deliver

* `web-next/src/features/editor/buffers/TabStrip.tsx` — a scrollable list of
  open buffers with the wheel-to-horizontal hook, the dirty marker, the close
  affordance, and middle-click / keyboard close where the current app offers it.
  Not MUI `Tabs`.
* `EditorArea.tsx` — the pane host: the active buffer, the read-only gate
  (`phaseInFlight` from FE-13 — the pane is read/write only while the chat is
  idle), the three non-text cases (binary, over the size cap, no buffer open) as
  a message in the pane rather than a tab, and the preview tab kind rendering
  through the one renderer the app owns (FE-14).
* The close path: `requestCloseTab` is the only way a tab closes, and a dirty
  buffer is answered honestly before it goes.
* The per-tab scroll line and caret come from the store (FE-30), so a tab switch
  restores them.
* Ported tests: `editorTabStripShape.test.tsx`, `tabStripWheel.test.ts`,
  `useEditorWrite.test.ts`, `useEditorWriteMatrix.test.ts`,
  `useEditorFilesPreview.test.ts`.

## Files touched

`web-next/src/features/editor/buffers/{TabStrip,EditorArea}.tsx`,
`web-next/tests/{editorTabStripShape,tabStripWheel,editorWrite,editorWriteMatrix,editorFilesPreview}.test.tsx`.

## Rules it must not break

* Invariant 4: writes are refused while a reply streams, and the refusal is the
  current app's message, not a new one.
* Invariant 7: this subtree is the only place that may import Monaco and xterm.
* `dirty` is the record's, computed against the baseline it was read with — not
  Monaco's own flag, which is lost when the pane reuses one model across buffers.
* The tree's `selected` and the pane's `active` stay separate (FE-30).
* The tab strip's overflow behaviour is the point of not using `Tabs`: do not
  "simplify" it into a Material tab bar.
* Density: the tab strip is one of the four dense surfaces (DESIGN-SYSTEM §2).
* No file over 1 000 lines.

## Depends on

FE-16, FE-30, FE-31.

## Done when

* `npm run test` passes for the five ported suites, same case count as the
  originals.
* The write matrix test still covers every (state, action) pair the original
  enumerated — put the pair count in the commit body.
* A tab switch restores scroll line and caret; a wheel over the strip scrolls it
  horizontally.
* `npm run typecheck`, `npm run lint` exit 0.
* One commit made, then this file moved to `todos/done/`.
