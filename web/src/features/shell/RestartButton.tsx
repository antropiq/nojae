// The app's one restart-the-process control: an icon-only power glyph, last in the
// bar's control group.
//
// One press sends one `POST /api/restart` and nothing else. There is no
// confirmation step, and the control takes no lock from a running reply or lot —
// it is inert only while its own write is in flight.
//
// The words that labelled the dialog's button are the accessible name and the
// tooltip here, and a refused restart carries the server's own sentence there,
// verbatim, until the next press clears it. The bar has no message row, and the
// connection indicator beside it owns "what is wrong with this process".

import { IconButton } from '@mui/material'
import PowerSettingsNewOutlinedIcon from '@mui/icons-material/PowerSettingsNewOutlined'
import { useMutation } from '@tanstack/react-query'
import { useState } from 'react'

import { useTranslation } from '../../shared/i18n'
import { apiSend } from '../../shared/api/client'

export function RestartButton() {
  const { t } = useTranslation()
  const [refusal, setRefusal] = useState<string | null>(null)
  const restart = useMutation({
    mutationFn: () => apiSend('/api/restart', {}),
    onError: (error: Error) => setRefusal(error.message),
  })

  // A refusal outranks both names: it is the one thing the control has to say.
  const name =
    refusal ?? (restart.isPending ? t('appbar.restart.busy') : t('appbar.restart.idle'))

  return (
    // `loading` is the button's own busy state: the glyph gives its place to a busy
    // mark and the control goes inert, without the bar's size ever following it.
    <IconButton
      data-testid="appbar-restart"
      color="inherit"
      loading={restart.isPending}
      aria-label={name}
      title={name}
      onClick={() => {
        setRefusal(null)
        restart.mutate(undefined)
      }}
    >
      <PowerSettingsNewOutlinedIcon />
    </IconButton>
  )
}
