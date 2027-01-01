// The connector wizard's state, and its five reads and writes.
//
// The walk lives here — which family, which page, which candidate, which answer —
// because two buttons and three pages share one of everything. Nothing is a
// draft: there is no saved snippet, no server-side draft and no free-text field to
// hold one, so a closed walk leaves nothing behind, which is why `reset()` exists
// and why `open()` calls it. The **connection** survives a close, because it is a
// fact about the install rather than about a walk, and the two buttons' gate reads
// it while the dialog is shut.
//
// The three **reads** (catalogue, connection, scan) are Query reads under the keys
// in `shared/api/keys.ts`: the catalogue and the connection are
// installation-scoped, so a folder change gives them no new key and asks nothing
// of them; the scan names the folder, because it describes that folder. Query
// retries a transport failure only, which is the whole of the retry a GET here
// ever gets.
//
// The two **steps** are posts, and a post is sent once: a retry on a POST either
// duplicates a write or resumes a half-streamed reply, and a dialog that silently
// slept through a backoff is worse than a named failure the user can answer by
// pressing again. A model step that failed answers 200 with its own sentence, so
// it reaches the page as an `outcome`, not as an HTTP failure.
//
// What none of this may do: write a declaration file, start or restart a connector
// or a language server, install a package, spawn the candidate, reach a hub, or
// arm or send a chat turn. The only composer surface touched is the draft, through
// `setDraft` and nothing else.

import { create } from 'zustand'

import { queryClient } from '../app/query-client'
import {
  apiGet,
  apiSend,
  describeRefusal,
  describeTransportError,
  EndpointRefusal,
  parseResponse,
  withWorkspace,
} from '../shared/api/client'
import { queryKeys } from '../shared/api/keys'
import type { QueryDeclaration } from '../shared/api/queries'
import {
  wizardCataloguePayload,
  wizardConnectionPayload,
  wizardPreparePayload,
  wizardProposePayload,
  wizardScanPayload,
  type WizardCatalogueEntry,
  type WizardCataloguePayload,
  type WizardConnectionPayload,
  type WizardFamily,
  type WizardPreparePayload,
  type WizardProposal,
  type WizardProposePayload,
  type WizardScanPayload,
} from '../shared/api/schema/wizard'
import { copyText } from '../shared/domain/clipboard'
import {
  FAILURE_NOTHING,
  FAILURE_UNREADABLE,
  PAGE_APPLY,
  PAGE_CHOOSE,
  PAGE_PREPARE,
  failureSentence,
  installLine,
  textOf,
  type WizardPage,
} from '../shared/domain/wizard-rules'
import { tr } from '../shared/i18n'
import { useAgentsStore } from './agents'
import { useComposerStore } from './composer'
import { useWorkspaceStore } from './workspace'

/** Page 1's rows, whichever list offered them: a catalogue entry or a proposal.
 * Both carry the id the prepare step addresses them by. */
export type WizardCandidate = WizardCatalogueEntry | WizardProposal

/** The name a row shows and the line under it. Which field holds which half is the
 * **payload's** shape, not a rule of the dialog: a catalogue entry carries its
 * halves in `identity`, a proposal carries its name as the id and its evidence
 * line beside it. */
export function candidateRow(candidate: WizardCandidate): { name: string; line: string } {
  if ('identity' in candidate) {
    return { name: candidate.identity.name || candidate.id, line: candidate.identity.description }
  }
  return { name: candidate.id, line: candidate.evidence }
}

/** The snippet, or nothing: the one accessor the dialog's block reads, so there is
 * no second place a cached snippet could live. */
export function wizardSnippet(prepared: WizardPreparePayload | null): string | null {
  return prepared?.snippet ?? null
}

// -- the three reads, declared once ------------------------------------------

/** `GET /api/wizard/catalogue` — committed data; no folder is read and no model
 * runs. */
export function wizardCatalogueQuery(): QueryDeclaration<WizardCataloguePayload> {
  return {
    queryKey: queryKeys.wizardCatalogue(),
    queryFn: async () =>
      parseResponse(wizardCataloguePayload, await apiGet('/api/wizard/catalogue')),
  }
}

/** `GET /api/wizard/connection` — who the dialog would run as. Installation-scoped
 * like the catalogue: a tab whose folder has gone must still be able to say it. */
export function wizardConnectionQuery(
  agentMode: string | null,
): QueryDeclaration<WizardConnectionPayload> {
  const suffix = `?agentMode=${encodeURIComponent(agentMode ?? '')}`
  return {
    queryKey: queryKeys.wizardConnection(agentMode ?? ''),
    queryFn: async () =>
      parseResponse(wizardConnectionPayload, await apiGet(`/api/wizard/connection${suffix}`)),
  }
}

