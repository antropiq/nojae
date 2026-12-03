import '@testing-library/jest-dom/vitest'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { act, cleanup, render } from '@testing-library/react'

import { Providers } from '../src/app/providers'
import { SettingsDialog } from '../src/features/settings/SettingsDialog/SettingsDialog'
import { useSettingsStore } from '../src/store/settings'
import { jsonResponse, resetSettings, stubSettingsRoutes } from './support/settings-harness'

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
