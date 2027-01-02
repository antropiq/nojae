// The Planner's left column: the workspace, its specifications, each one's map and
// that lot's tasks.
//
// The rows come from `planner-tree-rows` — one flat list in the order the read
// answered — and the tree view draws them with its own tree semantics, roving focus
// and keyboard model, which are not re-implemented here.
//
// Expansion and the chosen row live in the planner store, not in this component:
// the pane is hidden with `display` when the tab is switched away, so what the user
// left open and what the preview is about have to outlive the render.
//
// The caret and the selection are one answer here — this tree has no batch and no
// second pointer gesture, so the row the caret lands on *is* the row the preview is
// about, for the keyboard as much as for the mouse.

import { useCallback, useMemo } from 'react'
import type { ReactNode, SyntheticEvent } from 'react'
import { Box, Tooltip, Typography } from '@mui/material'
import ChevronRightOutlinedIcon from '@mui/icons-material/ChevronRightOutlined'
import ExpandMoreOutlinedIcon from '@mui/icons-material/ExpandMoreOutlined'
import { useQuery } from '@tanstack/react-query'
import { SimpleTreeView } from '@mui/x-tree-view/SimpleTreeView'
import { TreeItem } from '@mui/x-tree-view/TreeItem'

import { plannerTreeQuery } from '../../shared/api/planner'
import { workspaceLabel } from '../../shared/domain/workspace-label'
import { useTranslation } from '../../shared/i18n'
import { useWorkspaceStore } from '../../store/workspace'
import { PLANNER_ROOT, usePlannerStore, type PlannerSelection } from '../../store/planner'
import { markerLabelKey, plannerTreeRows, type PlannerRow } from './planner-tree-rows'

/** A closed branch still needs a child for the library to treat the row as
 * expandable — the chevron and `aria-expanded` read it. Nothing is drawn for it. */
const BRANCH_PLACEHOLDER = <li aria-hidden="true" style={{ listStyle: 'none' }} />

/** The rows below an open branch: `role="group"` is what the ARIA tree pattern asks
 * for, and no transition — a planning tree is dense, and a collapsing group
 * re-measures its rows on every gesture. The slot is a module constant so every row
 * shares one generated class rather than building its own. */
function PlannerGroup({ children }: { children?: ReactNode }) {
  return (
    <ul role="group" style={{ margin: 0, padding: 0, listStyle: 'none' }}>
      {children}
    </ul>
  )
}

const ROW_SLOTS = {
  expandIcon: ChevronRightOutlinedIcon,
  collapseIcon: ExpandMoreOutlinedIcon,
  groupTransition: PlannerGroup,
}

/** The two slots a row reserves whatever it holds: the run position, and the marker.
 * Both keep their width, so a state change or a longer title never reflows the tree. */
const POSITION_SLOT = { flex: '0 0 2rem', color: 'text.secondary' }
const MARKER_SLOT = {
  flex: '0 0 6.5rem',
  color: 'text.secondary',
  overflow: 'hidden',
  textOverflow: 'ellipsis',
  whiteSpace: 'nowrap',
}
const TREE_SX = { m: 0, p: 0 }
const ROW_LABEL = { display: 'flex', alignItems: 'center', gap: 0.5, minWidth: 0 }
/** An `archived` specification is drawn like any other row, only muted. */
const ROW_LABEL_MUTED = { ...ROW_LABEL, color: 'text.secondary' }
const ROW_TITLE = { flex: '1 1 auto', minWidth: 0 }

