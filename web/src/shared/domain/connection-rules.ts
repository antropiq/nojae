// The Servers section's rules and its two row shapes, as plain functions.
//
// This is the settings dialog's half of the idiom the Agent-modes card settled on:
// every enablement verdict, every tooltip and the dialog's **one** message are
// answered here, and the components render the answers. No rule about what a
// control may do is written in a template, so a rule cannot drift from the button
// that shows it.
//
// Each slot answers the same two things — is it inert, and what does it say — in
// **one** string. That string is the button's accessible name when it is live and
// the reason it is inert when it is not, so the pair moves as one or not at all and
// an inert control always explains itself.
//
// The row shapes are here, and not in the feature, because the **store** holds a
// draft of each row and the **feature** renders one, and both need the same
// constructor, the same field lists and the same comparison: a store importing a
// feature is the wrong direction, and two copies of a row shape is how a form
// drifts from the bytes its write posts. The verdicts stay this module's alone —
// nothing about what a control may do is answered by the draft half.
//
// Nothing here spells a cap, a range or a reasoning level: those arrive in the
// read's `caps`, which is also what the server refuses against.

import type {
  ConnectionCaps,
  ConnectionModel,
  ConnectionServer,
  ConnectionUnassigned,
} from '../api/schema/config'
import { tr } from '../i18n'

// The sentences more than one slot says. Spelled once, in the catalogue, and
// read at call time, so a language switch re-renders them and one reason cannot
// read two ways. The read-in-flight reason covers a read over rows that **were**
// read: the verbs stay inert while the tree is being replaced, but the rows on
// screen are the store's. The not-saved reason spells what is missing, never a
// `Save` that no longer exists.
const notReadLabel = () => tr('settings.servers.notRead')
const readInFlightLabel = () => tr('settings.servers.readInFlight')
const writeInFlightLabel = () => tr('settings.servers.writeInFlight')
const confirmationPendingLabel = () => tr('settings.servers.confirmationPending')
const serverNotSavedLabel = () => tr('settings.servers.serverNotSaved')

/** How long a keystroke waits before it is written. Long enough that a word is one
 * write and not five, short enough that the save is over before the hand leaves the
 * keyboard. */
export const AUTOSAVE_DELAY_MS = 600

/** The detail column's two pages. They are **pages of one form**, not two forms:
 * both read and write the same model draft, so switching between them cannot lose a
 * keystroke and cannot write anything. */
export const DETAIL_SETTINGS = 'settings'
export const DETAIL_PROMPT = 'prompt'

export const DETAIL_TABS = [{ id: DETAIL_SETTINGS }, { id: DETAIL_PROMPT }] as const

export type DetailTab = (typeof DETAIL_TABS)[number]['id']

/** Which row the section is editing: a model page, a server page, or neither. */
export type ConnectionPage = 'model' | 'server' | null

/** The six samplers, in the order the form draws them. One list, so the draft, the
 * payload and the grid cannot each carry their own copy. */
export const SAMPLER_FIELDS = [
  'temperature',
  'topP',
  'topK',
  'minP',
  'repeatPenalty',
  'presencePenalty',
] as const

export type SamplerField = (typeof SAMPLER_FIELDS)[number]

/** One row, as the form holds it. A **new** row is the same shape with a null id,
 * which is what lets the write pick its route from the draft alone. */
export interface ServerDraft {
  id: number | null
  name: string
  url: string
  apiKey: string
}

export interface ModelDraft {
  id: number | null
  name: string
  sysPrompt: string
  reasoning: string
  supportsVision: boolean
  temperature: number | null
  topP: number | null
  topK: number | null
  minP: number | null
  repeatPenalty: number | null
  presencePenalty: number | null
}

export type DraftValue = string | number | boolean | null

/** The fields a server write owns, and the fields a model write owns. The
 * credential is a server column: a model body that grew one would be a second,
 * unmanaged copy of a secret. */
export const SERVER_DIRTY_FIELDS = ['name', 'url', 'apiKey'] as const
export const MODEL_DIRTY_FIELDS = [
  'name',
  'sysPrompt',
  'reasoning',
  'supportsVision',
  ...SAMPLER_FIELDS,
] as const

