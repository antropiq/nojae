// The Editor pane's diagnostics: the one question — *what does the workspace's
// language server report for this buffer?* — and the two guards that keep a wrong
// answer off the screen.
//
// The answer is `POST /api/lsp/query`'s `diagnostics` action: it syncs the document
// and then reads the hub's per-session inbox without waiting, so a cold file answers
// "not analysed yet" and a later ask answers the problems. The route and the envelope
// are untouched here; this module reads one action and shapes the three states the
// bar exists for.
//
// It has **its own state and its own token**, not the LSP gesture slot's: that one
// keeps a single answer for one *gesture* and drops an older in-flight answer on
// purpose, which is right for Ctrl+click and wrong for a refresh loop, which would
// cancel a definition request the user is waiting on.
//
// The three states, never to be confused:
//
//   * **`no_server`** — nothing will ever analyse this file, and `reason` holds the
//     hub's own sentence saying so. No items, no marks.
//   * **`unknown`** — *not analysed yet*. `analysing` says a request is in flight;
//     with no request in flight it is still unknown, never clean: an empty squiggle
//     set is a claim about the code and may only be made when an analysis was
//     actually reached.
//   * **`analysed`** — an item list, possibly empty, and that emptiness is a verdict.
//
// **The two guards**, both required and independent:
//
//   * *The client token.* Stamped on send, checked on arrival, bumped whenever the
//     buffer being asked about changes — so a late answer can never overwrite a newer
//     one, and an answer that lost its token is not stored, not painted and not
//     counted.
//   * *The answer's version.* An answer describing text older than what has already
//     been accepted for this buffer is discarded, by the rule the hub's editor module
//     states: a strictly older version loses, an equal version is the same analysis,
//     and a version either side did not give cannot be compared — so it is accepted
//     rather than guessed at. It is deliberately **not** "does the answer's version
//     equal the document's current version": the shared sync bumps that version on
//     every ask, so that comparison would call every good answer stale.
//
// A dropped answer changes nothing it cannot improve: the held verdict stays held,
// because the only answer that can be stale is older than it. `analysing` stays true
// across the drop all the same — the analysis on screen then describes text that is
// no longer there, and the honest reading is still *we do not know yet*. The next
// trigger, or the bar's own re-check, clears it.
//
// **Whole replacement.** An accepted answer's item list is stored whole, and the
// marker set is built from it by `features/editor/monaco-lsp.ts`'s
// `markersForDiagnostics` — never shaped here, and never merged with a previous set,
// which is what makes a fixed defect's underline go away. The store keeps the *answer*
// and the feature derives both renderings from it, so the number in the bar and the
// squiggles beside it are one answer's two readings and cannot disagree.
//
// **A memory keyed by path.** A model swap drops its marks with it, so an answer must
// be *re-applied* when a buffer comes back on screen rather than remembered once. Only
// a real verdict is remembered — a "not analysed yet" answer is not, or a buffer would
// never be asked about again. A buffer that leaves the strip takes its entry with it (a
// per-open-buffer cache, not a document store), and a new working location empties the
// whole memory and drops an answer still in flight.
//
// **Every answer is quiet.** No server, switched off, errored, not-yet-analysed, an
// unreachable API and a refused request are a sentence or a silence, never a notice,
// never a dialog, never an error state.
//
// **The four triggers, and no others.** A refresh happens when (1) the buffer becomes
// the one on screen, (2) edits settle after the one quiet period below, (3) a save
// completes, and (4) the user presses the bar's re-check. In particular there is **no
// interval, no poll and no timer** other than the settling one, nothing is refreshed
// while no buffer is on screen (a diff tab, a preview, an empty pane have no text to
// analyse), and a streaming chat reply is not a trigger — this is a read that stays
// legal while a reply streams.
//
// Trigger one films the pane's own notion of the active buffer, not a DOM event: a
// chip click, a tree click, an arrow key on the strip, a close that reveals its
// neighbour and a reload all change that one value. When the new buffer's analysis is
// already held the answer is *re-applied* from the memory, which asks for nothing.
//
// Triggers two and three read signals the buffer record already carries, so no second
// copy of the text, of the dirty flag or of a save's outcome exists here: `editedAt`
// rises in the store's `updateText` for a real edit only — a counter, not a second
// dirty flag, which is what a debounce needs — and `savedAt` rises in the one place a
// save is *confirmed*, so save-all, a conflict resolution and save-and-close all fire
// it while a refused save fires nothing.
//
// **The bar reads, this store answers.** The problem count and the `analysing…` word
// are the bar's *fields*, so their wording lives in the component; what lives here is
// which buffer the answer describes, and the answer itself — its `status`, its `items`
// and `analysing`, which is not a fourth state. `shownOnScreenFor` is the guard that
// keeps any field from describing a buffer that is no longer on screen.

