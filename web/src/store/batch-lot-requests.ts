// The batch lot's requests: the folder they are asked about, the slot on it, and
// the writes a run makes around its turns.
//
// Nothing here reads or writes a store. Each function takes what it needs and
// answers what happened, so the lot's slice owns every piece of state while this
// file owns the wire — and neither imports the other.
//
// The folder is the run's **pin** when one is held and the tab's workspace
// otherwise; `''` is a value there (the interim "no field"), which is why the test
// is `??` and not `||`. One answer for every batch request, so a two-tab pair
// cannot list one folder's lot and turn into another's.

import {
  apiGet,
  describeRefusal,
  fetchOnce,
  parseResponse,
  withWorkspace,
} from '../shared/api/client'
import { queryKeys } from '../shared/api/keys'
import {
  batchDocumentationsPayload,
  batchLotPayload,
  type BatchDocumentationsPayload,
  type BatchLot,
} from '../shared/api/schema/batch'
import { queryClient } from '../app/query-client'
import { useWorkspaceStore } from './workspace'

/** What a read's failure says: the sentence, handed to the slice that owns where
 * it is shown. */
type Refuse = (message: string) => void

const messageOf = (exc: unknown): string => (exc instanceof Error ? exc.message : String(exc))

/** The folder one batch request belongs to: the run's pin, or the tab's folder. */
export function lotWorkspace(pinned: string | null): string {
  return pinned ?? useWorkspaceStore.getState().workspace
}

/** A batch request's URL: the lot's folder on the field, spelled by the one
 * helper, so no call site names the parameter. */
export function lotUrl(url: string, pinned: string | null): string {
  return withWorkspace(url, lotWorkspace(pinned))
}

// -- the two reads --------------------------------------------------------------

/** The dropdown's options: the `taskified` documentations of the workspace
 * `lotWorkspace` answers, the connectors the launch gate requires, and the agent
 * every one of those lots runs in.
 *
 * A read that fails is reported through `refuse`: an empty dropdown next to a
 * silent failure would read as "nothing planned here", a much less actionable
 * statement. The dialog re-reads on every open — a document that left `taskified`
 * must not stay offered, and a folder the tab has left is a different key.
 */
export function readDocumentations(
  pinned: string | null,
  refuse: Refuse,
): Promise<BatchDocumentationsPayload | null> {
  const root = lotWorkspace(pinned)
  return queryClient
    .fetchQuery({
      queryKey: queryKeys.batchDocumentations(root),
      queryFn: async () =>
        parseResponse(
          batchDocumentationsPayload,
          await apiGet(lotUrl('/api/batch/documentations', pinned)),
        ),
      // A folder the tab has left is a different key, and a document that left
      // `taskified` must not stay offered.
      staleTime: 0,
    })
    .catch((exc: unknown) => {
      refuse(messageOf(exc))
      return null
    })
}

/** The chosen documentation's lot, bodies included: fired when a documentation is
 * picked and once more right before Launch, because the lot could be stale by
 * then — a task the agent marked `done` must not be launchable off a stale read.
 */
export function readLot(
  documentation: number,
  pinned: string | null,
  refuse: Refuse,
): Promise<BatchLot | null> {
  const query = new URLSearchParams({ documentation: String(documentation) })
  return queryClient
    .fetchQuery({
      queryKey: queryKeys.batchLot(lotWorkspace(pinned), documentation),
      queryFn: async () =>
        parseResponse(batchLotPayload, await apiGet(lotUrl(`/api/batch/tasks?${query}`, pinned))),
      staleTime: 0,
    })
    .catch((exc: unknown) => {
      refuse(messageOf(exc))
      return null
    })
}

/** A second, quiet read of the same lot — the completion check's only source.
 *
 * Deliberately *not* the read above: the dialog is closed while a lot runs, so a
 * failed fetch must not write into the dialog's error line and leave the
 * launch-time lot inconsistent with the loop iterating it. Answers the lot, or
 * null when it could not be read.
 */
export async function rereadLot(
  documentation: number,
  pinned: string | null,
): Promise<BatchLot | null> {
  const query = new URLSearchParams({ documentation: String(documentation) })
  try {
    return parseResponse(batchLotPayload, await apiGet(lotUrl(`/api/batch/tasks?${query}`, pinned)))
  } catch {
    return null
  }
}

// -- the slot and the run's own writes -------------------------------------------

/** How one of the lot's `POST`s came back.
 *
 * The third case is the one the lot's gates are built around: a request that
 * never reached the server is not a refusal, and a server that is down explains
 * itself at the first task turn rather than in two sentences.
 */
export type LotPost =
  { outcome: 'answered' } | { outcome: 'refused'; sentence: string } | { outcome: 'unreachable' }

/** One `POST` of the lot's own routes, naming the documentation when it is about
 * one. `fallback` is the wording for a refusal whose body could not be read — the
 * slice owns that sentence, this file only asks for the server's.
 */
async function postLot(
  url: string,
  documentation: number | null,
  fallback: string,
): Promise<LotPost> {
  try {
    const res = await fetchOnce(url, {
      method: 'POST',
      ...(documentation === null
        ? {}
        : {
            headers: { 'content-type': 'application/json' },
            body: JSON.stringify({ documentation }),
          }),
    })
    if (res.ok) return { outcome: 'answered' }
    const body: unknown = await res.json().catch(() => null)
    return { outcome: 'refused', sentence: describeRefusal(body, fallback) }
  } catch {
    return { outcome: 'unreachable' }
  }
}

/** The launch's question: may this workspace take its lot slot? */
export function claimLotSlotRequest(pinned: string | null, fallback: string): Promise<LotPost> {
  return postLot(lotUrl('/api/batch/lot/claim', pinned), null, fallback)
}

/** The slot, given back: idempotent on the server, while the owed-record business
 * stays with the slice that holds it. */
export function releaseLotRequest(pinned: string | null, fallback: string): Promise<LotPost> {
  return postLot(lotUrl('/api/batch/lot/release', pinned), null, fallback)
}

/** The lot is in the run: its stale rows freed, its map row `on_going`, its
 * document `in_progress`. A refusal here is a lot that never started. */
export function openLotRequest(
  pinned: string | null,
  documentation: number,
  fallback: string,
): Promise<LotPost> {
  return postLot(lotUrl('/api/batch/lot/open', pinned), documentation, fallback)
}

/** The lot's ending, waited for by nobody: the server judges it by the task rows,
 * so the request says only which documentation ran. */
export function closeLotRequest(
  pinned: string | null,
  documentation: number,
  fallback: string,
): void {
  void postLot(lotUrl('/api/batch/lot/close', pinned), documentation, fallback)
}
