import '@testing-library/jest-dom/vitest'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { act, cleanup, fireEvent, render } from '@testing-library/react'

import { Providers } from '../src/app/providers'
import { queryClient } from '../src/app/query-client'
import { SettingsDialog } from '../src/features/settings/SettingsDialog/SettingsDialog'
import { AUTOSAVE_DELAY_MS } from '../src/shared/domain/connection-rules'
import { queryKeys } from '../src/shared/api/keys'
import { useHubStore } from '../src/store/hubs'
import { useSettingsStore } from '../src/store/settings'
import { useWorkspaceStore } from '../src/store/workspace'
import {
  envelope,
  getCalls,
  jsonResponse,
  modelRow,
  postCount,
  postFor,
  posts,
  resetSettings,
  serverRow,
  stubSettingsRoutes,
  tree,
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

/** The hub section's rows, in the order the read answered them. */
function hubRows(): HTMLElement[] {
  return [...document.querySelectorAll<HTMLElement>('[data-testid="hub-row"]')]
}

/** One app-owned connector and one the user declared, as `GET /api/mcp` answers them. */
const DECLARED = {
  installed: true,
  connectors: [
    {
      id: 'console',
      label: 'Console',
      description: 'Runs one command in the workspace and returns its output.',
      active: true,
      status: 'running',
      error: null,
      appOwned: true,
    },
    {
      id: 'fetch',
      label: 'fetch',
      description: 'Fetches a page.',
      active: true,
      status: 'stopped',
      error: null,
      appOwned: false,
    },
  ],
  externalsError: null,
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
    const last = posts(calls)
      .filter(([url]) => url.includes('/api/models/save'))
      .pop()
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

  it('writes a dirty model even while a hidden server draft is invalid', async () => {
    mountDialog()
    await flush()
    // Make the selected server's draft one the store would refuse: an empty URL.
    fireEvent.click(row('tree-server-name', 'Local'))
    await flush()
    type('server-url', '')
    await settle()
    expect(posts(calls)).toHaveLength(0)

    // Select one of its models — the invalid server draft stays behind, hidden — and edit it.
    act(() => useSettingsStore.getState().toggleServerExpanded(1))
    await flush()
    fireEvent.click(row('tree-model-name', 'alpha'))
    await flush()
    type('model-sampler-temperature', '0.7')
    await settle()

    // The model is written on its own route: the hidden invalid server form no
    // longer takes priority over it.
    expect(postFor(calls, '/api/models/save')?.[1]).toMatchObject({ id: 10, temperature: 0.7 })
    expect(postFor(calls, '/api/servers/save')).toBeUndefined()
  })

  it('lands a new model on its own server’s row, not another server’s same-named one', async () => {
    // Server 1 holds `alpha`; server 2 holds `beta` but not `alpha`.
    const store = [
      serverRow(1, 'Local', 'http://x/v1', 'k', [modelRow(10, 'alpha')]),
      serverRow(2, 'Cloud', 'https://y/v1', '', [modelRow(11, 'beta', { serverId: 2 })]),
    ]
    // The add answers with the tree after the write: server 2 now holds the new
    // `alpha` under its own id (20), alongside `beta`.
    const afterAdd = [
      serverRow(1, 'Local', 'http://x/v1', 'k', [modelRow(10, 'alpha')]),
      serverRow(2, 'Cloud', 'https://y/v1', '', [
        modelRow(11, 'beta', { serverId: 2 }),
        modelRow(20, 'alpha', { serverId: 2 }),
      ]),
    ]
    calls = stubSettingsRoutes({
      store,
      saves: { '/api/models/add': () => jsonResponse(envelope(afterAdd)) },
    })
    mountDialog()
    await flush()
    // Select server 2's model, then Add a new model under that same server.
    act(() => useSettingsStore.getState().toggleServerExpanded(2))
    await flush()
    fireEvent.click(row('tree-model-name', 'beta'))
    await flush()
    fireEvent.click(button('servers-add'))
    await flush()
    type('model-name', 'alpha')
    await settle()

    // The new model is addressed to server 2's row (id 20), never server 1's
    // `alpha` (id 10) — the next edit must not target the other server's model.
    expect(useSettingsStore.getState().modelDraft?.id).toBe(20)
  })

  it('writes a numeric-looking string edit, not the same number', async () => {
    mountDialog()
    await flush()
    fireEvent.click(row('tree-server-name', 'Local'))
    await flush()
    // Land a numeric-looking name first, so the stored row is numeric-looking too.
    type('server-name', '1')
    await settle()
    // "01" is a different name, not the same number: the edit must be written.
    type('server-name', '01')
    await settle()
    const saves = posts(calls).filter(([url]) => url.includes('/api/servers/save'))
    expect(saves).toHaveLength(2)
    expect(saves[1]?.[1]).toMatchObject({ name: '01' })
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

  it('a write that never reached the store is owed again on the next pause', async () => {
    let attempts = 0
    calls = stubSettingsRoutes({
      saves: {
        '/api/servers/save': (body) => {
          attempts += 1
          if (attempts === 1) return Promise.reject(new TypeError('Failed to fetch'))
          // The answer reflects the write, the way the real route does.
          const servers = tree().map((server) =>
            server.id === Number(body.id)
              ? {
                  ...server,
                  name: String(body.name),
                  url: String(body.url),
                  apiKey: String(body.apiKey ?? ''),
                }
              : server,
          )
          return Promise.resolve(jsonResponse(envelope(servers)))
        },
      },
    })
    mountDialog()
    await flush()
    fireEvent.click(row('tree-server-name', 'Local'))
    await flush()

    type('server-name', 'Local-renamed')
    await settle()
    // The bytes never reached the store: the band says so, and the write is owed.
    expect(useSettingsStore.getState().writeError).toContain('Network unavailable')
    expect(postCount(calls, '/api/servers/save')).toBe(1)

    // The next pause posts the owed bytes again, and the success clears the band.
    await settle()
    expect(postCount(calls, '/api/servers/save')).toBe(2)
    expect(useSettingsStore.getState().writeError).toBeNull()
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

  it('`Close` abandons a pending delete and still writes the form', async () => {
    mountDialog()
    await flush()
    fireEvent.click(row('tree-server-name', 'Local'))
    await flush()
    type('server-name', 'Local-renamed')
    // The pending question holds auto-save back.
    fireEvent.click(button('servers-delete'))
    await flush()
    expect(document.querySelector('[data-testid="servers-confirm-delete"]')).not.toBeNull()

    fireEvent.click(button('settings-close'))
    await settle()

    // The close drops the question and still writes the form it is leaving.
    expect(useSettingsStore.getState().open).toBe(false)
    expect(postFor(calls, '/api/servers/save')?.[1]).toMatchObject({ id: 1, name: 'Local-renamed' })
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

  it('a hub tick whose write never lands rolls the switch back and says so', async () => {
    const folder = useWorkspaceStore.getState().workspace
    const declaration = {
      installed: true,
      servers: [
        { id: 'pyright', label: 'Pyright', active: true, status: 'running', error: null },
        { id: 'vue', label: 'Vue', active: false, status: 'stopped', error: null },
      ],
      serversError: null,
    }
    // The activation write never reaches the server: a transport failure, the case
    // that used to leave the switch on and say nothing.
    calls = stubSettingsRoutes({
      lsp: declaration,
      saves: { '/api/lsp': () => Promise.reject(new TypeError('Failed to fetch')) },
    })
    queryClient.setQueryData(queryKeys.lsp(folder), declaration)
    mountDialog()
    await flush()
    expect(useSettingsStore.getState().lspActivated).toEqual(['pyright'])

    act(() => useSettingsStore.getState().setSection('lsp'))
    await flush()

    const switches = [
      ...document.querySelectorAll<HTMLInputElement>('[data-testid="hub-activate"] input'),
    ]
    // Switch Vue on: the tick is optimistic, then the write fails.
    fireEvent.click(switches[1] as HTMLInputElement)
    await settle()

    // The switch is back to what the declaration says — the write never landed, so
    // the file was never told — and the failure is not silent.
    expect(useSettingsStore.getState().lspActivated).toEqual(['pyright'])
    expect(useHubStore.getState().lsp.error).toContain('Network unavailable')
  })

  it('re-derives the hub ticks on reopen and never writes an empty activation', async () => {
    const folder = useWorkspaceStore.getState().workspace
    const declaration = {
      installed: true,
      connectors: [
        {
          id: 'fetch',
          label: 'Fetch',
          active: true,
          status: 'running',
          error: null,
          appOwned: false,
        },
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

// A tick made while an activation write is in flight is queued, not lost. A
// declaration refresh answering mid-write must not re-derive the queued tick away
// before the write loop's next pass reads it.
describe('a hub tick made while a write is in flight', () => {
  it('is not dropped by a declaration refresh answering mid-write', async () => {
    const folder = useWorkspaceStore.getState().workspace
    const declaration = {
      installed: true,
      servers: [
        { id: 'pyright', label: 'Pyright', active: true, status: 'running', error: null },
        { id: 'vue', label: 'Vue', active: false, status: 'stopped', error: null },
        { id: 'bash', label: 'Bash', active: false, status: 'stopped', error: null },
      ],
      serversError: null,
    }
    // The first activation write hangs until the case releases it, so the second
    // tick lands while the write is in flight and is queued.
    let writes = 0
    let release: ((value: Response) => void) | null = null
    const firstWrite = new Promise<Response>((resolve) => void (release = resolve))
    calls = stubSettingsRoutes({
      lsp: declaration,
      saves: {
        '/api/lsp': () => {
          writes += 1
          if (writes === 1) return firstWrite
          return Promise.resolve(
            jsonResponse({
              ...declaration,
              servers: declaration.servers.map((row) => ({ ...row, active: true })),
            }),
          )
        },
      },
    })
    queryClient.setQueryData(queryKeys.lsp(folder), declaration)
    mountDialog()
    await flush()
    expect(useSettingsStore.getState().lspActivated).toEqual(['pyright'])

    act(() => useSettingsStore.getState().setSection('lsp'))
    await flush()

    const switches = [
      ...document.querySelectorAll<HTMLInputElement>('[data-testid="hub-activate"] input'),
    ]
    // Tick Vue on: the write starts and hangs. Tick Bash on while it is in flight:
    // the tick is queued, not lost.
    fireEvent.click(switches[1] as HTMLInputElement)
    await flush()
    fireEvent.click(switches[2] as HTMLInputElement)
    await flush()
    expect(useSettingsStore.getState().lspActivated).toEqual(['pyright', 'vue', 'bash'])

    // A declaration refresh answers while the write is in flight. It must not
    // re-derive the queued tick away: the write loop is still owed it.
    act(() => {
      queryClient.setQueryData(queryKeys.lsp(folder), {
        ...declaration,
        servers: declaration.servers.map((row) => ({ ...row, status: 'stopped' })),
      })
    })
    await flush()
    expect(useSettingsStore.getState().lspActivated).toEqual(['pyright', 'vue', 'bash'])

    // The write lands; the queued pass writes the tick the refresh did not drop.
    await act(async () => {
      release?.(
        jsonResponse({
          ...declaration,
          servers: declaration.servers.map((row) => ({ ...row, active: true })),
        }),
      )
      await vi.advanceTimersByTimeAsync(0)
    })
    await settle()

    // The queued tick was written: an activation POST carries Bash.
    const activations = posts(calls).filter(([url]) => url.includes('/api/lsp'))
    expect(activations.some(([, body]) => (body.enabled as string[])?.includes('bash'))).toBe(true)
  })
})

describe('the MCP section shows the two kinds of row', () => {
  it('titles an app-owned row with its label and says what it is', async () => {
    const folder = useWorkspaceStore.getState().workspace
    calls = stubSettingsRoutes({ mcp: DECLARED })
    queryClient.setQueryData(queryKeys.mcp(folder), DECLARED)
    mountDialog()
    await flush()
    act(() => useSettingsStore.getState().setSection('mcp'))
    await flush()

    const [owned, mine] = hubRows()
    // The row reads as a tool: its label is the title, and the app's own sentence
    // says what it is for.
    expect(owned?.textContent).toContain('Console')
    expect(owned?.textContent).toContain('Nojaé brings it')
    expect(owned?.textContent).toContain(
      'Runs one command in the workspace and returns its output.',
    )
    expect(owned?.textContent).toContain('cannot be edited or removed here')
    // The switch is its only control: no edit and no remove verb to offer.
    expect(owned?.querySelectorAll('input, select, textarea, button')).toHaveLength(1)
    expect(owned?.querySelector('[data-testid="hub-activate"]')).not.toBeNull()

    // A user row is unchanged: its own description, and still no verb.
    expect(mine?.textContent).toContain('fetch')
    expect(mine?.textContent).toContain('Fetches a page.')
    expect(mine?.textContent).not.toContain('Nojaé brings it')
    expect(mine?.querySelectorAll('button')).toHaveLength(0)
  })

  it('renders the rows in the order the read answered them', async () => {
    const folder = useWorkspaceStore.getState().workspace
    calls = stubSettingsRoutes({ mcp: DECLARED })
    queryClient.setQueryData(queryKeys.mcp(folder), DECLARED)
    mountDialog()
    await flush()
    act(() => useSettingsStore.getState().setSection('mcp'))
    await flush()

    // App-owned first, then the user's: the panel sorts nothing of its own.
    expect(hubRows().map((row) => row.querySelector('input')?.checked)).toEqual([true, true])
    expect(hubRows()[0]?.textContent).toContain('Console')
    expect(hubRows()[1]?.textContent).toContain('fetch')
  })

  it('switching an app-owned row off posts the activation write it always did', async () => {
    const folder = useWorkspaceStore.getState().workspace
    calls = stubSettingsRoutes({ mcp: DECLARED })
    queryClient.setQueryData(queryKeys.mcp(folder), DECLARED)
    mountDialog()
    await flush()
    act(() => useSettingsStore.getState().setSection('mcp'))
    await flush()

    const switches = [
      ...document.querySelectorAll<HTMLInputElement>('[data-testid="hub-activate"] input'),
    ]
    fireEvent.click(switches[0] as HTMLInputElement)
    await settle()

    // Same write path as every other row: the ids, and nothing else.
    expect(String(postFor(calls, '/api/mcp')?.[0])).toContain('/api/mcp')
    expect(postFor(calls, '/api/mcp')?.[1]).toEqual({ enabled: ['fetch'] })
  })

  it('keeps an app-owned row’s own error beside the row', async () => {
    const folder = useWorkspaceStore.getState().workspace
    const damaged = {
      installed: true,
      connectors: [
        {
          id: 'console',
          label: 'Console',
          description: 'Runs one command in the workspace and returns its output.',
          active: true,
          status: 'error',
          error: "this installation is damaged: the app's own connector file is missing",
          appOwned: true,
        },
      ],
      externalsError: null,
    }
    calls = stubSettingsRoutes({ mcp: damaged })
    queryClient.setQueryData(queryKeys.mcp(folder), damaged)
    mountDialog()
    await flush()
    act(() => useSettingsStore.getState().setSection('mcp'))
    await flush()

    // The row is shown, its badge says what the manager answered, and the damaged
    // installation's sentence is beside it — not in the band.
    const [owned] = hubRows()
    expect(owned?.textContent).toContain('error')
    expect(owned?.textContent).toContain('the app')
    expect(owned?.textContent).toContain('own connector file is missing')
    expect(bandText()).not.toContain('connector file is missing')
  })
})
