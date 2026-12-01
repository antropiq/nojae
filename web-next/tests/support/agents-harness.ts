// The shared harness for the Agents dialog's suites.
//
// The card reads the install's agent rows through Query and writes them back
// through a mutation, so every case here drives a stubbed `fetch` answering the
// four agent routes plus the connection read the model dropdowns are built from.
// The rows the stub holds are **stateful**: a write applies the posted bytes and
// answers with the whole payload, the way the real route does. An answer that
// ignored the body would let a re-baseline bug — a written row showing what was
// sent instead of what is stored, or the same bytes posted forever — pass
// unnoticed.
//
// The app-owned agent is recognised only by `readonly` / `deletable`, so this file
// calls it "the app-owned row" and gives it a stand-in id: the same rule the
// client code is held to.

import { vi } from 'vitest'

import { queryClient } from '../../src/app/query-client'
import type { AgentCaps, AgentRow, AgentsPayload } from '../../src/shared/api/schema/agents'
import { useAgentsStore } from '../../src/store/agents'
import { useSettingsStore } from '../../src/store/settings'
import { useWorkspaceStore } from '../../src/store/workspace'

/** The caps the payload publishes. No case hardcodes a rule *number* except
 * through this object, and one patches it to prove the verdict follows the
 * payload rather than a literal. */
export const CAPS: AgentCaps = {
  maxIdChars: 32,
  idPattern: '^[a-z][A-Za-z0-9_-]*$',
  maxLabelChars: 40,
  maxPersonaBytes: 16384,
  maxPersonaLines: 16,
  minToolIteration: 1,
}

export const APP_OWNED_ID = 'app-owned-under-test'

export function agentRowOf(id: string, label: string, extra: Partial<AgentRow> = {}): AgentRow {
  return {
    id,
    label,
    readonly: false,
    // Whether Delete is offered. The install's own rows are not deletable without
    // being app-owned, so the two flags stay separate facts.
    deletable: true,
    mcpEnable: true,
    lspEnable: true,
    systemMessage: '',
    maxToolIteration: 25,
    modelId: null,
    modelName: null,
    ...extra,
  }
}

/** A user-created row: editable and deletable, which is what makes `deletable` a
 * flag rather than a synonym for `!readonly`. */
export function userRow(id: string, label: string): AgentRow {
  return agentRowOf(id, label, {
    deletable: true,
    mcpEnable: false,
    lspEnable: false,
  })
}

/** The rows the rules suite starts from: three the user owns and the app-owned
 * one, which is the only row published `readonly`. */
export function ruleRows(): AgentRow[] {
  return [
    agentRowOf('code', 'Code'),
    agentRowOf('chat', 'Chat', { mcpEnable: false, lspEnable: false }),
    agentRowOf('architect', 'Architect', { lspEnable: false }),
    agentRowOf(APP_OWNED_ID, 'Reserved', {
      lspEnable: false,
      readonly: true,
      deletable: false,
    }),
  ]
}

/** The rows the dialog suite starts from: the same four with a persona on two of
 * them, and every built-in published **not deletable** — which is what makes
 * `deletable` a flag rather than a synonym for `!readonly`. */
export function dialogRows(): AgentRow[] {
  return [
    agentRowOf('chat', 'Chat', {
      mcpEnable: false,
      lspEnable: false,
      systemMessage: 'You never call a tool.',
      deletable: false,
    }),
    agentRowOf('code', 'Code', { systemMessage: 'You edit files.', deletable: false }),
    agentRowOf('architect', 'Architect', { lspEnable: false, deletable: false }),
    agentRowOf(APP_OWNED_ID, 'Reserved', {
      lspEnable: false,
      readonly: true,
      deletable: false,
    }),
  ]
}

/** What `GET /api/agents` answers: the install's rows, `models` overriding the
 * model each row points at. */
export function agentsBody({
  rows,
  models = {},
  findings = [],
  caps = CAPS,
}: {
  rows?: AgentRow[]
  models?: Record<string, number | null>
  findings?: { kind: string; message: string }[]
  caps?: AgentCaps
} = {}): AgentsPayload {
  const held = rows ?? ruleRows()
  return {
    agents: held.map((row, index) => {
      const override = models[row.id]
      const modelId = override === undefined ? index + 1 : override
      return { ...row, modelId, modelName: modelId === null ? null : `model-${modelId}` }
    }),
    caps,
    findings,
  }
}

/** The same list with rows appended: the user-created, deletable ones. */
export function withRows(body: AgentsPayload, ...rows: AgentRow[]): AgentsPayload {
  return { ...body, agents: [...body.agents, ...rows.map((row) => ({ ...row }))] }
}

/** The connection tree the model dropdown groups by server: two servers, two
 * models, so a group and an option can be told apart. */
function serversBody() {
  return {
    servers: [
      {
        id: 1,
        name: 'Local',
        url: 'http://localhost:8080/v1',
        apiKey: '',
        models: [{ id: 1, serverId: 1, name: 'model-1' }],
      },
      {
        id: 2,
        name: 'Remote',
        url: 'http://remote/v1',
        apiKey: '',
        models: [{ id: 2, serverId: 2, name: 'model-2' }],
      },
    ],
    caps: { samplerRanges: {}, reasoningLevels: [] },
    unassigned: { agentsWithoutModel: 0, agents: 4 },
  }
}

export function jsonResponse(body: unknown, ok = true, status = 200): Response {
  return { ok, status, json: async () => body } as Response
}

