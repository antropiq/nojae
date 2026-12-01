// The shared harness for the connector wizard's suites.
//
// The wizard makes three reads and two posts, so every case here drives a stubbed
// `fetch` answering the five routes and **records every request** — the recorded
// list is what the "this press reached nothing else" assertions read. The fixtures
// mirror the real route payloads (`GET /api/wizard/catalogue`, the propose step,
// the prepare step), so what renders is the server's data and not a paraphrase.
//
// The two families' lists are deliberately different shapes: a catalogue entry
// carries its shown halves in `identity`, a proposal carries its name as the id and
// its evidence line beside it.

import { vi } from 'vitest'

import { queryClient } from '../../src/app/query-client'
import type {
  WizardCataloguePayload,
  WizardConnectionPayload,
  WizardPreparePayload,
  WizardProposePayload,
} from '../../src/shared/api/schema/wizard'
import { NOT_INSTALLED } from '../../src/shared/domain/wizard-rules'
import { useAgentsStore } from '../../src/store/agents'
import { useChatStore } from '../../src/store/chat'
import { useComposerStore } from '../../src/store/composer'
import { useHubStore } from '../../src/store/hubs'
import { useWizardStore } from '../../src/store/wizard'
import { useWorkspaceStore } from '../../src/store/workspace'

export const ROW_WITH_MODEL: AgentRowLike = {
  id: 'chat',
  label: 'Chat',
  mcpEnable: true,
  lspEnable: true,
  modelId: 7,
  modelName: 'a model',
}

export const ROW_WITHOUT_MODEL: AgentRowLike = {
  id: 'plain',
  label: 'Plain',
  mcpEnable: true,
  lspEnable: true,
  modelId: null,
  modelName: null,
}

export const CONNECTION: WizardConnectionPayload = {
  agentMode: 'chat',
  agent: 'Chat',
  server: 'Local server',
  model: 'a-model',
  canRun: true,
  refusal: null,
}

export const CATALOGUE: WizardCataloguePayload = {
  entries: [
    {
      id: 'fetch',
      identity: { name: 'Fetch', description: 'Fetches a page', docs: 'https://x.test/fetch' },
      member: { type: 'local', enable: true, command: ['uvx', 'mcp-server-fetch'] },
      requirements: { requires: {}, inputs: [] },
    },
    {
      id: 'context7',
      identity: { name: 'context7', description: 'Docs lookup', docs: 'https://x.test/context7' },
      member: {
        type: 'remote',
        enable: true,
        url: 'https://mcp.context7.com/mcp',
        headers: { CONTEXT7_API_KEY: '__put_your_api_key_here__' },
      },
      requirements: { requires: {}, inputs: [] },
    },
  ],
  notes: [],
}

export const PROPOSAL = {
  id: 'fake-langserver',
  command: ['fake-langserver', '--stdio'],
  extensions: ['.py'],
  workspaceRoot: '${NOJAE_PATH_LOCATION}',
  evidence: 'Python here (142 .py files, a pyproject.toml), and no Python server declared',
}

export const PROPOSED: WizardProposePayload = {
  outcome: 'ok',
  sentence: null,
  proposals: [PROPOSAL],
  notes: [],
  declarationPath: '/w/.nojae/lsp-settings.json',
}

export const SNIPPET = '"fetch": {\n  "type": "local",\n  "enable": true\n}'

export const PREPARED: WizardPreparePayload = {
  family: 'mcp',
  outcome: 'ok',
  sentence: null,
  notes: [],
  declarationPath: '/w/.nojae/mcp-settings.json',
  declarationExists: true,
  id: 'fetch',
  member: { type: 'local', enable: true, command: ['uvx', 'mcp-server-fetch'] },
  snippet: SNIPPET,
  accepted: true,
  verdict: 'The declaration loader accepts this member.',
  verdictNotes: [],
  readiness: NOT_INSTALLED,
  program: null,
  searched: ['/usr/bin'],
  install: { any: 'npm install -g @playwright/mcp' },
  requiresInstall: true,
  decisions: ['The root is the workspace itself.'],
  duplicate: null,
  valueForm: 'none',
  valueWarning: null,
  valueFindings: [],
  offered: true,
}

export function jsonResponse(body: unknown, ok = true, status = 200): Response {
  return { ok, status, json: async () => body } as Response
}

/** A route's refusal, in the shape the client reads: the status, and the server's
 * own sentence as its `detail`. */
export function refusal(detail: string, status = 422): Response {
  return jsonResponse({ detail }, false, status)
}

export interface RecordedCall {
  url: string
  method: string
  body: Record<string, unknown>
}

/** The agent row shape the read answers with. The gate reads only these fields, so
 * a row with and a row without a model are the same type apart from `modelId`. */
export interface AgentRowLike {
  id: string
  label: string
  mcpEnable: boolean
  lspEnable: boolean
  modelId: number | null
  modelName: string | null
}

