// The composer's agent verdicts, as plain functions.
//
// One read (`GET /api/agents`) answers for the dropdown, the pencil, the warning
// icon and the `agentMode` key of every chat payload, so the same verdict drives
// all four and no component re-derives a rule. The answer reads the row's **own**
// fields (`modelId` plus the resolved `modelName`) rather than joining two tables:
// the server spells whether a row can run at all.
//
// No agent id is named here. The app-owned row is recognised by the `readonly`
// and `deletable` flags the read carries, both of them data — which is also why
// no cap is spelled here either: the form's numbers arrive in the payload's
// `caps`, and the dialog enforces those.

import type { AgentCaps, AgentFinding, AgentRow, AgentsPayload } from '../api/schema/agents'
import type { ConfigModel } from '../api/schema/config'
import { tr } from '../i18n'

export type { AgentCaps } from '../api/schema/agents'

/**
 * The composer's warning, read at call time from the catalogue. One wording for
 * the icon's tooltip, its accessible name and the Send button's disabled reason,
 * so the user cannot read two different explanations of the same state.
 */
export function noModelWarning(): string {
  return tr('agents.noModelWarning')
}

/** The module-level warning tests and static callers compare against. */
export const NO_MODEL_WARNING = noModelWarning()

/** What a composer whose list never arrived says: it cannot name an agent it has
 * not read. Read at call time from the catalogue. */
export function agentListWarning(): string {
  return tr('agents.agentListWarning')
}

export const AGENT_LIST_WARNING = agentListWarning()

/** The row fields the composer's sentences read. A payload row and a dialog
 * entry answer the same way, so no caller has to convert one into the other. */
export type AgentRunFacts = Pick<
  AgentRow,
  'id' | 'label' | 'modelId' | 'modelName' | 'mcpEnable' | 'lspEnable'
>

/** Can this row run a turn at all? */
export function agentCanRun(row: AgentRunFacts | null | undefined): boolean {
  return !!row && row.modelId !== null && row.modelId !== undefined
}

/**
 * Does the agent in play switch that hub off, so the panel is disabled?
 *
 * Gated on the list having answered as much as on the flags: with a stale list
 * this client cannot know what the turn it is about to send would gate, so the
 * panels behave as they did before the feature (no gate). What the gate costs the
 * user is said by the panel's own row tooltip.
 */
export function modeBlocksHub(
  read: { data: AgentsPayload | undefined },
  row: AgentRunFacts | null,
  hub: 'mcp' | 'lsp',
): boolean {
  if (read.data === undefined) return false
  return !!row && row[`${hub}Enable`] === false
}

/** Has the read answered? A failed read leaves the composer unable to name an agent. */
export function agentListLoaded(read: { data: AgentsPayload | undefined }): boolean {
  return read.data !== undefined
}

/**
 * The one answer both the warning icon and the Send gate read: null when a turn
 * may be sent, otherwise the reason it may not. Three states, in the order the
 * user can act on them: the list never loaded; a loaded list with no selection;
 * the selected row has no model.
 */
export function selectedAgentGateReason(
  read: { data: AgentsPayload | undefined },
  row: AgentRunFacts | null,
): string | null {
  if (!agentListLoaded(read)) return agentListWarning()
  if (!row) return agentListWarning()
  if (!agentCanRun(row)) return noModelWarning()
  return null
}

/**
 * The sentence for a caller that **names** the agent (a lot refusing to launch).
 * The composer's icon does not use it: the icon is about the selection the user
 * can see, and must never name an agent id.
 */
export function agentNoModelSentence(row: AgentRunFacts | null): string {
  const who = String(row?.label ?? '').trim() || tr('agents.theSelectedAgent')
  return tr('agents.noModelSentence', { who })
}

/** The per-option tooltip: what this agent's turn may reach. */
export function modeHint(row: AgentRunFacts): string {
  const mcp = row.mcpEnable !== false
  const lsp = row.lspEnable !== false
  // Three shapes, so the join reads as prose in every shipped language.
  let tools: string
  if (mcp && lsp) tools = tr('agents.toolsAvailableBoth')
  else if (mcp) tools = tr('agents.toolsAvailableMcp')
  else if (lsp) tools = tr('agents.toolsAvailableLsp')
  else tools = tr('agents.noTools')
  return tr('agents.modeHintLine', { label: row.label, tools })
}

/**
 * The select's own title: what the **selected** agent runs as and on, in three
 * lines — `<agent>: <server>`, `model: <model>`, and the two hubs with their
 * verdict. The server name comes from the catalogue entry the row points at, and
 * the model name from that entry or — while the catalogue has not been read —
 * from the name the row carries itself. A half that cannot be named is dropped,
 * never guessed.
 */
