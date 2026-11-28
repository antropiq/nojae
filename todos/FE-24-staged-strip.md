# FE-24 — Staged strip: several messages, one turn, one connection

## Context

`Ctrl`/`Cmd`+Enter or **Stage** moves the draft to a numbered strip; the strip
plus the draft then send as **one** turn on one connection. This is a small
surface with a precise contract, and the current code is emphatic about it: rows
are handled **by identity**, because "a position stops being a handle as soon as
a row can be dropped", and "nothing that reads `messages` sees a row" — the
strip is composer state, never part of the conversation.

Read before starting: `docs/frontend/DESIGN-SYSTEM.md` §1 WorkBench (the Stage
rule and the image budget across staged messages); `docs/frontend/ARCHITECTURE.md`
§2 (`composer/StagedStrip`), §3.3 (why the strip is session state, not view
state: it outlives a request and is not stored on the server); and the sources:
`web/src/components/StagedMessageStrip.vue`, the `staged` slice and `stage()` /
`flushImageCount()` in `web/src/composables/useChat.js`, plus
`web/tests/workbenchStagedStrip.test.js`, `web/tests/chatStaging.test.js`.

## Deliver

* `web-next/src/store/composer.ts` — the composer slice: the draft, `pendingImages`,
  and `staged` (each row a user message plus a stable `id`, because rows are
  removed and pulled back by identity).
* `web-next/src/features/workbench/composer/StagedStrip.tsx` — the numbered
  strip: each row shows its ordinal, can be dropped and pulled back, and the
  strip's presence changes nothing about how the transcript renders.
* The flush: strip rows in strip order, then the composer's own draft, sent as
  **one** turn on **one** connection, carrying the union of their images within
  the six-per-turn budget FE-23 computes.
* Testids: `composer-stage`, `composer-staged-strip`, `staged-message-<n>` —
  exactly the names MIGRATION-PLAN §7.1 shows, because the e2e spec `12-staged-
  messages` will use them.
* Ported tests: `workbenchStagedStrip.test.tsx`, `chatStaging.test.tsx`
  (behavioural half; its structural half becomes a lint rule or is dropped).

## Files touched

`web-next/src/store/composer.ts`,
`web-next/src/features/workbench/composer/StagedStrip.tsx`,
`web-next/src/features/workbench/composer/Composer.tsx` (the Stage control and
the `Ctrl`/`Cmd`+Enter binding),
`web-next/tests/{workbenchStagedStrip,chatStaging}.test.tsx`.

## Rules it must not break

* The strip is **never** part of the conversation: nothing that reads `messages`
  sees a row. A restart of the conversation and a flush are the only things that
  empty it.
* Rows are addressed by id, never by index, for removal and pull-back.
* One turn, one connection: staging must not open a second stream (invariant 1).
* The image budget spans the strip **and** the composer, and is enforced at
  attach time (FE-23's rule), not at flush time.
* The staged content survives a tab switch — the WorkBench stays mounted
  (invariant 8), and the strip lives in the store, not in component state.
* No `register*` wiring: the composer slice and the chat slice talk through
  selectors.

## Depends on

FE-21, FE-23.

## Done when

* `npm run test` passes for the two ported suites, same case count as the
  originals.
* A test proves one flush produces exactly one `send`/one stream carrying every
  staged row plus the draft, in order.
* A test proves the image cap counts across strip rows and the composer.
* `npm run typecheck`, `npm run lint` exit 0.
* One commit made, then this file moved to `todos/done/`.
