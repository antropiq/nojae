# FE-07 — SSE frame union (Zod) and the single stream reader

## Context

The chat is a **POST returning a stream**, so `EventSource` cannot do it: the
current code uses `fetch` + `response.body.getReader()` and decodes SSE by hand.
That mechanism is the one place the contract breaks silently today —
`useChat.js`'s dispatch is a `switch` over ten string literals with no
exhaustiveness check, so a new frame from the server is ignored.

Read before starting: `docs/frontend/API-CONTRACT.md` §3 in full (wire format,
transport, the ten frames and their payload fields, the typed shape, and what
happens when a frame fails validation); `docs/frontend/ARCHITECTURE.md` §3.4
(the streaming path) and §5 invariants 1 and 2; and the parsing half of
`web/src/composables/useChat.js` (around its `getReader()` call) plus
`src/api/events.py` on the backend, which is what serialises the frames.

## Deliver

* `web-next/src/shared/stream/frames.ts` — one Zod object per frame, keyed on a
  literal `event`, combined into `z.discriminatedUnion('event', [...])`, and
  `export type ServerFrame = z.infer<typeof serverFrame>`. The ten frames and
  their fields are listed in API-CONTRACT §3.3 and were read from
  `src/core/chat.py`, not guessed: `token`, `reasoning_delta`, `reasoning`,
  `tool_call`, `tool_result`, `usage`, `done`, `pause_ack`, `reconnecting`,
  `error`.
* `web-next/src/shared/stream/reader.ts` — the one module that reads a response
  body: `fetch` POST, `getReader()`, SSE line decoding, and the two wire-format
  details the document warns are easy to get wrong — the frame name appears both
  in the `event:` line **and** inside the JSON payload (dispatch reads the line,
  the payload is kept as-is), and `id:` is a **monotonic sequence**, which is
  what lets the client detect a gap. A `None` sentinel ends the generator and is
  not a frame.
* A dispatch helper that switches on `ServerFrame` with a `default` branch
  TypeScript can prove unreachable — so adding a frame to the schema makes every
  handler that forgets it a compile error.
* The invalid-frame policy of API-CONTRACT §3.5, implemented here: log the
  payload with the frame's `id`, surface one error naming the frame, **do not**
  close the stream, and end the turn as an error if the terminal `done` frame
  never arrives (the backend guarantees exactly one terminal event per stream).
* Unit tests: a multi-frame buffer split across chunk boundaries, a frame whose
  payload fails its schema (stream stays open, error surfaced), a gap in `id:`,
  and exhaustiveness of the dispatch.

## Files touched

`web-next/src/shared/stream/frames.ts`, `web-next/src/shared/stream/reader.ts`,
`web-next/tests/streamFrames.test.ts`, `web-next/tests/streamReader.test.ts`.

## Rules it must not break

* Invariant 1: this is the **only** module that calls `getReader()`. FE-05's
  local rule must keep it that way — do not add an exception elsewhere.
* Invariant 2: no `EventSource`, no `WebSocket`.
* Do not re-derive the frame semantics. Three of them are stated in API-CONTRACT
  §3.3 and the UI depends on them: `done.took` includes endpoint waits and
  `done.waited` is the waiting part (never subtract one from the other);
  `done.decode` is cumulative across tool rounds and is the tok/s denominator
  (`took - ttft` is wrong once tools ran); `contextTokens` is the occupancy of
  the **final** round, not a sum.
* Never replay a stream that broke after text arrived: the partial is kept and
  the turn is final (API-CONTRACT §7 row 4).
* AGENTS.md: comments short, no plan references.

## Depends on

FE-01, FE-05, FE-06.

## Done when

* `npm run test` passes for the two new files.
* Deleting one frame from the union makes the dispatch fail `tsc` (prove it, and
  say so in the commit body).
* `npm run lint` and `npm run typecheck` exit 0, and a `getReader()` written
  outside `shared/stream/` fails lint.
* One commit made, then this file moved to `todos/done/`.
