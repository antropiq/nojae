# FE-21 — Chat store: immutable transcript, turn lifecycle, meters, hubs

## Context

This is the task where the rewrite either holds or breaks. The current
`useChat.js` (1 758 lines) **mutates** the transcript in place
(`assistant.raw += data.text`) and coalesces rendering with
`scheduleMarkdownRender`. In React, mutating an object a component is reading
renders nothing. Decision 7 says the file is split **during** the move:
ARCHITECTURE §4 gives the four destinations — `shared/stream/reader.ts` (FE-07,
done), `store/chat.ts`, `features/workbench/composer/` (FE-23), `store/hubs.ts`.

Read before starting: `docs/frontend/ARCHITECTURE.md` §3.2 (session state →
Zustand, and the `ChatSlice` example), §3.4 (the four streaming rules — read them
as requirements), §4 (the split table), §5 invariants 1, 2, 4;
`docs/frontend/API-CONTRACT.md` §3.3 (the three frame semantics the UI depends
on) and §4 (`agentMode` is required, no server-side default);
`docs/frontend/MIGRATION-PLAN.md` §3 items 1 and 5, §9 risks 1 and 3; and
`web/src/composables/useChat.js` — the state block at the top of the file is the
specification of what the store holds, and its comments carry the wait-exclusion
rule, the `pausePending` lifecycle, and the "one field, emptied by one function"
rule for `endpointWait`.

## Deliver

* `web-next/src/store/chat.ts` — a Zustand slice holding: the transcript
  (`messages`), the `phase` (`idle | waiting | reasoning | answering |
  reconnecting`), `error`, the session clock (`startedAt`, `spentMs`,
  `agentMode`), `liveView`, `pausePending`, `endpointWait`. Actions: `send`,
  `applyFrame(frame: ServerFrame)`, `appendToken`, `pause`, `stop`, `reset`, and
  the one function that empties `endpointWait`.
* **Immutable transcript with coalesced flushes** (ARCHITECTURE §3.4 rules 1 and
  2): frames are applied in batches, each flush produces a **new** transcript
  reference, and each message keeps a stable id so a `MessageCard` can subscribe
  to its own message. The rAF coalescing lives in the store, using the buffer
  ported in FE-15.
* `web-next/src/store/hubs.ts` — the conversation-scoped MCP and LSP slices:
  the connector/server lists, the per-conversation `enabled` map (never
  persisted), `loaded`, `locked` (sticky: the first accepted send freezes both
  panels), `restarting`, `error`. Reads go through Query with the FE-06 keys;
  the toggles `POST /api/mcp` / `POST /api/lsp`.
* The turn's own span and the session clock, with the wait rule exactly as the
  current comment states it: a turn's span banked into `spentMs` **less** the
  seconds it waited on a refused endpoint, while the turn's own displayed span
  **keeps** them. `reset()` (Restart) is the only thing that zeroes the meters.
* `agentMode` recorded when the request is opened, and **required** in the body:
  a body without it is a 422 naming the field, not a turn that runs as some agent
  nobody chose (API-CONTRACT §4).
* Ported tests (behavioural halves): `chatLifecycle`, `chatFlush`,
  `chatBadToolCallFrames`, `chatEndpointWaitLine`, `chatReconnectingPhase`,
  `chatTurnCarriesWorkspace`, `chatEditGroup`, `chatHubs`.

## Files touched

`web-next/src/store/chat.ts`, `web-next/src/store/hubs.ts`,
`web-next/tests/{chatLifecycle,chatFlush,chatBadToolCallFrames,chatEndpointWaitLine,chatReconnectingPhase,chatTurnCarriesWorkspace,chatEditGroup,chatHubs}.test.ts`.

## Rules it must not break

* ARCHITECTURE §3.4: no in-place mutation; no per-token update; no whole-list
  re-render per token.
* The three frame semantics, verbatim from API-CONTRACT §3.3: `took` includes
  waits and `waited` is the waiting part (never subtract one from the other);
  `done.decode` is cumulative across tool rounds and is the tok/s denominator
  (`took - ttft` is wrong once tools ran); `contextTokens` is the final round's
  occupancy, not a sum.
* A wait shows **one quiet line** and nothing else: no new message, no marker,
  the composer stays shut, Stop ends it (DESIGN-SYSTEM §1).
* A stream that broke after text arrived is final, with the partial kept. Never
  replayed.
* Invariant 4: no chat or tool path may reach the Editor's write surface.
* No `register*` hooks: `useBatch` selects `turn`/`phase` from this slice
  (ARCHITECTURE §3.2's table).
* No file over 1 000 lines.

## Depends on

FE-06, FE-07, FE-13, FE-15, FE-19.

## Done when

* `npm run test` passes for the eight ported suites, same case count as the
  originals.
* A token arriving does not re-render a message that did not change — prove it
  with a render-counting test on two messages, and put the number in the commit
  body.
* `npm run typecheck` shows the frame dispatch is exhaustive (adding a frame to
  the union without handling it fails the build).
* `npm run lint` exits 0.
* One commit made, then this file moved to `todos/done/`.
