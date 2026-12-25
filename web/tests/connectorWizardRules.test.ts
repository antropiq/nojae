import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

import { queryClient } from '../src/app/query-client'
import { configQuery } from '../src/shared/api/queries'
import { invalidateWorkspaceScoped } from '../src/store/workspace'
import {
  failureEndpointSentence,
  failureNothingSentence,
  failureUnreadableSentence,
  NOT_INSTALLED,
  PAGE_APPLY,
  PAGE_CHOOSE,
  PAGE_PREPARE,
  PAGES,
  READY,
  setMeUpLabel,
  SOURCE_CATALOGUE,
  SOURCE_PROPOSAL,
  candidateSource,
  continueSlot,
  copyConfirmation,
  copySlot,
  decisionLines,
  duplicateWarning,
  failureSentence,
  headerLine,
  installLine,
  installLines,
  installSlot,
  messageLine,
  missingFileSentence,
  readinessLine,
  restartSentence,
  sentinelWarning,
  setMeUpSlotFor,
  stopSentence,
  valueForm,
  verdictLine,
  verdictNotes,
  waitingLine,
} from '../src/shared/domain/wizard-rules'
import {
  contextMeter,
  formatTokenRate,
  sessionElapsedMs,
  sessionSource,
  tokenRate,
} from '../src/shared/domain/session-stats'
import { emptyAssistant } from '../src/shared/domain/chat-message'
import { tr } from '../src/shared/i18n'
import { agentNoModelSentence } from '../src/shared/domain/agent-rules'
import { wizardGateContext } from '../src/shared/hooks/use-wizard-entry'
import { useChatStore } from '../src/store/chat'
import { useComposerStore } from '../src/store/composer'
import { useWizardStore, wizardSnippet } from '../src/store/wizard'
import { useWorkspaceStore } from '../src/store/workspace'
import {
  CATALOGUE,
  CONNECTION,
  PREPARED,
  PROPOSAL,
  ROW_WITHOUT_MODEL,
  ROW_WITH_MODEL,
  jsonResponse,
  refusal,
  resetWizard,
  seedAgents,
  stubWizardRoutes,
  wizardState,
  type RecordedCall,
} from './support/wizard-harness'

// ---------------------------------------------------------------------------
// The wizard's rules: every verdict, every sentence and the dialog's one message
// are a plain function over plain state (`shared/domain/wizard-rules`), and the
// walk's store (`store/wizard.ts`) holds the state they read. The dialog renders
// the answers.
//
// The assertions below are about *those two modules*, not about a component: the
// gate's table row by row, the sentence set (pairwise distinct, and never the
// empty answer's), the stop that ends the road, the hand-over that fills the draft
// and nothing else, the header line that names three names and no number, and the
// loading rule — reads may retry, the two posts may not.
//
// `fetch` is stubbed throughout: no case here reaches an endpoint.
// ---------------------------------------------------------------------------

const state = () => wizardState()

// The walk, driven the way the dialog drives it.
async function open(family: string | null, agentMode?: string | null): Promise<boolean> {
  return useWizardStore.getState().openDialog(family, agentMode)
}

async function goOn(): Promise<unknown> {
  return useWizardStore.getState().goOn()
}

async function retry(): Promise<unknown> {
  return useWizardStore.getState().retry()
}

function select(candidate: { id?: string } | null): unknown {
  return useWizardStore.getState().select(candidate)
}

/** The dialog's one message, read from the walk's current state. */
function message() {
  const held = state()
  return messageLine({
    failure: held.failure,
    empty: held.empty,
    connectionFailure: held.connectionFailure,
    notes: held.notes,
    declarationPath: held.declarationPath,
  })
}

async function walkToPrepare(prepared = PREPARED): Promise<void> {
  stubWizardRoutes({ routes: { '/api/wizard/prepare': () => jsonResponse(prepared) } })
  await open('mcp')
  select({ id: 'fetch' })
  await goOn()
}

async function walkToApply(prepared = PREPARED): Promise<void> {
  await walkToPrepare(prepared)
  await goOn()
}

beforeEach(() => {
  resetWizard()
  seedAgents()
})

afterEach(() => {
  vi.unstubAllGlobals()
  vi.useRealTimers()
  queryClient.clear()
})

// -- the gate table, row by row ---------------------------------------------

