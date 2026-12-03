import { describe, expect, it } from 'vitest'
import { act, renderHook } from '@testing-library/react'
import { useRef } from 'react'

import { useAutoScroll } from '../src/shared/hooks/use-auto-scroll'

// Follow the stream unless the user scrolled away, then stay put. jsdom lays
// nothing out, so the box's three numbers are stated per case.
function box({
  scrollHeight,
  scrollTop,
  clientHeight,
}: {
  scrollHeight: number
  scrollTop: number
  clientHeight: number
}) {
  const el = document.createElement('div')
  Object.defineProperty(el, 'scrollHeight', { configurable: true, value: scrollHeight })
  Object.defineProperty(el, 'clientHeight', { configurable: true, value: clientHeight })
  el.scrollTop = scrollTop
  return el
}

function scrollHook(el: HTMLElement) {
  return renderHook(
    ({ el, version }) => {
      const ref = useRef<HTMLElement | null>(el)
      ref.current = el
      return { ...useAutoScroll(ref, version), ref }
    },
    { initialProps: { el, version: 0 } },
  )
}

describe('useAutoScroll', () => {
  it('pins the box to its bottom while content grows at the bottom', () => {
    const el = box({ scrollHeight: 1000, scrollTop: 900, clientHeight: 120 })
    const { result, rerender } = scrollHook(el)
    expect(result.current.stickToBottom).toBe(true)

    Object.defineProperty(el, 'scrollHeight', { configurable: true, value: 2000 })
    act(() => {
      rerender({ el, version: 1 })
    })

    expect(el.scrollTop).toBe(2000)
  })

  // The 48 px tolerance: a user sitting just off the bottom is still reading the
  // tail, so the stream keeps carrying them.
  it('still follows from just above the bottom', () => {
    const el = box({ scrollHeight: 1000, scrollTop: 800, clientHeight: 150 })
    const { result, rerender } = scrollHook(el)

    act(() => {
      rerender({ el, version: 1 })
    })

    expect(result.current.stickToBottom).toBe(true)
    expect(el.scrollTop).toBe(1000)
  })

  it('stays put once the user has scrolled away', () => {
    const el = box({ scrollHeight: 1000, scrollTop: 100, clientHeight: 400 })
    const { result, rerender } = scrollHook(el)

    // The mount pins the box to its bottom; the scroll away happens after it.
    el.scrollTop = 100
    act(() => {
      result.current.onScroll()
    })
    expect(result.current.stickToBottom).toBe(false)

    Object.defineProperty(el, 'scrollHeight', { configurable: true, value: 2000 })
    act(() => {
      rerender({ el, version: 1 })
    })

    expect(el.scrollTop).toBe(100)
  })

  it('takes the tail back when the user scrolls down to it', () => {
    const el = box({ scrollHeight: 1000, scrollTop: 100, clientHeight: 400 })
    const { result, rerender } = scrollHook(el)

    el.scrollTop = 100
    act(() => {
      result.current.onScroll()
    })
    expect(result.current.stickToBottom).toBe(false)

    el.scrollTop = 980
    act(() => {
      result.current.onScroll()
    })
    expect(result.current.stickToBottom).toBe(true)

    Object.defineProperty(el, 'scrollHeight', { configurable: true, value: 2000 })
    act(() => {
      rerender({ el, version: 1 })
    })

    expect(el.scrollTop).toBe(2000)
  })
})