export function modeSelectTitle({
  row,
  models = [],
  batchActive = false,
}: {
  row: AgentRunFacts | null
  models?: readonly ConfigModel[]
  batchActive?: boolean
}): string {
  if (!row) return ''
  const entry = models.find((model) => model.id === row.modelId)
  const modelName = String(entry?.name ?? row.modelName ?? '').trim()
  const serverName = String(entry?.serverName ?? '').trim()
  const lines = [serverName ? `${row.label}: ${serverName}` : row.label]
  if (modelName) lines.push(tr('agents.modeTitleModel', { model: modelName }))
  const on = tr('agents.hubOn')
  const off = tr('agents.hubOff')
  lines.push(
    `MCP: ${row.mcpEnable !== false ? on : off}, LSP: ${row.lspEnable !== false ? on : off}`,
  )
  if (batchActive) lines.push(tr('agents.modeTitleLotPinned'))
  return lines.join('\n')
}

/**
 * Whether the whole select is inert: a running lot whose agent the runner took at
 * launch, and nothing else. A mid-stream switch is not in here — the server
 * accepts an `agentMode` change at any point in a thread, so switching cannot
 * reach the turn already in flight.
 */
export function modeSelectDisabled(batchActive = false): boolean {
  return !!batchActive
}

/**
 * One quiet line about what the store's read noticed. Not a modal and not a
 * banner: a warning that cannot be dismissed would nag on every turn. The agents
 * are rows, so the line names the dialog the user can fix them in.
 */
export function findingsLine(findings: readonly AgentFinding[] | undefined): string | null {
  const count = findings?.length ?? 0
  if (!count) return null
  return tr('agents.findingsLine', { count })
}

/** What a loaded session's agent answers: the row to use, and what to say about it. */
export interface SessionAgentMode {
  current: string | null
  notice: string | null
}

/**
 * The agent a loaded session file asked for, judged against the rows the read
 * answered.
 *
 * **The file wins over the tab's memory**, which is the one place the two kinds of
 * state meet: the file describes the conversation, `sessionStorage` describes the
 * tab, and the more specific one answers a resume. An unknown id falls back to the
 * list's first entry — never to a different persona silently, and never by
 * refusing to load the conversation.
 */
export function sessionAgentMode(
  rows: readonly AgentRow[],
  rawId: string | null,
  listLoaded: boolean,
): SessionAgentMode {
  const wanted = typeof rawId === 'string' ? rawId.trim() : ''
  if (!wanted) {
    // A v3 file carries no agent: the composer keeps the one it had.
    return { current: null, notice: null }
  }
  if (!listLoaded) {
    // Nothing trustworthy to judge it against, and the composer already refuses to
    // send without a list. Said out loud, because a saved agent that silently does
    // nothing reads as a bug.
    return {
      current: null,
      notice: tr('agents.sessionAgentListUnread', { id: wanted }),
    }
  }
  const found = rows.find((row) => row.id === wanted)
  if (found) return { current: found.id, notice: null }
  const fallback = rows[0] ?? null
  const label = fallback?.label ?? tr('agents.firstAgent')
  return {
    current: fallback?.id ?? null,
    notice: tr('agents.sessionAgentUnknown', { id: wanted, label }),
  }
}

// ===========================================================================
// The Agents dialog's rules.
//
// The dialog edits **the agent list itself**: there is no document behind it, no
// `mtime` to compare and no findings naming a JSON pointer, because the app is
// the store's only writer. What the form holds is what `GET /api/agents`
// answers, so the draft *is* the list, and every rule below judges that draft as
// a plain function so the components render answers instead of deriving them.
//
// No cap is spelled here: the id pattern and length, the label cap, the persona
// byte cap and the tool-iteration floor all arrive in the payload's `caps`,
// which is also what the server refuses against. And no agent id is named: the
// app-owned row is `readonly`, and whether Delete is offered is `deletable`.
// ===========================================================================

/**
 * How long a keystroke waits before it is written. Long enough that a word is
 * one write and not five, short enough that the save is over before the hand
 * leaves the keyboard. The same pause the Settings dialog's auto-save uses.
 */
export const AUTOSAVE_DELAY_MS = 600

/** The fields a form holds that the store can answer for, and therefore the only
 * ones a baseline records. `id` is absent on purpose: a stored row's id is
 * immutable, so it can never be the thing a close would lose. */
const BASELINE_FIELDS = [
  'label',
  'maxToolIteration',
  'mcpEnable',
  'lspEnable',
  'personaText',
  'modelId',
] as const

type BaselineField = (typeof BASELINE_FIELDS)[number]

/** What the store last said about one row — the plain field snapshot the form is
 * compared against, never what was typed. */
