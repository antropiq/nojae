// The one sanitizer entry point: every path from model output to the DOM ends
// here. The local ESLint rule makes a DOM sink legal only when the value handed
// to it comes from this module or from the markdown renderer that calls it, so
// an unsanitised assignment fails the lint gate rather than the review.
//
// DOMPurify is configured once, here, and nowhere else. Its default profile is
// what the app relies on: `data-*` attributes pass, so the Mermaid placeholders
// the renderer emits survive it.

import DOMPurify from 'dompurify'

export function sanitize(markup: string): string {
  return DOMPurify.sanitize(markup)
}
