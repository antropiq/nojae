// The Planner screen's two reads, spelled once.
//
// Both are **workspace-scoped**: the tree is the plan of the folder the tab is on,
// and a node of it belongs to that folder, so a tab that moves must not be shown
// another project's rows.
//
// Both are cached reads rather than one-shot calls: the tree is a question the
// screen holds, and a node's body a question about the row the user keeps
// selected. Nothing here is a buffer, so nothing is written back.
//
// Nothing is polled and nothing refetches on window focus: freshness is asked for
// when the screen is entered, and a timer would only re-read a store that no
// other process writes.

import { apiGet, parseResponse, withWorkspace } from './client'
import { queryKeys } from './keys'
import type { QueryDeclaration } from './queries'
import {
  plannerNodePayload,
  plannerTreePayload,
  type PlannerNodeKind,
  type PlannerNodePayload,
  type PlannerTreePayload,
} from './schema/planner'

/** `GET /api/planner/tree` — every specification of this folder, bodies left out:
 * identities, plus the fact of whether one holds a drafting thread. */
export function plannerTreeQuery(root: string): QueryDeclaration<PlannerTreePayload> {
  return {
    queryKey: queryKeys.plannerTree(root),
    queryFn: async () =>
      parseResponse(plannerTreePayload, await apiGet(withWorkspace('/api/planner/tree', root))),
  }
}

/** `GET /api/planner/node` — one node's body: a specification, a task with its
 * remarks and the specification that owns it, or a specification's drafting
 * thread as ordered turns. */
export function plannerNodeQuery(
  root: string,
  kind: PlannerNodeKind,
  id: number,
): QueryDeclaration<PlannerNodePayload> {
  return {
    queryKey: queryKeys.plannerNode(root, kind, id),
    queryFn: async () =>
      parseResponse(
        plannerNodePayload,
        await apiGet(withWorkspace(`/api/planner/node?kind=${kind}&id=${id}`, root)),
      ),
  }
}
