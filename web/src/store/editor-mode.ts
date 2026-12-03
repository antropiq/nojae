// The Editor mode, read off the stores that own its facts.
//
// The rule and the wording are `shared/domain/editor-mode.ts` (pure, testable on
// plain objects); this module is the one reader that assembles the facts from the
// stores, so the tree's badge and the code pane ask the same question and cannot
// drift. A component subscribes to the pieces it renders and calls these.

import {
  badgeLabelOf,
  badgeTitleOf,
  editorModeOf,
  isEditable,
  isViewTab,
  paneReadonly,
  type EditorMode,
  type EditorModeFacts,
} from '../shared/domain/editor-mode'
import { noticeForPath, useNoticesStore } from './notices'
import { useBatchStore } from './batch'
import { useChatStore } from './chat'
import { useEditorStore } from './editor'
import type { EditorSnapshot } from './editor-types'

/** The active tab's kind, or null when the pane holds no buffer. */
export function activeKindOf(): EditorModeFacts['activeKind'] {
  const { active } = useEditorStore.getState()
  if (!active) return null
  return useEditorStore.getState().recordForKey(active)?.kind ?? null
}

/** The five facts, read where they live. */
export function editorModeFacts(): EditorModeFacts {
  const activeKind = activeKindOf()
  const active = useEditorStore.getState().recordForKey(useEditorStore.getState().active ?? '')
  const file = active?.kind === 'file' ? active : null
  const refusal = file ? noticeForPath(useNoticesStore.getState().notices, file.path) : null
  return {
    activeKind,
    phase: useChatStore.getState().phase,
    batchActive: useBatchStore.getState().active,
    dirty: file?.dirty ?? false,
    stale: file?.stale ?? false,
    deleted: file?.deleted ?? false,
    refusal: refusal?.text ?? null,
  }
}

export function editorMode(): EditorMode {
  return editorModeOf(editorModeFacts())
}

export function paneReadonlyNow(): boolean {
  return paneReadonly(editorModeFacts())
}

export function paneEditableNow(): boolean {
  return isEditable(editorModeFacts())
}

/** The same verdict, subscribed to. A control that has to shut the moment a reply
 * starts — and open again when it ends — cannot sample the two stores once per
 * render: it has to re-render when they change. */
export function usePaneEditable(): boolean {
  useChatStore((state) => state.phase)
  useBatchStore((state) => state.active)
  return paneEditableNow()
}

/** The facts the badge reads, each one subscribed to.
 *
 * `editorModeFacts()` samples the stores once, which is right for a caller that *acts*
 * (a save, a write) and wrong for one that *shows*: the badge would keep the wording of
 * the moment the navigator last rendered, so a buffer that goes dirty — or a reply that
 * starts — leaves it saying the opposite of what the pane does.
 *
 * Each fact is selected as a **primitive**, not as the assembled object: the record list
 * gets a new reference on every keystroke, and an object selector would re-render the
 * whole navigator (and with it the tree) per character typed. A primitive selector only
 * fires when that one answer moves. */
export function useEditorModeFacts(): EditorModeFacts {
  const phase = useChatStore((state) => state.phase)
  const batchActive = useBatchStore((state) => state.active)
  const activeKind = useEditorStore((state) => kindOfActive(state))
  const dirty = useEditorStore((state) => fileFlag(state, 'dirty'))
  const stale = useEditorStore((state) => fileFlag(state, 'stale'))
  const deleted = useEditorStore((state) => fileFlag(state, 'deleted'))
  const activePath = useEditorStore((state) => pathOfActive(state))
  const refusal = useNoticesStore((state) => noticeForPath(state.notices, activePath)?.text ?? null)
  return { activeKind, phase, batchActive, dirty, stale, deleted, refusal }
}

/** The active record's kind, or null with no buffer on screen. */
function kindOfActive(state: EditorSnapshot): EditorModeFacts['activeKind'] {
  return state.open.find((item) => item.key === state.active)?.kind ?? null
}

/** One freshness flag of the active *file* record. A view tab has none to carry. */
function fileFlag(state: EditorSnapshot, flag: 'dirty' | 'stale' | 'deleted'): boolean {
  const record = state.open.find((item) => item.key === state.active)
  return record?.kind === 'file' ? record[flag] : false
}

/** The path the write-feedback of the active buffer is filed under. */
function pathOfActive(state: EditorSnapshot): string | null {
  const record = state.open.find((item) => item.key === state.active)
  return record?.kind === 'file' ? record.path : null
}

/** The badge's two readings, subscribed to: the label it shows and the sentence its
 * `title` carries. */
export function useBadgeReadings(): { label: string; title: string } {
  const facts = useEditorModeFacts()
  return { label: badgeLabelOf(facts), title: badgeTitleOf(facts) }
}

export function viewTabNow(): boolean {
  return isViewTab(activeKindOf())
}

/** The pane's one writer of buffer text.
 *
 * It refuses while the gate is shut, so a surface that ignored its read-only state
 * cannot put bytes into the record through the back door: the verdict the badge shows
 * and the verdict that lets an edit land are the same call. Answers whether the edit
 * was taken. */
export function writeBufferText(path: string, text: string): boolean {
  if (paneReadonlyNow()) return false
  useEditorStore.getState().updateText(path, text)
  return true
}

export function badgeLabel(): string {
  return badgeLabelOf(editorModeFacts())
}

export function badgeTitle(): string {
  return badgeTitleOf(editorModeFacts())
}