export function serverRowDraft(server?: ConnectionServer | null): ServerDraft {
  return {
    id: server?.id ?? null,
    name: server?.name ?? '',
    url: server?.url ?? '',
    apiKey: server?.apiKey ?? '',
  }
}

export function modelRowDraft(model?: ConnectionModel | null): ModelDraft {
  const draft: ModelDraft = {
    id: model?.id ?? null,
    name: model?.name ?? '',
    sysPrompt: model?.sysPrompt ?? '',
    reasoning: model?.reasoning ?? '',
    supportsVision: model?.supportsVision === true,
    temperature: null,
    topP: null,
    topK: null,
    minP: null,
    repeatPenalty: null,
    presencePenalty: null,
  }
  for (const field of SAMPLER_FIELDS) draft[field] = model?.[field] ?? null
  return draft
}

/** What a model write posts. The samplers go out as they stand — a null is the
 * column's "unset", and a `0` is a `0`. The two must stay apart. */
export function modelWritePayload(draft: ModelDraft): Record<string, DraftValue> {
  const payload: Record<string, DraftValue> = {
    name: draft.name,
    sysPrompt: draft.sysPrompt ?? '',
    reasoning: draft.reasoning || null,
    supportsVision: draft.supportsVision === true,
  }
  for (const field of SAMPLER_FIELDS) payload[field] = draft[field]
  return payload
}

/** The key a fetched listing is filed under: the row's id **and the endpoint it was
 * fetched from**, so a save that changes the URL or key cannot reuse an answer about
 * another endpoint. A new row uses the sentinel, so an unsaved server still gets its
 * own listing. */
export function draftKey(draft: ServerDraft | null | undefined): string {
  if (!draft || draft.id === null || draft.id === undefined) return 'new'
  return `${draft.id}|${draft.url.trim()}|${draft.apiKey.trim()}`
}

/** One sampler's bounds, read off the caps so the field and the server's refusal
 * agree. A bound the app does not state is no attribute on the input. */
export function samplerBounds(caps: ConnectionCaps | null | undefined, field: string) {
  const range = caps?.samplerRanges?.[field]
  return { min: range?.min ?? null, max: range?.max ?? null }
}

/** A sampler field's keystroke, as a number or "unset". A comma is a decimal mark
 * (French typing), not a thousands separator: `0,95` is 0.95. Anything that is not a
 * number — and a fractional top-k, which the server's ``int`` column refuses — is
 * "unset", the same state an empty field is in, so the write never posts something
 * the server would answer with a 422. */
export function parseSamplerInput(raw: string, integer: boolean): number | null {
  const text = raw.trim().replace(',', '.')
  if (!text) return null
  const value = Number(text)
  if (!Number.isFinite(value)) return null
  if (integer && !Number.isInteger(value)) return null
  return value
}

/** The reasoning levels the form offers — the server's list, in the read's caps,
 * which is the same set its request model refuses anything outside of. */
export function reasoningLevelsOf(caps: ConnectionCaps | null | undefined): string[] {
  return caps?.reasoningLevels ?? []
}

/** The unassigned line's text, or null when there is nothing to say. The arithmetic
 * lives here because it is a decision — "2 of 4 agents have no model" — and the
 * dialog renders the sentence. */
export function unassignedLine(unassigned: ConnectionUnassigned | null | undefined): string | null {
  if (!unassigned || !unassigned.agents) return null
  const { agentsWithoutModel, agents } = unassigned
  if (!agentsWithoutModel) return null
  return tr('settings.band.unassigned', { without: agentsWithoutModel, total: agents })
}

// The destructive confirmation, as the two sentences it is asked with. The **question**
// names the row and sits beside the verbs that answer it; the **consequence** is the
// part nobody can retype — a server delete loses its models — and it is the band's,
// because that copy is too long for a toolbar. The cascade is the schema's, so the
// client states what it takes without owning the rule.
export function deleteAsks({
  kind,
  name,
  models = 0,
}: {
  kind: 'server' | 'model'
  name: string
  /** The models a server holds, which is what a server delete takes with it. */
  models?: number
}): { question: string; consequence: string | null } {
  if (kind === 'model') {
    return {
      question: tr('settings.servers.deleteModelQuestion', { name }),
      consequence: tr('settings.servers.deleteModelConsequence'),
    }
  }
  return {
    question: tr('settings.servers.deleteServerQuestion', { name }),
    consequence:
      models > 0
        ? models === 1
          ? tr('settings.servers.deleteServerConsequenceOne')
          : tr('settings.servers.deleteServerConsequenceMany', { count: models })
        : null,
  }
}