describe('the gate: only the model gates Set me up!', () => {
  const liveRows = [
    ['a reply streaming on this workspace', { streaming: true }],
    ['a batch running', { batchActive: true }],
    ['toggles locked by a started conversation', { togglesLocked: true }],
    ['the active agent mode switching this hub off', { modeSwitchesHubOff: true }],
    ['a hub route that refused the workspace', { poolRefused: 'too many workspaces' }],
  ] as const

  it.each(liveRows)('is live while %s', (_row, extra) => {
    const slot = setMeUpSlotFor({ mode: ROW_WITH_MODEL, connection: CONNECTION, ...extra })

    expect(slot.disabled).toBe(false)
    expect(slot.label).toBe(setMeUpLabel())
  })

  it('is live with no connection read at all, when the row can run', () => {
    // The read is an optimisation, not the rule: the row's own `modelId` answers.
    expect(setMeUpSlotFor({ mode: ROW_WITH_MODEL }).disabled).toBe(false)
  })

  // The one real gate: no resolvable model. The reason is the agent rules' own
  // sentence for that row, compared against its builder so it cannot drift — a
  // reason that reads differently in two tooltips is two reasons.
  it('is inert with the existing refusal string, built by agent-rules itself', () => {
    const slot = setMeUpSlotFor({ mode: ROW_WITHOUT_MODEL, connection: null })

    expect(slot.disabled).toBe(true)
    expect(slot.label).toBe(agentNoModelSentence(ROW_WITHOUT_MODEL))
    // And it is not the live label: the pair moves as one.
    expect(slot.label).not.toBe(setMeUpLabel())
  })

  it('prefers the server’s refusal when the row names a model the app cannot reach', () => {
    const sentence =
      "Agent Chat has no model to run with: the model it names is not in nojae's settings store."
    const slot = setMeUpSlotFor({
      mode: ROW_WITH_MODEL,
      connection: { ...CONNECTION, canRun: false, refusal: sentence },
    })

    expect(slot.disabled).toBe(true)
    expect(slot.label).toBe(sentence)
  })

  // The context the panels build is the gate's own fields plus the agent row, so
  // the panel that draws the button passes nothing and decides nothing.
  it('reads the app’s live state for a panel, and still only the model gates it', () => {
    const facts = {
      agent: ROW_WITH_MODEL,
      connection: null,
      phase: 'idle' as const,
      lotActive: false,
      mcpLocked: false,
      lspLocked: false,
      poolRefusal: null,
    }
    expect(setMeUpSlotFor(wizardGateContext('mcp', facts)).disabled).toBe(false)

    // Every row of the table, planted at once, still answers live.
    const slot = setMeUpSlotFor(
      wizardGateContext('mcp', {
        ...facts,
        phase: 'answering',
        lotActive: true,
        mcpLocked: true,
        lspLocked: true,
        poolRefusal: 'too many workspaces',
        agent: { ...ROW_WITH_MODEL, mcpEnable: false, lspEnable: false },
      }),
    )
    expect(slot.disabled).toBe(false)
    expect(slot.label).toBe(setMeUpLabel())

    // The family names which hub's own fields the gate reads, so an LSP row cannot
    // gate the MCP button.
    const lspOnly = wizardGateContext('lsp', {
      ...facts,
      agent: { ...ROW_WITH_MODEL, mcpEnable: true, lspEnable: false },
      lspLocked: true,
    })
    expect(lspOnly.modeSwitchesHubOff).toBe(true)
    expect(lspOnly.togglesLocked).toBe(true)
    const mcpOnly = wizardGateContext('mcp', {
      ...facts,
      agent: { ...ROW_WITH_MODEL, mcpEnable: true, lspEnable: false },
      lspLocked: true,
    })
    expect(mcpOnly.modeSwitchesHubOff).toBe(false)
    expect(mcpOnly.togglesLocked).toBe(false)
  })
})

// -- the family, the pages, and what page 1 costs ----------------------------

describe('the family comes from the button, and only page 1’s source differs', () => {
  it('opens from each panel on that family', async () => {
    stubWizardRoutes()
    await open('mcp')
    expect(state().family).toBe('mcp')
    expect(candidateSource(state().family)).toBe(SOURCE_CATALOGUE)

    resetWizard()
    seedAgents()
    stubWizardRoutes()
    await open('lsp')
    expect(state().family).toBe('lsp')
    expect(candidateSource(state().family)).toBe(SOURCE_PROPOSAL)
  })

  it('keeps the page order identical for both families', async () => {
    stubWizardRoutes()
    await open('mcp')
    expect(state().page).toBe(PAGE_CHOOSE)

    resetWizard()
    seedAgents()
    stubWizardRoutes()
    await open('lsp')
    expect(state().page).toBe(PAGE_CHOOSE)
    // The order is **data**, so the two families cannot walk different pages.
    expect(PAGES).toEqual([PAGE_CHOOSE, PAGE_PREPARE, PAGE_APPLY])
  })

  it('re-opens on the new family, discarding the unfinished walk', async () => {
    stubWizardRoutes()
    await open('mcp')
    select({ id: 'fetch' })
    expect(state().selected?.id).toBe('fetch')

    stubWizardRoutes()
    await open('lsp')

    expect(state().family).toBe('lsp')
    expect(state().selected).toBeNull()
    expect(state().prepared).toBeNull()
  })

  // Opening the dialog and rendering page 1's MCP list runs **no model**. The
  // catalogue is a committed file; the two posts are not sent.
  it('runs no model for the MCP list: the catalogue is fetched, the posts are not', async () => {
    const calls = stubWizardRoutes()

    await open('mcp')

    expect(calls.some((call) => call.url.includes('/api/wizard/catalogue'))).toBe(true)
    expect(calls.some((call) => call.url.includes('/api/wizard/propose'))).toBe(false)
    expect(calls.some((call) => call.url.includes('/api/wizard/prepare'))).toBe(false)
    expect(state().candidates.map((entry) => entry.id)).toEqual(['fetch', 'context7'])
  })

  // Page 1 shows the list the read answered and nothing else: the reservation is
  // the route's rule, so this store holds no list of ids to filter by.
  it('offers exactly what the catalogue read answered', async () => {
    stubWizardRoutes({
      routes: {
        '/api/wizard/catalogue': () =>
          jsonResponse({
            entries: [
              {
                id: 'only-one',
                identity: { name: 'Only one', description: 'A row', docs: 'https://x.test/a' },
                member: { type: 'local', enable: true, command: ['uvx', 'a'] },
                requirements: { requires: {}, inputs: [] },
              },
            ],
            notes: [],
          }),
      },
    })

    await open('mcp')

    expect(state().candidates.map((entry) => entry.id)).toEqual(['only-one'])
  })

  it('asks the model for the LSP list, and shows the evidence line it answered', async () => {
    const calls = stubWizardRoutes()

    await open('lsp')

    expect(calls.some((call) => call.url.includes('/api/wizard/propose'))).toBe(true)
    expect(state().candidates).toHaveLength(1)
    const proposal = state().candidates[0]
    expect(proposal && 'evidence' in proposal ? proposal.evidence : '').toContain('142 .py files')
  })

  it('names the family a third way nowhere: an unknown one opens nothing', async () => {
    expect(await open('both')).toBe(false)
    expect(state().open).toBe(false)
  })
})

