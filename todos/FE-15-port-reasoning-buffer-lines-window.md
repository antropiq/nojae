# FE-15 — Port the reasoning buffer, lines and window

## Context

The reasoning panel's three helpers already solve the hard problems: thinking
arrives far above the frame clock, so the buffer defers only the *drawing*; and
the panel keeps the tail of a long reasoning stream while dropping the head.
ARCHITECTURE §3.4 rule 3 is explicit: they are **ported, not re-invented**. This
is also the code that decides where coalescing lives, which is the single
biggest trap in the streaming path.

Read before starting: `docs/frontend/ARCHITECTURE.md` §2 (`shared/stream/reasoning-buffer.ts`,
`shared/domain/reasoning-lines.ts`, `shared/domain/reasoning-window.ts`) and
§3.4 (the four streaming rules); `docs/frontend/MIGRATION-PLAN.md` §2 (the
"Stream helpers" group) and §9 risk 1; and the sources with their header
comments — `web/src/lib/reasoning-buffer.js` (why measurement is deliberately
**not** deferred, and why chronology is enforced in the buffer),
`web/src/lib/reasoning-lines.js`, `web/src/lib/reasoning-window.js`, plus
`web/tests/reasoningBuffer.test.js`, `web/tests/reasoningLines.test.js`,
`web/tests/reasoningWindow.test.js`.

## Deliver

* `web-next/src/shared/stream/reasoning-buffer.ts` — the coalescing buffer, with
  its injectable frame clock kept injectable (that is what makes it testable
  without a browser), and `flush()` kept as the "draw everything now" call a
  reply end must make before anything reads the blocks.
* `web-next/src/shared/domain/reasoning-lines.ts`
* `web-next/src/shared/domain/reasoning-window.ts`
* Ported tests: `reasoningBuffer.test.ts`, `reasoningLines.test.ts`,
  `reasoningWindow.test.ts`.

## Files touched

`web-next/src/shared/stream/reasoning-buffer.ts`,
`web-next/src/shared/domain/{reasoning-lines,reasoning-window}.ts`,
`web-next/tests/{reasoningBuffer,reasoningLines,reasoningWindow}.test.ts`.

## Rules it must not break

* **Coalescing stays in the store/buffer layer, not in a component**
  (ARCHITECTURE §3.4 rule 1). Do not move the rAF scheduling into a hook.
* Keep the buffer's two documented subtleties: measurement
  (`reasoningChars`, the generation window) is **not** deferred, because a
  `usage` frame snapshots a baseline built from that counter and deferring it
  would count the buffered tail twice; and chronology is enforced by the buffer
  (consecutive thinking extends the current block, anything else appended in
  between starts a new one).
* The buffer is keyed by the reply's block array so a buffered turn cannot be
  confused with the next one. Keep that identity discipline when the transcript
  becomes immutable in FE-21.
* Phase 1 exit criteria: no React import in `shared/`, no `any`.

## Depends on

FE-01, FE-05, FE-11.

## Done when

* `npm run test` passes for the three suites, same case count as the originals.
* The buffer's tests still drive it with an injected clock, not with real time.
* `npm run typecheck` and `npm run lint` exit 0.
* One commit made, then this file moved to `todos/done/`.
