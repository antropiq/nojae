// Which Enter sends, and how the composer says so.
//
// The toggle is a preference of **this browser**, so its accessible names and its
// glyph carry the state it controls, and neither may borrow the phrase the Send
// button is found by ("Send message"): one phrase names one control, or a reader
// and a query cannot tell the three verbs of the row apart.
//
// It is live whatever the app is doing — flipping it cannot touch a reply already
// in flight, and a textarea disabled for a running lot is no reason to hide a
// keyboard preference.

import { IconButton } from '@mui/material'
import KeyboardReturnOutlinedIcon from '@mui/icons-material/KeyboardReturnOutlined'
import WrapTextOutlinedIcon from '@mui/icons-material/WrapTextOutlined'

export interface EnterToggleProps {
  enterSends: boolean
  onToggle: () => void
}

export function EnterToggle({ enterSends, onToggle }: EnterToggleProps) {
  return (
    <IconButton
      data-testid="composer-enter-toggle"
      size="small"
      // Pressed = the inverted setting, which is the one the user chose.
      aria-pressed={!enterSends}
      aria-label={enterSends ? 'Enter sends the message' : 'Enter starts a new line'}
      title={
        enterSends
          ? 'Enter sends, Shift+Enter for a new line — click to make Enter write a new line'
          : 'Enter writes a new line, Shift+Enter sends — click to make Enter send'
      }
      onClick={onToggle}
    >
      {/* One glyph per state: the Enter arrow alone while that key sends, the same
          arrow over the line it starts once it does not. */}
      {enterSends ? (
        <KeyboardReturnOutlinedIcon fontSize="small" />
      ) : (
        <WrapTextOutlinedIcon fontSize="small" />
      )}
    </IconButton>
  )
}