// -- the slots ---------------------------------------------------------------

/** What a control renders: its verb, and the one string that is its accessible name
 * when live and its reason when inert. */
export interface Slot {
  disabled: boolean
  label: string
  /** A text button's visible word. A glyph can make one string do both jobs, but a
   * word on a button cannot also be a sentence, so these carry the two apart and the
   * template renders both and chooses neither. */
  text?: string
}

function slotLive(label: string): Slot {
  return { disabled: false, label }
}

function slotInert(label: string): Slot {
  return { disabled: true, label }
}

function slotLiveText(text: string): Slot {
  return { disabled: false, text, label: text }
}

function slotInertText(text: string, label: string): Slot {
  return { disabled: true, text, label }
}

/** What every verdict reads, in one object, so the verbs cannot disagree about the
 * state they are rendered in. The defaults are the plainest state the section can
 * be in — read, nothing in flight, nothing asked — so a caller passes only what it
 * actually holds. */
export interface SlotContext {
  loaded: boolean
  reading: boolean
  saving: boolean
  listing: boolean
  confirming: boolean
  /** The question the pending delete is asked about, held by the store beside the
   * subject it names. */
  question: string
  page: ConnectionPage
  serverSaved: boolean
  urlFilled: boolean
  rowSaved: boolean
}

export interface SlotContextInput {
  loaded?: boolean
  reading?: boolean
  saving?: boolean
  listing?: boolean
  confirming?: boolean
  question?: string | null
  page?: ConnectionPage
  serverSaved?: boolean
  urlFilled?: boolean
  rowSaved?: boolean
}

export function slotContext(input: SlotContextInput = {}): SlotContext {
  const page = input.page
  return {
    loaded: input.loaded !== false,
    reading: input.reading === true,
    saving: input.saving === true,
    listing: input.listing === true,
    confirming: input.confirming === true,
    question: input.question ?? '',
    page: page === 'model' || page === 'server' ? page : null,
    serverSaved: input.serverSaved === true,
    urlFilled: input.urlFilled === true,
    rowSaved: input.rowSaved !== false,
  }
}

/** The row the toolbar acts on: the **page that is visible** is the scope, so a new
 * model is added under the model that is on screen and a new server beside them. The
 * labels never spell the scope — the page and the verb are always on screen
 * together, which is the only thing that makes the short word honest. */
export function addSlotFor(context: SlotContextInput = {}): Slot {
  const ctx = slotContext(context)
  if (!ctx.loaded) return slotInert(notReadLabel())
  if (ctx.saving) return slotInert(writeInFlightLabel())
  if (ctx.reading) return slotInert(readInFlightLabel())
  if (ctx.confirming) return slotInert(confirmationPendingLabel())
  if (ctx.page === 'server' && !ctx.serverSaved) {
    return slotInert(tr('settings.servers.alreadyAddingServer'))
  }
  if (ctx.page === 'model' && !ctx.rowSaved) {
    return slotInert(tr('settings.servers.alreadyAddingModel'))
  }
  return slotLive(tr('settings.servers.add'))
}

/** A row that has no backend row cannot be deleted, and that is true of a new server
 * and a new model alike: the write would address nothing. The reason is said rather
 * than the button hidden, so the toolbar's geometry never depends on which row is
 * selected. */
export function deleteSlotFor(context: SlotContextInput = {}): Slot {
  const ctx = slotContext(context)
  if (!ctx.loaded) return slotInert(notReadLabel())
  if (ctx.page === null) return slotInert(tr('settings.servers.selectRow'))
  if (!ctx.rowSaved) {
    return slotInert(
      ctx.page === 'model'
        ? tr('settings.servers.modelNotStored')
        : tr('settings.servers.serverNotStored'),
    )
  }
  if (ctx.saving) return slotInert(writeInFlightLabel())
  if (ctx.reading) return slotInert(readInFlightLabel())
  if (ctx.confirming) return slotInert(confirmationPendingLabel())
  return slotLive(tr('settings.servers.delete'))
}

