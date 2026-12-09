// The code pane's **gesture slot**: the language server's last answer to one
// deliberate act — `Ctrl`+click, `F12`, a hover, a Find-usages request.
//
// It lives here rather than in the pane because the three Monaco providers, the
// pane's `F12` command and the Ctrl-hover underline all ask a question and all read
// the same one answer. Kept in a component it would be a second copy of it.
//
// Four rules hold it together:
//
//   * **One request per gesture.** No polling, no debounce, no queue, and no retry
//     of anything but the cold-server case below.
//   * **One answer, and the newest gesture owns it.** The token is stamped on send
//     and checked on arrival, so an older in-flight answer is dropped on purpose: it
//     belongs to a question nobody is asking any more.
//   * **A cold server answers `starting`, and the browser retries once.** One short
//     delay, one second attempt, then stop — never a loop, and never a retry of a
//     `no_server` answer.
//   * **No server is a quiet answer.** A `server: null` envelope, a policy refusal
//     and an unreachable API all store the hub's reason and raise no notice: the
//     feature degrades to the status quo, never to an error. The notice stack stays
//     reserved for write refusals.
//
// Two other slots ask the same route and are deliberately **not** this one:
// `store/editor-status.ts` (the bar's server field) and `store/diagnostics.ts` (the
// analysis loop). Both are asked on every buffer switch, so a read travelling this
// path would discard a definition request the user is waiting on. Each has its own
// token for that reason, and this contract is left exactly as it documents itself.
//
// The allowlist is **read, never owned**: the Tools panel's switches are the hub
// slice's `lsp.enabled`, and this module sends the ids that are on. Two switches for
// one server would drift, and a server switched off in the panel has to be a dead
// gesture here too — that is the shared-server rule. A failed snapshot
// (`loaded: false`) sends no filter at all, so a panel that could not load does not
// blind the pane. A locked conversation's frozen set is what travels: the panel is
// already frozen, and nothing here reads `locked` or tries to unfreeze it.
//
// The browser never speaks LSP: the actions named here are the app's own vocabulary,
// and no LSP method name appears in this file.
//
// A **new working location** clears the slot the way the buffers and the search
// results are cleared — a store subscription to the folder, no registry an import
// can forget. The last answer and any request in flight go with it, because a
// location that no longer exists makes every one of them a lie.

import { create } from 'zustand'

import { postLspQuery } from '../../../shared/api/lsp'
import { EndpointRefusal } from '../../../shared/api/client'
import { tr } from '../../../shared/i18n'
import {
  lspQueryEnvelope,
  type LspQueryEnvelope,
  type LspQueryInput,
} from '../../../shared/api/schema/lsp'
import { useHubStore } from '../../../store/hubs'
import { useWorkspaceStore } from '../../../store/workspace'

/** How long the one `starting` retry waits: short enough that a `Ctrl`+click on a
 * cold project still feels like a gesture, long enough that a lazy server's spawn
 * has begun. */
export const STARTING_RETRY_DELAY_MS = 500

/** The three questions a gesture asks. The other actions the route answers
 * (`status`, `diagnostics`) each have their own owner and their own slot. */
export type GestureAction = 'definition' | 'hover' | 'references'

/** What one gesture asks. The position is already 0-based: the `-1` happened in
 * `../monaco-lsp.ts`. */
export interface GestureRequest {
  action: GestureAction
  path: string
  line?: number
  character?: number
  /** The buffer's text, and only when the buffer is dirty — the hub reads the file
   * otherwise, which keeps the common case cheap. */
  text?: string
}

export interface EditorLspSnapshot {
  /** The last gesture's envelope, in the wire's own shape, or `null`. */
  answer: LspQueryEnvelope | null
}

export interface EditorLspStore extends EditorLspSnapshot {
  /** One gesture: ask, store the answer, hand it back. `null` means the answer was
   * overtaken — a newer gesture, or a working-location switch, moved past it. */
  query: (request: GestureRequest) => Promise<LspQueryEnvelope | null>
  /** Forget everything, including a request in flight. */
  clear: () => void
}

