// The one surface that paints model markup: a reply, or a user turn's own text.
//
// The transcript holds **raw** text, so this is where markdown becomes DOM, and
// it becomes it through the render layer's seam — the control-token neutraliser
// and DOMPurify run on the way in, which is what makes invariant 9 a property of
// this one element rather than of every caller.
//
// Mermaid is the part a string render cannot produce: a closed ```mermaid fence
// comes out of the renderer as a placeholder and the diagram is drawn into the
// live node afterwards. That is asynchronous, and a streaming reply re-renders
// while it runs, so each hydration carries a token and compares it after every
// await: a hydration that is no longer the newest one is dropped rather than
// writing into nodes that have since been replaced.

import { useEffect, useLayoutEffect, useRef } from 'react'
import { Box, type BoxProps } from '@mui/material'

import { hydrateMermaid } from '../../../shared/render/mermaid'
import { renderMarkdown } from '../../../shared/render/markdown'
import { wrapMarkdownTables } from '../../../shared/render/markdown-tables'

export interface MarkdownStreamProps extends BoxProps {
  /** The text as the transcript holds it, rendering sentinels included. */
  raw: string
  /** Draw this surface's fenced mermaid blocks as diagrams. */
  mermaid?: boolean
}

export function MarkdownStream({ raw, mermaid = false, ...box }: MarkdownStreamProps) {
  const rootRef = useRef<HTMLDivElement>(null)
  // The newest hydration. A superseded one never touches the DOM.
  const tokenRef = useRef(0)

  // The wrap lands with the commit that set the html, so a wide table is
  // contained before the browser ever paints it stretched.
  useLayoutEffect(() => {
    const root = rootRef.current
    if (root) wrapMarkdownTables(root)
  }, [raw])

  useEffect(() => {
    if (!mermaid) return
    const root = rootRef.current
    if (!root) return
    tokenRef.current += 1
    const token = tokenRef.current
    void hydrateMermaid(root, { isValid: () => token === tokenRef.current })
  }, [raw, mermaid])

  return (
    <Box
      ref={rootRef}
      component="div"
      {...box}
      dangerouslySetInnerHTML={{ __html: renderMarkdown(raw, { mermaid }) }}
    />
  )
}
