// The installation-scoped reads, declared once.
//
// They are the install's, not the folder's: servers, models and agents are rows
// of the settings store, so a tab moving to another folder changes neither and
// nothing here is re-read. They are issued at boot and read back from the same
// cache entry — one key, one fetcher — which is what makes "a workspace switch
// does not re-read the connection" true by construction, and what stops two
// screens spelling one key twice (whichever fetcher ran first would decide what
// the other finds in the cache).
//
// A failed config read is an answer, not a gap: an unusable store refuses the
// read with 422 and its own sentence naming the path, and that sentence is what
// the app shows.
//
// The workspace-scoped reads live beside their own domain — `hubs.ts` for the
// connectors, `fs.ts` for the tree — and `sentMessagesQuery` below is the one
// here that names a folder.

import type { QueryFunction, QueryKey } from '@tanstack/react-query'

import { apiGet, parseResponse, withWorkspace } from './client'
import { queryKeys } from './keys'
import { agentsPayload, type AgentsPayload } from './schema/agents'
import { configPayload, type ConfigPayload } from './schema/config'
import { healthPayload } from './schema/health'
import { sentMessagesPayload, type SentMessagesPayload } from './schema/recall'

/** How often the reachability probe is re-asked.
 *
 * A restarted backend sends the browser no event, so the only way the indicator can
 * be right without a reload is to keep asking. The route reads no file and no
 * process, so the poll costs nothing on a local network. It belongs to the
 * declaration rather than to the component that shows the answer: two observers of
 * one key with different options would leave whichever rendered last deciding
 * whether the poll runs at all.
 */
export const HEALTH_POLL_MS = 5000

/** The read's declaration, so the boot and every reader spell it once. */
export interface QueryDeclaration<T> {
  queryKey: QueryKey
  queryFn: QueryFunction<T>
}

/** `GET /api/config` — the install's models, servers and boot flags. */
export function configQuery(): QueryDeclaration<ConfigPayload> {
  return {
    queryKey: queryKeys.config(),
    queryFn: async () => parseResponse(configPayload, await apiGet('/api/config')),
  }
}

/** `GET /api/agents` — the rows a turn can be sent as. */
export function agentsQuery(): QueryDeclaration<AgentsPayload> {
  return {
    queryKey: queryKeys.agents(),
    queryFn: async () => parseResponse(agentsPayload, await apiGet('/api/agents')),
  }
}

/**
 * `GET /api/health` — reachability, and what this process was booted with.
 *
 * The bar's indicator and the Settings dialog's boot-flags section read the same
 * entry, so the poll belongs to the declaration: two observers of one key with
 * different options would leave whichever rendered last deciding whether the poll
 * runs at all.
 */
export function healthQuery() {
  return {
    queryKey: queryKeys.health(),
    queryFn: async () => parseResponse(healthPayload, await apiGet('/api/health')),
    refetchInterval: HEALTH_POLL_MS,
  }
}

/**
 * `GET /api/sent-messages` — this folder's buffer of sent messages, oldest first.
 *
 * The store owns the buffer and a tab's view of it is its own: no cache beyond
 * the query's, no pushed event, no polling. Nothing mounts this yet — the
 * composer's walk is the first reader.
 */
export function sentMessagesQuery(root: string): QueryDeclaration<SentMessagesPayload> {
  return {
    queryKey: queryKeys.sentMessages(root),
    queryFn: async () =>
      parseResponse(sentMessagesPayload, await apiGet(withWorkspace('/api/sent-messages', root))),
  }
}
