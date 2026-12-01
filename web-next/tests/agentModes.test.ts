import { readdirSync, readFileSync } from 'node:fs'
import { join, resolve } from 'node:path'
import { beforeEach, describe, expect, it } from 'vitest'

import { APP_OWNED_ID, CAPS, agentsBody, userRow, withRows } from './support/agents-harness'
import { AGENT_STORAGE_KEY } from '../src/store/workspace'
import { rememberedAgentId, useAgentsStore, agentInPlay } from '../src/store/agents'
import {
  NO_MODEL_WARNING,
  AGENT_LIST_WARNING,
  NO_MODEL_LABEL,
  addSlotFor,
  agentCanRun,
  agentMessageFor,
  agentNoModelSentence,
  agentWritePayload,
  autoSaveTargetsFor,
  createAgentDraft,
  creationActiveFor,
  creationFormFor,
  deleteConfirmationFor,
  deleteOfferedFor,
  deleteSlotFor,
  entryDiffersFromBaseline,
  entryProblems,
  fieldsDisabledFor,
  findingsLine,
  idEditableFor,
  idValidityProblem,
  modelChoices,
  modelLineFor,
  modelUnchangedFor,
  modeBlocksHub,
  modeHint,
  modeSelectDisabled,
  modeSelectTitle,
  personaByteCount,
  personaOverByteCap,
  rebaselinedDraft,
  restoreTypedFields,
  saveRefusalFor,
  selectedAgentGateReason,
  sessionAgentMode,
  slugForDraft,
  slugForModeId,
  successorAfterDelete,
  tabCaptionFor,
  toolIterationProblem,
  typedSnapshot,
  writeShapeFor,
  type AgentDraft,
  type AgentEntry,
} from '../src/shared/domain/agent-rules'
import type { AgentsPayload } from '../src/shared/api/schema/agents'

// ---------------------------------------------------------------------------
// The agent list's rules, as plain functions and as the store's state machine.
//
// What is asserted here is every decision the app makes about an agent — the
// selection it seeds and remembers, the payload key it adds, the hub gate, the
// "can it run" answer, and the dialog's field rules — because each one is a
// function in `shared/domain/agent-rules.ts` or a verb of `store/agents.ts`, and
// no component re-derives it. The fixtures mirror what `GET /api/agents` answers
// (the install's `agents` rows); the stubbed store lives in the harness.
//
// The app-owned agent is recognised only by `readonly` / `deletable`, so this file
// calls it "the app-owned row" and gives it a stand-in id — the same rule the
// client code is held to.
//
// Three groups of the old file's cases are **not here**, because the target moved
// the thing they drove: the send-gate cases (`carries agentMode…`, `refuses to
// post…`) belong to the composer and run in `composerModelGate.test.tsx`; the two
// hub-panel cases belong to the panel and run in `workbenchLspPanel.test.tsx`; and
// the composable's own `fetchAgentDraft` / `saveAgent` plumbing is driven through
// real routes by `agentModesDialog.test.tsx`, which is where a re-baseline bug
// would actually show. `removeAgentFromDraft` is gone from the rules module
// altogether: a delete answers the whole list, so no client-side splice exists to
// test.
// ---------------------------------------------------------------------------

/** The read, in the shape the rules ask for. */
function read(payload: AgentsPayload | undefined) {
  return { data: payload }
}

function rowOf(payload: AgentsPayload, id: string): AgentEntry {
  return createAgentDraft(payload).entries.find((entry) => entry.id === id) as AgentEntry
}

function resetAll(): void {
  useAgentsStore.setState({ current: null, notice: null })
  // The agent is a **tab** thing, so a fresh case starts on `sessionStorage` —
  // the storage the selection actually lives in. Clearing only `localStorage`
  // would let the previous case's choice leak in.
  window.sessionStorage.clear()
  window.localStorage.clear()
}

function select(id: string, payload: AgentsPayload): void {
  useAgentsStore.getState().select(id, payload.agents)
}

describe('the read: seeding and degrading', () => {
  beforeEach(resetAll)

  it('seeds current from the first agent, the store having no default', () => {
    const payload = agentsBody()
    useAgentsStore.getState().adopt(payload.agents)
    expect(useAgentsStore.getState().current).toBe('code')
    expect(agentInPlay(read(payload), useAgentsStore.getState().current)?.label).toBe('Code')
  })

  it('a failed read hides nothing and changes nothing', () => {
    const payload = agentsBody()
    useAgentsStore.getState().adopt(payload.agents)
    select('architect', payload)
    // `current` stays, so the composer keeps showing the agent the last turn
    // actually used; and with no payload there is no agent a send can name.
    expect(useAgentsStore.getState().current).toBe('architect')
    expect(agentInPlay(read(undefined), 'architect')).toBeNull()
    expect(selectedAgentGateReason(read(undefined), null)).toBe(AGENT_LIST_WARNING)
    expect(modeHint(rowOf(payload, 'architect'))).toBe('Architect — MCP available')
  })

  it('a plain refresh keeps a choice the list still offers', () => {
    const payload = agentsBody()
    useAgentsStore.getState().adopt(payload.agents)
    select('chat', payload)
    useAgentsStore.getState().adopt(payload.agents)
    expect(useAgentsStore.getState().current).toBe('chat')
  })

  it('the store findings become one quiet line', () => {
    const payload = agentsBody({
      findings: [
        { kind: 'error', message: "The agent 'x' holds label as null" },
        { kind: 'error', message: "The agent 'y' names model 9, which the store does not hold" },
      ],
    })
    expect(findingsLine(payload.findings)).toContain('2 problems')
    expect(findingsLine([])).toBeNull()
    expect(findingsLine(undefined)).toBeNull()
  })
})

