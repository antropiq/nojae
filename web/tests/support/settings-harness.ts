// The shared harness for the Settings dialog's Servers section.
//
// The section reads the install's connection tree through Query and writes it back
// through mutations, so every case here drives a stubbed `fetch` answering the eight
// routes. The tree the stub holds is **stateful**: a write mutates the rows and
// answers with the whole envelope, because an answer that ignored the body would let
// a re-baseline bug pass — the dialog would look correct while posting the same bytes
// twice. The hub routes answer the same way, marking the ids they were sent active.

import { vi } from 'vitest'

import { queryClient } from '../../src/app/query-client'
import type {
  ConnectionCaps,
  ConnectionModel,
  ConnectionPayload,
  ConnectionServer,
} from '../../src/shared/api/schema/config'
import { useHubStore } from '../../src/store/hubs'
import { useSettingsStore } from '../../src/store/settings'
import { useWorkspaceStore } from '../../src/store/workspace'

export const CAPS: ConnectionCaps = { samplerRanges: {}, reasoningLevels: [] }

export function modelRow(
  id: number,
  name: string,
  extra: Partial<ConnectionModel> = {},
): ConnectionModel {
  return {
    id,
    serverId: 1,
    name,
    sysPrompt: '',
    temperature: null,
    topP: null,
    topK: null,
    minP: null,
    repeatPenalty: null,
    presencePenalty: null,
    reasoning: null,
    supportsVision: false,
    ...extra,
  }
}

export function serverRow(
  id: number,
  name: string,
  url: string,
  apiKey: string,
  models: ConnectionModel[],
): ConnectionServer {
  return { id, name, url, apiKey, models }
}

/** The two-server tree every case starts from. */
export function tree(): ConnectionServer[] {
  return [
    serverRow(1, 'Local', 'http://x/v1', 'k', [modelRow(10, 'alpha')]),
    serverRow(2, 'Cloud', 'https://y/v1', '', []),
  ]
}

export function jsonResponse(body: unknown, ok = true, status = 200): Response {
  return { ok, status, json: async () => body } as Response
}

/** The read's envelope, and the envelope every write answers with. */
export function envelope(
  servers: readonly ConnectionServer[],
  caps: ConnectionCaps = CAPS,
): ConnectionPayload {
  return {
    // The payload's arrays are mutable by contract, and the fake store hands out its
    // own live rows, so the copy is the one place that says "this is a snapshot".
    servers: [...servers],
    caps,
    unassigned: { agentsWithoutModel: 0, agents: 4 },
  }
}

/** The catalogue `GET /api/config` answers from the same rows, so the band's "no
 * model is configured" line and the composer's dropdown follow a write. */
function configBody(servers: readonly ConnectionServer[]) {
  return {
    models: servers.flatMap((server) =>
      server.models.map((model) => ({
        id: model.id,
        name: model.name,
        serverId: server.id,
        serverName: server.name,
      })),
    ),
    store: { usable: true, sentence: null },
  }
}

/** The boot block `GET /api/health` answers with — this run's flags, which are the
 * only settings a restart is needed for. The numbers are the app's own defaults; a
 * case that wants a flag on says so. */
export function healthBody(
  boot: Record<string, unknown> = {},
  certificate: Record<string, unknown> = {},
): Record<string, unknown> {
  return {
    status: 'ok',
    // A run booted without a credential: no sign-in is asked for.
    requiresAuth: false,
    boot: {
      host: '127.0.0.1',
      llmDebug: false,
      networkMaxRetry: 3,
      networkWaitFor: 10,
      lastSentMessageBuffer: 200,
      port: 8001,
      https: false,
      ...boot,
    },
    // A run that is not serving TLS has no certificate to report on.
    certificate: { expiresOn: null, daysLeft: null, warning: null, ...certificate },
  }
}

/** One hub declaration's rows, as the route spells them. */
function hubRows(kind: 'mcp' | 'lsp', override: unknown) {
  if (override) return override
  return kind === 'mcp'
    ? { installed: true, connectors: [], externalsError: null }
    : { installed: true, servers: [], serversError: null }
}

