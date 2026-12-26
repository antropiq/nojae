// The table scroll container: every table a surface painted gets its own
// element, so a table wider than its card scrolls inside its own area instead of
// stretching the card around it.
//
// This is a post-render step over the render layer's own output, the way
// `preview-images.ts` is: the sanitiser has already run, and the wrapper is built
// from DOM nodes — no markup or inline style is ever injected into model output.

/** The class the table styling hangs on. Spelled once, here. */
export const MARKDOWN_TABLE_SCROLL = 'markdown-table-scroll'

/** Wrap every table under `root` in its own scroll element.
 *
 * Idempotent: a table that already sits inside a wrapper is left alone, so a
 * re-render never nests a wrapper inside a wrapper, and a table nested in a table
 * is wrapped once, at the outer level. */
export function wrapMarkdownTables(root: HTMLElement): void {
  for (const table of [...root.querySelectorAll('table')]) {
    if (table.closest(`.${MARKDOWN_TABLE_SCROLL}`)) continue
    const wrapper = document.createElement('div')
    wrapper.className = MARKDOWN_TABLE_SCROLL
    table.replaceWith(wrapper)
    wrapper.appendChild(table)
  }
}
