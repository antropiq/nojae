import '@testing-library/jest-dom/vitest'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { cleanup, render, screen, waitFor } from '@testing-library/react'
import userEvent from '@testing-library/user-event'

import { Composer } from '../src/features/workbench/composer/Composer'
import { AGENT_STORAGE_KEY } from '../src/store/workspace'
import { useAgentsStore } from '../src/store/agents'
import { useChatStore } from '../src/store/chat'
import { useComposerStore } from '../src/store/composer'
import { resetChat } from './support/chat-harness'
import { tr } from '../src/shared/i18n'
import type { AgentsPayload } from '../src/shared/api/schema/agents'
import type { ConfigPayload } from '../src/shared/api/schema/config'

// ---------------------------------------------------------------------------
// The model gate on the composer: the selected agent's `modelId` decides whether
// the warning icon renders and whether Send can be pressed.
//
// The answer itself is `shared/domain/agent-rules.ts`'s; what this file measures
// is the composer rendering it — the icon's place beside the pencil, its one
// tooltip, the disabled Send and the reason it carries — and that switching to a
// runnable agent clears both. A list that never loaded is the other half: the
// composer cannot name an agent, so Send stays disabled with that failure.
// ---------------------------------------------------------------------------

function agentsBody({
  chatModel = 2,
  codeModel = 1,
}: { chatModel?: number | null; codeModel?: number | null } = {}): AgentsPayload {
  return {
    agents: [
      {
        id: 'code',
        label: 'Code',
        mcpEnable: true,
        lspEnable: true,
        readonly: false,
        deletable: false,
        maxToolIteration: 25,
        systemMessage: '',
        modelId: codeModel,
        modelName: codeModel === null ? null : `model-${codeModel}`,
      },
      {
        id: 'chat',
        label: 'Chat',
        mcpEnable: false,
        lspEnable: false,
        readonly: false,
        deletable: true,
        maxToolIteration: 25,
        systemMessage: '',
        modelId: chatModel,
        modelName: chatModel === null ? null : `model-${chatModel}`,
      },
    ],
  }
}

/** Answers `GET /api/agents`, and records anything else the composer asks for. */
function stubAgents({ agents = agentsBody() }: { agents?: AgentsPayload | null } = {}): string[] {
  const asked: string[] = []
  vi.stubGlobal(
    'fetch',
    vi.fn(async (url: unknown) => {
      const key = String(url)
      asked.push(key)
      if (key.startsWith('/api/agents')) {
        return agents === null
          ? ({ ok: false, status: 500, json: async () => ({}) } as Response)
          : ({ ok: true, status: 200, json: async () => agents } as Response)
      }
      throw new Error(`unexpected fetch: ${key}`)
    }),
  )
  return asked
}

function renderComposer({
  agents,
  config,
}: {
  agents: AgentsPayload | undefined
  config: ConfigPayload | undefined
}) {
  return render(<Composer agents={agents} config={config} batch={{ active: false }} />)
}

function warning(): HTMLElement | null {
  return screen.queryByTestId('composer-agent-warning')
}

function sendButton(): HTMLElement {
  return screen.getByTestId('composer-send')
}

function pencil(): HTMLElement {
  return screen.getByTestId('composer-agent-edit')
}

function select(): HTMLSelectElement {
  return screen.getByLabelText('Agent mode') as HTMLSelectElement
}

function draftField(): HTMLTextAreaElement {
  return screen.getByTestId('composer-draft') as HTMLTextAreaElement
}

// The composer's Send button is only meaningful with something to send: an empty
// draft disables it for its own reason, which would hide the gate.
function typeAway(): void {
  useComposerStore.getState().setDraft('hello')
}

beforeEach(() => {
  resetChat()
  useComposerStore.getState().clear()
  useAgentsStore.setState({ current: null, notice: null })
  window.sessionStorage.clear()
  window.localStorage.clear()
})

afterEach(() => {
  cleanup()
  vi.unstubAllGlobals()
  useComposerStore.getState().clear()
  useAgentsStore.setState({ current: null, notice: null })
  resetChat()
  window.sessionStorage.clear()
  window.localStorage.clear()
})

