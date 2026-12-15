// The detail column: the two pages of **one** model form, the server form, and the
// listing *Fetch models* fills, whose rows scroll inside a reserved area.
//
// Which body is drawn is `detailBodyFor`'s answer, never a condition of this
// component's own — so a server can never be drawn with a textarea where its fields
// should be, and the column's nothing-to-edit state is a body like any other.
//
// Both model pages read and write **one** draft, so the tab is presentation only: a
// keystroke made on either page is on the other the moment it is drawn, and switching
// writes nothing. Both tabs stay in the DOM and the strip is **reserved** whatever is
// selected, so choosing a model cannot push the first field down by a row. On the
// server page the tabs are hidden rather than removed: the section strip above already
// reads `Servers`, so a `Settings` tab there would repeat it — and removing the row is
// what would move the fields.
//
// No API key appears on either model page: the credential is a server column and a
// model request never carries one.
//
// *Fetch models* sits **inside** the server page rather than in the toolbar because
// what it answers is this page's body — which is also what makes its disabled state
// legible: it is disabled *about this server*, and the fields above it are the server.

import { useRef, useState } from 'react'
import {
  Box,
  Button,
  Checkbox,
  FormControlLabel,
  Grid,
  IconButton,
  NativeSelect,
  Stack,
  TextField,
  Typography,
} from '@mui/material'
import AddOutlinedIcon from '@mui/icons-material/AddOutlined'

import { tr } from '../../../shared/i18n'

import {
  SAMPLER_FIELDS,
  parseSamplerInput,
  reasoningLevelsOf,
  type ModelDraft,
  type SamplerField as SamplerFieldKey,
  type ServerDraft,
  type Slot,
} from '../../../shared/domain/connection-rules'
import type { ConnectionCaps } from '../../../shared/api/schema/config'
import { useSettingsStore } from '../../../store/settings'
import { ApiKeyField } from './ApiKeyField'

/** The sampler fields' labels. The **fields** are the rules module's list (one
 * authority for what a model row carries); the words are the catalogue's. */
function samplerLabel(field: string): string {
  return tr(`settings.servers.detail.samplers.${field}`)
}

/** The detail strip's tabs, always in the DOM, hidden when the page has no use for
 * them. The strip behaves as tabs: the buttons are a `tablist`, the arrow keys walk
 * between them, and only the selected one is in the tab order. */
export function DetailTabs({
  tabs,
  walkable,
  active,
  onSelect,
}: {
  /** The strip's two tabs, with the rules module's `hidden` flag on each. */
  tabs: readonly { id: string; label: string; hidden: boolean }[]
  /** The tabs a keyboard tour may walk — `visibleDetailTabsFor`'s answer, so an
   * arrow key cannot land the focus on a hidden tab by re-deriving it here. */
  walkable: readonly { id: string; label: string; hidden: boolean }[]
  active: string
  onSelect: (id: string) => void
}) {
  const refs = useRef<(HTMLButtonElement | null)[]>([])

  const onKeyDown = (event: React.KeyboardEvent, index: number) => {
    if (walkable.length < 2) return
    const step: Record<string, number> = { ArrowRight: 1, ArrowLeft: -1 }
    const at = walkable.findIndex((tab) => tab.id === tabs[index]?.id)
    if (at === -1) return
    let next: number
    if (event.key in step) next = (at + (step[event.key] ?? 0) + walkable.length) % walkable.length
    else if (event.key === 'Home') next = 0
    else if (event.key === 'End') next = walkable.length - 1
    else return
    event.preventDefault()
    const target = walkable[next]
    if (!target) return
    onSelect(target.id)
    const atAll = tabs.findIndex((tab) => tab.id === target.id)
    refs.current[atAll]?.focus()
  }

  return (
    <Stack
      direction="row"
      spacing={1}
      role="tablist"
      aria-label={tr('settings.servers.detail.tabsAria')}
      data-testid="detail-tabs"
      sx={{ minHeight: 36, mb: 1 }}
    >
      {tabs.map((tab, index) => (
        <Box
          key={tab.id}
          sx={{
            // Hidden, never removed: the strip keeps its height in every state.
            display: tab.hidden ? 'none' : 'block',
          }}
        >
          <Button
            ref={(node: HTMLButtonElement | null) => {
              refs.current[index] = node
            }}
            id={`detail-tab-${tab.id}`}
            data-testid={`detail-tab-${tab.id}`}
            role="tab"
            size="small"
            variant={active === tab.id ? 'contained' : 'text'}
            aria-selected={active === tab.id}
            aria-controls={`detail-panel-${tab.id}`}
            tabIndex={active === tab.id ? 0 : -1}
            onClick={() => onSelect(tab.id)}
            onKeyDown={(event) => onKeyDown(event, index)}
          >
            {tab.label}
          </Button>
        </Box>
      ))}
    </Stack>
  )
}