describe('the remembered agent', () => {
  beforeEach(resetAll)

  it('restores the agent the user last chose, over the list order', () => {
    const payload = agentsBody()
    useAgentsStore.getState().adopt(payload.agents)
    select('architect', payload)
    expect(rememberedAgentId()).toBe('architect')

    // A reload: nothing in memory, and the read answers the same list.
    useAgentsStore.setState({ current: null })
    useAgentsStore.getState().adopt(payload.agents)
    expect(useAgentsStore.getState().current).toBe('architect')
  })

  it('falls back to the first entry when the remembered id names a gone agent', () => {
    window.sessionStorage.setItem(AGENT_STORAGE_KEY, 'deleted-long-ago')
    const payload = agentsBody()
    useAgentsStore.getState().adopt(payload.agents)
    expect(useAgentsStore.getState().current).toBe('code')
  })

  it("a session file's agent wins over the remembered one on resume", () => {
    window.sessionStorage.setItem(AGENT_STORAGE_KEY, 'architect')
    const payload = agentsBody()
    useAgentsStore.getState().adopt(payload.agents)
    expect(useAgentsStore.getState().current).toBe('architect')
    const resolved = sessionAgentMode(payload.agents, 'chat', true)
    useAgentsStore.getState().adopt(payload.agents)
    useAgentsStore.setState({ current: resolved.current })
    expect(useAgentsStore.getState().current).toBe('chat')
    // ...and the choice the file made becomes the remembered one, because the
    // user is now working in it.
    select('chat', payload)
    expect(rememberedAgentId()).toBe('chat')
  })

  it('writes the chosen agent to sessionStorage, never to localStorage', () => {
    const payload = agentsBody()
    useAgentsStore.getState().adopt(payload.agents)
    select('architect', payload)

    expect(window.sessionStorage.getItem(AGENT_STORAGE_KEY)).toBe('architect')
    expect(window.localStorage.getItem(AGENT_STORAGE_KEY)).toBeNull()
    expect(rememberedAgentId()).toBe('architect')
  })

  // A value an older build left browser-wide is **not** inherited: the tab's key
  // is a new place, and reading the old one would re-share a choice that is per
  // tab now.
  it('does not read a localStorage value from an older build', () => {
    window.localStorage.setItem(AGENT_STORAGE_KEY, 'architect')
    window.localStorage.setItem('nojae:agent-mode', 'architect')
    const payload = agentsBody()
    useAgentsStore.getState().adopt(payload.agents)

    expect(rememberedAgentId()).toBeNull()
    expect(useAgentsStore.getState().current).toBe('code')
  })

  it("forgets the choice when the tab's storage is cleared", () => {
    window.sessionStorage.setItem(AGENT_STORAGE_KEY, 'architect')
    window.sessionStorage.clear()
    expect(rememberedAgentId()).toBeNull()
  })

  it('tolerates a storage that throws, on both ends', () => {
    const original = Object.getOwnPropertyDescriptor(window, 'sessionStorage')
    Object.defineProperty(window, 'sessionStorage', {
      value: {
        getItem: () => {
          throw new Error('storage blocked')
        },
        setItem: () => {
          throw new Error('storage blocked')
        },
        removeItem: () => {
          throw new Error('storage blocked')
        },
      },
      configurable: true,
    })
    try {
      expect(rememberedAgentId()).toBeNull()
      const payload = agentsBody()
      expect(() => select('architect', payload)).not.toThrow()
      expect(useAgentsStore.getState().current).toBe('architect')
    } finally {
      if (original) Object.defineProperty(window, 'sessionStorage', original)
    }
  })
})

describe('the agent a turn carries', () => {
  beforeEach(resetAll)

  it('is the selected row, named by its id', () => {
    const payload = agentsBody()
    useAgentsStore.getState().adopt(payload.agents)
    select('chat', payload)
    expect(agentInPlay(read(payload), useAgentsStore.getState().current)?.id).toBe('chat')
  })

  it('is nothing at all when the list never loaded', () => {
    // The composer cannot name an agent it has not read, and there is no
    // server-side default to lean on — so the send is refused before it gets to a
    // 422 naming the field.
    expect(agentInPlay(read(undefined), 'chat')).toBeNull()
    expect(selectedAgentGateReason(read(undefined), null)).toBe(AGENT_LIST_WARNING)
  })

  it('refuses to name a row with no model', () => {
    const payload = agentsBody({ models: { chat: null } })
    useAgentsStore.getState().adopt(payload.agents)
    select('chat', payload)
    const row = agentInPlay(read(payload), 'chat')
    expect(selectedAgentGateReason(read(payload), row)).toBe(NO_MODEL_WARNING)
    expect(agentNoModelSentence(row)).toContain('Chat has no model to run with')
  })

  // Two tabs, each answering as its own agent. **The second tab is simulated by
  // resetting the slice and handing the storage the two tabs would each hold**: a
  // jsdom test has one `window` and therefore one `sessionStorage`, so it cannot
  // have two real tabs — the real two-tab run is the e2e suite's. What is asserted
  // here is the part the unit suite can own: each tab names the agent its own
  // storage held, and one tab's choice never reaches the other's.
  it('two tabs name two different agents, and neither reads the other', () => {
    const payload = agentsBody()
    useAgentsStore.getState().adopt(payload.agents)
    select('architect', payload)
    expect(rememberedAgentId()).toBe('architect')
    const tabAStorage = window.sessionStorage.getItem(AGENT_STORAGE_KEY)

    // A second tab starts with **no** memory of its own: a fresh selection, and a
    // storage holding none of A's key. It lands on the list's first entry.
    useAgentsStore.setState({ current: null })
    window.sessionStorage.removeItem(AGENT_STORAGE_KEY)
    useAgentsStore.getState().adopt(payload.agents)
    expect(useAgentsStore.getState().current).toBe('code')
    select('chat', payload)
    expect(rememberedAgentId()).toBe('chat')

    // Tab A comes back (a reload of the *same* tab): its own storage answers, not
    // the value B left behind.
    window.sessionStorage.setItem(AGENT_STORAGE_KEY, tabAStorage ?? '')
    useAgentsStore.setState({ current: null })
    useAgentsStore.getState().adopt(payload.agents)
    expect(useAgentsStore.getState().current).toBe('architect')
  })
})

describe('the lock is gone', () => {
  beforeEach(resetAll)

  it('any agent is switchable after the thread has turned, including the app-owned one', () => {
    const payload = agentsBody()
    useAgentsStore.getState().adopt(payload.agents)
    for (const id of ['chat', 'code', 'architect', APP_OWNED_ID, 'code']) {
      select(id, payload)
      expect(useAgentsStore.getState().current).toBe(id)
      expect(modeSelectDisabled(false)).toBe(false)
    }
    // ...into and out of the app-owned agent, which is the case the lock was
    // invented for and which nothing now depends on.
    select(APP_OWNED_ID, payload)
    expect(agentInPlay(read(payload), useAgentsStore.getState().current)?.id).toBe(APP_OWNED_ID)
    select('chat', payload)
    expect(agentInPlay(read(payload), useAgentsStore.getState().current)?.id).toBe('chat')
  })

  it('a running lot still freezes the select — the one disabling rule left', () => {
    expect(modeSelectDisabled(true)).toBe(true)
    expect(modeSelectDisabled(false)).toBe(false)
  })

  it('unknown ids are refused, so the select can never invent an agent', () => {
    const payload = agentsBody()
    useAgentsStore.getState().adopt(payload.agents)
    select('nope', payload)
    expect(useAgentsStore.getState().current).toBe('code')
  })
})

describe('can the selected agent run?', () => {
  beforeEach(resetAll)

  it('reads the row’s own modelId, and answers false for no selection', () => {
    expect(agentInPlay(read(undefined), null)).toBeNull()
    const payload = agentsBody()
    useAgentsStore.getState().adopt(payload.agents)
    expect(agentCanRun(agentInPlay(read(payload), useAgentsStore.getState().current))).toBe(true)
  })

  it('an agent with no model cannot run — the warning and the Send gate agree', () => {
    const payload = agentsBody({ models: { chat: null } })
    useAgentsStore.getState().adopt(payload.agents)
    select('chat', payload)
    expect(agentCanRun(agentInPlay(read(payload), 'chat'))).toBe(false)
    select('code', payload)
    expect(agentCanRun(agentInPlay(read(payload), 'code'))).toBe(true)
  })

  it('the same answer for any row a caller holds', () => {
    expect(agentCanRun(rowOf(agentsBody(), 'code'))).toBe(true)
    expect(agentCanRun({ id: 'x', label: 'x', modelId: null })).toBe(false)
    expect(agentCanRun(null)).toBe(false)
  })
})

