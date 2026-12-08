// One read, retried, and a sentence for when it still fails.
//
// Why: a settings dialog opens by fetching four or five things at once, and the
// browser's network stack raises `TypeError: Error in input stream` whenever a
// request's connection dies mid-flight — a Wi-Fi drop, a laptop waking, a proxy
// restarting. Without a second attempt the dialog shows the raw TypeError and the
// user has to reopen it; with one, a short blip is invisible.
//
// The retry is scoped to **reads** and to **transport failures only**: a 4xx or
// 5xx reached the server fine, so the caller renders that answer, and retrying a
// 422 would hide a real error behind a longer wait. A retry on a write would
// duplicate it, and a retry on the chat stream would stack a second budget on top
// of the server's own `--network-max-retry`.

import { z } from 'zod'

import { i18n } from '../i18n'
import { routeIdentityRefusal } from './session-seam'

/** Attempts after the first one. */
export const TRANSPORT_RETRIES = 2
/** Base of the exponential backoff between attempts. */
export const TRANSPORT_BASE_DELAY_MS = 300

export interface TransportOptions {
  retries?: number
  baseDelayMs?: number
  sleepFn?: (ms: number) => Promise<void>
}

function sleep(ms: number): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, ms))
}

/**
 * A request that never got an answer, as the app names it.
 *
 * The message is already the sentence the user sees, so a caller that only
 * renders `error.message` cannot get it wrong. The raw error is kept as the
 * `cause` for the console.
 */
export class TransportFailure extends Error {
  /** The request that broke, for whoever logs this. */
  readonly url: string

  constructor(url: string, cause: unknown) {
    super(describeTransportError(cause), { cause })
    this.name = 'TransportFailure'
    this.url = url
  }
}

/**
 * Is this failure the kind the browser may try again?
 *
 * True only when the request never reached the server. An endpoint refusal —
 * and above all the chat stream, whose wait is the server spending its own
 * retry budget — is never retried here.
 */
export function isTransportFailure(error: unknown): boolean {
  return error instanceof TransportFailure
}

/**
 * Was this failure one the session dropped — a 401 on a gated request?
 *
 * The kind every surface checks *before* it paints anything, because a drop is
 * not a failure to report: the tab is signed out, the sign-in screen is the
 * surface, and there is no sentence here to paint either way.
 */
export function isIdentityRefusal(error: unknown): boolean {
  return error instanceof IdentityRefusal
}

/**
 * Turn a transport failure into a sentence a person can act on.
 *
 * The raw error (`TypeError: Failed to fetch`, a DOMException for an abort, ...)
 * names a socket, not the problem. Once the retries are spent the one cause left
 * is an unreachable server, so that is what we say — the raw error stays in a
 * trailing bracket for the console, never as the message.
 */
export function describeTransportError(exc: unknown): string {
  const raw = exc instanceof Error ? `${exc.name}: ${exc.message}` : String(exc)
  return `Network unavailable — could not reach the server. Check the connection and try again. [${raw}]`
}

// -- the one spelling of the workspace ---------------------------------------

/**
 * The field the folder travels under, spelled here and in `keys.ts` only.
 *
 * A request cannot forget it and its name cannot drift from the server's reader.
 */
export const WORKSPACE_QUERY_FIELD = 'workspace'

/**
 * Add a folder to a request URL.
 *
 * An empty or absent root adds no field, which is the shape a tab that has not
 * resolved its folder yet sends — and the only route that answers such a request
 * about the installation folder is the boot read of `/api/workspace`.
 */
export function withWorkspace(url: string, root: string | null | undefined): string {
  if (!root) return url
  const separator = url.includes('?') ? '&' : '?'
  return `${url}${separator}${WORKSPACE_QUERY_FIELD}=${encodeURIComponent(root)}`
}

// -- the language the backend answers in ---------------------------------------

/**
 * The header that says which language the interface is in, so the backend
 * renders its refusals in it. Read at request time, never at boot: a language
 * switch in the settings applies to the next request as it is made.
 */
export function languageHeaders(): Record<string, string> {
  return { 'Accept-Language': i18n.language }
}