/** `GET /api/wizard/scan` — the derived facts about this folder, and never its
 * bytes. */
export function wizardScanQuery(root: string): QueryDeclaration<WizardScanPayload> {
  return {
    queryKey: queryKeys.wizardScan(root),
    queryFn: async () =>
      parseResponse(wizardScanPayload, await apiGet(withWorkspace('/api/wizard/scan', root))),
  }
}

// -- the walk's state --------------------------------------------------------

export interface WizardSnapshot {
  open: boolean
  /** `mcp` / `lsp` — from the button, never a question. */
  family: WizardFamily | null
  /** One of `PAGES`. */
  page: WizardPage | null
  /** The agent the dialog resolved its connection from, pinned at open so a
   * mid-dialog switch cannot split the walk. */
  agentMode: string | null
  /** Page 1's list: catalogue entries for MCP, proposals for LSP. */
  candidates: WizardCandidate[]
  /** The one candidate chosen. Only ever a row of `candidates`. */
  selected: WizardCandidate | null
  /** Page 2 and page 3's answer, exactly as the prepare step returned it. */
  prepared: WizardPreparePayload | null
  /** The step in flight. One flag, because one step at a time is the wizard's
   * whole shape. */
  loading: boolean
  /** The one failure sentence. */
  failure: string | null
  /** The model answered and offered nothing that fits — a *stop*, not a failure. */
  empty: boolean
  /** The absolute path page 3 prints, from whichever answer last carried it. */
  declarationPath: string | null
  /** What a read noticed (the catalogue's own notes, a prepare's notes). */
  notes: string[]
  /** `null` until a copy has been asked for, then whether it landed. */
  copied: boolean | null
  /** Three names and one verdict, never a credential. */
  connection: WizardConnectionPayload | null
  /** Its own failure, kept apart from `failure` because the connection is a fact
   * about the install: a step that later succeeds must not wipe the reason the
   * header line cannot name what the wizard would run as. */
  connectionFailure: string | null
  /** The folder scan's answer. Not on the dialog's open path: the LSP page's
   * answer is grounded in the same scan **server-side**, and the page renders the
   * proposal, not the facts. */
  scan: WizardScanState
}

export interface WizardScanState {
  facts: Record<string, unknown> | null
  failure: string | null
}

interface WizardActions {
  /** Opening the dialog: which family, which page, and the two reads the first page
   * needs. Opening the MCP family runs **no model** — the catalogue is a committed
   * file — while the LSP family's page 1 *is* the proposal. `open` is the flag it
   * sets, so the verb carries the other name, as the other app-level dialogs do. */
  openDialog: (family: string | null, agentMode?: string | null) => Promise<boolean>
  closeDialog: () => void
  reset: () => void
  select: (candidate: { id?: string } | null) => WizardCandidate | null
  goOn: () => Promise<unknown>
  retry: () => Promise<unknown>
  loadScan: () => Promise<Record<string, unknown> | null>
  copyMember: () => Promise<boolean>
  handOverInstall: () => string | null
}

export type WizardStore = WizardSnapshot & WizardActions

/** The walk's own state, back to nothing. The connection, its failure and the scan
 * are not part of it: they are facts about the install and the folder, not about a
 * walk. */
function walkState() {
  return {
    candidates: [] as WizardCandidate[],
    selected: null as WizardCandidate | null,
    prepared: null as WizardPreparePayload | null,
    loading: false,
    failure: null,
    empty: false,
    declarationPath: null,
    notes: [] as string[],
    copied: null,
  }
}

/** The walk plus the card's own flags: what a close leaves behind, which is
 * nothing. */
function closedWalk() {
  return {
    ...walkState(),
    open: false,
    family: null,
    page: null,
    agentMode: null,
  }
}