export interface AgentBaseline {
  label: string | null
  maxToolIteration: number | null
  mcpEnable: boolean | null
  lspEnable: boolean | null
  personaText: string | null
  modelId: number | null
}

/** One row as the dialog edits it. */
export interface AgentEntry {
  id: string
  /** A form the store holds no row for. */
  isNew: boolean
  /** The creation form's provenance for its id: the Label slug keeps the id up
   * to date only while the user has not corrected it by hand. */
  idEdited: boolean
  label: string
  /** A cleared number field is `''`, which means "no value" — not `0`. */
  maxToolIteration: number | string | null
  mcpEnable: boolean
  lspEnable: boolean
  personaText: string
  /** Which fields the user owns — server data, never an id comparison. */
  readonly: boolean
  /** Whether Delete is offered — a separate flag from `readonly`. */
  deletable: boolean
  modelId: number | null
  modelName: string | null
  /** What the store last answered for this row, or null when it was never stored. */
  baseline: AgentBaseline | null
}

/** The dialog's draft: the list, plus the caps it enforces and what the read
 * noticed. */
export interface AgentDraft {
  caps: AgentCaps
  findings: AgentFinding[]
  entries: AgentEntry[]
}

/** A slot's answer: one string, which is its accessible name when the control is
 * live and the reason it is inert when it is not — no second field to keep in
 * step with, so the two cannot drift. */
export interface AgentSlot {
  disabled: boolean
  label: string
}

function slotLive(label: string): AgentSlot {
  return { disabled: false, label }
}

function slotInert(label: string): AgentSlot {
  return { disabled: true, label }
}

/** A cap the payload answered with a usable number, or null for "no
 * client-side cap". */
function finite(value: number | undefined): number | null {
  return typeof value === 'number' && Number.isFinite(value) ? value : null
}

// -- the model dropdown -------------------------------------------------------

/** The model dropdown's empty option, and the sentence a form shows when it is
 * the answer. Spelled once: the empty option and "cannot run" are one fact.
 * Read at call time so a language switch re-renders it. */
export function noModelLabel(): string {
  return tr('agents.noModel')
}

/** The module-level name tests and the dropdown compare against. Read once at
 * import: the active language is decided before first paint and never changes
 * without a reload of the module graph. */
export const NO_MODEL_LABEL = noModelLabel()

/** The choices the dropdown offers, grouped by the server that names them. Plain
 * data reshaped from the connection read — no server is invented. */
export function modelChoices(
  servers: readonly { name?: string; models?: readonly { id: number; name: string }[] }[],
): { server: string; models: { id: number; name: string }[] }[] {
  const groups: { server: string; models: { id: number; name: string }[] }[] = []
  for (const server of servers) {
    const models = (server.models ?? []).map((model) => ({ id: model.id, name: model.name }))
    if (models.length) groups.push({ server: server.name ?? '', models })
  }
  return groups
}

/** The quiet line under a form's model dropdown: which model it will run on,
 * named by its server and its own name — or, when it has none, the same
 * "cannot run" wording the empty option uses. A row naming a model the catalogue
 * no longer holds cannot run either, so it gets that same sentence. */
export function modelLineFor(
  entry: Pick<AgentEntry, 'modelId'> | null,
  servers: readonly { name?: string; models?: readonly { id: number; name?: string }[] }[],
): string | null {
  if (!entry) return null
  if (entry.modelId === null || entry.modelId === undefined) return noModelLabel()
  for (const server of servers) {
    for (const model of server.models ?? []) {
      if (model.id === entry.modelId) return `${server.name ?? ''} · ${model.name ?? ''}`
    }
  }
  return noModelLabel()
}

// -- the caps, enforced as the user types -------------------------------------

function byteLengthOf(text: string): number {
  return new TextEncoder().encode(text).length
}

/** The slug a new agent's id starts as: lowercase, then letters/digits/'_'/'-',
 * within the payload's id cap, made unique against the ids already held. The
 * numbers come from the payload, never a literal here. */
export function slugForModeId(
  label: string,
  takenIds: readonly string[] = [],
  caps: AgentCaps = {},
): string {
  const maxIdChars = finite(caps.maxIdChars)
  let slug = String(label ?? '')
    .toLowerCase()
    .replace(/[^a-z0-9_-]+/g, '-')
    .replace(/^[-_]+|[-_]+$/g, '')
  if (!slug) slug = 'agent' // an empty slug is not an id; a neutral one is editable
  if (!/^[a-z]/.test(slug)) slug = `a-${slug}` // the pattern wants a lowercase start
  if (maxIdChars !== null && slug.length > maxIdChars) slug = slug.slice(0, maxIdChars)
  const taken = new Set(takenIds)
  if (!taken.has(slug)) return slug
  // Uniqueness: a numeric suffix, and the base gives up its tail for it — the
  // result never exceeds the cap, because an over-cap id is what the validator
  // refuses, and the form would then refuse its own create.
  for (let n = 2; ; n += 1) {
    const suffix = `-${n}`
    const base = maxIdChars === null ? slug : slug.slice(0, Math.max(1, maxIdChars - suffix.length))
    const candidate = `${base}${suffix}`
    if (!taken.has(candidate)) return candidate
  }
}

