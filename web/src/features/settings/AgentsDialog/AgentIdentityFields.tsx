// The form section's first row: the two short fields that share the top of a
// section, and the id field that only a **new** agent gets.
//
// A stored agent's id is immutable (renaming it would orphan the sessions that
// name it) and is a value the user never acts on, so it is not rendered at all —
// the room goes to the fields that can be edited.
//
// Nothing here decides whether a field is live: `fieldsDisabledFor` answers that
// from the row's `readonly` flag, and every bound the field carries is the
// payload's cap, never a number spelled in this file.

import { Box, TextField } from '@mui/material'
import { tr } from '../../../shared/i18n'

import {
  fieldsDisabledFor,
  idEditableFor,
  type AgentCaps,
  type AgentEntry,
} from '../../../shared/domain/agent-rules'

export function AgentIdentityFields({
  entry,
  caps,
  onLabel,
  onId,
  onMaxIterations,
}: {
  entry: AgentEntry
  caps: AgentCaps
  onLabel: (label: string) => void
  onId: (id: string) => void
  onMaxIterations: (value: number | string | null) => void
}) {
  const disabled = fieldsDisabledFor(entry)
  const { maxLabelChars, minToolIteration } = caps

  return (
    <>
      <Box data-testid="agents-fields-row" sx={{ display: 'flex', gap: 2, flexWrap: 'wrap' }}>
        <TextField
          size="small"
          label={tr('agents.label')}
          value={entry.label}
          disabled={disabled}
          spellCheck={false}
          autoComplete="off"
          slotProps={{
            htmlInput: {
              'data-testid': 'agents-label',
              ...(maxLabelChars === undefined ? {} : { maxLength: maxLabelChars }),
            },
          }}
          onChange={(event) => onLabel(event.target.value)}
        />

        <TextField
          size="small"
          type="number"
          label={tr('agents.maxIterations')}
          // A cleared number field is `''`, which the rules read as "no value" —
          // never as 0, which is what the store refuses.
          value={entry.maxToolIteration ?? ''}
          disabled={disabled}
          slotProps={{
            htmlInput: {
              'data-testid': 'agents-max-iterations',
              ...(minToolIteration === undefined ? {} : { min: minToolIteration }),
            },
          }}
          onChange={(event) => {
            const raw = event.target.value
            onMaxIterations(raw === '' ? null : Number(raw))
          }}
        />
      </Box>

      {idEditableFor(entry) ? (
        <TextField
          size="small"
          label={tr('agents.id')}
          value={entry.id}
          disabled={disabled}
          spellCheck={false}
          autoComplete="off"
          slotProps={{ htmlInput: { 'data-testid': 'agents-id' } }}
          onChange={(event) => onId(event.target.value)}
        />
      ) : null}
    </>
  )
}
