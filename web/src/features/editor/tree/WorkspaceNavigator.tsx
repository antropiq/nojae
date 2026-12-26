// The Editor tab's file tree: the header and the tree itself.
//
// Self-contained on purpose — the layout mounts it as it is, and the code pane only
// reads the tree store's `selected`. The tree's *state* is the store's too, so a
// view switch (`display: none`) keeps the expansion, the focus and the selection
// exactly as the user left them (invariant 8).
//
// The tree is a `@mui/x-tree-view` `SimpleTreeView`: the keyboard model, the roving
// tabindex and the ARIA tree semantics come from the library and are not
// re-implemented here (DESIGN-SYSTEM §7). The expansion and selection models stay in
// the store anyway — the tree is lazy, so *which* folders are listed is decided from
// the opened branches, and that answer has to outlive the component. The library's
// own callbacks are therefore applied only for the changes it produces itself (the
// keyboard), because a pointer gesture has one owner: `select()`, which is where the
// batch and the pane's file are decided.
//
// The header names no workspace: the tree's own root row already carries the
// folder's name (and its absolute path in its `title`). What sits there instead is
// the code pane's mode badge — the tab strip to the right shrinks as buffers pile
// up, and this status belongs to the pane, not to one tab.

import { useCallback, useEffect, useMemo, useState } from 'react'
import type { KeyboardEvent, MouseEvent, ReactNode, SyntheticEvent } from 'react'
import { Box, Button, IconButton, Stack, Tooltip, Typography } from '@mui/material'
import RefreshOutlinedIcon from '@mui/icons-material/RefreshOutlined'
import UnfoldLessOutlinedIcon from '@mui/icons-material/UnfoldLessOutlined'
import SearchOutlinedIcon from '@mui/icons-material/SearchOutlined'
import { SimpleTreeView } from '@mui/x-tree-view/SimpleTreeView'

import { density } from '../../../app/theme/density'
import { useTranslation } from '../../../shared/i18n'
import { isMarkdownPath } from '../../../shared/render/markdown-preview'
import { copyText } from '../../../shared/domain/clipboard'
import { underPath } from '../../../shared/domain/editor-buffers'
import { treeMenuItems, type TreeMenuItem } from '../../../shared/domain/tree-menu'
import type { FsTreeEntry } from '../../../shared/api/schema/fs'
import { GitStatusHints } from '../git/StatusBadges'
import { useGitStatus } from '../git/use-git-status'
import type { GitMarks } from '../git/git-marks'
import { TRASH_RETENTION_DAYS, useEditorStore } from '../../../store/editor'
import {
  dispatchTreeCommand,
  invalidateGitMarks,
  treeCommandSubject,
} from '../../../store/editor-commands'
import { useBadgeReadings } from '../../../store/editor-mode'
import { useSessionStore } from '../../../store/session'
import { useWorkspaceStore } from '../../../store/workspace'
import {
  ROOT,
  useTreeStore,
  type CommandTarget,
  type TreeContext,
  type TreeEditing,
} from '../../../store/tree'
import { TreeItemRow } from './TreeItem'
import { TreeNameInput } from './TreeNameInput'
import { TreeContextMenu, type MenuActionMap } from './TreeContextMenu'
import { TreeDialogs } from './TreeDialogs'
import { useTreeMutations } from './use-tree-mutations'
import { rootEntry, useTreeReads, type TreeListing } from './use-tree-reads'
import { TREE_PAGE_STEP, pageOf } from '../../../shared/domain/tree-rows'

/** The tree's own minimum width. The splitter that resizes it is the Editor
 * layout's (FE-34). */
export const TREE_MIN_WIDTH = 180

export interface WorkspaceNavigatorProps {
  /** The search flow (FE-39). The menu item and the header button are offered only
   * while a caller can honour them — an item that does nothing is worse than no
   * item. */
  onSearch?: (target: CommandTarget) => void
  /** Notified with the batch *Move to…* settled for the clicked row. The navigator
   * raises the dialog itself; this is the observer a test or a layout can watch. */
  onMove?: (batch: { paths: string[]; parent: string }) => void
}

