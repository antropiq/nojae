// The connector wizard's rules ("Set me up!"), as plain functions.
//
// The wizard's **one** rule surface: every enablement verdict, every tooltip and
// the dialog's one message are answered here, and the dialog renders the answers.
// No rule about what a control may do is written in the component, so a rule
// cannot drift from the button that shows it — and an inert control always
// explains itself, because its accessible name when live and its reason when not
// are one string moving as one.
//
// Two buttons open **one** three-page dialog (choose → prepare → apply). The
// family comes from the button that opened it and is never a question; only page
// 1's *source of candidates* differs. Nothing here writes a declaration file,
// starts or restarts a connector or a language server, installs a package or
// spawns the candidate — so nothing here reaches a hub, and nothing here arms or
// sends a chat turn. The snippet is text handed to the user; the install line is
// a composer draft and nothing else.
//
// Three consequences worth stating where the code can be read against them:
//
//  * **the only gate is the model.** A reply streaming, a running batch, a locked
//    toggle set, an agent mode that switches this hub off and a hub route that
//    refused the workspace all leave the button live: discovery writes nothing
//    and starts nothing. The gate is `setMeUpSlotFor`'s one branch, and its inert
//    reason is `agent-rules`' existing no-model sentence for that row, reused
//    verbatim — one reason that reads differently in two tooltips is two reasons.
//  * **no numbers, anywhere.** The wizard's model calls belong to no
//    conversation: their tokens enter neither the session clock nor the cost
//    badges, so this module reads and writes neither, and no sentence it builds
//    carries a figure. Every page shows the header line instead.
//  * **one attempt, no waiting.** The two steps are deliberately not retried: a
//    retry on a post either duplicates a write or resumes a half-streamed reply,
//    and a dialog that silently sleeps through a backoff is worse than a named
//    failure the user can answer by pressing again. The three *reads* go through
//    Query, which retries a transport failure only.

import type { AgentRunFacts } from './agent-rules'
import { agentCanRun, agentNoModelSentence } from './agent-rules'
import type { WizardFamily, WizardInstallLines, WizardPreparePayload } from '../api/schema/wizard'
import { tr } from '../i18n'

/** The pages, in order, as **data** — the dialog walks this list and decides
 * nothing itself. Page 1's *source of candidates* is the one thing a family
 * changes, and it is named here beside the pages so the two cannot drift. */
export const PAGE_CHOOSE = 'choose'
export const PAGE_PREPARE = 'prepare'
export const PAGE_APPLY = 'apply'
export const PAGES = [PAGE_CHOOSE, PAGE_PREPARE, PAGE_APPLY]
export type WizardPage = (typeof PAGES)[number]

/** Page 1's candidate source per family: the committed catalogue for MCP, the
 * servers the model proposed for this folder for LSP — there is no LSP
 * catalogue. */
export const SOURCE_CATALOGUE = 'catalogue'
export const SOURCE_PROPOSAL = 'proposal'
export type WizardSource = typeof SOURCE_CATALOGUE | typeof SOURCE_PROPOSAL

export function candidateSource(family: WizardFamily | null): WizardSource | null {
  if (family === 'mcp') return SOURCE_CATALOGUE
  if (family === 'lsp') return SOURCE_PROPOSAL
  return null
}

/** The button's tooltip **and** its accessible name — one string, the app's
 * convention for an icon button. */
/** Read at call time from the catalogue, so a language switch re-renders it. */
export function setMeUpLabel(): string {
  return tr('settings.wizard.title')
}

/** The module-level spelling: read once at import, when the active language is
 * already resolved. */
export const SET_ME_UP_LABEL = setMeUpLabel()

/** The header line's lead. Read at call time so a language switch re-renders it.
 * The names after it are the connection read's; this module invents none of them
 * and adds no number. */
export function headerLead(): string {
  return tr('settings.wizard.headerLead')
}

/** The module-level lead tests and panels read without a render. */
export const HEADER_LEAD = headerLead()