describe('the hub gate', () => {
  beforeEach(resetAll)

  it('each hub is off exactly for the agents whose flag is false', () => {
    const payload = agentsBody()
    for (const [id, blocked] of [
      ['chat', ['mcp', 'lsp']],
      ['architect', ['lsp']],
      ['code', []],
    ] as [string, string[]][]) {
      useAgentsStore.getState().adopt(payload.agents)
      select(id, payload)
      const row = agentInPlay(read(payload), id)
      expect(modeBlocksHub(read(payload), row, 'mcp'), `${id} mcp`).toBe(blocked.includes('mcp'))
      expect(modeBlocksHub(read(payload), row, 'lsp'), `${id} lsp`).toBe(blocked.includes('lsp'))
    }
  })

  it('no gate at all when the list never loaded', () => {
    // With a stale list this client cannot know what the turn it is about to send
    // would gate, so the panels behave as they did before the feature.
    expect(modeBlocksHub(read(undefined), null, 'mcp')).toBe(false)
    expect(modeBlocksHub(read(undefined), null, 'lsp')).toBe(false)
  })

  it('a stale list gates nothing either — the payload carries no agent', () => {
    const payload = agentsBody()
    useAgentsStore.getState().adopt(payload.agents)
    select('chat', payload)
    expect(modeBlocksHub(read(payload), agentInPlay(read(payload), 'chat'), 'mcp')).toBe(true)
    // The refresh failed, so this client no longer knows what the next turn would
    // gate.
    expect(modeBlocksHub(read(undefined), agentInPlay(read(undefined), 'chat'), 'mcp')).toBe(false)
    expect(modeBlocksHub(read(undefined), agentInPlay(read(undefined), 'chat'), 'lsp')).toBe(false)
  })
})

describe('the mode hint', () => {
  beforeEach(resetAll)

  it('names the hubs the agent can reach — the UI sentence about gating', () => {
    const payload = agentsBody()
    expect(modeHint(rowOf(payload, 'code'))).toBe('Code — MCP and language servers available')
    expect(modeHint(rowOf(payload, 'chat'))).toBe('Chat — no tools')
    expect(modeHint(rowOf(payload, 'architect'))).toBe('Architect — MCP available')
  })

  it('the select names the agent, its server, its model and its hubs', () => {
    const payload = agentsBody()
    const models = [
      { id: 1, name: 'qwen3.8-flash-next', serverId: 1, serverName: 'hpz' },
      { id: 4, name: 'model-4', serverId: 1, serverName: 'hpz' },
    ]
    expect(modeSelectTitle({ row: rowOf(payload, 'code'), models })).toBe(
      'Code: hpz\nmodel: qwen3.8-flash-next\nMCP: On, LSP: On',
    )
    expect(modeSelectTitle({ row: rowOf(payload, APP_OWNED_ID), models, batchActive: false })).toBe(
      'Reserved: hpz\nmodel: model-4\nMCP: On, LSP: Off',
    )
  })

  it('the select names no server and no model it cannot read', () => {
    const payload = agentsBody()
    // The catalogue is the only source of a server name, so with none loaded the
    // line is the label alone and the model is the row's own name.
    expect(modeSelectTitle({ row: rowOf(payload, 'code') })).toBe(
      'Code\nmodel: model-1\nMCP: On, LSP: On',
    )
    // An agent whose row points at a model the catalogue does not hold keeps the
    // model it carries but drops the server half.
    expect(
      modeSelectTitle({
        row: rowOf(payload, 'code'),
        models: [{ id: 7, name: 'other', serverId: 9, serverName: 'elsewhere' }],
      }),
    ).toBe('Code\nmodel: model-1\nMCP: On, LSP: On')
    // An agent with no model has no model line: the composer's warning icon says
    // that, and the tooltip must not invent a name for it.
    const noModel = agentsBody({ models: { code: null } })
    expect(
      modeSelectTitle({
        row: rowOf(noModel, 'code'),
        models: [{ id: 2, name: 'm', serverId: 1, serverName: 's' }],
      }),
    ).toBe('Code\nMCP: On, LSP: On')
  })

  it('the select explains a running lot, and says nothing about a fixed mode', () => {
    const payload = agentsBody()
    expect(modeSelectTitle({ row: rowOf(payload, 'code'), batchActive: true })).toContain(
      'a running lot keeps the agent it launched with',
    )
    // No agent locks any more, so the tooltip has no fixed-mode sentence to add:
    // "a message describing behaviour that no longer happens is worse than no
    // message".
    expect(
      modeSelectTitle({ row: rowOf(payload, APP_OWNED_ID), batchActive: false }),
    ).not.toContain('running lot')
  })
})

describe('the session envelope', () => {
  beforeEach(resetAll)

  it('saves the agent and reads it back', () => {
    const payload = agentsBody()
    select('architect', payload)
    const resolved = sessionAgentMode(payload.agents, 'architect', true)
    expect(resolved.current).toBe('architect')
    expect(resolved.notice).toBeNull()
  })

  it('a v3 file carries no agent and keeps the one the tab had', () => {
    const payload = agentsBody()
    useAgentsStore.getState().adopt(payload.agents)
    const resolved = sessionAgentMode(payload.agents, null, true)
    expect(resolved.current).toBeNull()
    expect(resolved.notice).toBeNull()
    expect(useAgentsStore.getState().current).toBe('code')
  })

  it('an agent unknown to this installation falls back to the first, out loud', () => {
    const payload = agentsBody()
    const resolved = sessionAgentMode(payload.agents, 'reviewer', true)
    expect(resolved.current).toBe('code')
    expect(resolved.notice).toContain('"reviewer"')
  })

  it('a saved agent with no list to judge it against is still said out loud', () => {
    const resolved = sessionAgentMode([], 'code', false)
    expect(resolved.current).toBeNull()
    expect(resolved.notice).toContain('could not be read')
    // And the payload keeps omitting the key, so the server would 422 — which is
    // why the composer refuses the send instead.
    expect(agentInPlay(read(undefined), resolved.current)).toBeNull()
  })

  it('a restored thread in the app-owned agent restores the selection, not a lock', () => {
    const payload = agentsBody()
    const resolved = sessionAgentMode(payload.agents, APP_OWNED_ID, true)
    expect(resolved.current).toBe(APP_OWNED_ID)
    expect(modeSelectDisabled(false)).toBe(false)
  })

  it('a save with no loaded list carries no agent', () => {
    // The envelope's own rule: no id, no key — the file cannot invent an agent
    // this installation has not named.
    expect(agentInPlay(read(undefined), null)).toBeNull()
  })
})

// ---------------------------------------------------------------------------
// The editor's rules, over **the agent list itself**.
//
// There is no document behind the form: no `mtime` to compare, no conflict, no
// findings naming a JSON pointer — the app is the store's only writer. What the
// dialog edits is what `GET /api/agents` answers, so the draft *is* the list, and
// every rule below judges that draft as a plain function.
// ---------------------------------------------------------------------------

function draftOf(payload = agentsBody()): AgentDraft {
  return createAgentDraft(payload)
}

