// The Editor status bar's server field: the stateful half of one question —
// *which language server answers for the buffer on screen?*
//
// It is **wiring, not invention**: `POST /api/lsp/query`'s `status` action is
// answered by the hub from its own state, sends no request to a server and spawns
// none, and applies the same server choice the Ctrl+click path uses. Only the
// reading of that one action is new.
//
// Why its own state and its own token instead of the LSP gesture slot:
//
//   * the gesture slot keeps **one** answer for one *gesture*, and a newer gesture
//     drops an older one's in-flight answer on purpose. That is right for Ctrl+click
//     and wrong here: a status read fired on every buffer switch travelling that path
//     would discard a definition request the user is waiting on. So the bar's reads
//     have their own slot and their own token, and the gesture contract is left as it
//     documents itself.
//   * the answer is **keyed by the path it was asked about**: there is no "last
//     buffer" residue. A stored answer describing any other path is not an answer to
//     that question, so an answer for the buffer just left can never be shown against
//     the one that replaced it. The stored pair is also cleared the moment the active
//     buffer changes, in the same tick the switch happens.
//   * **its reads are quiet.** A refusal, an unreachable API, a hub that is not
//     there: each stores one short reason in the field and raises nothing. The notice
//     stack stays reserved for write refusals.
//
// It is asked only when the buffer on screen changes (a tab switch, an open, a close
// that reveals its neighbour) and once on the first mount. Never per keystroke, never
// on a timer: typing does not change which server answers a path. The trigger is
// armed once here rather than in a component's effect: the bar is a lazy subtree that
// mounts and unmounts, and a second reader must not arm a second watcher.

import { create } from 'zustand'

import { tr } from '../shared/i18n'
import { postLspQuery } from '../shared/api/lsp'
import { EndpointRefusal } from '../shared/api/client'
import { lspQueryEnvelope, type LspQueryEnvelope } from '../shared/api/schema/lsp'
import { activeBufferPathOf, useEditorStore } from './editor'
import { useHubStore } from './hubs'
import { useWorkspaceStore } from './workspace'

/** What the field says when there is no buffer on screen at all.
 *
 * One short form for the three shapes that have no buffer and no server: no tab
 * open, a diff tab, a preview tab. The bar says so rather than showing the last
 * file's answer; "silence is a sentence, not an absence". */
export function noBufferText(): string {
  return tr('editor.status.noBuffer')
}

/** The fallback for an envelope that named no reason.
 *
 * Only reachable for a malformed answer — every real quiet answer carries the hub's
 * own sentence — but the field must never go blank when it cannot determine the
 * server (it never invents a state). */
export function unknownServerText(): string {
  return tr('editor.status.unknownServer')
}

export interface EditorStatusSnapshot {
  /** The path the answer below is about, and the answer itself in the wire's own
   * shape. A pair, not two independent values: they are only meaningful together. */
  path: string | null
  answer: LspQueryEnvelope | null
}

export interface EditorStatusStore extends EditorStatusSnapshot {
  ask: (path: string | null) => Promise<LspQueryEnvelope | null>
  clear: () => void
}

// The answer above is keyed by one question, so it has its own token: a newer read
// (or a buffer switch) must not be painted over by an older answer.
let answerToken = 0

// The quiet envelope for a read that never produced one: an unreachable API, a
// refusal, a body that was not JSON. The wire's own shape, so every caller treats
// "no answer" and "no server" alike — and one short reason, because the field has
// room for one clause.
function quietAnswer(reason: string): LspQueryEnvelope {
  return { status: 'no_server', server: null, reason, action: 'status', result: null }
}

// The hub's sentence as the field shows it: the hub's own words, trimmed, with no
// sentence of ours composed beside them — one source of phrasing, so the bar says
// what the `Ctrl`+click path would say.
function shortReason(reason: unknown): string {
  if (typeof reason !== 'string') return ''
  return reason.trim().replace(/\.$/, '')
}

// The buffer on screen, or null. A diff tab and a preview tab are records but not
// *buffers*: they have no live text a server could analyse, so they answer null here
// and the field says `noBufferText()`. The tab's kind is the record's own — read
// here, never re-derived from the key's prefix. The question itself is spelled once,
// in `store/editor.ts`, because this field and the diagnostics readouts ask it
// together, and two spellings is how one of them starts describing the tab just left.
function activeBufferPath(): string | null {
  return activeBufferPathOf(useEditorStore.getState())
}

