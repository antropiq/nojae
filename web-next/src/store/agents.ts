// The agent a turn runs as: the composer's selection, and the tab's memory of it.
//
// The **list** is server state — rows of nojae's settings store, the same in
// every workspace — so it is read through Query under `queryKeys.agents()` and
// never copied into this store. What lives here is the other half: which row this
// tab answers as.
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
}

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