// -- the three failures, the stop, and the untrusted shape -------------------

describe('the sentences the wizard owns', () => {
  it('keeps the three failures pairwise distinct, and none of them the stop', () => {
    const sentences = [
      failureSentence('endpoint'),
      failureSentence('unreadable'),
      failureSentence('nothing'),
      stopSentence('/w/.nojae/mcp-settings.json'),
    ]

    for (let i = 0; i < sentences.length; i += 1) {
      for (let j = i + 1; j < sentences.length; j += 1) {
        expect(sentences[i]).not.toBe(sentences[j])
      }
    }
    // The named constants are what the functions answer, so a re-wording lands
    // in both places and a test cannot pass against a stale copy.
    expect(failureSentence('endpoint')).toBe(failureEndpointSentence())
    expect(failureSentence('unreadable')).toBe(failureUnreadableSentence())
    expect(failureSentence('nothing')).toBe(failureNothingSentence())
  })

  // An unreachable model is a named sentence, distinct from an empty list.
  it('renders an unreachable model as its own sentence, never as an empty list', async () => {
    stubWizardRoutes({
      routes: {
        '/api/wizard/propose': () =>
          jsonResponse({
            outcome: 'failed',
            sentence: 'The model call failed: [Errno 111] Connection refused',
            proposals: [],
            notes: [],
            declarationPath: '/w/.nojae/lsp-settings.json',
          }),
      },
    })

    await open('lsp')

    expect(message().role).toBe('alert')
    expect(message().text).toContain('Connection refused')
    // The empty-list rendering is a different state, and it is not this one.
    expect(message().text).not.toBe(stopSentence())
    expect(state().empty).toBe(false)
  })

  // An empty answer is the stop — one sentence naming the declaration file — and
  // the dialog ends there.
  it('stops on an empty answer with the sentence naming the declaration file', async () => {
    stubWizardRoutes({
      routes: {
        '/api/wizard/propose': () =>
          jsonResponse({
            outcome: 'empty',
            sentence: 'No language server found for this folder.',
            proposals: [],
            notes: [],
            declarationPath: '/w/.nojae/lsp-settings.json',
          }),
      },
    })

    await open('lsp')

    expect(state().empty).toBe(true)
    expect(state().failure).toBeNull()
    expect(message().text).toBe(stopSentence('/w/.nojae/lsp-settings.json'))
    expect(message().text).toContain('/w/.nojae/lsp-settings.json')
  })

  it('carries the server’s own sentence when the step answered with one', () => {
    const carried = 'The model call failed: 401 Unauthorized at https://x.test/v1'

    expect(failureSentence('endpoint', carried)).toBe(carried)
    expect(failureSentence('nothing', carried)).toBe(carried)
  })

  it('leaves one message on the page, and a failure outranks a stop', () => {
    expect(messageLine({})).toEqual({ text: '', role: 'status' })
    expect(messageLine({ empty: true }).role).toBe('status')
    expect(messageLine({ failure: failureEndpointSentence(), empty: true })).toEqual({
      text: failureEndpointSentence(),
      role: 'alert',
    })
  })

  // There is nowhere to type a candidate of your own: `select` refuses anything the
  // list did not offer.
  it('refuses a candidate the list never offered', async () => {
    stubWizardRoutes()
    await open('mcp')

    expect(select({ id: 'made-up' })).toBeNull()
    expect(state().selected).toBeNull()
    // And there is no free-text field anywhere in the walk's state.
    const keys = Object.keys(state())
    expect(keys).not.toContain('candidateText')
    expect(keys).not.toContain('freeText')
    expect(keys).not.toContain('draft')
  })
})

// -- the header line, and no numbers -----------------------------------------

