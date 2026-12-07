// The Editor tab's shell: the file tree on the left, the code pane in the centre,
// and the terminal strip under the pane — sized by the two splitters between them.
//
// Each region owns its own state in a store, so this component only lays them out —
// and the whole view staying mounted (`display: none`, never conditional rendering) is
// what preserves the open files, the tree's opened branches and the terminal session
// across a glance at the WorkBench tab.
//
// The terminal's fold is held here and persisted through the session store, because
// folding changes how much of this shell's height the terminal's row gets: only the
// owner of the layout can answer to it. It is a **flag, not a size** — the dragged
// terminal height stays in the store untouched, so unfolding comes back at exactly
// the height it was left at. The resizer bar goes with the body: a bar for a pane
// that is not there would drag nothing.
//
// The status bar is the row below all of this: chrome the shell gives its own height
// to, and which the panes above absorb.

import { useCallback, useRef, useState } from 'react'
import { Box } from '@mui/material'

import { useSplitter } from '../../shared/hooks/use-splitter'
import { useTranslation } from '../../shared/i18n'
import { useSessionStore } from '../../store/session'
import { useWorkspaceStore } from '../../store/workspace'
import { useSearchStore } from '../../store/search'
import { EditorArea } from './buffers/EditorArea'
import { DiagnosticsStrip } from './diagnostics/DiagnosticsStrip'
import { NoticeStack } from './notices/NoticeStack'
import { SearchDialog } from './search/SearchDialog'
import { EditorTerminal } from './terminal/EditorTerminal'
import { TREE_MIN_WIDTH, WorkspaceNavigator } from './tree/WorkspaceNavigator'
import { workspaceLabel } from '../../shared/domain/workspace-label'
import type { CommandTarget } from '../../store/tree'

/** The terminal's floor: two lines plus the pane's head strip. The code pane above
 * it keeps 200 px. */
const TERMINAL_MIN_HEIGHT = 96
const CODE_PANE_MIN_HEIGHT = 200

/** The row's height when nothing was ever dragged — the shell's own default, which
 * a double-click on the bar puts back. */
const TERMINAL_DEFAULT_HEIGHT = 220

/** The tree column's width when nothing was ever dragged, for the same reason: the
 * splitter has no size to hand out until a user moves one, and a row whose two panes
 * carry no `flex` at all is content-sized — which leaves the code pane a few pixels
 * wide and Monaco a surface nothing can be clicked in. */
const TREE_DEFAULT_WIDTH = 280

export function EditorView() {
  const { t } = useTranslation()
  const shellRef = useRef<HTMLDivElement>(null)
  const navRef = useRef<HTMLDivElement>(null)
  const terminalRef = useRef<HTMLDivElement>(null)

  const collapsed = useSessionStore((state) => state.terminalCollapsed)

  // The search popup's visibility is this layout's view state: the tree's menu item and
  // its header button both raise it, and the dialog is mounted once beside them rather
  // than by each affordance. Everything the dialog shows is the search store's.
  const [searchOpen, setSearchOpen] = useState(false)
  const openFor = useSearchStore((state) => state.openFor)

  // The scope comes from the row the gesture was made on, and the store declines when
  // there is no row to search — the same answer every other tree command gives.
  const openSearch = useCallback(
    (target: CommandTarget) => {
      if (!openFor(target, () => workspaceLabel(useWorkspaceStore.getState().workspace))) return
      setSearchOpen(true)
    },
    [openFor],
  )

  // The sidebar: the pane *before* the bar grows to the right, never past half the
  // shell, so the code pane always keeps a usable width.
  const sidebar = useSplitter({
    shellRef,
    resizedRef: navRef,
    sizeKey: 'editorSidebar',
    orientation: 'vertical',
    minResized: TREE_MIN_WIDTH,
    minOther: 240,
    maxRatio: 0.5,
    ariaLabel: t('editor.treeSplitter'),
  })

  // The terminal: the pane *after* the bar grows upwards, measured against the
  // shell's own height — which is why the bar and the pane are the shell's children
  // rather than the code column's.
  const terminal = useSplitter({
    shellRef,
    resizedRef: terminalRef,
    sizeKey: 'editorTerminal',
    orientation: 'horizontal',
    minResized: TERMINAL_MIN_HEIGHT,
    minOther: CODE_PANE_MIN_HEIGHT,
    ariaLabel: t('editor.terminalSplitter'),
  })

  return (
    <Box
      ref={shellRef}
      component="section"
      data-testid="editor-view"
      role="tabpanel"
      aria-label={t('editor.ariaLabel')}
      sx={{ display: 'flex', flexDirection: 'column', height: '100%', minHeight: 0 }}
    >
      <Box
        data-testid="editor-code-row"
        sx={{ display: 'flex', flexDirection: 'row', flex: '1 1 auto', minHeight: 0 }}
      >
        <Box ref={navRef} sx={sidebar.sizedPaneStyle ?? { flex: `0 0 ${TREE_DEFAULT_WIDTH}px` }}>
          <WorkspaceNavigator onSearch={openSearch} />
        </Box>

        <Box
          component="div"
          data-testid="editor-sidebar-resizer"
          sx={{
            flex: '0 0 4px',
            bgcolor: 'divider',
            '&:hover': { bgcolor: 'action.focus' },
          }}
          {...sidebar.handleProps}
        />

        <Box
          sx={{ ...(sidebar.otherPaneStyle ?? { flex: '1 1 auto' }), minWidth: 0 }}
          data-testid="editor-area-slot"
        >
          <EditorArea />
        </Box>
      </Box>

      {/* The bar belongs to the body: folding takes both out of the flow, so the
          terminal's row is sized by its head strip alone and the code pane's `1 1
          auto` takes the room. */}
      {!collapsed ? (
        <Box
          component="div"
          data-testid="editor-terminal-resizer"
          sx={{
            flex: '0 0 4px',
            bgcolor: 'divider',
            '&:hover': { bgcolor: 'action.focus' },
          }}
          {...terminal.handleProps}
        />
      ) : null}

      <Box
        ref={terminalRef}
        data-testid="editor-terminal-slot"
        sx={{
          minHeight: 0,
          // A flex column, like every other row of this shell. A block slot content-
          // sizes its pane, and the xterm grid inside is taller than the row the
          // splitter asked for: that overflow is what made the whole window
          // scrollable and slid the AppBar off the top. As a column the pane fills
          // the row and the grid shrinks into it.
          display: 'flex',
          flexDirection: 'column',
          // Folded, the row takes its own height from the head strip: the dragged
          // basis goes with the fold and comes back with it. Unfolded with nothing
          // ever dragged, the shell's own default is what the bar resets to.
          ...(collapsed
            ? { flex: '0 0 auto' }
            : (terminal.sizedPaneStyle ?? { flex: `0 0 ${TERMINAL_DEFAULT_HEIGHT}px` })),
        }}
      >
        <EditorTerminal />
      </Box>

      {/* Chrome, not a pane: the last row of the shell, full width, under the tree as
          well as under the code pane and the terminal. The shell's column gives it the
          height it asks for and nothing else — the panes above absorb it. */}
      <DiagnosticsStrip />

      {/* The search popup, raised by the tree's menu item and its header button. Its
          answer outlives it: closing the popup is not a search. */}
      <SearchDialog open={searchOpen} onClose={() => setSearchOpen(false)} />

      {/* The write-feedback stack, fixed at the bottom-centre of the app and gated on this
          view by the component itself. */}
      <NoticeStack />
    </Box>
  )
}
