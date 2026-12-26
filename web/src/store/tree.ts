// The workspace tree's own state: which branches are open, which row the commands
// act on, which file the pane should open, what name is being typed, and which
// rows are in the batch.
//
// One store like every other screen's: this state lives *here* rather than in the
// navigator, so a view switch (`display: none`) keeps the tree exactly as the user
// left it (invariant 8) and the code pane can read `selected` without touching the
// navigator.
//
// The tree is lazy: one listing per directory, cached by path — the workspace may
// be a huge checkout. The cache itself is TanStack Query's (`queryKeys.fsTree`,
// which carries the folder, so invariant 5 holds and a new working location
// re-keys every entry away — there is no `reRoot` registry to forget). What lives
// here is the *view* of those listings: the opened branches, the focus, the
// selection.
//
// Paths are workspace-relative ("" is the root) and the server applies the
// policy: a denied file is simply absent from the payload, so there is no
// deny-list here.
//
// **The subject of every tree command is the focused row** (`commandTarget()`):
// the keyboard chords, the context menu and the row actions all ask that one
// question, so they cannot disagree about which row "this folder" means. It is
// not `selected`, which means "the pane should open this file".
//
// The batch lives here in its own two fields (`marked` / `markAnchor`), never in
// `selected`: a batch needs none of the size/mtime a buffer record carries and must
// not be dropped by `dropBranch`. `marked` holds *file* rows only (a folder row is
// refused entry by construction, which is what keeps a batch safe to move);
// `batchFor(path)` is the one place that answers what a command opened on a row
// would cover. Marking opens nothing and closes nothing.

import { create } from 'zustand'

import type { FsTreeEntry } from '../shared/api/schema/fs'
import { parentOf } from '../shared/domain/editor-buffers'
import { TREE_PAGE_SIZE } from '../shared/domain/tree-rows'
import { useWorkspaceStore } from './workspace'

/** The workspace root, spelled the way the server spells it. */
export const ROOT = ''

/** Join a parent and a name the way the server spells a path ("" is the root, so
 * a root child is the bare name). */
export function childPath(parent: string, name: string): string {
  return parent ? `${parent}/${name}` : name
}

/** True when `candidate` is `path` itself or something below it. The trailing
 * slash is what keeps `src/x.pyw` out of `src/x.py`'s subtree. */
function sameOrUnder(candidate: string | null | undefined, path: string): boolean {
  if (typeof candidate !== 'string' || !path) return false
  return candidate === path || candidate.startsWith(`${path}/`)
}

/** The inline name input: one widget, two modes.
 *
 * `create` names a new thing that goes into `parent`; `rename` gives the row at
 * `path` a new name *within* `parent`, so the input sits in the listing that shows
 * it. Tree state rather than component state: a half-typed name must survive a
 * re-render and a view switch. */
export interface TreeEditing {
  mode: 'create' | 'rename'
  parent: string
  isDir: boolean
  value: string
  error: string | null
  /** The row being renamed. Absent for a create. */
  path?: string | undefined
}

/** The row a command acts on, as its listing spells it. */
export interface CommandTarget {
  path: string
  name: string
  dir: boolean
  parent: string
}

/** What the pane should open. Kept apart from `focused` on purpose: they diverge
 * exactly when a click is refused (binary, over the size cap), which is when one
 * shared value would lie about what is on screen. */
export interface TreeSelection {
  path: string
  name: string
  size: number | null
  mtime: number | null
  /** Where the selection came from. `'tab'` marks the reverse link — focusing a
   * tab revealed this row — so the pane does not replay it as a click. */
  source?: 'tab' | undefined
}

/** The batch move's question, as the dialog renders it.
 *
 * Store state rather than component state: the list is settled when the menu
 * opens (`batchFor`), and a half-filled modal must survive a re-render and a view
 * switch the same way a half-typed name does. `paths` is a *copy* — by the time a
 * button is pressed the marks may have moved. `value` is the destination folder,
 * prefilled with the sources' own parent so the common case is an edit and the
 * no-op case shows its own sentence. */
export interface TreeMovePrompt {
  paths: string[]
  parent: string
  value: string
  error: string | null
  busy: boolean
}

/** A row, as its listing spells it. */
export type TreeRowInput = FsTreeEntry