/** A hub write's answer: the same rows, with the sent ids active and the rest not. */
function hubWriteAnswer(kind: 'mcp' | 'lsp', override: unknown, enabled: string[]) {
  const body = hubRows(kind, override) as {
    connectors?: { id: string }[]
    servers?: { id: string }[]
  }
  const on = new Set(enabled)
  if (kind === 'mcp') {
    return {
      ...body,
      connectors: (body.connectors ?? []).map((row) => ({ ...row, active: on.has(row.id) })),
    }
  }
  return {
    ...body,
    servers: (body.servers ?? []).map((row) => ({ ...row, active: on.has(row.id) })),
  }
}

export interface RecordedCall {
  url: string
  method: string
  body?: unknown
}

export interface StubOptions {
  /** The answer of `GET /api/servers`. A case swaps it for a refusal, a dead link,
   * or a promise it releases by hand. */
  servers?: () => Response | Promise<Response>
  /** The answer of `GET /api/config`. A case swaps it for the store's own refusal —
   * 422 with the sentence naming its path — or for a catalogue with no model in it. */
  config?: () => Response | Promise<Response>
  /** The answer of `GET /api/health` — reachability and this run's boot flags. */
  health?: () => Response | Promise<Response>
  /** The answer of `POST /api/restart` — a case swaps it for a refusal. */
  restart?: () => Response | Promise<Response>
  /** The rows the fake store keeps. A write mutates this array. */
  store?: ConnectionServer[]
  /** The answer of `GET /api/models` — the live listing of one endpoint. */
  models?: () => Response | Promise<Response>
  /** The rows `GET /api/mcp` answers, or a whole answer for a case about a refusal. */
  mcp?: unknown
  /** The answer of `GET /api/mcp` itself, when the point is how the route answered. */
  mcpAnswer?: () => Response | Promise<Response>
  lsp?: unknown
  /** Overrides for one connection write route. A case that wants a write to fail, or
   * to answer by hand, says so here; the route's own store mutation is skipped. */
  saves?: Record<string, (body: Record<string, unknown>) => Response | Promise<Response>>
}

/** Records every request the dialog makes and answers the eight connection routes. */
export function stubSettingsRoutes(options: StubOptions = {}): RecordedCall[] {
  const store = options.store ?? tree()
  const serversAnswer = options.servers ?? (() => jsonResponse(envelope(store)))
  const configAnswer = options.config ?? (() => jsonResponse(configBody(store)))
  const healthAnswer = options.health ?? (() => jsonResponse(healthBody()))
  const restartAnswer = options.restart ?? (() => jsonResponse({ ok: true }))
  const calls: RecordedCall[] = []

  const writeServer = (body: Record<string, unknown>) => {
    const row = body.id == null ? null : store.find((entry) => entry.id === body.id)
    if (row) {
      Object.assign(row, { name: body.name, url: body.url, apiKey: body.apiKey })
      return
    }
    store.push(serverRow(3, String(body.name), String(body.url), String(body.apiKey ?? ''), []))
  }

  const writeModel = (body: Record<string, unknown>) => {
    const models = store[0]?.models ?? []
    const row = body.id == null ? undefined : models.find((entry) => entry.id === body.id)
    if (row) {
      // The fake store keeps only the columns a model row owns, exactly as the real
      // one does: the id and the parent are its own, never the browser's to set.
      const held = row as unknown as Record<string, unknown>
      const own = { id: held.id, serverId: held.serverId }
      for (const key of Object.keys(body)) delete held[key]
      Object.assign(held, body, own)
      return
    }
    models.push(
      modelRow(12, String(body.name), {
        temperature: (body.temperature as number | null | undefined) ?? null,
      }),
    )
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
      if (method === 'GET' && route === '/api/servers') return serversAnswer()
      if (method === 'GET' && route === '/api/config') return configAnswer()
      if (method === 'GET' && route === '/api/health') return healthAnswer()
      if (method === 'POST' && route === '/api/restart') return restartAnswer()
      if (method === 'GET' && route === '/api/models') {
        return options.models ? options.models() : jsonResponse({ models: [] })
      }
      if (route === '/api/mcp' || route === '/api/lsp') {
        const kind = route === '/api/mcp' ? 'mcp' : 'lsp'
        const override = kind === 'mcp' ? options.mcp : options.lsp
        if (method === 'GET' && kind === 'mcp' && options.mcpAnswer) return options.mcpAnswer()
        if (method === 'POST') {
          // A case that wants the activation write to fail says so here, the same way
          // it fails a connection write.
          const saveOverride = options.saves?.[route]
          if (saveOverride) return saveOverride(body)
          return jsonResponse(
            hubWriteAnswer(kind, override, (body.enabled as string[] | undefined) ?? []),
          )
        }
        return jsonResponse(hubRows(kind, override))
      }
      // A case that wants a write to fail, or to answer by hand, says so here.
      const saveOverride = options.saves?.[route]
      if (saveOverride) return saveOverride(body)
      if (route === '/api/servers/add' || route === '/api/servers/save') {
        writeServer(body)
        return jsonResponse(envelope(store))
      }
      if (route === '/api/servers/delete') {
        const at = store.findIndex((entry) => entry.id === body.id)
        if (at < 0) {
          // The store's own answer for an id that names no row — the browser was
          // working from a list that has since changed.
          return jsonResponse(
            {
              detail: `no row with id ${String(body.id)} — it cannot be deleted; reload the servers.`,
            },
            false,
            404,
          )
        }
        store.splice(at, 1)
        return jsonResponse(envelope(store))
      }
      if (route === '/api/models/add' || route === '/api/models/save') {
        writeModel(body)
        return jsonResponse(envelope(store))
      }
      if (route === '/api/models/delete') {
        for (const server of store) {
          const at = server.models.findIndex((entry) => entry.id === body.id)
          if (at >= 0) server.models.splice(at, 1)
        }
        return jsonResponse(envelope(store))
      }
      return jsonResponse({})
    }),
  )
  return calls
}