import { create } from 'zustand'

import { postLspQuery } from '../shared/api/lsp'
import { EndpointRefusal } from '../shared/api/client'
import { tr } from '../shared/i18n'
import {
  lspQueryEnvelope,
  type LspQueryEnvelope,
  type LspQueryInput,
} from '../shared/api/schema/lsp'
import type { WireDiagnostic } from '../shared/api/schema/lsp'
import { activeBufferOf, activeBufferPathOf, useEditorStore } from './editor'
import { useHubStore } from './hubs'
import { useWorkspaceStore } from './workspace'

/** How long edits must be quiet before they are analysed.
 *
 * Named and exported because it is *the* timing constant of this feature: the
 * settling period is the only debounce, and nothing else here measures time. A test
 * may shorten it (fake timers or a smaller value).
 */
export const DIAGNOSTICS_SETTLE_MS = 400

/** One buffer's accepted analysis, remembered so a returning buffer costs no request. */
export interface HeldAnalysis {
  items: WireDiagnostic[]
  version: number | null
  suppressed: number
}

export type DiagnosticsStatus = 'unknown' | 'no_server' | 'analysed'

export interface DiagnosticsSnapshot {
  /** The buffer these fields describe, from `ask()` or `reapply()`. */
  path: string | null
  /** The three states, and no fourth. */
  status: DiagnosticsStatus
  /** The accepted answer's items, whole. The marker set and the counts the bar shows
   * are derived from this array by the feature, through the one mapping module. */
  items: WireDiagnostic[]
  /** The document version the accepted answer belongs to, and how many items the
   * server's cap hid. Both `null`/`0` while there is no verdict. */
  version: number | null
  suppressed: number
  /** One short sentence when there is nothing to show and there is something to say:
   * the no-server reason, or why an ask answered nothing. */
  reason: string | null
  /** An answer is awaited for `path`. */
  analysing: boolean
}

export interface DiagnosticsStore extends DiagnosticsSnapshot {
  ask: (path: string | null) => Promise<LspQueryEnvelope | null>
  reapply: (path: string | null) => HeldAnalysis | null
  analysisFor: (path: string | null) => HeldAnalysis | null
  clear: () => void
  recheck: () => Promise<LspQueryEnvelope | null>
}

// The accepted analysis per open buffer, keyed by workspace-relative path and bounded
// by the tab strip (see the pruner below). A plain module map rather than reactive
// state: nothing renders it directly — the shown fields below are what the bar reads,
// and `analysisFor` is the store's read of this.
const memory = new Map<string, HeldAnalysis>()

// The answer above belongs to one question, so it has its own token — not the gesture
// slot's, and not the status field's. Stamped on send, checked on arrival, bumped by
// `clear()`, by `reapply()` on a different buffer and by `ask()` itself.
let token = 0

// The path of the request currently in flight, or `null`. Kept beside the token so
// `reapply()` can tell a switch to another buffer (drop the answer) from a
// re-application of the same one (leave it alone).
let askedPath: string | null = null

// Bump the token, and forget which request it belonged to.
function supersede(): void {
  token += 1
  askedPath = null
}

// The quiet envelope for a read that never produced one: an unreachable API, a
// refusal, a body that was not JSON. The wire's own shape, so every caller treats "no
// answer" and "no server" alike — and one short reason, because a field has room for
// one clause.
function quietAnswer(reason: string): LspQueryEnvelope {
  return { status: 'no_server', server: null, reason, action: 'diagnostics', result: null }
}

// The conversation-scoped allowlist, read from the Tools panel's own state — the same
// rule the gesture path and the status field read, from the same single source: `null`
// means "send no filter" (a failed snapshot must not blind the pane), otherwise the ids
// whose switch is on.
function allowedServerIds(): string[] | null {
  const lsp = useHubStore.getState().lsp
  if (!lsp.loaded) return null
  return Object.keys(lsp.enabled).filter((id) => lsp.enabled[id] === true)
}

