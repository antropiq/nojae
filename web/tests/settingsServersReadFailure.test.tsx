import '@testing-library/jest-dom/vitest'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { act, cleanup, fireEvent, render } from '@testing-library/react'

import { Providers } from '../src/app/providers'
import { queryClient } from '../src/app/query-client'
import { SettingsDialog } from '../src/features/settings/SettingsDialog/SettingsDialog'
import { queryKeys } from '../src/shared/api/keys'
import { TRANSPORT_RETRIES } from '../src/shared/api/client'
import { useSettingsStore } from '../src/store/settings'
import {
  jsonResponse,
  resetSettings,
  setMcpSettings,
  stubSettingsRoutes,
  tree,
  type RecordedCall,
} from './support/settings-harness'

// ---------------------------------------------------------------------------
// The Servers section's verbs across a **failed** read of the connection.
//
// `loaded` answers one question — are the rows on screen the store's? — and it is
// what makes the toolbar's verbs inert with *The servers have not been read.* A read
// that fails answers nothing and changes nothing: the rows already on screen are
// still the store's, the form still edits one of them, and a delete of a row the
// store has since lost is answered by the store's own 404 sentence. So a failed read
// leaves the flag alone, exactly as a failed write already does.
//
// The other half is the flag's reason to exist: a connection that has **never** been
// read leaves no row on screen, and then the verbs have nothing to act on.
//
// The retry rule rides along in the request counts, which is where it is visible: a
// read that got an answer (a 500) is tried **once**, and a read that never reached
// the server is tried again — the transport-only budget the QueryClient owns, and
// nothing else's.
// ---------------------------------------------------------------------------

let calls: RecordedCall[] = []

const refused = () =>
  Promise.resolve(jsonResponse({ detail: 'the store could not be opened' }, false, 500))

const unreachable = () => Promise.reject(new TypeError('Failed to fetch'))

function mountDialog(): void {
  render(
    <Providers>
      <SettingsDialog />
    </Providers>,
  )
  act(() => useSettingsStore.getState().openDialog())
}

/** Let the queued reads answer and the render that follows them land. */
async function flush(): Promise<void> {
  await act(async () => {
    await vi.advanceTimersByTimeAsync(0)
  })
}

/** A read settles once its transport retries and their backoff have run out. */
async function settle(): Promise<void> {
  await act(async () => {
    await vi.advanceTimersByTimeAsync(5000)
  })
}

/** Ask the mounted section to re-read the connection — the way any later read
 * happens: the key is marked stale and its holder refetches. */
function reread(): void {
  act(() => {
    void queryClient.invalidateQueries({ queryKey: queryKeys.servers() })
  })
}

/** The tree's server rows, in the order the read answered them. */
function serverRows(): HTMLButtonElement[] {
  return [...document.querySelectorAll<HTMLButtonElement>('[data-testid="tree-server-name"]')]
}

function button(testid: string): HTMLButtonElement {
  return document.querySelector(`[data-testid="${testid}"]`) as HTMLButtonElement
}

function bandText(): string {
  return document.querySelector('[data-testid="settings-message"]')?.textContent ?? ''
}

function serverReads(): number {
  return calls.filter((call) => call.url.split('?')[0] === '/api/servers').length
}

beforeEach(() => {
  vi.useFakeTimers()
  resetSettings()
  calls = stubSettingsRoutes()
})

afterEach(() => {
  cleanup()
  vi.useRealTimers()
  vi.unstubAllGlobals()
})

