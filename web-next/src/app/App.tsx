import { Suspense, lazy, useState } from 'react'
import { Box, Stack } from '@mui/material'
import { AppBar } from '../features/shell/AppBar'
import { WorkBenchView } from '../features/workbench/WorkBenchView'
import { useSessionStore, type ActiveView } from '../store/session'

// Lazy on purpose: Monaco and xterm are heavy and the WorkBench is the app's
// default screen — it must never download them. The Editor's first open pays
// the chunk instead.
const EditorView = lazy(() =>
  import('../features/editor/EditorView').then((m) => ({
    default: m.EditorView,
  })),
)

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
      <AppBar activeView={activeView} onSelectView={openView} />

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