// The active *file* buffer's record, or null. A diff tab and a preview tab are records
// but not buffers: they hold no live text a server could analyse. Read from the active
// tab rather than from a DOM event, because a chip click, a tree click, an arrow key on
// the strip and a close that reveals its neighbour all move that one value.
function activeRecord() {
  return activeBufferOf(useEditorStore.getState())
}

function activeBufferPath(): string | null {
  return activeBufferPathOf(useEditorStore.getState())
}

// The open *file* buffers' paths. A diff tab and a preview tab are records but not
// buffers: they have no live text a server could analyse, so they hold no analysis and
// are pruned like a closed tab.
function openBufferPaths(): string[] {
  return useEditorStore
    .getState()
    .open.filter((record) => record.kind === 'file')
    .map((record) => record.path)
}

// One request, one answer, no retry and no throw. A `starting` answer is *not* retried
// here: the pane's four triggers are what asks again, and a retry delay would be a
// second timing constant in a feature that has exactly one.
async function post(path: string, text: string | undefined): Promise<LspQueryEnvelope> {
  const allowed = allowedServerIds()
  const body: LspQueryInput = {
    action: 'diagnostics',
    path,
    // The buffer is the source of truth: unsaved edits are analysed as written, so the
    // text travels only when the caller's record says the buffer is dirty. A clean
    // buffer omits it and the hub reads the file.
    ...(typeof text === 'string' ? { text } : {}),
    ...(allowed === null ? {} : { lspEnabled: allowed }),
  }
  try {
    const payload = await postLspQuery(useWorkspaceStore.getState().workspace, body)
    const parsed = lspQueryEnvelope.safeParse(payload)
    return parsed.success ? parsed.data : quietAnswer(tr('editor.notices.queryAnsweredNothing'))
  } catch (exc) {
    if (exc instanceof EndpointRefusal) {
      const detail = (exc.body as { detail?: unknown } | null)?.detail
      return quietAnswer(
        typeof detail === 'string' && detail
          ? detail
          : tr('editor.notices.requestRefused', { status: exc.status }),
      )
    }
    return quietAnswer(tr('editor.notices.apiUnreachableLower'))
  }
}

// Guard two, on its own: an answer describing a strictly older document version than
// the one already accepted for this path is stale. An equal version is the same
// analysis, and a `null` on either side is no comparison at all — accepted rather than
// guessed stale.
function isStaleAnswer(path: string, version: number | null | undefined): boolean {
  const held = memory.get(path)
  if (!held || version == null || held.version == null) return false
  return version < held.version
}

// The shown fields for a path, from a held analysis.
function showHeld(path: string, held: HeldAnalysis): void {
  useDiagnosticsStore.setState({
    path,
    status: 'analysed',
    items: held.items,
    version: held.version,
    suppressed: held.suppressed,
    reason: null,
  })
}

// The shown fields for a path that has nothing to show: *unknown*, never clean.
// `reason` carries a sentence when one exists, and no marks are ever left over from
// the buffer that was on screen before.
function showUnknown(path: string | null, reason: string | null = null): void {
  useDiagnosticsStore.setState({
    path,
    status: 'unknown',
    items: [],
    version: null,
    suppressed: 0,
    reason,
  })
}

// The shown fields for a path nothing will ever analyse.
function showNoServer(path: string, reason: string | null): void {
  useDiagnosticsStore.setState({
    path,
    status: 'no_server',
    items: [],
    version: null,
    suppressed: 0,
    reason,
  })
}

// Forget what is shown, without touching the memory (a buffer that simply is not on
// screen any more is not a lost analysis).
function resetShown(): void {
  showUnknown(null)
  useDiagnosticsStore.setState({ analysing: false })
}

// Drop the memory entries of buffers that are no longer open. The tab strip is the
// bound on the cache: a closed, renamed, deleted or re-rooted buffer's entry goes with
// the buffer, because a path that names nothing must not answer.
function prune(openPaths: Set<string>): void {
  for (const path of [...memory.keys()]) {
    if (!openPaths.has(path)) memory.delete(path)
  }
}

