// The file-type mark of one tree row, drawn as an SVG.
//
// A mark is markup plus the viewBox it was drawn in (see `shared/domain/file-icons`
// for how one is chosen). It reaches the DOM through the sanitiser like any other
// markup, and it has to be sanitised *wrapped in its own `<svg>` root*: sanitised
// bare, the sanitiser's HTML rules drop every element and the mark comes back empty.
// Unwrapping after the call is what keeps the `<svg>` element itself under React's
// control.
//
// The mark is decoration, so the element that draws it stays `aria-hidden`: the
// row's accessible name is its label, and a screen reader that announced every
// Python file as a picture would be reading the tree wrong.

import { Box } from '@mui/material'
import DOMPurify from 'dompurify'

import { density } from '../../../app/theme/density'
import { fileIcon, type FileIconMark } from '../../../shared/domain/file-icons'

/** The wrapped markup, per mark object.
 *
 * A tree lists thousands of rows and only ~105 distinct marks exist, and building
 * the wrapper string per row is pure repetition. The *sanitising* stays per render
 * — invariant 9 asks that the value reaching the DOM came from the sanitiser, and a
 * cached sanitised string would be a value that did not. */
const WRAPPED = new WeakMap<FileIconMark, string>()

function wrappedMarkup(mark: FileIconMark): string {
  const cached = WRAPPED.get(mark)
  if (cached !== undefined) return cached
  const wrapped = `<svg viewBox="${mark.viewBox}">${mark.markup}</svg>`
  WRAPPED.set(mark, wrapped)
  return wrapped
}

export interface FileIconMarkViewProps {
  name: string
  dir: boolean
  /** An open branch wears the open-folder mark, so the icon and the chevron never
   * disagree. */
  open?: boolean
  size?: number
  testid?: string
}

/** The box is one shared style object per size: a tree draws thousands of rows and
 * Emotion keys a generated class on the identity of `sx`, so a literal per row is a
 * stylesheet entry per row. In practice there is one entry, because the rows all ask
 * for the theme's icon size. */
const MARK_SX_BY_SIZE = new Map<number, Record<string, unknown>>()

function markSx(size: number): Record<string, unknown> {
  const known = MARK_SX_BY_SIZE.get(size)
  if (known) return known
  const box = {
    flex: '0 0 auto',
    width: size,
    height: size,
    display: 'inline-flex',
    alignItems: 'center',
    justifyContent: 'center',
    '& > svg': { width: '100%', height: '100%', display: 'block' },
  }
  MARK_SX_BY_SIZE.set(size, box)
  return box
}

export function FileIconMarkView({
  name,
  dir,
  open = false,
  size = density.iconSize,
  testid,
}: FileIconMarkViewProps) {
  const mark = fileIcon(name, { dir, open })
  return (
    <Box
      component="span"
      aria-hidden="true"
      data-testid={testid}
      sx={markSx(size)}
      dangerouslySetInnerHTML={{ __html: DOMPurify.sanitize(wrappedMarkup(mark)) }}
    />
  )
}