describe('the header line names three names and no number', () => {
  it('names the agent, the server and the model', () => {
    expect(headerLine(CONNECTION)).toBe(
      `${tr('settings.wizard.headerLead')} Chat on Local server — a-model`,
    )
  })

  it('drops a half it cannot name rather than guessing it', () => {
    expect(headerLine({ agent: 'Chat', server: null, model: null })).toBe(
      `${tr('settings.wizard.headerLead')} Chat`,
    )
    expect(headerLine(null)).toBeNull()
    expect(headerLine({ agent: '' })).toBeNull()
  })

  // The header is on screen from the moment the dialog opens, so the connection is
  // read at open — and a read that failed is its own sentence rather than a short
  // header with no explanation.
  it('reads the connection at open, and names a read that failed', async () => {
    stubWizardRoutes({
      routes: { '/api/wizard/connection': () => refusal('agentMode: unknown agent mode') },
    })

    await open('mcp')

    expect(state().connection).toBeNull()
    expect(state().connectionFailure).toBe('agentMode: unknown agent mode')
    // And the walk still proceeds: the connection is not the catalogue's gate.
    expect(state().candidates).toHaveLength(2)
    expect(message()).toEqual({ text: 'agentMode: unknown agent mode', role: 'alert' })
  })

  // Every page's rendered answer set carries no figure. The set is every string
  // these functions can produce for the dialog, gathered across all three pages of
  // a real walk.
  it('carries no digit on any page', async () => {
    stubWizardRoutes()
    await open('mcp')
    select({ id: 'fetch' })

    const answers = () => {
      const held = state()
      return [
        headerLine(held.connection),
        waitingLine({ loading: held.loading, page: held.page, family: held.family }),
        message().text,
        stopSentence(held.declarationPath),
        restartSentence(),
        readinessLine(held.prepared),
        sentinelWarning(held.prepared),
        valueForm(held.prepared),
        duplicateWarning(held.prepared),
        verdictLine(held.prepared),
        ...verdictNotes(held.prepared),
        ...decisionLines(held.prepared),
        ...installLines(held.prepared?.install ?? null).map((row) => row.line),
        copyConfirmation(held.copied),
        copySlot({ snippet: wizardSnippet(held.prepared), copied: held.copied }).label,
        continueSlot({
          loading: held.loading,
          page: held.page,
          hasChoice: !!held.selected,
          hasPrepared: !!held.prepared,
        }).label,
        installSlot(held.prepared?.install ?? null).label,
        missingFileSentence(held.prepared),
      ]
    }

    // Page 1.
    expect(state().page).toBe(PAGE_CHOOSE)
    for (const text of answers()) {
      if (text) expect(String(text)).not.toMatch(/\d/)
    }

    // Page 2.
    await goOn()
    expect(state().page).toBe(PAGE_PREPARE)
    for (const text of answers()) {
      if (text) expect(String(text)).not.toMatch(/\d/)
    }

    // Page 3.
    await goOn()
    expect(state().page).toBe(PAGE_APPLY)
    for (const text of answers()) {
      if (text) expect(String(text)).not.toMatch(/\d/)
    }
  })
})

// -- page 2 and page 3's answers ---------------------------------------------

describe('the prepared answer, as page 2 and page 3 render it', () => {
  it('shows the complete member and the two readiness answers', async () => {
    await walkToApply()

    expect(wizardSnippet(state().prepared)).toBe(PREPARED.snippet)
    expect(readinessLine(state().prepared)).toBe(NOT_INSTALLED)

    resetWizard()
    seedAgents()
    stubWizardRoutes({
      routes: { '/api/wizard/prepare': () => jsonResponse({ ...PREPARED, readiness: READY }) },
    })
    await open('mcp')
    select({ id: 'fetch' })
    await goOn()
    expect(readinessLine(state().prepared)).toBe(READY)
  })

  it('answers null for a readiness the payload did not give', () => {
    expect(readinessLine({ ...PREPARED, readiness: null })).toBeNull()
    expect(readinessLine(null)).toBeNull()
  })

  it('carries the install line, and the platform’s own one wins', () => {
    expect(installLine({ any: 'a line' }, 'posix')).toBe('a line')
    expect(installLine({ any: 'a line', posix: 'the posix one' }, 'posix')).toBe('the posix one')
    expect(installLines({ any: 'a line', windows: 'the windows one' })).toEqual([
      { platform: 'any', line: 'a line' },
      { platform: 'windows', line: 'the windows one' },
    ])
  })

  it('shows the sentinel warning when the payload says a slot carries it', async () => {
    await walkToApply({
      ...PREPARED,
      valueForm: 'sentinel',
      valueWarning:
        'This entry carries __put_your_api_key_here__ in the value slot: it will ' +
        'not authenticate until that slot is replaced with your key.',
    })

    expect(valueForm(state().prepared)).toBe('sentinel')
    expect(sentinelWarning(state().prepared)).toContain('will not authenticate until')
  })

  it('shows the duplicate id as a warning, and still offers the snippet', async () => {
    await walkToApply({ ...PREPARED, duplicate: "'fetch' already declares an entry of that id" })

    expect(duplicateWarning(state().prepared)).toContain('already declares an entry of that id')
    expect(wizardSnippet(state().prepared)).toBe(PREPARED.snippet)
  })

  it('renders the loader’s verdict in the loader’s own words', async () => {
    const verdict = 'lsp-settings.json: entry "broken": "workspaceRoot" must be an absolute path'
    await walkToApply({ ...PREPARED, accepted: false, verdict, offered: false })

    expect(verdictLine(state().prepared)).toBe(verdict)
  })

  // A missing declaration file is a sentence plus a path, and the block is still a
  // member.
  it('prints the path to create when the declaration file does not exist', async () => {
    await walkToApply({
      ...PREPARED,
      declarationExists: false,
      declarationPath: '/w/.nojae/lsp-settings.json',
    })

    const sentence = missingFileSentence(state().prepared)
    expect(sentence).toContain('/w/.nojae/lsp-settings.json')
    expect(sentence).toContain('top level')
    expect(wizardSnippet(state().prepared)).toBe(PREPARED.snippet)

    // And nothing is said about creating a file that is already there.
    expect(missingFileSentence({ ...PREPARED, declarationExists: true })).toBeNull()
  })

  it('points at the panel’s own restart, and never offers one of its own', async () => {
    await walkToApply()

    expect(restartSentence()).toContain('restart button')
    // No restart surface exists in the walk: the sentence is the whole of it.
    const verbs = Object.keys(state())
    expect(verbs).not.toContain('restartMcp')
    expect(verbs).not.toContain('restartLsp')
    expect(verbs).not.toContain('restart')
    expect(verbs).not.toContain('setChatMcp')
    expect(verbs).not.toContain('setChatLsp')
  })
})

