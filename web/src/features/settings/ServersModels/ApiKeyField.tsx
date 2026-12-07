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

import { tr } from '../../../shared/i18n'

export interface ApiKeyFieldProps {
  value: string
  onChange: (value: string) => void
  placeholder?: string
}

export function ApiKeyField({ value, onChange, placeholder }: ApiKeyFieldProps) {
  // Whether the secret is readable is view state: it never leaves this component and
  // is never sent anywhere.
  const [visible, setVisible] = useState(false)
  const shown = placeholder ?? tr('settings.servers.detail.apiKeyPlaceholder')

  return (
    <TextField
      data-testid="server-api-key"
      size="small"
      fullWidth
      value={value}
      type={visible ? 'text' : 'password'}
      placeholder={shown}
      autoComplete="off"
      spellCheck={false}
      slotProps={{
        input: {
          'aria-label': tr('settings.servers.detail.apiKey'),
          endAdornment: (
            <InputAdornment position="end">
              <IconButton
                data-testid="api-key-toggle"
                size="small"
                aria-label={
                  visible
                    ? tr('settings.servers.detail.hideApiKey')
                    : tr('settings.servers.detail.showApiKey')
                }
                aria-pressed={visible}
                title={
                  visible
                    ? tr('settings.servers.detail.hideApiKey')
                    : tr('settings.servers.detail.showApiKey')
                }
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
