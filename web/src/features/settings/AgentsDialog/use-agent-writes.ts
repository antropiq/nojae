// The Agents card's three writes, as **one** Query mutation.
//
// They are mutations, not fetches in a component: the QueryClient's write rule —
// sent once, never retried — is what stops a held keystroke from putting the same
// row down twice, and a hard refusal (a 422 for a label that is taken, a route
// that refuses to change a row the app owns) reaches the card as **one final
// line**, in the store's own words.
//
// Every one of them answers with the read's whole payload, so the success path
// re-adopts the list instead of splicing the row it sent — which is what makes a
// refusal, a cascade or a re-asserted built-in visible without the client knowing
// the rule, and what re-baselines the auto-save so the same bytes are never
// posted twice.
//
// The invalidations are the live-update promise: the composer's dropdown reads
// the same cache entry this write replaces, and the Settings band's cross-store
// count reads the catalogue. No surface reloads by hand.

import { useMutation } from '@tanstack/react-query'

import { queryClient } from '../../../app/query-client'
import { apiSend, describeRefusal, EndpointRefusal } from '../../../shared/api/client'
import { queryKeys } from '../../../shared/api/keys'
import { agentsPayload, type AgentsPayload } from '../../../shared/api/schema/agents'
import { useAgentsStore } from '../../../store/agents'

/** The three routes, named by what they do to a row. */
export type AgentWriteRoute = 'agents/add' | 'agents/save' | 'agents/delete'

export interface AgentWrite {
  route: AgentWriteRoute
  body: Record<string, unknown>
}

export interface AgentWrites {
  /** A write is in flight — the one answer every verb's inertness reads. */
  saving: boolean
  submit: (input: AgentWrite) => Promise<AgentsPayload>
}

// A write that answers without the payload the read answers with is a contract
// break, and the fallback sentence names the route so the band's line says which
// write broke.
function parseAgents(body: unknown, route: string): AgentsPayload {
  try {
    return agentsPayload.parse(body)
  } catch {
    throw new EndpointRefusal(
      500,
      body,
      `Could not save the agent (${route}): the server answered with something unexpected.`,
    )
  }
}

export function useAgentWrites(): AgentWrites {
  const mutation = useMutation({
    mutationFn: async (input: AgentWrite) =>
      parseAgents(await apiSend<unknown>(`/api/${input.route}`, input.body), input.route),

    onError: (exc) => {
      // One final line, in the store's own words: a taken label, a row the app
      // owns, and a malformed body are all answered by the route, and the client
      // adds nothing to them.
      const sentence =
        exc instanceof EndpointRefusal
          ? describeRefusal(exc.body, `The write was refused (${exc.status})`)
          : exc instanceof Error
            ? exc.message
            : String(exc)
      useAgentsStore.getState().setWriteRefusal(sentence)
    },

    onSuccess: (body) => {
      useAgentsStore.getState().setWriteRefusal(null)
      // The write's answer **is** the new list: the cache entry the composer's
      // dropdown reads is replaced wholesale, so the dropdown and the card cannot
      // disagree about what the store holds.
      queryClient.setQueryData(queryKeys.agents(), body)
      // An agent gaining or losing its model moves the Settings band's cross-store
      // count, and a model named elsewhere can change the catalogue itself.
      void queryClient.invalidateQueries({ queryKey: queryKeys.config() })
      void queryClient.invalidateQueries({ queryKey: queryKeys.servers() })
    },
  })

  return {
    saving: mutation.isPending,
    submit: (input: AgentWrite) => mutation.mutateAsync(input),
  }
}
