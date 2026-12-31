// The app's one restart-the-process control: an icon-only power glyph, last in the
// bar's control group.
//
// One press opens the confirmation dialog; the restart itself is the dialog's
// verb. The control takes no lock from a running reply or lot — it is inert only
// while its own write is in flight.
//
// Once the restart is accepted, the tab waits for the restarted process to answer
// its health probe and then refreshes itself: the new process carries this run's
// flags, and the page has to be reloaded onto it.

import { IconButton } from '@mui/material'
import PowerSettingsNewOutlinedIcon from '@mui/icons-material/PowerSettingsNewOutlined'
import { useMutation } from '@tanstack/react-query'
import { useState } from 'react'

import { useTranslation } from '../../shared/i18n'
import { apiSend, fetchOnce, languageHeaders } from '../../shared/api/client'
import { RestartConfirmDialog } from './RestartConfirmDialog'
import { pageReload } from './page-reload'

/** How long the tab waits for the restarted process before refreshing anyway. */
const RESTART_WAIT_MS = 30_000
/** The gap between two health probes while the process replaces itself. */
const RESTART_POLL_MS = 500

/** Refresh the tab once the restarted process answers its health probe again. */
async function reloadWhenServerIsBack(): Promise<void> {
  const deadline = Date.now() + RESTART_WAIT_MS
  for (;;) {
    try {
      const res = await fetchOnce('/api/health', { headers: languageHeaders() })
      if (res.ok) break
    } catch {
      // The new process is not listening yet.
    }
    if (Date.now() >= deadline) break
    await new Promise((resolve) => setTimeout(resolve, RESTART_POLL_MS))
  }
  pageReload.reload()
}

export function RestartButton() {
  const { t } = useTranslation()
  const [open, setOpen] = useState(false)
  const [refusal, setRefusal] = useState<string | null>(null)
  const restart = useMutation({
    mutationFn: () => apiSend('/api/restart', {}),
    onError: (error: Error) => setRefusal(error.message),
    onSuccess: () => {
      void reloadWhenServerIsBack()
    },
  })

  const name = restart.isPending ? t('appbar.restart.busy') : t('appbar.restart.idle')

  return (
    <>
      {/* `loading` is the button's own busy state: the glyph gives its place to a
          busy mark and the control goes inert, without the bar's size ever
          following it. */}
      <IconButton
        data-testid="appbar-restart"
        color="inherit"
        loading={restart.isPending}
        aria-label={name}
        title={name}
        onClick={() => {
          setRefusal(null)
          setOpen(true)
        }}
      >
        <PowerSettingsNewOutlinedIcon />
      </IconButton>
      <RestartConfirmDialog
        open={open}
        pending={restart.isPending}
        refusal={refusal}
        onClose={() => setOpen(false)}
        onConfirm={() => restart.mutate(undefined)}
      />
    </>
  )
}