// -- the hand-over fills the draft and nothing else --------------------------

describe('the install hand-over', () => {
  it('writes the draft, verbatim, and calls no send, stage or focus verb', async () => {
    await walkToPrepare()

    const spies = {
      send: vi.spyOn(useChatStore.getState(), 'send'),
      stage: vi.spyOn(useComposerStore.getState(), 'addStagedRow'),
      appendDraft: vi.spyOn(useComposerStore.getState(), 'appendDraft'),
      pullBack: vi.spyOn(useComposerStore.getState(), 'pullBackStagedRow'),
      remove: vi.spyOn(useComposerStore.getState(), 'removeStagedRow'),
      clear: vi.spyOn(useComposerStore.getState(), 'clearDraftAndImages'),
    }

    expect(useWizardStore.getState().handOverInstall()).toBe('npm install -g @playwright/mcp')
    expect(useComposerStore.getState().draft).toBe('npm install -g @playwright/mcp')
    // Everything that would turn a hand-over into an execution, spied and unused.
    for (const spy of Object.values(spies)) expect(spy).not.toHaveBeenCalled()
  })

  it('leaves the strip and the transcript alone', async () => {
    useComposerStore.getState().setDraft('something the user typed')
    await walkToPrepare()

    useWizardStore.getState().handOverInstall()

    expect(useComposerStore.getState().draft).toBe('npm install -g @playwright/mcp')
    // Nothing staged, and no message added: the turn is the user's to send.
    expect(useComposerStore.getState().staged).toEqual([])
    expect(useChatStore.getState().messages).toEqual([])
    expect(useChatStore.getState().phase).toBe('idle')
  })

  it('writes nothing for a page that installs nothing', async () => {
    await walkToPrepare({ ...PREPARED, install: {} })
    const before = useComposerStore.getState().draft

    expect(useWizardStore.getState().handOverInstall()).toBeNull()
    expect(useComposerStore.getState().draft).toBe(before)
    expect(installSlot(state().prepared?.install ?? null).disabled).toBe(true)
  })

  it('hands over the platform’s line for the answered page', async () => {
    await walkToPrepare()

    expect(useWizardStore.getState().handOverInstall()).toBe('npm install -g @playwright/mcp')
    expect(useComposerStore.getState().draft).toBe('npm install -g @playwright/mcp')
  })
})

// -- copying ----------------------------------------------------------------

describe('the copy action', () => {
  const DESCRIPTOR = Object.getOwnPropertyDescriptor(globalThis.navigator, 'clipboard')

  afterEach(() => {
    if (DESCRIPTOR) Object.defineProperty(globalThis.navigator, 'clipboard', DESCRIPTOR)
    // `clipboard` is declared read-only, so the way back is to drop the own
    // property rather than delete it.
    else Reflect.deleteProperty(globalThis.navigator, 'clipboard')
  })

  function stubClipboard(impl: () => Promise<void>): ReturnType<typeof vi.fn> {
    const writeText = vi.fn(impl)
    Object.defineProperty(globalThis.navigator, 'clipboard', {
      value: { writeText },
      configurable: true,
    })
    return writeText
  }

  it('copies the member verbatim in one click, and says so', async () => {
    const writeText = stubClipboard(async () => {})
    await walkToApply()

    expect(copySlot({ snippet: wizardSnippet(state().prepared) }).disabled).toBe(false)
    expect(await useWizardStore.getState().copyMember()).toBe(true)

    expect(writeText).toHaveBeenCalledWith(PREPARED.snippet)
    expect(copyConfirmation(state().copied)).toBe('Copied')
  })

  it('reports a refused copy instead of pretending', async () => {
    stubClipboard(() => Promise.reject(new Error('denied')))
    await walkToApply()

    expect(await useWizardStore.getState().copyMember()).toBe(false)
    expect(copyConfirmation(state().copied)).toBe(tr('settings.wizard.copyFailed'))
  })

  it('is inert when there is no member to copy', () => {
    useWizardStore.setState({ prepared: null })
    expect(copySlot({ snippet: wizardSnippet(state().prepared) }).disabled).toBe(true)
  })
})

// -- reset, close, and re-open ----------------------------------------------

