import '@testing-library/jest-dom/vitest'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { act, cleanup, fireEvent, render } from '@testing-library/react'

import { Providers } from '../src/app/providers'
import { SettingsDialog } from '../src/features/settings/SettingsDialog/SettingsDialog'
import { deleteAsks } from '../src/shared/domain/connection-rules'
import { useSettingsStore } from '../src/store/settings'
import { resetSettings, stubSettingsRoutes, type RecordedCall } from './support/settings-harness'

// ---------------------------------------------------------------------------
// Where the delete confirmation is, and what it says.
//
// `Delete` asks, and the answer has to be **next to the verb that asked**: a question
// and two glyphs on the far side of a wide dialog are not found at first glance. So
// the toolbar carries the question naming the row, then its two answers — and the
// question's place is reserved, so asking for one moves nothing.
//
// What the delete takes with it — a server's models, and the agents that ran on them
// — is too long for a toolbar, so it stays in the dialog's band.
// ---------------------------------------------------------------------------

let calls: RecordedCall[] = []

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

function node(testid: string): HTMLElement {
  const found = document.querySelector<HTMLElement>(`[data-testid="${testid}"]`)
  if (!found) throw new Error(`no [data-testid="${testid}"] on screen`)
  return found
}

function maybeNode(testid: string): HTMLElement | null {
  return document.querySelector<HTMLElement>(`[data-testid="${testid}"]`)
}

/** What the question line holds, '' when nothing is being confirmed. */
function question(): string {
  return node('servers-delete-question').textContent ?? ''
}

function bandText(): string {
  return node('settings-message').textContent ?? ''
}

function deletes(): RecordedCall[] {
  return calls.filter((call) => call.url === '/api/servers/delete')
}

/** The tree's server rows, by the name the read answered them with. */
function serverRow(name: string): HTMLElement {
  const rows = [...document.querySelectorAll<HTMLElement>('[data-testid="tree-server-name"]')]
  const found = rows.find((row) => row.textContent?.includes(name))
  if (!found) throw new Error(`no server row named ${name}`)
  return found
}

/** The toolbar's items, as the DOM order the user reads them. */
function toolbarOrder(): string[] {
  const bar = node('servers-delete').parentElement
  if (!bar) throw new Error('the Delete verb is not in the toolbar')
  return [...bar.children].map(
    (child) => child.getAttribute('data-testid') ?? child.textContent?.trim() ?? '',
  )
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

describe('the delete confirmation sits beside the verb that asked it', () => {
  it('holds no question until a delete is asked for', async () => {
    mountDialog()
    await flush()

    expect(question()).toBe('')
    expect(maybeNode('servers-cancel-delete')).toBeNull()
    expect(maybeNode('servers-confirm-delete')).toBeNull()
  })

  it('puts the question and the two answers right after Delete', async () => {
    mountDialog()
    await flush()
    fireEvent.click(serverRow('Local'))
    await flush()

    fireEvent.click(node('servers-delete'))
    await flush()

    // The question names the row that was clicked and asks it.
    expect(question()).toBe(deleteAsks({ kind: 'server', name: 'Local', models: 1 }).question)
    expect(question()).toContain('Local')
    expect(question().endsWith('?')).toBe(true)

    const order = toolbarOrder()
    expect(order.indexOf('servers-delete')).toBeLessThan(order.indexOf('servers-delete-question'))
    expect(order.indexOf('servers-delete-question')).toBeLessThan(
      order.indexOf('servers-cancel-delete'),
    )
    expect(order.indexOf('servers-cancel-delete')).toBeLessThan(
      order.indexOf('servers-confirm-delete'),
    )
  })

  it('writes nothing until the answer is given, and says what it takes with it', async () => {
    mountDialog()
    await flush()
    fireEvent.click(serverRow('Local'))
    await flush()
    fireEvent.click(node('servers-delete'))
    await flush()

    // Asking is not deleting: the row is still there and nothing was posted.
    expect(deletes()).toHaveLength(0)
    expect(serverRow('Local').textContent).toContain('Local')
    // The band carries the consequence, which is the half that does not fit a
    // toolbar: the models under the server, and the agents running on them.
    expect(bandText()).toContain('1 model')
    expect(bandText()).toContain('no model')

    fireEvent.click(node('servers-confirm-delete'))
    await flush()

    expect(deletes()).toEqual([{ url: '/api/servers/delete', method: 'POST', body: { id: 1 } }])
  })

  it('changes nothing when the answer is Cancel', async () => {
    mountDialog()
    await flush()
    fireEvent.click(serverRow('Local'))
    await flush()
    fireEvent.click(node('servers-delete'))
    await flush()

    fireEvent.click(node('servers-cancel-delete'))
    await flush()

    expect(question()).toBe('')
    expect(deletes()).toHaveLength(0)
    expect(serverRow('Local').textContent).toContain('Local')
  })

  it('abandons the question when the selection moves away', async () => {
    mountDialog()
    await flush()
    fireEvent.click(serverRow('Local'))
    await flush()
    fireEvent.click(node('servers-delete'))
    await flush()
    expect(question()).toContain('Local')

    fireEvent.click(serverRow('Cloud'))
    await flush()

    // A question left standing would name a row that is no longer selected.
    expect(question()).toBe('')
    expect(maybeNode('servers-confirm-delete')).toBeNull()
  })
})
