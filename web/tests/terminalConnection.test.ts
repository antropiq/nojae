import { describe, expect, it } from 'vitest'

import {
  CLOSE_CODE_CAPACITY,
  CLOSE_CODE_POLICY,
  CLOSE_CODE_UNSUPPORTED,
  useTerminalStore,
} from '../src/store/terminal'

// The connection state on its own: `idle → connecting → open → (closed | error)`,
// and the sentence each refusal leaves in the header.
//
// This is the half `terminalWorkspace.test.ts` cannot reach through a socket. The
// capacity (4429) and platform (4501) refusals never arrive as a close code in this
// harness — the server refuses the upgrade before accepting it, and the proxy turns
// that into a bare 1006 (root bugs.md records it) — so the store's verdict on those
// two codes is asserted where it is actually made.

const store = () => useTerminalStore.getState()

function reset(): void {
  useTerminalStore.setState({ status: 'idle', message: '', pid: null, cwd: '', shell: '' })
}

describe('the connection state', () => {
  it('keeps the three refusal codes distinct', () => {
    reset()
    store().beginConnect()
    store().noteClose(CLOSE_CODE_POLICY, 'Origin refused: https://evil.example')
    expect(store().status).toBe('error')
    expect(store().message).toBe('Connection refused: Origin refused: https://evil.example')

    reset()
    store().beginConnect()
    store().noteClose(CLOSE_CODE_CAPACITY, '')
    expect(store().message).toBe('Too many terminal sessions — close one and retry.')

    reset()
    store().beginConnect()
    store().noteClose(CLOSE_CODE_UNSUPPORTED, '')
    expect(store().message).toBe('The terminal is unavailable on this platform.')
  })

  it('never overwrites the fuller sentence an error frame carried', () => {
    const sentence = 'Working location is not an existing directory: /w/gone-and-long'
    reset()
    store().beginConnect()
    store().noteError(sentence)
    // The same words arrive again as the close reason, truncated by the protocol's
    // 123-byte cap. The frame's fuller text stays.
    store().noteClose(CLOSE_CODE_POLICY, sentence.slice(0, 20))
    expect(store().message).toBe(sentence)
  })

  it('gives only an unexpected drop the generic line', () => {
    reset()
    store().beginConnect()
    store().noteOpen({ pid: 1, cwd: '/w', shell: '/bin/sh' })
    store().noteKilled()
    // The server closes normally after a kill: that must not replace "Session
    // killed." with "Connection closed."
    store().noteClose(1005, '')
    expect(store().message).toBe('Session killed.')

    reset()
    store().beginConnect()
    store().noteOpen({ pid: 1, cwd: '/w', shell: '/bin/sh' })
    store().noteClose(1006, '')
    expect(store().status).toBe('closed')
    expect(store().message).toBe('Connection closed.')
  })
})
