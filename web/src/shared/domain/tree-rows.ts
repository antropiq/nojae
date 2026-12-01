// The rows a branch shows, and the order they are shown in.
//
// `@mui/x-tree-view` 9 (the MIT package STACK §1 chose) has no virtualisation —
// that is the Pro tier — and one workspace directory can hold the 2 000 entries the
// server caps a listing at. Rendering all of them costs seconds and megabytes of
// markup for rows no screen can hold, so a branch shows a page and offers the rest.
//
// The page is one number read in two places — the rows that are drawn, and the list
// of paths a `Shift` range walks — because both answers mean "what is on screen". A
// range that reached a row the tree did not draw would mark something the user
// cannot see.

/** Rows one branch shows before it offers the rest.
 *
 * The page is what keeps a large folder responsive, so its size is measured, not
 * guessed. A screenful of dense rows is ~40, and a branch's 100 rows take ~1 s of
 * mount time in a jsdom test, superlinearly (60 rows ≈ 0.45 s, 100 ≈ 1 s, 140 ≈
 * 1.8 s) — a browser is far cheaper, but the shape of the curve is the same. 60 rows
 * is a screen and a half, so paging stays rare while a branch still mounts quickly. */
export const TREE_PAGE_SIZE = 60

/** How many rows a "show more" adds. */
export const TREE_PAGE_STEP = 60

/** The rows of one listing that are on screen. `extra` is how far the page has been
 * grown past `TREE_PAGE_SIZE`. */
export function pageOf<R extends { path: string }>(
  entries: readonly R[],
  extra = 0,
): readonly R[] {
  const limit = TREE_PAGE_SIZE + extra
  return entries.length > limit ? entries.slice(0, limit) : entries
}

/** The rows on screen, in visual order: `root`, then each opened branch's page. The
 * batch ranges are derived from this one list, so they cannot disagree with what is
 * rendered. */
export function renderedPaths(
  expanded: Readonly<Record<string, true>>,
  entriesOf: (path: string) => readonly { path: string }[],
  extraOf: (path: string) => number,
  root = '',
): string[] {
  const out: string[] = [root]
  const walk = (path: string) => {
    if (!expanded[path]) return
    for (const entry of pageOf(entriesOf(path), extraOf(path))) {
      out.push(entry.path)
      walk(entry.path)
    }
  }
  walk(root)
  return out
}