/** The delete pair, and whether it is in the DOM at all: **absent**, not hidden,
 * until a delete has been asked for. It sits **beside the Delete verb that asked**,
 * never at the far end of the toolbar: an answer at the other side of the window is
 * not one the eye finds. Its two tooltips are its two answers; the question it
 * answers travels with it as `question`. */
export function deleteConfirmationFor(context: SlotContextInput = {}) {
  const ctx = slotContext(context)
  if (!ctx.confirming || ctx.page === null || !ctx.rowSaved) {
    return { rendered: false, question: '', cancel: null, confirm: null }
  }
  return {
    rendered: true,
    question: ctx.question,
    cancel: ctx.saving
      ? slotInert(writeInFlightLabel())
      : slotLive(tr('settings.servers.cancelDelete')),
    confirm: ctx.saving
      ? slotInert(writeInFlightLabel())
      : slotLive(tr('settings.servers.confirmDelete')),
  }
}

/** *Fetch models* lives under the API key field, not in the toolbar: what it answers
 * is the body of that page, and a disabled button beside the field it is disabled
 * *about* needs no tooltip to explain which row it means. One gate covers listing
 * and adding both — the server must have a row — which is why no `+` can ever be
 * shown for an unsaved server. */
export function fetchSlotFor(context: SlotContextInput = {}): Slot {
  const ctx = slotContext(context)
  if (ctx.listing)
    return slotInertText(tr('settings.servers.fetching'), tr('settings.servers.fetching'))
  const fetch = tr('settings.servers.fetch')
  if (ctx.saving) return slotInertText(fetch, writeInFlightLabel())
  if (!ctx.loaded) return slotInertText(fetch, notReadLabel())
  if (ctx.reading) return slotInertText(fetch, readInFlightLabel())
  if (!ctx.serverSaved) return slotInertText(fetch, serverNotSavedLabel())
  if (!ctx.urlFilled) {
    return slotInertText(fetch, tr('settings.servers.fetchNeedsUrl'))
  }
  return slotLiveText(fetch)
}

/** One fetched name's `+`. It is a **write**, so it shares the write-in-flight guard
 * rather than racing it, and a name the server already has is inert with its reason
 * instead of clicking into a store refusal. It stays in its cell either way: a
 * column that answered differently per row would make the table's widths jump. */
export function addRowSlotFor({
  added = false,
  context = {},
}: {
  added?: boolean
  context?: SlotContextInput
}): Slot {
  const ctx = slotContext(context)
  if (ctx.saving) return slotInert(writeInFlightLabel())
  if (ctx.listing) return slotInert(tr('settings.servers.listingRow'))
  if (!ctx.serverSaved) return slotInert(serverNotSavedLabel())
  if (added) return slotInert(tr('settings.servers.alreadyAdded'))
  return slotLive(tr('settings.servers.addThisModel'))
}

/** The listing's rows: the names the server answered with, each marked with whether
 * that server already holds a model of the name. The comparison is against the tree
 * the client already holds, so it costs no route. */
export function listingRowsFor(
  fetchedIds: readonly string[] | null | undefined,
  server: ConnectionServer | null | undefined,
): { name: string; added: boolean }[] {
  // The store strips names, while a server may list them with whitespace: the
  // comparison is on the trimmed text so a listed name the store already holds
  // cannot be offered again as a duplicate.
  const names = new Set((server?.models ?? []).map((model) => model.name.trim()))
  return (fetchedIds ?? []).map((name) => ({ name, added: names.has(name.trim()) }))
}

// -- the detail column's tab strip -------------------------------------------

// Both tabs are always in the DOM and the strip is **reserved** whatever is
// selected, so choosing a model does not push the first field down by one row. On
// the server page neither tab is *shown*: the section strip above already reads
// `Servers`, so a `Settings` tab there repeats the word directly over it. They are
// hidden rather than removed, which is what keeps the strip the same height in every
// state.

export function detailTabsFor(page: ConnectionPage) {
  const shown = page === 'model'
  return DETAIL_TABS.map((tab) => ({
    ...tab,
    hidden: !shown,
    label: tr(`settings.servers.detail.${tab.id === DETAIL_PROMPT ? 'promptTab' : 'settingsTab'}`),
  }))
}