/** The readiness pair — the two answers the resolution check gives. Spelled once
 * here so the dialog compares nothing; the *words* are the server's, because the
 * app owns them. */
export const READY = 'looks installed'
export const NOT_INSTALLED = 'not installed'

/** The platform keys an install line may carry. `any` is the line where no
 * platform differs, and a platform's own key beside it overrides that one. */
export const PLATFORM_WINDOWS = 'windows'
export const PLATFORM_POSIX = 'posix'
export const PLATFORM_ANY = 'any'
export type WizardPlatform = typeof PLATFORM_WINDOWS | typeof PLATFORM_POSIX

/** The three failures the wizard names apart, plus the stop that is a *fourth*
 * thing and must never read like one of them. Each is a plain sentence this
 * module owns, used only where the server said nothing; wherever the payload
 * carries a sentence, `failureSentence` hands that one back verbatim. */
export const FAILURE_ENDPOINT = 'endpoint'
export const FAILURE_UNREADABLE = 'unreadable'
export const FAILURE_NOTHING = 'nothing'
export type WizardFailureKind =
  typeof FAILURE_ENDPOINT | typeof FAILURE_UNREADABLE | typeof FAILURE_NOTHING

export function failureEndpointSentence(): string {
  return tr('settings.wizard.failureEndpoint')
}

export function failureUnreadableSentence(): string {
  return tr('settings.wizard.failureUnreadable')
}

/** The third failure, hardest to keep apart from the stop: the model answered and
 * was readable, and what it answered offers no entry this need can be built
 * from. It is a *failure* — a press may ask again — where the stop is the end of
 * the road, so the two never share a sentence. */
export function failureNothingSentence(): string {
  return tr('settings.wizard.failureNothing')
}

/** The module-level sentences tests read without a render. */
export const FAILURE_ENDPOINT_SENTENCE = failureEndpointSentence()
export const FAILURE_UNREADABLE_SENTENCE = failureUnreadableSentence()
export const FAILURE_NOTHING_SENTENCE = failureNothingSentence()

/** The one sentence the "none of these" road ends on: it names the declaration
 * file the entry would have belonged in and stops there. There is no entry, no
 * field and no link to the JSON editor — the user edits that file by hand. */
function stopSentenceLead(): string {
  return tr('settings.wizard.stopLead')
}

/** The copy action's two answers, read at call time. The confirmation is only
 * ever reached after the clipboard helper answered. */
function copiedLabel(): string {
  return tr('settings.wizard.copied')
}

function copyFailedLabel(): string {
  return tr('settings.wizard.copyFailed')
}

/** One line per step, while the step is in flight. A status line, never a token
 * stream: the wizard's calls are non-streaming by construction. Read at call
 * time so a language switch re-renders them. */
function waitingChooseMcp(): string {
  return tr('settings.wizard.waitingChooseMcp')
}

function waitingChooseLsp(): string {
  return tr('settings.wizard.waitingChooseLsp')
}

function waitingPrepare(): string {
  return tr('settings.wizard.waitingPrepare')
}

/** The connection read's answer, as the header line and the gate read it: three
 * names and one verdict, never a credential. */
export interface WizardConnection {
  agent?: string | null | undefined
  server?: string | null | undefined
  model?: string | null | undefined
  canRun?: boolean | undefined
  refusal?: string | null | undefined
}

/** A slot's answer: one string, which is the control's accessible name when it is
 * live and the reason it is inert when it is not. */
export interface WizardSlot {
  disabled: boolean
  label: string
}

function slotLive(label: string): WizardSlot {
  return { disabled: false, label }
}

function slotInert(label: string): WizardSlot {
  return { disabled: true, label }
}

export function textOf(value: unknown): string {
  return typeof value === 'string' ? value.trim() : ''
}

// ---------------------------------------------------------------------------
// The gate
// ---------------------------------------------------------------------------
//
// The gate is a table of *live*: a reply streaming, a batch running, the toggles
// locked by a started conversation, the active agent mode switching this hub off,
// and a hub route that refused the workspace all leave the button live.
// Discovery writes nothing and starts nothing, so nothing the toggles are gated
// by gates preparation — and the fields are accepted here rather than dropped on
// the floor, so the rule is *asserted* rather than merely intended.