/** The ids the draft holds, minus one **entry**'s — matched by identity, not by
 * key, because a new agent whose typed id collides with an existing one must
 * still be told it collides. */
function takenIds(draft: AgentDraft | null, exceptEntry: AgentEntry | null = null): string[] {
  return (draft?.entries ?? []).filter((entry) => entry !== exceptEntry).map((entry) => entry.id)
}

export function slugForDraft(draft: AgentDraft | null, label: string): string {
  return slugForModeId(label, takenIds(draft), draft?.caps ?? {})
}

/** The persona's byte counter — the one counter the form shows. The cap is hard:
 * over it the store refuses the row, and the form blocks the write first. */
export function personaByteCount(text: string): number {
  return byteLengthOf(typeof text === 'string' ? text : '')
}

export function personaOverByteCap(draft: AgentDraft | null, text: string): boolean {
  const cap = finite(draft?.caps.maxPersonaBytes)
  return cap !== null && personaByteCount(text) > cap
}

/** The tool-iteration value's problem, or null: a floor and **no ceiling**, so
 * nothing here refuses a big number.
 *
 * An empty field is a problem, not "no value": the column is `NOT NULL` and the
 * store refuses anything below its floor, so a blank form that reported nothing
 * would post a 0 the server rejects. Saying it here is what lets the message
 * line answer before the click. */
export function toolIterationProblem(
  caps: AgentCaps,
  value: number | string | null,
): string | null {
  if (value === null || value === undefined || value === '') {
    return tr('agents.maxIterationsWhole')
  }
  const number = Number(value)
  if (!Number.isInteger(number)) return tr('agents.maxIterationsWhole')
  const floor = finite(caps.minToolIteration)
  if (floor !== null && number < floor) {
    return tr('agents.maxIterationsFloor', { floor })
  }
  return null
}

/** Whether an entry's id field is editable: **only while the agent is new**.
 * Renaming a stored id is a delete plus an add and silently orphans every saved
 * session that names it. */
export function idEditableFor(entry: AgentEntry | null): boolean {
  return !!entry && entry.isNew === true && entry.readonly !== true
}

/** Why a *new* agent's id is not usable, or null when it is: the payload's
 * pattern, the payload's length cap, and uniqueness against the ids already
 * held. Existing entries are not judged — their id is immutable. */
export function idValidityProblem(
  draft: AgentDraft | null,
  entry: AgentEntry | null,
): string | null {
  if (!entry || !idEditableFor(entry)) return null
  const caps = draft?.caps ?? {}
  const id = entry.id
  if (typeof id !== 'string' || !id) return tr('agents.idRequired')
  const maxIdChars = finite(caps.maxIdChars)
  if (maxIdChars !== null && id.length > maxIdChars) {
    return tr('agents.idTooLong', { max: maxIdChars })
  }
  if (typeof caps.idPattern === 'string' && new RegExp(caps.idPattern).test(id) === false) {
    return tr('agents.idPattern', { pattern: caps.idPattern })
  }
  if (takenIds(draft, entry).includes(id)) {
    return tr('agents.idTaken', { id })
  }
  return null
}

/** The row a label already belongs to, or null: two agents cannot answer to one
 * label (the schema's UNIQUE, refused in words by the route). */
function labelTakenBy(draft: AgentDraft | null, entry: AgentEntry): AgentEntry | null {
  const wanted = String(entry.label ?? '').trim()
  if (!wanted) return null
  return (
    (draft?.entries ?? []).find(
      (other) => other !== entry && String(other.label ?? '').trim() === wanted,
    ) ?? null
  )
}

/** Every problem **this entry's form** has, each naming the field it belongs to.
 * Nothing renders it per field: it is read only to build `saveRefusalFor`'s
 * sentence, so the rules stay the ones the server refuses against, said in the
 * card's one message line instead of under each field.
 *
 * A `readonly` row has one field the user owns, so only the model is judged —
 * every other column is the app's to re-assert. */