describe('no memory: reset leaves nothing behind', () => {
  it('clears the candidate, the prepared answer and the failure', () => {
    useWizardStore.setState({
      candidates: [{ id: 'fetch' } as never],
      selected: { id: 'fetch' } as never,
      prepared: PREPARED,
      failure: failureEndpointSentence(),
      copied: true,
    })

    useWizardStore.getState().reset()

    expect(state().candidates).toEqual([])
    expect(state().selected).toBeNull()
    expect(state().prepared).toBeNull()
    expect(state().failure).toBeNull()
    expect(state().copied).toBeNull()
    expect(wizardSnippet(state().prepared)).toBeNull()
  })

  it('survives an open → close → open with no draft and no cached snippet', async () => {
    stubWizardRoutes()
    await open('mcp')
    select({ id: 'fetch' })
    await goOn()
    await goOn()
    expect(wizardSnippet(state().prepared)).toBe(PREPARED.snippet)
    useComposerStore.getState().setDraft('typed while the dialog was open')

    useWizardStore.getState().closeDialog()
    expect(state().open).toBe(false)
    expect(wizardSnippet(state().prepared)).toBeNull()
    expect(state().prepared).toBeNull()
    expect(state().selected).toBeNull()

    stubWizardRoutes()
    await open('mcp')

    expect(state().page).toBe(PAGE_CHOOSE)
    expect(state().selected).toBeNull()
    expect(state().prepared).toBeNull()
    expect(wizardSnippet(state().prepared)).toBeNull()
  })

  it('keeps the connection across a close, because the gate reads it', async () => {
    stubWizardRoutes()
    await open('mcp')
    expect(state().connection).toEqual(CONNECTION)

    useWizardStore.getState().closeDialog()

    expect(state().connection).toEqual(CONNECTION)
    expect(setMeUpSlotFor({ mode: ROW_WITH_MODEL, connection: state().connection }).disabled).toBe(
      false,
    )
  })
})

// -- one attempt for the posts, retries for the reads ------------------------

describe('the two posts get one attempt; the reads may retry', () => {
  it('issues the propose post exactly once per press, with no retry and no sleep', async () => {
    vi.useFakeTimers()
    let attempts = 0
    const spy = vi.fn(async (url: unknown) => {
      const text = String(url)
      if (text.startsWith('/api/wizard/connection')) return jsonResponse(CONNECTION)
      if (text.startsWith('/api/wizard/propose')) {
        attempts += 1
        throw new TypeError('Error in input stream')
      }
      return jsonResponse({})
    })
    vi.stubGlobal('fetch', spy)

    const walking = open('lsp')
    await vi.advanceTimersByTimeAsync(0)
    await walking

    // One attempt: no backoff timer was ever scheduled, so advancing time finds no
    // second request.
    await vi.advanceTimersByTimeAsync(10_000)
    expect(attempts).toBe(1)
    expect(
      spy.mock.calls.filter((call) => String(call[0]).includes('/api/wizard/propose')),
    ).toHaveLength(1)
    expect(state().failure).toContain('Network unavailable')
  })

  it('issues the prepare post exactly once per press', async () => {
    let attempts = 0
    stubWizardRoutes({
      routes: {
        '/api/wizard/prepare': () => {
          attempts += 1
          return refusal('family: unknown wizard family')
        },
      },
    })
    await open('mcp')
    select({ id: 'fetch' })

    await goOn()

    expect(attempts).toBe(1)
    expect(state().failure).toBe('family: unknown wizard family')
  })

  // A candidate id the app owns is refused by the route, and that sentence is what
  // the page shows: the wizard holds no list of reserved ids of its own, so the
  // refusal it is handed is the whole of its answer. The id in it is the server's
  // own wording, which is why this file spells none of them.
  it('renders a reserved id’s refusal as the page’s own sentence', async () => {
    const sentence =
      'candidate: the id "some-id" belongs to the app — Nojaé defines this connector itself, so choose another id.'
    stubWizardRoutes({
      routes: { '/api/wizard/prepare': () => refusal(sentence) },
    })
    await open('mcp')
    select({ id: 'fetch' })

    await goOn()

    expect(state().failure).toBe(sentence)
    expect(state().prepared).toBeNull()
    expect(message()).toEqual({ text: sentence, role: 'alert' })
  })

  // A second press while the first is still in flight posts nothing: the step
  // already running owns the answer.
  it('posts nothing on a second press while the first is in flight', async () => {
    let attempts = 0
    let release!: () => void
    stubWizardRoutes({
      routes: {
        '/api/wizard/prepare': () => {
          attempts += 1
          return new Promise<Response>((resolve) => {
            release = () => resolve(jsonResponse(PREPARED))
          })
        },
      },
    })
    await open('mcp')
    select({ id: 'fetch' })

    const first = goOn()
    expect(state().loading).toBe(true)
    expect(await goOn()).toBeNull()

    release()
    await first
    expect(attempts).toBe(1)
  })

  it('retries a read that dropped, because a GET costs nothing to absorb', async () => {
    vi.useFakeTimers()
    let catalogueAttempts = 0
    vi.stubGlobal(
      'fetch',
      vi.fn(async (url: unknown) => {
        const text = String(url)
        if (text.startsWith('/api/wizard/connection')) return jsonResponse(CONNECTION)
        if (text.startsWith('/api/wizard/catalogue')) {
          catalogueAttempts += 1
          if (catalogueAttempts === 1) throw new TypeError('Error in input stream')
          return jsonResponse(CATALOGUE)
        }
        return jsonResponse({})
      }),
    )

    const walking = open('mcp')
    await vi.advanceTimersByTimeAsync(2000)
    await walking

    expect(catalogueAttempts).toBe(2)
    expect(state().candidates.map((entry) => entry.id)).toEqual(['fetch', 'context7'])
  })

  it('a failure can be pressed again, and the press is one more attempt', async () => {
    let attempts = 0
    stubWizardRoutes({
      routes: {
        '/api/wizard/propose': () => {
          attempts += 1
          return jsonResponse({
            outcome: 'ok',
            sentence: null,
            proposals: [PROPOSAL],
            notes: [],
            declarationPath: '/w/.nojae/lsp-settings.json',
          })
        },
      },
    })
    await open('lsp')
    expect(attempts).toBe(1)

    useWizardStore.setState({ failure: failureEndpointSentence() })
    await retry()

    expect(attempts).toBe(2)
    expect(state().failure).toBeNull()
    expect(state().candidates).toHaveLength(1)
  })

  it('runs no model at all when a catalogue read fails: the reads are not posts', async () => {
    const calls = stubWizardRoutes({
      routes: {
        '/api/wizard/catalogue': () =>
          jsonResponse({ entries: [], notes: ['catalog-mcp.json is not readable JSON'] }),
      },
    })

    await open('mcp')

    expect(state().candidates).toEqual([])
    expect(message().text).toContain('not readable JSON')
    expect(calls.some((call) => call.url.includes('/api/wizard/propose'))).toBe(false)
    expect(calls.some((call) => call.url.includes('/api/wizard/prepare'))).toBe(false)
  })
})