/** The caller's own headers merged over the language one (same key, theirs wins). */
function headersWithLanguage(headers: Record<string, string> = {}): Record<string, string> {
  return { ...languageHeaders(), ...headers }
}

// -- the two attempts, and the one budget ------------------------------------

/**
 * One request, and the failure kind attached to it when nothing answered.
 *
 * A status is an answer, so it comes back as a `Response` for the caller to
 * render — never as a thrown error.
 */
export async function fetchOnce(url: string, options: RequestInit = {}): Promise<Response> {
  try {
    return await fetch(url, options)
  } catch (exc) {
    throw new TransportFailure(url, exc)
  }
}

/**
 * A GET, retried while the failure is that no answer came back at all.
 *
 * The backoff is exponential and never runs after the last attempt. This is the
 * budget for a read that lives outside Query; a query's fetcher uses `apiGet`,
 * because the QueryClient applies the same rule there.
 */
export async function fetchWithRetry(
  url: string,
  options: RequestInit = {},
  {
    retries = TRANSPORT_RETRIES,
    baseDelayMs = TRANSPORT_BASE_DELAY_MS,
    sleepFn = sleep,
  }: TransportOptions = {},
): Promise<Response> {
  for (let attempt = 0; ; attempt += 1) {
    try {
      return await fetchOnce(url, options)
    } catch (exc) {
      if (!(exc instanceof TransportFailure) || attempt >= retries) throw exc
      await sleepFn(baseDelayMs * 2 ** attempt)
    }
  }
}

/** The QueryClient's retry predicate: the failure kind, not the count, decides. */
export function shouldRetryFailure(failureCount: number, error: unknown): boolean {
  return isTransportFailure(error) && failureCount < TRANSPORT_RETRIES
}

/** The same backoff `fetchWithRetry` uses, so both paths wait the same way. */
export function transportRetryDelay(failureCount: number): number {
  return TRANSPORT_BASE_DELAY_MS * 2 ** failureCount
}

// -- the answer, or the server's sentence ------------------------------------

/**
 * The server's own sentence about a refusal, verbatim.
 *
 * The client re-spells no validation rule of its own, so a 422 is reported in
 * the words that produced it. FastAPI answers a body-validation failure with a
 * list, so that list is joined into one line.
 */
export function describeRefusal(body: unknown, fallback: string): string {
  const detail = (body as { detail?: unknown } | null)?.detail
  if (typeof detail === 'string' && detail) return detail
  if (Array.isArray(detail)) {
    const messages = detail.map((item) => {
      const loc = (item as { loc?: unknown } | null)?.loc
      const field = Array.isArray(loc) ? loc.filter((part) => part !== 'body').join('.') : ''
      const msg = (item as { msg?: unknown } | null)?.msg
      return field ? `${field}: ${msg ?? 'invalid'}` : (msg ?? 'invalid')
    })
    if (messages.length) return messages.join(' · ')
  }
  return fallback
}

/**
 * A request the server answered and refused.
 *
 * The status travels because the caller is the one that decides what it means,
 * and a refusal that reaches an error handler has otherwise lost it.
 */
export class EndpointRefusal extends Error {
  readonly status: number
  readonly body: unknown

  constructor(status: number, body: unknown, sentence: string) {
    super(sentence)
    this.name = 'EndpointRefusal'
    this.status = status
    this.body = body
  }
}

/**
 * A request the server refused on identity, and this tab dropped.
 *
 * The refusal itself is deliberately not in here: `session-seam` holds the fact
 * ("this tab is refused") and not the server's sentence, so nothing handed
 * onwards can paint one. There is **no body** either — a dropped answer was never
 * an answer — which is why the schema check and the transport-sentence helpers
 * both stop at this, instead of inventing a second sentence out of the absence.
 */
export class IdentityRefusal extends Error {
  /** The request that was refused, for whoever logs this. */
  readonly url: string

  constructor(url: string) {
    super('This tab is not signed in; the request was dropped.')
    this.name = 'IdentityRefusal'
    this.url = url
  }
}

// A body that is not JSON, or an error answer whose body was empty, is read as
// null: the caller decides which of the two it is holding.
async function readJson(res: Response): Promise<unknown> {
  try {
    return await res.json()
  } catch {
    return null
  }
}

