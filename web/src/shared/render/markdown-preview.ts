// ---------------------------------------------------------------------------
// "Is this a markdown file?" — the one place that answers it.
//
// The question is asked from a *tree row*, before any read has happened, and a
// tree entry carries no language. So the answer cannot come from an open record
// (`record.language === 'markdown'` only describes a file already in the strip)
// and it cannot come from the file-icon table, which maps names to icons by
// *stem* — a different question, on a generated table.
//
// The rule mirrors `LANGUAGE_BY_EXTENSION['.md'] === 'markdown'` in
// `src/core/editorfs/files.py`, the table the server uses to name the buffer's
// Monaco language:
//
//   * `.md` only, case-insensitive — a second extension means editing that
//     server table too, and agreeing with the server is the point: the menu must
//     never promise a preview for a file the pane calls `plaintext`;
//   * a dotfile has no extension, mirroring `language_for()`'s own guard, so a
//     file literally named `.md` is not previewable;
//   * uppercase is fine: the server lowercases too.
//
// The file preview displays relative *images* — the rewrite is a preview-only
// step (`shared/render/preview-images`), and `renderMarkdown` itself stays
// aware of no workspace path, so a chat reply and a tool preview are unchanged.
// Absolute paths and external URLs are left as they are: only references
// relative to the previewed file are resolved.
// A relative *link* still navigates away: intercepting it would need an anchor
// interceptor inside the preview container.
// ---------------------------------------------------------------------------

export function isMarkdownPath(path: string | null | undefined): boolean {
  if (typeof path !== 'string' || !path) return false
  // The extension is a property of the *name*: the server hands `language_for()`
  // a file name, so `dir/.md` must read as a dotfile here too.
  const separator = path.lastIndexOf('/')
  const name = separator === -1 ? path : path.slice(separator + 1)
  const index = name.lastIndexOf('.')
  // -1 is a name with no dot, 0 is a dotfile: neither has an extension to key on,
  // exactly as the server's `language_for()` reads them.
  if (index <= 0) return false
  return name.slice(index).toLowerCase() === '.md'
}
