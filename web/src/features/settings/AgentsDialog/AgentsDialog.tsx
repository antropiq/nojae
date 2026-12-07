// The Agents dialog: the store's agent rows under a toolbar of verbs, one form per
// agent, the caps enforced on the way in, and **no Save** — a form is written as
// soon as it stops changing.
//
// It decides **nothing**. Every rule this card renders is a plain function from
// `shared/domain/agent-rules`, assembled by `use-agents-section`: the slug, the
// byte counter, each toolbar slot's inertness and the one word that is both its
// accessible name and its tooltip, the save refusal (which is also auto-save's
// gate: an incomplete form is never posted), which forms a write is owed, the
// card's **one message**, the creation form's shape, the model line. The component
// only turns those answers into fields and buttons, so a rule cannot drift from
// the dialog that shows it — and no cap is spelled here, because every number
// arrives in the payload's `caps`. No message is assembled in the template, and
// the line renders text only.
//
// **The list is the selection, and the selection is the edit mode**: a row click
// shows that agent's form and the toolbar acts on it; there is no Edit button and
// no mode to enter.
//
// **`readonly` is data, never an id.** The fields of an app-owned agent render
// disabled, but this file never compares an agent id: the flag the server
// publishes is the whole answer.
//
// It is mounted **once at the app shell**, like the Settings dialog, so a tab
// switch never closes it and never throws away the form half-typed in it. Escape
// and a backdrop click count as `Close` in every respect: nothing here has to ask
// on the way out, because a form is written as it stops changing and `Close`
// flushes what is still inside the debounce window.

import { Box, Button, Dialog, DialogContent, DialogTitle, Stack, Typography } from '@mui/material'
import { tr } from '../../../shared/i18n'

import { useAgentsSection } from './use-agents-section'
import { AgentsToolbar } from './AgentsToolbar'
import { AgentsList } from './AgentsList'
import { AgentFormSection } from './AgentFormSection'
import { CREATION_KEY, useAgentsStore } from '../../../store/agents'

export function AgentsDialog() {
  const open = useAgentsStore((state) => state.dialogOpen)
  const section = useAgentsSection()

  // The sections to render: the store's rows, plus the creation form while one is
  // held. A new agent is not an entry of the list until it has been written, so
  // the list above never gains a row for something that does not exist.
  const forms = section.creation ? [...section.entries, section.creation] : section.entries

  return (
    <Dialog
      open={open}
      onClose={section.actions.close}
      aria-labelledby="agents-title"
      data-testid="agents-dialog"
      // The dimmed area the user clicks to leave. It is a named slot rather than a
      // Material class, because `Close` is a verb the card owns and a spec has to
      // reach the gesture.
      slotProps={{ container: { 'data-testid': 'agents-backdrop' } }}
      maxWidth="lg"
      fullWidth
    >
      {/* The title is `Agents` in **every** state — nothing selected, creation
          mode, a confirmation pending — and the dialog's accessible name follows
          it. It is never restyled into a word that describes what the card is
          doing, because wording that comes and goes is a layout change. */}
      <DialogTitle id="agents-title" data-testid="agents-title">
        {tr('agents.title')}
      </DialogTitle>
      {/* The card is **one fixed frame**: the body row takes the height the card
          has and the message band sits below it, never inside a scroll. The list
          and the form scroll in their own columns, so the band — and the `Close`
          it carries — cannot be pushed out of sight by a taller body or by a
          shorter window. */}
      <DialogContent
        dividers
        sx={{
          display: 'flex',
          flexDirection: 'column',
          gap: 1.5,
          minHeight: 0,
          overflow: 'hidden',
        }}
      >
        {/* The card renders its body even with no draft (a read that failed, or one
            still in flight): there is then nothing to edit, and the one message
            line below is what the card says instead. It is not hidden away,
            because the line has to be there to say so. */}
        <Box sx={{ display: 'flex', gap: 2, flex: '1 1 480px', minHeight: 0 }}>
          <Stack sx={{ width: 220, minWidth: 0, gap: 1 }}>
            {/* The heading above the toolbar reads `Agents` in **every** state,
                including creation mode, and never becomes a word that describes
                what the card is doing. It is not the dialog's accessible name (that
                follows the title above), so the two can say the same thing without
                one naming the card twice. */}
            <Typography data-testid="agents-heading" variant="subtitle2" component="h3">
              {tr('agents.title')}
            </Typography>
            <AgentsToolbar
              addSlot={section.addSlot}
              deleteSlot={section.deleteSlot}
              confirmation={section.confirmation}
              onAdd={section.actions.add}
              onDelete={section.actions.askDelete}
              onCancelDelete={section.actions.cancelDelete}
              onConfirmDelete={() => void section.actions.confirmDelete()}
            />
            <AgentsList
              entries={section.entries}
              sectionKey={section.sectionKey}
              captionFor={section.captionFor}
              isBroken={section.isBroken}
              onSelect={section.actions.select}
            />
          </Stack>

          {/* The right column: one form per agent, held per entry so switching rows
              never discards what was typed. It carries no caption line and no
              per-field message: everything the card has to say is in the message
              line below. The creation form is the last of these sections and the
              only one shown while a new agent is being typed — the list above gains
              no row for it. */}
          <Box sx={{ flex: 1, minWidth: 0, display: 'flex', flexDirection: 'column' }}>
            {forms.map((entry) => {
              const key = entry === section.creation ? CREATION_KEY : entry.id
              const shown = section.sectionKey === key
              return (
                <AgentFormSection
                  // A new agent's section is keyed by the card's own key, not by
                  // the id typed into it, which may be the id of a row that already
                  // exists.
                  key={key}
                  sectionKey={key}
                  entry={entry}
                  caps={section.caps}
                  servers={section.servers}
                  shown={shown}
                  // Only the shown section can take the focus the card owes.
                  {...(shown ? { sectionRef: section.sectionRef } : {})}
                  onLabel={(label) => section.actions.editLabel(key, label)}
                  onId={(id) => section.actions.editId(key, id)}
                  onMaxIterations={(value) =>
                    section.actions.edit(key, { maxToolIteration: value })
                  }
                  onPersona={(personaText) => section.actions.edit(key, { personaText })}
                  onSwitch={(hub, on) =>
                    section.actions.edit(
                      key,
                      hub === 'mcpEnable' ? { mcpEnable: on } : { lspEnable: on },
                    )
                  }
                  onModel={(modelId) => section.actions.edit(key, { modelId })}
                />
              )
            })}
          </Box>
        </Box>

        {/* **The card's one message**: always present, on the same band as the
            button, its text and its role both the rules module's answer. Nothing
            else in the card says anything. `Close` is the band's only verb and it
            writes nothing of its own, because auto-save has written everything by
            the time it is clicked — it only flushes what is still inside the
            debounce window. */}
        <Stack direction="row" spacing={1} data-testid="agents-band" sx={{ alignItems: 'center' }}>
          <Typography
            data-testid="agents-message"
            component="p"
            variant="body2"
            role={section.message.role}
            aria-live="polite"
            sx={{ flex: 1, minWidth: 0, m: 0 }}
          >
            {section.message.text}
          </Typography>
          <Button
            data-testid="agents-close"
            size="small"
            color="inherit"
            onClick={section.actions.close}
          >
            {tr('agents.close')}
          </Button>
        </Stack>
      </DialogContent>
    </Dialog>
  )
}
