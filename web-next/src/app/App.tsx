import { Suspense, lazy, useState } from 'react'
import { Box, Button, Stack } from '@mui/material'
import { WorkBenchView } from '../features/workbench/WorkBenchView'
import { ThemeToggle } from '../features/shell/ThemeToggle'
import { useSessionStore, type ActiveView } from '../store/session'

// Lazy on purpose: Monaco and xterm are heavy and the WorkBench is the app's
// default screen — it must never download them. The Editor's first open pays
// the chunk instead.
const EditorView = lazy(() =>
  import('../features/editor/EditorView').then((m) => ({
    default: m.EditorView,
  })),
)

function ViewButton({
  view,
  label,
  selected,
  onSelect,
}: {
  view: ActiveView
  label: string
  selected: boolean
  onSelect: (view: ActiveView) => void
}) {
  return (
    <Button
      data-testid={`tab-${view}`}
      role="tab"
      variant={selected ? 'contained' : 'text'}
      aria-selected={selected}
      onClick={() => onSelect(view)}
    >
      {label}
    </Button>
  )
}

export function App() {
  const activeView = useSessionStore((s) => s.activeView)
  const setActiveView = useSessionStore((s) => s.setActiveView)

  // The lazy subtree is mounted only once the Editor has been opened, so the
  // default screen never pays for the chunk. It is never unmounted again: that
  // is what keeps the Editor's open buffers, its tree state and its live
  // terminal session alive across a glance at the WorkBench. Both views stay in
  // the DOM and are hidden with `display`, never by conditional rendering.
  const [editorMounted, setEditorMounted] = useState(activeView === 'editor')

  function openView(view: ActiveView) {
    if (view === 'editor') setEditorMounted(true)
    setActiveView(view)
  }

  return (
    <Stack sx={{ height: '100dvh' }}>
      <Box
        component="header"
        data-testid="appbar"
        sx={{ display: 'flex', alignItems: 'center', gap: 1, px: 1 }}
      >
        <Stack direction="row" spacing={1} role="tablist" aria-label="Screens">
          <ViewButton
            view="workbench"
            label="WorkBench"
            selected={activeView === 'workbench'}
            onSelect={openView}
          />
          <ViewButton
            view="editor"
            label="Editor"
            selected={activeView === 'editor'}
            onSelect={openView}
          />
        </Stack>
        <Box sx={{ ml: 'auto' }}>
          <ThemeToggle />
        </Box>
      </Box>

      <Box
        component="main"
        sx={{
          flex: 1,
          minHeight: 0,
          display: activeView === 'workbench' ? 'block' : 'none',
        }}
      >
        <WorkBenchView />
      </Box>

      {editorMounted && (
        <Box
          sx={{
            flex: 1,
            minHeight: 0,
            display: activeView === 'editor' ? 'block' : 'none',
          }}
        >
          <Suspense fallback={<p>Loading Editor…</p>}>
            <EditorView />
          </Suspense>
        </Box>
      )}
    </Stack>
  )
}
