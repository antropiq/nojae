// The Servers section's six writes, as **one** Query mutation.
//
// They are mutations, not fetches in a component: the QueryClient's write rule —
// sent once, never retried — is what stops a held keystroke from putting the same
// row down twice, and a hard refusal (a 422 for a name that is taken, a 404 for a
// row that has gone) reaches `onError` as **one final line**, with no retry.
//
// Every one of them answers with the read's whole envelope, so the success path
// re-adopts the tree instead of splicing the row it sent — which is what makes a
// cascade (a server delete taking its models) visible without the client knowing the
// rule, and what re-baselines the auto-save so the same bytes are never posted twice.
//
// The `onMutate` patch is the optimistic half, and it is deliberately narrow: it
// covers a **save** of a row that already has an id, because that is the only write
// whose result the client can predict. An add's id is the store's to assign and a
// delete's cascade is the schema's, so those two wait for the answer rather than
// inventing a row or un-inventing a subtree. `onError` puts the previous entry back,
// which is the same rule a failed read already follows: a write that did not land
// changes nothing on screen.
//
// The invalidations are the live-update promise. The dialog edits rows that the
// composer's dropdown and the occupancy badge read out of `GET /api/config`, and a
// model delete nulls the agents that pointed at it — so a landed write invalidates
// the catalogue and the agent list as well as the tree. No surface reloads by hand.

import { useMutation, useQueryClient } from '@tanstack/react-query'

import { apiSend, describeRefusal, EndpointRefusal } from '../../../shared/api/client'
import { tr } from '../../../shared/i18n'
import { queryKeys } from '../../../shared/api/keys'
import {
  connectionPayload,
  type ConnectionModel,
  type ConnectionPayload,
  type ConnectionServer,
} from '../../../shared/api/schema/config'
import { useSettingsStore } from '../../../store/settings'

/** The six routes, named by what they do to a row. */
export type ConnectionWriteRoute =
  'servers/add' | 'servers/save' | 'servers/delete' | 'models/add' | 'models/save' | 'models/delete'

export interface ConnectionWrite {
  route: ConnectionWriteRoute
  body: Record<string, unknown>
  /** The row the answer must address the form to: the posted name (the store strips
   * it, so the lookup strips it too) and the id when the write carried one. A new
   * model also names the server it is added under, so the lookup finds it **there**
   * and never adopts another server's row of the same name. */
  addressed?: {
    kind: 'server' | 'model'
    name: string
    id: number | null
    serverId?: number | null
  }
}

/** What the caller gets back: whether the write landed, and the server's sentence
 * when it did not. */
export interface WriteOutcome {
  ok: boolean
  sentence?: string
}

/** The one place the store's write routes are spelled. */
async function postConnectionWrite(input: ConnectionWrite): Promise<ConnectionPayload> {
  const body = await apiSend<unknown>(`/api/${input.route}`, input.body)
  return parseConnection(body, input.route)
}

// A write that answers without the envelope the read answers with is a contract
// break, and the fallback sentence names the route so the band's line is actionable.
function parseConnection(body: unknown, route: string): ConnectionPayload {
  try {
    return connectionPayload.parse(body)
  } catch {
    throw new EndpointRefusal(500, body, tr('settings.writes.saveRowFailed', { route }))
  }
}

/** The row a write addressed, in the tree the write answered. */
function savedRowOf(
  body: ConnectionPayload,
  addressed: ConnectionWrite['addressed'],
): ConnectionServer | ConnectionModel | null {
  if (!addressed) return null
  const wanted = addressed.name.trim()
  if (addressed.kind === 'server') {
    return (
      body.servers.find(
        (server) =>
          (addressed.id === null && server.name.trim() === wanted) || server.id === addressed.id,
      ) ?? null
    )
  }
  // A new model is looked up by name **within the server it is added under**: the
  // same name can legally exist under another server, and adopting that row's id
  // would point the next write at the wrong server's model.
  const models =
    addressed.id === null && addressed.serverId != null
      ? (body.servers.find((server) => server.id === addressed.serverId)?.models ?? [])
      : body.servers.flatMap((server) => server.models)
  return (
    models.find(
      (model) =>
        (addressed.id === null && model.name.trim() === wanted) || model.id === addressed.id,
    ) ?? null
  )
}