/** The tabs a keyboard tour may walk. The hidden ones are not reachable by a pointer
 * either, so the arrow keys must not land the focus on an invisible tab. */
export function visibleDetailTabsFor(page: ConnectionPage) {
  return detailTabsFor(page).filter((tab) => !tab.hidden)
}

/** The page that is drawn is a reading of the tab *and* the page: only a model has a
 * System prompt, so a tab left on `prompt` while a server is selected draws the
 * server's fields rather than an empty textarea. */
export function detailPageFor(page: ConnectionPage, tab: DetailTab): DetailTab {
  if (page === 'model' && tab === DETAIL_PROMPT) return DETAIL_PROMPT
  return DETAIL_SETTINGS
}

/** Which body the column actually draws. Three form answers plus `empty`, so the
 * template holds no condition of its own about which form is on screen — and a
 * server can never be drawn with a textarea where its fields should be. `empty` is
 * the column's own nothing-to-edit state, which is content of the column rather than
 * one of the band's findings. */
export function detailBodyFor(page: ConnectionPage, tab: DetailTab): string {
  if (page === 'model') return tab === DETAIL_PROMPT ? 'modelPrompt' : 'modelSettings'
  return page === 'server' ? 'server' : 'empty'
}

// -- why a save is refused ----------------------------------------------------

/** Why a write of this form would be refused, or null when it may be written.
 *
 * The client states what the store's own validators refuse for the same reason (a
 * row must be named, a URL must be diallable, a sampler must sit inside its bound)
 * so the sentence arrives without a round-trip. It is a **message**, never a
 * disabled button. */
export function saveRefusalFor({
  page = null,
  draft = null,
  caps = null,
}: {
  page?: ConnectionPage
  draft?: ServerDraft | ModelDraft | null
  caps?: ConnectionCaps | null
}): string | null {
  if (!draft || page === null) return null
  if (!String(draft.name ?? '').trim()) {
    return tr('settings.servers.detail.refusalNameEmpty', { page })
  }
  if (page === 'server') {
    const server = draft as ServerDraft
    const url = server.url.trim().toLowerCase()
    if (!url) {
      return tr('settings.servers.detail.refusalUrlEmpty')
    }
    if (!url.startsWith('http://') && !url.startsWith('https://')) {
      return tr('settings.servers.detail.refusalUrlScheme')
    }
  }
  if (page === 'model') {
    const model = draft as ModelDraft
    for (const field of SAMPLER_FIELDS) {
      const raw = model[field]
      // A sampler column holds a number or nothing; an empty field is the same
      // "nothing" and is never out of its bound.
      if (raw === null || raw === undefined) continue
      const value = Number(raw)
      if (!Number.isFinite(value)) continue
      const { min, max } = samplerBounds(caps, field)
      if (min !== null && value < min) {
        return tr('settings.servers.detail.refusalSamplerMin', { field, min })
      }
      if (max !== null && value > max) {
        return tr('settings.servers.detail.refusalSamplerMax', { field, max })
      }
    }
  }
  return null
}

// -- the dirty answer, which decides the write's route ------------------------

/** Two field-values, *the same thing the form holds*. A number typed into a
 * `type="number"` input arrives as a string while the store's row has a number, so a
 * string against a number is read as the number it stands for. Two strings are
 * compared as the strings they are — "1" and "01" are different names or credentials,
 * not the same number — and an unset column is `null` on one side and `''` on the
 * other, which neither is something somebody typed, so neither may ask for a write. */
export function sameField(held: unknown, stored: unknown): boolean {
  if ((held ?? '') === (stored ?? '')) return true
  const bothFilled = held !== '' && held != null && stored !== '' && stored != null
  if (!bothFilled) return false
  // Only a string against the store's number gets the numeric bridge: two strings are
  // two strings, so a numeric-looking edit ("1" to "01") is a change, not a match.
  if (typeof held !== 'number' && typeof stored !== 'number') return false
  const a = Number(held)
  const b = Number(stored)
  return Number.isFinite(a) && Number.isFinite(b) && a === b
}

function sameFields(
  draft: Record<string, DraftValue> | null | undefined,
  baseline: Record<string, DraftValue>,
  fields: readonly string[],
): boolean {
  return fields.every((field) => sameField(draft?.[field], baseline[field]))
}