// -- the shape of the walk ---------------------------------------------------

describe('the walk', () => {
  it('will not go on from page 1 with nothing chosen', async () => {
    stubWizardRoutes()
    await open('mcp')

    expect(await goOn()).toBeNull()
    expect(state().page).toBe(PAGE_CHOOSE)
    expect(state().prepared).toBeNull()
  })

  // A waiting line is a *status line*, never a token stream — one per step, and
  // none of them on screen when nothing is running.
  it('shows one waiting line per step, and none when nothing runs', async () => {
    stubWizardRoutes()
    expect(waitingLine({ loading: false, page: PAGE_CHOOSE, family: 'mcp' })).toBeNull()

    await open('mcp')
    const mcpWaiting = waitingLine({ loading: true, page: PAGE_CHOOSE, family: 'mcp' })
    expect(mcpWaiting).toBeTruthy()

    resetWizard()
    seedAgents()
    stubWizardRoutes()
    await open('lsp')
    const lspWaiting = waitingLine({ loading: true, page: PAGE_CHOOSE, family: 'lsp' })
    expect(lspWaiting).toBeTruthy()
    // The two steps' lines are different sentences, because the steps differ.
    expect(lspWaiting).not.toBe(mcpWaiting)

    const prepareWaiting = waitingLine({ loading: true, page: PAGE_PREPARE, family: 'lsp' })
    expect(prepareWaiting).toBeTruthy()
    expect(prepareWaiting).not.toBe(lspWaiting)

    expect(waitingLine({ loading: false, page: PAGE_PREPARE, family: 'lsp' })).toBeNull()
  })

  it('says why Continue is inert instead of hiding the reason', async () => {
    stubWizardRoutes()
    await open('mcp')

    const noChoice = continueSlot({
      page: state().page,
      hasChoice: !!state().selected,
      hasPrepared: !!state().prepared,
    })
    expect(noChoice.disabled).toBe(true)
    expect(noChoice.label).toContain('candidate')

    select({ id: 'fetch' })
    expect(
      continueSlot({
        page: state().page,
        hasChoice: !!state().selected,
        hasPrepared: !!state().prepared,
      }),
    ).toEqual({ disabled: false, label: 'Continue' })
  })

  it('sends the catalogue entry’s id, and never a member of its own', async () => {
    const calls = stubWizardRoutes()
    await open('mcp')
    select({ id: 'fetch' })

    await goOn()

    const posted = calls.find((call) => call.url.includes('/api/wizard/prepare')) as RecordedCall
    expect(posted.method).toBe('POST')
    expect(posted.body.family).toBe('mcp')
    expect(posted.body.candidate).toEqual({ id: 'fetch' })
    // No member travelled: the route looks the entry up again, so a command line
    // can only ever have come from the catalogue.
    expect(JSON.stringify(posted.body)).not.toContain('uvx')
  })

  it('walks choose → prepare → apply, and page 3 issues no request', async () => {
    const calls = stubWizardRoutes()
    await open('mcp')
    select({ id: 'fetch' })

    await goOn()
    expect(state().page).toBe(PAGE_PREPARE)
    const afterPrepare = calls.length

    await goOn()
    expect(state().page).toBe(PAGE_APPLY)
    expect(calls.length).toBe(afterPrepare)
  })

  it('posts the workspace-scoped steps with this tab’s folder', async () => {
    const calls = stubWizardRoutes()
    useWorkspaceStore.setState({ workspace: '/w/a', booted: true })
    await open('lsp')

    for (const call of calls) {
      if (call.url.includes('/api/wizard/propose')) {
        expect(call.url).toContain('workspace=%2Fw%2Fa')
      }
      // The installation-scoped reads name no folder: the catalogue and the
      // connection are about the install, not about a tab.
      if (call.url.includes('/api/wizard/catalogue')) {
        expect(call.url).not.toContain('workspace=')
      }
      if (call.url.includes('/api/wizard/connection')) {
        expect(call.url).not.toContain('workspace=')
      }
    }

    // The other half of the same rule: moving the tab gives those two reads no new
    // key, so it asks nothing of them.
    const before = calls.filter((call) => call.url.startsWith('/api/wizard/')).length
    useWorkspaceStore.setState({ workspace: '/w/b' })
    invalidateWorkspaceScoped()
    expect(calls.filter((call) => call.url.startsWith('/api/wizard/')).length).toBe(before)
  })

  it('turns a failed proposal into the failure sentence, never the stop', async () => {
    stubWizardRoutes({
      routes: {
        '/api/wizard/propose': () =>
          jsonResponse({ outcome: 'failed', sentence: 'The model call failed: boom' }),
      },
    })

    await open('lsp')

    expect(state().failure).toBe('The model call failed: boom')
    expect(state().empty).toBe(false)
    expect(message().text).toBe('The model call failed: boom')
    expect(message().text).not.toBe(stopSentence(null))
  })

  it('reports a prepare that answered no member as a failure of its own', async () => {
    stubWizardRoutes({
      routes: {
        '/api/wizard/prepare': () => jsonResponse({ ...PREPARED, outcome: 'failed', member: null }),
      },
    })
    await open('mcp')
    select({ id: 'fetch' })

    await goOn()

    expect(state().prepared).toBeNull()
    expect(state().failure).toBe(failureNothingSentence())
    expect(state().empty).toBe(false)
  })
})