// The conversation-scoped allowlist, read from the Tools panel's own state — the same
// rule the LSP gesture path reads, from the same single source, so the two cannot
// drift: `null` means "send no filter" (a failed snapshot must not blind the pane),
// otherwise the ids whose switch is on. A server switched off in the panel must not be
// named here as answering.
function allowedServerIds(): string[] | null {
  const lsp = useHubStore.getState().lsp
  if (!lsp.loaded) return null
  return Object.keys(lsp.enabled).filter((id) => lsp.enabled[id] === true)
}

export const useEditorStatusStore = create<EditorStatusStore>()((set, get) => ({
  path: null,
  answer: null,

  // Forget the stored pair, including any read in flight: the token moves, so an
  // answer that arrives afterwards is dropped rather than shown.
  clear: () => {
    answerToken += 1
    set({ path: null, answer: null })
  },

  // Ask about one path and store the answer keyed by it. An answer a newer read (or
  // a buffer switch) has overtaken is dropped rather than stored: it belongs to a
  // question nobody is asking any more.
  ask: async (path) => {
    if (!path) {
      get().clear()
      return null
    }
    const askedAt = ++answerToken
    const allowed = allowedServerIds()
    let answer: LspQueryEnvelope
    try {
      answer = parseEnvelope(
        await postLspQuery(useWorkspaceStore.getState().workspace, {
          action: 'status',
          path,
          ...(allowed === null ? {} : { lspEnabled: allowed }),
        }),
      )
    } catch (exc) {
      answer = quietAnswer(refusalSentence(exc))
    }
    if (askedAt !== answerToken) return null
    set({ path, answer })
    return answer
  },
}))

function parseEnvelope(payload: unknown): LspQueryEnvelope {
  const parsed = lspQueryEnvelope.safeParse(payload)
  return parsed.success ? parsed.data : quietAnswer(tr('editor.notices.queryAnsweredNothing'))
}

// The field never throws and never raises: an unreachable API and a refused request
// are each one short clause in the field, and the route's own sentence when it has
// one.
function refusalSentence(exc: unknown): string {
  if (exc instanceof EndpointRefusal) {
    const detail = (exc.body as { detail?: unknown } | null)?.detail
    return (
      typeof detail === 'string' && detail
        ? detail
        : tr('editor.notices.requestRefused', { status: exc.status })
    )
  }
  return tr('editor.notices.apiUnreachableLower')
}

/** The field's text — the one place the wording lives, because a chain of template
 * branches would be three copies of one rule. `''` only in the window between a
 * buffer appearing and its answer landing; every settled answer fills the field, a
 * failure included. */
export function serverLabelOf(state: EditorStatusSnapshot, bufferPath: string | null): string {
  if (bufferPath === null) return noBufferText()
  // Keyed: an answer about another path is not an answer about this one.
  if (state.path !== bufferPath || !state.answer) return ''
  if (state.answer.status === 'ok' && state.answer.server) return state.answer.server
  return shortReason(state.answer.reason) || unknownServerText()
}

/** What the field says for whatever buffer is on screen right now. */
export function serverLabel(): string {
  return serverLabelOf(useEditorStatusStore.getState(), activeBufferPath())
}

// The one trigger: the buffer on screen changing (a tab switch, an open, a close that
// reveals its neighbour), plus the first arm. It watches the *path*, not the record,
// so typing does not ask again.
//
// Armed once for the process and returned as a disposer: the bar is a lazy subtree
// that mounts and unmounts, so N readers must not make N watchers, and a component
// that goes away must not leave a subscription it cannot account for. The answer
// belongs to the store rather than to whichever component asked for it first — a
// watcher tied to that component would stop the field answering the moment it
// unmounted.
let subscription: (() => void) | null = null

export function armEditorStatusWatch(): () => void {
  if (!subscription) {
    let current = activeBufferPath()
    const unsubscribe = useEditorStore.subscribe(() => {
      const next = activeBufferPath()
      if (next === current) return
      current = next
      // Synchronous, so the field stops describing the buffer just left in the same
      // tick the switch happens — no frame in which the answer for one buffer sits
      // under another's name.
      useEditorStatusStore.getState().clear()
      if (next) void useEditorStatusStore.getState().ask(next)
    })
    subscription = () => {
      unsubscribe()
      subscription = null
    }
    if (current) void useEditorStatusStore.getState().ask(current)
  }
  return () => subscription?.()
}
