// The Editor tab's shell: the file tree on the left and the code pane in the centre,
// sized by the splitter between them.
//
// Each region owns its own state in a store, so this component only lays them out —
// and the whole view staying mounted (`display: none`, never conditional rendering) is
// what preserves the open files, the tree's opened branches and, from FE-37, the
// terminal session across a glance at the WorkBench tab.
//
// The terminal strip and the status bar are the two rows below the pane and are not
// here yet; the grid leaves their rows to them.

import { useRef } from 'react'
import { Box } from '@mui/material'

import { useSplitter } from '../../shared/hooks/use-splitter'
import { EditorArea } from './buffers/EditorArea'
import { TREE_MIN_WIDTH, WorkspaceNavigator } from './tree/WorkspaceNavigator'

export function EditorView() {
  const shellRef = useRef<HTMLDivElement>(null)
  const navRef = useRef<HTMLDivElement>(null)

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
    ariaLabel: 'Resize the file tree (drag, arrow keys, double-click to reset)',
  })

  return (
    <Box
      ref={shellRef}
      component="section"
      data-testid="editor-view"
      role="tabpanel"
      aria-label="Editor"
      sx={{ display: 'flex', flexDirection: 'row', height: '100%', minHeight: 0 }}
    >
      <Box ref={navRef} sx={sidebar.sizedPaneStyle}>
        <WorkspaceNavigator />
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

      <Box sx={{ ...sidebar.otherPaneStyle, minWidth: 0 }} data-testid="editor-area-slot">
        <EditorArea />
      </Box>
    </Box>
  )
}