/** What a branch row needs to draw itself and its children. */
interface BranchModel {
  expanded: Readonly<Record<string, true>>
  limits: Readonly<Record<string, number>>
  marked: readonly string[]
  editing: TreeEditing | null
  /** The work tree's git marks, read once for the whole tree by the navigator. */
  marks: GitMarks
  entriesOf: (path: string) => FsTreeEntry[]
  namesOf: (path: string) => string[]
  listingFor: (path: string) => TreeListing
  showMore: (path: string, step: number) => void
  /** The rows of one listing that are drawn, and the control that draws the rest. */
  pageEntries: (path: string) => readonly FsTreeEntry[]
  pageRest: (path: string) => ReactNode
  onRowClick: (event: MouseEvent, entry: FsTreeEntry) => void
  onRowDoubleClick: (event: MouseEvent, entry: FsTreeEntry) => void
  onContextMenu: (event: MouseEvent, entry: FsTreeEntry) => void
  /** The name input's request — the create or the rename flow, decided by `mode`. */
  submitName: (pending: TreeEditing) => Promise<{ ok: boolean }>
  /** Where the caret goes when the input leaves. */
  returnCaret: () => void
}

/** A pointer gesture, as opposed to a keystroke. */
function isPointer(event: SyntheticEvent | null): boolean {
  return !!event && /^(mouse|click|pointer|contextmenu)/i.test(event.type)
}

/** A keyboard activation of a row — Space or Enter — is an *open*, not a mark. */
function isActivation(event: SyntheticEvent | null): boolean {
  return !!event && 'key' in event && (event.key === ' ' || event.key === 'Enter')
}

/** The pane's writability badge.
 *
 * It is its own component because it is the one part of the navigator header that
 * moves with the buffer: the facts it reads change on a keystroke, and a subscriber
 * in the navigator itself would re-render the whole tree with them. */
function ModeBadge() {
  const badge = useBadgeReadings()
  return (
    <Typography variant="overline" noWrap data-testid="tree-mode-badge" title={badge.title}>
      {badge.label}
    </Typography>
  )
}
// (The badge's wording is catalogue-driven; see `shared/domain/editor-mode.ts`.)

