import '@testing-library/jest-dom/vitest'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { act, cleanup, fireEvent, render } from '@testing-library/react'

import { Providers } from '../src/app/providers'
import { SettingsDialog } from '../src/features/settings/SettingsDialog/SettingsDialog'
import { useSettingsStore } from '../src/store/settings'
import { resetSettings, stubSettingsRoutes } from './support/settings-harness'

// ---------------------------------------------------------------------------
// Where the caret is around a disclosure in the servers tree.
//
// Opening a section must not move the caret. The arrow is its own control,
// separate from the row's name, so opening a list without editing its server is
// possible — and after the gesture the caret is still on the arrow. The one place
// the tree *does* move the caret is a model added from the listing: its row takes
// the focus.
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

function node(testid: string, at = 0): HTMLElement {
  const found = [...document.querySelectorAll<HTMLElement>(`[data-testid="${testid}"]`)]
  const one = found[at]
  if (!one) throw new Error(`no [data-testid="${testid}"] on screen`)
  return one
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

describe('where the caret is around a disclosure', () => {
  it('stays on the arrow when it opens, and when it closes', async () => {
    mountDialog()
    await flush()

    const arrow = node('tree-server-disclosure')
    arrow.focus()
    expect(document.activeElement).toBe(arrow)

    // The keyboard gesture: the icon under the caret is replaced by the open arrow
    // and the model rows appear, but the caret does not move — not to the body, and
    // not into the list it just grew.
    fireEvent.click(arrow)
    await flush()
    expect(node('tree-server-models').textContent).toContain('alpha')
    expect(document.activeElement).toBe(arrow)

    fireEvent.click(node('tree-server-disclosure'))
    await flush()
    expect(document.querySelectorAll('[data-testid="tree-server-models"]')).toHaveLength(0)
    expect(document.activeElement).toBe(node('tree-server-disclosure'))
  })

  it('opens a list without selecting its server', async () => {
    mountDialog()
    await flush()

    // One control doing both would make "open without editing" impossible, which is
    // why the arrow and the name are two buttons — and why the caret's landing point
    // is the arrow's own gesture, not the row's.
    fireEvent.click(node('tree-server-disclosure'))
    await flush()
    expect(useSettingsStore.getState().selectedServerId).toBeNull()
    expect(useSettingsStore.getState().serverDraft).toBeNull()
  })

  it('lands the caret on a model row when the listing adds one', async () => {
    mountDialog()
    await flush()
    act(() => {
      useSettingsStore.getState().selectServer(1)
      useSettingsStore.getState().toggleServerExpanded(1)
    })
    await flush()

    // The name is already in the field, so focusing the row is what makes the tree's
    // keyboard position coherent and lets Tab walk into the form from there.
    act(() => {
      useSettingsStore.setState({ focusTreeRowId: 10 })
    })
    await flush()

    const row = node('tree-model-name')
    expect(document.activeElement).toBe(row)
    // The ask is spent: a flag left standing would re-steal the caret on the next
    // render of the row.
    expect(useSettingsStore.getState().focusTreeRowId).toBeNull()
  })
})
