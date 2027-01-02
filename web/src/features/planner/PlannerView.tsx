// The Planner tab's shell: the planning tree on the left, the preview of the
// selected node on the right, and the draggable bar between them.
//
// It owns no state: the reading is the server's, the selection is the planner
// slice's, and the dragged width is the session store's. Staying mounted — hidden
// with `display`, never by conditional rendering — is what keeps what is on screen
// across a glance at another tab.

import { useEffect, useRef } from 'react'
import { Box, Typography } from '@mui/material'
import { useQuery, useQueryClient } from '@tanstack/react-query'

import { plannerTreeQuery } from '../../shared/api/planner'
import { queryKeys } from '../../shared/api/keys'
import { useSplitter } from '../../shared/hooks/use-splitter'
import { useTranslation } from '../../shared/i18n'
import { usePlannerStore } from '../../store/planner'
import { useSessionStore } from '../../store/session'
import { useWorkspaceStore } from '../../store/workspace'
import { PlannerPreview } from './PlannerPreview'
import { PlannerToolbar } from './PlannerToolbar'
import { PlannerTree } from './PlannerTree'

/** The floors of the two zones: neither may be crushed to nothing. */
const TREE_MIN_WIDTH = 180
const PREVIEW_MIN_WIDTH = 320

export function PlannerView() {
  const { t } = useTranslation()
  const shellRef = useRef<HTMLDivElement>(null)
  const treeRef = useRef<HTMLDivElement>(null)
  const selected = usePlannerStore((state) => state.selected)
  const rootSelected = usePlannerStore((state) => state.rootSelected)
  const activeView = useSessionStore((state) => state.activeView)
  const folder = useWorkspaceStore((state) => state.workspace)
  const booted = useWorkspaceStore((state) => state.booted)
  const queryClient = useQueryClient()

  // The tree's own key: the shell needs only to know whether this workspace holds a
  // specification, and the answer is the cached one — no second request goes out.
  const read = useQuery({ ...plannerTreeQuery(folder), enabled: booted })
  const nothingToRead = !read.error && read.data?.specifications.length === 0

  // Coming back to the tab is the moment the tree is read again. Nothing is polled and
  // nothing else writes the store, so entering the screen is also the moment a
  // finished run's rows appear. The first open is left to the tree's own read.
  const entered = useRef(activeView)
  useEffect(() => {
    const wasOnTab = entered.current === 'planner'
    entered.current = activeView
    // The first open reads through the tree's own query; only a *return* re-asks.
    if (wasOnTab || activeView !== 'planner' || !folder) return
    void queryClient.invalidateQueries({ queryKey: queryKeys.plannerTree(folder) })
    // The head paints the chosen node's own read, so a return re-asks for it too:
    // otherwise the tree's marker and the head of the same row disagree after a
    // run finished away.
    if (selected) {
      void queryClient.invalidateQueries({
        queryKey: queryKeys.plannerNode(folder, selected.kind, selected.id),
      })
    }
  }, [activeView, folder, queryClient, selected])

  // The tree is the pane *before* a vertical bar, so it is the one the drag sizes,
  // and it never takes more than half the shell: the preview keeps a readable width.
  const tree = useSplitter({
    shellRef,
    resizedRef: treeRef,
    sizeKey: 'plannerTree',
    orientation: 'vertical',
    minResized: TREE_MIN_WIDTH,
    minOther: PREVIEW_MIN_WIDTH,
    maxRatio: 0.5,
    ariaLabel: t('planner.treeSplitter'),
  })

  return (
    <Box
      component="section"
      data-testid="planner-view"
      role="tabpanel"
      aria-label={t('appbar.tabs.planner')}
      sx={{ display: 'flex', flexDirection: 'column', height: '100%', minHeight: 0 }}
    >
      <Box
        ref={shellRef}
        data-testid="planner-row"
        style={tree.shellStyle}
        sx={{ display: 'flex', flexDirection: 'row', flex: '1 1 auto', minHeight: 0 }}
      >
        {/* Nothing was dragged yet: the row's own base is the promised 1/5, which
            double-click and `Home` put back. */}
        <Box
          ref={treeRef}
          data-testid="planner-tree-pane"
          sx={{
            display: 'flex',
            flexDirection: 'column',
            minHeight: 0,
            minWidth: 0,
            ...(tree.sizedPaneStyle ?? { flex: '0 0 20%' }),
          }}
        >
          {/* The band above the rows never scrolls away with them. */}
          <PlannerToolbar />
          <Box
            data-testid="planner-tree-rows"
            sx={{ flex: '1 1 auto', minHeight: 0, overflow: 'auto' }}
          >
            {/* The tree reads the folder itself and keeps its expansion and its chosen
                row in the planner store, so the pane owns nothing. */}
            <PlannerTree />
          </Box>
        </Box>

        <Box
          data-testid="planner-split-bar"
          sx={{
            flex: '0 0 4px',
            bgcolor: 'divider',
            '&:hover': { bgcolor: 'action.focus' },
          }}
          {...tree.handleProps}
        />

        <Box
          data-testid="planner-preview-pane"
          sx={{
            minHeight: 0,
            minWidth: 0,
            // The panel owns the scroll: this pane only hands it its area.
            overflow: 'hidden',
            ...(tree.otherPaneStyle ?? { flex: '1 1 auto' }),
          }}
        >
          {/* The root is chosen or a node is: either has its own answer, and until
              then the pane says what it is waiting for. */}
          {selected || rootSelected ? (
            <PlannerPreview />
          ) : nothingToRead ? (
            // A workspace nobody has planned in answers "nothing yet" — a sentence the
            // refusal never borrows, because the two are different answers.
            <Typography
              component="p"
              data-testid="planner-preview-empty"
              color="text.secondary"
              sx={{ p: 2 }}
            >
              {t('planner.preview.empty')}
            </Typography>
          ) : (
            <Typography component="p" sx={{ p: 2 }}>
              {t('planner.previewPlaceholder')}
            </Typography>
          )}
        </Box>
      </Box>
    </Box>
  )
}
