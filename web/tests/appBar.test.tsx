import '@testing-library/jest-dom/vitest'
import { afterEach, beforeEach, describe, expect, it, vi, type Mock } from 'vitest'
import { cleanup, act, render, screen, waitFor } from '@testing-library/react'
import userEvent from '@testing-library/user-event'

import { BATCH_OUTCOME_HOLD_MS } from '../src/features/workbench/stats/StateReadout'
import { StatusBar } from '../src/features/workbench/status/StatusBar'
import { PHASES_IN_FLIGHT } from '../src/shared/domain/inference-state'

import { App } from '../src/app/App'
import { Providers } from '../src/app/providers'
import { pageReload } from '../src/features/shell/page-reload'
import { THEME_STORAGE_KEY } from '../src/app/pre-paint'
import { queryClient } from '../src/app/query-client'
import { useSessionStore } from '../src/store/session'
import { useChatStore } from '../src/store/chat'
import { useWorkspaceStore } from '../src/store/workspace'
import {
  IDLE_BATCH,
  IDLE_CHAT,
  type BarBatchState,
  type BarChatState,
} from '../src/shared/domain/bar-state'
import { stubAudioPlayback } from './support/audio-stub'

// This suite runs without vitest globals, so Testing Library does not register
// its automatic cleanup: take the rendered tree back down here.
afterEach(cleanup)

// The bar's reads are stubbed by route: the health probe (which the indicator
// owns, and whose states have their own suite), the install's catalogue, the
// agent list, and the tab's folder read. A configured install and a folder that
// resolves are what let the rest of this suite assert about the bar rather than
// about a failed read.
function healthyBackend() {
  return vi.fn(async (url: unknown) => {
    const key = String(url)
    let body: unknown
    if (key.startsWith('/api/config')) {
      body = {
        models: [{ id: 1, name: 'llama-3.1-8b', serverId: 8, serverName: 'lab' }],
        store: { usable: true, sentence: null },
      }
    } else if (key.startsWith('/api/agents')) {
      body = { agents: [] }
    } else if (key.startsWith('/api/workspace')) {
      // The read answers with the **canonical** form of the folder it was asked
      // about: a trailing slash is the server's to drop, not the field's.
      const asked = new URL(key, 'http://localhost').searchParams.get('workspace') ?? '/srv/app'
      body = {
        workspace: asked.replace(/\/+$/, ''),
        default: '/srv/app',
        policy: null,
        hubs: {
          mcp: { installed: true, built: false },
          lsp: { installed: true, built: false },
        },
      }
    } else if (key.startsWith('/api/fs/tree')) {
      // The Editor's own reads appear once the lazy subtree mounts. The shape is the
      // tree payload, so the query resolves rather than rejecting.
      body = { path: '', workspace: '/srv/app', entries: [], truncated: false }
    } else if (key.startsWith('/api/fs/status')) {
      body = { repo: false, root: null, atToplevel: true, entries: [], truncated: false }
    } else {
      body = {
        status: 'ok',
        // A run booted without a credential: no sign-in is asked for.
        requiresAuth: false,
        boot: {
          host: '127.0.0.1',
          llmDebug: false,
          networkMaxRetry: 3,
          networkWaitFor: 5,
          lastSentMessageBuffer: 200,
          port: 8001,
          https: false,
        },
        // A run that is not serving TLS has no certificate to report on.
        certificate: { expiresOn: null, daysLeft: null, warning: null },
      }
    }
    return {
      ok: true,
      status: 200,
      json: async () => body,
    } as Response
  })
}

beforeEach(() => {
  window.localStorage.clear()
  window.sessionStorage.clear()
  // The bar carries the sound toggle, and jsdom has no media playback.
  stubAudioPlayback()
  vi.stubGlobal('fetch', healthyBackend())
  // The session store is module state and outlives one render: a previous case
  // that switched to the Editor leaves it there, and the WorkBench (which now
  // carries the state readout) is hidden by `display` on that screen.
  useSessionStore.setState({ activeView: 'workbench' })
  useWorkspaceStore.setState({
    workspace: '',
    loading: false,
    saving: false,
    error: null,
    policyNote: null,
    poolRefusal: null,
  })
})