export function WorkspaceNavigator({ onSearch, onMove }: WorkspaceNavigatorProps) {
  const { t } = useTranslation()
  const folder = useWorkspaceStore((state) => state.workspace)
  const booted = useWorkspaceStore((state) => state.booted)
  const activeView = useSessionStore((state) => state.activeView)

  const expanded = useTreeStore((state) => state.expanded)
  const limits = useTreeStore((state) => state.limits)
  const focused = useTreeStore((state) => state.focused)
  const marked = useTreeStore((state) => state.marked)
  const editing = useTreeStore((state) => state.editing)
  const selected = useTreeStore((state) => state.selected)
  const startMove = useTreeStore((state) => state.startMove)
  const setFocused = useTreeStore((state) => state.setFocused)
  const setExpandedItems = useTreeStore((state) => state.setExpandedItems)
  const setMarked = useTreeStore((state) => state.setMarked)
  const collapseAll = useTreeStore((state) => state.collapseAll)
  const select = useTreeStore((state) => state.select)
  const commandTarget = useTreeStore((state) => state.commandTarget)

  const reads = useTreeReads(booted ? folder : '', expanded, limits)
  const { entryFor, entriesOf, listingFor, visiblePaths, error, rootLabel, workspace, refresh } =
    reads

  // The tree's second decoration: one status query for the whole work tree, read
  // once here and indexed, so no row ever asks for it. A failure of that query is a
  // line below the tree — it never blocks the listing, the rows or a file open.
  const git = useGitStatus(booted ? folder : '')

  // The three writes. The name input and the move dialog are views over the store's
  // prompts; the request and everything it reconciles live here.
  const mutations = useTreeMutations(reads)

  // The one answer to "which rows are on screen, and what is each one?". Every
  // gesture that needs the rendered order — a `Shift` range, a batch hint — goes
  // through it, so a range can never disagree with what is drawn.
  const context: TreeContext = useMemo(
    () => ({ visible: visiblePaths, entryFor }),
    [entryFor, visiblePaths],
  )

  // First paint: exactly one listing, whatever the size of the checkout.
  const load = reads.load
  useEffect(() => {
    if (booted) void load(ROOT)
  }, [booted, load])

  // The rows are only worth something if they are current, and they go stale while
  // the user is elsewhere: the WorkBench agent, the terminal or an editor outside
  // the app creates and moves files while this tab is hidden. Coming back therefore
  // performs the refresh button's whole promise.
  //
  // It is skipped while the inline name input is open: re-listing the folder a
  // half-typed name is sitting in would rebuild the rows around the caret. The marks
  // still re-read, because they cost one query and change no row. The guard is the
  // input's *presence*, not its value — a keystroke must not re-read anything.
  const naming = editing !== null
  useEffect(() => {
    if (activeView !== 'editor') return
    if (!naming) void refresh()
    invalidateGitMarks()
  }, [activeView, naming, refresh])

  const expandedItems = useMemo(() => Object.keys(expanded), [expanded])

  // The library owns the caret; the store follows it, so the chords, the context
  // menu and the row actions all answer about the row the user is on.
  const onItemFocus = useCallback(
    (_event: SyntheticEvent | null, itemId: string) => setFocused(itemId),
    [setFocused],
  )

  const onExpandedItemsChange = useCallback(
    (event: SyntheticEvent | null, items: string[]) => {
      if (isPointer(event)) return
      setExpandedItems(items)
    },
    [setExpandedItems],
  )

  // Expansion and selection are *derived* from the store, so the only changes to
  // apply are the ones the library produced itself — a keyboard range. A pointer
  // gesture already went through `select()`.
  const onSelectedItemsChange = useCallback(
    (event: SyntheticEvent | null, items: string | string[]) => {
      if (isPointer(event) || isActivation(event)) return
      setMarked(Array.isArray(items) ? items : items ? [items] : [])
    },
    [setMarked],
  )

  const onItemSelectionToggle = useCallback(
    (event: SyntheticEvent | null, itemId: string) => {
      if (!isActivation(event)) return
      select(entryFor(itemId), context)
    },
    [context, entryFor, select],
  )

  // The click's own flow: `select` is where a `Ctrl`/`Cmd` or `Shift` gesture
  // becomes a mark, and where a folder row's click becomes a toggle. A file is
  // *not* opened here — that is the double-click's job.
  const onRowClick = useCallback(
    (event: MouseEvent, entry: FsTreeEntry) => {
      select(entry, context, {
        ctrlKey: event.ctrlKey,
        metaKey: event.metaKey,
        shiftKey: event.shiftKey,
      })
    },
    [context, select],
  )

  // The double-click's own flow: the one pointer gesture that opens. A folder is
  // left to its single-click toggle, so only a file is recorded here.
  const onRowDoubleClick = useCallback(
    (_event: MouseEvent, entry: FsTreeEntry) => {
      if (entry.dir) return
      select(entry, context)
    },
    [context, select],
  )

  // The four chords, dispatched by one handler. The library owns the arrows, the
  // edges and the open/close pair; what lives here is the command half — `n`/`N`,
  // `F2`, `Delete`, `r` — and the caret follow, which only the component can do.
  //
  // The container sees the keydowns of everything inside it, including the inline
  // name input, so the caret moves only for a key the tree acted on: otherwise a
  // typed character throws the caret out of a half-typed name — and out of it before
  // `Escape` reaches it, which is how a cancel appeared to do nothing.
  const onKeyDown = useCallback(
    (event: KeyboardEvent<HTMLUListElement>) => {
      const subject = treeCommandSubject(
        {
          key: event.key,
          ctrlKey: event.ctrlKey,
          metaKey: event.metaKey,
          altKey: event.altKey,
          shiftKey: event.shiftKey,
        },
        entryFor,
      )
      if (!subject) return
      event.preventDefault()
      dispatchTreeCommand(subject.name, subject.target, entryFor)
    },
    [entryFor],
  )

  /** Where the caret goes when the name input leaves: the row the tree is about. The
   * library owns the caret while a row holds it, and the input takes it while it is
   * up — this is the one moment the tree would otherwise be left focus-less, which is
   * what makes the next chord unreachable from the keyboard. Rows are matched by
   * identity, because a path may hold any character and no selector escaping is
   * attempted. */
  const returnCaret = useCallback(() => {
    const path = useTreeStore.getState().focused
    for (const row of document.querySelectorAll('[data-path]')) {
      if (row.getAttribute('data-path') !== path) continue
      ;(row as HTMLElement).focus()
      return
    }
  }, [])

  // -- context menu ----------------------------------------------------------
  //
  // One menu for the whole tree, owned here (not by each recursive row): a
  // right-click on any row bubbles its native `contextmenu` to the tree container,
  // which reads the row's own entry off the event target. Every row kind gets one —
  // file, folder and the synthetic root — and the items come from one ordered table
  // (`shared/domain/tree-menu`) rather than from a condition per item, so the menu's
  // contents and their order are data a test can read.
  const [menu, setMenu] = useState<{ x: number; y: number; items: TreeMenuItem[] } | null>(null)

  const menuFlagsFor = useCallback(
    (path: string, isDir: boolean) => {
      const isRoot = path === ROOT
      const tree = useTreeStore.getState()
      const deleteCount = tree.deleteBatchFor(path).length
      return {
        dir: isDir,
        isRoot,
        mutable: !isRoot,
        isMarkdown: !isDir && !isRoot && isMarkdownPath(path),
        // The committed side is the status answer's own flag: an untracked or newly
        // added file is marked in the tree but has nothing to diff, so the item is
        // absent rather than disabled-and-lying.
        diffable: !isDir && !isRoot && git.marks.isDiffable(path),
        hasBuffer: !!useEditorStore.getState().recordFor(path),
        trashRetentionDays: TRASH_RETENTION_DAYS,
        // How many rows a Move on this row would cover — the hint's text only, never
        // a gate on the item.
        moveCount: tree.batchFor(path).paths.length,
        // How many paths a Delete on this row would cover.
        deleteCount,
      }
    },
    [git.marks],
  )

  const openMenu = useCallback(
    (event: MouseEvent, entry: FsTreeEntry) => {
      const items = treeMenuItems(menuFlagsFor(entry.path, !!entry.dir))
      if (!items.length) return // nothing honest to offer: no menu at all
      event.preventDefault()
      // The row becomes the tree's subject *before* the menu opens, so the mouse
      // and the keyboard agree about "this row" from the moment of the right-click.
      setFocused(entry.path)
      setMenu({ x: event.clientX, y: event.clientY, items })
    },
    [menuFlagsFor, setFocused],
  )

  const closeMenu = useCallback(() => setMenu(null), [])

  // Each item, keyed by its table id. Every one acts on `commandTarget()` — the
  // focused row, which `openMenu` just set to the clicked row — so the menu has no
  // private idea of what "this file" means.
  const refreshBranch = reads.refreshBranch
  const actions: MenuActionMap = useMemo(
    () => ({
      // The click's own channel: publish the row as the tree's selection, which is
      // what the code pane watches to open a buffer.
      open: (target) => select(entryFor(target.path), context),
      // Preview goes straight to the flow, like View diff… and unlike Open:
      // publishing a tree selection would make the pane open the Monaco buffer
      // *beside* the preview tab.
      preview: (target) => void useEditorStore.getState().openPreview(target.path),
      'view-diff': (target) => void useEditorStore.getState().openDiff(target.path),
      close: (target) => useEditorStore.getState().closeFile(target.path),
      // Delete *asks*: the confirmation names every path the marked set covers for
      // this row (one row when it is unmarked), and the trash move happens in the
      // dialog, one request per path.
      delete: (target) => {
        const paths = useTreeStore.getState().deleteBatchFor(target.path)
        useEditorStore
          .getState()
          .requestDelete(
            paths.map((path) => {
              const entry = entryFor(path)
              return { path, name: entry?.name ?? path, dir: entry?.dir ?? false }
            }),
          )
      },
      'new-file': (target) => useTreeStore.getState().startCreate(target.path, false, entryFor),
      'new-folder': (target) => useTreeStore.getState().startCreate(target.path, true, entryFor),
      rename: (target) => useTreeStore.getState().startRename(target.path, entryFor),
      // The same promise as the header button, for one folder — listing and marks.
      refresh: (target) => {
        void refreshBranch(target.path)
        invalidateGitMarks()
      },
      // The root row has no relative path to copy; the workspace's own absolute
      // path is the only thing a reader can act on there.
      'copy-path': (target) => void copyText(target.path === ROOT ? workspace : target.path),
      ...(onSearch ? { search: (target: CommandTarget) => onSearch(target) } : {}),
      // The batch is resolved *here*, once, because by the time the item is clicked
      // the marks may have moved. The dialog renders the tree store's prompt, so the
      // menu raises that rather than keeping one of its own.
      'move-batch': (target: CommandTarget) => {
        const batch = useTreeStore.getState().batchFor(target.path)
        startMove(batch)
        onMove?.(batch)
      },
    }),
    [context, entryFor, onMove, onSearch, refreshBranch, select, startMove, workspace],
  )

  const canCollapse = Object.keys(expanded).some((path) => path !== ROOT)
  const refreshing = listingFor(ROOT).loading
  // The names the listing this input sits in already shows — the free half of the
  // "already there" answer, read from the tree's own state.
  const namesOf = useCallback(
    (path: string) => entriesOf(path).map((entry) => entry.name),
    [entriesOf],
  )
  // Disabled when there is nothing to act on. Its subject is the focused row, and
  // the command has no subject once a re-list dropped that row — the same answer
  // `commandTarget()` gives the chords.
  const canSearch = entryFor(focused) !== null

  const showMore = useTreeStore((state) => state.showMore)

  // A branch draws a page of its listing (`shared/domain/tree-rows`): the tree view
  // has no virtualisation, and one folder can hold the 2 000 entries the server
  // caps a listing at. The rows past the page are offered, never hidden.
  const pageEntries = useCallback(
    (path: string) => pageOf(entriesOf(path), limits[path] ?? 0),
    [entriesOf, limits],
  )
  const pageRest = useCallback(
    (path: string): ReactNode => {
      const hidden = entriesOf(path).length - pageOf(entriesOf(path), limits[path] ?? 0).length
      if (hidden <= 0) return null
      return (
        // The row sits inside the branch's own element, so its click has to stop
        // there: otherwise it reaches the branch row's handler and the folder
        // collapses on the way to showing more of it.
        <Box
          component="li"
          sx={{ pl: 3, listStyle: 'none' }}
          onClick={(event) => event.stopPropagation()}
        >
          <Button
            size="small"
            data-testid={`tree-show-more-${path || 'root'}`}
            onClick={() => showMore(path, TREE_PAGE_STEP)}
          >
            {t('editor.tree.showMore', { shown: Math.min(hidden, TREE_PAGE_STEP), hidden })}
          </Button>
        </Box>
      )
    },
    [entriesOf, limits, showMore, t],
  )

  const branch: BranchModel = {
    expanded,
    limits,
    marked,
    editing,
    marks: git.marks,
    entriesOf,
    namesOf,
    listingFor,
    showMore,
    pageEntries,
    pageRest,
    onRowClick,
    onRowDoubleClick,
    onContextMenu: openMenu,
    submitName: mutations.submitName,
    returnCaret,
  }

  return (
    <Box
      component="aside"
      data-testid="tree-navigator"
      aria-label={t('editor.tree.ariaLabel')}
      sx={{
        display: 'flex',
        flexDirection: 'column',
        // The column it sits in is a flex row, so this box is stretched to it — but a
        // stretched block child is still content-sized. Without the height, the tree's
        // own scroll area gets the rows it happens to have and the rest of the column
        // is empty.
        height: '100%',
        minHeight: 0,
        minWidth: TREE_MIN_WIDTH,
        gap: 0.5,
        p: 0.5,
      }}
    >
      <Stack direction="row" spacing={0.5} sx={{ alignItems: 'center' }}>
        <ModeBadge />
        <Box sx={{ ml: 'auto', display: 'flex', gap: 0.25 }}>
          <Tooltip title={t('editor.tree.refreshTitle')}>
            <IconButton
              size="small"
              data-testid="tree-refresh"
              disabled={refreshing}
              aria-label={t('editor.tree.refreshAria')}
              onClick={() => {
                void refresh()
                invalidateGitMarks()
              }}
            >
              <RefreshOutlinedIcon sx={{ fontSize: density.iconSize }} />
            </IconButton>
          </Tooltip>
          {/* Close every opened branch at once. Distinct from the root row's own
              chevron: this one leaves the root open and its listing cached. */}
          <Tooltip title={t('editor.tree.collapseTitle')}>
            <span>
              <IconButton
                size="small"
                data-testid="tree-collapse-all"
                disabled={!canCollapse}
                aria-label={t('editor.tree.collapseAria')}
                onClick={collapseAll}
              >
                <UnfoldLessOutlinedIcon sx={{ fontSize: density.iconSize }} />
              </IconButton>
            </span>
          </Tooltip>
          {/* Search, the same command as the menu item, on the row the tree is
              about. It is here rather than beside the tab strip because the
              dialog's scope label needs the navigator's own subject. */}
          {onSearch ? (
            <Tooltip title={t('editor.tree.searchTitle')}>
              <span>
                <IconButton
                  size="small"
                  data-testid="tree-search"
                  disabled={!canSearch}
                  aria-label={t('editor.tree.searchAria')}
                  onClick={() => {
                    const target = commandTarget(entryFor)
                    if (target) onSearch(target)
                  }}
                >
                  <SearchOutlinedIcon sx={{ fontSize: density.iconSize }} />
                </IconButton>
              </span>
            </Tooltip>
          ) : null}
        </Box>
      </Stack>

      {error ? (
        <Typography variant="body2" color="error" role="alert" data-testid="tree-error">
          {error}
        </Typography>
      ) : null}

      <SimpleTreeView
        // Both models are the store's: the opened branches decide which folders are
        // listed, and the marks are the batch — both outlive this component
        // (invariant 8).
        expandedItems={expandedItems}
        onExpandedItemsChange={onExpandedItemsChange}
        selectedItems={marked.length ? marked : selected ? [selected.path] : []}
        onSelectedItemsChange={onSelectedItemsChange}
        onItemSelectionToggle={onItemSelectionToggle}
        onItemFocus={onItemFocus}
        onKeyDown={onKeyDown}
        multiSelect
        aria-label={t('editor.tree.ariaLabel')}
        data-testid="tree"
        itemChildrenIndentation={12}
        sx={{ flex: 1, minHeight: 0, overflow: 'auto', m: 0, p: 0 }}
      >
        <TreeItemRow
          entry={entryFor(ROOT) ?? rootEntry(workspace)}
          expanded={!!expanded[ROOT]}
          loading={refreshing}
          marks={git.marks}
          onRowClick={onRowClick}
          onRowDoubleClick={onRowDoubleClick}
          onContextMenu={openMenu}
          extras={
            <BranchExtras
              path={ROOT}
              isOpen={!!expanded[ROOT]}
              listing={listingFor(ROOT)}
              editing={editing}
              branch={branch}
              emptyLabel={rootLabel}
            />
          }
        >
          {pageEntries(ROOT).map((entry) => (
            <TreeBranch key={entry.path} entry={entry} branch={branch} />
          ))}
          {pageRest(ROOT)}
        </TreeItemRow>
      </SimpleTreeView>

      {/* What the status answer says about itself: the failure line, and the
          server's own cap on the list. Both sit directly under the tree, and are
          decorations — never a reason to stop drawing it. */}
      <GitStatusHints marks={git.marks} error={git.error} />

      {/* The batch, in words: a row style in a scrolling tree is invisible once the
          batch is long, so the count is said where there is always room for it. It
          never reads `0 selected`: the line is not rendered without marks. */}
      {marked.length ? (
        <Typography variant="caption" role="status" data-testid="tree-mark-count">
          {t('editor.tree.selected', { count: marked.length })}
        </Typography>
      ) : null}

      {menu ? (
        <TreeContextMenu
          x={menu.x}
          y={menu.y}
          items={menu.items}
          actions={actions}
          // Re-read at the moment the menu renders: a row a re-list dropped leaves
          // the command with no subject, and every item that needs one declines.
          target={commandTarget(entryFor)}
          onClose={closeMenu}
        />
      ) : null}

      {/* The two modals the tree raises. The delete's request lives in the buffer
          store; the tree bookkeeping that follows it is this hook's, so the trash
          move and the re-list stay in one order. */}
      <TreeDialogs
        onSubmitMove={mutations.submitMove}
        onConfirmDelete={async () => {
          const result = await useEditorStore.getState().confirmDelete()
          // Every path that landed — including the ones a refusal stopped the set at
          // — is re-listed and dropped from the marks.
          const landed = result.paths ?? result.trashed ?? (result.ok && result.path ? [result.path] : [])
          for (const path of landed) {
            await reads.forgetBranch(path)
            useTreeStore.getState().setMarked(
              useTreeStore.getState().marked.filter((item) => !underPath(item, path)),
            )
          }
        }}
        shownEntriesOf={(path) => reads.listingFor(path).entries.length}
      />
    </Box>
  )
}