/** The gesture a click carries. Only the modifiers the batch reads. */
export type TreeGesture = { ctrlKey?: boolean; metaKey?: boolean; shiftKey?: boolean }

/** How a caller answers "what row is at this path?". The listings *are* the index:
 * the tree keeps no global path map, so the navigator supplies the lookup. The root
 * row answers with a synthetic directory entry, since it always exists and is
 * always open. */
export type Lookup = (path: string) => FsTreeEntry | null

/** What a gesture needs from the rendered tree: the rows on screen, in visual
 * order, and the lookup. Both come from the listings the navigator renders, so a
 * range can never disagree with what is drawn. */
export interface TreeContext {
  visible: readonly string[]
  entryFor: Lookup
}

export interface TreeState {
  /** Opened branches. The root starts open and is never collapsible to nothing. */
  expanded: Record<string, true>
  /** How many rows of each opened folder are drawn. A listing can hold the 2 000
   * entries the server caps one folder at, and the tree view has no virtualisation
   * (`tree-rows`), so a branch shows a page and offers the rest. */
  limits: Record<string, number>
  /** The roving-focus path — the row every command asks about. Mirrored from the
   * tree view's own focus, which owns the keyboard model. */
  focused: string
  /** The file the code pane should open, or null. */
  selected: TreeSelection | null
  /** The batch: ordered paths of the *file* rows the user put in it. */
  marked: string[]
  /** The path a `Shift` range grows from. */
  markAnchor: string | null
  /** The inline name input, or null while nothing is being named. */
  editing: TreeEditing | null
  /** The batch move's question, or null. */
  movePrompt: TreeMovePrompt | null

  setFocused: (path: string) => void
  setExpanded: (path: string, isOpen: boolean) => void
  setExpandedItems: (paths: readonly string[]) => void
  /** Draw the next page of one folder's listing. */
  showMore: (path: string, step: number) => void
  /** Grow a folder's page until it draws the row at `index`. A revealed row the
   * tree paged away is a row the user cannot see. */
  revealRow: (path: string, index: number) => void
  collapseAll: () => void
  toggle: (path: string) => void
  select: (entry: TreeRowInput | null, context: TreeContext, event?: TreeGesture) => void
  revealSelection: (path: string, entry: TreeRowInput) => void
  clearSelection: () => void
  startCreate: (parent: string, isDir: boolean, entryFor: Lookup) => boolean
  startRename: (path: string, entryFor: Lookup) => boolean
  cancelEditing: () => void
  updateEditingValue: (value: string) => void
  setEditingError: (text: string | null) => void
  /** Ask where to move `batch` — the `{ paths, parent }` object `batchFor` settled
   * for the row the menu was opened on. An empty batch opens nothing. */
  startMove: (batch: { paths: readonly string[]; parent: string } | null) => boolean
  updateMoveDestination: (value: string) => void
  setMoveError: (text: string | null) => void
  setMoveBusy: (busy: boolean) => void
  /** Cancel keeps every path where it is: the destructive answer is the second
   * button, so Esc, the backdrop and Enter-on-first-focus all mean this. */
  cancelMove: () => void
  commandTarget: (entryFor: Lookup) => CommandTarget | null
  toggleMark: (target: string | TreeRowInput, entryFor: Lookup) => void
  rangeMark: (toPath: string, context: TreeContext) => void
  /** The marks become exactly this set. The tree view's own keyboard range hands it
   * over, because the library owns that gesture — and a batch is files, so the
   * caller has already dropped the folder rows. */
  setMarked: (paths: readonly string[]) => void
  clearMarks: () => void
  batchFor: (path: string) => { paths: string[]; parent: string }
  /** The paths a delete opened on `path` covers: the whole mark set when the row is
   * itself marked, otherwise this one row. No folder narrowing — a delete is one
   * request per path, so a batch may cross folders. */
  deleteBatchFor: (path: string) => string[]
  dropBranch: (path: string) => void
  /** A new working location: this tree's paths name nothing any more. */
  forgetTree: () => void
}