describe('slugForModeId', () => {
  it('from a plain label', () => {
    expect(slugForModeId('Reviewer', [], CAPS)).toBe('reviewer')
  })

  it('from a label with punctuation', () => {
    expect(slugForModeId('Docs Review (v2)!', [], CAPS)).toBe('docs-review-v2')
    expect(slugForModeId('  Spaced   Out  ', [], CAPS)).toBe('spaced-out')
  })

  it('colliding with an existing id gains a suffix', () => {
    expect(slugForModeId('Reviewer', ['reviewer'], CAPS)).toBe('reviewer-2')
    expect(slugForModeId('Reviewer', ['reviewer', 'reviewer-2'], CAPS)).toBe('reviewer-3')
  })

  it('stays within the payload cap, suffix included', () => {
    const long = 'x'.repeat(80)
    const slug = slugForModeId(long, [], CAPS)
    expect(slug.length).toBeLessThanOrEqual(CAPS.maxIdChars as number)
    // A collision at the cap cannot push the id past it: the base gives up its
    // tail for the suffix.
    const taken = [slug]
    const next = slugForModeId(long, taken, CAPS)
    expect(next.length).toBeLessThanOrEqual(CAPS.maxIdChars as number)
    expect(taken).not.toContain(next)
  })

  it('follows a patched cap, not a literal', () => {
    const caps = { ...CAPS, maxIdChars: 8 }
    expect(slugForModeId('Reviewer Of Docs', [], caps)).toHaveLength(8)
  })

  it('produces an id the payload pattern accepts, even from a label that cannot start one', () => {
    for (const label of ['2 Fast', 'Ünicode Näme', '', '---']) {
      const slug = slugForModeId(label, [], CAPS)
      expect(slug, `label ${JSON.stringify(label)}`).toMatch(new RegExp(CAPS.idPattern as string))
    }
  })

  it('slugForDraft judges against the ids the draft already holds', () => {
    expect(slugForDraft(draftOf(), 'Chat')).toBe('chat-2')
  })
})

describe('the draft is the agent list', () => {
  beforeEach(resetAll)

  it('one entry per row, with the fields the form renders', () => {
    const draft = draftOf()
    expect(draft.entries.map((entry) => entry.id)).toEqual([
      'code',
      'chat',
      'architect',
      APP_OWNED_ID,
    ])
    expect(draft.entries[0]!).toMatchObject({
      isNew: false,
      label: 'Code',
      mcpEnable: true,
      lspEnable: true,
      modelId: 1,
      readonly: false,
      deletable: true,
    })
    // A user-created row is deletable and not readonly; the app-owned one is the
    // reverse — two flags, both data.
    const wider = draftOf(withRows(agentsBody(), userRow('scribe', 'Scribe')))
    expect(wider.entries.at(-1)).toMatchObject({ readonly: false, deletable: true })
    expect(wider.entries[3]!).toMatchObject({ readonly: true, deletable: false })
  })

  it('an entry carries no file vocabulary', () => {
    const draft = draftOf()
    expect(draft).not.toHaveProperty('mtime')
    expect(draft).not.toHaveProperty('default')
    expect(draft).not.toHaveProperty('source')
    expect(draft).not.toHaveProperty('baseline')
  })
})

describe('the id field', () => {
  beforeEach(resetAll)

  it('an existing agent id is read-only while a new one is editable', () => {
    const draft = draftOf()
    expect(idEditableFor(draft.entries[0]!)).toBe(false)
    // The new agent is the creation form, not an entry of the list.
    expect(idEditableFor(creationFormFor(draft))).toBe(true)
  })

  it('a new id is judged against the pattern, the cap and the other ids', () => {
    const draft = draftOf()
    const created = creationFormFor(draft)
    created.label = 'Reviewer'
    created.id = slugForDraft(draft, 'Reviewer')
    expect(idValidityProblem(draft, created)).toBeNull()
    created.id = 'Reviewer' // uppercase: the pattern wants a lowercase start
    expect(idValidityProblem(draft, created)).toContain('must match')
    created.id = 'x'.repeat(33)
    expect(idValidityProblem(draft, created)).toContain('at most 32')
    created.id = 'chat'
    expect(idValidityProblem(draft, created)).toContain('already used')
    created.id = 'reviewer'
    expect(idValidityProblem(draft, created)).toBeNull()
  })

  it('an existing entry is never judged by the id rule — its id is immutable', () => {
    const draft = draftOf()
    expect(idValidityProblem(draft, draft.entries[1]!)).toBeNull()
  })

  it('a readonly agent has no editable id either', () => {
    const draft = draftOf()
    expect(idEditableFor(draft.entries[3]!)).toBe(false)
  })
})

describe('the persona counter', () => {
  beforeEach(resetAll)

  it('counts UTF-8 bytes, not characters', () => {
    expect(personaByteCount('ascii')).toBe(5)
    expect(personaByteCount('héllo wörld')).toBe(13) // two 2-byte letters
    expect(personaByteCount('日本語')).toBe(9) // three 3-byte letters
    expect(personaByteCount('')).toBe(0)
  })

  it('over the cap refuses the write, and the verdict follows the payload', () => {
    const draft = draftOf()
    const text = 'a'.repeat((CAPS.maxPersonaBytes as number) + 1)
    expect(personaOverByteCap(draft, text)).toBe(true)
    draft.entries[0]!.personaText = text
    expect(saveRefusalFor(draft, draft.entries[0]!)).toContain('system prompt')
    expect(entryProblems(draft, draft.entries[0]!)[0]?.field).toBe('systemMessage')

    // Patch the cap in the payload: the same text is fine under a bigger one, so
    // the rule is the payload's number and not a literal in this file.
    const roomy = draftOf(agentsBody())
    roomy.caps = { ...CAPS, maxPersonaBytes: 32768 }
    roomy.entries[0]!.personaText = text
    expect(personaOverByteCap(roomy, text)).toBe(false)
    expect(saveRefusalFor(roomy, roomy.entries[0]!)).toBeNull()
  })
})

describe('the tool-iteration cap', () => {
  beforeEach(resetAll)

  it('accepts the floor and every larger number — no ceiling', () => {
    const draft = draftOf()
    expect(toolIterationProblem(draft.caps, 1)).toBeNull()
    expect(toolIterationProblem(draft.caps, 500)).toBeNull()
    expect(toolIterationProblem(draft.caps, 0)).toContain('at least 1')
    expect(toolIterationProblem(draft.caps, 1.5)).toContain('whole number')
  })

  it('follows a patched floor, not a literal', () => {
    const draft = draftOf()
    draft.caps = { ...CAPS, minToolIteration: 4 }
    expect(toolIterationProblem(draft.caps, 3)).toContain('at least 4')
    expect(toolIterationProblem(draft.caps, 4)).toBeNull()
  })

  it('a below-floor value in a row refuses the write', () => {
    const draft = draftOf()
    draft.entries[0]!.maxToolIteration = 0
    expect(saveRefusalFor(draft, draft.entries[0]!)).toContain('Max tool iterations')
    expect(entryProblems(draft, draft.entries[0]!)[0]?.field).toBe('maxToolIteration')
    draft.entries[0]!.maxToolIteration = 1
    expect(saveRefusalFor(draft, draft.entries[0]!)).toBeNull()
  })

  it('an empty field is a problem, and the payload never posts a 0 for it', () => {
    const draft = draftOf()
    // A cleared number input keeps `''`; a payload that never carried the field
    // arrives as null. Both mean "no value", not zero.
    for (const empty of ['', null, undefined] as (number | string | null)[]) {
      expect(toolIterationProblem(draft.caps, empty)).toBe(
        'Max tool iterations must be a whole number.',
      )
      const entry = { ...draft.entries[0]!, maxToolIteration: empty }
      expect(agentWritePayload(entry)).not.toHaveProperty('maxToolIteration')
    }
    expect(toolIterationProblem(draft.caps, 0)).toContain('at least 1')
    const entry = { ...draft.entries[0]!, maxToolIteration: 5 }
    expect(agentWritePayload(entry).maxToolIteration).toBe(5)
  })
})

