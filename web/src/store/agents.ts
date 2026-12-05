// The agent a turn runs as: the composer's selection, the tab's memory of it,
// and the Agents dialog's forms.
//
// The **list** is server state — rows of nojae's settings store, the same in
// every workspace — so it is read through Query under `queryKeys.agents()` and
// never copied into this store. What lives here is the other half: which row this
// tab answers as, and the draft the dialog edits.
//
// The draft is one form per row, each holding what was typed against the baseline
// the store answered for it. The baseline is the only thing a write is compared
// to, so it is built from a payload and never from an edit — which is what makes
// the auto-save self-clearing and what keeps a `readonly` row from being
// writable through any other path.
//
// That choice is **tab** state (`sessionStorage`, beside the tab's folder, under
// the key the workspace store named). Browser-wide storage meant every tab
// answered as the same agent and moving the choice in one moved it in all of
// them; here a reload is the same tab and keeps its agent, a new tab starts on
// the list's first entry, and a closed tab forgets its choice. The catalogue
// stays the installation's: the same rows, selected per tab, not a per-tab copy.
//
// No agent id is spelled anywhere in this tree. The app-owned row is recognised
// by the `readonly` and `deletable` flags the server sends, both of them data.
//
// The dialog's form state, its caps and its three writes are the Agents settings
// dialog's own; this slice answers only the composer's questions.

import { create } from 'zustand'

import type { AgentRow, AgentsPayload } from '../shared/api/schema/agents'
import { creationFormFor, type AgentDraft, type AgentEntry } from '../shared/domain/agent-rules'
import { AGENT_STORAGE_KEY } from './workspace'

// Tolerant on both ends: a missing key, cleared storage and a private-mode throw
// all mean the same thing — no remembered agent. A `localStorage` value from an
// older build is **not** read: inheriting it would re-share a choice that is per
// tab now.
export function rememberedAgentId(): string | null {
  try {
    const value = window.sessionStorage.getItem(AGENT_STORAGE_KEY)
    return value ? value : null
  } catch {
    return null
  }
}

function rememberAgent(id: string | null): void {
  try {
    if (id) window.sessionStorage.setItem(AGENT_STORAGE_KEY, id)
    else window.sessionStorage.removeItem(AGENT_STORAGE_KEY)
  } catch {
    // Storage disabled: the choice lasts the tab's lifetime.
  }
}

interface AgentsState {
  /** The id this tab answers as, or null while nothing has been chosen. */
  current: string | null
  /** The one quiet line about a loaded session's agent, retired by a Restart. */
  notice: string | null
  /** Choosing an agent: from any row to any other, and never an id the list lacks. */
  select: (id: string, rows: readonly AgentRow[]) => void
  /** Adopts a read's rows, resolving the selection against it. */
  adopt: (rows: readonly AgentRow[]) => void
  clearNotice: () => void

  // -- the Agents dialog's own state -----------------------------------------

  /** The card is up. It is the slice's, not the component's, because the pencil
   * that opens it lives in another feature and the auto-save has to know whether
   * a keystroke still belongs to a form on screen. */
  dialogOpen: boolean
  /** The forms the card holds, or null while it has read nothing. */
  draft: AgentDraft | null
  /** The shown section: a stored row's id, or `CREATION_KEY` while a new agent is
   * being typed. It is a *section* key and never an agent id. */
  sectionKey: string | null
  /** The form being typed for an agent the store does not hold. */
  creation: AgentEntry | null
  /** The delete awaiting its answer: the row it was asked for, and the question
   * asked about it. The question is held **as it was asked**, beside the name the
   * list showed then, so typing the label afterwards does not re-aim it. */
  pendingDelete: { id: string; question: string } | null
  /** The last refused write's sentence, in the store's own words. */
  writeRefusal: string | null
  /** The read's own failure, said by the card rather than inherited. */
  readError: string | null
  /** A read is on its way. The card's progress line, and nothing else's. */
  reading: boolean

  openDialog: () => void
  /** Leaving writes nothing of its own — the auto-save has written everything by
   * the time `Close` is clicked — but it drops the forms and the pending question. */
  closeDialog: () => void
  /** Add: a form with no row, and the list gains nothing for it. */
  startCreation: () => void
  /** Typing into one form. The id follows the Label only while it has not been
   * corrected by hand, which the caller decides — this only stores what is typed. */
  editEntry: (key: string, patch: Partial<AgentEntry>) => void
  /** Ask about a stored row. The question is the rules module's answer for the row
   * as it stands then, and it is held beside the id. */
  askDelete: (id: string, question: string) => void
  dismissDelete: () => void
  setWriteRefusal: (sentence: string | null) => void
  setReadError: (sentence: string | null) => void
  setReading: (reading: boolean) => void
}

