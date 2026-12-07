// One agent's form section: the fields the store can answer for, in the order the
// card lays them out.
//
// The section holds **no verb**: Delete is the toolbar's, and the refusal's
// wording survives in that slot's tooltip while a delete the store refuses is
// said in the card's message line. There is no per-field message either: the card
// says everything once.
//
// Every section stays in the DOM and is hidden with `display`, never by
// conditional rendering, so a keystroke in a row the user has left behind is
// still a keystroke — and auto-save writes that row too.

import { Box, FormControlLabel, Switch } from '@mui/material'
import { tr } from '../../../shared/i18n'

import {
  fieldsDisabledFor,
  type AgentCaps,
  type AgentEntry,
} from '../../../shared/domain/agent-rules'
import { AgentIdentityFields } from './AgentIdentityFields'
import { AgentPersonaField } from './AgentPersonaField'
import { AgentModelField } from './AgentModelField'

interface ModelServer {
  name?: string
  models?: readonly { id: number; name: string }[]
}

export function AgentFormSection({
  entry,
  sectionKey,
  caps,
  servers,
  shown,
  sectionRef,
  onLabel,
  onId,
  onMaxIterations,
  onPersona,
  onSwitch,
  onModel,
}: {
  entry: AgentEntry
  /** The card's key for this section: a stored row's id, or the creation key. The
   * id typed into the creation form is nobody's key until the store answers for
   * it, and it may well be the id of a row that already exists. */
  sectionKey: string
  caps: AgentCaps
  servers: readonly ModelServer[]
  /** Is this the section on screen? Hidden, never unmounted. */
  shown: boolean
  /** Only the shown section can take the focus the card owes. */
  sectionRef?: React.Ref<HTMLElement>
  onLabel: (label: string) => void
  onId: (id: string) => void
  onMaxIterations: (value: number | string | null) => void
  onPersona: (text: string) => void
  onSwitch: (hub: 'mcpEnable' | 'lspEnable', on: boolean) => void
  onModel: (modelId: number | null) => void
}) {
  const disabled = fieldsDisabledFor(entry)

  return (
    <Box
      component="section"
      ref={sectionRef}
      data-testid="agents-section"
      data-section-key={sectionKey}
      data-shown={shown ? 'true' : 'false'}
      sx={{
        display: shown ? 'flex' : 'none',
        flexDirection: 'column',
        gap: 1.5,
        // The form column fills the height the card has and **never scrolls**: the
        // Model dropdown is the last field of a section, and a scrolling column is
        // how it goes off screen. The one field that can hold more than it shows —
        // the system prompt — is the one that scrolls, inside itself.
        flex: 1,
        minHeight: 0,
      }}
    >
      <AgentIdentityFields
        entry={entry}
        caps={caps}
        onLabel={onLabel}
        onId={onId}
        onMaxIterations={onMaxIterations}
      />

      <Box
        data-testid="agents-switches"
        sx={{ display: 'flex', justifyContent: 'flex-end', gap: 1 }}
      >
        <FormControlLabel
          control={
            <Switch
              data-testid="agents-mcp-switch"
              size="small"
              checked={entry.mcpEnable}
              disabled={disabled}
              onChange={(event) => onSwitch('mcpEnable', event.target.checked)}
            />
          }
          label={tr('agents.mcpTools')}
        />
        <FormControlLabel
          control={
            <Switch
              data-testid="agents-lsp-switch"
              size="small"
              checked={entry.lspEnable}
              disabled={disabled}
              onChange={(event) => onSwitch('lspEnable', event.target.checked)}
            />
          }
          label={tr('agents.lspTools')}
        />
      </Box>

      <AgentPersonaField entry={entry} caps={caps} onPersona={onPersona} />

      {/* The model: live for **every** agent, a `readonly` one included, because
          it is the one field of those rows the user owns. */}
      <AgentModelField entry={entry} servers={servers} onModel={onModel} />
    </Box>
  )
}
