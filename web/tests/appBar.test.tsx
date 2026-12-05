import '@testing-library/jest-dom/vitest'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { cleanup, act, render, screen, waitFor } from '@testing-library/react'
import userEvent from '@testing-library/user-event'

import { BATCH_PILL_HOLD_MS } from '../src/features/shell/BusyPill'
import { PHASES_IN_FLIGHT } from '../src/shared/domain/inference-state'

import { App } from '../src/app/App'
import { Providers } from '../src/app/providers'
import { THEME_STORAGE_KEY } from '../src/app/pre-paint'
import { queryClient } from '../src/app/query-client'
import { useSessionStore } from '../src/store/session'
import { useChatStore } from '../src/store/chat'
import { WORKSPACE_STORAGE_KEY, useWorkspaceStore } from '../src/store/workspace'
import {
  IDLE_BATCH,
  IDLE_CHAT,
  type BarBatchState,
  type BarChatState,
} from '../src/features/shell/bar-state'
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
  useSessionStore.setState({ activeView: 'workbench' })
  useWorkspaceStore.setState({
    workspace: '',
    field: '',
    loading: false,
    saving: false,
    error: null,
    policyNote: null,
    poolRefusal: null,
    toolsRestarting: false,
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

    for (const id of ['appbar', 'tab-workbench', 'tab-editor', 'theme-toggle']) {
      expect(screen.getByTestId(id)).toBeInTheDocument()
    }
  })

  it('selects the WorkBench, and the Editor control says it is not selected', () => {
    renderShell()

    expect(screen.getByRole('tab', { name: 'WorkBench' })).toHaveAttribute('aria-selected', 'true')
    expect(screen.getByRole('tab', { name: 'Editor' })).toHaveAttribute('aria-selected', 'false')
    expect(screen.getAllByRole('tab')).toHaveLength(2)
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

  it('shows the restarting status as a status', async () => {
    renderShell()
    await waitFor(() => expect(useWorkspaceStore.getState().booted).toBe(true))
    act(() => {
      useWorkspaceStore.setState({ toolsRestarting: true })
    })

    await waitFor(() => expect(note()).not.toBeNull())
    expect(note()).toHaveTextContent("this workspace's tools are restarting")
    expect(note()).toHaveAttribute('role', 'status')
  })

  it('shows the pool sentence as an alert, over the status', async () => {
    renderShell()
    await waitFor(() => expect(useWorkspaceStore.getState().booted).toBe(true))
    act(() => {
      useWorkspaceStore.setState({
        toolsRestarting: true,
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

// The working location: the field holds what was typed, the store holds what the
// server applied, and Set is about the difference between the two.
describe('the working location field', () => {
  function field(): HTMLInputElement {
    return screen.getByTestId('appbar-location-field') as HTMLInputElement
  }

  function setButton(): HTMLElement {
    return screen.getByTestId('appbar-location-set')
  }

  it('shows the tab folder, and refuses a Set that would change nothing', async () => {
    renderShell()
    await waitFor(() => expect(field().value).toBe('/srv/app'))

    expect(setButton()).toBeDisabled()

    await userEvent.clear(field())
    await userEvent.type(field(), '/srv/app/')
    // A trailing slash is the server's to drop, not a difference the user can see
    // — but until the read has answered, the field and the folder do differ.
    expect(setButton()).toBeEnabled()

    await userEvent.clear(field())
    await userEvent.type(field(), '/srv/app')
    expect(setButton()).toBeDisabled()
  })

  it('applies the typed folder, and lands on the server canonical answer', async () => {
    renderShell()
    await waitFor(() => expect(field().value).toBe('/srv/app'))

    await userEvent.clear(field())
    await userEvent.type(field(), '/srv/other/')
    await userEvent.click(setButton())

    await waitFor(() => expect(useWorkspaceStore.getState().workspace).toBe('/srv/other'))
    // Field and folder hold one value again, so the button goes inert by itself.
    expect(field().value).toBe('/srv/other')
    expect(setButton()).toBeDisabled()
    // The tab's own memory, and nothing browser-wide.
    expect(window.sessionStorage.getItem(WORKSPACE_STORAGE_KEY)).toBe('/srv/other')
    expect(window.localStorage.getItem(WORKSPACE_STORAGE_KEY)).toBeNull()
  })

  // One gesture, two entries: a key reaches the request without ever meeting the
  // button, so the same rule answers for both.
  it('applies on Enter, and asks for nothing but the folder’s own reads', async () => {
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
    await waitFor(() => expect(field().value).toBe('/srv/app'))
    asked.length = 0

    await userEvent.clear(field())
    await userEvent.type(field(), '/srv/typed{Enter}')

    await waitFor(() => expect(useWorkspaceStore.getState().workspace).toBe('/srv/typed'))
    // A move re-reads the **folder's** tools and nothing else. The model
    // connection, the agent list and the prompt helpers are the install's, so a
    // folder change re-reads none of them; the two hub snapshots are the folder's,
    // and the dock holds them under a key that names the folder — so a move gives
    // them a new key and they fetch on their own (`store/hubs.ts`). The
    // e2e spec `03-workspace-switch` asserts the same pair from the browser.
    expect(asked).toEqual([
      '/api/workspace?workspace=%2Fsrv%2Ftyped',
      '/api/mcp?workspace=%2Fsrv%2Ftyped',
      '/api/lsp?workspace=%2Fsrv%2Ftyped',
    ])
  })

  // A reply streaming **here** owns the tools and the lot of this folder, so the
  // root cannot be moved out from under it.
  it('is locked while a turn is in flight', async () => {
    const view = renderShell({ chat: { phase: 'answering' } })

    // The field does differ from the folder: the lock, not the difference, is
    // what holds the button down.
    await waitFor(() => expect(useWorkspaceStore.getState().booted).toBe(true))
    act(() => {
      useWorkspaceStore.getState().setField('/srv/other')
    })

    expect(setButton()).toBeDisabled()
    expect(setButton()).toHaveAccessibleName('Set')
    expect(setButton().getAttribute('title')).toBe('Unavailable while a session is running')
    view.unmount()
  })

  it('is locked while a lot runs, and so are the two tabs', async () => {
    renderShell({ batch: { active: true, status: 'running' } })

    await waitFor(() => expect(useWorkspaceStore.getState().booted).toBe(true))
    act(() => {
      useWorkspaceStore.getState().setField('/srv/other')
    })

    expect(setButton()).toBeDisabled()
    expect(screen.getByTestId('tab-editor')).toBeDisabled()
    expect(screen.getByTestId('tab-workbench')).toBeDisabled()
  })
})

// One pill for the app, answered through the shared in-flight predicate.
describe('the busy pill', () => {
  function pill(): HTMLElement {
    return screen.getByTestId('appbar-status-pill')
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
  }

  it('reads idle when nothing runs', async () => {
    renderShell()

    await waitFor(() => expect(pill()).toHaveAccessibleName('idle'))
  })

  // Every in-flight phase reaches the pill through `phaseInFlight`, and each says
  // something different about itself. Derived from the exported list, so a phase
  // added to the union cannot leave the pill blank.
  it('says what a running reply is doing, for every in-flight phase', async () => {
    for (const phase of PHASES_IN_FLIGHT) {
      const { unmount } = renderShell({ chat: { phase } })
      // The wait on a refused endpoint never borrows the thinking wording, and it
      // stays lit: an idle-looking pill would read as the app giving up.
      await waitFor(() => expect(pill()).toHaveAccessibleName(LABELS[phase]))
      unmount()
    }
  })

  // The bar is handed the turn rather than reading the store, so the wiring is
  // what breaks: an app that never passes its live phase leaves the badge at idle
  // for a reply that is plainly running. Rendered with no `chat` prop — that is
  // what the app itself does.
  it('follows the conversation the chat slice holds', async () => {
    useChatStore.getState().reset({ refetchHubs: false })
    render(
      <Providers>
        <App batch={IDLE_BATCH} />
      </Providers>,
    )
    await waitFor(() => expect(pill()).toHaveAccessibleName('idle'))

    act(() => {
      useChatStore.setState({ phase: 'answering' })
    })
    await waitFor(() => expect(pill()).toHaveAccessibleName('answering'))

    act(() => {
      useChatStore.setState({ phase: 'tool_call' })
    })
    await waitFor(() => expect(pill()).toHaveAccessibleName('tool call'))

    act(() => {
      useChatStore.getState().reset({ refetchHubs: false })
    })
    await waitFor(() => expect(pill()).toHaveAccessibleName('idle'))
  })

  it('reads Batch ahead of the chat state, across the gap between two turns', async () => {
    renderShell({
      chat: { phase: 'idle' },
      batch: { active: true, status: 'running' },
    })

    await waitFor(() => expect(pill()).toHaveAccessibleName('Batch'))
  })

  // The lot's outcome keeps the pill briefly — long enough to see which of Stop /
  // finish / fail happened — then the chat state takes over again.
  it('keeps a lot outcome, then lets the chat state back in', async () => {
    vi.useFakeTimers()
    try {
      const { rerender } = renderShell({
        chat: { phase: 'idle' },
        batch: { active: true, status: 'running' },
      })
      expect(pill()).toHaveAccessibleName('Batch')

      rerender(
        <Providers>
          <App
            chat={{ phase: 'idle' }}
            batch={{ active: false, status: 'finished' }}
          />
        </Providers>,
      )
      expect(pill()).toHaveAccessibleName('batch finished')

      act(() => {
        vi.advanceTimersByTime(BATCH_PILL_HOLD_MS + 10)
      })
      expect(pill()).toHaveAccessibleName('idle')
    } finally {
      vi.useRealTimers()
    }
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
