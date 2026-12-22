// The reasoning panel's timeline, and the row cut that feeds its window.
//
// Pure half of the panel: what the timeline holds, how a flow becomes display
// rows, and which rows the Live View paints. The component owns only the
// measurements (the cut width in columns, the box's height in rows) and the
// painting.
//
// The timeline is the assistant replies' blocks in emission order — reasoning →
// calls → the next round's reasoning… — and it is append-only, which is what
// makes an entry's key stable. The key is the handle the row cache is kept under:
// the store publishes a **new** block object on every flush (the transcript is
// immutable), so the block itself cannot be a key, and a cache that missed on
// every flush would re-wrap every flow of the session once per painted frame —
// the cost `shared/domain/reasoning-lines.ts` exists to avoid.

import type { TFunction } from 'i18next'

import { i18n } from '../../../shared/i18n'
import {
  createLineCache,
  displayLines,
  type LineCache,
} from '../../../shared/domain/reasoning-lines'
import { selectWindow, type WindowUnit } from '../../../shared/domain/reasoning-window'
import type { ChatMessage, MessageBlock, ToolCallEntry } from '../../../store/chat'

/** One thing the panel paints, plus the handle its rows are cached under. */
export interface TimelineEntry {
  key: string
  block: MessageBlock
}

/** Every assistant reply's blocks, in the order the backend emitted them. */
export function timelineOf(messages: readonly ChatMessage[]): TimelineEntry[] {
  const entries: TimelineEntry[] = []
  for (const message of messages) {
    if (message.role !== 'assistant') continue
    ;(message.blocks ?? []).forEach((block, index) => {
      entries.push({ key: `${message.id}:${index}`, block })
    })
  }
  return entries
}

// Render cache, deliberately outside React state and outside the transcript:
// `block.text` stays the single source of truth that session saving and the next
// send's payload read.
const rowCaches = new Map<string, LineCache>()

/**
 * The display rows of one flow, cut incrementally at `budget` columns.
 *
 * A tool badge has no rows: it is one call, painted whole or not at all.
 */
export function rowsOf(entry: TimelineEntry, budget: number): string[] {
  if (entry.block.kind === 'tool') return []
  let cache = rowCaches.get(entry.key)
  if (!cache) {
    cache = createLineCache()
    rowCaches.set(entry.key, cache)
  }
  return displayLines(entry.block.text ?? '', cache, budget)
}

/**
 * Lets go of the rows of a flow that left the thread (Restart, the edit
 * gesture), so the cache cannot outlive the conversation it describes.
 */
export function pruneRowCaches(entries: readonly TimelineEntry[]): void {
  const live = new Set(entries.map((entry) => entry.key))
  for (const key of rowCaches.keys()) {
    if (!live.has(key)) rowCaches.delete(key)
  }
}

/** Test seam: the cache is module state, so a suite must be able to empty it. */
export function clearRowCaches(): void {
  rowCaches.clear()
}

/**
 * The window the panel paints: the whole timeline when the Live View is off
 * (`capacity` Infinity), and the newest `capacity` rows of it when it is on.
 * Rows are cut before the window slices them, so the window never re-cuts.
 */
export function windowOf(entries: readonly TimelineEntry[], capacity: number, budget: number) {
  const units: WindowUnit<TimelineEntry>[] = entries.map((entry, id) => {
    const rows = rowsOf(entry, budget)
    return entry.block.kind === 'tool'
      ? { id, block: entry, rows: null, cost: 1 }
      : { id, block: entry, rows, cost: rows.length }
  })
  return selectWindow(units, capacity)
}

/**
 * Badge text: `server::method` — the hub the call was routed to (an MCP
 * connector id, or the language-server id) then the callable name. A payload
 * without a server falls back to the bare method name, and an LSP tool's own
 * `lsp_<id>_` prefix is dropped as redundant.
 *
 * A bad tool call is the exception: the model wrote the call out as text, so
 * there is no hub behind it and no method of ours to name.
 */
export function toolLabel(
  tool: { tool: string; server: string; bad?: boolean },
  t: TFunction<'translation'> = i18n.t.bind(i18n),
): string {
  if (tool.bad) return t('workbench.reasoning.badToolCall', { tool: tool.tool })
  if (!tool.server) return tool.tool
  const namespaced = `lsp_${tool.server}_`
  const method = tool.tool.startsWith(namespaced) ? tool.tool.slice(namespaced.length) : tool.tool
  return `${tool.server}::${method}`
}

/**
 * What the hover shows: the hub, the arguments' cut, and the cut result when
 * there is one — enough to tell calls apart inside the badge's width.
 */
export function toolDetail(tool: ToolCallEntry): string {
  return joinCall(tool, tool.preview, tool.resultPreview)
}

/**
 * What the badge's copy button puts on the clipboard: the same shape as the
 * hover, but with the whole arguments and result, so nothing arrives cut.
 */
export function toolCopy(tool: ToolCallEntry): string {
  return joinCall(tool, tool.args ?? tool.preview, tool.result ?? tool.resultPreview)
}

function joinCall(tool: ToolCallEntry, args: string, result?: string): string {
  const hub = tool.server ? `${tool.server} · ` : ''
  return `${hub}${args}${result ? `\n→ ${result}` : ''}`
}
