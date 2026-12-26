// One row of the workspace tree: the chevron, the file-type mark, the name, and
// the git status badge.
//
// The row is a `@mui/x-tree-view` `TreeItem`. The keyboard model, the roving
// tabindex, the expansion toggle and the ARIA tree semantics come from the library
// and are deliberately not re-implemented here (DESIGN-SYSTEM §7). What this file
// owns is the row's look and the two things the library cannot know: that a folder
// with nothing to expand shows no chevron, and that a row can be part of the batch.
//
// The mark is an SVG from the generated file-icon module, never a font glyph
// (invariant 11); it is drawn by `FileIconMarkView`.

import type { ReactNode } from 'react'
import { Box, Typography } from '@mui/material'
import { TreeItem } from '@mui/x-tree-view/TreeItem'
import ChevronRightOutlinedIcon from '@mui/icons-material/ChevronRightOutlined'
import ExpandMoreOutlinedIcon from '@mui/icons-material/ExpandMoreOutlined'

import { density } from '../../../app/theme/density'
import { tr } from '../../../shared/i18n'
import { humanSize } from '../../../shared/domain/editor-buffers'
import type { FsTreeEntry } from '../../../shared/api/schema/fs'
import { FileIconMarkView } from './FileIconMark'
import { GitRowBadge } from '../git/StatusBadges'
import type { GitMarks } from '../git/git-marks'
import { ROOT } from '../../../store/tree'

/** An empty branch still needs a child for the library to treat the row as
 * expandable — the chevron, `aria-expanded` and the arrow keys all read that.
 * `TreeGroup` renders nothing while the branch is closed, so this placeholder costs
 * a row of zero height and is never on screen. */
const BRANCH_PLACEHOLDER = <li aria-hidden="true" style={{ listStyle: 'none' }} />

export interface TreeItemRowProps {
  entry: FsTreeEntry
  /** This folder's branch is open. */
  expanded: boolean
  /** The rows of this folder's listing, rendered only while it is open. */
  children?: ReactNode
  /** The folder's listing is on its way. */
  loading?: boolean
  /** The row is in the batch. */
  marked?: boolean
  /** Extra rows inside an open branch: the inline name input, a failed listing. */
  extras?: ReactNode
  /** The work tree's git marks, read once by the navigator and indexed — a row
   * never asks for them itself. */
  marks: GitMarks
  /** The row's own click. The tree's `select()` is the one place a gesture becomes
   * a mark or a pane file, so the row only passes the event and the entry on. */
  onRowClick: (event: React.MouseEvent, entry: FsTreeEntry) => void
  /** The row's double-click — the gesture that opens a file. */
  onRowDoubleClick: (event: React.MouseEvent, entry: FsTreeEntry) => void
  onContextMenu: (event: React.MouseEvent, entry: FsTreeEntry) => void
}

/** A folder row is only worth a chevron when its listing says there is something
 * below it — the `children` flag is the listing's own answer, and drawing an arrow
 * from anything else is how a tree ends up promising an empty branch.
 *
 * An **open** branch is the exception, and it is not a loophole: the flag belongs to
 * the listing *above* the row, and it goes stale the moment the user creates the
 * folder's first entry from inside it. Refusing the branch then would hide the rows
 * the user just made — and the inline name input, which is a row of that same
 * group. Once the tree lists a folder, the branch exists whatever the flag above it
 * remembered. */
function hasBranch(entry: FsTreeEntry, isOpen: boolean): boolean {
  return !!entry.dir && (isOpen || entry.children !== false)
}

/** The row's hint: the path for a folder (the root names the workspace itself),
 * the path and the size for a file. */
function rowTitle(entry: FsTreeEntry): string {
  if (entry.path === ROOT) return entry.name || tr('editor.tree.rootName')
  if (entry.dir) return entry.path
  return tr('editor.tree.fileTitle', { path: entry.path, size: humanSize(entry.size) })
}

/** The slots and the styles are module constants, not per-row literals.
 *
 * A listing can hold the 2 000 entries the server caps one folder at, and Emotion
 * keys a generated class on the *identity* of the `sx` object: a literal inside the
 * row builds a new object per row, so every row gets its own stylesheet entry and a
 * screenful of rows costs seconds of class generation. One shared object is one
 * class, and the marked state is the only per-row difference, so it is the only one
 * that needs a second object. */
const ROW_SLOTS = {
  expandIcon: ChevronRightOutlinedIcon,
  collapseIcon: ExpandMoreOutlinedIcon,
  groupTransition: TreeGroup,
}

// Density: the tree is one of the four surfaces DESIGN-SYSTEM §2 says is denser
// than Material's default, and the row height comes from the theme's density token
// rather than from a number invented here.
const ROW_CONTENT_SX = {
  minHeight: density.rowHeight,
  height: density.rowHeight,
  py: 0,
  gap: 0.5,
}

// A marked row is a row of the batch. The pane's file carries the library's own
// selected tint; the two are never on screen at once, because the batch and the
// pane's file are separate fields.
const MARKED_ROW_CONTENT_SX = { ...ROW_CONTENT_SX, bgcolor: 'action.selected' }

