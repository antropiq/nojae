// The form section's persona: the system prompt and the one byte counter the card
// shows.
//
// The counter is the payload's cap or an em dash when the payload answered none —
// no number is spelled here. Over the cap, the rules refuse the write and the
// card's one message line says so; there is no message under this field, because
// two places saying the same thing is two places that can disagree.
//
// The box is **one fixed height**: a long prompt scrolls inside it instead of
// growing the form, so the Model dropdown below keeps its place on screen.
//
// `PERSONA_ROWS` is the box's height in rows. It is a layout choice, not a cap:
// the prompt's real bound is the payload's `maxPersonaBytes`, and the counter
// below is what says so.

import { Box, TextField } from '@mui/material'
import { tr } from '../../../shared/i18n'

import {
  fieldsDisabledFor,
  personaByteCount,
  type AgentCaps,
  type AgentEntry,
} from '../../../shared/domain/agent-rules'

/** Rows the prompt box holds, scrolled from inside. */
const PERSONA_ROWS = 9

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
        // One height, never a growing one: the autosize's floor and ceiling are
        // the same, so a longer prompt is scrolled by the textarea rather than
        // pushing the fields below it out of the card.
        minRows={PERSONA_ROWS}
        maxRows={PERSONA_ROWS}
        label={tr('agents.systemPrompt')}
        placeholder={tr('agents.personaPlaceholder')}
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
        {tr('agents.byteCount', {
          count: personaByteCount(entry.personaText),
          max: caps.maxPersonaBytes ?? '—',
        })}
      </Box>
    </Box>
  )
}