export function entryProblems(
  draft: AgentDraft | null,
  entry: AgentEntry | null,
): { field: string; message: string }[] {
  if (!entry) return []
  const caps = draft?.caps ?? {}
  const problems: { field: string; message: string }[] = []
  if (entry.readonly !== true) {
    const label = String(entry.label ?? '').trim()
    const maxLabelChars = finite(caps.maxLabelChars)
    if (!label) {
      problems.push({ field: 'label', message: tr('agents.labelRequired') })
    } else if (maxLabelChars !== null && label.length > maxLabelChars) {
      // The server measures the trimmed label against this same cap, so a stored
      // over-cap row is marked broken and its write refused in the line — not
      // discovered only when the store answers a 422 after the click.
      problems.push({
        field: 'label',
        message: tr('agents.labelTooLong', { max: maxLabelChars }),
      })
    } else if (labelTakenBy(draft, entry)) {
      problems.push({
        field: 'label',
        message: tr('agents.labelTaken', { label: String(entry.label).trim() }),
      })
    }
    const idProblem = idValidityProblem(draft, entry)
    if (idProblem) problems.push({ field: 'id', message: idProblem })
    if (personaOverByteCap(draft, entry.personaText)) {
      problems.push({
        field: 'systemMessage',
        message: tr('agents.personaOverCap', {
          count: personaByteCount(entry.personaText),
          max: caps.maxPersonaBytes,
        }),
      })
    }
    const capProblem = toolIterationProblem(caps, entry.maxToolIteration)
    if (capProblem) problems.push({ field: 'maxToolIteration', message: capProblem })
  }
  return problems
}

/** Why a write must not post this form, or null when it may be written: one
 * sentence saying the form must be completed, naming what is missing — which is
 * also the sentence the band says while it is incomplete. Built by reading
 * `entryProblems`, so the per-field wording is not re-derived here and a
 * half-typed agent is never posted just to be answered with a 422. */
export function saveRefusalFor(draft: AgentDraft | null, entry: AgentEntry | null): string | null {
  const problems = entryProblems(draft, entry)
  if (!problems.length) return null
  return tr('agents.formMustBeCompleted', {
    problems: problems.map((problem) => problem.message).join(' '),
  })
}

// -- the toolbar's slots, and the delete confirmation pair ---------------------

// Read from the catalogue at call time, so a language switch re-renders them.
const notReadLabel = () => tr('agents.notRead')
const writeInFlightLabel = () => tr('agents.writeInFlight')
const confirmationPendingLabel = () => tr('agents.confirmationPending')

/** The card's state, as every slot verdict reads it: has the list been read, is
 * a creation form being typed (a form with no row), is a write in flight, and is
 * a delete awaiting its answer. The defaults are the plainest state the card can
 * be in, so a caller passes only what it actually holds. */
export interface AgentSlotContext {
  loaded?: boolean
  creating?: boolean
  saving?: boolean
  confirming?: boolean
}

function slotContext({
  loaded = true,
  creating = false,
  saving = false,
  confirming = false,
}: AgentSlotContext = {}) {
  return {
    loaded: loaded !== false,
    creating: creating === true,
    saving: saving === true,
    confirming: confirming === true,
  }
}

/** **add** — live whenever the list is loaded (adding is not dangerous and writes
 * nothing). Its two reasons are both said in its tooltip: a creation is already
 * being typed (pressing add again would empty a form the user may have started),
 * or a write is in flight. */
export function addSlotFor(context: AgentSlotContext = {}): AgentSlot {
  const { loaded, creating, saving, confirming } = slotContext(context)
  if (!loaded) return slotInert(notReadLabel())
  if (saving) return slotInert(writeInFlightLabel())
  if (confirming) return slotInert(confirmationPendingLabel())
  if (creating) return slotInert(tr('agents.alreadyAdding'))
  return slotLive(tr('agents.add'))
}

/** Whether Delete is offered: user-created rows only, and never for a row that
 * does not exist yet. */
export function deleteOfferedFor(entry: AgentEntry | null): boolean {
  return !!entry && entry.isNew !== true && entry.deletable !== false
}

/** **delete** — the offer stays `deleteOfferedFor`'s answer; this adds the
 * reason, the write-in-flight case and the pending confirmation. The reasons are
 * the store's two flags, so nothing here names an agent id. */
export function deleteSlotFor(entry: AgentEntry | null, context: AgentSlotContext = {}): AgentSlot {
  const ctx = slotContext(context)
  if (!ctx.loaded) return slotInert(notReadLabel())
  if (!entry) return slotInert(tr('agents.selectRow'))
  if (!deleteOfferedFor(entry)) {
    return slotInert(entry.isNew === true ? tr('agents.notStoredYet') : tr('agents.ownedByNojae'))
  }
  if (ctx.saving) return slotInert(writeInFlightLabel())
  if (ctx.confirming) return slotInert(confirmationPendingLabel())
  return slotLive(tr('agents.delete'))
}

/** The question a delete is asked with, naming the row by the caption the list
 * already shows. Deleting an agent takes nothing that cannot be retyped, so the
 * question is the whole of it. */