/** The optimistic patch: the addressed row, holding what was posted. */
function optimisticTree(
  current: ConnectionPayload | undefined,
  input: ConnectionWrite,
): ConnectionPayload | undefined {
  if (!current) return current
  const id = input.body.id
  if (typeof id !== 'number') return current
  const { id: _id, ...fields } = input.body
  if (input.route.startsWith('servers/')) {
    return {
      ...current,
      servers: current.servers.map((server) =>
        server.id === id ? { ...server, ...(fields as Partial<ConnectionServer>) } : server,
      ),
    }
  }
  return {
    ...current,
    servers: current.servers.map((server) => ({
      ...server,
      models: server.models.map((model) =>
        model.id === id ? { ...model, ...(fields as Partial<ConnectionModel>) } : model,
      ),
    })),
  }
}

export interface ConnectionWrites {
  /** A write is in flight — the one answer every verb's inertness reads. */
  saving: boolean
  submit: (input: ConnectionWrite) => Promise<ConnectionPayload>
}

export function useConnectionWrites(): ConnectionWrites {
  const client = useQueryClient()
  const settings = () => useSettingsStore.getState()

  const mutation = useMutation({
    mutationFn: postConnectionWrite,

    onMutate: async (input) => {
      // A read that is still on its way must not answer over a write the user just
      // made: the tree the write posted is newer than the answer about the old one.
      await client.cancelQueries({ queryKey: queryKeys.servers() })
      const previous = client.getQueryData<ConnectionPayload>(queryKeys.servers())
      const patched = optimisticTree(previous, input)
      if (patched && patched !== previous) client.setQueryData(queryKeys.servers(), patched)
      return { previous }
    },

    onError: (exc, _input, context) => {
      if (context?.previous) client.setQueryData(queryKeys.servers(), context.previous)
      // One final line, in the server's own words: a revoked key, a taken name, an
      // unknown model and a malformed body are all answered by the route, and the
      // client adds nothing to them.
      const sentence =
        exc instanceof EndpointRefusal
          ? describeRefusal(exc.body, tr('settings.writes.writeRefused', { status: exc.status }))
          : exc instanceof Error
            ? exc.message
            : String(exc)
      settings().setWriteError(sentence)
    },

    onSuccess: (body, input) => {
      settings().setWriteError(null)
      // The write's answer **is** the new tree: the cache entry the section renders is
      // replaced wholesale, so the rows on screen are the store's again and the
      // auto-save's baseline moves with them.
      client.setQueryData(queryKeys.servers(), body)
      // The tree next: the selection and the two forms are resolved against it.
      settings().adoptServers(body)
      // A write's answer points the dialog at the row it stored and **addresses the
      // draft in place** rather than re-filling it: the form keeps whatever was typed
      // while the write was in flight, which a re-fill from the store would silently
      // drop. An addressed draft is also what makes the next keystroke an update of
      // this row instead of a second add of it.
      const saved = savedRowOf(body, input.addressed)
      if (saved && input.addressed) {
        settings().adoptDraft(input.addressed.kind, saved, input.body, input.addressed.id)
      }
      // A write that landed while the dialog was **closed** — a flush racing a close
      // — must not leave a selection and two forms standing for a dialog that is not
      // on screen.
      if (!settings().open) settings().resetForms()
      // A deleted row's fetched listing and fetch error leave with it: the id may be
      // handed to a later server, and nothing about this endpoint describes that one.
      if (input.route === 'servers/delete' && typeof input.body.id === 'number') {
        settings().dropServerCaches(input.body.id)
      }
      // Everything this write made untrue elsewhere in the app: the catalogue the
      // composer's dropdown and the occupancy badge read, and the agent list whose
      // rows a model delete nulls.
      void client.invalidateQueries({ queryKey: queryKeys.config() })
      void client.invalidateQueries({ queryKey: queryKeys.agents() })
    },
  })

  return {
    /** A write is in flight — the one answer every verb's inertness reads. */
    saving: mutation.isPending,
    submit: (input: ConnectionWrite) => mutation.mutateAsync(input),
  }
}