/** One row and, when its branch is open, the rows of its listing. */
function TreeBranch({ entry, branch }: { entry: FsTreeEntry; branch: BranchModel }) {
  const isOpen = !!branch.expanded[entry.path]
  const listing = branch.listingFor(entry.path)
  const editing = branch.editing

  return (
    <TreeItemRow
      entry={entry}
      expanded={isOpen}
      loading={listing.loading}
      marked={branch.marked.includes(entry.path)}
      marks={branch.marks}
      onRowClick={branch.onRowClick}
      onRowDoubleClick={branch.onRowDoubleClick}
      onContextMenu={branch.onContextMenu}
      extras={
        <BranchExtras
          path={entry.path}
          isOpen={isOpen}
          listing={listing}
          editing={editing}
          branch={branch}
        />
      }
    >
      {isOpen
        ? branch
            .pageEntries(entry.path)
            .map((child) => <TreeBranch key={child.path} entry={child} branch={branch} />)
        : null}
      {isOpen ? branch.pageRest(entry.path) : null}
    </TreeItemRow>
  )
}

/** What sits inside an open branch below its rows: the name input when this is the
 * listing one is being typed into, and what the listing itself has to say. */
function BranchExtras({
  path,
  isOpen,
  listing,
  editing,
  branch,
  emptyLabel,
}: {
  path: string
  isOpen: boolean
  listing: TreeListing
  editing: TreeEditing | null
  branch: BranchModel
  /** Set on the root row only: a bare "the working location" would leave a reader
   * unable to tell which folder is empty. */
  emptyLabel?: string
}) {
  const { t } = useTranslation()
  if (!isOpen) return null
  return (
    <>
      {editing?.parent === path ? (
        <TreeNameInput
          key={`${editing.mode}:${path}:${editing.path ?? ''}:${editing.isDir}`}
          taken={branch.namesOf(path)}
          onSubmit={branch.submitName}
          onSettled={branch.returnCaret}
        />
      ) : null}
      {listing.error ? (
        <Typography
          variant="caption"
          color="error"
          role="alert"
          data-testid={`tree-error-${path}`}
          sx={{ display: 'block', pl: 3 }}
        >
          {listing.error}
        </Typography>
      ) : null}
      {/* The server's own cap: the payload says it dropped entries rather than
          hiding them in silence. */}
      {listing.truncated ? (
        <Typography
          variant="caption"
          data-testid={`tree-truncated-${path}`}
          sx={{ display: 'block', color: 'text.secondary', pl: 3 }}
        >
          {t('editor.tree.truncatedListing')}
        </Typography>
      ) : null}
      {emptyLabel !== undefined && !listing.loading && !listing.entries.length && !editing ? (
        <Typography
          variant="caption"
          data-testid="tree-empty"
          sx={{ display: 'block', color: 'text.secondary', pl: 3 }}
        >
          {t('editor.tree.emptyFolder', { label: emptyLabel })}
        </Typography>
      ) : null}
    </>
  )
}
