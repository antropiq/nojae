import { Suspense, lazy, useEffect, useState } from 'react'
import { useQuery } from '@tanstack/react-query'
import { Box, Stack } from '@mui/material'
import { AppBar } from '../features/shell/AppBar'
import { agentsQuery, configQuery } from '../shared/api/queries'
import { type BarBatchState, type BarChatState } from '../features/shell/bar-state'
import { BatchDialog } from '../features/workbench/batch/BatchDialog'
import { SettingsDialog } from '../features/settings/SettingsDialog/SettingsDialog'
import { AgentsDialog } from '../features/settings/AgentsDialog/AgentsDialog'
import { ConnectorWizardDialog } from '../features/settings/ConnectorWizard/ConnectorWizardDialog'
import { WorkBenchView } from '../features/workbench/WorkBenchView'
import { useBatchStore } from '../store/batch'
import { useChatStore } from '../store/chat'
import { SessionClock } from '../features/workbench/stats/SessionClock'
import { StatBadges } from '../features/workbench/stats/StatBadges'
import { useSessionStore, type ActiveView } from '../store/session'
import { loadWorkspace, useWorkspaceStore } from '../store/workspace'
import { promptHelpersQuery } from '../store/prompt-helpers'
import { useSignInGate } from '../features/shell/use-sign-in'
import { SignInScreen } from '../features/shell/SignInScreen'
import { useTabTitle } from '../shared/hooks/use-tab-title'
import { mintTabSession } from '../shared/api/tab-session'

// Lazy on purpose: Monaco and xterm are heavy and the WorkBench is the app's
// default screen — it must never download them. The Editor's first open pays
// the chunk instead.
const EditorView = lazy(() =>
  import('../features/editor/EditorView').then((m) => ({
    default: m.EditorView,
  })),
)

export function App({
  chat,
  batch,
}: {
  /** The turn's reading. Handed in by a spec; read from the chat slice by the app
   * itself, because "what is this reply doing" is what the bar's badge, the tab
   * title and the chime all answer with. */
  chat?: BarChatState
  /** The lot's two readings. Handed in by a spec; read from the batch slice by
   * the app itself, because "a batch is running" is what the bar, the pill, the
   * tab title and the chime all lock on. */
  batch?: BarBatchState
} = {}) {
  const activeView = useSessionStore((s) => s.activeView)
  // The gate, answered first: while a sign-in is required and not yet given, the
  // whole surface is the login screen and nothing of the app mounts behind it.
  const gate = useSignInGate()
  const setActiveView = useSessionStore((s) => s.setActiveView)
  const lotActive = useBatchStore((s) => s.active)
  const lotStatus = useBatchStore((s) => s.status)
  const lot: BarBatchState = batch ?? { active: lotActive, status: lotStatus }
  // The turn's phase is the chat slice's: reading it here is what lets the bar
  // follow the reply instead of sitting at idle.
  const turnPhase = useChatStore((state) => state.phase)
  const turnState: BarChatState = chat ?? { phase: turnPhase }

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

  // The browser tab is the only thing on screen when the app is not, so it
  // carries what matters there: this tab's folder and the running bit. Started
  // here because this is where the two state halves are mounted, and it reads
  // the folder from the store so a move renames the tab.
  const workspace = useWorkspaceStore((state) => state.workspace)
  useTabTitle({ chat: turnState, batch: lot, workspace })

  // The boot order, and it is an order. The three **installation-scoped** reads go
  // first and need no folder, so a tab whose folder has gone away still gets them.
  // Then the tab's own folder.
  //
  // The catalogue and the agent list are declared once, in `shared/api/queries.ts`,
  // because the bar and the composer read the same cache entry: two spellings of one
  // key would mean whichever fetcher ran first decided what the other finds in the
  // cache.
  //
  // Nothing workspace-scoped is asked from this component: each such read keys
  // itself on the folder and stays `enabled` until `booted` turns true, which is
  // the target's version of the old `await loadWorkspace()` before the hub reads.
  // Issued early, one of those reads would name no folder and answer about the
  // server's own.
  useQuery(configQuery())
  useQuery(agentsQuery())
  // The memory bullets are the install's rows, so they are read here too: the
  // WorkBench is the app's default screen, and its bullet row is filled by this
  // read rather than by a tab switch.
  useQuery(promptHelpersQuery())

  // The tab's session is minted here, beside the other installation-scoped
  // boot reads: it names the caller, so it needs no folder and must answer for a
  // tab whose folder has gone. A Send issued before it lands waits for it.
  // It waits on the gate's answer: a signed-out tab has nothing to mint and no
  // folder to resolve, and the boot reads above would all answer 401 until the
  // sign-in. Once the gate says no sign-in is asked, it runs as it always did.
  useEffect(() => {
    if (gate.required && gate.signedOut) return
    void mintTabSession()
    void loadWorkspace()
  }, [gate.required, gate.signedOut])

  if (gate.signedOut) return <SignInScreen onSignedIn={gate.onSignedIn} />

  return (
    <Stack sx={{ height: '100dvh' }}>
      {/* The meters are the WorkBench's readings and the bar is where they are
          shown, so they are handed in as children: the bar owns the placement,
          the stats own the figures, and neither feature imports the other. They
          are mounted here rather than inside the WorkBench because they describe
          the conversation and must keep advancing while the Editor is on screen. */}
      <AppBar
        activeView={activeView}
        onSelectView={openView}
        chat={turnState}
        batch={lot}
        meters={{ counters: <StatBadges />, clock: <SessionClock /> }}
      />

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

      {/* The lot form is a modal of the app, not of the WorkBench: a tab switch
          never closes it, and no panel owns it. Its state is the batch slice's. */}
      <BatchDialog />

      {/* The Settings dialog is mounted at the shell for the same reason: a tab
          switch must not close it, and the form half-typed in it must survive one.
          Its open flag is the settings slice's. */}
      <SettingsDialog />

      {/* The Agents card is the pencil's dialog, and it is a modal of the app for
          the same reason: it edits rows the composer's dropdown reads, and a tab
          switch must not throw away the agent half-typed in it. Its open flag is
          the agents slice's. */}
      <AgentsDialog />

      {/* The connector wizard is one dialog for both tool panels, mounted at the
          shell for the same reason: a tab switch must not close a walk that is
          half-done, and neither panel owns it. Its state is the wizard slice's. */}
      <ConnectorWizardDialog />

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
