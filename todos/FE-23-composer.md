# FE-23 — Composer: draft, agent dropdown, images, Enter toggle, whole-conversation copy

## Context

`WorkBenchInput.vue` (815 lines) and the composer half of `useChat.js` become
`features/workbench/composer/` (ARCHITECTURE §4). The composer is where the
app's most-tested interaction rules live: Enter/Shift+Enter and their per-browser
swap, the agent gate, the image cap enforced **as you attach**, and the
whole-conversation copy button.

Read before starting: `docs/frontend/ARCHITECTURE.md` §2 (`composer/`:
`Composer`, `StagedStrip`, `MemoryBullets`, `EnterToggle`), §3.3 (view state
stays local — do not hoist a dialog's open flag into Zustand), §4 (the
`WorkBenchInput.vue` split: `Composer.tsx` + `use-composer-keys.ts` +
`use-attachments.ts`), §5 invariants 10 and 11;
`docs/frontend/API-CONTRACT.md` §4 (image validation mirrors the backend, and
`agentMode` is required); `docs/frontend/DESIGN-SYSTEM.md` §1 WorkBench (four
agents, the pencil, the no-model warning, Enter/Shift+Enter, the copy button);
and the sources: `web/src/components/WorkBenchInput.vue`,
`web/src/composables/useComposerKeys.js`, the composer half of
`web/src/composables/useChat.js` (the `IMAGE_MIME_TYPES`, `MAX_IMAGE_BYTES`,
`MAX_FLUSH_IMAGES` block and its comments), `web/src/composables/useAgentModes.js`
(the gate: `selectedAgentGateReason`, `NO_MODEL_WARNING`), plus
`web/tests/composerEnterToggle.test.js`, `web/tests/composerModelGate.test.js`.

## Deliver

* `web-next/src/features/workbench/composer/Composer.tsx` — the textarea, the
  draft preview (the draft mirrored as rendered markdown, so what is previewed
  is exactly what is sent), the send / stop / pause / restart controls, the
  whole-conversation copy button, and the endpoint-wait line
  (`Reconnecting 2/3`, the endpoint's own sentence, the countdown) as one quiet
  line with no new message and no marker.
* `AgentSelect` + the pencil — four agents (Chat, Code, Architect, Todo builder),
  Todo builder app-owned and read-only apart from its model; an agent with no
  model warns **beside the pencil** and cannot be sent to.
* `use-composer-keys.ts` — Enter sends, Shift+Enter newline, a toggle swaps the
  two, and the preference is **per browser** (the current code's storage choice;
  keep the same key).
* `use-attachments.ts` — attach images with the Zod schema that mirrors the
  backend's `ChatImageUrl` rule: `data:image/<png|jpeg|webp|gif>;base64,…`,
  decodes as valid base64, size-capped at the current limit, six per turn with
  the **seventh refused at attach**, counted over every staged message's images
  plus the composer's own. The schema lives in `shared/api/schema/` so the
  composer and the send path read one rule (invariant 10: the comment becomes
  code).
* `EnterToggle.tsx`, `MemoryBullets.tsx` (the prompt-helper bullets; the
  registration dialog itself is FE-45), `SaveLoadConversation` (the session file
  round-trip the current composer offers).
* The draft input focus that today goes through `registerDraftInput` becomes a
  `ref` inside this feature (ARCHITECTURE §3.2's last row). No global registry.
* Ported tests: `composerEnterToggle.test.tsx`, `composerModelGate.test.tsx`,
  and the image-cap cases of `chatImagesPerMessage.test.tsx` if FE-22 left them.

## Files touched

`web-next/src/features/workbench/composer/**`,
`web-next/src/shared/api/schema/chat.ts`,
`web-next/tests/{composerEnterToggle,composerModelGate,chatImageSchema}.test.tsx`.

## Rules it must not break

* Invariant 10: image validation is one Zod schema, used by the composer and by
  the send path, and a test asserts its shape against the documented backend
  rule. Do not restate the mime list or the size cap anywhere else.
* The cap is checked **as an image is added**, never at flush time — the refusal
  has to reach the user where they are attaching.
* `agentMode` is required in the body; a gate reason must stop the send, not
  silently pick a default.
* A wait keeps the composer shut; Stop ends it (DESIGN-SYSTEM §1).
* Stage (`Ctrl`/`Cmd`+Enter or the Stage button) is FE-24's; leave the key
  handler's seam for it rather than inventing a second one.
* View state (which dialog is open, which bullet is clicked) stays local React
  state (ARCHITECTURE §3.3).
* No file over 1 000 lines; `shared/` stays React-free.

## Depends on

FE-14, FE-21, FE-22.

## Done when

* `npm run test` passes for the ported composer suites, same case count as the
  originals.
* The image schema rejects the seventh image and an oversized one at attach, and
  a test proves the schema mirrors the backend rule (name the backend file in the
  test, not in a comment in `src/`).
* The Enter toggle survives a reload (per-browser preference).
* `npm run typecheck`, `npm run lint` exit 0.
* One commit made, then this file moved to `todos/done/`.
