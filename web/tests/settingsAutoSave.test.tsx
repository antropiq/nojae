import '@testing-library/jest-dom/vitest'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { act, cleanup, fireEvent, render } from '@testing-library/react'

import { Providers } from '../src/app/providers'
import { queryClient } from '../src/app/query-client'
import { SettingsDialog } from '../src/features/settings/SettingsDialog/SettingsDialog'
import { AUTOSAVE_DELAY_MS } from '../src/shared/domain/connection-rules'
import { queryKeys } from '../src/shared/api/keys'
import { useSettingsStore } from '../src/store/settings'
import { useWorkspaceStore } from '../src/store/workspace'
import {
  getCalls,
  postCount,
  postFor,
  posts,
  resetSettings,
  stubSettingsRoutes,
  type RecordedCall,
} from './support/settings-harness'

// ---------------------------------------------------------------------------
// The Settings dialog's auto-save, mounted for real.
//
// There is no `Save` anywhere in the dialog: a form is written when it stops
// changing, a hub tick is written as it is made, and every gesture that replaces a
// form (moving the selection, `Close`) writes what it is about to drop first. So the
// questions this suite asks are the three the mechanism can get wrong:
//
//   * a keystroke lands on **its own row's** route, once, and not before the debounce
//     has run;
//   * a form the store would refuse is **not** posted — the reason is the band's;
//   * nothing typed is left behind by a click.
//
// Wording, colour and geometry are the e2e spec's, not a unit test's.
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

/** Let the debounce run and the write it makes land. */
async function settle(): Promise<void> {
  await act(async () => {
    await vi.advanceTimersByTimeAsync(AUTOSAVE_DELAY_MS + 50)
  })
}

function button(testid: string): HTMLButtonElement {
  return document.querySelector(`[data-testid="${testid}"]`) as HTMLButtonElement
}

function field(testid: string): HTMLInputElement {
  return document.querySelector(`[data-testid="${testid}"]`) as HTMLInputElement
}

function bandText(): string {
  return document.querySelector('[data-testid="settings-message"]')?.textContent ?? ''
}

function type(testid: string, value: string): void {
  fireEvent.change(field(testid), { target: { value } })
}

/** The tree's rows, by the text the read answered them with. */
function row(testid: string, name: string): HTMLButtonElement {
  const rows = [...document.querySelectorAll<HTMLButtonElement>(`[data-testid="${testid}"]`)]
  const found = rows.find((node) => node.textContent?.includes(name))
  if (!found) throw new Error(`no ${testid} row named ${name}`)
  return found
}