export interface WizardGateContext {
  mode?: AgentRunFacts | null
  connection?: WizardConnection | null
  streaming?: boolean
  batchActive?: boolean
  togglesLocked?: boolean
  modeSwitchesHubOff?: boolean
  poolRefused?: string | null
}

/** The accepted-and-ignored fields, spelled out so a future edit that made one of
 * them gate the button has to delete a line here and read this comment. */
export function gateContext({
  mode = null,
  connection = null,
  streaming = false,
  batchActive = false,
  togglesLocked = false,
  modeSwitchesHubOff = false,
  poolRefused = null,
}: WizardGateContext = {}): Required<WizardGateContext> {
  return {
    mode,
    connection,
    // Read, deliberately, by nothing below.
    streaming: streaming === true,
    batchActive: batchActive === true,
    togglesLocked: togglesLocked === true,
    modeSwitchesHubOff: modeSwitchesHubOff === true,
    poolRefused: textOf(poolRefused) || null,
  }
}

// Can the agent the panel is showing run at all?
//
// Two authorities, in one order: the connection read's own `canRun` when it has
// answered, otherwise the agent row's `modelId` through `agentCanRun`. Neither
// re-derives the rule from two tables — that rule is `agent-rules`'s.
function canRunOf(ctx: Required<WizardGateContext>): boolean {
  if (ctx.connection && typeof ctx.connection.canRun === 'boolean') return ctx.connection.canRun
  return agentCanRun(ctx.mode)
}

// Why it cannot, in the app's existing words — exactly two of them, because there
// are exactly two states: a row carrying no model gets `agent-rules`'s own
// sentence, never a re-wording here; a row that *does* name a model the app cannot
// reach gets the server's refusal from the connection read, verbatim, because it
// names the state the row cannot see.
function reasonOf(ctx: Required<WizardGateContext>): string {
  if (ctx.mode && !agentCanRun(ctx.mode)) return agentNoModelSentence(ctx.mode)
  return textOf(ctx.connection?.refusal) || agentNoModelSentence(ctx.mode)
}

/** The two buttons' one verdict: `{disabled, label}`. The same string is the
 * button's accessible name when live and its reason when inert, so the pair moves
 * as one or not at all. */
export function setMeUpSlotFor(context: WizardGateContext = {}): WizardSlot {
  const ctx = gateContext(context)
  // No hub state appears on this line, and that absence is the rule.
  if (canRunOf(ctx)) return slotLive(setMeUpLabel())
  return slotInert(reasonOf(ctx))
}

// ---------------------------------------------------------------------------
// Every sentence, as a plain function, each spelled once
// ---------------------------------------------------------------------------

/** The header line: whose reasoning the wizard spends, and on what. Present from
 * the moment the dialog opens and on every page. Three **names** and no number —
 * an unresolved half is not guessed, it is left out, because a header naming a
 * model nobody chose would be worse than a short line. */
export function headerLine(connection: WizardConnection | null | undefined): string | null {
  if (!connection) return null
  const agent = textOf(connection.agent)
  if (!agent) return null
  const server = textOf(connection.server)
  const model = textOf(connection.model)
  const lead = headerLead()
  if (!server || !model) return `${lead} ${agent}`
  return `${lead} ${agent} on ${server} — ${model}`
}

/** The line a page shows while its step is in flight — a status line, never a
 * token stream. */
export function waitingLine({
  loading = false,
  page = null,
  family = null,
}: {
  loading?: boolean
  page?: WizardPage | null
  family?: WizardFamily | null
}): string | null {
  if (!loading) return null
  if (page === PAGE_PREPARE) return waitingPrepare()
  return family === 'lsp' ? waitingChooseLsp() : waitingChooseMcp()
}

/** The three failures, pairwise distinct, and none of them the empty answer's
 * sentence. `carried` is the endpoint's or the model step's own sentence: when it
 * is there, its words are the words the page shows. */
