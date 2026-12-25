import '@testing-library/jest-dom/vitest'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { act, cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react'

import { Providers } from '../src/app/providers'
import { queryClient } from '../src/app/query-client'
import { ToolsDock } from '../src/features/workbench/tools/ToolsDock'
import { ConnectorWizardDialog } from '../src/features/settings/ConnectorWizard/ConnectorWizardDialog'
import { setMeUpLabel } from '../src/shared/domain/wizard-rules'
import { agentNoModelSentence } from '../src/shared/domain/agent-rules'
import { jsonResponse } from './support/wizard-harness'
import { useAgentsStore } from '../src/store/agents'
import { useChatStore } from '../src/store/chat'
import { useHubStore } from '../src/store/hubs'
import { useWorkspaceStore } from '../src/store/workspace'
import {
  ROW_WITHOUT_MODEL,
  ROW_WITH_MODEL,
  resetWizard,
  stubWizardRoutes,
  wizardState,
  type AgentRowLike,
  type RecordedCall,
} from './support/wizard-harness'

// ---------------------------------------------------------------------------
// The two entry points, and the two empty states (the panels' surface).
//
// What this file pins is the *panels'* half of the wizard, not the walk's: each
// head row carries exactly one `Set me up!` button, to the left of that panel's
// restart, in the head row and nothing else; a click opens the wizard on **that
// panel's family** and issues no write, no restart and no toggle; and the
// empty-state line invites the click while still naming its declaration file.
//
// The gate is the rules module's one verdict, so the rows below assert that the
// panel *shows* it rather than re-deriving it: live during a streaming reply, a
// running batch, locked toggles and a mode that switches the hub off, and inert —
// with the app's **existing** no-model sentence as its accessible name — when there
// is no resolvable model. The comparison goes against `agent-rules`'s own builder,
// so the two cannot drift.
//
// The old file's structural half — reading `src/styles/theme.css` for the entry
// point's box — is a **deliberate drop**: there is no stylesheet to read in this
// tree, both head buttons are the same `IconButton size="small"` so they cannot be
// sized apart, and the rendered geometry is the Playwright half's.
//
// `fetch` is stubbed throughout: no case here reaches an endpoint.
// ---------------------------------------------------------------------------

/** The agent row shape the read answers with. */
type AgentRow = AgentRowLike

const state = () => wizardState()

/** The agent list the gate reads is answered by the stub rather than seeded by
 * hand: the dock's own read is what fills the cache, so a case that wants a row in
 * play has to have the route answer with it. The selection goes through the agents
 * store's own verb, which is what the WorkBench does when the read lands. */
function stubRoutes(rows: AgentRow[] = [ROW_WITH_MODEL]): RecordedCall[] {
  useAgentsStore.getState().adopt(rows)
  return stubWizardRoutes({
    routes: { '/api/agents': () => jsonResponse({ agents: rows, caps: {}, findings: [] }) },
  })
}

/** The dock, with the card its two buttons open — the shell's own arrangement: one
 * dialog, mounted once, for both panels. */
function mountDock(): void {
  render(
    <Providers>
      <ToolsDock />
      <ConnectorWizardDialog />
    </Providers>,
  )
}

/** One panel's head buttons: the two icon buttons, not the switches under them. */
function headButtons(kind: 'mcp' | 'lsp'): HTMLElement[] {
  const panel = screen.getByTestId(`${kind}-panel`)
  return within(panel)
    .getAllByRole('button')
    .filter((button) => !button.querySelector('input'))
}

/** The entry point, once the agent read has answered: the gate cannot be judged
 * before the row it reads exists, and a button that starts inert while the list is
 * unread would make every "live" assertion below a race. */
async function liveEntry(kind: 'mcp' | 'lsp'): Promise<HTMLElement> {
  const button = screen.getByTestId(`${kind}-setup`)
  await waitFor(() => expect(button).toHaveAccessibleName(setMeUpLabel()))
  return button
}

beforeEach(() => {
  resetWizard()
})

afterEach(() => {
  cleanup()
  vi.unstubAllGlobals()
  queryClient.clear()
  resetWizard()
})

describe('each panel’s head carries one Set me up! button, left of its restart', () => {
  for (const kind of ['mcp', 'lsp'] as const) {
    it(`puts exactly one in the ${kind.toUpperCase()} head, before the restart`, async () => {
      stubRoutes()
      mountDock()
      await liveEntry(kind)

      const buttons = headButtons(kind)
      expect(buttons).toHaveLength(2)
      // Left to right: the wizard's entry point, then the restart.
      expect(buttons[0]).toBe(screen.getByTestId(`${kind}-setup`))
      expect(buttons[1]).toBe(screen.getByTestId(`${kind}-restart`))
      // And the entry point really is the first of the two in the DOM, not merely
      // present: a later rule cannot reorder them out of this contract.
      expect(
        (buttons[0] as HTMLElement).compareDocumentPosition(buttons[1] as HTMLElement) &
          Node.DOCUMENT_POSITION_FOLLOWING,
      ).toBeTruthy()
    })

    // The tooltip and the accessible name are the same string, as every icon
    // button in the app does — and the glyph is decoration, never named.
    it(`names the ${kind.toUpperCase()} entry point ${setMeUpLabel()}, glyph hidden`, async () => {
      stubRoutes()
      mountDock()
      const button = await liveEntry(kind)

      expect(button).toHaveAttribute('title', setMeUpLabel())
      expect(button).toHaveAccessibleName(setMeUpLabel())
      const glyph = button.querySelector('svg') as Element
      expect(glyph).toBeTruthy()
      expect(glyph).toHaveAttribute('aria-hidden', 'true')
    })

    // Opening the wizard on this panel's family and nothing else: no toggle, no
    // restart, no write. The family is never a question inside the dialog.
    it(`opens the wizard on the ${kind.toUpperCase()} family and touches nothing else`, async () => {
      const calls = stubRoutes()
      mountDock()
      await liveEntry(kind)
      const before = calls.length
      const hub = {
        mcpEnabled: { ...useHubStore.getState().mcp.enabled },
        lspEnabled: { ...useHubStore.getState().lsp.enabled },
      }

      await act(async () => {
        fireEvent.click(screen.getByTestId(`${kind}-setup`))
      })
      await waitFor(() => expect(state().open).toBe(true))

      expect(state().family).toBe(kind)
      // The card that opened is the one card, titled with the button's own name.
      expect(screen.getByTestId('wizard-title').textContent).toBe(setMeUpLabel())

      // Every request the **press** added is the wizard's own read surface: no hub,
      // no file route, no settings store, no chat turn.
      for (const call of calls.slice(before)) {
        expect(call.url.startsWith('/api/wizard/')).toBe(true)
        for (const prefix of ['/api/mcp', '/api/lsp', '/api/fs', '/api/chat', '/api/settings']) {
          expect(call.url.startsWith(prefix)).toBe(false)
        }
      }
      // And the panel's own state is what it was: nothing restarted, no toggle
      // moved.
      expect(useHubStore.getState().mcp.restarting).toBe(false)
      expect(useHubStore.getState().lsp.restarting).toBe(false)
      expect(useHubStore.getState().mcp.enabled).toEqual(hub.mcpEnabled)
      expect(useHubStore.getState().lsp.enabled).toEqual(hub.lspEnabled)
    })
  }
})

describe('the only gate is the model', () => {
  // §10's table: none of these states gates preparation. The agent row is the one
  // thing that can, and it travels in the read's payload.
  const liveRows: [string, AgentRow[], () => void][] = [
    ['a reply streaming', [ROW_WITH_MODEL], () => useChatStore.setState({ phase: 'answering' })],
    ['a batch running', [ROW_WITH_MODEL], () => useChatStore.setState({ lotActive: true })],
    [
      'the toggles locked by a started conversation',
      [ROW_WITH_MODEL],
      () => useHubStore.getState().lock(),
    ],
    [
      'the active agent mode switching that hub off',
      [{ ...ROW_WITH_MODEL, mcpEnable: false, lspEnable: false }],
      () => undefined,
    ],
    [
      'a hub route that refused the workspace',
      [ROW_WITH_MODEL],
      () => useWorkspaceStore.getState().reportPoolRefusal('too many'),
    ],
  ]

  for (const kind of ['mcp', 'lsp'] as const) {
    for (const [row, rows, plant] of liveRows) {
      it(`keeps the ${kind.toUpperCase()} button live while ${row}`, async () => {
        stubRoutes(rows)
        plant()
        mountDock()

        const button = await liveEntry(kind)
        expect(button).toBeEnabled()
        expect(button).toHaveAccessibleName(setMeUpLabel())
      })
    }

    // The one real gate: with no resolvable model the button is inert, and its
    // accessible name is the app's **existing** refusal sentence for that row —
    // never a second wording, and never the live label.
    it(`inerts the ${kind.toUpperCase()} button with the existing refusal sentence`, async () => {
      stubRoutes([ROW_WITHOUT_MODEL])
      mountDock()

      const button = screen.getByTestId(`${kind}-setup`)
      const sentence = agentNoModelSentence(ROW_WITHOUT_MODEL)
      await waitFor(() => expect(button).toHaveAccessibleName(sentence))
      expect(button).toBeDisabled()
      expect(button).toHaveAttribute('title', sentence)
      expect(button.getAttribute('aria-label')).not.toBe(setMeUpLabel())
    })
  }

  // The restart's own rules are untouched by the entry point: it stays inert while
  // a reply streams, while the wizard's stays live.
  it('leaves the restart’s own enablement exactly as it was', async () => {
    stubRoutes()
    useChatStore.setState({ phase: 'answering' })
    mountDock()
    await liveEntry('mcp')

    expect(screen.getByTestId('mcp-restart')).toBeDisabled()
    expect(screen.getByTestId('mcp-setup')).toBeEnabled()
  })
})

describe('the empty state invites the click', () => {
  // Both lines point at that button, by the name the button has, and both say
  // where the switches are. What each line names after that is its own fact: the
  // language-server declaration's files, and — for MCP — nothing, because the
  // app's own connectors are rows whatever any file holds.
  for (const kind of ['mcp', 'lsp'] as const) {
    it(`points at the button in the ${kind.toUpperCase()} panel`, async () => {
      // The hub reads answer with nothing switched on, which is the case the
      // empty line exists for.
      stubRoutes()
      useHubStore.setState({
        mcp: {
          connectors: [],
          enabled: {},
          loaded: true,
          locked: false,
          restarting: false,
          error: null,
        },
        lsp: {
          servers: [],
          enabled: {},
          loaded: true,
          locked: false,
          restarting: false,
          error: null,
        },
      })
      mountDock()
      await liveEntry(kind)

      const line = screen.getByTestId(`${kind}-panel-empty`)
      expect(line.textContent).toContain(setMeUpLabel())
      expect(line.textContent).toContain('Settings')
    })
  }

  it('names the language-server declaration’s files, and not an MCP one', async () => {
    stubRoutes()
    useHubStore.setState({
      mcp: {
        connectors: [],
        enabled: {},
        loaded: true,
        locked: false,
        restarting: false,
        error: null,
      },
      lsp: {
        servers: [],
        enabled: {},
        loaded: true,
        locked: false,
        restarting: false,
        error: null,
      },
    })
    mountDock()
    await liveEntry('lsp')
    await liveEntry('mcp')

    for (const file of ['.nojae/lsp-settings.template.json', '.nojae/lsp-settings.json']) {
      expect(screen.getByTestId('lsp-panel-empty').textContent).toContain(file)
    }
    expect(screen.getByTestId('mcp-panel-empty').textContent).not.toContain('.nojae/')
  })
})

describe('one dialog for both panels, surviving a tab move', () => {
  // The card is mounted at the shell, not inside either panel: its state is the
  // wizard slice's, so nothing the panels or the tab do can end a walk half-done,
  // and the second button re-opens the **same** card on the other family.
  it('keeps the walk through a folder move, and re-opens one card per family', async () => {
    stubRoutes()
    mountDock()
    const mcp = await liveEntry('mcp')
    await act(async () => {
      fireEvent.click(mcp)
    })
    await waitFor(() => expect(state().open).toBe(true))

    // The gesture that moves the tab: the store adopts the new folder and lets go
    // of the workspace-scoped reads. The card and its family are untouched.
    act(() => useWorkspaceStore.setState({ workspace: '/w/other' }))

    expect(state().open).toBe(true)
    expect(state().family).toBe('mcp')
    expect(screen.getByTestId('wizard-dialog')).toBeInTheDocument()

    // The other panel's button re-opens that same card on its own family,
    // discarding the unfinished walk — there is no server-side draft to lose.
    await act(async () => {
      fireEvent.click(screen.getByTestId('lsp-setup'))
    })
    await waitFor(() => expect(state().family).toBe('lsp'))

    expect(screen.getAllByTestId('wizard-dialog')).toHaveLength(1)
  })
})