afterEach(() => {
  vi.unstubAllGlobals()
  window.localStorage.clear()
  window.sessionStorage.clear()
  queryClient.clear()
})

function renderShell({
  chat = IDLE_CHAT,
  batch = IDLE_BATCH,
}: { chat?: BarChatState; batch?: BarBatchState } = {}) {
  return render(
    <Providers>
      <App chat={chat} batch={batch} />
    </Providers>,
  )
}

describe('the app bar', () => {
  it('is always visible and carries the navigation, the indicator and the controls', async () => {
    renderShell()

    expect(screen.getByTestId('appbar')).toBeInTheDocument()
    expect(screen.getByRole('tablist', { name: 'Screens' })).toBeInTheDocument()
    expect(screen.getByRole('tab', { name: 'WorkBench' })).toBeInTheDocument()
    expect(screen.getByRole('tab', { name: 'Editor' })).toBeInTheDocument()
    expect(screen.getByTestId('theme-toggle')).toBeInTheDocument()

    // The indicator settles on the answer the probe gave.
    await waitFor(() =>
      expect(screen.getByTestId('connection-indicator')).toHaveTextContent('Connected'),
    )
  })

  it('names its controls with the ids the specs use', () => {
    renderShell()

    for (const id of ['appbar', 'tab-planner', 'tab-workbench', 'tab-editor', 'theme-toggle']) {
      expect(screen.getByTestId(id)).toBeInTheDocument()
    }
  })

  it('selects the WorkBench, and the other tabs say they are not selected', () => {
    renderShell()

    expect(screen.getByRole('tab', { name: 'WorkBench' })).toHaveAttribute('aria-selected', 'true')
    expect(screen.getByRole('tab', { name: 'Editor' })).toHaveAttribute('aria-selected', 'false')
    expect(screen.getByRole('tab', { name: 'Planner' })).toHaveAttribute('aria-selected', 'false')
    expect(screen.getAllByRole('tab')).toHaveLength(3)
  })

  it('switches by writing the session store, and touches no URL', async () => {
    renderShell()

    await userEvent.click(screen.getByTestId('tab-editor'))

    expect(useSessionStore.getState().activeView).toBe('editor')
    expect(screen.getByTestId('tab-editor')).toHaveAttribute('aria-selected', 'true')
    expect(screen.getByTestId('tab-workbench')).toHaveAttribute('aria-selected', 'false')
    // Invariant 6: no query string, no hash, no history entry.
    expect(window.location.search).toBe('')
    expect(window.location.hash).toBe('')
  })

  it('flips the colour scheme from the bar without a reload', async () => {
    window.localStorage.setItem(THEME_STORAGE_KEY, 'light')
    renderShell()

    await waitFor(() => expect(document.documentElement.getAttribute('data-theme')).toBe('light'))
    await userEvent.click(screen.getByTestId('theme-toggle'))
    await waitFor(() => expect(document.documentElement.getAttribute('data-theme')).toBe('dark'))
  })

  // The install-scoped reads the bar depends on are asked once, whatever the user
  // does with the two screens: a glance at the Editor is not a reason for the
  // catalogue, the agent list or the health probe to be re-read. The Editor's own
  // reads (the tree, the git marks) are the folder's and belong to the lazy
  // subtree, so they are not what this is about. The memory bullets are the one
  // install-scoped read the WorkBench re-asks when it is entered — they may have
  // been edited meanwhile — so they are counted separately.
  it('asks for nothing new when the screen changes', async () => {
    const asked: string[] = []
    const answer = healthyBackend()
    vi.stubGlobal(
      'fetch',
      vi.fn(async (url: unknown) => {
        asked.push(String(url))
        return (await answer(url)) as Response
      }),
    )
    renderShell()
    await waitFor(() => expect(useWorkspaceStore.getState().booted).toBe(true))
    const barRoutes = (urls: string[]) =>
      urls.filter((url) =>
        ['/api/config', '/api/agents', '/api/health'].some((route) => url.startsWith(route)),
      )
    asked.length = 0

    await userEvent.click(screen.getByTestId('tab-editor'))
    await userEvent.click(screen.getByTestId('tab-workbench'))

    expect(barRoutes(asked)).toEqual([])
    expect(asked.filter((url) => url.startsWith('/api/prompt-helpers'))).toEqual([
      '/api/prompt-helpers',
    ])
  })
})