export function failureSentence(kind: WizardFailureKind, carried: string | null = null): string {
  const said = textOf(carried)
  if (said) return said
  if (kind === FAILURE_UNREADABLE) return FAILURE_UNREADABLE_SENTENCE
  if (kind === FAILURE_NOTHING) return FAILURE_NOTHING_SENTENCE
  return FAILURE_ENDPOINT_SENTENCE
}

/** The stop: one sentence naming the declaration file, and the end of the road.
 * Neither list carries a "none of these" entry, and there is no free-text field
 * and no link to the JSON editor behind this line. */
export function stopSentence(declarationPath: string | null = null): string {
  const path = textOf(declarationPath)
  if (!path) return stopSentenceLead() + tr('settings.wizard.stopGeneric')
  return `${stopSentenceLead()}${path}.`
}

/** The dialog's **one** message: the highest-priority line the page has to say,
 * and nothing competing with it. A failure outranks the stop, because a step that
 * did not answer is not an answer that found nothing; a connection read that
 * failed outranks a note, because it is why the header line is short. */
export function messageLine({
  failure = null,
  empty = false,
  connectionFailure = null,
  notes = [],
  declarationPath = null,
}: {
  failure?: string | null
  empty?: boolean
  connectionFailure?: string | null
  notes?: readonly string[]
  declarationPath?: string | null
}): { text: string; role: 'alert' | 'status' } {
  if (failure) return { text: failure, role: 'alert' }
  if (empty) return { text: stopSentence(declarationPath), role: 'status' }
  if (connectionFailure) return { text: connectionFailure, role: 'alert' }
  if (notes.length) return { text: notes.join(' · '), role: 'status' }
  return { text: '', role: 'status' }
}

/** The readiness line: the resolution's verdict, in the app's own words. `null`
 * when there is nothing to look up (a remote member carries no command). */
export function readinessLine(prepared: WizardPreparePayload | null): string | null {
  const value = textOf(prepared?.readiness)
  if (value === READY) return READY
  if (value === NOT_INSTALLED) return NOT_INSTALLED
  return null
}

/** The sentinel warning: the page says the entry will not authenticate until the
 * slot is replaced. The sentence is the server's; this module passes it through
 * and adds no second wording. */
export function sentinelWarning(prepared: WizardPreparePayload | null): string | null {
  return textOf(prepared?.valueWarning) || null
}

/** Which of the two value forms the member shows — `sentinel`,
 * `environment-reference` or `none` — so page 3 can say which one it is. */
export function valueForm(prepared: WizardPreparePayload | null): string | null {
  return textOf(prepared?.valueForm) || null
}

/** The duplicate-id warning: a warning, never a stop — the snippet is still
 * offered, and nothing changes until the user pastes it. */
export function duplicateWarning(prepared: WizardPreparePayload | null): string | null {
  return textOf(prepared?.duplicate) || null
}

/** The loader's verdict on the member, in the loader's own words. A refusal names
 * the field to change because the hub's loader does. */
export function verdictLine(prepared: WizardPreparePayload | null): string | null {
  return textOf(prepared?.verdict) || null
}

/** What the loader noticed besides its verdict — an unresolved `${NAME}`, the
 * reach refusal saying a `local` candidate cannot be started here. */
export function verdictNotes(prepared: WizardPreparePayload | null): string[] {
  const notes = prepared?.verdictNotes
  return Array.isArray(notes) ? notes.filter((note) => textOf(note)) : []
}

/** The lines the member's shape had to decide (a workspace root, an executable,
 * a key's slot) — one line each, so the reasoning is visible rather than
 * summarised away. */
export function decisionLines(prepared: WizardPreparePayload | null): string[] {
  const lines = prepared?.decisions
  return Array.isArray(lines) ? lines.filter((line) => textOf(line)) : []
}

/** The missing-file sentence: the file has to be created, the member goes inside
 * an object at its top level, and this is the absolute path to create. The
 * snippet stays a **member** either way — the wizard never emits a whole file,
 * and creating the file is the user's act like every other write. */
