// The form section's model: the dropdown every agent owns, and the quiet line
// naming what it will run on.
//
// The dropdown is **never disabled** — not for a `readonly` row and not while a
// write is in flight. It is the one field of an app-owned row the user owns, and
// auto-save's writes must not interrupt a choice. There is no "use the default"
// entry: there is no default, so the empty option is an explicit, legal choice
// with a visible cost, and that cost is the same sentence the empty option
// carries.

import { Box, NativeSelect } from '@mui/material'
import { tr } from '../../../shared/i18n'

import { modelChoices, modelLineFor, type AgentEntry } from '../../../shared/domain/agent-rules'

interface ModelServer {
  name?: string
  models?: readonly { id: number; name: string }[]
}

export function AgentModelField({
  entry,
  servers,
  onModel,
}: {
  entry: AgentEntry
  servers: readonly ModelServer[]
  onModel: (modelId: number | null) => void
}) {
  const groups = modelChoices(servers)
  // The empty option and "cannot run" are one fact, spelled once by the rules.
  const line = modelLineFor(entry, servers)

  return (
    <Box>
      <Box sx={{ display: 'flex', flexDirection: 'column', gap: 0.5 }}>
        <Box component="span" sx={{ color: 'text.secondary' }}>
          {tr('agents.model')}
        </Box>
        <NativeSelect
          size="small"
          value={entry.modelId === null ? '' : String(entry.modelId)}
          // `inputProps` is typed as the `select` element's own attributes, which
          // reject a `data-*` key; `slotProps.input` is the slot MUI routes through
          // its declared `data-*` opt-in (see `mui-testids.d.ts`).
          slotProps={{ input: { 'data-testid': 'agents-model' } }}
          onChange={(event) =>
            onModel(event.target.value === '' ? null : Number(event.target.value))
          }
        >
          <option value="">{tr('agents.noModel')}</option>
          {groups.map((group) => (
            <optgroup key={group.server} label={group.server}>
              {group.models.map((model) => (
                <option key={model.id} value={String(model.id)}>
                  {model.name}
                </option>
              ))}
            </optgroup>
          ))}
        </NativeSelect>
      </Box>
      <Box
        component="p"
        data-testid="agents-model-line"
        sx={{ m: 0, mt: 0.5, color: 'text.secondary' }}
      >
        {line}
      </Box>
    </Box>
  )
}
