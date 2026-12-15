// The Servers section's body: the toolbar, the tree, and the detail column.
//
// **This component decides nothing.** Every enablement verdict, every tooltip and the
// detail page that is drawn are answered by `shared/domain/connection-rules` and
// assembled by `use-servers-section`; this file turns those answers into fields and
// buttons. A condition here would be a rule that can drift from the control that
// shows it.
//
// The section edits the **installation's** catalogue — servers and the models under
// them. Its reads are install-scoped (`queryKeys.servers()`), so a folder change
// neither re-fetches them nor leaves them stale.
//
// There is no `Save` anywhere: the auto-save writes a form as it stops changing, so
// the only verbs left are the ones that cannot be guessed at.

import { Box } from '@mui/material'

import { ConnectionToolbar, ConnectionTree } from './ConnectionTree'
import {
  DetailTabs,
  EmptyDetail,
  ModelPromptPage,
  ModelSettingsPage,
  ServerPage,
} from './ConnectionDetail'
import type { ServersSection } from './use-servers-section'

export function ServersModels({ section }: { section: ServersSection }) {
  return (
    // The section fills the dialog frame's body row and **never grows it**: the toolbar
    // holds one row and the two columns below it take the rest, each scrolling inside
    // itself.
    <Box
      data-testid="settings-servers"
      sx={{ display: 'flex', flexDirection: 'column', gap: 1, flex: 1, minHeight: 0 }}
    >
      {/* **Two verb slots, a spacer, two reserved confirmation slots.** Every slot
          keeps its size whether or not it holds a button, so the pair's arrival moves
          nothing and the toolbar never changes height. The verbs are scoped to the
          page that is visible, which is why no label spells its scope. */}
      <ConnectionToolbar
        addSlot={section.addSlot}
        deleteSlot={section.deleteSlot}
        confirmation={section.confirmation}
        onAdd={section.actions.add}
        onDelete={section.actions.askDelete}
        onCancelDelete={section.actions.cancelDelete}
        onConfirmDelete={() => void section.actions.confirmDelete()}
      />

      {/* **One quarter for the tree, three for the contextual form** — the form is the
          server's fields when a server row is selected, a model's fields when a model
          row is. These two columns are the section's only scroll areas: a long tree, a
          long fetched listing or a tall form scrolls here and resizes nothing, and the
          toolbar above never scrolls away. */}
      <Box sx={{ display: 'flex', gap: 1.5, flex: '1 1 auto', minHeight: 0 }}>
        <ConnectionTree
          servers={section.servers}
          loading={section.reading}
          onSelectServer={section.actions.selectServer}
          onSelectModel={section.actions.selectModel}
        />

        {/* The page strip is **held** by the column; the form area below it fills the
            rest of it, so a page — the model form or the server page — fills the row
            and scrolls what may grow inside itself, never the dialog frame. */}
        <Box sx={{ flex: '1 1 0', minWidth: 0, display: 'flex', flexDirection: 'column' }}>
          <DetailTabs
            tabs={section.tabs}
            walkable={section.visibleTabs}
            active={section.activeTab}
            onSelect={section.actions.selectDetailTab}
          />
          <Box
            data-testid="connection-detail"
            sx={{ flex: '1 1 auto', minHeight: 0, display: 'flex', flexDirection: 'column' }}
          >
            {section.body === 'modelSettings' && section.modelDraft ? (
              <ModelSettingsPage draft={section.modelDraft} caps={section.caps} />
            ) : null}
            {section.body === 'modelPrompt' && section.modelDraft ? (
              <ModelPromptPage draft={section.modelDraft} />
            ) : null}
            {section.body === 'server' && section.serverDraft ? (
              <ServerPage
                draft={section.serverDraft}
                fetchSlot={section.fetchSlot}
                rows={section.rows}
                rowSlotFor={section.rowSlotFor}
                onFetchModels={section.actions.fetchModels}
                onAddRow={(row) => void section.actions.addFromListing(row)}
              />
            ) : null}
            {section.body === 'empty' ? <EmptyDetail /> : null}
          </Box>
        </Box>
      </Box>
    </Box>
  )
}
