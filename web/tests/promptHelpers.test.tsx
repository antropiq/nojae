import '@testing-library/jest-dom/vitest'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { act, cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react'

import { App } from '../src/app/App'
import { Providers } from '../src/app/providers'
import { queryClient } from '../src/app/query-client'
import { theme } from '../src/app/theme'
import { Composer } from '../src/features/workbench/composer/Composer'
import {
  bulletColor,
  bulletNumber,
  bulletTextColor,
  clientGray,
  isFilled,
  type Bullet,
} from '../src/features/workbench/composer/bullet-rules'
import type { PromptHelperCaps } from '../src/shared/api/schema/promptHelpers'
import { queryKeys } from '../src/shared/api/keys'
import { useComposerStore } from '../src/store/composer'
import { useAgentsStore } from '../src/store/agents'
import { useSessionStore } from '../src/store/session'
import { useWorkspaceStore, setWorkspace } from '../src/store/workspace'
import {
  addPromptHelper,
  capViolation,
  deletePromptHelper,
  helperSentenceOf,
  newBulletColor,
  promptHelperCaps,
  promptHelperRows,
  promptHelpersQuery,
  savePromptHelper,
} from '../src/store/prompt-helpers'
import * as promptHelpersModule from '../src/store/prompt-helpers'
import { resetChat } from './support/chat-harness'
import { stubAudioPlayback } from './support/audio-stub'

// ---------------------------------------------------------------------------
// The memory bullets: the row above the composer, the card a clicked bullet
// opens, and the store slice that reads and writes the rows.
//
// The bullets moved into nojae's settings store, so what is pinned first is the
// claim that goes with it — the row renders **as many bullets as the store holds**.
// The client holds no count of its own and invents no slots: the list is empty
// until the first read, and a read that answers zero rows leaves it empty.
//
// The stubbed payloads mirror what the routes answer: `GET /api/prompt-helpers`
// carries the rows and the `caps`, and each of the three writes answers the whole
// new list — which is why a write re-adopts the list instead of splicing the row
// it sent.
//
// The rows are **install-scoped**: the gesture that moves this tab to another
// folder leaves them alone, and the WorkBench re-asks them when it is entered,
// because they may have been edited meanwhile.
// ---------------------------------------------------------------------------

const CAPS: PromptHelperCaps = { contentMaxChars: 32000, defaultColor: '#808080' }

function jsonResponse(body: unknown, ok = true, status = 200): Response {
  return { ok, status, json: async () => body } as Response
}

function rows(count: number, first = ''): Bullet[] {
  return Array.from({ length: count }, (_, index) => ({
    id: index + 1,
    color: index === 0 ? '#2ec27e' : '#808080',
    content: index === 0 ? first : '',
  }))
}

function readBody(count = 9, first = 'a', caps: PromptHelperCaps | undefined = CAPS) {
  return { slots: rows(count, first), ...(caps ? { caps } : {}) }
}

/** The cache entry's rows, whichever shape the cache holds. */
function cachedRows(): readonly Bullet[] {
  return promptHelperRows({ data: queryClient.getQueryData(queryKeys.promptHelpers()) })
}

/** The cache entry's caps, whichever shape the cache holds. */
function cachedCaps(): PromptHelperCaps | null {
  return promptHelperCaps({ data: queryClient.getQueryData(queryKeys.promptHelpers()) })
}

/** The read's answer, put straight into the one cache entry the row reads. */
function seedCache(body: unknown): void {
  queryClient.setQueryData(queryKeys.promptHelpers(), body)
}

/** Ask the declared read and let its answer land in the cache. */
async function loadHelpers(): Promise<unknown> {
  try {
    return await queryClient.fetchQuery(promptHelpersQuery())
  } catch (exc) {
    // The failure is the caller's to report; these cases read the cache and the
    // recorded requests.
    return exc
  }
}

/** Let a read's transport retries and their backoff run out. */
async function settle(): Promise<void> {
  await act(async () => {
    await vi.advanceTimersByTimeAsync(5000)
  })
}

function helperReads(calls: readonly string[]): number {
  return calls.filter((url) => url.split('?')[0] === '/api/prompt-helpers').length
}

function posts(calls: readonly RecordedCall[]): [string, Record<string, unknown>][] {
  return calls.filter((call) => call.method === 'POST').map((call) => [call.url, call.body])
}

interface RecordedCall {
  url: string
  method: string
  body: Record<string, unknown>
}

/** Records every request and answers the four helper routes. */
function stubHelperRoutes(
  options: {
    read?: () => Response | Promise<Response>
    writes?: Record<string, Response | Promise<Response>>
  } = {},
): RecordedCall[] {
  const calls: RecordedCall[] = []
  vi.stubGlobal(
    'fetch',
    vi.fn(async (url: unknown, init?: RequestInit) => {
      const key = String(url)
      const route = key.split('?')[0] ?? key
      const body =
        typeof init?.body === 'string' ? (JSON.parse(init.body) as Record<string, unknown>) : {}
      calls.push({ url: key, method: init?.method ?? 'GET', body })
      if (route === '/api/prompt-helpers')
        return (options.read ?? (() => jsonResponse(readBody())))()
      const write = options.writes?.[route]
      if (write !== undefined) return write
      return jsonResponse({ slots: readBody(9, 'a').slots })
    }),
  )
  return calls
}

beforeEach(() => {
  queryClient.clear()
  useWorkspaceStore.setState({ workspace: '/w/old', booted: true })
})

afterEach(() => {
  cleanup()
  vi.unstubAllGlobals()
  vi.useRealTimers()
  queryClient.clear()
})

describe('the client holds no count', () => {
  it('exports no slot-count constant at all', () => {
    const names = Object.keys(promptHelpersModule)
    expect(names.filter((name) => name.includes('SLOT'))).toEqual([])
    expect(names.filter((name) => name.includes('MAX'))).toEqual([])
  })

  it('starts from an empty list, not nine invented slots', () => {
    expect(promptHelperRows({ data: undefined })).toEqual([])
    expect(promptHelperCaps({ data: undefined })).toBeNull()
  })

  it('takes the count from the read, whatever it is', async () => {
    stubHelperRoutes({ read: () => jsonResponse(readBody(4)) })
    await loadHelpers()
    expect(cachedRows()).toHaveLength(4)
  })

  it('answers zero rows as zero bullets, not as a fallback nine', async () => {
    stubHelperRoutes({ read: () => jsonResponse({ slots: [], caps: CAPS }) })
    await loadHelpers()
    expect(cachedRows()).toEqual([])
  })

  it('learns the cap from the payload', async () => {
    stubHelperRoutes({ read: () => jsonResponse(readBody()) })
    await loadHelpers()
    const caps = cachedCaps()
    expect(caps).toEqual(CAPS)
    expect(capViolation('x'.repeat(CAPS.contentMaxChars), caps)).toBeNull()
    expect(capViolation('x'.repeat(CAPS.contentMaxChars + 1), caps)).toContain('32000')
  })

  it('a 422 naming the store leaves the list as it was and says why', async () => {
    seedCache(readBody(3, 'kept'))
    stubHelperRoutes({
      read: () =>
        jsonResponse(
          { detail: "nojae's settings store at /srv/app/nojae.db cannot be read" },
          false,
          422,
        ),
    })
    const failure = await loadHelpers()

    // The read's own answer stays on screen, and the refusal's sentence is the
    // server's, verbatim — the client re-spells no rule of its own.
    expect(cachedRows()).toHaveLength(3)
    expect(cachedRows()[0]?.content).toBe('kept')
    expect(helperSentenceOf(failure)).toContain('cannot be read')
  })

  it('an unreachable API is an error too, not an empty row', async () => {
    vi.useFakeTimers()
    seedCache(readBody(3, 'kept'))
    stubHelperRoutes({ read: () => Promise.reject(new TypeError('Failed to fetch')) })
    // The read is not awaited first: its transport retries are timers, and this
    // case runs them by hand. What matters is that the failure leaves the cache
    // alone, and that it is a sentence rather than silence.
    const failure = loadHelpers()
    await settle()

    expect(cachedRows()).toHaveLength(3)
    expect(cachedRows()[0]?.content).toBe('kept')
    expect(helperSentenceOf(await failure)).toContain('Network unavailable')
  })
})

describe('add, save and delete', () => {
  beforeEach(() => {
    seedCache(readBody(9, 'a'))
  })

  it('add posts the new bullet and replaces the list with the answer', async () => {
    const next = [...rows(9, 'a'), { id: 10, color: '#ff0000', content: 'new' }]
    const calls = stubHelperRoutes({
      writes: { '/api/prompt-helpers/add': jsonResponse({ slots: next }) },
    })

    const slots = await addPromptHelper('#ff0000', 'new')

    expect(calls[0]?.url).toBe('/api/prompt-helpers/add')
    expect(calls[0]?.body).toEqual({ color: '#ff0000', content: 'new' })
    expect(slots).toHaveLength(10)
    expect(cachedRows()).toHaveLength(10)
    // The read's caps survive a write's answer: the write carries no caps, and the
    // form's bounds are the read's.
    expect(cachedCaps()).toEqual(CAPS)
  })

  it('delete posts the id and drops the row from the list', async () => {
    const next = rows(9, 'a').filter((row) => row.id !== 3)
    const calls = stubHelperRoutes({
      writes: { '/api/prompt-helpers/delete': jsonResponse({ slots: next }) },
    })

    const slots = await deletePromptHelper(3)

    expect(calls[0]?.url).toBe('/api/prompt-helpers/delete')
    expect(calls[0]?.body).toEqual({ id: 3 })
    expect(slots.map((row) => row.id)).toEqual([1, 2, 4, 5, 6, 7, 8, 9])
  })

  it('save addresses a bullet by its id, not by its position', async () => {
    const next = rows(9, 'a').map((row) =>
      row.id === 4 ? { ...row, color: '#0000ff', content: 'edited' } : row,
    )
    const calls = stubHelperRoutes({
      writes: { '/api/prompt-helpers/save': jsonResponse({ slots: next }) },
    })

    await savePromptHelper(4, '#0000ff', 'edited')

    expect(calls[0]?.url).toBe('/api/prompt-helpers/save')
    expect(calls[0]?.body).toEqual({ id: 4, color: '#0000ff', content: 'edited' })
  })

  it('a 404 on a stale id is an error the dialog can show', async () => {
    stubHelperRoutes({
      writes: {
        '/api/prompt-helpers/save': jsonResponse(
          { detail: 'no prompt helper with id 999 — it cannot be saved; reload the bullets.' },
          false,
          404,
        ),
      },
    })

    await expect(savePromptHelper(999, '#ff0000', 'x')).rejects.toThrow(/999/)
  })

  it('the cap is checked before the request, in the server’s words', async () => {
    seedCache({ slots: rows(9, 'a'), caps: { contentMaxChars: 5, defaultColor: '#808080' } })
    const calls = stubHelperRoutes()

    await expect(addPromptHelper('#ff0000', 'too long')).rejects.toThrow('5 character cap')
    expect(calls).toHaveLength(0)
  })
})

describe('the drawing rules are pure functions', () => {
  const gray = clientGray(theme.palette)

  it('numbers a bullet by its position', () => {
    expect(bulletNumber(0)).toBe(1)
    expect(bulletNumber(11)).toBe(12)
  })

  it('draws an empty bullet gray whatever colour its row carries', () => {
    expect(isFilled({ id: 1, color: '#ff0000', content: '' })).toBe(false)
    expect(bulletColor({ id: 1, color: '#ff0000', content: '' }, gray)).toBe(gray)
    expect(isFilled({ id: 1, color: '#ff0000', content: 'x' })).toBe(true)
    expect(bulletColor({ id: 1, color: '#ff0000', content: 'x' }, gray)).toBe('#ff0000')
  })

  it('keeps the number readable on the colour that is drawn', () => {
    // The luminance rule (ITU-R BT.601 luma), on both the row's colour and the
    // client's gray an empty bullet is drawn with. The answer is a theme path, so
    // no ink is spelled as a hex here either.
    expect(bulletTextColor('#ffffff')).toBe('common.black')
    expect(bulletTextColor('#000000')).toBe('common.white')
    expect(bulletTextColor('#2ec27e')).toBe('common.black')
    expect(bulletTextColor(gray)).toBe('common.white')
    expect(bulletTextColor('#808080')).toBe('common.white')
  })

  it('starts a new bullet on the store’s colour', () => {
    expect(newBulletColor(null)).toBeNull()
    expect(newBulletColor({ contentMaxChars: 10, defaultColor: '#123456' })).toBe('#123456')
  })
})

describe('the bullet row renders the store', () => {
  function renderBullets(bullets: readonly Bullet[]) {
    return render(
      <Providers>
        <Composer
          agents={{ agents: [{ id: 'code', label: 'Code', modelId: 1, modelName: 'm' }] }}
          config={{ models: [] }}
          batch={{ active: false }}
          bullets={bullets}
          caps={CAPS}
        />
      </Providers>,
    )
  }

  it('draws as many bullets as the list holds, numbered by position', () => {
    renderBullets(rows(13, 'keep'))

    const bullets = screen.getAllByRole('button', { name: /Memory bullet/ })
    expect(bullets).toHaveLength(13)
    expect(bullets[0]?.textContent).toBe('1')
    expect(bullets[12]?.textContent).toBe('13')
  })

  it('asks for a bullet by its id, so a delete cannot aim at the wrong row', () => {
    renderBullets(rows(3, 'keep'))

    const second = screen.getByRole('button', { name: 'Memory bullet 2 (empty — configure)' })
    fireEvent.click(second, { ctrlKey: true })

    // The card is up for **that** row: its heading names the second position and
    // the form holds that row's text, not another's.
    expect(screen.getByTestId('composer-memory-title').textContent).toBe('Memory bullet 2')
  })

  it('shows a single add affordance when the store holds nothing', () => {
    renderBullets([])

    expect(screen.queryAllByRole('button', { name: /Memory bullet/ })).toHaveLength(0)
    fireEvent.click(screen.getByRole('button', { name: 'Add a memory bullet' }))
    expect(screen.getByTestId('composer-memory-title').textContent).toBe('New memory bullet')
  })

  it('does not add a second affordance once there are bullets', () => {
    renderBullets(rows(2))

    expect(screen.queryByRole('button', { name: 'Add a memory bullet' })).toBeNull()
  })

  it('is inert while a lot runs, and says so', () => {
    render(
      <Providers>
        <Composer
          agents={{ agents: [{ id: 'code', label: 'Code', modelId: 1, modelName: 'm' }] }}
          config={{ models: [] }}
          batch={{ active: true }}
          bullets={rows(2, 'keep')}
          caps={CAPS}
        />
      </Providers>,
    )

    const bullet = screen.getByRole('button', { name: 'Memory bullet 1 (edit with Ctrl+click)' })
    expect(bullet).toBeDisabled()
    expect(bullet.title).toBe('Unavailable while a batch runs')
  })
})

// The card's verbs: adding and deleting are reachable without leaving the app, and
// a delete asks first. The gesture the row exists for — a filled bullet appending
// to the draft and taking the caret back to the textarea — is asserted in
// `composerSurface.test.tsx`.
describe('the registration card adds and deletes', () => {
  beforeEach(() => {
    seedCache(readBody(2, 'keep'))
  })

  function openCard(target: number): void {
    render(
      <Providers>
        <Composer
          agents={{ agents: [{ id: 'code', label: 'Code', modelId: 1, modelName: 'm' }] }}
          config={{ models: [] }}
          batch={{ active: false }}
          bullets={rows(2, 'keep')}
          caps={CAPS}
        />
      </Providers>,
    )
    // A filled bullet's plain click appends, so the card's gesture is the Ctrl+click.
    const handle = screen.getByRole('button', {
      name: `Memory bullet ${String(target)} (edit with Ctrl+click)`,
    })
    fireEvent.click(handle, { ctrlKey: true })
  }

  it('offers Add bullet and Delete this bullet for an existing row', () => {
    openCard(1)

    expect(screen.getByTestId('composer-memory-title').textContent).toBe('Memory bullet 1')
    expect(screen.getByTestId('composer-memory-add')).toBeInTheDocument()
    expect(screen.getByTestId('composer-memory-delete')).toBeInTheDocument()
    expect(screen.getByTestId('composer-memory-save').textContent).toBe('Save')
    // The form is prefilled from the row the id names.
    expect((screen.getByTestId('composer-memory-content') as HTMLTextAreaElement).value).toBe(
      'keep',
    )
  })

  it('offers no delete for a bullet that does not exist yet', () => {
    cleanup()
    // The only way into a form for a row the store does not hold: the add control
    // the empty row offers.
    render(
      <Providers>
        <Composer
          agents={{ agents: [{ id: 'code', label: 'Code', modelId: 1, modelName: 'm' }] }}
          config={{ models: [] }}
          batch={{ active: false }}
          bullets={[]}
          caps={CAPS}
        />
      </Providers>,
    )
    fireEvent.click(screen.getByRole('button', { name: 'Add a memory bullet' }))

    expect(screen.getByTestId('composer-memory-title').textContent).toBe('New memory bullet')
    expect(screen.queryByTestId('composer-memory-delete')).toBeNull()
    expect(screen.getByTestId('composer-memory-save').textContent).toBe('Add')
  })

  it('asks before deleting, and only posts on a yes', async () => {
    const confirmSpy = vi.spyOn(window, 'confirm').mockImplementation(() => false)
    const calls = stubHelperRoutes()
    openCard(1)

    fireEvent.click(screen.getByTestId('composer-memory-delete'))
    expect(confirmSpy).toHaveBeenCalled()
    expect(posts(calls)).toHaveLength(0)

    confirmSpy.mockImplementation(() => true)
    fireEvent.click(screen.getByTestId('composer-memory-delete'))
    await act(async () => {})

    expect(calls.some((call) => call.url === '/api/prompt-helpers/delete')).toBe(true)
    // The card left with the row it deleted.
    expect(screen.queryByTestId('composer-memory-dialog')).toBeNull()
  })

  it('Add moves the form to a new row and writes nothing', () => {
    const calls = stubHelperRoutes()
    openCard(1)

    fireEvent.change(screen.getByTestId('composer-memory-content'), { target: { value: 'typed' } })
    fireEvent.click(screen.getByTestId('composer-memory-add'))

    // The current edits are discarded on purpose: "Add" is a new bullet, not a
    // second save, and overwriting the row being edited would be the worse surprise.
    expect(screen.getByTestId('composer-memory-title').textContent).toBe('New memory bullet')
    expect((screen.getByTestId('composer-memory-content') as HTMLTextAreaElement).value).toBe('')
    expect(posts(calls)).toHaveLength(0)
  })

  it('a save writes the row and appends its text to the draft', async () => {
    useComposerStore.getState().clear()
    useAgentsStore.setState({ current: 'code', notice: null })
    resetChat()
    const saved = rows(2, 'a brief').map((row) =>
      row.id === 1 ? { ...row, content: 'a brief' } : row,
    )
    stubHelperRoutes({
      writes: { '/api/prompt-helpers/save': jsonResponse({ slots: saved }) },
    })
    openCard(1)

    fireEvent.change(screen.getByTestId('composer-memory-content'), {
      target: { value: 'a brief' },
    })
    fireEvent.click(screen.getByTestId('composer-memory-save'))
    await act(async () => {})

    expect(screen.getByTestId('composer-draft')).toHaveValue('a brief')
    expect(screen.queryByTestId('composer-memory-dialog')).toBeNull()
    useComposerStore.getState().clear()
  })

  it('saving empty content clears the bullet and puts nothing in the draft', async () => {
    useComposerStore.getState().clear()
    useAgentsStore.setState({ current: 'code', notice: null })
    resetChat()
    const calls = stubHelperRoutes()
    openCard(1)

    fireEvent.change(screen.getByTestId('composer-memory-content'), { target: { value: '' } })
    fireEvent.click(screen.getByTestId('composer-memory-save'))
    await act(async () => {})

    // The write went out with the empty text — clearing a bullet is a save, not a
    // delete — and nothing was appended to the draft.
    expect(calls.some((call) => call.url === '/api/prompt-helpers/save')).toBe(true)
    expect(useComposerStore.getState().draft).toBe('')
    useComposerStore.getState().clear()
  })

  // The cap is the read's number, and it is enforced **as the user types**: the
  // oversized text is refused before any request, in the server's own words.
  it('refuses an over-long edit as it is typed, with the payload’s number', () => {
    render(
      <Providers>
        <Composer
          agents={{ agents: [{ id: 'code', label: 'Code', modelId: 1, modelName: 'm' }] }}
          config={{ models: [] }}
          batch={{ active: false }}
          bullets={rows(2, 'keep')}
          caps={{ contentMaxChars: 12, defaultColor: '#123456' }}
        />
      </Providers>,
    )
    const calls = stubHelperRoutes()

    fireEvent.click(
      screen.getByRole('button', { name: 'Memory bullet 1 (edit with Ctrl+click)' }),
      { ctrlKey: true },
    )
    const field = screen.getByTestId('composer-memory-content') as HTMLTextAreaElement
    fireEvent.change(field, { target: { value: 'x'.repeat(12) } })
    expect(screen.queryByTestId('composer-memory-error')).toBeNull()
    expect(screen.getByTestId('composer-memory-save')).toBeEnabled()

    fireEvent.change(field, { target: { value: 'x'.repeat(13) } })
    expect(screen.getByTestId('composer-memory-error').textContent).toContain('12 character cap')
    expect(screen.getByTestId('composer-memory-save')).toBeDisabled()
    expect(posts(calls)).toHaveLength(0)

    // The number followed the payload: a different cap says a different sentence.
    cleanup()
    render(
      <Providers>
        <Composer
          agents={{ agents: [{ id: 'code', label: 'Code', modelId: 1, modelName: 'm' }] }}
          config={{ models: [] }}
          batch={{ active: false }}
          bullets={rows(2, 'keep')}
          caps={{ contentMaxChars: 4, defaultColor: '#123456' }}
        />
      </Providers>,
    )
    fireEvent.click(
      screen.getByRole('button', { name: 'Memory bullet 1 (edit with Ctrl+click)' }),
      { ctrlKey: true },
    )
    fireEvent.change(screen.getByTestId('composer-memory-content'), { target: { value: 'xxxxx' } })
    expect(screen.getByTestId('composer-memory-error').textContent).toContain('4 character cap')
  })

  it('a refused write keeps the card open with the store’s sentence', async () => {
    stubHelperRoutes({
      writes: {
        '/api/prompt-helpers/save': jsonResponse(
          { detail: 'no prompt helper with id 1 — it cannot be saved; reload the bullets.' },
          false,
          404,
        ),
      },
    })
    openCard(1)

    fireEvent.click(screen.getByTestId('composer-memory-save'))
    await waitFor(() => expect(screen.getByTestId('composer-memory-error')).toBeInTheDocument())

    expect(screen.getByTestId('composer-memory-error').textContent).toContain('reload the bullets')
    expect(screen.getByTestId('composer-memory-dialog')).toBeInTheDocument()
  })
})

// The bullets are install state, so the gesture that moves **this tab** to another
// folder must not reload them: they are read once, at boot, and a workspace change
// leaves the user's own habits where they are.
describe('a workspace move leaves the bullets alone', () => {
  it('makes no helper request of its own', async () => {
    let first = 'old workspace'
    const asked: RecordedCall[] = []
    vi.stubGlobal(
      'fetch',
      vi.fn(async (url: unknown, init?: RequestInit) => {
        const key = String(url)
        const route = key.split('?')[0] ?? key
        asked.push({ url: key, method: init?.method ?? 'GET', body: {} })
        if (route === '/api/prompt-helpers') return jsonResponse(readBody(9, first))
        if (route === '/api/workspace') {
          return jsonResponse({
            workspace: '/w/new',
            default: '/w/app',
            policy: null,
            hubs: {
              mcp: { installed: true, built: false },
              lsp: { installed: true, built: false },
            },
          })
        }
        if (route.startsWith('/api/fs/')) {
          return jsonResponse({ path: '', workspace: '/w/new', entries: [], truncated: false })
        }
        return jsonResponse({})
      }),
    )

    useWorkspaceStore.setState({ workspace: '/w/old', booted: true })
    await loadHelpers()
    const cached = () =>
      promptHelperRows({ data: queryClient.getQueryData(queryKeys.promptHelpers()) })
    expect(cached()[0]?.content).toBe('old workspace')

    first = 'new workspace'
    await setWorkspace('/w/new')

    // The move happened, and the bullets it cannot see stayed put.
    expect(useWorkspaceStore.getState().workspace).toBe('/w/new')
    expect(cached()[0]?.content).toBe('old workspace')
    expect(helperReads(asked.map((call) => call.url))).toBe(1)
  })
})

// The WorkBench is the app's default screen, so nothing waits for a tab switch:
// the boot read is the row's first fill. Entering the screen later re-asks it,
// because the bullets may have been edited meanwhile.
describe('the WorkBench landing first-fills the bullets', () => {
  function shellBackend(asked: string[]) {
    return vi.fn(async (url: unknown) => {
      const key = String(url)
      asked.push(key)
      if (key.startsWith('/api/config'))
        return jsonResponse({ models: [], store: { usable: true, sentence: null } })
      if (key.startsWith('/api/agents')) return jsonResponse({ agents: [] })
      if (key.startsWith('/api/prompt-helpers')) return jsonResponse(readBody(9, 'boot'))
      if (key.startsWith('/api/workspace')) {
        return jsonResponse({
          workspace: '/srv/app',
          default: '/srv/app',
          policy: null,
          hubs: {
            mcp: { installed: true, built: false },
            lsp: { installed: true, built: false },
          },
        })
      }
      if (key.startsWith('/api/mcp'))
        return jsonResponse({ installed: true, connectors: [], externalsError: null, built: false })
      if (key.startsWith('/api/lsp'))
        return jsonResponse({ installed: true, servers: [], serversError: null, built: false })
      return jsonResponse({
        status: 'ok',
        // A run booted without a credential: no sign-in is asked for.
        requiresAuth: false,
        boot: {
          llmDebug: false,
          networkMaxRetry: 3,
          networkWaitFor: 5,
          lastSentMessageBuffer: 200,
          port: 8001,
        },
      })
    })
  }

  it('fetches the bullets on boot, with no tab switch', async () => {
    const asked: string[] = []
    stubAudioPlayback()
    vi.stubGlobal('fetch', shellBackend(asked))
    useSessionStore.setState({ activeView: 'workbench' })
    useWorkspaceStore.setState({ workspace: '', booted: false })

    render(
      <Providers>
        <App />
      </Providers>,
    )
    await waitFor(() => expect(helperReads(asked)).toBeGreaterThan(0))

    expect(
      promptHelperRows({ data: queryClient.getQueryData(queryKeys.promptHelpers()) })[0]?.content,
    ).toBe('boot')
  })

  it('re-asks them when the screen is entered from the Editor', async () => {
    const asked: string[] = []
    stubAudioPlayback()
    vi.stubGlobal('fetch', shellBackend(asked))
    useSessionStore.setState({ activeView: 'workbench' })
    useWorkspaceStore.setState({ workspace: '', booted: false })

    render(
      <Providers>
        <App />
      </Providers>,
    )
    await waitFor(() => expect(helperReads(asked)).toBe(1))

    act(() => useSessionStore.getState().setActiveView('editor'))
    act(() => useSessionStore.getState().setActiveView('workbench'))
    await waitFor(() => expect(helperReads(asked)).toBe(2))
  })
})