// -- the wizard's model calls belong to no conversation ----------------------

// A plausible `usage` on the wizard's own answers. The route never sends one (the
// model step discards the response's usage and asks the server for none), so this
// is the *worst* input: a payload shaped exactly like a chat turn's, handed to the
// client that also owns the session meters. If the wizard's step were folded into
// the session anywhere, it would be here.
const USAGE = { prompt_tokens: 1234, completion_tokens: 567, total_tokens: 1901 }

function routesCarryingUsage(): Record<string, () => Response> {
  return {
    '/api/wizard/propose': () =>
      jsonResponse({
        outcome: 'ok',
        sentence: null,
        proposals: [PROPOSAL],
        notes: [],
        declarationPath: '/w/.nojae/lsp-settings.json',
        usage: USAGE,
      }),
    '/api/wizard/prepare': () => jsonResponse({ ...PREPARED, usage: USAGE }),
  }
}

// A conversation the meters are busy describing: an open turn, a banked span, and
// a finished reply carrying every figure the badges read. Without this the
// "untouched" assertion would be vacuously true of a blank session.
function seedLiveSession(): void {
  queryClient.setQueryData(configQuery().queryKey, {
    models: [{ id: 1, name: 'm', serverId: 1, serverName: 's', contextWindow: 8192 }],
    store: { usable: true, sentence: null },
  })
  const reply = {
    ...emptyAssistant('a1'),
    streaming: false,
    tokens: 100,
    took: 4,
    ttft: 1,
    decode: 3,
    contextTokens: 4000,
  }
  useChatStore.setState({
    phase: 'answering',
    session: { startedAt: 1000, spentMs: 2000, agentMode: 'chat' },
    messages: [reply],
  })
}

// Everything the app bar's clock and two badges answer right now, plus the
// conversation's own carried-over numbers. Read at a fixed instant, so the clock
// cannot move between the two readings for a reason that has nothing to do with
// the wizard.
function sessionReading(now = 9000) {
  const chat = useChatStore.getState()
  const activity = { phase: chat.phase, lotActive: chat.lotActive, session: chat.session }
  return {
    phase: chat.phase,
    startedAt: chat.session.startedAt,
    spentMs: chat.session.spentMs,
    messages: chat.messages.length,
    replyTokens: chat.messages
      .map((message) => (message.role === 'assistant' ? message.tokens : null))
      .join(','),
    source: sessionSource(activity),
    elapsed: sessionElapsedMs(activity, now),
    rate: formatTokenRate(tokenRate({ ...activity, messages: chat.messages })),
    context: contextMeter(chat.messages, 8192).text,
  }
}

describe('the wizard spends no session', () => {
  // Both families, because they cost different numbers of model calls (one for
  // MCP, two for LSP) and share the same rule about all of them.
  const walks = [
    ['MCP', 'mcp', 'fetch'],
    ['LSP', 'lsp', 'fake-langserver'],
  ] as const

  it.each(walks)(
    'leaves the session clock and both badges exactly where they were, over a whole %s walk',
    async (_label, family, candidateId) => {
      seedAgents()
      seedLiveSession()
      stubWizardRoutes({ routes: routesCarryingUsage() })

      const before = sessionReading()
      expect(before.rate).not.toBe('— t/s')
      expect(before.context).not.toBe('— ctx')
      expect(before.elapsed).toBeGreaterThan(0)

      expect(await open(family)).toBe(true)
      select({ id: candidateId })
      await goOn()
      await goOn()

      // The walk really completed, so the reading below is about a wizard that ran
      // and not about a test that did nothing.
      expect(state().page).toBe(PAGE_APPLY)
      expect(state().prepared).toBeTruthy()
      expect(wizardSnippet(state().prepared)).toBeTruthy()

      expect(sessionReading()).toEqual(before)
      // The stronger form of the same claim: the wizard's figures are nowhere in
      // the state the meters read. `prepared` *does* hold the payload verbatim —
      // the store keeps the answer it was given and the rules read named fields from
      // it — so the assertion is about the session, not about the wizard's own
      // cache.
      const sessionState = JSON.stringify({
        session: useChatStore.getState().session,
        messages: useChatStore.getState().messages,
        config: queryClient.getQueryData(configQuery().queryKey),
      })
      expect(sessionState).not.toContain('1901')
      expect(sessionState).not.toContain('1234')
      expect(sessionState).not.toContain('567')
      // And the dialog's header line stays three names and no number.
      expect(headerLine(state().connection)).not.toMatch(/\d/)
    },
  )
})