export function deleteQuestionFor(entry: AgentEntry | null): string {
  return tr('agents.deleteQuestion', { caption: tabCaptionFor(entry) })
}

/** The delete pair, and whether it is in the DOM at all: **absent**, not hidden,
 * until a delete is being confirmed for a row that can be deleted. The question it
 * asks travels with it, answered for any row that can be deleted — the caller shows
 * it beside the verb that asked. A write in flight makes the pair inert rather than
 * queueing it. */
export function deleteConfirmationFor(
  entry: AgentEntry | null,
  context: AgentSlotContext = {},
): { rendered: boolean; question: string; cancel: AgentSlot | null; confirm: AgentSlot | null } {
  const ctx = slotContext(context)
  if (!deleteOfferedFor(entry)) {
    return { rendered: false, question: '', cancel: null, confirm: null }
  }
  const question = deleteQuestionFor(entry)
  if (!ctx.confirming) return { rendered: false, question, cancel: null, confirm: null }
  return {
    rendered: true,
    question,
    cancel: ctx.saving ? slotInert(writeInFlightLabel()) : slotLive(tr('agents.cancelDelete')),
    confirm: ctx.saving ? slotInert(writeInFlightLabel()) : slotLive(tr('agents.confirmDelete')),
  }
}

/** A form's caption: the Label field it currently holds, falling back to the id
 * when the label is empty. It follows the field live, which is why it is read
 * here and not remembered from the read. */
export function tabCaptionFor(entry: Pick<AgentEntry, 'id' | 'label'> | null): string {
  if (!entry) return ''
  const label = typeof entry.label === 'string' ? entry.label.trim() : ''
  return label || String(entry.id ?? '')
}

// -- the baseline, and which forms owe a write --------------------------------

function baselineOf(entry: AgentEntry): AgentBaseline {
  const held = entry as unknown as Record<string, unknown>
  const snapshot: Record<string, unknown> = {}
  for (const field of BASELINE_FIELDS) snapshot[field] = held[field] ?? null
  return snapshot as unknown as AgentBaseline
}

function putField(entry: AgentEntry, field: BaselineField, value: unknown): void {
  ;(entry as unknown as Record<string, unknown>)[field] = value
}

/** One store row as an editable entry. The baseline is captured here and nowhere
 * else, so it is *always* the store's answer and never what the user typed —
 * which is the whole invariant the write-owed question rests on. */
export function agentEntryOfRow(row: AgentRow): AgentEntry {
  const entry: AgentEntry = {
    id: row.id,
    isNew: false,
    idEdited: false,
    label: row.label ?? '',
    maxToolIteration: row.maxToolIteration ?? null,
    mcpEnable: row.mcpEnable !== false,
    lspEnable: row.lspEnable !== false,
    personaText: typeof row.systemMessage === 'string' ? row.systemMessage : '',
    // **`readonly` is data**, the one flag that decides which fields render
    // disabled. Nothing here compares an agent id.
    readonly: row.readonly === true,
    // Whether Delete is offered, a flag for the same reason: some rows are not
    // deletable without being readonly.
    deletable: row.deletable !== false,
    modelId: row.modelId ?? null,
    modelName: row.modelName ?? null,
    baseline: null,
  }
  entry.baseline = baselineOf(entry)
  return entry
}

/** The draft from an agent payload: **the list itself**, plus the caps the form
 * enforces and whatever the read noticed. No entry is added: the app owns these
 * rows. */
export function createAgentDraft(payload: AgentsPayload | null | undefined): AgentDraft {
  return {
    caps: payload?.caps ?? {},
    findings: payload?.findings ?? [],
    entries: (payload?.agents ?? []).map(agentEntryOfRow),
  }
}

/** **What an empty new-agent form holds**: no label, no persona, both hub
 * switches off, the tool loop at the payload's floor, no model, and the id the
 * slug rule derives from an empty label — a neutral placeholder the Id field
 * still corrects. The form is never assembled field-by-field in a component, and
 * no number is spelled here: the floor is `caps`'s.
 *
 * It carries the flags a not-yet-stored row needs — new, not deletable, not
 * readonly — so the same slot verdicts answer for it. Its baseline is null
 * because nothing was ever written, which is what makes auto-save owe it a write. */
export function creationFormFor(draft: AgentDraft | null): AgentEntry {
  return {
    id: slugForDraft(draft, ''),
    isNew: true,
    idEdited: false,
    label: '',
    maxToolIteration: draft?.caps.minToolIteration ?? null,
    mcpEnable: false,
    lspEnable: false,
    personaText: '',
    readonly: false,
    deletable: false,
    modelId: null,
    modelName: null,
    baseline: null,
  }
}

/** **Is a creation being typed?** The one reading of the card's creation state: a
 * form is held that has no row. The close verdict counts it as unsaved work —
 * nothing was ever written. */
