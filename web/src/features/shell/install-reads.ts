// The installation-scoped read the bar answers with.
//
// It is the **install's**, not the folder's: servers and models are rows of the
// settings store, so a tab moving to another folder changes neither and the bar
// re-reads nothing. It is issued at boot (`app/App.tsx`) and read back here from
// the same cache entry — one key, one fetcher, declared once in
// `shared/api/queries.ts` — which is what makes "a workspace switch does not
// re-read the connection" true by construction.
//
// A failed config read is an answer, not a gap: an unusable store refuses the
// read with 422 and its own sentence naming the path, and that sentence is what
// the bar shows.

import { useQuery } from '@tanstack/react-query'

import { configQuery } from '../../shared/api/queries'
import { type ConfigPayload, type ConfigStoreState } from '../../shared/api/schema/config'

/** `GET /api/config` — the catalogue and the store's own state. */
export function useConfigRead() {
  return useQuery(configQuery())
}

/**
 * The bar's **store-level** line: is the settings store usable, and does it hold
 * at least one model?
 *
 * Whether *this* turn can run is the composer's answer — that is where the agent
 * is chosen and where the fix is one click away — so the bar says nothing about
 * the selected agent. One warning in two places would mean two sentences to keep
 * in step.
 *
 * The wording is split deliberately: an unusable store speaks for itself, 422
 * with a sentence naming its path, and that sentence is shown verbatim. "No model
 * configured" is the bar's own, because there is no server sentence for a store
 * that is perfectly usable and simply empty.
 */
export function storeLineOf(
  read: { data: ConfigPayload | undefined; error: unknown },
  noModel: string,
): string | null {
  if (read.error) return sentenceOf(read.error)
  const store: ConfigStoreState | undefined = read.data?.store
  if (store && !store.usable) return store.sentence || null
  if (read.data && read.data.models.length === 0) return noModel
  return null
}

// The client re-spells nothing: a refusal's message is already the server's
// sentence, and a transport failure's is already the network sentence.
function sentenceOf(error: unknown): string {
  return error instanceof Error ? error.message : String(error)
}
