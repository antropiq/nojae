// The sign-in screen: the whole surface while the gate is unanswered.
//
// No app bar and no panels — the login is the only thing on screen, and a form
// that shares the surface with the app it gates would be two things to look at.
// The refusal is the server's sentence, verbatim, in one reserved error line:
// the server answers a wrong pair and a locked-out client with the same one,
// so this screen never counts and never diagnoses.

import type { FormEvent } from 'react'
import { useState } from 'react'
import { useMutation } from '@tanstack/react-query'
import { Box, Button, Stack, TextField, Typography } from '@mui/material'

import { postLogin } from './use-sign-in'

export function SignInScreen({ onSignedIn }: { onSignedIn: () => void }) {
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

  return (
    <Stack
      data-testid="sign-in-screen"
      sx={{ height: '100dvh', alignItems: 'center', justifyContent: 'center' }}
    >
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
          Sign in
        </Typography>
        <TextField
          label="User"
          value={user}
          onChange={(event) => setUser(event.target.value)}
          autoComplete="username"
          autoFocus
          data-testid="sign-in-user"
        />
        <TextField
          label="Password"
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
          {login.isPending ? 'Signing in…' : 'Sign in'}
        </Button>
      </Box>
    </Stack>
  )
}