/** A route's refusal, in the shape the client reads: the status, and the
 * server's own sentence as its `detail`. */
export function refusal(detail: string, status = 422): Response {
  return jsonResponse({ detail }, false, status)
}

export interface RecordedCall {
  url: string
  method: string
  body: Record<string, unknown>
}

/** An answer for one route: a Response, a promise, an array (each call takes the
 * next answer — how a case drives "refused, then accepted"), or a function called
 * per request (for an answer that must only be produced when the route is
 * reached). */
export type RouteAnswer =
  Response | AgentsPayload | (Response | AgentsPayload)[] | (() => Response | Promise<Response>)

export interface StubOptions {
  /** The rows the fake store keeps. A write mutates this array. `null` makes the
   * **read** fail, which is the case the one message line exists for. */
  agents?: AgentsPayload | null
  /** Overrides for one write route. */
  saves?: Record<string, RouteAnswer>
  /** The answer of `GET /api/agents`, for a case that wants the read to hang. */
  read?: () => Response | Promise<Response>
  /** Overrides `GET /api/servers`, for a case that wants the catalogue to fail. */
  servers?: () => Response | Promise<Response>
}

/** Records every request the card makes and answers the agent routes. */
export function stubAgentRoutes(options: StubOptions = {}): RecordedCall[] {
  const payload = options.agents === null ? null : (options.agents ?? agentsBody())
  const rows = payload ? payload.agents.map((row) => ({ ...row })) : []
  const caps = payload?.caps ?? CAPS
  const calls: RecordedCall[] = []

  const listAnswer = (): Response =>
    jsonResponse({ agents: rows, caps, findings: payload?.findings ?? [] })
  const readAnswer =
    options.read ?? (() => (payload === null ? jsonResponse({}, false, 500) : listAnswer()))

  const applyWrite = (route: string, body: Record<string, unknown>) => {
    if (route === '/api/agents/delete') {
      const at = rows.findIndex((row) => row.id === body.id)
      if (at !== -1) rows.splice(at, 1)
      return
    }
    const row = rows.find((entry) => entry.id === body.id)
    if (route === '/api/agents/add') {
      // A create takes the posted fields and the route's own defaults for the
      // ones it was not sent — the same shape the real store answers with.
      const modelId = typeof body.modelId === 'number' ? body.modelId : null
      rows.push({
        id: String(body.id ?? ''),
        label: String(body.label ?? ''),
        modelId,
        modelName: modelId === null ? null : `model-${String(modelId)}`,
        readonly: false,
        deletable: true,
        mcpEnable: body.mcpEnable === true,
        lspEnable: body.lspEnable === true,
        systemMessage: typeof body.systemMessage === 'string' ? body.systemMessage : '',
        maxToolIteration:
          typeof body.maxToolIteration === 'number'
            ? body.maxToolIteration
            : (caps.minToolIteration ?? null),
      })
      return
    }
    if (!row) return
    Object.assign(row, body)
    // The store resolves the model's name; a client that showed its own guess
    // instead of the answer would not be re-baselining.
    if ('modelId' in body) {
      row.modelName = body.modelId == null ? null : `model-${String(body.modelId)}`
    }
  }

  const unwrap = (answer: RouteAnswer | undefined): Response | Promise<Response> | undefined => {
    if (answer === undefined) return undefined
    if (typeof answer === 'function') return answer()
    if (Array.isArray(answer)) return unwrap(answer.shift())
    if ('agents' in (answer as AgentsPayload)) return jsonResponse(answer)
    return answer as Response
  }

  vi.stubGlobal(
    'fetch',
    vi.fn(async (url: unknown, init?: RequestInit) => {
      const key = String(url)
      const method = init?.method ?? 'GET'
      const body =
        typeof init?.body === 'string' ? (JSON.parse(init.body) as Record<string, unknown>) : {}
      calls.push({ url: key, method, body })
      const route = key.split('?')[0] ?? key
      if (method === 'GET' && route === '/api/agents') return readAnswer()
      if (method === 'GET' && route === '/api/servers') {
        return (options.servers ?? (() => jsonResponse(serversBody())))()
      }
      if (method === 'GET' && route === '/api/config') {
        return jsonResponse({ models: [], store: { usable: true, sentence: null } })
      }
      if (route.startsWith('/api/agents/')) {
        const override = unwrap(options.saves?.[route])
        if (override !== undefined) return override
        applyWrite(route, body)
        return listAnswer()
      }
      return jsonResponse({})
    }),
  )
  return calls
}

/** The POSTs among the recorded calls, with their parsed bodies. */
export function agentPosts(calls: readonly RecordedCall[]): [string, Record<string, unknown>][] {
  return calls.filter((call) => call.method === 'POST').map((call) => [call.url, call.body])
}

/** How many POSTs name this route. */
export function postCount(calls: readonly RecordedCall[], route: string): number {
  return calls.filter((call) => call.method === 'POST' && call.url.includes(route)).length
}

/** Back to a closed card over an empty cache, with no folder or agent remembered. */
export function resetAgents(): void {
  useAgentsStore.setState({
    current: null,
    notice: null,
    dialogOpen: false,
    draft: null,
    sectionKey: null,
    creation: null,
    pendingDeleteId: null,
    writeRefusal: null,
    readError: null,
    reading: false,
  })
  useSettingsStore.setState({ open: false, section: 'servers' })
  useWorkspaceStore.setState({ workspace: '/w/demo', field: '/w/demo', booted: true })
  queryClient.clear()
  window.sessionStorage.clear()
  window.localStorage.clear()
}
