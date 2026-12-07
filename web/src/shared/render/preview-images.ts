// The file preview's image rewrite: a rendered markdown file's relative image
// references, pointed at the workspace image route.
//
// This is the ONLY step that rewrites `src`. `renderMarkdown` itself stays
// unaware of workspace paths, so a chat reply and a tool preview come out of
// it byte-identical to before (they never call this).
//
// The rewrite is done on the rendered **html**, not the source, and it is a
// string-in/string-out step: the html handed in is already sanitised and the
// panel sanitises what it paints again. An absolute or external reference and
// anything the resolver declines is left exactly as it came in — the browser
// behaves as it always did with it.
//
// The placeholder lives on the `<img>` element itself (a `data-` attribute the
// panel's CSS turns into a visible "unavailable" mark that reserves the
// element's own space), never a swap of the element: an image the document
// lost is information for the person writing it, so the reference stays.

import { fsImageRawUrl } from '../api/fs'

/** A `src` the rewrite must not touch: already a full URL or a data URI. */
const NON_RELATIVE = /^[a-z][a-z0-9+.-]*:/i

/** The cache-buster the record stamps on every rewritten url.
 *
 * It is what makes "Preview again" show an image that changed on disk: the
 * re-render builds new urls, so the browser cannot answer one from its cache.
 * The snapshot semantics stay — an open preview's record never changes by
 * itself, and neither do its urls. */
export function nextPreviewImageToken(): number {
  return Date.now()
}

/** Rewrite one already-rendered html's relative image references. */
export function rewritePreviewImages(
  html: string,
  root: string,
  filePath: string,
  token: number,
): string {
  return html.replace(/<img(?=[\s/>])([^>]*)>/gi, (match, attrs: string) => {
    const rewritten = rewriteAttrs(attrs, root, filePath, token)
    return rewritten === null ? match : `<img${rewritten}>`
  })
}

/** One `<img>`'s attribute list, rewritten, or null when it stays as-is. */
function rewriteAttrs(attrs: string, root: string, filePath: string, token: number): string | null {
  const src = /\ssrc\s*=\s*("([^"]*)"|'([^']*)')/i.exec(attrs)
  if (!src) return null
  const reference = src[2] ?? src[3] ?? ''
  const url = NON_RELATIVE.test(reference) ? null : fsImageRawUrl(root, filePath, reference)
  if (url === null) return null
  // The route url already carries its query, so the token rides as `&v=`. The
  // `&` stays bare on purpose: the record is sanitized again on the way to the
  // DOM, and an entity here would be re-encoded into a literal `&amp;`.
  // The rewrite replaces the original `src` **in place** — appending a second
  // one would lose to the first at parse time.
  const stamped = `${url}&v=${token}`
  return (
    attrs.replace(src[0], ` src="${stamped}"`) +
    ` loading="lazy" data-image-unavailable="false" data-src="${reference}"`
  )
}