/** The POSTs among the recorded calls, with their parsed bodies. */
export function posts(calls: readonly RecordedCall[]): [string, Record<string, unknown>][] {
  return calls
    .filter((call) => call.method === 'POST')
    .map((call) => [call.url, (call.body ?? {}) as Record<string, unknown>])
}

/** The first POST to a route, as `[url, body]`, or undefined. */
export function postFor(
  calls: readonly RecordedCall[],
  route: string,
): [string, Record<string, unknown>] | undefined {
  return posts(calls).find(([url]) => url.includes(route))
}

/** How many POSTs name this route. */
export function postCount(calls: readonly RecordedCall[], route: string): number {
  return posts(calls).filter(([url]) => url.includes(route)).length
}

/** How many GETs name this route. */
export function getCalls(calls: readonly RecordedCall[], route: string): RecordedCall[] {
  return calls.filter((call) => call.method === 'GET' && call.url.split('?')[0] === route)
}

/** The declaration file's report, the way the workspace read adopts it. A case that
 * wants a state says so; the reset leaves none, which is "no read has answered". */
export function setMcpSettings(state: string | null, error: string | null = null): void {
  useWorkspaceStore.setState({
    mcpSettings: state ? { state, path: null, error } : null,
  })
}

/** Back to a closed dialog over an empty cache, with no folder remembered. */
export function resetSettings(workspace = '/w/demo'): void {
  useSettingsStore.setState({
    open: false,
    section: 'servers',
    detailTab: 'settings',
    selectedServerId: null,
    selectedModelId: null,
    serverDraft: null,
    modelDraft: null,
    expandedServers: [],
    fetchedModelIds: {},
    fetchedModelsErrors: {},
    listingKey: null,
    pendingDelete: null,
    focusTreeRowId: null,
    writeError: null,
    mcpActivated: [],
    lspActivated: [],
    hubWriting: { mcp: false, lsp: false },
  })
  useWorkspaceStore.setState({ workspace, booted: true, mcpSettings: null })
  useHubStore.setState({
    mcp: {
      connectors: [],
      enabled: {},
      loaded: false,
      locked: false,
      restarting: false,
      error: null,
    },
    lsp: { servers: [], enabled: {}, loaded: false, locked: false, restarting: false, error: null },
  })
  queryClient.clear()
  window.sessionStorage.clear()
  window.localStorage.clear()
}