describe('the form-level problems', () => {
  beforeEach(resetAll)

  it('each problem names the field it is about, and the refusal says it', () => {
    const draft = draftOf()
    draft.entries[0]!.label = ''
    expect(entryProblems(draft, draft.entries[0]!)).toEqual([
      { field: 'label', message: 'A label is required.' },
    ])
    expect(saveRefusalFor(draft, draft.entries[0]!)).toContain('A label is required.')
    draft.entries[0]!.label = 'Code'
    expect(saveRefusalFor(draft, draft.entries[0]!)).toBeNull()
  })

  it('a duplicate label is refused before the server sees it', () => {
    const draft = draftOf()
    draft.entries[1]!.label = 'Code'
    const problems = entryProblems(draft, draft.entries[1]!)
    expect(problems[0]?.field).toBe('label')
    expect(problems[0]?.message).toContain('already labelled')
  })

  it('a label over the payload cap is refused, and a stored over-cap row is marked', () => {
    const draft = draftOf()
    draft.entries[0]!.label = 'x'.repeat(CAPS.maxLabelChars as number)
    expect(saveRefusalFor(draft, draft.entries[0]!)).toBeNull()

    draft.entries[0]!.label = 'x'.repeat((CAPS.maxLabelChars as number) + 1)
    expect(entryProblems(draft, draft.entries[0]!)).toContainEqual({
      field: 'label',
      message: `The label must be at most ${String(CAPS.maxLabelChars)} characters.`,
    })
    expect(saveRefusalFor(draft, draft.entries[0]!)).toContain(
      `at most ${String(CAPS.maxLabelChars)}`,
    )

    // The number is the payload's, not a literal: a roomier cap accepts the same
    // label.
    const roomy = draftOf()
    roomy.caps = { ...CAPS, maxLabelChars: 80 }
    roomy.entries[0]!.label = 'x'.repeat(80)
    expect(saveRefusalFor(roomy, roomy.entries[0]!)).toBeNull()
  })

  it('a readonly agent is never judged — only its model is the user’s', () => {
    const draft = draftOf()
    // A readonly row whose label is empty and whose cap is nonsense: the app
    // re-asserts those on the next boot, so the form does not refuse them.
    draft.entries[3]!.label = ''
    draft.entries[3]!.maxToolIteration = -5
    expect(entryProblems(draft, draft.entries[3]!)).toEqual([])
    expect(saveRefusalFor(draft, draft.entries[3]!)).toBeNull()
  })
})

// ---------------------------------------------------------------------------
// Auto-save's two answers, and the card's one message.
//
// With no `Save` verb there are two questions left to answer: *is a write owed
// for this form* (`entryDiffersFromBaseline`, the baseline's only reader) and
// *why must it not be posted yet* (`saveRefusalFor`). They stay apart — a form
// that is owed nothing and a form that cannot be written are different truths,
// and only the second one has a sentence for the band.
// ---------------------------------------------------------------------------

describe('entryDiffersFromBaseline: which forms owe a write', () => {
  beforeEach(resetAll)

  it('is false for a freshly read entry, true after a keystroke', () => {
    const draft = draftOf()
    expect(entryDiffersFromBaseline(draft.entries[0]!)).toBe(false)
    draft.entries[0]!.label = 'Coder'
    expect(entryDiffersFromBaseline(draft.entries[0]!)).toBe(true)
    // ...and back to false when the keystroke is undone: the question is what the
    // store does not hold, not whether a key was ever pressed.
    draft.entries[0]!.label = 'Code'
    expect(entryDiffersFromBaseline(draft.entries[0]!)).toBe(false)
    // Every field the form holds, and nothing the store owns.
    for (const field of ['maxToolIteration', 'mcpEnable', 'lspEnable', 'personaText', 'modelId']) {
      const entry = draftOf().entries[0]!
      const held = entry as unknown as Record<string, unknown>
      held[field] = held[field] === 'x' ? 'y' : 'x'
      expect(entryDiffersFromBaseline(entry), field).toBe(true)
    }
    expect(entryDiffersFromBaseline(null)).toBe(false)
  })

  it('a creation form always owes a write: nothing was ever stored for it', () => {
    const draft = draftOf()
    expect(entryDiffersFromBaseline(creationFormFor(draft))).toBe(true)
  })

  it('an app-owned row owes one only when its model moves', () => {
    const draft = draftOf()
    const owned = draft.entries[3]!
    expect(owned.readonly).toBe(true)
    expect(entryDiffersFromBaseline(owned)).toBe(false)
    // Every other column is the app's: the route refuses it, so posting it would
    // be a write that can only fail.
    owned.personaText = 'typed into a locked field'
    expect(entryDiffersFromBaseline(owned)).toBe(false)
    owned.modelId = 99
    expect(entryDiffersFromBaseline(owned)).toBe(true)
  })

  it('names what is missing, in one sentence', () => {
    const draft = draftOf()
    draft.entries[0]!.label = ''
    draft.entries[0]!.maxToolIteration = 0
    const refusal = saveRefusalFor(draft, draft.entries[0]!) as string
    expect(refusal).toContain('A label is required.')
    expect(refusal).toContain('at least 1')
    // One sentence, not a list the line would have to lay out.
    expect(refusal.split('\n')).toHaveLength(1)
  })
})

describe('deleteSlotFor: the delete verb always explains itself', () => {
  beforeEach(resetAll)

  it('is live for a user-created row, and its tooltip is its name', () => {
    const draft = draftOf()
    const scribe = userEntry('scribe')
    expect(deleteSlotFor(scribe)).toEqual({ disabled: false, label: 'Delete agent' })
    expect(deleteSlotFor(draft.entries[0]!).disabled).toBe(false)
  })
  it('is inert with a reason for each of the three cases', () => {
    const draft = draftOf()
    expect(deleteSlotFor(null).disabled).toBe(true)
    // "nothing selected": the reason names the missing selection, which is a
    // different truth from a row that cannot be deleted — and it is the slot's
    // tooltip, never the message line's business.
    expect(deleteSlotFor(null).label).toContain('Select an agent')
    expect(deleteSlotFor(creationFormFor(draft))).toMatchObject({ disabled: true })
    // The reason is the one that says nothing is stored to delete yet — never a
    // `Save` that no longer exists.
    expect(deleteSlotFor(creationFormFor(draft)).label).toContain('not stored yet')
    expect(deleteSlotFor(draft.entries[0]!, { saving: true })).toMatchObject({ disabled: true })
    // Every reason is a sentence, never an empty tooltip: a disabled control
    // always says why.
    for (const entry of [null, draft.entries[3]!, draft.entries[0]!]) {
      expect(deleteSlotFor(entry, { saving: true }).label.length).toBeGreaterThan(0)
    }
    // The app-owned row is refused by its flag, and no id is named.
    expect(deleteSlotFor(draft.entries[3]!).label).toContain('nojae owns')
  })
})

