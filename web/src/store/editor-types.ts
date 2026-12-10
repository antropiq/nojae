// The Editor store's shape, in one place, so its two slices can be written apart
// without either importing the other.
//
// `store/editor.ts` composes them into one store: the buffers and tabs, and the
// writes (save, freshness probe, conflict). One store, not two — the records the
// write slice mutates are the ones the tab strip renders.

import type { FsStatEntry } from '../shared/api/schema/fs'
import type { Notice } from './notices'
import type {
  BufferRecord,
  CloseOutcome,
  ConflictOnScreen,
  DeleteOutcome,
  DiffRecord,
  FileRecord,
  ImageRecord,
  PaneMessage,
  PreviewRecord,
  SaveOutcome,
  TreeRow,
} from '../shared/domain/editor-buffers'

export interface EditorSnapshot {
  /** Open buffers, in the order they were opened. Only *text* files get a record: a
   * binary or oversized file is a message in the pane, not a tab. */
  open: BufferRecord[]
  /** Key of the visible buffer (the tab strip's selection).
   *
   * Deliberately separate from the tree's `selected`: they diverge exactly when a
   * click is refused (binary, over the size cap), which is when one shared value
   * would lie about what is on screen. */
  active: string | null
  loading: boolean
  message: PaneMessage | null
  /** The freshness probe could not answer (network, 422, 500): a sentence, or null.
   * A failed probe is *not* evidence that a file changed, so while this is set no
   * record moves. It is the pane's own line, cleared by the next good answer; the
   * `warn` notice the failure raises is the copy for the tree. */
  probeError: string | null
  /** The close confirmation on screen: a tab whose buffer is dirty, or null. A clean
   * buffer and any diff tab close on the gesture itself. */
  closePrompt: { key: string; name: string } | null
  /** The delete confirmation on screen, or null. Raised for every path of the
   * gesture's set — a delete is destructive whatever the buffers hold. `dirtyBuffers`
   * counts the open buffers under the set with unsaved edits, the one case its own
   * line warns about. */
  deletePrompt: {
    paths: { path: string; name: string; dir: boolean }[]
    dirtyBuffers: number
  } | null
  conflict: ConflictOnScreen | null
  /** Which conflict the user has already turned down (`raisedAt` of it): the dialog
   * shows the current one only when it is not this, which keeps a dismissed conflict
   * from returning as a modal on the next tick. */
  conflictDismissedAt: number
  /** Monaco's own serialized view state (scroll line and caret), keyed by tab key:
   * each tab remembers where it was, and the memory is store state so a view switch
   * and a component unmount both keep it. */
  viewStates: Record<string, unknown>
}

/** The buffers, the tabs, and the pane's one message line. */
export interface EditorBuffersSlice {
  openFile: (path: string) => Promise<FileRecord | ImageRecord | null>
  openDiff: (path: string) => Promise<DiffRecord | null>
  openPreview: (path: string) => Promise<PreviewRecord | null>
  openImage: (path: string) => Promise<ImageRecord | null>
  closeFile: (path: string) => void
  closeDiff: (path: string) => void
  closeTab: (key: string) => void
  requestCloseTab: (key: string) => CloseOutcome
  cancelClose: () => void
  discardClose: () => void
  saveAndClose: () => Promise<SaveOutcome | null>
  requestDelete: (rows: TreeRow | readonly TreeRow[]) => { deleted: boolean; reason: string }
  cancelDelete: () => void
  confirmDelete: () => Promise<DeleteOutcome>
  trashPath: (path: string) => Promise<DeleteOutcome>
  trashPaths: (paths: readonly string[]) => Promise<DeleteOutcome>
  buffersUnder: (path: string) => FileRecord[]
  repointPath: (from: string, to: string) => number
  focusFile: (path: string) => void
  focusTab: (key: string) => void
  updateText: (path: string, text: string) => void
  recordFor: (path: string) => FileRecord | null
  recordForKey: (key: string) => BufferRecord | null
  diffRecordFor: (path: string) => DiffRecord | null
  previewRecordFor: (path: string) => PreviewRecord | null
  diffKeyFor: (path: string) => string
  previewKeyFor: (path: string) => string
  /** The remembered view state for a tab key, and its one writer. */
  viewStateFor: (key: string) => unknown
  rememberViewState: (key: string, state: unknown) => void
  /** The refusal a path is under, for the badge that explains a dead Ctrl+S. */
  refusalFor: (path: string) => Notice | null
  clearMessage: () => void
  forgetWorkspaceBuffers: (options?: { workspace?: string }) => void
}

/** The guarded save, the freshness probe, and the conflict that answers them. */
export interface EditorWritesSlice {
  saveFile: (key: string, options?: { force?: boolean }) => Promise<SaveOutcome>
  saveAllDirty: () => Promise<{ saved: string[]; failure: SaveOutcome | null }>
  reloadFile: (path: string) => Promise<FileRecord | null>
  probeOpenFiles: () => Promise<void>
  /** What one stat answer means for one buffer — the whole freshness table. */
  applyProbeAnswer: (key: string, probe: FsStatEntry) => Promise<void>
  /** Recompute the one conflict on screen from the active record's marker. */
  syncConflict: () => void
  raiseConflict: (key: string) => void
  dismissConflict: () => void
  openConflictedDiff: (key: string) => Promise<DiffRecord | null>
  dropConflictDiff: (path: string) => void
}

export interface EditorStore extends EditorSnapshot, EditorBuffersSlice, EditorWritesSlice {}

/** The store's setter and getter, as the slices see them. */
export type EditorSliceSet = (
  updater: Partial<EditorSnapshot> | ((state: EditorStore) => Partial<EditorSnapshot>),
) => void

export type EditorSliceGet = () => EditorStore