describe('a selected agent with no model', () => {
  it('shows the warning immediately beside the pencil, with the one tooltip', () => {
    useAgentsStore.setState({ current: 'chat' })
    renderComposer({ agents: agentsBody({ chatModel: null }), config: undefined })

    const icon = warning()
    if (!icon) throw new Error('no warning icon')
    // Same row, immediately after the pencil: "the two already share a row". The
    // magic stick was added to this row too, so what is read is the warning's place
    // among the controls that follow the pencil rather than one fixed index.
    const controls = Array.from(pencil().parentElement?.children ?? [])
    const stick = screen.getByTestId('composer-enhance')
    expect(controls[1]).toBe(pencil())
    expect(controls[controls.length - 1]).toBe(icon)
    expect(controls.indexOf(icon)).toBe(controls.indexOf(stick) + 1)
    expect(icon).toHaveAttribute('title', tr('agents.noModelWarning'))
    expect(icon).toHaveAccessibleName(tr('agents.noModelWarning'))
  })

  it('leaves Send disabled, and says why', async () => {
    useAgentsStore.setState({ current: 'chat' })
    renderComposer({ agents: agentsBody({ chatModel: null }), config: undefined })
    typeAway()

    await waitFor(() => expect(draftField().value).toBe('hello'))
    expect(sendButton()).toBeDisabled()
    expect(sendButton()).toHaveAttribute('title', tr('agents.noModelWarning'))
  })

  it('switching to an agent that has a model clears the warning and enables Send', async () => {
    useAgentsStore.setState({ current: 'chat' })
    const agents = agentsBody({ chatModel: null })
    renderComposer({ agents, config: undefined })
    typeAway()
    await waitFor(() => expect(warning()).not.toBeNull())
    expect(sendButton()).toBeDisabled()

    // The fix the user may choose instead of assigning a model: pick another agent.
    // The row's own field is read again, so both answers flip together.
    await userEvent.selectOptions(select(), 'code')

    await waitFor(() => expect(warning()).toBeNull())
    expect(sendButton()).toBeEnabled()
    expect(sendButton()).toHaveAttribute('title', 'Send')
  })

  // The dropdown's change lands in the **tab's** storage, not the browser-wide one.
  // The component's logic is unchanged — select on change, which is where the write
  // happens — and this case is the reason that one call is load-bearing.
  it('writes the chosen agent to the tab storage, and to nothing browser-wide', async () => {
    useAgentsStore.setState({ current: 'code' })
    renderComposer({ agents: agentsBody(), config: undefined })

    await userEvent.selectOptions(select(), 'chat')

    await waitFor(() => expect(useAgentsStore.getState().current).toBe('chat'))
    expect(window.sessionStorage.getItem(AGENT_STORAGE_KEY)).toBe('chat')
    expect(window.localStorage.getItem(AGENT_STORAGE_KEY)).toBeNull()
  })
})

// The hover over the selected agent: three lines naming what the turn will run as
// and on. The rule is `modeSelectTitle`'s (judged in the agent-rules suite); what
// is measured here is the composer wiring the config catalogue into it — without
// that argument the server half could never appear.
describe('the selected agent tooltip', () => {
  it('says agent: server, model, and the two hubs', () => {
    useAgentsStore.setState({ current: 'code' })
    const config: ConfigPayload = {
      models: [
        { id: 1, name: 'qwen3.8-flash-next', serverId: 1, serverName: 'hpz' },
        { id: 2, name: 'model-2', serverId: 1, serverName: 'hpz' },
      ],
      store: { usable: true, sentence: null },
    }
    renderComposer({ agents: agentsBody(), config })

    expect(select()).toHaveAttribute(
      'title',
      'Code: hpz\nmodel: qwen3.8-flash-next\nMCP: On, LSP: On',
    )
  })

  it('follows the selection, and omits the model an agent does not have', async () => {
    useAgentsStore.setState({ current: 'code' })
    const config: ConfigPayload = {
      models: [{ id: 1, name: 'qwen3.8-flash-next', serverId: 1, serverName: 'hpz' }],
    }
    renderComposer({ agents: agentsBody({ chatModel: null }), config })

    await userEvent.selectOptions(select(), 'chat')

    // Chat has neither hub open and now no model at all, so it gets two lines —
    // the missing model is the warning icon's sentence, not an invented name.
    await waitFor(() => expect(select()).toHaveAttribute('title', 'Chat\nMCP: Off, LSP: Off'))
  })
})

describe('a composer whose agent list failed to load', () => {
  it('cannot send, and the load failure is the reason', async () => {
    stubAgents({ agents: null })
    renderComposer({ agents: undefined, config: undefined })
    typeAway()

    await waitFor(() => expect(draftField().value).toBe('hello'))
    // There is no selection to warn about — the dropdown is not even drawn — but
    // Send cannot name an agent it never read either.
    expect(screen.queryByLabelText('Agent mode')).toBeNull()
    expect(warning()).toBeNull()
    expect(sendButton()).toBeDisabled()
    expect(sendButton()).toHaveAttribute('title', tr('agents.agentListWarning'))
  })

  // The pencil is the agent-list editor, and it is *not* gated on the dropdown
  // having loaded: a store whose list could not be read is exactly the one worth
  // opening.
  it('keeps the pencil live', () => {
    stubAgents({ agents: null })
    renderComposer({ agents: undefined, config: undefined })

    expect(screen.queryByLabelText('Agent mode')).toBeNull()
    expect(pencil()).toBeEnabled()
  })
})

// The gate is not decoration: a send the gate refuses moves nothing.
describe('the gate stops the send', () => {
  it('posts nothing and keeps the draft, for an agent with no model', async () => {
    const asked: string[] = []
    vi.stubGlobal(
      'fetch',
      vi.fn(async (url: unknown) => {
        asked.push(String(url))
        return { ok: false, status: 599, json: async () => ({ detail: 'stubbed' }) } as Response
      }),
    )
    useAgentsStore.setState({ current: 'chat' })
    renderComposer({ agents: agentsBody({ chatModel: null }), config: undefined })
    typeAway()

    await userEvent.click(draftField())
    await userEvent.keyboard('{Enter}')

    await waitFor(() => expect(useComposerStore.getState().draft).toBe('hello'))
    expect(useChatStore.getState().messages).toHaveLength(0)
    expect(asked.filter((url) => url.startsWith('/api/chat'))).toHaveLength(0)
  })
})