export const useWizardStore = create<WizardStore>()((set, get) => {
  /** The one failure the page has to say. */
  function fail(sentence: string): null {
    set({ failure: sentence, loading: false })
    return null
  }

  /** A refusal's own sentence, when the body carried one. */
  function ofRefusal(exc: EndpointRefusal, fallback: (status: number) => string): string {
    return describeRefusal(exc.body, fallback(exc.status))
  }

  // The connection read: the header line's three names and the gate's verdict,
  // resolved once at the wizard's start. Its failure lives in its own slot rather
  // than in `failure`, because this is "the wizard cannot say what it would run
  // as", which a later step that works must not clear.
  async function loadConnection(agentMode: string | null): Promise<void> {
    try {
      const body = await queryClient.fetchQuery(wizardConnectionQuery(agentMode))
      set({ connection: body, connectionFailure: null })
    } catch (exc) {
      set({
        connection: null,
        connectionFailure:
          exc instanceof EndpointRefusal
            ? ofRefusal(exc, () => tr('settings.wizard.connectionReadFailed'))
            : describeTransportError(exc),
      })
    }
  }

  // The page 1 MCP list: the committed catalogue, and **no model run**. It is
  // installation-scoped, so it names no folder.
  async function loadCatalogue(): Promise<WizardCandidate[] | null> {
    set({ loading: true, failure: null })
    try {
      const body = await queryClient.fetchQuery(wizardCatalogueQuery())
      // A catalogue that could not be read answers an empty list **and** the
      // reader's sentence, never a silent empty list — the same rule the route
      // holds, so the page cannot say "nothing is offered" when the truth is "the
      // file could not be read".
      set({ candidates: body.entries, notes: body.notes, loading: false, failure: null })
      return body.entries
    } catch (exc) {
      set({ candidates: [], notes: [] })
      if (exc instanceof EndpointRefusal) {
        return fail(
          ofRefusal(exc, (status) => tr('settings.wizard.catalogueReadFailed', { status })),
        )
      }
      return fail(describeTransportError(exc))
    }
  }

  // The one post helper the two steps share: **one attempt**, no retry, no sleep.
  // A plain JSON post, not SSE, and a model step that failed is an `outcome` at 200
  // rather than an HTTP failure. Only a bad request (an unknown agent, a folder
  // that was refused) is a 4xx, and its detail is the app's sentence. The two URLs
  // are spelled at the call sites and nowhere else in the app.
  async function postStep(
    url: '/api/wizard/propose' | '/api/wizard/prepare',
    body: unknown,
  ): Promise<WizardProposePayload | WizardPreparePayload | null> {
    set({ loading: true, failure: null })
    const root = useWorkspaceStore.getState().workspace
    try {
      const answer = await apiSend<unknown>(withWorkspace(url, root), body)
      if (!answer || typeof answer !== 'object') return fail(failureSentence(FAILURE_UNREADABLE))
      if (url === '/api/wizard/propose') return parseResponse(wizardProposePayload, answer)
      return parseResponse(wizardPreparePayload, answer)
    } catch (exc) {
      if (exc instanceof EndpointRefusal) {
        return fail(ofRefusal(exc, (status) => tr('settings.wizard.stepRefused', { status })))
      }
      if (exc instanceof Error && exc.name === 'ResponseShapeError') {
        return fail(failureSentence(FAILURE_UNREADABLE))
      }
      return fail(describeTransportError(exc))
    } finally {
      set({ loading: false })
    }
  }

  // Adopt one step's answer: the outcome is `ok` / `empty` / `failed` and there is
  // no fourth shape, so the page has nothing to branch on beyond these three.
  function adoptProposal(body: WizardProposePayload): WizardCandidate[] {
    const notes = Array.isArray(body.notes) ? body.notes : []
    const declarationPath = textOf(body.declarationPath) || get().declarationPath
    if (body.outcome === 'ok') {
      const proposals: WizardProposal[] = Array.isArray(body.proposals) ? body.proposals : []
      set({ candidates: proposals, notes, declarationPath, empty: proposals.length === 0 })
      return proposals
    }
    if (body.outcome === 'empty') {
      // The model answered and nothing fits: a stop, not a failure.
      set({ candidates: [], notes, declarationPath, empty: true })
      return []
    }
    set({ candidates: [], notes, declarationPath, empty: false })
    fail(failureSentence(FAILURE_NOTHING, body.sentence ?? null))
    return []
  }

  // The LSP page 1: the servers the model proposes for this folder, best first.
  async function propose(): Promise<WizardCandidate[] | null> {
    const body = await postStep('/api/wizard/propose', { agentMode: get().agentMode })
    if (!body) {
      set({ candidates: [] })
      return null
    }
    return adoptProposal(body as WizardProposePayload)
  }

  // Page 2 of both families: the complete member for the chosen candidate, plus
  // everything page 3 prints.
  async function prepare(): Promise<WizardPreparePayload | null> {
    const held = get()
    const candidate = held.selected
    if (!candidate) return fail(failureSentence(FAILURE_NOTHING))
    set({ prepared: null, copied: null, empty: false, notes: [] })
    // Which connector this is comes from the catalogue and nowhere else, so the
    // body carries the entry's **id** and never its member: a request that carried
    // its own member could hand the model — and then the user — a command line no
    // reviewer ever saw.
    const body = await postStep('/api/wizard/prepare', {
      agentMode: held.agentMode,
      family: held.family,
      candidate: held.family === 'mcp' ? { id: candidate.id } : { ...candidate },
    })
    if (!body) return null
    const answer = body as WizardPreparePayload
    const notes = Array.isArray(answer.notes) ? answer.notes : []
    const declarationPath = textOf(answer.declarationPath) || held.declarationPath
    if (answer.outcome !== 'ok' || !answer.member) {
      set({ prepared: null, notes, declarationPath, empty: false })
      return fail(failureSentence(FAILURE_NOTHING, answer.sentence ?? null))
    }
    // One shape whatever happened, so the dialog renders answers only: a prepared
    // page and a refused one carry the same keys.
    set({ prepared: answer, notes, declarationPath, empty: false, failure: null })
    return answer
  }

  return {
    ...closedWalk(),
    connection: null,
    connectionFailure: null,
    scan: { facts: null, failure: null },

    openDialog: async (family, agentMode) => {
      if (family !== 'mcp' && family !== 'lsp') return false
      // Opening the other panel's button while this dialog is up re-opens on the
      // new family and discards the unfinished walk: there is no server-side draft
      // to lose, so there is nothing to ask about.
      set({
        ...closedWalk(),
        open: true,
        family,
        page: PAGE_CHOOSE,
        agentMode: agentMode ?? useAgentsStore.getState().current,
      })
      // The header line is on screen from the moment the dialog opens, so the
      // connection is read before the page has content to show.
      await loadConnection(get().agentMode)
      if (family === 'mcp') await loadCatalogue()
      else await propose()
      return true
    },

    // Closing the wizard leaves nothing behind: no candidate, no prepared answer,
    // no failure, no snippet — the feature has no memory by design.
    closeDialog: () => set(closedWalk()),

    // The walk's own state, back to nothing. The card stays where it is: this is
    // what an open does on the way in, not what a close does.
    reset: () => set(walkState()),

    // Only a row the list offered may become the choice, so a hand-written
    // candidate has no state to live in — the wizard offers a curated or a reasoned
    // list and never degrades into the editor it replaces.
    select: (candidate) => {
      const id = candidate?.id
      if (!id) return null
      const found = get().candidates.find((item) => item.id === id) ?? null
      if (!found) return null
      set({ selected: found, prepared: null, copied: null })
      return found
    },

    // The dialog's one "continue": page 1 to page 2 starts the prepare step, page 2
    // to page 3 shows the verdict. Page 3 issues no request — everything it prints
    // came with the prepared answer.
    goOn: async () => {
      const held = get()
      // A step already in flight owns the next answer: a second press must not post
      // its own step over the one that is running.
      if (held.loading) return null
      if (held.page === PAGE_CHOOSE) {
        if (!held.selected) return null
        set({ page: PAGE_PREPARE })
        return prepare()
      }
      if (held.page === PAGE_PREPARE) {
        if (!held.prepared) return null
        set({ page: PAGE_APPLY })
        return held.prepared
      }
      return null
    },

    // Pressing the page's button again after a named failure: one more attempt at
    // **the step that failed**, and nothing else. That is the whole of the app's
    // answer to a refusal here — no waiting, no backoff, no retry inside a press.
    retry: async () => {
      const held = get()
      if (held.loading) return null
      if (held.page === PAGE_PREPARE) return prepare()
      if (held.family === 'mcp') return loadCatalogue()
      if (held.family === 'lsp') return propose()
      return null
    },

    loadScan: async () => {
      const root = useWorkspaceStore.getState().workspace
      try {
        const body = await queryClient.fetchQuery(wizardScanQuery(root))
        const facts = body.facts ?? null
        set({ scan: { facts, failure: null } })
        return facts
      } catch (exc) {
        const sentence =
          exc instanceof EndpointRefusal
            ? ofRefusal(exc, (status) => tr('settings.wizard.scanFailed', { status }))
            : describeTransportError(exc)
        set({ scan: { facts: null, failure: sentence }, failure: sentence })
        return null
      }
    },

    // The only action in the feature that changes anything, and it changes only the
    // clipboard; the confirmation appears only after the app's own helper answered.
    copyMember: async () => {
      const text = wizardSnippet(get().prepared)
      if (!text) return false
      const ok = await copyText(text)
      set({ copied: ok === true })
      return ok
    },

    // The hand-over: it **fills the composer and nothing else**. No arming, no
    // send, no focused send control, no pre-approval — the one composer surface
    // this feature touches is the draft.
    handOverInstall: () => {
      const line = installLine(get().prepared?.install ?? null)
      if (!line) return null
      useComposerStore.getState().setDraft(line)
      return line
    },
  }
})
