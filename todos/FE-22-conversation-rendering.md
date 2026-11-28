# FE-22 — Conversation rendering: MessageList, MessageCard, MarkdownStream, CopyChip, Lightbox

## Context

The right column's transcript. This is where ARCHITECTURE §3.4 rule 2 pays off:
a `MessageCard` subscribes to its own message by id, so a token arriving must not
re-render the whole list. The visual language is new (MUI surfaces), the
behaviour is not.

Read before starting: `docs/frontend/ARCHITECTURE.md` §3.4 (rules 2 and 4), §2
(`features/workbench/conversation/`); `docs/frontend/DESIGN-SYSTEM.md` §1
WorkBench (every reply has its own copy button, half-visible until hover; the
composer's button copies the whole conversation; markdown renders with KaTeX,
highlighted code and Mermaid, always sanitised) and §6 (the lightbox is a
`Dialog` with `maxWidth: false` and no padding); and the sources:
`web/src/components/WorkBenchView.vue`, `web/src/components/MarkdownStream.vue`,
`web/src/components/MessageCopyChip.vue` (its header names the two halves: what
goes on the clipboard, and one chip per assistant reply and none on a user
turn), `web/src/components/ImageLightbox.vue`, plus
`web/tests/workbenchMessageCopy.test.js`, `web/tests/chatImagesPerMessage.test.js`.

## Deliver

* `web-next/src/features/workbench/conversation/MessageList.tsx` — renders the
  transcript in conversation order, virtualising nothing yet (keep it simple),
  and passes each message by id to its card.
* `MessageCard.tsx` — subscribes to **its own** message through a narrow
  selector; distinguishes user from assistant; renders attached images; carries
  the copy chip only on an assistant reply.
* `MarkdownStream.tsx` — renders sanitized HTML from the store, hydrates Mermaid
  with the same stale-render guard the current component uses (a token compared
  on hydrate), and never assigns `innerHTML` outside the sanitizer wrapper
  (invariant 9).
* `CopyChip.tsx` — copies the reply as the model wrote it, sentinel-free (the
  rule `messageClipboardText` owns today: keep that function, in
  `shared/domain/`, with its test), with the `idle | copied | failed` states and
  the timer. Half-visible until hover is styling; the affordance and the text
  are behaviour.
* `ImageLightbox.tsx` — MUI `Dialog`, `maxWidth: false`, no padding, one image
  at a time, closed by its own control and by Escape.
* Testids per `docs/frontend/TESTIDS.md`: `message-card-<ordinal>` style,
  `message-copy`, `image-lightbox`.
* Ported tests: `workbenchMessageCopy.test.tsx`, `chatImagesPerMessage.test.tsx`
  (images belong to **their** message).

## Files touched

`web-next/src/features/workbench/conversation/**`,
`web-next/src/shared/domain/message-clipboard.ts`,
`web-next/tests/{workbenchMessageCopy,chatImagesPerMessage,messageClipboard}.test.tsx`.

## Rules it must not break

* ARCHITECTURE §3.4 rule 2: a token must not re-render the whole list. Prove it
  with a render count.
* Invariant 9: every render goes through the sanitizer.
* Invariant 7: nothing here imports from `features/editor/`.
* One chip per assistant reply, none on a user turn; the composer's button
  copies the **whole conversation** as markdown (that button is FE-23's).
* Images belong to their message; the six-per-turn cap is enforced at attach
  time, in the composer (FE-23), not here.
* The copy text is sentinel-free: the internal tool-line marker must not reach
  the clipboard.
* No Material class as a selector; no colour literal (colour by role, FE-03).

## Depends on

FE-14, FE-16, FE-21.

## Done when

* `npm run test` passes for the ported suites, same case count as the originals.
* A render-count test shows one streaming message re-rendering while its
  neighbours do not (put the numbers in the commit body).
* Mermaid diagrams hydrate once and a superseded render is discarded.
* `npm run typecheck`, `npm run lint` exit 0.
* One commit made, then this file moved to `todos/done/`.
