import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

import { backgroundTraceQuery } from '../src/shared/api/background'
import { EndpointRefusal } from '../src/shared/api/client'
import { queryKeys } from '../src/shared/api/keys'
import { archiveSpecification } from '../src/shared/api/planner'
import {
  batchBackgroundTracePayload,
  type BatchBackgroundTracePayload,
} from '../src/shared/api/schema/batch'
import { usePlannerStore } from '../src/store/planner'

// ---------------------------------------------------------------------------
// The browser's contract for the Planner toolbar's two verbs: the trace read the
// spy window is declared on, the archive write it hands to the connector, and
// the two prompts the toolbar raises — which are not a selection.
// ---------------------------------------------------------------------------

const WORKSPACE = '/srv/proj'

function jsonResponse(body: unknown, ok = true, status = 200): Response {
  return { ok, status, json: async () => body } as Response
}

/** Records every request and answers whatever the case hands it. */
function stubFetch(answer: (url: string, init: RequestInit) => Response) {
  const calls: { url: string; body: unknown }[] = []
  vi.stubGlobal(
    'fetch',
    vi.fn(async (url: unknown, init: unknown) => {
      const href = String(url)
      const request = init as RequestInit | undefined
      const body =
        typeof request?.body === 'string' ? (JSON.parse(request.body) as unknown) : undefined
      calls.push({ url: href, body })
      return answer(href, request ?? {})
    }),
  )
  return calls
}

const REFUSAL = 'Only a Done specification can be archived'

function tracePayload(overrides: Record<string, unknown> = {}) {
  return {
    present: true,
    workspace: WORKSPACE,
    documentation: 7,
    lot: 'Checkout',
    taskTotal: 8,
    currentTaskPosition: 2,
    status: 'running',
    frames: [
      { task: null, kind: 'frame', text: '{"event":"start"}' },
      { task: 3, kind: 'token', text: '{"event":"token"}' },
    ],
    dropped: 1,
    ...overrides,
  }
}

beforeEach(() => usePlannerStore.setState({ archivePrompt: null, spyPrompt: null }))

afterEach(() => vi.unstubAllGlobals())

describe('the trace read', () => {
  it('names the workspace-keyed entry and asks the trace route about it', async () => {
    const calls = stubFetch(() => jsonResponse({ present: false }))
    const declaration = backgroundTraceQuery(WORKSPACE)

    expect(declaration.queryKey).toEqual(queryKeys.backgroundTrace(WORKSPACE))
    // No interval in the declaration: the poll belongs to the reader that opens.
    expect(declaration).not.toHaveProperty('refetchInterval')
    const context = { queryKey: declaration.queryKey } as Parameters<typeof declaration.queryFn>[0]
    const answer = await declaration.queryFn(context)

    expect(calls.map((call) => call.url)).toEqual([
      `/api/batch/background/trace?workspace=${encodeURIComponent(WORKSPACE)}`,
    ])
    expect(answer).toEqual({ present: false })
  })

  it('parses the two arms, a frame of no task and one of a numbered task', () => {
    expect(batchBackgroundTracePayload.parse({ present: false })).toEqual({ present: false })

    const parsed: BatchBackgroundTracePayload = batchBackgroundTracePayload.parse(tracePayload())
    if (parsed.present !== true) throw new Error('the trace arm did not parse')
    expect(parsed.frames[0]?.task).toBeNull()
    expect(parsed.frames[1]?.task).toBe(3)
    expect(parsed.dropped).toBe(1)
  })

  it('refuses a trace with no frames', () => {
    expect(batchBackgroundTracePayload.safeParse(tracePayload({ frames: undefined })).success).toBe(
      false,
    )
  })
})

describe('the archive write', () => {
  it('posts the specification and answers what the connector moved it to', async () => {
    const calls = stubFetch(() => jsonResponse({ documentation: 3, status: 'archived' }))

    const answer = await archiveSpecification(WORKSPACE, 3)

    expect(calls.map((call) => call.url)).toEqual([
      `/api/planner/archive?workspace=${encodeURIComponent(WORKSPACE)}`,
    ])
    expect(calls[0]?.body).toEqual({ documentation: 3 })
    expect(answer).toEqual({ documentation: 3, status: 'archived' })
  })

  it('hands the refusal sentence back unchanged', async () => {
    stubFetch(() => jsonResponse({ detail: REFUSAL }, false, 422))

    await expect(archiveSpecification(WORKSPACE, 3)).rejects.toMatchObject({
      name: 'EndpointRefusal',
      message: REFUSAL,
    })
    // The caller renders it, so it must arrive as the app's own refusal kind.
    await expect(archiveSpecification(WORKSPACE, 3)).rejects.toBeInstanceOf(EndpointRefusal)
  })
})

describe('the two prompts', () => {
  it('are raised and lowered without touching the selection or the tree', () => {
    usePlannerStore.getState().select({ kind: 'documentation', id: 3 })
    usePlannerStore.getState().setExpandedRows(['spec:3'])

    usePlannerStore.getState().openArchivePrompt({ documentation: 3, title: 'Checkout' })
    usePlannerStore.getState().openSpyPrompt({ documentation: 3, title: 'Checkout' })

    const open = usePlannerStore.getState()
    expect(open.archivePrompt).toEqual({ documentation: 3, title: 'Checkout' })
    expect(open.spyPrompt).toEqual({ documentation: 3, title: 'Checkout' })
    expect(open.selected).toEqual({ kind: 'documentation', id: 3 })
    expect(open.rootSelected).toBe(false)
    expect(open.expanded).toEqual({ '': true, 'spec:3': true })

    open.closeArchivePrompt()
    open.closeSpyPrompt()

    const closed = usePlannerStore.getState()
    expect(closed.archivePrompt).toBeNull()
    expect(closed.spyPrompt).toBeNull()
    expect(closed.selected).toEqual({ kind: 'documentation', id: 3 })
  })
})