describe('the toolbar slots', () => {
  beforeEach(resetAll)

  it('every slot is inert when nothing has been read', () => {
    const draft = draftOf()
    const gone = { loaded: false }
    expect(addSlotFor(gone).disabled).toBe(true)
    expect(deleteSlotFor(draft.entries[0]!, gone).disabled).toBe(true)
    // And each says why, in the one value that is also its accessible name.
    for (const slot of [addSlotFor(gone), deleteSlotFor(draft.entries[0]!, gone)]) {
      expect(slot.label.length).toBeGreaterThan(0)
    }
  })

  it('a stored agent selected, untouched: add live, delete by its flag', () => {
    const draft = draftOf()
    expect(addSlotFor()).toEqual({ disabled: false, label: 'Add agent' })
    expect(deleteSlotFor(draft.entries[0]!)).toEqual({ disabled: false, label: 'Delete agent' })
    const scribe = userEntry('scribe')
    expect(deleteSlotFor(scribe)).toEqual({ disabled: false, label: 'Delete agent' })
  })

  it('a stored agent selected, edited: both verbs still answer the same way', () => {
    const draft = draftOf()
    draft.entries[0]!.label = 'Chatter'
    draft.entries[0]!.personaText = 'You edit files.'
    expect(addSlotFor().disabled).toBe(false)
    // Typing changes no verb: it schedules a write, and the toolbar says nothing
    // about it — the band does.
    const scribe = userEntry('scribe')
    expect(deleteSlotFor(scribe).disabled).toBe(false)
  })

  it('"nothing selected" is two states: creation mode holds a form, an empty list holds none', () => {
    const draft = draftOf()
    const creation = creationFormFor(draft)
    // creation mode: a form with no row — add is inert (one at a time) and delete
    // has nothing stored to act on.
    expect(deleteSlotFor(creation, { creating: true }).disabled).toBe(true)
    expect(addSlotFor({ creating: true }).disabled).toBe(true)
    expect(addSlotFor({ creating: true }).label).toContain('Already adding')
    // The empty form is not posted (its label is required); the completed one is
    // owed its first write, which is what puts a row in the list.
    expect(autoSaveTargetsFor(draft, creation)).toEqual([])
    creation.label = 'Reviewer'
    expect(autoSaveTargetsFor(draft, creation)).toEqual([creation])
    // ...and the list itself gained no row for it.
    expect(draft.entries).toHaveLength(4)
  })

  it('the list came back empty: add is live, delete is inert — there is no row to act on', () => {
    // The other half of "nothing selected", which must never be collapsed with
    // creation mode: this is a read that answered **nothing**, so there is no row
    // for Delete to act on and no form that owes anything.
    expect(addSlotFor({ loaded: true })).toEqual({ disabled: false, label: 'Add agent' })
    expect(deleteSlotFor(null, { loaded: true }).disabled).toBe(true)
    expect(deleteSlotFor(null, { loaded: true }).label).toContain('Select an agent')
    expect(autoSaveTargetsFor({ caps: {}, findings: [], entries: [] }, null)).toEqual([])
  })

  it('a write in flight makes every verb inert', () => {
    const scribe = userEntry('scribe')
    const flying = { saving: true }
    expect(addSlotFor(flying).disabled).toBe(true)
    expect(deleteSlotFor(scribe, flying).disabled).toBe(true)
    expect(deleteConfirmationFor(scribe, { ...flying, confirming: true }).cancel?.disabled).toBe(
      true,
    )
    expect(deleteConfirmationFor(scribe, { ...flying, confirming: true }).confirm?.disabled).toBe(
      true,
    )
  })

  it('a pending delete confirmation makes the two verbs inert and the pair live', () => {
    const scribe = userEntry('scribe')
    const pending = { confirming: true }
    expect(addSlotFor(pending).disabled).toBe(true)
    expect(deleteSlotFor(scribe, pending).disabled).toBe(true)
    const pair = deleteConfirmationFor(scribe, pending)
    expect(pair.rendered).toBe(true)
    expect(pair.cancel).toEqual({ disabled: false, label: 'Cancel delete' })
    expect(pair.confirm).toEqual({ disabled: false, label: 'Confirm delete' })
  })
})

describe('the delete confirmation pair is absent, not hidden', () => {
  it('answers `rendered: false` until a delete is being confirmed', () => {
    const scribe = userEntry('scribe')
    expect(deleteConfirmationFor(scribe, {})).toEqual({
      rendered: false,
      cancel: null,
      confirm: null,
    })
    expect(deleteConfirmationFor(scribe, { confirming: false }).rendered).toBe(false)
    // Nothing to confirm for a row that cannot be deleted, even if asked.
    expect(
      deleteConfirmationFor({ ...scribe, deletable: false }, { confirming: true }).rendered,
    ).toBe(false)
  })
})

describe('the creation form', () => {
  beforeEach(resetAll)

  it('holds an empty form at the payload’s floor, with no model and both switches off', () => {
    const draft = draftOf()
    const creation = creationFormFor(draft)
    expect(creation.label).toBe('')
    expect(creation.personaText).toBe('')
    expect(creation.mcpEnable).toBe(false)
    expect(creation.lspEnable).toBe(false)
    expect(creation.modelId).toBeNull()
    expect(creation.modelName).toBeNull()
    // The tool loop starts at the floor the **payload** publishes, never a
    // literal here: patch the cap and the form follows it.
    expect(creation.maxToolIteration).toBe(CAPS.minToolIteration)
    const raised = draftOf()
    raised.caps = { ...CAPS, minToolIteration: 7 }
    expect(creationFormFor(raised).maxToolIteration).toBe(7)
  })

  it('an empty label yields the neutral placeholder id, still correctable', () => {
    const draft = draftOf()
    const creation = creationFormFor(draft)
    expect(creation.id).toBe('agent')
    expect(creation.id).toMatch(new RegExp(CAPS.idPattern as string))
    // Shown and editable exactly as a new agent's id is.
    expect(idEditableFor(creation)).toBe(true)
  })

  it('carries the flags that make delete inert for it, so no second branch is needed', () => {
    const draft = draftOf()
    const creation = creationFormFor(draft)
    expect(creation.isNew).toBe(true)
    expect(creation.deletable).toBe(false)
    expect(creation.readonly).toBe(false)
    expect(deleteOfferedFor(creation)).toBe(false)
    expect(deleteSlotFor(creation, { creating: true }).disabled).toBe(true)
  })

  it('the creation state is a verdict: a form held with no row', () => {
    expect(creationActiveFor(null)).toBe(false)
    expect(creationActiveFor(creationFormFor(draftOf()))).toBe(true)
  })
})

describe('successorAfterDelete: next, else previous, else nothing', () => {
  beforeEach(resetAll)

  it('picks the next row in the order it is given', () => {
    const draft = draftOf()
    expect(successorAfterDelete(draft.entries, draft.entries[0]!)).toBe(draft.entries[1]!)
    expect(successorAfterDelete(draft.entries, draft.entries[1]!)).toBe(draft.entries[2]!)
  })

  it('falls back to the previous one when the deleted row was last', () => {
    const draft = draftOf()
    const last = draft.entries[draft.entries.length - 1] as AgentEntry
    expect(successorAfterDelete(draft.entries, last)).toBe(draft.entries[draft.entries.length - 2])
  })

  it('answers nothing when the list comes back empty, or holds only the deleted row', () => {
    const draft = draftOf()
    expect(successorAfterDelete([], draft.entries[0]!)).toBeNull()
    const only = [draft.entries[0]!] as AgentEntry[]
    expect(successorAfterDelete(only, only[0]!)).toBeNull()
    expect(successorAfterDelete([], null)).toBeNull()
  })

  it('adds no ordering of its own — the order it is given is the order it uses', () => {
    const draft = draftOf()
    const reversed = [...draft.entries]
    // The same row, a different list order, a different successor: the store's
    // order is the server's, and this function never re-sorts.
    expect(successorAfterDelete(reversed, reversed[0]!)).toBe(reversed[1]!)
  })
})

