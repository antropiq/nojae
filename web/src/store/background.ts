// The tab's view of "a background lot is running on my workspace".
//
// The lot itself runs on the server; this slice only holds what the launch
// dialog and the status dialog read: the latest progress answer for the
// workspace the tab is on, plus the two writes (launch, stop). One workspace
// is one view — a tab that switches workspace re-reads, and two workspaces'
// states never share a field.
//
// The progress read is polled while the status dialog is open: a plain
// interval, because the read is the server's one cheap locked-dict answer and
// nothing else needs it cached. The interval stops when the dialog closes.
//
// The dialog's own flag lives here beside the view it shows, so the button's click
// opens it and its close takes the poll down — no second owner of that pair.

import { create } from 'zustand'

import { useWorkspaceStore } from './workspace'
import {
  EndpointRefusal,
  apiGet,
  apiSend,
  parseResponse,
  withWorkspace,
} from '../shared/api/client'
import {
  batchBackgroundLaunchAnswer,
  batchBackgroundProgressPayload,
  type BatchBackgroundLaunchAnswer,
  type BatchBackgroundProgressPayload,
} from '../shared/api/schema/batch'
import { queryClient } from '../app/query-client'
import { queryKeys } from '../shared/api/keys'
import { SESSION_REFUSAL, sessionHeaders, tabSessionId } from '../shared/api/tab-session'
import type { AgentsPayload } from '../shared/api/schema/agents'
import { useAgentsStore } from './agents'
import { useBatchStore } from './batch'
import { hubAllowlists } from './hubs'

/** The status dialog's poll interval — a short tick the user can watch move. */
export const BACKGROUND_POLL_MS = 2000

export interface BackgroundLaunchRequest {
  prefix: string
  dir: string
}

/** What the launch answered with, or the refusal's sentence. */
export type BackgroundLaunchResult =
  { ok: true; answer: BatchBackgroundLaunchAnswer } | { ok: false; sentence: string }

export interface BackgroundStore {
  /** The workspace the latest progress answer belongs to, or null before the first read. */
  progressWorkspace: string | null
  /** The latest progress answer for `progressWorkspace`, or null. */
  progress: Extract<BatchBackgroundProgressPayload, { running: true }> | null
  /** The status dialog's own flag: the button's click is what raises it. */
  statusOpen: boolean
  /** The workspace the dialog was raised on: the poll asks about it, not the tab's
   * folder as it drifts. */
  statusWorkspace: string | null
  /** A Stop is in flight: the button stays inert until the re-read answers. */
  stopping: boolean
  /** Start the status dialog's poll: one immediate read, then every ~2 s. */
  startPolling: (workspace: string) => void
  /** Stop the poll — the status dialog closing is the moment. */
  stopPolling: () => void
  /** One progress read for the named workspace; the store keeps the answer. */
  refresh: (workspace: string) => Promise<void>
  /** Post the launch route with the pins the tab holds. */
  launchBackground: (request: BackgroundLaunchRequest) => Promise<BackgroundLaunchResult>
  /** Post the stop route for the named workspace; idempotent. */
  stopBackground: (workspace: string) => Promise<void>
  /** Open the status dialog for the named workspace: the flag, then the poll. */
  openStatusDialog: (workspace: string) => void
  /** Close it, and take the poll down with it. */
  closeStatusDialog: () => void
}

// The pins only this tab knows: the agent the composer's dropdown shows, the
// conversation's connector allowlists, the chosen lot's big picture, and the
// lot itself. A pin the tab cannot hold is refused before anything is posted —
// the server's answer would only repeat what this tab already knows.
function launchBody(request: BackgroundLaunchRequest): Record<string, unknown> | null {
  const payload = queryClient.getQueryData<AgentsPayload>(queryKeys.agents())
  const agentId = useAgentsStore.getState().current
  if (!payload || !agentId) return null
  const listing = useBatchStore.getState().listing
  return {
    agentMode: agentId,
    ...hubAllowlists(),
    ...(listing?.lot?.text ? { batchContext: listing.lot.text } : {}),
    prefix: request.prefix.trim(),
    dir: request.dir.trim(),
  }
}

let pollTimer: ReturnType<typeof setInterval> | null = null

export const useBackgroundStore = create<BackgroundStore>()((set, get) => ({
  progressWorkspace: null,
  progress: null,
  statusOpen: false,
  statusWorkspace: null,
  stopping: false,

  startPolling: (workspace) => {
    get().stopPolling()
    void get().refresh(workspace)
    pollTimer = setInterval(() => void get().refresh(workspace), BACKGROUND_POLL_MS)
  },

  // Raised on the workspace named: the dialog watches the lot that is running
  // there, and the poll follows that name rather than the tab's folder.
  openStatusDialog: (workspace) => {
    set({ statusOpen: true, statusWorkspace: workspace })
    get().startPolling(workspace)
  },

  closeStatusDialog: () => {
    get().stopPolling()
    set({ statusOpen: false, statusWorkspace: null })
  },

  stopPolling: () => {
    if (pollTimer !== null) {
      clearInterval(pollTimer)
      pollTimer = null
    }
  },

  // One read for the workspace named: the store holds a single view, so the
  // answer records the workspace it belongs to — a reader of another
  // workspace's view never mistakes one answer for the other's.
  refresh: async (workspace) => {
    try {
      const body = await parseResponse(
        batchBackgroundProgressPayload,
        await apiGet(withWorkspace('/api/batch/background/progress', workspace)),
      )
      set({
        progressWorkspace: workspace,
        progress: body.running ? body : null,
      })
    } catch {
      // A blip must not blink the status dialog's view away: the last answer
      // stays until the next one lands.
    }
  },

  launchBackground: async (request) => {
    const body = launchBody(request)
    if (!body) {
      return {
        ok: false,
        sentence:
          'Batch mode runs in the agent selected in the WorkBench dropdown, but ' +
          'the agent list could not be read or the selection names a row the ' +
          'list no longer holds — the lot cannot launch without an agent to run it.',
      }
    }
    // The launch names the launching tab like the chat pair does: the server
    // refuses a tab with a reply streaming, which only its session id can say.
    const session = await tabSessionId()
    if (!session) return { ok: false, sentence: SESSION_REFUSAL }
    const workspace = useBatchStore.getState().pinnedWorkspace
    try {
      const answer = parseResponse(
        batchBackgroundLaunchAnswer,
        await apiSend(
          withWorkspace('/api/batch/background/launch', workspace),
          body,
          'POST',
          sessionHeaders(session),
        ),
      )
      await get().refresh(answer.workspace)
      return { ok: true, answer }
    } catch (exc) {
      if (exc instanceof EndpointRefusal) return { ok: false, sentence: exc.message }
      throw exc
    }
  },

  stopBackground: async (workspace) => {
    const session = await tabSessionId()
    if (!session || get().stopping) return
    set({ stopping: true })
    try {
      await apiSend(
        withWorkspace('/api/batch/background/stop', workspace),
        undefined,
        'POST',
        sessionHeaders(session),
      )
    } finally {
      set({ stopping: false })
    }
    await get().refresh(workspace)
  },
}))

// The composer's button follows the tab's folder, and the WorkBench never
// subscribes to this slice: the slice re-reads on every landing on a new
// workspace, so a tab that moves off a lot's workspace drops back to the idle
// icon and one landing on a workspace with its own lot shows **that** lot.
useWorkspaceStore.subscribe((state) => {
  if (!state.workspace) return
  void useBackgroundStore.getState().refresh(state.workspace)
})
