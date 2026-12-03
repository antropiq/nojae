// The WorkBench's memory bullets: the prompt helpers above the composer.
//
// The **rows** are server state — rows of nojae's settings store, the same in
// every workspace — so they live in the Query cache under the install-scoped
// `queryKeys.promptHelpers()` and are never copied into a slice. What the cache
// holds is what the row draws: as many bullets as the store answers with,
// **including none**. The bullets a fresh install shows were seeded into the
// store, so no bullet is invented here and no slot count is spelled here.
//
// The two numbers the form enforces travel in the same read's `caps`, so neither
// the character cap nor the colour a new bullet starts with is a client-side
// constant. A write answers the whole new list and no caps, so its answer is
// merged onto the read's caps rather than replacing them — and the list is
// re-adopted wholesale instead of splicing the row that was sent, which is what
// makes a re-numbered row (a delete before it) visible without the client
// knowing the rule.
//
// The writes are **install-scoped**: a folder change gives them no new key, asks
// nothing of them, and leaves the user's own habits where they are.

import { queryClient } from '../app/query-client'
import { apiGet, apiSend, parseResponse } from '../shared/api/client'
import { queryKeys } from '../shared/api/keys'
import {
  promptHelperWritePayload,
  promptHelpersPayload,
  type PromptHelperCaps,
  type PromptHelperRow,
  type PromptHelpersPayload,
} from '../shared/api/schema/promptHelpers'
import type { QueryDeclaration } from '../shared/api/queries'

/** The three routes, named by what they do to a row. */
type PromptHelperRoute = 'prompt-helpers/add' | 'prompt-helpers/save' | 'prompt-helpers/delete'

/**
 * `GET /api/prompt-helpers` — the bullets and the caps that bound them.
 *
 * One key, one fetcher, so the row, the dialog and a write's re-baseline cannot
 * spell it differently.
 */
export function promptHelpersQuery(): QueryDeclaration<PromptHelpersPayload> {
  return {
    queryKey: queryKeys.promptHelpers(),
    queryFn: async () => parseResponse(promptHelpersPayload, await apiGet('/api/prompt-helpers')),
  }
}

/** The bullets, in the store's insertion order — none until a read answers. */
export function promptHelperRows(read: {
  data: PromptHelpersPayload | undefined
}): readonly PromptHelperRow[] {
  return read.data?.slots ?? []
}

/** The bounds the form enforces, or null while nothing has answered. */
export function promptHelperCaps(read: {
  data: PromptHelpersPayload | undefined
}): PromptHelperCaps | null {
  return read.data?.caps ?? null
}

/** The caps of the cache entry the read filled, for a writer that holds no read. */
function capsInCache(): PromptHelperCaps | null {
  return queryClient.getQueryData<PromptHelpersPayload>(queryKeys.promptHelpers())?.caps ?? null
}

/**
 * The cap as a sentence — null when the content fits, or when no read answered a
 * cap (the server then refuses in the same words).
 *
 * The number is the payload's, never a client-side constant.
 */
export function capViolation(content: string, caps: PromptHelperCaps | null): string | null {
  const cap = caps?.contentMaxChars
  if (cap === undefined || !Number.isFinite(cap) || content.length <= cap) return null
  return `Content exceeds the ${String(cap)} character cap.`
}

/**
 * The colour a **new** bullet starts with: the store's, from the read's caps.
 *
 * Null means the read has not answered, and then the client invents no colour of
 * its own — the form has nothing to start a bullet on.
 */
export function newBulletColor(caps: PromptHelperCaps | null): string | null {
  return caps?.defaultColor ?? null
}

/** The bullets a write left behind, put back into the one cache entry. */
function adoptSlots(slots: PromptHelperRow[]): void {
  queryClient.setQueryData<PromptHelpersPayload>(queryKeys.promptHelpers(), (previous) => ({
    slots,
    ...(previous?.caps ? { caps: previous.caps } : {}),
  }))
}

/**
 * One write, sent once, answering with the whole list as the store now holds it.
 *
 * A refusal is thrown rather than swallowed: `EndpointRefusal.message` is already
 * the server's own sentence (a stale id's 404, an oversized body's 422), and the
 * dialog that asked is the surface that shows it.
 */
async function writeHelpers(
  route: PromptHelperRoute,
  body: Record<string, unknown>,
): Promise<PromptHelperRow[]> {
  const answer = parseResponse(
    promptHelperWritePayload,
    await apiSend<unknown>(`/api/${route}`, body),
  )
  adoptSlots(answer.slots)
  return answer.slots
}

/** Refuses an oversized bullet **before** the request, in the server's words. */
function refuseOversized(content: string): void {
  const violation = capViolation(content, capsInCache())
  if (violation) throw new Error(violation)
}

/** Appends one bullet. There is no free slot to fill, so the new row's id comes
 * back in the list the answer carries. */
export async function addPromptHelper(color: string, content: string): Promise<PromptHelperRow[]> {
  refuseOversized(content)
  return writeHelpers('prompt-helpers/add', { color, content })
}

/** Rewrites one bullet, addressed by its **id** — the handle the read handed out,
 * not the position the row draws. */
export async function savePromptHelper(
  id: number,
  color: string,
  content: string,
): Promise<PromptHelperRow[]> {
  refuseOversized(content)
  return writeHelpers('prompt-helpers/save', { id, color, content })
}

/** Removes one bullet. The store copies the whole database before the row goes,
 * so the dialog's confirmation is the only guard the user needs. */
export async function deletePromptHelper(id: number): Promise<PromptHelperRow[]> {
  return writeHelpers('prompt-helpers/delete', { id })
}

/** A read's or a write's failure, in the one sentence the surface shows. */
export function helperSentenceOf(error: unknown): string {
  return error instanceof Error ? error.message : String(error)
}