/** One draft against the baseline it was filled from. The store's row went through
 * **the same constructor that fills the form**, so a comparison never trips on a
 * shape difference the form introduces (an absent `reasoning` is `''` on both
 * sides). With no row to answer for, the baseline is the empty form the `+`
 * produced. */
function draftDiffers<T>(
  draft: T | null | undefined,
  {
    row,
    fields,
    draftOf,
  }: {
    row: unknown
    fields: readonly string[]
    draftOf: (row: never) => Record<string, DraftValue>
  },
): boolean {
  if (!draft) return false
  const held = draft as unknown as Record<string, DraftValue>
  const baseline = draftOf((row ?? null) as never)
  if (held.id === null || held.id === undefined) {
    // Unsaved: judged against the empty form, which is the only thing it can have
    // departed from.
    return !sameFields(held, baseline, fields)
  }
  // A row the store no longer holds: what is typed addresses nothing.
  if (!row) return true
  return !sameFields(held, baseline, fields)
}

/** The state the auto-save question is asked of. */
export interface DraftState {
  servers: readonly ConnectionServer[]
  serverDraft: ServerDraft | null
  modelDraft: ModelDraft | null
  /** The payload's caps, so a draft the store would refuse can be told apart from
   * one it would take. Optional: without them every dirty draft counts. */
  caps?: ConnectionCaps | null
}

/** **Does the dialog hold something the store does not?** — the auto-save's only
 * question. The baseline is always *the store's answer*, adopted wholesale by every
 * read and every write, never what was typed, which is what makes the answer
 * self-clearing: a write re-baselines, so the same bytes are never posted twice.
 *
 * An **unsaved** row is judged against the empty form the Add verb creates, so a form
 * opened and never typed in is not a write to make. A row the store no longer holds
 * *does* count: what is typed addresses nothing else.
 *
 * A form the store would **refuse** is not an answer: a dirty-but-invalid server form
 * must not hide a dirty model form behind it, so a refused draft is skipped and the
 * other form is considered in its place. */
export function settingsAutoSaveTarget(state: DraftState | null): 'server' | 'model' | null {
  const servers = state?.servers ?? []
  const models = servers.flatMap((server) => server.models)
  const caps = state?.caps ?? null
  if (
    draftDiffers(state?.serverDraft ?? null, {
      row: servers.find((server) => server.id === state?.serverDraft?.id) ?? null,
      fields: SERVER_DIRTY_FIELDS,
      draftOf: serverRowDraft as never,
    }) &&
    saveRefusalFor({ page: 'server', draft: state?.serverDraft ?? null, caps }) === null
  ) {
    return 'server'
  }
  if (
    draftDiffers(state?.modelDraft ?? null, {
      row: models.find((model) => model.id === state?.modelDraft?.id) ?? null,
      fields: MODEL_DIRTY_FIELDS,
      draftOf: modelRowDraft as never,
    }) &&
    saveRefusalFor({ page: 'model', draft: state?.modelDraft ?? null, caps }) === null
  ) {
    return 'model'
  }
  return null
}

/** A hub section's ticks differ the moment they disagree with the declaration the
 * read answered — the same shape as a draft against its row, and needing no baseline
 * of its own because the read's rows carry it. Order is never a difference: both
 * verbs re-materialise their list in declaration order. */
export function hubSelectionDiffers(
  selected: readonly string[] | null | undefined,
  rows: readonly { id: string; active?: boolean }[] | null | undefined,
): boolean {
  const stored = (rows ?? []).filter((row) => row.active).map((row) => row.id)
  const held = selected ?? []
  if (stored.length !== held.length) return true
  const set = new Set(held)
  return stored.some((id) => !set.has(id))
}

// -- the dialog's **one** message --------------------------------------------

// Everything the dialog says comes out of the band at the bottom, chosen by this
// fixed priority and never by recency, so two truths never fight for the line. The
// role is part of the answer because the line is announced and not just drawn:
// `alert` for a refusal or a failure, `status` for progress and for the
// incomplete-form sentence.
//
// It always answers an object, so the band is a slot that is *always there*: an empty
// `text` means nothing to say, and filling or emptying it reflows nothing. The
// cross-store line answers with `action: 'agentModes'` because it is the one message
// the user can act on from here — the band renders it as the button that opens the
// Agent-modes dialog, and the template chooses nothing else.