// The answer above is filled by one gesture, so it has its own token: a newer gesture
// must not be painted over by an older answer. Stamped on send, checked on arrival,
// bumped by `clear()`.
let answerToken = 0

function delay(ms: number): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, ms))
}

// The conversation-scoped allowlist, read from the Tools panel's own state — the same
// rule the status field and the diagnostics loop read, from the same single source,
// so the three cannot drift. `null` means "send no filter".
function allowedServerIds(): string[] | null {
  const lsp = useHubStore.getState().lsp
  if (!lsp.loaded) return null
  return Object.keys(lsp.enabled).filter((id) => lsp.enabled[id] === true)
}

// The body the route takes: the action, the path, the position when the gesture has
// one, the buffer's text when it is dirty, and the panel's allowlist when it loaded.
// Nothing else travels: a mode narrows the conversation, never the pane, and a
// running lot disables the switches rather than the reading of code — neither has a
// field in this body, and neither may grow one.
function bodyFor(request: GestureRequest): LspQueryInput {
  const { action, path, line, character, text } = request
  const allowed = allowedServerIds()
  return {
    action,
    path,
    ...(Number.isInteger(line) && Number.isInteger(character) ? { line, character } : {}),
    ...(typeof text === 'string' ? { text } : {}),
    ...(allowed === null ? {} : { lspEnabled: allowed }),
  }
}

// The quiet envelope for a request that never produced one: an unreachable API, a
// refusal, a body that was not JSON. The wire's own shape, so every caller treats
// "no answer" and "no server" the same way.
function quietAnswer(action: GestureAction, reason: string): LspQueryEnvelope {
  return { status: 'no_server', server: null, reason, action, result: null }
}

// One request, one answer. A failure is the quiet envelope rather than a throw: a
// provider must never see an exception, and the pane must never see a notice for a
// gesture that simply had nothing to say.
async function post(body: LspQueryInput): Promise<LspQueryEnvelope> {
  const action = body.action as GestureAction
  try {
    const payload = await postLspQuery(useWorkspaceStore.getState().workspace, body)
    const parsed = lspQueryEnvelope.safeParse(payload)
    if (!parsed.success) return quietAnswer(action, tr('editor.notices.queryAnsweredNothing'))
    return parsed.data
  } catch (exc) {
    if (exc instanceof EndpointRefusal) {
      // The route's own sentence when it has one: what a policy says about a
      // protected file is the hub's wording, not ours.
      const detail = (exc.body as { detail?: unknown } | null)?.detail
      return quietAnswer(
        action,
        typeof detail === 'string' && detail
          ? detail
          : tr('editor.notices.requestRefused', { status: exc.status }),
      )
    }
    return quietAnswer(action, tr('editor.notices.apiUnreachableLower'))
  }
}

export const useEditorLspStore = create<EditorLspStore>()((set) => ({
  answer: null,

  query: async (request) => {
    const askedAt = ++answerToken
    const body = bodyFor(request)
    let answer = await post(body)
    if (askedAt !== answerToken) return null
    if (answer.status === 'starting') {
      await delay(STARTING_RETRY_DELAY_MS)
      if (askedAt !== answerToken) return null
      answer = await post(body)
      if (askedAt !== answerToken) return null
    }
    set({ answer })
    return answer
  },

  clear: () => {
    answerToken += 1
    set({ answer: null })
  },
}))

// A working-location switch clears the gesture slot with the buffers: paths relative
// to a root that no longer exists are a lie, and an answer still in flight for one of
// them must not land afterwards.
let lastWorkspace = useWorkspaceStore.getState().workspace

useWorkspaceStore.subscribe((state) => {
  if (state.workspace === lastWorkspace) return
  lastWorkspace = state.workspace
  useEditorLspStore.getState().clear()
})