export function creationActiveFor(creation: AgentEntry | null): boolean {
  return !!creation
}

/** Which fields a form renders disabled: the `readonly` half is the store's flag.
 * A write in flight is **not** one of them — auto-save posts without being asked,
 * so locking the form on every keystroke pause would take the field away from a
 * hand that is still typing, and what is typed during a write is put back over
 * its answer. */
export function fieldsDisabledFor(entry: AgentEntry | null): boolean {
  return !!entry && entry.readonly === true
}

/** The one field of an **app-owned** row the user owns: is its model still what
 * the store answered? It reads `modelId` alone — never the whole form, which is
 * `entryDiffersFromBaseline`'s business. A row with no baseline was never read
 * from the store, so this never answers for it. */
export function modelUnchangedFor(entry: AgentEntry | null): boolean {
  if (!entry?.baseline) return false
  return (entry.modelId ?? null) === (entry.baseline.modelId ?? null)
}

/** **Does this form hold something the store does not?** — the only reader of the
 * baseline, and the question auto-save asks per row. A form with no baseline was
 * never written (a creation), so it always differs. On a `readonly` row every
 * field but the model is the app's and renders disabled, so only a moved model is
 * something this client could write — posting the rest would be a write the route
 * refuses. */
export function entryDiffersFromBaseline(entry: AgentEntry | null): boolean {
  if (!entry) return false
  if (!entry.baseline) return true
  if (entry.readonly === true && modelUnchangedFor(entry)) return false
  return BASELINE_FIELDS.some(
    (field) => (entry[field] ?? null) !== (entry.baseline?.[field] ?? null),
  )
}

/** **Which forms auto-save owes a write.** A form is written when it stops
 * changing, so the card needs no `Save`: the entry is the record of what is
 * typed and the baseline is the record of what is stored, and a write is owed
 * wherever the two disagree — and only where the form holds nothing the store
 * would refuse, because a posted half-typed agent would answer with a 422 the
 * band has to say anyway. The creation form is one of the forms: it has no row
 * yet, so its write goes to the add route. */
export function autoSaveTargetsFor(
  draft: AgentDraft | null,
  creation: AgentEntry | null = null,
): AgentEntry[] {
  const forms = [...(draft?.entries ?? []), ...(creation ? [creation] : [])]
  return forms.filter((entry) => entryDiffersFromBaseline(entry) && !saveRefusalFor(draft, entry))
}

/** **A form's shape**: the bytes it would post, as one string. Two forms of the
 * same shape are the same write, which is what lets auto-save remember that it
 * already posted these bytes — a write the store answered without taking them (a
 * row it would not create) must not be posted again on the next tick. */
export function writeShapeFor(entry: AgentEntry): string {
  return JSON.stringify({ id: entry.id, ...agentWritePayload(entry) })
}

/** What a form holds **now**, field by field, in the same shape as a baseline:
 * the snapshot taken just before its bytes are posted, so a later keystroke can
 * be told apart from what was sent. */
export function typedSnapshot(entry: AgentEntry): AgentBaseline {
  return baselineOf(entry)
}

/** **The keystrokes made while a write was in flight.** The answer re-baselines
 * the written row to what the store holds, which would eat a character typed
 * during that window; every field whose value has moved on since the bytes were
 * sent is put back over the answer. A field the store normalised (a name it
 * stripped) has *not* moved on, so it shows the store's answer and no second
 * write is owed for it — which is also what keeps a normalising store from being
 * written forever. */
export function restoreTypedFields(
  row: AgentEntry | null,
  before: AgentEntry | null,
  sentValues: AgentBaseline | null,
): void {
  if (!row || !before) return
  for (const field of BASELINE_FIELDS) {
    if ((before[field] ?? null) === (sentValues?.[field] ?? null)) continue
    putField(row, field, before[field])
    // The model's resolved name travels with its id.
    if (field === 'modelId') row.modelName = before.modelName ?? null
  }
}

/** **Re-baseline the list on a write's answer without discarding another agent's
 * typing.** A write answers the whole new list and the card adopts it — that is
 * what makes a refusal, a cascade or a re-asserted built-in visible without the
 * client knowing the rule. But the card holds one form per agent, so adopting the
 * answer verbatim would silently throw away what the user typed in an agent this
 * write did not touch.
 *
 * Each incoming row keeps the store's fresh baseline, and the fields the user had
 * changed in the row it replaces are put back. The agent that was just written is
 * skipped: its stored state is now the truth, and its form must show that rather
 * than what was sent. */