/** The section on screen. `boot` and `language` are strip entries whose findings
 * are not connection rules — a run's flags and the app's language — so neither has
 * a line here: the store-level findings below are app-level and stay on the band
 * whatever section is drawn. */
export type DialogSection = 'servers' | 'mcp' | 'lsp' | 'boot' | 'language'

export interface BandMessage {
  text: string
  role: 'alert' | 'status'
  action: 'agentModes' | null
}

export interface MessageInput {
  section?: DialogSection
  page?: ConnectionPage
  saving?: boolean
  listing?: boolean
  storeState?: { usable: boolean; sentence: string | null } | null
  serversError?: string | null
  settingsError?: string | null
  fetchError?: string | null
  /** What a pending delete takes with it, or null when it takes nothing else. The
   * band's copy, and the half nobody can retype. */
  deleteConsequence?: string | null
  listingEmpty?: boolean
  refusal?: string | null
  modelCount?: number
  unassigned?: ConnectionUnassigned | null
  /** The boot-flags section's read failure. The flags are process state, so a
   * failure to read them is the section's only finding — and it goes to the band
   * like every other, because the dialog has one message area. */
  bootError?: string | null
  mcpInstalled?: boolean | null
  mcpError?: string | null
  mcpExternalsError?: string | null
  mcpLoading?: boolean
  /** The declaration file's state, as `GET /api/workspace` reported it (`absent`,
   * `existing`, `unreadable`, `failed`), or null before any read answered. */
  mcpFileState?: string | null
  /** A row that is **not** app-owned is a user connector. Absence of the file is
   * only "no user connectors yet" while this is false. */
  mcpHasUserRows?: boolean
  lspInstalled?: boolean | null
  lspError?: string | null
  lspServersError?: string | null
  lspLoading?: boolean
  lspEmpty?: boolean
}

const QUIET: BandMessage = { text: '', role: 'status', action: null }

