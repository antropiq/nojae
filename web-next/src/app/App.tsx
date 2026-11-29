import { Suspense, lazy, useEffect, useState } from 'react'
import { useQuery } from '@tanstack/react-query'
import { Box, Stack } from '@mui/material'
import { AppBar } from '../features/shell/AppBar'
import { WorkBenchView } from '../features/workbench/WorkBenchView'
import { apiGet } from '../shared/api/client'
import { queryKeys } from '../shared/api/keys'
import { useSessionStore, type ActiveView } from '../store/session'
import { loadWorkspace } from '../store/workspace'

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

  // The boot order, and it is an order. The two **installation-scoped** reads go
  // first and need no folder, so a tab whose folder has gone away still gets them
  // (their schemas arrive with the settings screens; the reads and their order are
  // what belongs here). Then the tab's own folder.
  //
  // Nothing workspace-scoped is asked from this component: each such read keys
  // itself on the folder and stays `enabled` until `booted` turns true, which is
  // the target's version of the old `await loadWorkspace()` before the hub reads.
  // Issued early, one of those reads would name no folder and answer about the
  // server's own.
  useQuery({ queryKey: queryKeys.config(), queryFn: () => apiGet('/api/config') })
  useQuery({
    queryKey: queryKeys.promptHelpers(),
    queryFn: () => apiGet('/api/prompt-helpers'),
  })

  useEffect(() => {
    void loadWorkspace()
  }, [])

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