// The one place the shown state is adopted from a settled answer. A verdict is
// remembered for its path so a returning buffer re-applies it; anything else clears
// that path's entry, because an analysis the hub no longer holds must not be painted
// from a cache.
function adoptAnswer(path: string, answer: LspQueryEnvelope): void {
  const result = answer.result as
    | { analysed?: unknown; items?: unknown; version?: unknown; suppressed?: unknown }
    | null
    | undefined
  if (!result || result.analysed !== true) {
    // `analysed: false` — *unknown*, never "clean", and deliberately not an error and
    // not a fourth envelope status.
    memory.delete(path)
    showUnknown(path)
    return
  }
  const items = (Array.isArray(result.items) ? result.items : []) as WireDiagnostic[]
  const held: HeldAnalysis = {
    items,
    version: typeof result.version === 'number' ? result.version : null,
    suppressed: Number.isInteger(result.suppressed) ? Number(result.suppressed) : 0,
  }
  memory.set(path, held)
  showHeld(path, held)
}

export const useDiagnosticsStore = create<DiagnosticsStore>()((set, get) => ({
  path: null,
  status: 'unknown',
  items: [],
  version: null,
  suppressed: 0,
  reason: null,
  analysing: false,

  // Ask about one buffer: one request, its own token, both guards, and no notice on any
  // path. The text comes from the buffer record the pane already holds — never from a
  // second copy kept here — and only while it is dirty.
  //
  // Returns the envelope it accepted, or `null` for every dropped or quiet outcome: a
  // caller has nothing to branch on, and there is nothing to show.
  ask: async (path) => {
    if (!path) {
      resetShown()
      return null
    }
    const record = useEditorStore.getState().recordFor(path)
    // A first ask for a buffer that is not the one on screen must not leave the previous
    // buffer's items under this path while the request runs: the fields become *unknown*
    // for the path and the verdict arrives with the answer.
    if (get().path !== path) showUnknown(path)
    const askedAt = ++token
    askedPath = path
    set({ analysing: true })
    const answer = await post(path, record?.dirty ? record.text : undefined)
    // Guard one: an answer overtaken by a newer question (or by a buffer switch, or by a
    // working-location switch) belongs to nobody and changes nothing.
    if (askedAt !== token) return null
    askedPath = null

    // Guard two, asked *before* the state is touched: a stale answer is dropped, not
    // painted — the answer held on screen describes newer text than this one, so it
    // stays. `analysing` stays true with it: the last thing an answer had to say was
    // that it described text nobody is looking at, which is a "we do not know yet" the
    // bar must keep reading as `analysing…` until the refresh the settling period
    // fires lands.
    if (answer.status === 'ok' && isStaleAnswer(path, resultVersion(answer))) {
      return null
    }
    set({ analysing: false })

    if (answer.status !== 'ok') {
      // Every quiet envelope is a sentence or a silence, never a notice. A no-server
      // answer means nothing will analyse this path; a `starting` one means not yet —
      // and neither may leave the previous verdict on screen.
      memory.delete(path)
      if (answer.status === 'no_server') showNoServer(path, answer.reason ?? null)
      else showUnknown(path, answer.reason ?? null)
      return answer
    }

    adoptAnswer(path, answer)
    return answer
  },

  // The read the pane uses to re-apply an answer when a buffer comes back on screen:
  // for a path, whatever analysis is already held — or `null`, in which case the bar
  // says `analysing…` until the ask the same trigger fires lands.
  //
  // Re-applying asks for nothing, so a buffer whose analysis is held costs no request.
  // A switch to a *different* buffer bumps the token, so an answer still in flight for
  // the buffer just left is dropped rather than painted under the new one.
  reapply: (path) => {
    if (!path) {
      supersede()
      resetShown()
      return null
    }
    if (askedPath !== path) supersede()
    const held = memory.get(path) ?? null
    if (held) showHeld(path, held)
    else showUnknown(path)
    // The news that nothing is known yet survives a re-application only while a request
    // for this very buffer is still in flight: a buffer coming back on screen to an
    // analysis it already holds is not "we do not know yet".
    set({ analysing: askedPath === path })
    return held
  },

  // The held analysis for a path, or `null`. The memory's read for a caller that only
  // wants to know whether an ask is needed.
  analysisFor: (path) => (path ? (memory.get(path) ?? null) : null),

  // Forget everything, including a request in flight: the token moves, so an answer
  // that arrives afterwards is dropped rather than shown. A working location switch is
  // the reason this exists: paths relative to a root that no longer exists are a lie.
  clear: () => {
    // A settling period armed for a buffer of the folder just left must not fire an ask
    // about a path that names nothing any more.
    clearSettleTimer()
    supersede()
    memory.clear()
    resetShown()
  },

  // The bar's one control, and exactly one ask for the buffer on screen per press.
  recheck: () => {
    const path = activeBufferPath()
    if (!path) return Promise.resolve(null)
    clearSettleTimer()
    return get().ask(path)
  },
}))