export function messageFor(input: MessageInput = {}): BandMessage {
  const {
    section = 'servers',
    page = null,
    saving = false,
    listing = false,
    storeState = null,
    serversError = null,
    settingsError = null,
    fetchError = null,
    deleteConsequence = null,
    listingEmpty = false,
    refusal = null,
    modelCount,
    unassigned = null,
    bootError = null,
    mcpInstalled = true,
    mcpError = null,
    mcpExternalsError = null,
    mcpLoading = false,
    mcpFileState = null,
    mcpHasUserRows = false,
    lspInstalled = true,
    lspError = null,
    lspServersError = null,
    lspLoading = false,
    lspEmpty = false,
  } = input

  // Everything about the Servers section is gated on it being the section on screen:
  // the dialog has one band, and a section's fact must not be printed while another
  // section is visible. The store-level lines below stay global.
  const servers = section === 'servers'
  if (servers && saving) return { text: tr('settings.band.saving'), role: 'status', action: null }
  if (servers && listing && page === 'server') {
    return { text: tr('settings.band.listingModels'), role: 'status', action: null }
  }
  // A hub read in flight is progress about the section on screen, which is what the
  // band is for; the row list below it simply has nothing in it yet.
  if (section === 'mcp' && mcpLoading) {
    return { text: tr('settings.band.loadingConnectors'), role: 'status', action: null }
  }
  if (section === 'lsp' && lspLoading) {
    return { text: tr('settings.band.loadingServers'), role: 'status', action: null }
  }
  // The boot-flags section's one finding: the flags are process state, and the read
  // that answers them is the only route that can fail there.
  if (section === 'boot' && bootError) return { text: bootError, role: 'alert', action: null }

  // A delete awaiting its answer: what it takes with it. The question itself sits
  // beside the verbs that asked it — the band carries the consequence, which is the
  // half of the news that does not fit a toolbar.
  if (servers && deleteConsequence) {
    return { text: deleteConsequence, role: 'alert', action: null }
  }

  // The store's own sentence, verbatim: it already names what is wrong, and the
  // dialog adds nothing and translates nothing.
  if (storeState && storeState.usable === false && storeState.sentence) {
    return { text: storeState.sentence, role: 'alert', action: null }
  }

  if (section === 'mcp') {
    const line = mcpTopLevelLine({ mcpInstalled, mcpError })
    if (line) return { text: line, role: 'alert', action: null }
    // Damaged and absent are two different facts. Damage costs the user connectors
    // and the switches, never the app's tools, and it says so.
    if (mcpFileState === 'unreadable') {
      return { text: tr('settings.band.mcpFileUnreadable'), role: 'alert', action: null }
    }
    // The reader's own notes — a retired entry, an entry the scan skipped, and its
    // sentence for a file that stopped parsing — are about the file, so they are said
    // whatever the rows say about themselves, and the panel prints them as given.
    if (mcpExternalsError) return { text: mcpExternalsError, role: 'status', action: null }
    if (mcpFileState === 'absent' && !mcpHasUserRows) {
      return { text: tr('settings.band.mcpNoUserConnectors'), role: 'status', action: null }
    }
  } else if (section === 'lsp') {
    const line = lspTopLevelLine({ lspInstalled, lspError, lspServersError })
    if (line) return { text: line, role: 'alert', action: null }
    if (lspEmpty) {
      return {
        text: tr('settings.band.lspEmpty'),
        role: 'status',
        action: null,
      }
    }
  }

  // The live form's refusal outranks a failure from an earlier click: when the
  // current draft is the problem, that is the answer to the click just made.
  if (servers && refusal) return { text: refusal, role: 'status', action: null }
  if (servers && serversError) return { text: serversError, role: 'alert', action: null }
  if (servers && page === 'server' && fetchError) {
    return { text: fetchError, role: 'alert', action: null }
  }
  if (settingsError) return { text: settingsError, role: 'alert', action: null }

  // The read's findings, joined as **one** message rather than two lines that would
  // compete for the same slot.
  const findings = storeFindings({ storeState, modelCount })
  if (findings) return { text: findings, role: 'alert', action: null }

  if (servers) {
    const line = unassignedMessage(unassigned)
    if (line) return line
  }

  // The quietest thing the band ever says, and last for that reason: a listing that
  // came back empty is contextual help about the table on screen, and it must not
  // out-rank a failure or the cross-store line.
  if (servers && page === 'server' && listingEmpty) {
    return { text: tr('settings.band.listingEmpty'), role: 'status', action: null }
  }

  return QUIET
}

// The store-level question the dialog asks: is the store usable, and does it hold at
// least one model? The unusable case is answered by an earlier priority with the
// server's own words; this is the second half.
function storeFindings({
  storeState,
  modelCount,
}: {
  storeState: MessageInput['storeState']
  modelCount: number | undefined
}): string | null {
  if (!storeState || storeState.usable === false) return null
  if (modelCount === 0) return tr('settings.band.noModel')
  return null
}

// The MCP section's **failure** lines only. A row's own badge and its own error stay
// beside the connector they describe: a band that carries six connector errors is a
// list, not a message. The declaration file's notes are not failures of a connector
// and are said further down, whatever the rows answer.
function mcpTopLevelLine({
  mcpInstalled,
  mcpError,
}: {
  mcpInstalled: boolean | null | undefined
  mcpError: string | null
}): string | null {
  // A failed read is the fact, never "not installed": the flag is only known after
  // a read has answered.
  if (mcpError) return mcpError
  if (mcpInstalled === false) return tr('settings.band.mcpNotInstalled')
  return null
}

function lspTopLevelLine({
  lspInstalled,
  lspError,
  lspServersError,
}: {
  lspInstalled: boolean | null | undefined
  lspError: string | null
  lspServersError: string | null
}): string | null {
  if (lspError) return lspError
  if (lspInstalled === false) return tr('settings.band.lspNotInstalled')
  if (lspInstalled == null) return null
  return lspServersError || null
}

// The one line that is a button. Its sentence is the shell's and the band adds only
// the verb the button carries, so the two places that report this count cannot drift
// apart in wording.
function unassignedMessage(
  unassigned: ConnectionUnassigned | null | undefined,
): BandMessage | null {
  const line = unassignedLine(unassigned)
  if (!line) return null
  return { text: line, role: 'status', action: 'agentModes' }
}