/**
 * The body of an answer, or the refusal of it.
 *
 * Exported because a read that owns its own retry still needs this half: the
 * body is what carries the sentence, and a response body can only be read once.
 * `acceptStatuses` are the statuses that are an answer, not a failure.
 *
 * A 401 is an **identity** refusal, not an endpoint one. It is routed to the
 * session seam, and unless it is the login's own answer it **throws** an
 * `IdentityRefusal` rather than returning `undefined`: a drop is a request that
 * never got an answer, so returning a body would let the caller go on to check a
 * schema against nothing and invent a second sentence of its own. Every other
 * refusal is untouched and keeps surfacing its server sentence.
 */
export async function readAnswer<T>(
  res: Response,
  url: string,
  acceptStatuses: readonly number[] = [],
): Promise<T> {
  const payload = await readJson(res)
  if (!res.ok && !acceptStatuses.includes(res.status)) {
    if (res.status === 401 && routeIdentityRefusal(url)) throw new IdentityRefusal(url)
    throw new EndpointRefusal(
      res.status,
      payload,
      describeRefusal(payload, `Request failed (${res.status})`),
    )
  }
  return payload as T
}

/**
 * A read that answers with its JSON body, or throws.
 *
 * It makes **one** attempt: the QueryClient owns the retry budget for a read a
 * query declares, and a second budget inside this one is the doubling that
 * corrupts a batch lot's accounting. A read that lives outside Query and wants
 * the retry calls `fetchWithRetry` and hands its `Response` to `readAnswer`.
 *
 * `acceptStatuses` is for the reads that treat a status as an answer rather than
 * a failure — a 404 that means "this file is not there", not "the request broke".
 * `headers` are the caller's own, merged under the options this helper owns.
 */
export async function apiGet<T>(
  url: string,
  options: { acceptStatuses?: readonly number[]; headers?: Record<string, string> } = {},
): Promise<T> {
  const init: RequestInit = { headers: headersWithLanguage(options.headers) }
  return readAnswer<T>(await fetchOnce(url, init), url, options.acceptStatuses)
}

/**
 * A write, sent once.
 *
 * There is no retry here on purpose: a POST that timed out in transit may have
 * been applied already, and re-sending it duplicates the write.
 *
 * `headers` are the caller's own (a bodyless write that must address a reply
 * carries one), merged under the JSON content type this helper owns.
 */
export async function apiSend<T>(
  url: string,
  body?: unknown,
  method = 'POST',
  headers: Record<string, string> = {},
): Promise<T> {
  const options: RequestInit = { method }
  if (body !== undefined) options.body = JSON.stringify(body)
  const all =
    body !== undefined
      ? { 'Content-Type': 'application/json', ...headersWithLanguage(headers) }
      : headersWithLanguage(headers)
  if (Object.keys(all).length) options.headers = all
  const res = await fetchOnce(url, options)
  return readAnswer<T>(res, url)
}

// -- the contract, checked at the boundary -----------------------------------

/**
 * A response that does not match the schema that describes it.
 *
 * The backend declares no `response_model`, so this is where the contract is
 * enforced: the offending fields are named, and the payload is kept for the
 * console.
 */
export class ResponseShapeError extends Error {
  readonly issues: readonly string[]

  constructor(issues: readonly string[], payload: unknown) {
    super(`Unexpected server response: ${issues.join('; ')}`, { cause: payload })
    this.name = 'ResponseShapeError'
    this.issues = issues
  }
}

/**
 * Check a response body against its schema.
 *
 * A mismatch is a visible error naming what broke, never a silent `undefined`
 * two screens away.
 */
export function parseResponse<S extends z.ZodType>(schema: S, payload: unknown): z.infer<S> {
  const result = schema.safeParse(payload)
  if (!result.success) {
    const issues = result.error.issues.map((issue) =>
      issue.path.length ? `${issue.path.join('.')}: ${issue.message}` : issue.message,
    )
    throw new ResponseShapeError(
      issues.length ? issues : ['the payload does not match the schema'],
      payload,
    )
  }
  return result.data
}