export function PlannerTree() {
  const { t } = useTranslation()
  const folder = useWorkspaceStore((state) => state.workspace)
  const booted = useWorkspaceStore((state) => state.booted)

  // Nothing is asked before the tab knows its folder: a workspace-scoped read issued
  // early would answer about the server's own rather than about this one.
  const tree = useQuery({ ...plannerTreeQuery(folder), enabled: booted })

  const rows = useMemo(() => plannerTreeRows(tree.data), [tree.data])

  // The two indexes a row needs and the tree cannot: what sits below it, and which
  // row a node is. The workspace is the one row with nothing above it, so it is left
  // out of the grouping — grouping it under its own id would nest it inside itself.
  const childrenOf = useMemo(() => {
    const grouped = new Map<string, PlannerRow[]>()
    for (const row of rows) {
      if (row.parent === null) continue
      const siblings = grouped.get(row.parent)
      if (siblings) siblings.push(row)
      else grouped.set(row.parent, [row])
    }
    return grouped
  }, [rows])

  const rowFor = useMemo(() => new Map(rows.map((row) => [row.id, row])), [rows])

  const expanded = usePlannerStore((state) => state.expanded)
  // The opened set is handed over as one array per change, not a fresh one per render.
  const expandedItems = useMemo(() => Object.keys(expanded), [expanded])
  const selected = usePlannerStore((state) => state.selected)
  const rootSelected = usePlannerStore((state) => state.rootSelected)
  const select = usePlannerStore((state) => state.select)
  const selectRoot = usePlannerStore((state) => state.selectRoot)
  const setExpandedRows = usePlannerStore((state) => state.setExpandedRows)

  const choose = useCallback(
    (rowId: string) => {
      const row = rowFor.get(rowId)
      if (!row) return
      if (row.node) select(row.node)
      else selectRoot()
    },
    [rowFor, select, selectRoot],
  )

  const onItemFocus = useCallback(
    (_event: SyntheticEvent | null, itemId: string) => choose(itemId),
    [choose],
  )

  // Only a row that *became* chosen is written: the tree is single-select, so the
  // half of a gesture that deselects is already answered by the row taking its place.
  const onItemSelectionToggle = useCallback(
    (_event: SyntheticEvent | null, itemId: string, isSelected: boolean) => {
      if (isSelected) choose(itemId)
    },
    [choose],
  )

  const onExpandedItemsChange = useCallback(
    (_event: SyntheticEvent | null, itemIds: string[]) => setExpandedRows(itemIds),
    [setExpandedRows],
  )

  const [root] = rows

  // The three answers are three different things. Only the **first** read holds the
  // pane: a re-read keeps the rows already on screen, which is what makes switching
  // tabs away and back never blank the screen.
  if (tree.isPending) {
    return (
      <Box role="status" data-testid="planner-tree-loading" sx={{ p: 1, height: '100%' }}>
        <Typography variant="body2" color="text.secondary">
          {t('planner.tree.loading')}
        </Typography>
      </Box>
    )
  }

  if (tree.error) {
    // The store's own sentence, verbatim — never the empty workspace's line, which
    // would answer a failure with "there is nothing here".
    return (
      <Box role="alert" data-testid="planner-tree-refused" sx={{ p: 1 }}>
        <Typography variant="body2">{tree.error.message}</Typography>
      </Box>
    )
  }

  return (
    <SimpleTreeView
      aria-label={t('planner.tree.ariaLabel')}
      data-testid="planner-tree"
      expandedItems={expandedItems}
      onExpandedItemsChange={onExpandedItemsChange}
      // The chosen row's own id, which is what the tree tints.
      selectedItems={selectedRowId(rows, selected, rootSelected)}
      onItemSelectionToggle={onItemSelectionToggle}
      onItemFocus={onItemFocus}
      sx={TREE_SX}
    >
      {root ? (
        <PlannerRowItem
          row={root}
          title={workspaceLabel(folder)}
          tooltip={folder}
          childrenOf={childrenOf}
        />
      ) : null}
    </SimpleTreeView>
  )
}

/** The row the tree should tint: the chosen node's own row, or the root's. */
function selectedRowId(
  rows: readonly PlannerRow[],
  selected: PlannerSelection | null,
  rootSelected: boolean,
): string | null {
  if (rootSelected) return PLANNER_ROOT
  if (!selected) return null
  for (const row of rows) {
    if (row.node?.kind === selected.kind && row.node.id === selected.id) return row.id
  }
  return null
}

interface PlannerRowItemProps {
  row: PlannerRow
  /** What sits below this row, in the read's order. */
  childrenOf: ReadonlyMap<string, readonly PlannerRow[]>
  /** The workspace root's name; no other row's comes from the payload. */
  title?: string
  /** The root's tooltip: the folder's absolute path, which no row's title says. */
  tooltip?: string
}

function PlannerRowItem({ row, childrenOf, title, tooltip }: PlannerRowItemProps) {
  const { t } = useTranslation()
  const open = usePlannerStore((state) => !!state.expanded[row.id])
  const children = childrenOf.get(row.id) ?? []
  // Two rows are named by the pane rather than by the payload: the workspace by its
  // folder, and a drafting thread by the catalogue's word for it.
  const label =
    row.kind === 'workspace'
      ? (title ?? '')
      : row.kind === 'conversation'
        ? t('planner.kinds.conversation')
        : row.title

  return (
    <TreeItem
      itemId={row.id}
      label={<RowContent row={row} label={label} />}
      data-testid={`planner-row-${row.id === PLANNER_ROOT ? 'root' : row.id}`}
      title={tooltip}
      slots={ROW_SLOTS}
    >
      {row.branch
        ? open && children.length
          ? childRows(children, childrenOf)
          : BRANCH_PLACEHOLDER
        : null}
    </TreeItem>
  )
}

/** The rows below one, in the read's own order — the shape, not a re-sorting. */
function childRows(
  rows: readonly PlannerRow[],
  childrenOf: ReadonlyMap<string, readonly PlannerRow[]>,
) {
  return rows.map((child) => <PlannerRowItem key={child.id} row={child} childrenOf={childrenOf} />)
}

/** One row's line: the run position, the title on one truncated line, and the status
 * or state marker in the slot it always occupies. */
function RowContent({ row, label }: { row: PlannerRow; label: string }) {
  const { t } = useTranslation()
  // The marker's word is the one the preview head shows; a word the vocabulary has
  // never carried is shown as itself rather than as a missing key.
  const markerKey = row.marker === null ? null : markerLabelKey(row.marker)
  const marker = markerKey === null ? (row.marker ?? '') : t(markerKey)

  return (
    <Box sx={row.muted ? ROW_LABEL_MUTED : ROW_LABEL}>
      <Box component="span" data-testid={`planner-row-position-${row.id}`} sx={POSITION_SLOT}>
        {row.position ?? ''}
      </Box>
      <Typography variant="body2" noWrap sx={ROW_TITLE}>
        {label}
      </Typography>
      <Tooltip title={marker}>
        <Box component="span" data-testid={`planner-row-marker-${row.id}`} sx={MARKER_SLOT}>
          {marker}
        </Box>
      </Tooltip>
    </Box>
  )
}