export function rebaselinedDraft(
  next: AgentDraft,
  previousDraft: AgentDraft | null,
  writtenId: string | null,
): AgentDraft {
  const held = new Map((previousDraft?.entries ?? []).map((entry) => [entry.id, entry] as const))
  for (const entry of next.entries) {
    if (entry.id === writtenId) continue
    const before = held.get(entry.id)
    if (!before) continue
    let modelRestored = false
    for (const field of BASELINE_FIELDS) {
      // With no baseline the held row was never read from the store, so nothing
      // about it is "unchanged" and every field of it is the user's typing.
      const stored = before.baseline ? (before.baseline[field] ?? null) : undefined
      if (stored === undefined || (before[field] ?? null) !== stored) {
        putField(entry, field, before[field])
        if (field === 'modelId') modelRestored = true
      }
    }
    // The model's resolved name travels with its id: a row whose model was put
    // back must not keep the name of the model the store answered for.
    if (modelRestored) entry.modelName = before.modelName ?? null
  }
  return next
}

/** The row to select once a delete has landed: the **next** one in the order it
 * is given, else the **previous** one when the deleted row was last, else nothing
 * when the list came back empty. It adds no ordering of its own — the store's
 * order is the server's — so the card calls it with the list as it held it while
 * the deleted row was still in it. */
export function successorAfterDelete(
  entries: readonly AgentEntry[],
  entry: AgentEntry | null,
): AgentEntry | null {
  const list = Array.isArray(entries) ? entries : []
  if (!list.length || !entry) return null
  const index = list.indexOf(entry)
  if (index === -1) return null
  return list[index + 1] ?? list[index - 1] ?? null
}

/** What one entry's write posts. A new agent names its own id (the slug a chat
 * payload and every saved session file carry); an existing one addresses the row
 * it was read under, and never sends its id as a change.
 *
 * A **`readonly`** row sends its model association and nothing else: every other
 * column is the app's, and the route refuses the rest with one sentence — so the
 * client never asks for what it knows is refused. */
export function agentWritePayload(entry: AgentEntry): Record<string, unknown> {
  if (entry.readonly === true) {
    return { id: entry.id, modelId: entry.modelId ?? null }
  }
  const payload: Record<string, unknown> = {
    label: String(entry.label ?? '').trim(),
    mcpEnable: entry.mcpEnable === true,
    lspEnable: entry.lspEnable === true,
    systemMessage: entry.personaText ?? '',
    modelId: entry.modelId ?? null,
  }
  const cap = entry.maxToolIteration
  // Only a real value is serialised: a cleared field is `''` and a missing one is
  // null, and `Number('')` and `Number(null)` are both `0` — a value the store
  // refuses. Omitting the key leaves an update's stored cap alone and lets a
  // create take the route's default, which is why the form's rule refuses the
  // empty field first.
  if (cap !== '' && cap !== null && cap !== undefined) {
    const number = Number(cap)
    if (Number.isInteger(number)) payload.maxToolIteration = number
  }
  return payload
}

// -- the card's one message ---------------------------------------------------

/** Everything the card has to say — progress, a refusal from the store, an
 * incomplete form, a failed read, the read's findings — chosen by this fixed
 * priority and never by recency, so two truths never fight for the line. The
 * role is part of the answer, because the line is announced and not just drawn:
 * `alert` for a refusal or a failure, `status` for progress and for the
 * incomplete-form sentence.
 *
 * A write in flight comes first: auto-save posts it without being asked, so bytes
 * are moving and that is the one truth the user cannot yet act on. It always
 * answers an object, so the line is a slot that is *always there*: an empty
 * `text` means nothing to say, and filling or emptying it reflows nothing. It
 * clears when its cause goes away because it is derived from the state that
 * caused it. */
export interface AgentMessageInput {
  draft: AgentDraft | null
  entry: AgentEntry | null
  saving: boolean
  loading: boolean
  /** The read's own failure, in the client's words. */
  readError: string | null
  /** The store's own sentence about the last refused write, verbatim — a refusal
   * is said in the store's words, not the client's paraphrase. */
  refusal: string | null
}

export function agentMessageFor(input: AgentMessageInput): {
  text: string
  role: 'status' | 'alert'
} {
  if (input.saving) return { text: tr('agents.saving'), role: 'status' }
  if (input.loading) return { text: tr('agents.reading'), role: 'status' }
  if (input.refusal) return { text: input.refusal, role: 'alert' }
  const incomplete = saveRefusalFor(input.draft, input.entry)
  if (incomplete) return { text: incomplete, role: 'status' }
  if (input.readError) return { text: input.readError, role: 'alert' }
  // The read's findings are **one** message, not two lines that would compete
  // for the same slot.
  const findings = (input.draft?.findings ?? [])
    .map((finding) => finding?.message)
    .filter((message): message is string => !!message)
  if (findings.length) return { text: findings.join(' · '), role: 'alert' }
  return { text: '', role: 'status' }
}