/** The creation form's section key. It is spelled with a character the payload's
 * id pattern cannot produce, so it can never collide with a stored row's id —
 * and the id typed into that form is nobody's key until the store answers for
 * it. */
export const CREATION_KEY = '#new'

export const useAgentsStore = create<AgentsState>()((set, get) => ({
  current: rememberedAgentId(),
  notice: null,

  // A client never invents an id: a row the list does not hold changes nothing.
  select: (id, rows) => {
    const next = rows.find((row) => row.id === id)
    if (!next) return
    rememberAgent(next.id)
    set({ current: next.id })
  },

  // The selection is resolved in one order, and each step says which authority
  // answered: a selection the new list still holds is kept (a refresh, or a
  // save); otherwise the **remembered** id, because that is the last agent the
  // user chose in this tab; otherwise the first entry — which is also what a
  // brand-new tab gets, having remembered nothing. A remembered id naming an
  // agent that is gone therefore falls back instead of leaving the composer with
  // nothing.
  adopt: (rows) => {
    const kept = rows.find((row) => row.id === get().current) ?? null
    const remembered = rows.find((row) => row.id === rememberedAgentId()) ?? null
    const chosen = kept ?? remembered ?? rows[0] ?? null
    if (chosen) set({ current: chosen.id })
  },

  clearNotice: () => set({ notice: null }),

  // -- the Agents dialog ------------------------------------------------------

  dialogOpen: false,
  draft: null,
  sectionKey: null,
  creation: null,
  pendingDelete: null,
  writeRefusal: null,
  readError: null,
  reading: false,

  // Opening *is* the read: the rows are the install's settings store, cached under
  // the composer's own query key, so the card can never show a list the dropdown
  // does not offer — and a read already in flight is joined rather than asked twice.
  openDialog: () => set({ dialogOpen: true }),

  closeDialog: () =>
    set({
      dialogOpen: false,
      // A refusal belongs to the visit it was made in: the bytes are in the store
      // or they are not, and the next open reads them from there.
      writeRefusal: null,
      readError: null,
      // A delete asked but never answered dies with the card: the pair is absent
      // from the DOM when it is closed, so a pending question must not survive to
      // be answered against a state it was not asked in.
      pendingDelete: null,
      // The **forms go with the close**, so a re-open reads the store afresh
      // rather than resuming a draft the store has already been told about.
      draft: null,
      creation: null,
      sectionKey: null,
    }),

  startCreation: () => {
    const held = get()
    set({
      creation: creationFormFor(held.draft),
      // The shown section is the creation form's own key, which is **not** any
      // row's key — so no row carries the selected mark, and that is the whole
      // signal.
      sectionKey: CREATION_KEY,
      // A pending question was asked about a row the card is leaving: moving the
      // selection abandons it rather than letting the answer name one row and
      // delete another.
      pendingDelete: null,
    })
  },

  // The entry is replaced, not mutated: a form the components are reading has to
  // be a new reference for the auto-save's effect to see the keystroke at all.
  editEntry: (key, patch) => {
    const held = get()
    if (key === CREATION_KEY) {
      if (!held.creation) return
      set({ creation: { ...held.creation, ...patch } })
      return
    }
    if (!held.draft) return
    const entries = held.draft.entries.map((entry) =>
      entry.id === key ? { ...entry, ...patch } : entry,
    )
    if (entries.every((entry, index) => entry === held.draft?.entries[index])) return
    set({ draft: { ...held.draft, entries } })
  },

  // Asking captures the subject and the question **now**: the question is the rules
  // module's answer about the row as it stands, so a label typed afterwards cannot
  // re-aim the pair already on screen.
  askDelete: (id, question) => set({ pendingDelete: { id, question } }),
  dismissDelete: () => set({ pendingDelete: null }),
  setWriteRefusal: (writeRefusal) => set({ writeRefusal }),
  setReadError: (readError) => set({ readError }),
  setReading: (reading) => set({ reading }),
}))

/**
 * The agent a turn would run as: the row the selection names, but only once the
 * list has answered. A composer that never read the list cannot name an agent it
 * has not read, and there is no server-side default to lean on — so this answers
 * null and the send is refused rather than guessing.
 */
export function agentInPlay(
  read: { data: AgentsPayload | undefined },
  current: string | null,
): AgentRow | null {
  if (!read.data) return null
  return read.data.agents.find((row) => row.id === current) ?? null
}
