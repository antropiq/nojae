import { describe, expect, it } from 'vitest'

import { lspPayload, mcpPayload } from '../src/shared/api/schema/hubs'

// The two hub payloads, and the one field that tells them apart.
//
// `appOwned` is the mark the MCP route puts on **every** row, so the browser never
// has to spell the ids Nojaé owns. The LSP route answers no such field, so the two
// row shapes are told apart here rather than the LSP payload inventing a false one.

const ROW = {
  id: 'console',
  label: 'Console',
  active: true,
  status: 'running',
  error: null,
}

describe('the MCP row', () => {
  it('reads the app-owned mark on every row', () => {
    const payload = mcpPayload.safeParse({
      installed: true,
      connectors: [
        { ...ROW, appOwned: true },
        { ...ROW, id: 'mine', appOwned: false },
      ],
      externalsError: null,
    })

    expect(payload.success).toBe(true)
    if (payload.success) {
      expect(payload.data.connectors.map((row) => row.appOwned)).toEqual([true, false])
    }
  })

  it('refuses a row that does not say whether the app owns it', () => {
    const payload = mcpPayload.safeParse({
      installed: true,
      connectors: [ROW],
      externalsError: null,
    })

    expect(payload.success).toBe(false)
  })
})

describe('the LSP row', () => {
  it('answers no app-owned mark, and parses without one', () => {
    const payload = lspPayload.safeParse({
      installed: true,
      servers: [{ ...ROW, id: 'pyright', label: 'Pyright', toolCount: 4 }],
      serversError: null,
    })

    expect(payload.success).toBe(true)
    if (payload.success) expect('appOwned' in payload.data.servers[0]!).toBe(false)
  })
})
