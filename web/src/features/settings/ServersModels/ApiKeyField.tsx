// The API key field: a password input with the show/hide control.
//
// The form holds the key the read answered, so the field is never blanked to hide a
// secret from the user who owns it — and `servers/save` writes every column, which
// means clearing this one is how a key is removed. The placeholder is the sentence
// for a server that needs no credential at all.
//
// The key travels only to the two routes that dial the endpoint: the write that
// stores it, and *Fetch models*, which uses it as the bearer token of the listing.

import { useState } from 'react'
import { IconButton, InputAdornment, TextField } from '@mui/material'
import VisibilityOffOutlinedIcon from '@mui/icons-material/VisibilityOffOutlined'
import VisibilityOutlinedIcon from '@mui/icons-material/VisibilityOutlined'

export interface ApiKeyFieldProps {
  value: string
  onChange: (value: string) => void
  placeholder?: string
}

export function ApiKeyField({ value, onChange, placeholder = 'not-needed' }: ApiKeyFieldProps) {
  // Whether the secret is readable is view state: it never leaves this component and
  // is never sent anywhere.
  const [visible, setVisible] = useState(false)

  return (
    <TextField
      data-testid="server-api-key"
      size="small"
      fullWidth
      value={value}
      type={visible ? 'text' : 'password'}
      placeholder={placeholder}
      autoComplete="off"
      spellCheck={false}
      slotProps={{
        input: {
          'aria-label': 'API key',
          endAdornment: (
            <InputAdornment position="end">
              <IconButton
                data-testid="api-key-toggle"
                size="small"
                aria-label={visible ? 'Hide API key' : 'Show API key'}
                aria-pressed={visible}
                title={visible ? 'Hide API key' : 'Show API key'}
                onClick={() => setVisible(!visible)}
                edge="end"
              >
                {visible ? (
                  <VisibilityOffOutlinedIcon fontSize="small" />
                ) : (
                  <VisibilityOutlinedIcon fontSize="small" />
                )}
              </IconButton>
            </InputAdornment>
          ),
        },
      }}
      onChange={(event) => onChange(event.target.value)}
    />
  )
}