export const useTreeStore = create<TreeState>()((set, get) => ({
  expanded: { [ROOT]: true },
  limits: {},
  focused: ROOT,
  selected: null,
  marked: [],
  markAnchor: null,
  editing: null,
  movePrompt: null,

  setFocused: (focused) => set({ focused }),

  setExpanded: (path, isOpen) =>
    set((state) => {
      const expanded = { ...state.expanded }
      if (isOpen) expanded[path] = true
      else delete expanded[path]
      return { expanded }
    }),

  setExpandedItems: (paths) => {
    const expanded: Record<string, true> = { [ROOT]: true }
    for (const path of paths) expanded[path] = true
    set({ expanded })
  },

  showMore: (path, step) =>
    set((state) => ({ limits: { ...state.limits, [path]: (state.limits[path] ?? 0) + step } })),

  revealRow: (path, index) =>
    set((state) => {
      const shown = TREE_PAGE_SIZE + (state.limits[path] ?? 0)
      if (index < 0 || index < shown) return {}
      return { limits: { ...state.limits, [path]: index + 1 - TREE_PAGE_SIZE } }
    }),

  // Close every branch the user opened. The root stays open — a collapsed root
  // would leave no row to re-open it — and the cached listings survive it.
  collapseAll: () => set({ expanded: { [ROOT]: true }, limits: {}, focused: ROOT }),

  toggle: (path) => get().setExpanded(path, !get().expanded[path]),

  // A row gesture: a folder only toggles (an open folder is not something a code
  // pane could load), a file is recorded with its entry, so the consumer has its
  // size and mtime without a second request.
  //
  // The gesture's `event` decides what happens to the *batch*:
  //
  //   * plain click — the marks go; it is a fresh look at one row, not a way to
  //     extend anything.
  //   * `Ctrl`/`Cmd`+click — this path toggles in `marked`, so the row under the
  //     cursor is the row you add.
  //   * `Shift`+click — every *file* row in the visual span between `markAnchor`
  //     and this row joins the batch.
  //
  // A pointer gesture carries an `event` and only focuses and marks — it never
  // opens. Opening a file is the double-click's job, and so is every activation
  // that is not a click at all (the `Enter`/`Space` chord, the menu's Open, a
  // search hit, a quick-open pick): those pass no event and record the file.
  select: (entry, context, event) => {
    if (!entry) return
    if (event?.ctrlKey || event?.metaKey) {
      get().toggleMark(entry, context.entryFor)
    } else if (event?.shiftKey) {
      get().rangeMark(entry.path, context)
    } else {
      set({ marked: [], markAnchor: entry.path })
    }
    set({ focused: entry.path })
    if (entry.dir) {
      get().toggle(entry.path)
      return
    }
    // A single click must not pull a file into a tab: only the activations that
    // carry no gesture (double-click, keyboard, menu, search) record the file.
    if (event) return
    set({
      selected: {
        path: entry.path,
        name: entry.name,
        size: entry.size ?? null,
        mtime: entry.mtime ?? null,
      },
    })
  },

  // The reverse direction of the tree <-> tab-strip link: focusing a tab reveals
  // that file's row here. It is not a click, so it clears nothing and marks
  // nothing — and it says where it came from, so the pane does not replay it back
  // into the buffer that caused it.
  revealSelection: (path, entry) =>
    set({
      focused: path,
      selected: {
        path,
        name: entry.name,
        size: entry.size ?? null,
        mtime: entry.mtime ?? null,
        source: 'tab',
      },
    }),

  clearSelection: () => set({ selected: null }),

  // Ask for a name inside `parent` ("" is the workspace root). The branch is
  // opened first, because the input renders *inside* that listing and the "already
  // in this folder" check reads it. A parent that is not a folder is refused rather
  // than asked about — there is no listing to type into.
  startCreate: (parent, isDir, entryFor) => {
    if (parent !== ROOT && !entryFor(parent)?.dir) return false
    get().setExpanded(parent, true)
    set({
      focused: parent,
      editing: { mode: 'create', parent, isDir: !!isDir, value: '', error: null },
    })
    return true
  },

  // Ask for a new name for the row at `path`, in the listing that shows it. The
  // value is prefilled with the current name. The root row is not a candidate: the
  // working location has no folder above it to type into.
  startRename: (path, entryFor) => {
    if (!path) return false
    const entry = entryFor(path)
    if (!entry) return false
    const parent = parentOf(path)
    get().setExpanded(parent, true)
    set({
      focused: path,
      editing: {
        mode: 'rename',
        path,
        parent,
        isDir: !!entry.dir,
        value: entry.name,
        error: null,
      },
    })
    return true
  },

  cancelEditing: () => set({ editing: null }),

  // A new attempt is a new answer: the old refusal stops being about this text.
  updateEditingValue: (value) =>
    set((state) => (state.editing ? { editing: { ...state.editing, value, error: null } } : {})),

  setEditingError: (error) =>
    set((state) => (state.editing ? { editing: { ...state.editing, error } } : {})),

  // The batch is copied in at once, for the reason `batchFor` states: the marks are
  // read when the menu opens, not when the button is pressed.
  startMove: (batch) => {
    const paths = [...(batch?.paths ?? [])]
    if (!paths.length) return false
    const parent = batch?.parent ?? parentOf(paths[0] ?? '')
    set({ movePrompt: { paths, parent, value: parent, error: null, busy: false } })
    return true
  },

  // A new attempt is a new answer, exactly as for the name input: the old refusal
  // stops being about this text.
  updateMoveDestination: (value) =>
    set((state) =>
      state.movePrompt ? { movePrompt: { ...state.movePrompt, value, error: null } } : {},
    ),

  setMoveError: (error) =>
    set((state) => (state.movePrompt ? { movePrompt: { ...state.movePrompt, error } } : {})),

  setMoveBusy: (busy) =>
    set((state) => (state.movePrompt ? { movePrompt: { ...state.movePrompt, busy } } : {})),

  cancelMove: () => set({ movePrompt: null }),

  // The subject of every tree command: the focused row, as its path, its name and
  // the folder it lives in ("" for a root child). Built from the listing's own
  // answer rather than a reverse-engineered path string.
  //
  // A focused row a re-list dropped has no subject, and every command that needs
  // one declines.
  commandTarget: (entryFor) => {
    const path = get().focused
    const entry = entryFor(path)
    if (!entry) return null
    return { path, name: entry.name, dir: !!entry.dir, parent: parentOf(path) }
  },

  // -- the batch: marked rows ------------------------------------------------
  //
  // Marking is a *gesture-level* fact: it never issues a request, never opens a
  // buffer and never touches `selected`.
  //
  // Put one *file* path in or take it out — by path, or by the row's entry when
  // the caller has it (the click does, and its `dir` is the listing's own answer
  // rather than a lookup). A folder row is refused entry, explicitly, so a future
  // gesture that marks folders fails here rather than shipping a batch that would
  // move a tree. The toggled path becomes the anchor, so the next `Shift` gesture
  // grows from where the pointer was.
  toggleMark: (target, entryFor) => {
    const path = typeof target === 'string' ? target : target.path
    if (!path) return
    const entry = typeof target === 'string' ? entryFor(path) : target
    if (entry?.dir) return
    set((state) => {
      const index = state.marked.indexOf(path)
      const marked = [...state.marked]
      if (index === -1) marked.push(path)
      else marked.splice(index, 1)
      return { marked, markAnchor: path }
    })
  },

  // The marks become exactly the *file* rows in the visual span between the anchor
  // and `toPath` — a range is an answer to "which rows", not an append, so a
  // second `Shift` gesture grows the set instead of accumulating one per
  // keystroke. Folder rows in the span are skipped, and a span may cross parents:
  // narrowing it to one folder is `batchFor`'s job. With no anchor the gesture is
  // its own range, so a first `Shift`+click cannot invent a span from nowhere.
  rangeMark: (toPath, context) => {
    const anchor = get().markAnchor ?? toPath
    const from = context.visible.indexOf(anchor)
    const to = context.visible.indexOf(toPath)
    if (from === -1 || to === -1) return
    const [lo, hi] = from <= to ? [from, to] : [to, from]
    set({
      marked: context.visible
        .slice(lo, hi + 1)
        .filter((path) => path !== ROOT && !context.entryFor(path)?.dir),
      markAnchor: anchor,
    })
  },

  setMarked: (paths) => set({ marked: [...paths] }),

  clearMarks: () => set({ marked: [], markAnchor: null }),

  // What a command opened on `path` covers — decided **once**, when the menu
  // opens, because by the time an item is clicked the marks may have moved. The
  // whole mark set only when the row is itself marked, there is more than one
  // mark, and every mark shares that row's folder; otherwise this one row. A
  // cross-parent selection therefore narrows visibly while the marks stay
  // highlighted — the dialog's list, not the highlight, is what the user reads.
  batchFor: (path) => {
    const parent = parentOf(path)
    const marks = get().marked
    if (
      marks.length >= 2 &&
      marks.includes(path) &&
      marks.every((item) => parentOf(item) === parent)
    ) {
      return { paths: [...marks], parent }
    }
    return { paths: [path], parent }
  },

  // A delete is one request per path, so unlike `batchFor` it has no destination to
  // share: the whole mark set whenever the clicked row is one of them, this row
  // otherwise. Marks that do not include the row stay untouched — the menu acts on
  // the row the user looked at.
  deleteBatchFor: (path) => {
    const marks = get().marked
    return marks.includes(path) && marks.length >= 1 ? [...marks] : [path]
  },

  // The roving focus is carried by a rendered row, and the tree view revalidates it
  // itself when its items change (DESIGN-SYSTEM §7: its keyboard model is not
  // re-implemented here). What can still go stale is the store's *mirror* of it — a
  // row a re-list dropped — and that is answered where it matters: `commandTarget()`
  // has no subject for a path that is not in a listing, and every command that needs
  // one declines.

  // Forget everything the tree knew about a path and its subtree, without
  // re-listing anything: what a rename does to the opened branches *before* the
  // affected folders are re-fetched.
  //
  // The listings are cached by folder path, so a renamed folder leaves stale keys
  // behind: its own listing, its descendants' listings, and the `expanded` flags
  // carried by all of them. Dropping the flags makes the re-list afterwards the
  // only source of the new names — a branch still open under the old path would
  // keep rendering rows that no longer exist. Re-expansion is the caller's job.
  dropBranch: (path) => {
    if (!path) return
    set((state) => {
      const expanded: Record<string, true> = {}
      for (const key of Object.keys(state.expanded)) {
        if (!sameOrUnder(key, path)) expanded[key] = true
      }
      const limits: Record<string, number> = {}
      for (const key of Object.keys(state.limits)) {
        if (!sameOrUnder(key, path)) {
          const value = state.limits[key]
          if (value !== undefined) limits[key] = value
        }
      }
      return {
        expanded,
        limits,
        // A batch that outlives its own rows is worse than no batch: the marks go
        // with the paths they name, as the focus and the selection do.
        marked: state.marked.filter((item) => !sameOrUnder(item, path)),
        markAnchor: sameOrUnder(state.markAnchor, path) ? null : state.markAnchor,
        focused: sameOrUnder(state.focused, path) ? parentOf(path) : state.focused,
        selected: sameOrUnder(state.selected?.path, path) ? null : state.selected,
      }
    })
  },

  // A *new* working location: not a refresh, because the paths this tree holds are
  // relative to the previous root and stop meaning anything when it moves.
  // `src/a.py` of one project and of another are two different files, so every
  // opened branch, every focus and every half-typed name has to go with them. The
  // cached listings themselves are re-keyed away by the folder change, which is why
  // there is no `reRoot` registry here.
  forgetTree: () =>
    set({
      expanded: { [ROOT]: true },
      limits: {},
      focused: ROOT,
      selected: null,
      editing: null,
      marked: [],
      markAnchor: null,
      // A prompt naming paths of the folder that was left would ask about files of
      // a tree that no longer exists, so it is cancelled rather than re-rooted.
      movePrompt: null,
    }),
}))

// The tree is the one holder of workspace-relative *view* state that a query-key
// change cannot forget for it: an opened branch of the old folder would stay open
// under a path that now names a different folder. So this store subscribes to the
// folder and clears its own state — the replacement for the old keyed re-root
// registry, with no `register*` call that can be forgotten.
let lastWorkspace = useWorkspaceStore.getState().workspace

useWorkspaceStore.subscribe((state) => {
  if (state.workspace === lastWorkspace) return
  lastWorkspace = state.workspace
  useTreeStore.getState().forgetTree()
})