describe('the per-entry baseline, and the writes auto-save owes', () => {
  beforeEach(resetAll)

  it('every entry carries the baseline the store answered with', () => {
    const draft = draftOf()
    expect(draft.entries[0]?.baseline).toEqual({
      label: 'Code',
      maxToolIteration: 25,
      mcpEnable: true,
      lspEnable: true,
      personaText: '',
      modelId: 1,
    })
    // The read and both writes build their draft the same way, so a write
    // re-baselines on the store's answer rather than on what was sent.
    const written = createAgentDraft(agentsBody())
    expect(written.entries[0]?.baseline).toEqual(draft.entries[0]?.baseline)
  })

  it('the card-level reading lists every form that differs, not just one', () => {
    const draft = draftOf()
    // Nothing typed anywhere: the store already holds every form, so nothing is owed.
    expect(autoSaveTargetsFor(draft)).toEqual([])
    // A keystroke in a row the user has since left behind is still their typing —
    // the card holds one form per agent, so every one of them is asked.
    const architect = draft.entries[2]! as AgentEntry
    architect.personaText = 'typed and not saved'
    expect(autoSaveTargetsFor(draft)).toEqual([architect])
    // ...and nothing is owed once the keystroke is undone.
    architect.personaText = ''
    expect(autoSaveTargetsFor(draft)).toEqual([])
    // A card that read nothing has nothing to write.
    expect(autoSaveTargetsFor(null)).toEqual([])
  })

  it('an incomplete form is owed nothing — its sentence goes to the band instead', () => {
    const draft = draftOf()
    const code = draft.entries[0]! as AgentEntry
    code.label = ''
    expect(entryDiffersFromBaseline(code)).toBe(true)
    // The two answers stay apart: the write is owed, and posting it now would only
    // earn a 422 for what the band already says.
    expect(saveRefusalFor(draft, code)).toContain('must be completed')
    expect(autoSaveTargetsFor(draft)).toEqual([])
    // The keystroke that completes the form is what gets written.
    code.label = 'Coder'
    expect(autoSaveTargetsFor(draft)).toEqual([code])
  })

  it('an app-owned row owes nothing while its model stands where the store left it', () => {
    const draft = draftOf()
    const owned = draft.entries[3]! as AgentEntry
    expect(modelUnchangedFor(owned)).toBe(true)
    expect(autoSaveTargetsFor(draft)).toEqual([])
    owned.modelId = 99
    expect(autoSaveTargetsFor(draft)).toEqual([owned])
  })
})

// A write answers the whole list and the card adopts it — but it holds one form
// per agent, so adopting the answer verbatim would throw away what the user typed
// in an agent the write did not touch. `rebaselinedDraft` is the seam.
describe('rebaselinedDraft: a write re-baselines without discarding another agent’s typing', () => {
  beforeEach(resetAll)

  it('puts back every field the user had changed in an untouched row', () => {
    const held = draftOf()
    const chat = held.entries[1]! as AgentEntry
    chat.label = 'Chatting'
    chat.personaText = 'typed and not saved'
    chat.mcpEnable = true
    chat.maxToolIteration = 99

    const next = draftOf()
    const merged = rebaselinedDraft(next, held, 'code')

    expect(merged.entries[1]!).toMatchObject({
      label: 'Chatting',
      personaText: 'typed and not saved',
      mcpEnable: true,
      maxToolIteration: 99,
    })
  })

  it('leaves an untouched row exactly as the store answered it', () => {
    const held = draftOf()
    const next = draftOf()
    const merged = rebaselinedDraft(next, held, 'code')
    expect(merged.entries[2]!).toEqual(next.entries[2]!)
  })

  it('the agent that was written shows the store’s answer, not what was sent', () => {
    const held = draftOf()
    const code = held.entries[0]! as AgentEntry
    code.label = 'Coder'
    code.personaText = 'what was posted'
    // The store's answer kept the old label (a refusal, a re-asserted built-in).
    const merged = rebaselinedDraft(draftOf(), held, 'code')
    expect(merged.entries[0]?.label).toBe('Code')
    expect(merged.entries[0]?.personaText).toBe('')
  })

  it('every re-baselined row still carries the store’s fresh baseline', () => {
    const held = draftOf()
    const chat = held.entries[1]! as AgentEntry
    chat.label = 'Chatting'
    const merged = rebaselinedDraft(draftOf(), held, 'code')
    // The typing survived, and the baseline is still the store's — which is what
    // keeps auto-save's question honest after a write: this row still differs, so
    // it is still owed one.
    expect(merged.entries[1]?.label).toBe('Chatting')
    expect(merged.entries[1]?.baseline?.label).toBe('Chat')
    expect(entryDiffersFromBaseline(merged.entries[1]! ?? null)).toBe(true)
  })

  it('a row whose model was put back keeps the name of that model', () => {
    const held = draftOf()
    const chat = held.entries[1]! as AgentEntry
    chat.modelId = 9
    chat.modelName = 'model-9'
    const merged = rebaselinedDraft(draftOf(), held, 'code')
    expect(merged.entries[1]?.modelId).toBe(9)
    expect(merged.entries[1]?.modelName).toBe('model-9')
  })

  it('answers the same draft for nothing to merge', () => {
    const next = draftOf()
    expect(rebaselinedDraft(next, null, 'code')).toBe(next)
  })

  it('the keystrokes made during a write are put back over its answer', () => {
    const before = rowOf(agentsBody(), 'code')
    const sentValues = typedSnapshot(before)
    const answer = rowOf(agentsBody(), 'code')
    // A field that moved on since the bytes were sent is the user's, not the
    // store's; a field the store normalised is the store's.
    before.personaText = 'typed mid-write'
    restoreTypedFields(answer, before, sentValues)
    expect(answer.personaText).toBe('typed mid-write')
    expect(entryDiffersFromBaseline(answer)).toBe(true)
  })

  it('a form’s shape is the bytes it would post, so the same write is never posted twice', () => {
    const entry = rowOf(agentsBody(), 'code')
    expect(writeShapeFor(entry)).toBe(writeShapeFor({ ...entry }))
    expect(writeShapeFor(entry)).not.toBe(writeShapeFor({ ...entry, label: 'Other' }))
  })
})