/** One sampler field. The hand may type a dot or a French comma; the draft holds the
 * number either way. Text stays on screen while it is not yet a number (a lone `-`,
 * a half-typed decimal) so a keystroke is never eaten — but only a number reaches the
 * draft, so the write can never post something the column refuses. */
function SamplerField({ field, value }: { field: SamplerFieldKey; value: number | null }) {
  const edit = useSettingsStore((state) => state.editModelDraft)
  const label = samplerLabel(field)
  const [text, setText] = useState<string | null>(null)
  const shown = text ?? (value === null ? '' : String(value))
  return (
    <TextField
      label={label}
      size="small"
      fullWidth
      // A number input's value is only ever a dot-decimal string, so a locale's comma
      // would be dropped by the browser before this component ever sees it.
      type="text"
      inputMode="decimal"
      value={shown}
      onChange={(event) => {
        setText(event.target.value)
        edit({
          [field]: parseSamplerInput(event.target.value, field === 'topK'),
        } as Partial<ModelDraft>)
      }}
      onBlur={() => setText(null)}
      slotProps={{
        htmlInput: {
          'data-testid': `model-sampler-${field}`,
          'aria-label': label,
          autoComplete: 'off',
        },
      }}
    />
  )
}

/** The model's Settings page: one three-column grid, so every field's left edge is
 * one of three and the vision tick sits at the row's right end. */
export function ModelSettingsPage({
  draft,
  caps,
}: {
  draft: ModelDraft
  caps: ConnectionCaps | null
}) {
  const edit = useSettingsStore((state) => state.editModelDraft)
  const levels = reasoningLevelsOf(caps)
  return (
    <Grid
      container
      spacing={1.5}
      data-testid="model-settings-page"
      role="tabpanel"
      id="detail-panel-settings"
      aria-labelledby="detail-tab-settings"
    >
      <Grid size={{ xs: 4 }}>
        <TextField
          label={tr('settings.servers.detail.modelName')}
          size="small"
          fullWidth
          value={draft.name}
          placeholder={tr('settings.servers.detail.modelNamePlaceholder')}
          slotProps={{
            htmlInput: {
              'data-testid': 'model-name',
              'aria-label': tr('settings.servers.detail.modelName'),
            },
          }}
          onChange={(event) => edit({ name: event.target.value })}
        />
      </Grid>
      <Grid size={{ xs: 8 }}>
        <Typography component="label" variant="caption" htmlFor="model-reasoning">
          {tr('settings.servers.detail.reasoningLevel')}
        </Typography>
        <NativeSelect
          id="model-reasoning"
          size="small"
          fullWidth
          value={draft.reasoning}
          inputProps={{ 'aria-label': tr('settings.servers.detail.reasoningLevel') }}
          onChange={(event) => edit({ reasoning: event.target.value })}
        >
          {/* The empty option is the dialog's own, because "unset" is a choice the
              form has to offer and the server spells it with an absent value. */}
          <option value="">{tr('settings.servers.detail.none')}</option>
          {levels.map((level) => (
            <option key={level} value={level}>
              {level}
            </option>
          ))}
        </NativeSelect>
      </Grid>
      {SAMPLER_FIELDS.map((field) => (
        <Grid size={{ xs: 4 }} key={field}>
          <SamplerField field={field} value={draft[field]} />
        </Grid>
      ))}
      <Grid size={{ xs: 12 }}>
        <FormControlLabel
          data-testid="model-vision"
          control={
            <Checkbox
              size="small"
              checked={draft.supportsVision}
              onChange={(event) => edit({ supportsVision: event.target.checked })}
            />
          }
          label={tr('settings.servers.detail.vision')}
        />
      </Grid>
    </Grid>
  )
}

/** The model's System prompt page. */
export function ModelPromptPage({ draft }: { draft: ModelDraft }) {
  const edit = useSettingsStore((state) => state.editModelDraft)
  return (
    <Box
      data-testid="model-prompt-page"
      role="tabpanel"
      id="detail-panel-prompt"
      aria-labelledby="detail-tab-prompt"
    >
      <TextField
        aria-label={tr('settings.servers.detail.systemPromptAria')}
        multiline
        minRows={8}
        fullWidth
        value={draft.sysPrompt}
        placeholder={tr('settings.servers.detail.systemPromptPlaceholder')}
        slotProps={{ htmlInput: { 'data-testid': 'model-sys-prompt' } }}
        onChange={(event) => edit({ sysPrompt: event.target.value })}
      />
    </Box>
  )
}

/** The server page: its three fields, then *Fetch models* under the key it dials,
 * then the listing that answer fills. */
