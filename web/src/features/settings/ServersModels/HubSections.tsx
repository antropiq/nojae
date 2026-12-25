// The MCP and LSP sections: this workspace's declared connectors and language
// servers, each with the switch that activates it.
//
// A tick here is the **workspace's activation** — the declaration file's `enable`
// flag — and it is written the moment it is made, so these sections have no verb of
// their own and the footer is **one shape for all three sections**: the band and
// `Close`. Their top-level lines (package not installed, the read's failure) are the
// band's; what stays beside a row is that row's own badge and its own error, because
// a band that carries six connector errors is a list, not a message.
//
// The rows come from the same cache entry the WorkBench's tool panels read
// (`queryKeys.mcp(folder)` / `queryKeys.lsp(folder)`), but the dialog lists **every**
// declared row rather than only the activated ones: a thing that is switched off is
// exactly what a user needs to see in order to switch it on.
//
// Two kinds of connector row share this shape. A row the API marks `appOwned` is one
// Nojaé brings: its title is its label and its detail line says what it is for and
// that it is fixed here. It gets no edit or remove verb — no row does — and it is
// never hidden for being fixed. The rows are drawn in the order the read answered
// them, app-owned first; this panel sorts nothing.
//
// The tool-loop cap is not this section's knob: it is a per-agent column, edited on
// that agent's tab.

import { Box, Chip, FormControlLabel, Stack, Switch, Typography } from '@mui/material'
import { tr } from '../../../shared/i18n'

import type { HubRow } from '../../../shared/api/schema/hubs'
import type { HubKind } from '../../../store/hubs'
import { useSettingsStore } from '../../../store/settings'
import type { HubSection } from './use-hub-sections'

/** The status badge's tone. The word is the server's, so the tone map is the only
 * thing the dialog adds to it. */
const STATUS_TONE: Record<string, 'success' | 'info' | 'error' | 'default'> = {
  running: 'success',
  starting: 'info',
  error: 'error',
  stopped: 'default',
}

// The tooltip is read at render time, so a language switch re-renders it.
const lspToggleTooltip = () => tr('settings.hub.lspToggleTooltip')

/** A connector row, as this panel reads it: the app's mark and the one line saying
 * what it is for travel on the MCP payload. */
type ConnectorRow = HubRow & {
  appOwned?: boolean | undefined
  description?: string | undefined
  kind?: string | undefined
  command?: unknown
  endpoint?: unknown
}

/** What an MCP row says about itself: its description, or how it is reached. */
function connectorDetail(row: ConnectorRow): string {
  const description = row.description ?? ''
  if (description) return description
  if (row.kind === 'local') {
    return Array.isArray(row.command) ? row.command.join(' ') : ''
  }
  return typeof row.endpoint === 'string' ? row.endpoint : ''
}

/** An app-owned row's one line — the app brings it, what it is for (the server's
 * own sentence), and that it is fixed here. A user row keeps its own detail. */
function rowDetailOf(kind: HubKind, row: ConnectorRow): string {
  if (kind === 'mcp' && row.appOwned) {
    return tr('settings.hub.appOwnedDetail', { description: row.description ?? '' })
  }
  return kind === 'mcp' ? connectorDetail(row) : serverDetail(row)
}

/** A language-server row: what it handles and where it looks, then its argv
 * (secrets live in `env`, which the API never sends, so this is safe text). */
function serverDetail(row: HubRow & Record<string, unknown>): string {
  const extensions = Array.isArray(row.extensions) ? row.extensions : []
  const scope = [
    extensions.length
      ? tr('settings.hub.handles', { extensions: extensions.join(' ') })
      : tr('settings.hub.noExtensions'),
    tr('settings.hub.root', {
      root: typeof row.workspaceRoot === 'string' ? row.workspaceRoot : '?',
    }),
  ]
  const command = Array.isArray(row.command) ? row.command.join(' ') : ''
  const description = typeof row.description === 'string' ? row.description : ''
  return [description, scope.join(' · '), command].filter(Boolean).join('\n')
}

export function HubSectionPanel({
  kind,
  title,
  section,
  rows,
  onTick,
}: {
  kind: HubKind
  title: string
  section: HubSection
  /** The rows as the declaration read answered them, in that order — app-owned
   * first. This panel sorts nothing. */
  rows: readonly ConnectorRow[]
  onTick: (id: string, on: boolean) => void
}) {
  const activated = useSettingsStore((state) =>
    kind === 'mcp' ? state.mcpActivated : state.lspActivated,
  )

  return (
    // The **panel**, not the strip's tab: `settings-section-<kind>` is the tab's id
    // and the tab is in the DOM while this is drawn, so one name would answer two
    // elements.
    // The panel fills the dialog frame's body row, and the **rows** are its own scroll
    // area: a declaration with twenty connectors never resizes the dialog and never
    // scrolls the band away.
    <Box
      data-testid={`settings-hub-panel-${kind}`}
      sx={{ display: 'flex', flexDirection: 'column', flex: 1, minHeight: 0 }}
    >
      <Stack direction="row" sx={{ alignItems: 'center', mb: 1 }}>
        <Typography variant="subtitle1" component="h3">
          {title}
        </Typography>
      </Stack>
      <Box sx={{ flex: '1 1 auto', minHeight: 0, overflowY: 'auto' }}>
        {rows.map((row) => (
          <Box
            key={row.id}
            data-testid="hub-row"
            sx={{
              border: '1px solid',
              borderColor: 'divider',
              borderRadius: 1,
              p: 1,
              mb: 1,
            }}
          >
            <Stack direction="row" spacing={1} sx={{ alignItems: 'center' }}>
              <FormControlLabel
                data-testid="hub-activate"
                control={
                  <Switch
                    size="small"
                    checked={activated.includes(row.id)}
                    disabled={section.loading}
                    onChange={(event) => onTick(row.id, event.target.checked)}
                  />
                }
                label={row.label}
                title={kind === 'lsp' ? lspToggleTooltip() : undefined}
              />
              {typeof row.toolCount === 'number' && row.toolCount > 0 ? (
                <Chip
                  size="small"
                  variant="outlined"
                  label={tr('settings.hub.toolCount', { count: row.toolCount })}
                />
              ) : null}
              <Box sx={{ flex: 1 }} />
              <Chip
                size="small"
                color={STATUS_TONE[row.status] ?? 'default'}
                variant="outlined"
                label={row.status}
              />
            </Stack>
            <Typography variant="body2" color="text.secondary" sx={{ whiteSpace: 'pre-line' }}>
              {rowDetailOf(kind, row)}
            </Typography>
            {row.error ? (
              <Typography variant="body2" role="alert" color="error.main">
                {String(row.error)}
              </Typography>
            ) : null}
          </Box>
        ))}
      </Box>
    </Box>
  )
}