describe('a failed read leaves the rows it did not change alone', () => {
  it('keeps `Delete` live over the rows a refused read left standing', async () => {
    mountDialog()
    await flush()
    expect(serverRows()).toHaveLength(2)
    act(() => useSettingsStore.getState().selectServer(1))
    expect(button('servers-delete').disabled).toBe(false)

    calls = stubSettingsRoutes({ servers: refused })
    reread()
    await settle()

    // The failure is said, and the verb still answers for the row on screen.
    expect(bandText()).toContain('the store could not be opened')
    expect(serverRows()).toHaveLength(2)
    expect(button('servers-delete').disabled).toBe(false)
    expect(button('servers-delete').title).toBe('Delete')
    expect(button('servers-add').disabled).toBe(false)
    // An answer, so the read was tried once: a 4xx or a 5xx is never retried.
    expect(serverReads()).toBe(1)
  })

  it('keeps it live when the read never reached the server either', async () => {
    mountDialog()
    await flush()
    act(() => useSettingsStore.getState().selectModel(10))

    calls = stubSettingsRoutes({ servers: unreachable })
    reread()
    await settle()

    expect(bandText()).toContain('Network unavailable')
    expect(useSettingsStore.getState().modelDraft?.id).toBe(10)
    expect(button('servers-delete').disabled).toBe(false)
    // No answer at all, so the transport budget was spent: one attempt plus its
    // retries, and no more.
    expect(serverReads()).toBe(1 + TRANSPORT_RETRIES)
  })

  it('still deletes the selected row after a read that failed', async () => {
    mountDialog()
    await flush()
    act(() => useSettingsStore.getState().selectServer(2))

    calls = stubSettingsRoutes({ servers: refused })
    reread()
    await settle()

    fireEvent.click(button('servers-delete'))
    await flush()
    fireEvent.click(button('servers-confirm-delete'))
    await settle()

    const deleted = calls
      .filter((call) => call.url === '/api/servers/delete')
      .map((call) => call.body)
    expect(deleted).toEqual([{ id: 2 }])
    // The retry rule's other half, in the same test as the first: a read that never
    // reached the server is tried again (case above), a write is sent **once** — a
    // POST that timed out in transit may already have been applied.
    expect(calls.filter((call) => call.url === '/api/servers/delete')).toHaveLength(1)
  })
})

// The same flag's other half: a read in flight **over** rows that were read. The
// verbs stay inert while the tree is being replaced, but the sentence they give has
// to be the read that is in flight — the rows on screen are the store's, so *the
// servers have not been read* is a sentence that is not true there.
describe('a read in flight says what is in flight', () => {
  it('keeps the rows drawn and names the read while its answer is held', async () => {
    mountDialog()
    await flush()
    act(() => useSettingsStore.getState().selectServer(1))
    expect(button('servers-delete').title).toBe('Delete')

    let answer: ((value: Response) => void) | null = null
    calls = stubSettingsRoutes({
      servers: () => new Promise<Response>((resolve) => void (answer = resolve)),
    })
    reread()
    await flush()

    // The caption and the rows are separate siblings: the tree keeps its rows.
    expect(
      document.querySelector('[data-testid="connection-tree-caption"]')?.textContent,
    ).toContain('Loading servers…')
    expect(serverRows()).toHaveLength(2)

    expect(button('servers-delete').disabled).toBe(true)
    expect(button('servers-delete').title).toContain('read is in flight')
    expect(button('servers-delete').title).not.toContain('have not been read')
    expect(button('servers-add').disabled).toBe(true)
    expect(button('servers-add').title).toContain('read is in flight')

    await act(async () => {
      answer?.(
        jsonResponse({
          servers: tree(),
          caps: {},
          unassigned: { agentsWithoutModel: 0, agents: 4 },
        }),
      )
      await vi.advanceTimersByTimeAsync(0)
    })

    expect(button('servers-delete').disabled).toBe(false)
    expect(button('servers-delete').title).toBe('Delete')
    expect(button('servers-add').disabled).toBe(false)
  })
})

describe('a connection that has never been read has no row to act on', () => {
  it('says so, and keeps the verbs inert', async () => {
    calls = stubSettingsRoutes({ servers: refused })
    mountDialog()
    await settle()

    expect(serverRows()).toHaveLength(0)
    expect(button('servers-delete').disabled).toBe(true)
    expect(button('servers-delete').title).toContain('not been read')
    expect(button('servers-add').disabled).toBe(true)
  })
})

// The MCP section's priority: a read that failed is the fact, and the declaration
// file's own note must not paint over it.
describe('the MCP section over a refused read', () => {
  const refusedMcp = () =>
    Promise.resolve(jsonResponse({ detail: 'the hub refused this workspace' }, false, 429))

  it('says what the route refused with, not what the file holds', async () => {
    setMcpSettings('absent')
    calls = stubSettingsRoutes({ mcpAnswer: refusedMcp })
    mountDialog()
    act(() => useSettingsStore.getState().setSection('mcp'))
    await settle()

    expect(bandText()).toContain('the hub refused this workspace')
    expect(bandText()).not.toContain('No user connectors declared yet')
  })
})