// The one line under the field, whichever answer wins. The workspace store
// decides which note it is and whether it is an alert or a status (its own suite
// asserts the precedence); the bar renders that verdict and nothing else.
describe('the location note', () => {
  function note(): HTMLElement | null {
    return screen.queryByTestId('appbar-location-note')
  }

  it('shows the pool sentence as an alert', async () => {
    renderShell()
    await waitFor(() => expect(useWorkspaceStore.getState().booted).toBe(true))
    act(() => {
      useWorkspaceStore.setState({
        poolRefusal: 'Too many workspaces are open: close one and try again.',
      })
    })

    await waitFor(() => expect(note()).not.toBeNull())
    expect(note()?.textContent).toBe('Too many workspaces are open: close one and try again.')
    expect(note()).toHaveAttribute('role', 'alert')
  })

  it('shows the policy seed that could not land as a warning', async () => {
    renderShell()
    await waitFor(() => expect(useWorkspaceStore.getState().booted).toBe(true))
    act(() => {
      useWorkspaceStore.setState({ policyNote: 'The folder could not create its policy file.' })
    })

    await waitFor(() => expect(note()).not.toBeNull())
    expect(note()?.textContent).toBe('The folder could not create its policy file.')
    expect(note()).toHaveAttribute('role', 'status')
  })
})

