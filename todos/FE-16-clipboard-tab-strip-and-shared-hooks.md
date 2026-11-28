# FE-16 — Port clipboard and tab-strip-wheel, and the shared hooks

## Context

The last group of Phase 1's "Misc" row, plus the five small composables that
become React hooks under `shared/hooks/` (ARCHITECTURE §2). Together they are
under 500 lines of source, and every one of them is consumed by Phase 2 or
Phase 3, so they must exist before those phases start.

Read before starting: `docs/frontend/MIGRATION-PLAN.md` §2 (the Misc row);
`docs/frontend/ARCHITECTURE.md` §2 (`shared/hooks/`: `use-auto-scroll.ts`,
`use-splitter.ts`, `use-theme.ts`, `use-session-sound.ts`, `use-tab-title.ts`);
and the sources: `web/src/lib/clipboard.js`, `web/src/lib/tab-strip-wheel.js`,
`web/src/composables/useAutoScroll.js`, `web/src/composables/useSplitter.js`,
`web/src/composables/useTheme.js`, `web/src/composables/useSessionSound.js`,
`web/src/composables/useTabTitle.js`, plus `web/tests/tabStripWheel.test.js`,
`web/tests/sessionSound.test.js`, `web/tests/useChatLayoutFocus.test.js`.

## Deliver

* `web-next/src/shared/domain/clipboard.ts`
* `web-next/src/shared/domain/tab-strip-wheel.ts`
* `web-next/src/shared/hooks/use-auto-scroll.ts`
* `web-next/src/shared/hooks/use-splitter.ts` — the splitter that serves both
  the WorkBench's collapsible left column and the Editor's tree/pane/terminal
  split (DESIGN-SYSTEM §6: "`Stack` + the splitter hook, with widths in the
  session store"). Widths go to the session store, not to component state.
* `web-next/src/shared/hooks/use-theme.ts` — reads and writes the same
  `nojae:theme` key and the `data-theme` attribute FE-03 established. One
  attribute, one writer.
* `web-next/src/shared/hooks/use-session-sound.ts` — rings `session_ended.mp3`
  on the busy→idle edge, reading `inferenceRunning` from FE-13.
* `web-next/src/shared/hooks/use-tab-title.ts` — mirrors the inference state
  into the browser tab title, also through `inferenceRunning`.
* Ported tests: `tabStripWheel.test.ts`, `sessionSound.test.ts`, and the
  behavioural half of `useChatLayoutFocus.test.ts` (its structural half becomes
  a lint rule or is dropped, per MIGRATION-PLAN §8).

## Files touched

`web-next/src/shared/domain/{clipboard,tab-strip-wheel}.ts`,
`web-next/src/shared/hooks/**`,
`web-next/tests/{tabStripWheel,sessionSound,chatLayoutFocus}.test.ts(x)`.

## Rules it must not break

* The tab glyph and the chime must never disagree about whether a reply is still
  running: both read `inferenceRunning`, neither restates the phase list
  (FE-13's rule).
* `use-splitter` persists panel widths in the **session store** — the WorkBench
  caret column and the Editor's splits both read them, and a reload restores
  them.
* `use-auto-scroll` keeps the current behaviour: follow the stream unless the
  user scrolled away, then stay put.
* The sound asset stays the same file the current app plays; copy it into
  `web-next/public/` if it lives there today (check `web/public/`).
* `shared/hooks/` may import React; `shared/domain/` may not. Keep that line.
* Phase 1 exit criteria: no `any` except at a documented boundary.

## Depends on

FE-01, FE-05, FE-13, FE-14.

## Done when

* `npm run test` passes for the ported suites, same case count as the originals.
* `npm run typecheck` and `npm run lint` exit 0.
* `grep -rn "from 'react'" web-next/src/shared/domain/` returns nothing.
* One commit made, then this file moved to `todos/done/`.
