import { useCallback, useEffect, useState, type RefObject } from 'react'

/**
 * Autoscroll an element while its content grows, unless the user scrolled away
 * from the bottom. `source` is a value that changes on each update — the
 * transcript reference, the reasoning line count — so the effect that pins the
 * scroll runs after the DOM for that update has been committed.
 *
 * `onScroll` goes on the scrolling element's `onScroll`.
 */
export function useAutoScroll(elRef: RefObject<HTMLElement | null>, source: unknown) {
  const [stickToBottom, setStickToBottom] = useState(true)

  const onScroll = useCallback(() => {
    const el = elRef.current
    if (!el) return
    setStickToBottom(el.scrollHeight - el.scrollTop - el.clientHeight < 48)
  }, [elRef])

  useEffect(() => {
    if (!stickToBottom) return
    const el = elRef.current
    if (el) el.scrollTop = el.scrollHeight
  }, [source, stickToBottom, elRef])

  return { onScroll, stickToBottom }
}