export function ServerPage({
  draft,
  fetchSlot,
  rows,
  rowSlotFor,
  onFetchModels,
  onAddRow,
}: {
  draft: ServerDraft
  fetchSlot: Slot
  rows: readonly { name: string; added: boolean }[]
  rowSlotFor: (row: { name: string; added: boolean }) => Slot
  onFetchModels: () => void
  onAddRow: (row: { name: string; added: boolean }) => void
}) {
  const edit = useSettingsStore((state) => state.editServerDraft)
  return (
    // The page fills the column's row and never grows it: the listing's rows scroll
    // inside their own box, so a long answer adds no height to the dialog.
    <Box
      data-testid="server-page"
      sx={{
        display: 'flex',
        flexDirection: 'column',
        gap: 1.5,
        height: '100%',
        minHeight: 0,
      }}
    >
      <Grid container spacing={1.5}>
        <Grid size={{ xs: 6 }}>
          <TextField
            label={tr('settings.servers.detail.serverName')}
            size="small"
            fullWidth
            value={draft.name}
            placeholder={tr('settings.servers.detail.serverNamePlaceholder')}
            slotProps={{
              htmlInput: {
                'data-testid': 'server-name',
                'aria-label': tr('settings.servers.detail.serverNameAria'),
              },
            }}
            onChange={(event) => edit({ name: event.target.value })}
          />
        </Grid>
        <Grid size={{ xs: 6 }}>
          <TextField
            label={tr('settings.servers.detail.serverUrl')}
            size="small"
            fullWidth
            type="url"
            value={draft.url}
            placeholder={tr('settings.servers.detail.serverUrlPlaceholder')}
            slotProps={{
              htmlInput: {
                'data-testid': 'server-url',
                'aria-label': tr('settings.servers.detail.serverUrlAria'),
              },
            }}
            onChange={(event) => edit({ url: event.target.value })}
          />
        </Grid>
        <Grid size={{ xs: 12 }}>
          <Typography component="label" variant="caption" sx={{ display: 'block' }}>
            {tr('settings.servers.detail.apiKey')}
          </Typography>
          <ApiKeyField value={draft.apiKey} onChange={(apiKey) => edit({ apiKey })} />
        </Grid>
      </Grid>

      <Box>
        <Button
          data-testid="servers-fetch-models"
          size="small"
          variant="outlined"
          disabled={fetchSlot.disabled}
          aria-label={fetchSlot.label}
          title={fetchSlot.label}
          onClick={onFetchModels}
        >
          {fetchSlot.text ?? tr('settings.servers.fetch')}
        </Button>
      </Box>

      {/* The listing: a real table, `name` and `Add`, holding any number of names.
          The rows are **this box's own scroll area** — six rows fit, the rest are
          reached by scrolling, and the dialog frame never grows. A name the server
          already has keeps its `+` in the cell, inert with its reason: a column that
          answered differently per row would make the table's widths jump. */}
      <Box data-testid="model-listing" sx={{ flex: '1 1 auto', minHeight: 0, overflowY: 'auto' }}>
        <Box component="table" sx={{ width: '100%', borderCollapse: 'collapse' }}>
          {/* The head is **sticky**: the rows scroll under it, the two column names
              stay. `collapse` borders do not travel with a sticky cell, so the head
              carries its own divider line. */}
          <Box component="thead" sx={{ position: 'sticky', top: 0, zIndex: 1 }}>
            <Box component="tr">
              <Box
                component="th"
                scope="col"
                sx={{
                  textAlign: 'left',
                  bgcolor: 'background.paper',
                  boxShadow: '0 1px 0 0 rgba(0, 0, 0, 0.12)',
                }}
              >
                {tr('settings.servers.detail.listingNameColumn')}
              </Box>
              <Box
                component="th"
                scope="col"
                sx={{
                  textAlign: 'right',
                  bgcolor: 'background.paper',
                  boxShadow: '0 1px 0 0 rgba(0, 0, 0, 0.12)',
                }}
              >
                {tr('settings.servers.detail.listingAddColumn')}
              </Box>
            </Box>
          </Box>
          <Box component="tbody">
            {rows.map((row) => {
              const slot = rowSlotFor(row)
              return (
                <Box component="tr" key={row.name} data-testid="model-listing-row">
                  <Box component="td" data-testid="model-listing-name">
                    {row.name}
                  </Box>
                  <Box component="td" sx={{ textAlign: 'right' }}>
                    <IconButton
                      data-testid="model-listing-add"
                      size="small"
                      disabled={slot.disabled}
                      aria-label={tr('settings.servers.rowAddAria', {
                        label: slot.label,
                        name: row.name,
                      })}
                      title={slot.label}
                      onClick={() => onAddRow(row)}
                    >
                      <AddOutlinedIcon fontSize="small" />
                    </IconButton>
                  </Box>
                </Box>
              )
            })}
          </Box>
        </Box>
      </Box>
    </Box>
  )
}

/** The column's own nothing-to-edit state: the tree holds no row and the toolbar has
 * nothing to act on. */
export function EmptyDetail() {
  return (
    <Typography data-testid="detail-empty" variant="body2" color="text.secondary">
      {tr('settings.servers.selectRowToEdit')}
    </Typography>
  )
}