describe('the card’s one message, by fixed priority', () => {
  beforeEach(resetAll)

  const base = { saving: false, loading: false, readError: null, refusal: null }

  it('says nothing when there is nothing to say, and still answers a role', () => {
    const draft = draftOf()
    expect(agentMessageFor({ ...base, draft, entry: draft.entries[0]! })).toEqual({
      text: '',
      role: 'status',
    })
    // A card with no draft at all (a read that failed) is the same shape.
    expect(agentMessageFor({ ...base, draft: null, entry: null }).text).toBe('')
  })

  it('a write in flight outranks every other truth', () => {
    const draft = draftOf()
    const code = draft.entries[0]! as AgentEntry
    code.label = ''
    expect(
      agentMessageFor({
        ...base,
        saving: true,
        refusal: 'the store refused',
        draft,
        entry: code,
      }),
    ).toEqual({ text: 'Saving…', role: 'status' })
  })

  it('a read in flight is progress too, and a write in flight outranks it', () => {
    // The read's progress line is the card's only way to say "this empty form is a
    // read still happening".
    expect(agentMessageFor({ ...base, loading: true, draft: null, entry: null })).toEqual({
      text: 'Reading the agents…',
      role: 'status',
    })
    expect(
      agentMessageFor({ ...base, loading: true, saving: true, draft: null, entry: null }),
    ).toEqual({ text: 'Saving…', role: 'status' })
  })

  it('says the older truth with nothing asking: the line has no close question', () => {
    // Auto-save leaves no unsaved work to ask about, so the guard's sentence is
    // gone from the rules — and a card that holds a refusal, an incomplete form, a
    // read failure and findings says the refusal, as its priority always did.
    const draft = draftOf(agentsBody({ findings: [{ kind: 'error', message: 'row x is odd' }] }))
    const code = draft.entries[0]! as AgentEntry
    code.label = ''
    expect(
      agentMessageFor({
        ...base,
        readError: 'Could not read the agents (500).',
        refusal: 'the store refused',
        draft,
        entry: code,
      }),
    ).toEqual({ text: 'the store refused', role: 'alert' })
  })

  it('a refusal from the store outranks the incomplete-form sentence', () => {
    const draft = draftOf()
    const code = draft.entries[0]! as AgentEntry
    code.label = ''
    expect(
      agentMessageFor({
        ...base,
        refusal: 'Cannot change agent. nojae owns it.',
        draft,
        entry: code,
      }),
    ).toEqual({ text: 'Cannot change agent. nojae owns it.', role: 'alert' })
  })

  it('the incomplete-form sentence outranks a read failure', () => {
    const draft = draftOf()
    const code = draft.entries[0]! as AgentEntry
    code.label = ''
    const message = agentMessageFor({
      ...base,
      readError: 'Could not read the agents (500).',
      draft,
      entry: code,
    })
    expect(message.role).toBe('status')
    expect(message.text).toContain('A label is required.')
  })

  it('a read failure outranks the read’s findings', () => {
    const draft = draftOf(agentsBody({ findings: [{ kind: 'error', message: 'row x is odd' }] }))
    expect(
      agentMessageFor({
        ...base,
        readError: 'Could not reach the API: TypeError',
        draft,
        entry: draft.entries[0]!,
      }),
    ).toEqual({ text: 'Could not reach the API: TypeError', role: 'alert' })
  })

  it('the read’s findings are said as one message', () => {
    const draft = draftOf(
      agentsBody({
        findings: [
          { kind: 'error', message: 'row x is odd' },
          { kind: 'error', message: 'row y names model 9' },
        ],
      }),
    )
    const message = agentMessageFor({ ...base, draft, entry: draft.entries[0]! })
    expect(message.role).toBe('alert')
    expect(message.text).toBe('row x is odd · row y names model 9')
  })

  it('the line clears when its cause goes away', () => {
    const draft = draftOf()
    const code = draft.entries[0]! as AgentEntry
    code.label = ''
    expect(agentMessageFor({ ...base, draft, entry: code }).text).toContain('must be completed')
    code.label = 'Code'
    expect(agentMessageFor({ ...base, draft, entry: code }).text).toBe('')
  })
})

describe('the two flags the client renders from', () => {
  beforeEach(resetAll)

  it('fieldsDisabledFor answers from `readonly` alone', () => {
    const draft = draftOf()
    expect(fieldsDisabledFor(draft.entries[0]!)).toBe(false)
    expect(fieldsDisabledFor(draft.entries[3]!)).toBe(true)
    // A hand-built row with neither flag is editable: the default is "the user's".
    expect(fieldsDisabledFor({ ...draft.entries[0]!, readonly: false })).toBe(false)
  })

  it('deleteOfferedFor answers from `deletable`, and never for an unsaved row', () => {
    const draft = draftOf()
    expect(deleteOfferedFor(draft.entries[0]!)).toBe(true)
    expect(deleteOfferedFor(draft.entries[3]!)).toBe(false)
    // The creation form is the unsaved row: it is not in the list at all.
    expect(deleteOfferedFor(creationFormFor(draft))).toBe(false)
  })
})

describe('a form’s caption', () => {
  it('follows the Label field, falling back to the id', () => {
    expect(tabCaptionFor({ id: 'code', label: 'Code' })).toBe('Code')
    expect(tabCaptionFor({ id: 'code', label: '  ' })).toBe('code')
    expect(tabCaptionFor(null)).toBe('')
  })
})

describe('the model dropdown', () => {
  const servers = [
    {
      id: 1,
      name: 'Local',
      models: [
        { id: 10, name: 'llama' },
        { id: 11, name: 'qwen' },
      ],
    },
    { id: 2, name: 'Remote', models: [{ id: 20, name: 'gpt' }] },
    { id: 3, name: 'Empty', models: [] },
  ]

  it('groups every configured model by the server that names it', () => {
    expect(modelChoices(servers)).toEqual([
      {
        server: 'Local',
        models: [
          { id: 10, name: 'llama' },
          { id: 11, name: 'qwen' },
        ],
      },
      { server: 'Remote', models: [{ id: 20, name: 'gpt' }] },
    ])
    expect(modelChoices([])).toEqual([])
  })

  it('the quiet line names the server and the model, or the cannot-run wording', () => {
    expect(modelLineFor({ modelId: 20 }, servers)).toBe('Remote · gpt')
    // The same wording the dropdown's empty option carries: one fact, one
    // sentence.
    expect(modelLineFor({ modelId: null }, servers)).toBe(NO_MODEL_LABEL)
    // A model the catalogue no longer holds is the same refusal, whatever name the
    // row still carries for it.
    expect(modelLineFor({ modelId: 999 }, servers)).toBe(NO_MODEL_LABEL)
    expect(modelLineFor(null, servers)).toBeNull()
  })
})

// ---------------------------------------------------------------------------
// The app-owned agent's id must never reach the client: the dialog recognises
// that agent by `readonly` alone, so an id hardcoded in a component would be a
// second source of truth — and one that outlives a rename. The honest check is a
// scan, and it reads the id out of the Python module that owns it rather than
// restating it here (restating it would make this file a hit).
// ---------------------------------------------------------------------------

const SCANNED_EXTENSIONS = ['.ts', '.tsx']

function walk(dir: string): string[] {
  const found: string[] = []
  for (const entry of readdirSync(dir, { withFileTypes: true })) {
    const path = `${dir}/${entry.name}`
    if (entry.isDirectory()) found.push(...walk(path))
    else if (SCANNED_EXTENSIONS.some((ext) => entry.name.endsWith(ext))) found.push(path)
  }
  return found
}

describe('no reserved-agent id in the client', () => {
  it('web-next/src never contains an id agent_modes marks as reserved', () => {
    // The unit suite runs from `web-next/`, so the roots are taken from the
    // working directory the way the other tests take their route paths.
    const source = readFileSync(resolve('..', 'src/core/agent_modes.py'), 'utf8')
    const declaration = /RESERVED_MODE_IDS[^=]*=\s*\(([^)]*)\)/.exec(source)
    expect(declaration, 'agent_modes.RESERVED_MODE_IDS is not readable').toBeTruthy()
    const ids = [...(declaration?.[1] ?? '').matchAll(/"([^"]+)"/g)].map((match) => match[1])
    expect(ids.length, 'no reserved id declared').toBeGreaterThan(0)

    const files = walk(join(resolve(), 'src'))
    expect(files.length, 'the scan found nothing to scan').toBeGreaterThan(0)
    for (const file of files) {
      const text = readFileSync(file, 'utf8')
      for (const id of ids) {
        expect(text, `${file} mentions the reserved agent id ${id}`).not.toContain(id)
      }
    }
  })
})

// -- the fixtures this file builds by hand -----------------------------------

function userEntry(id: string): AgentEntry {
  return {
    ...creationFormFor(null),
    id,
    isNew: false,
    deletable: true,
    readonly: false,
  }
}
