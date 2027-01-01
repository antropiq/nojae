import '@testing-library/jest-dom/vitest'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { act, cleanup, render } from '@testing-library/react'

import { Providers } from '../src/app/providers'
import { queryClient } from '../src/app/query-client'
import { SettingsDialog } from '../src/features/settings/SettingsDialog/SettingsDialog'
import { queryKeys } from '../src/shared/api/keys'
import { useSettingsStore } from '../src/store/settings'
import { useWorkspaceStore } from '../src/store/workspace'
import {
  jsonResponse,
  resetSettings,
  setMcpSettings,
  stubSettingsRoutes,
} from './support/settings-harness'

// ---------------------------------------------------------------------------
// The one app-level notice that replaced the three per-workspace file blocks.
//
// There is no settings file any more: the dialog edits the settings store's own
// routes. What it says is the store-level question — *is the store usable, and does
// it hold at least one model?* — and the sentence for an unusable store is the
// server's: the dialog shows it verbatim and translates nothing, so a client can
// never print a path or a name the server did not give it.
//
// Where it says it is the **one message band** at the bottom of the dialog, not a
// block above the fields. The two sentences below are `messageFor`'s findings, so
// this suite reads the band.
// ---------------------------------------------------------------------------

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

function band(): HTMLElement {
  return document.querySelector('[data-testid="settings-message"]') as HTMLElement
}

function bandRole(): string | null {
  return band().getAttribute('role')
}

beforeEach(() => {
  vi.useFakeTimers()
  resetSettings()
  stubSettingsRoutes()
})

afterEach(() => {
  cleanup()
  vi.useRealTimers()
  vi.unstubAllGlobals()
})

describe('the dialog shows one store-level notice', () => {
  it('says nothing once a model is configured', async () => {
    mountDialog()
    await flush()

    // A configured store answers no sentence at all, and the dialog invents none:
    // neither a file's name nor a path it was not given.
    expect(band().textContent).toBe('')
    expect(document.body.textContent).not.toContain('nojae-settings.json')
    expect(document.body.textContent).not.toContain('nojae-test-settings.json')

    // And the working location is not a row of this dialog: the folder belongs to
    // the tab and lives in the app bar's field. The old boot spec asserted the same
    // absence through the section strip, which is what the mounted dialog offers
    // here in place of a Pico class.
    const sections = [...document.querySelectorAll('[data-testid^="settings-section-"]')].map(
      (node) => node.textContent ?? '',
    )
    expect(sections.length).toBeGreaterThan(0)
    expect(sections.join(' ')).not.toMatch(/working|folder|location/i)
  })

  // The notice a fresh install actually meets: four agents, no models, so every one
  // of them is unrunnable until the user assigns one.
  it('says so when the store holds no model', async () => {
    stubSettingsRoutes({
      config: () => jsonResponse({ models: [], store: { usable: true, sentence: null } }),
    })
    mountDialog()
    await flush()

    expect(band().textContent).toContain('No model is configured yet')
    expect(bandRole()).toBe('alert')
  })

  it('shows the server’s own sentence for an unusable store', async () => {
    // The wording is the one `src/core/appdb/gate.py` raises for a file SQLite
    // will not open, captured from the real route with a store the boot refused.
    const sentence =
      "nojae's settings store at /srv/nojae.db cannot be used (file is not a database)."
    stubSettingsRoutes({
      // The route refuses the read with 422 and that sentence as its detail: the
      // band prints the answer it was given, path included, and adds nothing.
      config: () => jsonResponse({ detail: sentence }, false, 422),
    })
    mountDialog()
    await flush()

    expect(band().textContent).toBe(sentence)
    expect(bandRole()).toBe('alert')
  })
})

// The MCP section's own lines: the declaration file's three states, and the notes
// the reader puts on them. Absence is normal, damage is not, and a retired entry is
// a note about the file rather than a failure of a connector.
describe('the MCP section says what the declaration file is', () => {
  /** The three app-owned rows, as the route answers them in a workspace with no file. */
  const APP_OWNED = {
    installed: true,
    connectors: [
      {
        id: 'console',
        label: 'Console',
        description: 'Runs a command.',
        active: true,
        status: 'running',
        error: null,
        appOwned: true,
      },
      {
        id: 'fedit',
        label: 'File editor',
        description: 'Edits files.',
        active: true,
        status: 'running',
        error: null,
        appOwned: true,
      },
      {
        id: 'planner',
        label: 'Planner',
        description: 'Reads the store.',
        active: true,
        status: 'running',
        error: null,
        appOwned: true,
      },
    ],
    externalsError: null,
  }

  function openMcpSection(): void {
    mountDialog()
    act(() => useSettingsStore.getState().setSection('mcp'))
  }

  function hubRows(): HTMLElement[] {
    return [...document.querySelectorAll<HTMLElement>('[data-testid="hub-row"]')]
  }

  it('reads no declaration file as “no user connectors yet”, as a status', async () => {
    stubSettingsRoutes({ mcp: APP_OWNED })
    setMcpSettings('absent')
    openMcpSection()
    await flush()

    expect(band().textContent).toContain('No user connectors declared yet')
    expect(band().textContent).toContain('declaring one creates')
    // A status, not an alert — and not the damaged-file wording.
    expect(bandRole()).toBe('status')
    expect(band().textContent).not.toContain('damaged')
    // The app's tools are still there, so nothing reads as something to fix.
    expect(hubRows()).toHaveLength(3)
  })

  it('says the file is damaged only when it is', async () => {
    stubSettingsRoutes({ mcp: APP_OWNED })
    setMcpSettings('unreadable', 'mcp-settings.json is not readable JSON')
    openMcpSection()
    await flush()

    expect(band().textContent).toContain('damaged')
    // It costs the user connectors and the switches only, and it says the app's own
    // tools still run rather than borrowing the absence sentence.
    expect(band().textContent).toContain('still run')
    expect(band().textContent).not.toContain('declared yet')
    expect(bandRole()).toBe('alert')
    expect(hubRows()).toHaveLength(3)
  })

  it('says nothing for a file that holds only switches', async () => {
    stubSettingsRoutes({ mcp: APP_OWNED })
    setMcpSettings('existing')
    openMcpSection()
    await flush()

    expect(band().textContent).toBe('')
    expect(hubRows()).toHaveLength(3)
  })

  it('prints the retired entries the reader reported, over rows that are fine', async () => {
    const folder = useWorkspaceStore.getState().workspace
    const note = "'console': the app starts this connector itself"
    const retired = { ...APP_OWNED, externalsError: note }
    stubSettingsRoutes({ mcp: retired })
    queryClient.setQueryData(queryKeys.mcp(folder), retired)
    setMcpSettings('existing')
    openMcpSection()
    await flush()

    // The note reaches the user whether or not a row failed; the three app-owned
    // rows are still drawn.
    expect(band().textContent).toBe(note)
    expect(bandRole()).toBe('status')
    expect(hubRows()).toHaveLength(3)
  })
})