function serverRows(): number {
  return document.querySelectorAll('[data-testid="tree-server-name"]').length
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

describe('the dialog writes a form as soon as it stops changing', () => {
  it('has no Save verb in any of its sections', async () => {
    mountDialog()
    await flush()
    expect(serverRows()).toBe(2)

    const names = [...document.querySelectorAll('button')].map(
      (node) => `${node.getAttribute('aria-label') ?? ''} ${node.textContent ?? ''}`,
    )
    expect(names.filter((name) => /\bSave\b/.test(name))).toEqual([])
    // Including the boot-flags section: a row of read-only values has no verb
    // because nothing there can be written, which is the same reason the other
    // three have none — the write is the gesture, not a button.
    for (const section of ['servers', 'mcp', 'lsp', 'boot'] as const) {
      act(() => useSettingsStore.getState().setSection(section))
      await flush()
      expect(document.body.textContent).not.toMatch(/\bSave\b/)
    }
  })

  it('posts the typed server once the form stops changing, on the save route', async () => {
    mountDialog()
    await flush()
    fireEvent.click(row('tree-server-name', 'Local'))
    await flush()
    expect(posts(calls)).toHaveLength(0)

    type('server-name', 'Local-renamed')
    // Nothing is posted while the hand is still typing.
    expect(posts(calls)).toHaveLength(0)

    await settle()
    expect(postFor(calls, '/api/servers/save')?.[1]).toMatchObject({
      id: 1,
      name: 'Local-renamed',
      url: 'http://x/v1',
    })
    // The write made two other caches untrue, and the mutation says so rather than
    // waiting for a reload: the catalogue the composer's dropdown and the occupancy
    // badge read, and the agent list whose rows a model write can re-point.
    expect(getCalls(calls, '/api/config').length).toBeGreaterThan(1)
    // One write per shape of the form: the same bytes are never posted twice.
    await settle()
    expect(postCount(calls, '/api/servers/save')).toBe(1)
  })

  it('writes a model to its own route and never its server', async () => {
    mountDialog()
    await flush()
    act(() => useSettingsStore.getState().toggleServerExpanded(1))
    await flush()
    fireEvent.click(row('tree-model-name', 'alpha'))
    await flush()

    type('model-sampler-temperature', '0.7')
    await settle()

    expect(postFor(calls, '/api/models/save')?.[1]).toMatchObject({ id: 10, temperature: 0.7 })
    expect(postFor(calls, '/api/servers/save')).toBeUndefined()
    // The credential is a server column: a model body that grew one would be a
    // second, unmanaged copy of a secret.
    expect(JSON.stringify(postFor(calls, '/api/models/save')?.[1])).not.toMatch(/api[_K]key/i)
  })

  it('reads a comma-decimal sampler as the number it stands for', async () => {
    mountDialog()
    await flush()
    act(() => useSettingsStore.getState().toggleServerExpanded(1))
    await flush()
    fireEvent.click(row('tree-model-name', 'alpha'))
    await flush()

    // French typing: the field is text so the comma survives to the draft, which
    // holds 0.95 — the same number the dot spelling reaches.
    type('model-sampler-temperature', '0,95')
    await settle()
    expect(postFor(calls, '/api/models/save')?.[1]).toMatchObject({ temperature: 0.95 })

    type('model-sampler-topP', '0.5')
    await settle()
    const last = posts(calls).filter(([url]) => url.includes('/api/models/save')).pop()
    expect(last?.[1]).toMatchObject({ temperature: 0.95, topP: 0.5 })
  })

  it('does not post a form the store would refuse, and says why in the band', async () => {
    mountDialog()
    await flush()
    fireEvent.click(button('servers-add'))
    await flush()

    type('server-name', 'Named')
    await settle()
    expect(posts(calls)).toHaveLength(0)
    expect(bandText()).toContain('url must not be empty')

    // The keystroke that completes the form is what gets written, and as an add.
    type('server-url', 'http://z/v1')
    await settle()
    expect(postFor(calls, '/api/servers/add')).toBeDefined()
    expect(postFor(calls, '/api/servers/save')).toBeUndefined()
  })

  it('lands an unsaved row on its stored id, so the next keystroke is an update', async () => {
    mountDialog()
    await flush()
    fireEvent.click(button('servers-add'))
    await flush()
    type('server-name', 'Third')
    type('server-url', 'http://z/v1')
    await settle()

    // The fake store's new row is id 3, and the form is addressed to it without a
    // re-read: the next keystroke updates this row instead of adding again.
    expect(useSettingsStore.getState().serverDraft?.id).toBe(3)
    expect(postFor(calls, '/api/servers/add')).toBeDefined()

    type('server-url', 'http://moved/v1')
    await settle()
    expect(postFor(calls, '/api/servers/save')?.[1]).toMatchObject({
      id: 3,
      url: 'http://moved/v1',
    })
    expect(postCount(calls, '/api/servers/add')).toBe(1)
  })
})

describe('nothing typed is left behind by a click', () => {
  it('`Close` inside the debounce window writes the keystroke and leaves', async () => {
    mountDialog()
    await flush()
    fireEvent.click(row('tree-server-name', 'Local'))
    await flush()
    type('server-name', 'Local-renamed')
    expect(posts(calls)).toHaveLength(0)

    fireEvent.click(button('settings-close'))
    await settle()

    expect(postFor(calls, '/api/servers/save')?.[1]).toMatchObject({ name: 'Local-renamed' })
    expect(useSettingsStore.getState().open).toBe(false)
    expect(useSettingsStore.getState().serverDraft).toBeNull()
  })

  it('moving to another row writes the row being left', async () => {
    mountDialog()
    await flush()
    fireEvent.click(row('tree-server-name', 'Local'))
    await flush()
    type('server-name', 'Local-renamed')

    fireEvent.click(row('tree-server-name', 'Cloud'))
    await settle()

    expect(postFor(calls, '/api/servers/save')?.[1]).toMatchObject({ id: 1, name: 'Local-renamed' })
    // The write does not drag the user back to the row they clicked away from.
    expect(useSettingsStore.getState().selectedServerId).toBe(2)
  })

  it('a hub tick is written on the spot, with the ids and nothing else', async () => {
    const folder = useWorkspaceStore.getState().workspace
    const declaration = {
      installed: true,
      servers: [
        { id: 'pyright', label: 'Pyright', active: true, status: 'running', error: null },
        { id: 'vue', label: 'Vue', active: false, status: 'stopped', error: null },
      ],
      serversError: null,
    }
    calls = stubSettingsRoutes({ lsp: declaration })
    queryClient.setQueryData(queryKeys.lsp(folder), declaration)
    mountDialog()
    await flush()
    expect(useSettingsStore.getState().lspActivated).toEqual(['pyright'])

    act(() => useSettingsStore.getState().setSection('lsp'))
    await flush()

    const switches = [
      ...document.querySelectorAll<HTMLInputElement>('[data-testid="hub-activate"] input'),
    ]
    fireEvent.click(switches[1] as HTMLInputElement)
    await settle()

    expect(String(postFor(calls, '/api/lsp')?.[0])).toContain('/api/lsp')
    // A `maxIterations` in the body would be a second writer of a value that left
    // the dialog: this section owns the activation flags and nothing else.
    expect(postFor(calls, '/api/lsp')?.[1]).toEqual({ enabled: ['pyright', 'vue'] })
    expect(useSettingsStore.getState().writeError).toBeNull()
  })

  it('re-derives the hub ticks on reopen and never writes an empty activation', async () => {
    const folder = useWorkspaceStore.getState().workspace
    const declaration = {
      installed: true,
      connectors: [
        { id: 'fetch', label: 'Fetch', active: true, status: 'running', error: null },
      ],
      externalsError: null,
    }
    calls = stubSettingsRoutes({ mcp: declaration })
    queryClient.setQueryData(queryKeys.mcp(folder), declaration)
    mountDialog()
    await flush()
    expect(useSettingsStore.getState().mcpActivated).toEqual(['fetch'])

    fireEvent.click(button('settings-close'))
    await settle()
    expect(useSettingsStore.getState().open).toBe(false)
    // The close drops the copies; the declaration is untouched.
    expect(postFor(calls, '/api/mcp')).toBeUndefined()

    // A reopen re-derives the ticks from the declaration, so the switches show the
    // truth rather than "every connector off".
    act(() => useSettingsStore.getState().openDialog())
    await flush()
    expect(useSettingsStore.getState().mcpActivated).toEqual(['fetch'])

    fireEvent.click(button('settings-close'))
    await settle()
    expect(postFor(calls, '/api/mcp')).toBeUndefined()
  })
})
