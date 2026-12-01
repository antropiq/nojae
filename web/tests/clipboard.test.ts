import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

import { copyText } from '../src/shared/domain/clipboard'

// ---------------------------------------------------------------------------
// The one copy route every surface uses: the async Clipboard API first, and the
// hidden-textarea `execCommand` fallback for a non-secure context — plain http
// on a LAN host, which is how this app is normally reached, where
// `navigator.clipboard` is absent or refuses.
//
// jsdom ships neither `navigator.clipboard` nor `document.execCommand`, so each
// case installs the half it needs and the teardown puts things back.
// ---------------------------------------------------------------------------

const clipboardDescriptor = Object.getOwnPropertyDescriptor(globalThis.navigator, 'clipboard')

function stubClipboard(impl: (text: string) => Promise<void> | undefined) {
  Object.defineProperty(globalThis.navigator, 'clipboard', {
    value: { writeText: vi.fn(impl) },
    configurable: true,
  })
  return globalThis.navigator.clipboard.writeText
}

function unstubClipboard() {
  if (clipboardDescriptor) {
    Object.defineProperty(globalThis.navigator, 'clipboard', clipboardDescriptor)
  } else {
    // `clipboard` is declared read-only, so the way back is to drop the own
    // property rather than assign to it.
    Reflect.deleteProperty(globalThis.navigator, 'clipboard')
  }
}

function stubExecCommand(impl: () => boolean) {
  const execCommand = vi.fn(impl)
  Object.defineProperty(document, 'execCommand', {
    value: execCommand,
    configurable: true,
    writable: true,
  })
  return execCommand
}

function unstubExecCommand() {
  delete (document as { execCommand?: unknown }).execCommand
}

beforeEach(() => {
  unstubClipboard()
  unstubExecCommand()
})

afterEach(() => {
  unstubClipboard()
  unstubExecCommand()
  vi.restoreAllMocks()
})

describe('copyText', () => {
  it('takes the async route when the Clipboard API answers', async () => {
    const writeText = stubClipboard(() => Promise.resolve())

    expect(await copyText('the reply')).toBe(true)
    expect(writeText).toHaveBeenCalledWith('the reply')
  })

  // A plain-http context on a LAN host: no `navigator.clipboard` at all, so the
  // fallback is the only route that can land.
  it('falls back to the hidden textarea when there is no Clipboard API', async () => {
    const execCommand = stubExecCommand(() => true)

    expect(await copyText('the reply')).toBe(true)
    expect(execCommand).toHaveBeenCalledWith('copy')
  })

  it('falls back when the Clipboard API refuses', async () => {
    stubClipboard(() => Promise.reject(new Error('denied')))
    const execCommand = stubExecCommand(() => true)

    expect(await copyText('the reply')).toBe(true)
    expect(execCommand).toHaveBeenCalledWith('copy')
  })

  // The textarea is the fallback's only DOM footprint, and it is gone either
  // way: a leftover one would be a stray node in every message card.
  it('removes the textarea when the fallback reports no copy', async () => {
    const execCommand = stubExecCommand(() => false)

    expect(await copyText('the reply')).toBe(false)
    expect(execCommand).toHaveBeenCalledTimes(1)
    expect(document.querySelectorAll('textarea')).toHaveLength(0)
  })

  it('answers false rather than throwing when the fallback itself fails', async () => {
    stubExecCommand(() => {
      throw new Error('not implemented')
    })

    expect(await copyText('the reply')).toBe(false)
    expect(document.querySelectorAll('textarea')).toHaveLength(0)
  })
})
