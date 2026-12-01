// `POST /api/lsp/query`, spelled once.
//
// The route has no query key: its answer is about the buffer's current text, which
// travels with the request, so nothing stable identifies it. It is therefore a plain
// one-shot send, not a Query read — and it is **never retried**: a `starting` answer
// is the hub's own state, and the caller that wants to ask again asks on purpose.
//
// A refusal arrives as an `EndpointRefusal` carrying the route's sentence; the caller
// decides whether that is a field's clause or a gesture's dead end.

import { apiSend, withWorkspace } from './client'
import type { LspQueryInput } from './schema/lsp'

export async function postLspQuery(root: string, body: LspQueryInput): Promise<unknown> {
  return apiSend<unknown>(withWorkspace('/api/lsp/query', root), body, 'POST')
}
