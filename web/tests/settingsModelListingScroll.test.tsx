import '@testing-library/jest-dom/vitest'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { act, cleanup, fireEvent, render, screen } from '@testing-library/react'

import { Providers } from '../src/app/providers'
import { SettingsDialog } from '../src/features/settings/SettingsDialog/SettingsDialog'
import { useSettingsStore } from '../src/store/settings'
import {
  jsonResponse,
  posts,
  resetSettings,
  stubSettingsRoutes,
  type RecordedCall,
} from './support/settings-harness'

// ---------------------------------------------------------------------------
// The fetched-models listing is the server page's **own** scroll area: every name
// the endpoint answered with is drawn, and more than the frame holds is reached by
// scrolling — the dialog frame never grows with the answer.
// ---------------------------------------------------------------------------

const MANY = Array.from({ length: 20 }, (_unused, index) => `model-${index}`)

let calls: RecordedCall[] = []

function mountDialog(): void {
  render(
    <Providers>
      <SettingsDialog />
    </Providers>,
  )
  act(() => useSettingsStore.getState().openDialog())
}

async function flush(): Promise<void> {
  await act(async () => {
    await vi.advanceTimersByTimeAsync(0)
  })
}

/** The listing route answers from this holder, so a case chooses what the
 * endpoint says without re-stubbing the harness. */
const listing = { names: [] as readonly string[] }

/** Open the first server's tree row, then ask *Fetch models* — the endpoint
 * answers with whatever the holder holds at that moment. */
async function fetchListing(names: readonly string[]): Promise<void> {
  listing.names = names
  const [firstServer] = screen.getAllByTestId('tree-server-name')
  if (!firstServer) throw new Error('the tree holds no server row')
  fireEvent.click(firstServer)
  await flush()
  fireEvent.click(screen.getByTestId('servers-fetch-models'))
  await flush()
}

function listingRows(): HTMLElement[] {
  return [...document.querySelectorAll<HTMLElement>('[data-testid="model-listing-row"]')]
}

function listingNames(): (string | undefined)[] {
  return listingRows().map(
    (row) => row.querySelector('[data-testid="model-listing-name"]')?.textContent ?? undefined,
  )
}

beforeEach(() => {
  vi.useFakeTimers()
  resetSettings()
  listing.names = []
  calls = stubSettingsRoutes({ models: () => jsonResponse({ models: listing.names }) })
})

afterEach(() => {
  cleanup()
  vi.useRealTimers()
  vi.unstubAllGlobals()
})

describe('the fetched-models listing', () => {
  it('draws every name the endpoint answered with', async () => {
    mountDialog()
    await flush()
    await fetchListing(MANY)

    expect(listingNames()).toEqual(MANY)
  })

  it('scrolls inside itself: the listing box is the scroll area, not the frame', async () => {
    mountDialog()
    await flush()
    await fetchListing(MANY)

    // The listing box is its own scroll area, and the endpoint was dialed once.
    const listing = document.querySelector('[data-testid="model-listing"]') as HTMLElement
    expect(listing).not.toBeNull()
    expect(getComputedStyle(listing).overflowY).toBe('auto')
    expect(calls.filter((call) => call.url.startsWith('/api/models?'))).toHaveLength(1)
  })

  it('holds the listing head visible while the rows scroll under it', async () => {
    mountDialog()
    await flush()
    await fetchListing(MANY)

    // The head is sticky and the scroll area is its box, so the column names stay
    // on screen while the rows move under them.
    const listing = document.querySelector('[data-testid="model-listing"]') as HTMLElement
    const head = listing.querySelector('thead') as HTMLElement
    expect(getComputedStyle(head).position).toBe('sticky')
  })

  it('adds a listed name as a model of the selected server', async () => {
    mountDialog()
    await flush()
    await fetchListing(MANY)

    const [first] = listingRows()
    if (!first) throw new Error('the listing holds no row')
    fireEvent.click(first.querySelector('[data-testid="model-listing-add"]') as Element)
    await flush()

    // The gesture posts the name under the selected server, then opens the new
    // model's form.
    const posted = posts(calls).find(([url]) => url === '/api/models/add')
    expect(posted?.[1]).toMatchObject({ name: 'model-0', serverId: 1 })
    // The listing is replaced by the new model's form: the tree holds the row now.
    expect(useSettingsStore.getState().selectedModelId).not.toBeNull()
    expect(document.querySelector('[data-testid="model-settings-page"]')).not.toBeNull()
  })
})
