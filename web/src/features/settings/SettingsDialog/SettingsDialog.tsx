// The Settings dialog: the shell that holds the four sections and their one band.
//
// It is mounted **once at the app shell**, not inside the WorkBench, so a tab switch
// never closes it and never throws away the form half-typed in it — the same reason
// the current app mounts it outside `WorkBenchView`.
//
// The dialog has **no section for the working location**: the folder belongs to the
// tab and lives in the app bar's field. Nothing here reads a workspace value or
// spells one on a request as a setting; the hub reads that the sections make carry the
// tab's folder because the folder is what those rows describe — the tab's own field
// riding along, not a setting this dialog owns.
//
// **This component decides nothing.** Every enablement verdict, every tooltip, the
// detail page that is drawn and the one message the band says are answered by
// `shared/domain/connection-rules` and assembled by `ServersModels/use-servers-section`;
// this file turns those answers into a strip, four bodies, a line and one button. A
// condition here would be a rule that can drift from the control that shows it.
//
// Escape and the backdrop count as `Close` in every respect: nothing here has to ask
// on the way out, because a form is written as it stops changing and `Close` flushes
// what is still inside the debounce window.

import { Box, Button, Dialog, DialogContent, DialogTitle, Stack, Tab, Tabs } from '@mui/material'
import { useTranslation } from '../../../shared/i18n'

import { useSettingsStore, type SettingsSection } from '../../../store/settings'
import { BootFlags } from './BootFlags'
import { LanguageSection } from './LanguageSection'
import { WorkspaceNotice } from './Workspace'
import { ServersModels } from '../ServersModels/ServersModels'
import { HubSectionPanel } from '../ServersModels/HubSections'
import { useServersSection } from '../ServersModels/use-servers-section'

/** The five sections, and the strip that chooses between them. The first is named
 * for the tree's root object — a **server**, with its models under it — which is what
 * the toolbar's heading reads too. `boot` holds the flags this run was started with;
 * `language` is the app's language choice. The labels live in the catalogue
 * (`settings.tabs.*`); the ids stay as they are. */
const SECTIONS: readonly SettingsSection[] = ['servers', 'mcp', 'lsp', 'boot', 'language']

export function SettingsDialog() {
  const { t } = useTranslation()
  const open = useSettingsStore((state) => state.open)
  const active = useSettingsStore((state) => state.section)
  const setSection = useSettingsStore((state) => state.setSection)
  const section = useServersSection()

  return (
    <Dialog
      open={open}
      onClose={section.actions.close}
      aria-labelledby="settings-title"
      data-testid="settings-dialog"
      maxWidth="lg"
      fullWidth
    >
      <DialogTitle id="settings-title" data-testid="settings-title">
        {t('settings.title')}
      </DialogTitle>
      {/* The dialog is **one fixed frame**: the strip, the body and the band are the
          three rows of a column whose height the frame decides, never the content.
          The body keeps that height in every section, so switching a tab, opening a
          server's model list or filling the model listing resizes nothing — and the
          band, with `Close`, is never scrolled away. */}
      <DialogContent
        dividers
        sx={{
          display: 'flex',
          flexDirection: 'column',
          gap: 1.5,
          minHeight: 0,
        }}
      >
        <Tabs
          value={active}
          aria-label={t('settings.tabsAria')}
          onChange={(_event, id: SettingsSection) => setSection(id)}
        >
          {SECTIONS.map((id) => (
            <Tab
              key={id}
              value={id}
              label={t(`settings.tabs.${id}`)}
              data-testid={`settings-section-${id}`}
            />
          ))}
        </Tabs>

        {/* The frame's one flexible row. Each section fills it and scrolls what may
            grow **inside itself** (the tree, the model listing, the connector rows);
            the row's own height never follows its content.

            Each section's body is drawn only while it is the one on screen: the band
            is shared, and a section's fact must not be printed while another section
            is visible. */}
        <Box sx={{ flex: '1 1 480px', minHeight: 0, display: 'flex', flexDirection: 'column' }}>
          {active === 'servers' ? <ServersModels section={section} /> : null}
          {active === 'mcp' ? (
            <HubSectionPanel
              kind="mcp"
              title={t('settings.hub.title.mcp')}
              section={section.hubSections.mcp}
              rows={section.hubSections.mcp.rows}
              onTick={(id, on) => void section.actions.tick('mcp', id, on)}
            />
          ) : null}
          {active === 'lsp' ? (
            <HubSectionPanel
              kind="lsp"
              title={t('settings.hub.title.lsp')}
              section={section.hubSections.lsp}
              rows={section.hubSections.lsp.rows}
              onTick={(id, on) => void section.actions.tick('lsp', id, on)}
            />
          ) : null}
          {active === 'boot' ? <BootFlags /> : null}
          {active === 'language' ? <LanguageSection /> : null}
        </Box>

        {/* **The dialog's one message band**, in the shared footer shape: the line
            fills the row left of `Close`, is always there, and carries the text and
            the role `messageFor` answered with. Its height is reserved, so a sentence
            of one line or of two never moves the frame or the button. Nothing else in
            the dialog says anything. `Close` is the footer's only verb for every
            section; it writes nothing, because auto-save has written everything by the
            time it is clicked. */}
        <Stack
          direction="row"
          spacing={1}
          data-testid="settings-band"
          sx={{ alignItems: 'center', minHeight: 44 }}
        >
          <WorkspaceNotice
            message={section.message}
            onRequestAgentModes={section.onRequestAgentModes}
          />
          <Button
            data-testid="settings-close"
            size="small"
            color="inherit"
            onClick={section.actions.close}
          >
            {t('settings.close')}
          </Button>
        </Stack>
      </DialogContent>
    </Dialog>
  )
}
