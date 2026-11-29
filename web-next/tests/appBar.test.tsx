import '@testing-library/jest-dom/vitest'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { cleanup, render, screen, waitFor } from '@testing-library/react'
import userEvent from '@testing-library/user-event'

import { App } from '../src/app/App'
import { Providers } from '../src/app/providers'
import { THEME_STORAGE_KEY } from '../src/app/pre-paint'
import { useSessionStore } from '../src/store/session'

// This suite runs without vitest globals, so Testing Library does not register
// its automatic cleanup: take the rendered tree back down here.
afterEach(cleanup)

// The bar's indicator reads `/api/health`; these tests are about the bar, so the
// probe answers healthily. The indicator's own states have their own suite.
function healthyBackend() {
  return vi.fn(async () => {
    return {
      ok: true,
      status: 200,
      json: async () => ({
        status: 'ok',
        boot: { llmDebug: false, networkMaxRetry: 3, networkWaitFor: 5, port: 8001 },
      }),
    } as Response
  })
}

beforeEach(() => {
  window.localStorage.clear()
  vi.stubGlobal('fetch', healthyBackend())
  useSessionStore.setState({ activeView: 'workbench' })
})

afterEach(() => {
  vi.unstubAllGlobals()
  window.localStorage.clear()
})

function renderShell() {
  return render(
    <Providers>
      <App />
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

  it('keeps both views in the DOM across a switch', async () => {
    renderShell()

    await waitFor(() => expect(screen.getByTestId('workbench-view')).toBeInTheDocument())
    await userEvent.click(screen.getByTestId('tab-editor'))
    await waitFor(() => expect(screen.getByTestId('editor-view')).toBeInTheDocument())

    // Hidden, not gone: the Editor's buffers and its terminal session survive a
    // glance at the WorkBench, and the WorkBench's transcript survives the other.
    expect(screen.getByTestId('workbench-view')).toBeInTheDocument()
    expect(screen.getByTestId('editor-view')).toBeInTheDocument()

    await userEvent.click(screen.getByTestId('tab-workbench'))
    expect(screen.getByTestId('editor-view')).toBeInTheDocument()
    expect(screen.getByTestId('workbench-view')).toBeInTheDocument()
  })

  it('flips the colour scheme from the bar without a reload', async () => {
    window.localStorage.setItem(THEME_STORAGE_KEY, 'light')
    renderShell()

    await waitFor(() => expect(document.documentElement.getAttribute('data-theme')).toBe('light'))
    await userEvent.click(screen.getByTestId('theme-toggle'))
    await waitFor(() => expect(document.documentElement.getAttribute('data-theme')).toBe('dark'))
  })
})
