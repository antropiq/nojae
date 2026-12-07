// The dialog's **one message band**, which is where the store-level question is
// printed: is the settings store usable, and does it hold at least one model?
//
// There is no settings file any more, so there is no per-workspace file block to
// draw above the fields. What the store answers is two findings and one sentence
// each, and both come out of the band at the bottom:
//
//   * an **unusable** store is answered by the server's own sentence, shown
//     verbatim and translated nowhere — the dialog adds no words of its own to a
//     path it did not name, so a client can never print a path or a name the
//     server did not give it;
//   * a usable store with **no model** in it is the dialog's own sentence, because
//     there is no server sentence for a store that is perfectly readable and
//     simply empty.
//
// Which of the two — and which of the section lines the same band also carries —
// is `messageFor`'s answer (`shared/domain/connection-rules`). This file renders
// that answer and chooses nothing: the band is one slot that is always there, so
// filling or emptying it reflows nothing and no sentence can push a control out of
// place.
//
// The band is **not** a place to put the working location: the folder belongs to
// the tab and lives in the app bar's field. Nothing here reads a workspace value or
// spells one as a setting.

import { Button, Stack, Typography } from '@mui/material'
import { useTranslation } from '../../../shared/i18n'

import type { BandMessage } from '../../../shared/domain/connection-rules'

/** The band's line, and the one verb the user can act on from it. Which line that
 * is — the store's sentence, the empty-catalogue sentence, or the cross-store one
 * that brings its own button — is `messageFor`'s answer, chosen here by nothing.
 *
 * `Close` is not this component's: the band is what the dialog *says*, and the
 * footer's verb is what the dialog *does*. */
export function WorkspaceNotice({
  message,
  onRequestAgentModes,
}: {
  message: BandMessage
  onRequestAgentModes: () => void
}) {
  const { t } = useTranslation()
  return (
    // One row, always the same height: the verb sits **beside** the sentence rather
    // than under it, so the line that brings it cannot make the band taller and move
    // `Close`. The text keeps the width it needs and wraps inside it.
    <Stack direction="row" spacing={1} sx={{ flex: 1, minWidth: 0, alignItems: 'center' }}>
      <Typography
        data-testid="settings-message"
        component="p"
        variant="body2"
        role={message.role}
        aria-live="polite"
        sx={{ m: 0, minWidth: 0 }}
      >
        {message.text}
      </Typography>
      {message.action === 'agentModes' ? (
        <Button data-testid="settings-message-action" size="small" onClick={onRequestAgentModes}>
          {t('settings.assignOne')}
        </Button>
      ) : null}
    </Stack>
  )
}