// The answer's own document version, which is the only part guard two reads.
function resultVersion(answer: LspQueryEnvelope): number | null | undefined {
  const result = answer.result as { version?: unknown } | null | undefined
  return typeof result?.version === 'number' ? result.version : null
}

// -- the four triggers ---------------------------------------------------------
//
// Armed while the pane is on screen and disarmed with it: the store owns the timer,
// the subscriptions and the request, and a component only says when they are wanted.

// The one timer: the settling period after edits (trigger two). One per buffer on
// screen — a switch clears it, so a period armed for the buffer just left can never
// ask about it under the new one.
let settleTimer: ReturnType<typeof setTimeout> | null = null

function clearSettleTimer(): void {
  if (settleTimer === null) return
  clearTimeout(settleTimer)
  settleTimer = null
}

// Trigger one: the buffer becomes the one on screen. A held analysis is **re-applied,
// not re-asked** — it costs no request — and only an unheld buffer asks.
function enterActiveBuffer(path: string | null): void {
  clearSettleTimer()
  if (!path) {
    // A diff tab, a preview tab or an empty pane: nothing to analyse and no path to ask
    // about, so no request and no marks left over.
    useDiagnosticsStore.getState().reapply(null)
    return
  }
  if (useDiagnosticsStore.getState().reapply(path)) return
  void useDiagnosticsStore.getState().ask(path)
}

// Trigger two: edits settle. One timer, reset by each edit and cleared by a buffer
// switch, so four keystrokes in a row are one ask after the quiet period — never four.
// An edit that lands while a request is in flight opens no second request in parallel:
// this period produces one ask, and the two guards above decide which answer wins.
function settleEdits(path: string): void {
  clearSettleTimer()
  settleTimer = setTimeout(() => {
    settleTimer = null
    void useDiagnosticsStore.getState().ask(path)
  }, DIAGNOSTICS_SETTLE_MS)
}

// Trigger three: a save completed. A save that landed is a new baseline on disk and a
// document the hub has just been told about, so the analysis should describe the saved
// text. `record.savedAt` rises only in the one branch that confirms a save, which is
// why save-all, a conflict resolution and save-and-close all fire this without a
// handler on each button — and why a refused save fires nothing.
function afterSave(path: string): void {
  clearSettleTimer()
  void useDiagnosticsStore.getState().ask(path)
}

// The subscriptions the triggers live in while the pane is on screen, or null.
let triggerUnsubscribe: (() => void) | null = null

/** Arm the four triggers, and run trigger one immediately: a pane that appears with a
 * buffer already on screen answers about it without waiting for the next click.
 *
 * Idempotent — a second call must not arm a second set of subscriptions, which would
 * double every request. */
export function startDiagnosticsRefresh(): void {
  if (triggerUnsubscribe) return
  let currentPath = activeBufferPath()
  let currentEdits = activeRecord()?.editedAt ?? 0
  let currentSaves = activeRecord()?.savedAt ?? 0

  // Triggers two and three read a `(path, counter)` pair: a buffer switch changes both
  // counters at once (they belong to another record), and that is trigger one's
  // business — only a *rising* counter on the same buffer is an edit or a save.
  triggerUnsubscribe = useEditorStore.subscribe(() => {
    const record = activeRecord()
    const path = record?.path ?? null
    const edits = record?.editedAt ?? 0
    const saves = record?.savedAt ?? 0

    if (path !== currentPath) {
      currentPath = path
      currentEdits = edits
      currentSaves = saves
      enterActiveBuffer(path)
      return
    }
    if (edits > currentEdits) {
      currentEdits = edits
      if (path) settleEdits(path)
    }
    if (saves > currentSaves) {
      currentSaves = saves
      if (path) afterSave(path)
    }
  })

  enterActiveBuffer(currentPath)
}

/** Disarm them, and drop a settling period that has not fired: the pane is gone, so
 * there is no reader for the answer and no surface for the marks. */
export function stopDiagnosticsRefresh(): void {
  clearSettleTimer()
  if (!triggerUnsubscribe) return
  triggerUnsubscribe()
  triggerUnsubscribe = null
}

// The bound on the cache, kept by the tab strip itself rather than by a caller
// remembering to prune: one subscription over the open buffers, armed once for the
// process, so N readers do not make N pruners and a component that unmounts does not
// stop the pruning.
let lastOpenPaths = ''