const ROW_SX = { '& > div': ROW_CONTENT_SX }
const MARKED_ROW_SX = { '& > div': MARKED_ROW_CONTENT_SX }

/** The row's own line, addressed by the path it names.
 *
 * The `tree-row-*` element is the `role="treeitem"` and it *contains* the branch's
 * rows, so its box is the whole subtree and a pointer gesture on it lands on a child.
 * The line is what a user aims at, so it is addressable on its own. */
function rowSlotProps(suffix: string) {
  return { content: { 'data-testid': `tree-row-line-${suffix}` } }
}

const ROW_LABEL_SX = { display: 'flex', alignItems: 'center', gap: 0.5, minWidth: 0 }
const ROW_NAME_SX = { fontFamily: 'JetBrains Mono, monospace', fontSize: '0.8rem' }
const ROW_LOADING_SX = { ml: 'auto', fontSize: '0.7rem' }

export function TreeItemRow({
  entry,
  expanded,
  children,
  loading = false,
  marked = false,
  extras,
  marks,
  onRowClick,
  onRowDoubleClick,
  onContextMenu,
}: TreeItemRowProps) {
  const suffix = entry.path === ROOT ? 'root' : entry.path
  const branch = hasBranch(entry, expanded)
  // A closed branch passes the placeholder rather than its rows: the chevron has to
  // be there before the listing is, and the rows are not built until it opens.
  const group = branch
    ? expanded && (children || extras)
      ? [
          children,
          // The extras (the inline name input, a failed listing's line) are not tree
          // rows, but they sit inside the branch's `role="group"` list — so they go
          // in one `li` to keep the list's content legal. That `li` is also inside
          // this row's own element, so a click on it would reach the row's handler
          // and toggle the branch the user is typing in.
          extras ? (
            <li
              key="extras"
              style={{ listStyle: 'none' }}
              onClick={(event) => event.stopPropagation()}
            >
              {extras}
            </li>
          ) : null,
        ]
      : BRANCH_PLACEHOLDER
    : undefined

  return (
    <TreeItem
      // The path *is* the row's identity: the tree keeps no other index, and the
      // server normalises paths, so two rows of one listing can never collide.
      itemId={entry.path}
      // The label is the row's accessible name *and* its content: the mark, the
      // name and the badge. It is a node rather than a string because the name
      // ellipsises and the badge must never be squeezed away by it.
      label={
        <TreeRowContent
          entry={entry}
          expanded={expanded}
          loading={loading}
          suffix={suffix}
          marks={marks}
        />
      }
      data-path={entry.path}
      data-dir={entry.dir ? 'true' : 'false'}
      data-marked={marked ? '' : undefined}
      data-testid={`tree-row-${suffix}`}
      title={rowTitle(entry)}
      // A nested row is inside its parent's `<li>`, so a gesture on one would
      // otherwise reach every row above it. The row that was hit owns it.
      onClick={(event) => {
        event.stopPropagation()
        onRowClick(event, entry)
      }}
      onDoubleClick={(event) => {
        event.stopPropagation()
        onRowDoubleClick(event, entry)
      }}
      onContextMenu={(event) => {
        event.stopPropagation()
        onContextMenu(event, entry)
      }}
      slots={ROW_SLOTS}
      slotProps={rowSlotProps(suffix)}
      sx={marked ? MARKED_ROW_SX : ROW_SX}
    >
      {group}
    </TreeItem>
  )
}

function TreeRowContent({
  entry,
  expanded,
  loading,
  suffix,
  marks,
}: {
  entry: FsTreeEntry
  expanded: boolean
  loading: boolean
  suffix: string
  marks: GitMarks
}) {
  return (
    <Box sx={ROW_LABEL_SX}>
      <FileIconMarkView
        name={entry.name}
        dir={!!entry.dir}
        open={!!entry.dir && expanded}
        testid={`tree-icon-${suffix}`}
      />
      <Typography variant="body2" noWrap sx={ROW_NAME_SX}>
        {entry.name}
      </Typography>
      {/* The git status marker: after the name, never shrunk, so a long ellipsised
          label cannot hide it. */}
      <GitRowBadge path={entry.path} dir={!!entry.dir} marks={marks} suffix={suffix} />
      {loading ? (
        <Box component="span" aria-hidden="true" sx={ROW_LOADING_SX}>
          …
        </Box>
      ) : null}
    </Box>
  )
}

/** The children of an open branch.
 *
 * No animation: this is a dense file tree, and a Collapse that re-measures a
 * 2 000-row listing on every click is a cost the tree does not pay for an effect it
 * does not want. `role="group"` is what the ARIA tree pattern asks for. */
function TreeGroup({ children, in: isOpen }: { children?: ReactNode; in?: boolean }) {
  if (!isOpen) return null
  return (
    <ul role="group" style={{ margin: 0, padding: 0, listStyle: 'none' }}>
      {children}
    </ul>
  )
}
