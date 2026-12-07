// The Agents card's list: one row per agent the **store** holds, in the order it
// holds them.
//
// The list is the selection, and the selection is the edit mode: clicking a row
// shows that agent's form and the toolbar starts acting on it. There is no Edit
// button and no mode to enter. A new agent is not a row of this list — it is a
// form with no row — so nothing here ever gains an entry for something the store
// does not hold.
//
// A row whose form holds a problem is marked, and the mark is the only thing that
// says so: the card's one message line carries the words, and a count or a
// sentence per row would be a second copy of them.

import { Box, Button } from '@mui/material'
import { useTranslation } from '../../../shared/i18n'

import type { AgentEntry } from '../../../shared/domain/agent-rules'

export function AgentsList({
  entries,
  sectionKey,
  captionFor,
  isBroken,
  onSelect,
}: {
  entries: readonly AgentEntry[]
  /** The shown section: a stored row's id, or the creation key — which marks no
   * row, and that is the whole signal that a creation is being typed. */
  sectionKey: string | null
  captionFor: (entry: AgentEntry) => string
  isBroken: (entry: AgentEntry) => boolean
  onSelect: (entry: AgentEntry) => void
}) {
  const { t } = useTranslation()
  return (
    <Box
      component="nav"
      data-testid="agents-nav"
      aria-label={t('agents.listAria')}
      sx={{
        // The column's own scroll area: it takes the height the card has left
        // below the toolbar, so a long list never pushes anything out and a short
        // one leaves the card's frame the same size.
        flex: 1,
        minHeight: 0,
        overflowY: 'auto',
        border: '1px solid',
        borderColor: 'divider',
        borderRadius: 1,
        p: 0.5,
      }}
    >
      <Box component="ul" sx={{ listStyle: 'none', m: 0, p: 0 }}>
        {entries.map((entry) => (
          <Box component="li" key={entry.id} sx={{ display: 'block' }}>
            <Button
              data-testid="agents-row"
              data-agent-id={entry.id}
              size="small"
              color="inherit"
              aria-current={sectionKey === entry.id ? 'true' : undefined}
              // The mark a broken form leaves on its row: the card's one message
              // line carries the words, and a count or a sentence per row would be
              // a second copy of them.
              {...(isBroken(entry) ? { 'aria-invalid': 'true' as const } : {})}
              onClick={() => onSelect(entry)}
              sx={{
                display: 'block',
                width: '100%',
                textAlign: 'left',
                justifyContent: 'flex-start',
                textTransform: 'none',
                borderRadius: 1,
                ...(sectionKey === entry.id ? { bgcolor: 'action.selected' } : {}),
                // The mark is the row's own: a form the store would refuse is
                // visible before anything is said about it.
                ...(isBroken(entry) ? { color: 'error.main' } : {}),
              }}
            >
              {captionFor(entry)}
            </Button>
          </Box>
        ))}
      </Box>
    </Box>
  )
}