// The working location: a read-only label showing what the server applied, and
// the button that opens the Browse dialog — the app's only way to move the tab.
describe('the working location', () => {
  function field(): HTMLElement {
    return screen.getByTestId('appbar-location-field')
  }

  function setButton(): HTMLElement {
    return screen.getByTestId('appbar-location-set')
  }

  // The picker sits with the brand on the left of the bar, before the two tabs.
  it('sits beside the brand, ahead of the screen tabs', async () => {
    renderShell()
    await waitFor(() => expect(field().textContent).toBe('/srv/app'))

    const brand = screen.getByText('Nojaé')
    const tabs = screen.getByRole('tablist', { name: 'Screens' })

    // DOM order, not pixels: the picker comes after the brand name and before the tabs.
    expect(brand.compareDocumentPosition(field()) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy()
    expect(field().compareDocumentPosition(tabs) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy()
  })

  it('shows the tab’s resolved folder, and is not editable', async () => {
    renderShell()
    await waitFor(() => expect(field().textContent).toBe('/srv/app'))

    // A label, not a field: no input anywhere inside it to type into.
    expect(field().querySelector('input')).toBeNull()
  })

  it('opens the Browse dialog on click, and changes nothing until Apply', async () => {
    renderShell()
    await waitFor(() => expect(field().textContent).toBe('/srv/app'))

    await userEvent.click(setButton())

    expect(screen.getByTestId('browse-folder-dialog')).toBeInTheDocument()
    // Contract 1: the workspace is untouched until Apply.
    expect(useWorkspaceStore.getState().workspace).toBe('/srv/app')
  })

  it('names the button after its new job', () => {
    renderShell()
    expect(setButton()).toHaveAccessibleName('Select another workspace...')
  })

  // A reply streaming **here** owns the tools and the lot of this folder, so the
  // root cannot be moved out from under it.
  it('is locked while a turn is in flight', async () => {
    renderShell({ chat: { phase: 'answering' } })

    await waitFor(() => expect(useWorkspaceStore.getState().booted).toBe(true))

    expect(setButton()).toBeDisabled()
    // The reason rides with the control's tooltip; a disabled control has its
    // pointer events off, so the hover lands on the wrapper around it.
    await userEvent.hover(setButton().parentElement as HTMLElement)
    await screen.findByText('Unavailable while a session is running')
  })

  it('is locked while a lot runs, and so is every tab', async () => {
    renderShell({ batch: { active: true, status: 'running' } })

    await waitFor(() => expect(useWorkspaceStore.getState().booted).toBe(true))

    expect(setButton()).toBeDisabled()
    for (const id of ['tab-planner', 'tab-workbench', 'tab-editor']) {
      expect(screen.getByTestId(id)).toBeDisabled()
    }
  })
})

// The state readout, answered through the shared in-flight predicate. Rendered
// through a bare status bar rather than the whole App: the readout is the
// screen's own strip, and the question under test is what it says, not where it
// sits.
describe('the state readout', () => {
  function pill(): HTMLElement {
    return screen.getByTestId('workbench-state-readout')
  }

  function renderBar({
    chat = IDLE_CHAT,
    batch = IDLE_BATCH,
  }: { chat?: BarChatState; batch?: BarBatchState } = {}) {
    return render(
      <Providers>
        <StatusBar chat={chat} batch={batch} />
      </Providers>,
    )
  }

  // What each phase is worth saying, spelled out: a phase that answers with
  // another phase's word is the bug, and `answering` reading `thinking` was
  // exactly that.
  const LABELS: Record<(typeof PHASES_IN_FLIGHT)[number], string> = {
    waiting: 'thinking',
    reasoning: 'reasoning...',
    tool_call: 'tool call',
    tool_result: 'tool result',
    answering: 'answering',
    reconnecting: 'Reconnecting',
    awaiting_user: 'waiting for you',
  }

  it('reads idle when nothing runs', async () => {
    renderBar()

    await waitFor(() => expect(pill()).toHaveAccessibleName('idle'))
  })

  // Every in-flight phase reaches the readout through `phaseInFlight`, and each
  // says something different about itself. Derived from the exported list, so a
  // phase added to the union cannot leave the readout blank.
  it('says what a running reply is doing, for every in-flight phase', async () => {
    for (const phase of PHASES_IN_FLIGHT) {
      const { unmount } = renderBar({ chat: { phase } })
      // The wait on a refused endpoint never borrows the thinking wording, and it
      // stays lit: an idle-looking readout would read as the app giving up.
      await waitFor(() => expect(pill()).toHaveAccessibleName(LABELS[phase]))
      unmount()
    }
  })

  // The readout is handed the two halves rather than reading the stores, so the
  // wiring is what breaks: a screen that never passes its live phase leaves the
  // readout at idle for a reply that is plainly running.
  it('follows the conversation the chat slice holds', async () => {
    useChatStore.getState().reset({ refetchHubs: false })
    const { rerender } = renderBar()
    await waitFor(() => expect(pill()).toHaveAccessibleName('idle'))

    act(() => {
      useChatStore.setState({ phase: 'answering' })
    })
    rerender(
      <Providers>
        <StatusBar chat={useChatStore.getState()} batch={IDLE_BATCH} />
      </Providers>,
    )
    await waitFor(() => expect(pill()).toHaveAccessibleName('answering'))

    act(() => {
      useChatStore.getState().reset({ refetchHubs: false })
    })
    rerender(
      <Providers>
        <StatusBar chat={useChatStore.getState()} batch={IDLE_BATCH} />
      </Providers>,
    )
    await waitFor(() => expect(pill()).toHaveAccessibleName('idle'))
  })

  it('reads Batch ahead of the chat state, across the gap between two turns', async () => {
    renderBar({
      chat: { phase: 'idle' },
      batch: { active: true, status: 'running' },
    })

    await waitFor(() => expect(pill()).toHaveAccessibleName('Batch'))
  })

  // The lot's outcome keeps the readout briefly — long enough to see which of
  // Stop / finish / fail happened — then the chat state takes over again.
  it('keeps a lot outcome, then lets the chat state back in', async () => {
    vi.useFakeTimers()
    try {
      const { rerender } = renderBar({
        chat: { phase: 'idle' },
        batch: { active: true, status: 'running' },
      })
      expect(pill()).toHaveAccessibleName('Batch')

      rerender(
        <Providers>
          <StatusBar chat={{ phase: 'idle' }} batch={{ active: false, status: 'finished' }} />
        </Providers>,
      )
      expect(pill()).toHaveAccessibleName('batch finished')

      act(() => {
        vi.advanceTimersByTime(BATCH_OUTCOME_HOLD_MS + 10)
      })
      expect(pill()).toHaveAccessibleName('idle')
    } finally {
      vi.useRealTimers()
    }
  })

  // The state changes several times a turn and the words are not one length: the
  // room is reserved wide enough for the longest label, so the figures beside
  // the readout never move when the state changes.
  it('reserves room wide enough for its longest label', async () => {
    renderBar()
    await waitFor(() => expect(pill()).toHaveAccessibleName('idle'))

    const text = pill().querySelector('.MuiTypography-root') as HTMLElement
    // The reservation is an emotion stylesheet rule; jsdom does not lay the
    // class out, so the declared value is read from the injected style rules.
    const rules = [...document.styleSheets].flatMap((sheet) => {
      try {
        return [...sheet.cssRules]
      } catch {
        return []
      }
    })
    const cls = text.className.split(' ').find((name) => name.startsWith('css-'))
    const reserved = cls
      ? rules.find(
          (rule) =>
            rule instanceof CSSStyleRule &&
            rule.selectorText.includes(`.${cls}`) &&
            rule.style.minWidth,
        )
      : undefined

    const longest = Math.max(...Object.values(LABELS).map((label) => label.length))
    expect(reserved).toBeDefined()
    expect((reserved as CSSStyleRule).style.minWidth).toMatch(/^([\d.]+)ch$/)
    expect(parseFloat((reserved as CSSStyleRule).style.minWidth)).toBeGreaterThanOrEqual(longest)
  })
})

describe('the sound toggle', () => {
  it('names the state it controls, and switches it', async () => {
    renderShell()

    const toggle = screen.getByTestId('sound-toggle')
    expect(toggle).toHaveAttribute('aria-pressed', 'true')
    expect(toggle).toHaveAccessibleName('Mute the session-ended sound')

    await userEvent.click(toggle)

    expect(toggle).toHaveAttribute('aria-pressed', 'false')
    expect(toggle).toHaveAccessibleName('Unmute the session-ended sound')
    expect(window.localStorage.getItem('nojae:sound')).toBe('0')

    // Back to audible: the switch is module state, and the next suite starts on
    // the app's default.
    await userEvent.click(toggle)
    expect(toggle).toHaveAttribute('aria-pressed', 'true')
  })
})

// The restart control: the app's one restart-the-process gesture, which lives in
// the bar rather than in the Settings dialog's boot-flags tab. The press opens a
// confirmation dialog; the dialog's Restart verb sends the one POST, and once the
// restarted process answers its health probe the tab refreshes onto it.
describe('the restart control', () => {
  /** The bar over a backend that records the restart posts and answers them. */
  function stubRestart(answer: () => Response | Promise<Response>): string[] {
    const posts: string[] = []
    const rest = healthyBackend()
    vi.stubGlobal(
      'fetch',
      vi.fn(async (url: unknown) => {
        const key = String(url)
        if (key.startsWith('/api/restart')) {
          posts.push(key)
          return answer()
        }
        return (await rest(url)) as Response
      }),
    )
    return posts
  }

  const accepted = (): Response =>
    ({ ok: true, status: 200, json: async () => ({ ok: true }) }) as Response
  const refused = (sentence: string): Response =>
    ({ ok: false, status: 422, json: async () => ({ detail: sentence }) }) as Response

  function restart(): HTMLElement {
    return screen.getByTestId('appbar-restart')
  }

  // jsdom has no navigation to perform: the tab's refresh is a spy on the seam
  // the restart flow reaches for, and every case here reaches it through the
  // accepted-restart path.
  let reload: Mock<() => void>
  beforeEach(() => {
    reload = vi.spyOn(pageReload, 'reload').mockImplementation(() => {})
  })
  afterEach(() => {
    vi.restoreAllMocks()
  })

  it('sits in the bar, right of the theme toggle, and names itself', async () => {
    stubRestart(accepted)
    renderShell()

    const theme = screen.getByTestId('theme-toggle')
    // DOM order, not pixels: the control is the bar's last one.
    expect(theme.compareDocumentPosition(restart()) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy()
    expect(restart()).toHaveAccessibleName('Restart the server')
  })

  it('opens the confirmation dialog on press, and sends nothing yet', async () => {
    const posts = stubRestart(accepted)
    renderShell()

    await userEvent.click(restart())

    expect(posts).toEqual([])
    expect(screen.getByTestId('restart-confirm-dialog')).toBeInTheDocument()
    expect(screen.getByTestId('restart-confirm-title')).toHaveTextContent(
      'Are you sure you want to restart Nojaé ?',
    )
  })

  it('Cancel closes the dialog without restarting', async () => {
    const posts = stubRestart(accepted)
    renderShell()

    await userEvent.click(restart())
    await userEvent.click(screen.getByTestId('restart-confirm-cancel'))

    await waitFor(() =>
      expect(screen.queryByTestId('restart-confirm-dialog')).not.toBeInTheDocument(),
    )
    expect(posts).toEqual([])
  })

  it('Restart sends one request, shows the spinner, and reloads the tab once the server answers', async () => {
    const posts = stubRestart(accepted)
    renderShell()

    await userEvent.click(restart())
    await userEvent.click(screen.getByTestId('restart-confirm-go'))

    expect(posts).toEqual(['/api/restart'])
    // The restarted process answers its probe, and the tab refreshes onto it.
    await waitFor(() => expect(reload).toHaveBeenCalledTimes(1))
  })

  it('shows the spinner and the restarting label while the write is in flight', async () => {
    let release: (answer: Response) => void = () => {}
    const gate = new Promise<Response>((resolve) => {
      release = resolve
    })
    stubRestart(() => gate)
    renderShell()

    await userEvent.click(restart())
    await userEvent.click(screen.getByTestId('restart-confirm-go'))

    const go = screen.getByTestId('restart-confirm-go')
    expect(go).toBeDisabled()
    expect(go).toHaveTextContent('Restarting…')
    expect(go.querySelector('[role="progressbar"]')).toBeTruthy()
    expect(screen.getByTestId('restart-confirm-cancel')).toBeDisabled()

    await act(async () => {
      release(accepted())
    })
    await waitFor(() => expect(reload).toHaveBeenCalledTimes(1))
  })

  it('is inert while its own write is in flight, and pressable again after', async () => {
    let release: (answer: Response) => void = () => {}
    const gate = new Promise<Response>((resolve) => {
      release = resolve
    })
    stubRestart(() => gate)
    renderShell()

    await userEvent.click(restart())
    await userEvent.click(screen.getByTestId('restart-confirm-go'))

    expect(restart()).toBeDisabled()
    expect(restart()).toHaveAccessibleName('Restarting…')

    await act(async () => {
      release(accepted())
    })
    await waitFor(() => expect(restart()).toBeEnabled())
  })

  // The move adds no guard: a locked power button would read as a broken control
  // to anyone who never saw the dialog version.
  it('takes no lock from a running reply', async () => {
    stubRestart(accepted)
    renderShell({ chat: { phase: 'answering' } })

    expect(restart()).toBeEnabled()
  })

  it('carries the server’s refusal sentence in the dialog, and works again', async () => {
    const SENTENCE = 'This run was not started with the nojae command.'
    const posts = stubRestart(() => refused(SENTENCE))
    renderShell()

    await userEvent.click(restart())
    await userEvent.click(screen.getByTestId('restart-confirm-go'))

    await waitFor(() =>
      expect(screen.getByTestId('restart-confirm-refusal')).toHaveTextContent(SENTENCE),
    )
    expect(screen.getByTestId('restart-confirm-go')).toBeEnabled()
    expect(posts).toHaveLength(1)
    expect(reload).not.toHaveBeenCalled()
  })
})
