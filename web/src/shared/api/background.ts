// The background lot's read for the Planner's spy window, declared once.
//
// The trace is the raw output of the lot running on this workspace's selected
// specification, and one trace belongs to the workspace: the key carries the
// folder, so a tab that moves is not shown another folder's frames.
//
// **No interval here.** Whether a lot still runs is state this module has no
// business reading, so the poll rides with the reader — the spy window — rather
// than with the declaration.

import { apiGet, parseResponse, withWorkspace } from './client'
import { queryKeys } from './keys'
import type { QueryDeclaration } from './queries'
import { batchBackgroundTracePayload, type BatchBackgroundTracePayload } from './schema/batch'

/** `GET /api/batch/background/trace` — the frames of this workspace's background
 * lot's trace, oldest first, or no trace at all. */
export function backgroundTraceQuery(root: string): QueryDeclaration<BatchBackgroundTracePayload> {
  return {
    queryKey: queryKeys.backgroundTrace(root),
    queryFn: async () =>
      parseResponse(
        batchBackgroundTracePayload,
        await apiGet(withWorkspace('/api/batch/background/trace', root)),
      ),
  }
}
