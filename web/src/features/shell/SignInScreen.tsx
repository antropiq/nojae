// The sign-in screen: the whole visible surface while the tab is refused.
//
// The shell behind it stays mounted — the transcript, the layout and the open
// buffers are untouched by a sign-out — so the screen covers the surface it is
// shown over; the shell it covers is never unmounted by it.
// The session gets exactly one statement here: the connection indicator, the
// same component the bar hosts, in the bar's own right-hand slot — a reserved
// region, so the label changing between states resizes nothing. About the
// session the screen paints nothing else. The form is untouched: its own error
// line concerns the pair just typed — the server answers a wrong pair and a
// locked-out client with the same sentence, so the screen never counts and
// never diagnoses.

import type { FormEvent } from 'react'
import { useState } from 'react'
import { useMutation } from '@tanstack/react-query'
import { Box, Button, Stack, TextField, Typography } from '@mui/material'
import { useTranslation } from '../../shared/i18n'

import { ConnectionIndicator } from './ConnectionIndicator'
import { postLogin } from './use-sign-in'

export function SignInScreen({
  shown,
  onSignedIn,
}: {
  shown: boolean
  onSignedIn: () => void
}) {
  const { t } = useTranslation()
  const [user, setUser] = useState('')
  const [password, setPassword] = useState('')
  const login = useMutation({
    mutationFn: () => postLogin({ user, password }),
    onSuccess: onSignedIn,
  })

  function submit(event: FormEvent) {
    event.preventDefault()
    login.mutate()
  }

  if (!shown) return null

  return (
    <Stack
      data-testid="sign-in-screen"
      sx={{
        position: 'fixed',
        inset: 0,
        zIndex: (theme) => theme.zIndex.modal,
        bgcolor: 'background.default',
        alignItems: 'center',
        justifyContent: 'center',
      }}
    >
      {/* The bar's right-hand slot, mirrored: the reserved region the bar hosts
          the indicator in. The same component, one label set — while the tab is
          refused its label is the screen's only statement about the session. */}
      <Stack
        data-testid="sign-in-slot"
        direction="row"
        sx={{ position: 'absolute', top: 12, right: 16 }}
      >
        <ConnectionIndicator />
      </Stack>
      <Box
        component="form"
        onSubmit={submit}
        sx={{
          display: 'flex',
          flexDirection: 'column',
          gap: 2,
          width: 360,
          p: 3,
          border: '1px solid',
          borderColor: 'divider',
          borderRadius: 1,
        }}
      >
        <Typography variant="h6" component="h1">
          {t('appbar.signIn.title')}
        </Typography>
        <TextField
          label={t('appbar.signIn.user')}
          value={user}
          onChange={(event) => setUser(event.target.value)}
          autoComplete="username"
          autoFocus
          data-testid="sign-in-user"
        />
        <TextField
          label={t('appbar.signIn.password')}
          type="password"
          value={password}
          onChange={(event) => setPassword(event.target.value)}
          autoComplete="current-password"
          data-testid="sign-in-password"
        />
        {/* The one error line: the server's sentence, verbatim, or nothing. The
            row is reserved so a refusal never resizes the form. */}
        <Box data-testid="sign-in-error" sx={{ minHeight: 24 }}>
          {login.isError ? (
            <Typography variant="body2" color="error.main" role="alert">
              {login.error instanceof Error ? login.error.message : String(login.error)}
            </Typography>
          ) : null}
        </Box>
        <Button
          type="submit"
          variant="contained"
          disabled={login.isPending}
          data-testid="sign-in-submit"
        >
          {login.isPending ? t('appbar.signIn.submitPending') : t('appbar.signIn.submit')}
        </Button>
      </Box>
    </Stack>
  )
}