function pruneToOpenBuffers(): void {
  const serialised = JSON.stringify(openBufferPaths())
  if (serialised === lastOpenPaths) return
  lastOpenPaths = serialised
  prune(new Set(JSON.parse(serialised) as string[]))
}

useEditorStore.subscribe(pruneToOpenBuffers)
pruneToOpenBuffers()

// A working-location switch empties the memory and drops an answer still in flight:
// paths relative to a root that no longer exists are a lie. This store subscribes to
// the folder the way the buffer store does — no keyed registry that can be left
// unconnected.
let lastWorkspace = useWorkspaceStore.getState().workspace

useWorkspaceStore.subscribe((state) => {
  if (state.workspace === lastWorkspace) return
  lastWorkspace = state.workspace
  useDiagnosticsStore.getState().clear()
})

// -- the bar's one control -----------------------------------------------------
//
// Whether the re-check has anything to do is answered from this store's own state,
// which is the answer for the buffer on screen: a buffer whose last answer said
// `no_server` is one nothing will ever analyse, so there is nothing to re-check.
// `unknown` and `analysed` are both worth a press — the first because nobody knows yet,
// the second because an answer can be stale.

/** Whether the re-check has anything to do: a buffer on screen *and* a server for it.
 *
 * A buffer on screen is re-checkable as soon as it is on screen — its first answer may
 * still be in flight, and pressing then is a legitimate "ask now". What makes it inert
 * is an answer that says nothing will ever analyse this path: `no_server` is the one
 * state a refresh cannot improve.
 *
 * False is the button's disabled state — **disabled, never hidden**: a re-check is the
 * only thing a user can do about a stale or absent answer, so the control has to stay
 * visible and say why it is inert, rather than appear and disappear with the tab.
 */
export function recheckEnabledOf(state: DiagnosticsSnapshot, bufferPath: string | null): boolean {
  if (!bufferPath) return false
  return !(state.path === bufferPath && state.status === 'no_server')
}

/** What the one control does, and — when it is disabled — why. One string for the
 * button's accessible name and its tooltip: two texts would be two answers. */
export function recheckLabelOf(state: DiagnosticsSnapshot, bufferPath: string | null): string {
  if (!bufferPath) return tr('editor.status.recheckNoBuffer')
  if (state.path === bufferPath && state.status === 'no_server') {
    return tr('editor.status.recheckNoServer')
  }
  return tr('editor.status.recheck', { path: bufferPath })
}

// -- the bar's readouts --------------------------------------------------------
//
// The Problems and State fields read these functions and count nothing of their own.
// The *wording* is the component's (components are the widgets, the mapping module is
// the rule that produced the numbers); what is answered here is *which* buffer the
// answer describes. The two readings of the answer itself — the counts and the Monaco
// marker set — are derived together in the feature's `diagnostics-readout.ts`, over
// the one `items` array held here, so a number and the squiggles beside it cannot
// disagree.

/** Whether the shown answer describes the buffer on screen — the one rule that keeps a
 * field from carrying the previous buffer's numbers.
 *
 * It is a comparison rather than a copy, and it is needed because trigger one runs in a
 * subscription: for the tick between a tab switch and the re-application there is an
 * answer in hand that belongs to the buffer just left. In that tick both fields read
 * absent, which is the honest reading — the bar knows nothing about the buffer it is
 * now describing.
 */
export function shownOnScreenFor(answerPath: string | null, bufferPath: string | null): boolean {
  return bufferPath !== null && answerPath === bufferPath
}

/** The state for the buffer on screen: `'no_server'`, `'unknown'` or `'analysed'` — or
 * `null` when nothing is known about *this* buffer, which is the tick between a tab
 * switch and the re-application that follows it. `null` is what makes a field absent
 * rather than wrong. */
export function statusOf(
  state: DiagnosticsSnapshot,
  bufferPath: string | null,
): DiagnosticsStatus | null {
  return shownOnScreenFor(state.path, bufferPath) ? state.status : null
}

/** Whether an answer for the buffer on screen is awaited or was dropped as stale — the
 * only thing that makes the bar read `analysing…`. `state.analysing` already covers
 * both (it stays true across a drop); the path check keeps it from describing another
 * buffer. */
export function analysingOf(state: DiagnosticsSnapshot, bufferPath: string | null): boolean {
  return shownOnScreenFor(state.path, bufferPath) && state.analysing
}
