// The form section's persona: the system prompt and the one byte counter the card
// shows.
//
// The counter is the payload's cap or an em dash when the payload answered none —
// no number is spelled here. Over the cap, the rules refuse the write and the
// card's one message line says so; there is no message under this field, because
// two places saying the same thing is two places that can disagree.

import { Box, TextField } from '@mui/material'

import {
  fieldsDisabledFor,
  personaByteCount,
  type AgentCaps,
  type AgentEntry,
} from '../../../shared/domain/agent-rules'

export function AgentPersonaField({
  entry,
  caps,
  onPersona,
}: {
  entry: AgentEntry
  caps: AgentCaps
  onPersona: (text: string) => void
}) {
  return (
    <Box>
      <TextField
        size="small"
        multiline
        minRows={8}
        label="System prompt"
        placeholder="Leave empty to use the model's own system prompt."
        value={entry.personaText}
        disabled={fieldsDisabledFor(entry)}
        spellCheck={false}
        fullWidth
        slotProps={{ htmlInput: { 'data-testid': 'agents-persona' } }}
        onChange={(event) => onPersona(event.target.value)}
      />
      <Box
        component="p"
        data-testid="agents-persona-count"
        sx={{ m: 0, mt: 0.5, color: 'text.secondary', font: 'inherit' }}
      >
        {`${personaByteCount(entry.personaText)} / ${caps.maxPersonaBytes ?? '—'} bytes`}
      </Box>
    </Box>
  )
}