export type RouteAnswer = () => Response | Promise<Response>

export interface WizardStubOptions {
  /** Per-route overrides, matched against the URL. */
  routes?: Record<string, RouteAnswer>
  /** The rows the hub reads answer with, so a panel suite can seed a snapshot. */
  mcp?: unknown
  lsp?: unknown
}

/**
 * Records every request the wizard makes and answers its five routes.
 *
 * The recorded list is what a case reads to prove a press reached **nothing**
 * else: no hub route, no fs route, no settings-store write, no chat turn.
 */
export function stubWizardRoutes(options: WizardStubOptions = {}): RecordedCall[] {
  const calls: RecordedCall[] = []
  const answers: Record<string, RouteAnswer> = {
    '/api/wizard/catalogue': () => jsonResponse(CATALOGUE),
    '/api/wizard/connection': () => jsonResponse(CONNECTION),
    '/api/wizard/scan': () => jsonResponse({ facts: { extensions: {} } }),
    '/api/wizard/propose': () => jsonResponse(PROPOSED),
    '/api/wizard/prepare': () => jsonResponse(PREPARED),
    ...(options.routes ?? {}),
  }

  vi.stubGlobal(
    'fetch',
    vi.fn(async (url: unknown, init?: RequestInit) => {
      const key = String(url)
      const body =
        typeof init?.body === 'string' ? (JSON.parse(init.body) as Record<string, unknown>) : {}
      calls.push({ url: key, method: init?.method ?? 'GET', body })
      const route = key.split('?')[0] ?? key
      const answer = answers[route]
      if (answer) return answer()
      if (route === '/api/agents') {
        return jsonResponse({ agents: [ROW_WITH_MODEL], caps: {}, findings: [] })
      }
      if (route === '/api/config') {
        return jsonResponse({ models: [], store: { usable: true, sentence: null } })
      }
      if (route === '/api/mcp') {
        return jsonResponse(
          options.mcp ?? { installed: true, connectors: [], externalsError: null, built: false },
        )
      }
      if (route === '/api/lsp') {
        return jsonResponse(
          options.lsp ?? { installed: true, servers: [], serversError: null, built: false },
        )
      }
      return jsonResponse({})
    }),
  )
  return calls
}

/** How many recorded calls name this route. */
export function callCount(calls: readonly RecordedCall[], route: string): number {
  return calls.filter((call) => call.url.includes(route)).length
}

/** The POSTs among the recorded calls. */
export function wizardPosts(calls: readonly RecordedCall[]): RecordedCall[] {
  return calls.filter((call) => call.method === 'POST')
}

/** The folder a recorded URL names, or '' when it named none. */
export function workspaceOf(url: string): string {
  const search = url.split('?')[1] ?? ''
  for (const pair of search.split('&')) {
    if (pair.startsWith('workspace=')) return decodeURIComponent(pair.slice('workspace='.length))
  }
  return ''
}

/** The agent list the gate reads, with the row the panel is showing. */
export function seedAgents(rows = [ROW_WITH_MODEL]): void {
  queryClient.setQueryData(['config', 'agents'], { agents: rows, caps: {}, findings: [] })
  useAgentsStore.setState({ current: rows[0]?.id ?? null })
}

/** The two hub panels' snapshots, so a panel suite has rows to draw. */
export function seedHubs({ mcp = true, lsp = true } = {}): void {
  useHubStore.setState({
    mcp: {
      connectors: mcp ? [{ id: 'console', label: 'Console', status: 'running' }] : [],
      enabled: mcp ? { console: true } : {},
      loaded: mcp,
      locked: false,
      restarting: false,
      error: null,
    },
    lsp: {
      servers: lsp ? [{ id: 'pyright', label: 'Pyright', status: 'running' }] : [],
      enabled: lsp ? { pyright: true } : {},
      loaded: lsp,
      locked: false,
      restarting: false,
      error: null,
    },
  })
}

/** Back to a closed wizard over an empty cache, with no folder remembered. */
export function resetWizard(workspace = '/w/demo'): void {
  useWizardStore.setState({
    open: false,
    family: null,
    page: null,
    agentMode: null,
    candidates: [],
    selected: null,
    prepared: null,
    loading: false,
    failure: null,
    empty: false,
    declarationPath: null,
    notes: [],
    copied: null,
    connection: null,
    connectionFailure: null,
    scan: { facts: null, failure: null },
  })
  useChatStore.setState({ phase: 'idle', error: null, lotActive: false })
  useComposerStore.getState().clear()
  useWorkspaceStore.setState({ workspace, field: workspace, booted: true, poolRefusal: null })
  seedHubs()
  queryClient.clear()
  window.sessionStorage.clear()
  window.localStorage.clear()
}

/** The wizard's state, read outside a render. */
export function wizardState() {
  return useWizardStore.getState()
}
