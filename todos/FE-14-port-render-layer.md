# FE-14 — Port the render layer: markdown, highlight, KaTeX, Mermaid, sanitizer

## Context

The render layer is pure functions over strings and is unchanged in the target
(STACK §3). It is also the surface invariant 9 protects: every markdown render
goes through the sanitizer, and no path from model output to the DOM bypasses
DOMPurify.

Read before starting: `docs/frontend/STACK.md` §3 (the package table and the
"port to TypeScript unchanged" list); `docs/frontend/ARCHITECTURE.md` §2
(`shared/render/`) and §5 invariant 9; `docs/frontend/DESIGN-SYSTEM.md` §1
("Markdown renders with KaTeX, highlighted code and Mermaid, always sanitised");
and the sources: `web/src/lib/markdown.js`, `web/src/lib/markdown-preview.js`
(its comment explains why the preview sanitises on its container rather than
through a global DOMPurify hook), `web/src/lib/hljs.js`, `web/src/lib/mermaid.js`
(its comment on *not* re-sanitising SVG), `web/src/lib/markedKatexBrackets.js`,
plus `web/tests/markdownPreview.test.js` and `web/tests/markdownControlTokens.test.js`.

## Deliver

* `web-next/src/shared/render/markdown.ts`
* `web-next/src/shared/render/markdown-preview.ts`
* `web-next/src/shared/render/hljs.ts`
* `web-next/src/shared/render/mermaid.ts`
* `web-next/src/shared/render/katex-brackets.ts` (from `markedKatexBrackets.js` —
  the target layout in ARCHITECTURE §2 renames it)
* `web-next/src/shared/render/sanitize.ts` — the one sanitizer entry point the
  ESLint rule from FE-05 recognises. If today the sanitizer is called inline in
  `markdown.js`, giving it its own module is what lets the "the wrapper is
  *required*" rule work.
* Ported tests: `markdownPreview.test.ts`, `markdownControlTokens.test.ts`, and
  any case in the current suites that asserts the sanitizer runs on every path.

## Files touched

`web-next/src/shared/render/**`, `web-next/tests/{markdownPreview,markdownControlTokens,sanitize}.test.ts`.

## Rules it must not break

* Invariant 9: no path from model output to the DOM bypasses DOMPurify. The
  FE-05 rule must fire on a raw `innerHTML` assignment that does not go through
  `sanitize.ts` — check that it does, and fix the rule if it does not.
* Keep the deliberate asymmetries: the preview sanitises on its own container,
  and Mermaid's SVG is **not** re-sanitised (DOMPurify's SVG profile drops what
  Mermaid needs — the current comment says so). Do not "tidy" those into one
  path.
* `markdownControlTokens.test.js` guards how model control tokens survive
  rendering. Port it whole: it is a behaviour test, not a wording test.
* Phase 1 exit criteria: no React import in `shared/`, no `any` except at a
  documented boundary.
* Do not change the visual result: KaTeX, highlighted code and Mermaid stay as
  they render today. This task is a port, not a restyle.

## Depends on

FE-01, FE-05, FE-06.

## Done when

* `npm run test` passes for the ported render suites, with the same case count
  as the originals.
* A raw `innerHTML` assignment outside `shared/render/` fails `npm run lint`
  (prove it, note it in the commit body).
* `npm run typecheck` and `npm run lint` exit 0.
* One commit made, then this file moved to `todos/done/`.