export function missingFileSentence(prepared: WizardPreparePayload | null): string | null {
  if (!prepared || prepared.declarationExists !== false) return null
  const path = textOf(prepared.declarationPath)
  if (!path) return null
  return tr('settings.wizard.missingFile', { path })
}

/** The restart sentence: the app reads a declaration only at start-up, so a
 * restart is what applies the member — pointing at the panel's own restart
 * button. The wizard has no restart control of its own. */
export function restartSentence(): string {
  return tr('settings.wizard.restart')
}

/** The copy confirmation — reached only after the clipboard helper answered. */
export function copyConfirmation(copied: boolean | null): string | null {
  if (copied === true) return copiedLabel()
  if (copied === false) return copyFailedLabel()
  return null
}

/** The copy action's own slot: inert until there is a member to copy, and its
 * label becomes the confirmation once the copy landed. */
export function copySlot({
  snippet = null,
  copied = null,
}: {
  snippet?: string | null
  copied?: boolean | null
}): WizardSlot {
  const confirmation = copyConfirmation(copied)
  if (confirmation) return slotLive(confirmation)
  if (!snippet) return slotInert(tr('settings.wizard.noMemberToCopy'))
  return slotLive(tr('settings.wizard.copyMember'))
}

/** The page's one "continue": live once the page has an answer to act on, and its
 * inert reason says what is missing instead of leaving the user to guess. */
export function continueSlot({
  loading = false,
  page = null,
  hasChoice = false,
  hasPrepared = false,
}: {
  loading?: boolean
  page?: WizardPage | null
  hasChoice?: boolean
  hasPrepared?: boolean
}): WizardSlot {
  if (loading) return slotInert(tr('settings.wizard.waitingAnswer'))
  if (page === PAGE_CHOOSE) {
    return hasChoice
      ? slotLive(tr('settings.wizard.continue'))
      : slotInert(tr('settings.wizard.chooseCandidate'))
  }
  if (page === PAGE_PREPARE) {
    return hasPrepared
      ? slotLive(tr('settings.wizard.continue'))
      : slotInert(tr('settings.wizard.entryNotReady'))
  }
  return slotInert(tr('settings.wizard.nothingLeft'))
}

// ---------------------------------------------------------------------------
// The install line
// ---------------------------------------------------------------------------

/** The platform this browser is running on, in the two words an install line
 * uses. Only ever decides *which* of the lines to show: neither word is a rule
 * about the machine, and the payload carries the lines themselves. */
export function currentPlatform(
  nav: { userAgent?: string } | undefined = globalThis.navigator,
): WizardPlatform {
  const agent = String(nav?.userAgent ?? '')
  return /windows|win32|win64/i.test(agent) ? PLATFORM_WINDOWS : PLATFORM_POSIX
}

/** The line the user would run here: the platform's own key when the payload
 * carries one, else the platform-independent `any`. */
export function installLine(
  install: WizardInstallLines | null | undefined,
  platform: WizardPlatform = currentPlatform(),
): string | null {
  if (!install || typeof install !== 'object') return null
  const own = textOf(install[platform])
  if (own) return own
  return textOf(install[PLATFORM_ANY]) || null
}

/** Every line the payload carries, so a page can show the ones that differ per
 * platform: `[{platform, line}]`, `any` first. */
export function installLines(
  install: WizardInstallLines | null | undefined,
): { platform: string; line: string }[] {
  if (!install || typeof install !== 'object') return []
  const order = [PLATFORM_ANY, PLATFORM_WINDOWS, PLATFORM_POSIX]
  const rows: { platform: string; line: string }[] = []
  for (const platform of order) {
    const line = textOf(install[platform])
    if (line) rows.push({ platform, line })
  }
  return rows
}

/** Whether the answered page has anything to install at all. */
export function installSlot(install: WizardInstallLines | null | undefined): WizardSlot {
  if (!installLine(install)) return slotInert(tr('settings.wizard.installNothing'))
  return slotLive(tr('settings.wizard.handOver'))
}
