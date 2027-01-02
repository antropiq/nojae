// One message of the transcript, and the only thing that re-renders when it
// changes.
//
// The card subscribes to **its own** message by id: the store publishes a new
// transcript array on every flush, but only the streaming reply's object is new
// in it, so a token reaching this selector leaves every neighbour's reference —
// and therefore its render — alone.
//
// What the two roles carry is the current view's, unchanged in substance:
//
//   * a user turn: its own text, and one thumbnail per image it was sent with —
//     images belong to *their* message, never to the pane;
//   * an assistant reply: its text, the copy chip (one per reply, none on a
//     user turn), and the captions that say why the reply stopped — a server cut
//     is a fault, the user's interruption is not, and both keep their fragment.

import { memo } from 'react'
import { Box, IconButton, Paper, Stack, Typography } from '@mui/material'
import AccountCircleOutlinedIcon from '@mui/icons-material/AccountCircleOutlined'
import EditOutlinedIcon from '@mui/icons-material/EditOutlined'
import ErrorOutlineOutlinedIcon from '@mui/icons-material/ErrorOutlineOutlined'
import PauseOutlinedIcon from '@mui/icons-material/PauseOutlined'

import { useTranslation } from '../../../shared/i18n'
import { useChatStore } from '../../../store/chat'
import { lastUserGroupStart, replyFlow } from '../../../shared/domain/chat-message'
import { messageClipboardText } from '../../../shared/domain/message-clipboard'
import { type ChatImage, type InteractionEntry } from '../../../shared/domain/chat-message'
import { editLastGroup } from '../composer/use-composer-staging'
import { CopyChip } from './CopyChip'
import { InteractionDismissChip, InteractionPanel } from './InteractionPanel'
import { MarkdownStream } from './MarkdownStream'

export interface MessageCardProps {
  /** The handle the subscription is made on. Positions are not handles. */
  messageId: string
  /** 1-based place in the transcript, carried by the testid a spec asserts on. */
  ordinal: number
  /** Ask the pane to show this image full-size. */
  onPreview: (image: ChatImage) => void
}

export const MessageCard = memo(function MessageCard({
  messageId,
  ordinal,
  onPreview,
}: MessageCardProps) {
  const { t } = useTranslation()
  const message = useChatStore((state) => state.messages.find((row) => row.id === messageId))
  // The group gesture draws on the group's **first** message and nowhere else, so it
  // is discoverable at the start of the run. The selected value is a boolean, so a
  // streamed token — which cannot move the group's start — costs this card nothing.
  const startsLastGroup = useChatStore(
    (state) => lastUserGroupStart(state.messages) + 1 === ordinal,
  )
  // A reply in flight, or a lot holding the conversation, owns the thread: pulling
  // messages out of it mid-turn is not a gesture the user can undo.
  const busy = useChatStore((state) => state.busy())
  // The caption's other half: a streaming reply with no text yet is also what a
  // wait on the endpoint looks like, and the two must not be confusable. The
  // composer strip already carries the one line naming the wait, so the card
  // suppresses its caption rather than rewording it. Scoped to this turn's
  // reply, so a wait frame cannot re-render a card that is not in the turn.
  const waitInProgress = useChatStore(
    (state) => state.endpointWait !== null && state.turn?.id === messageId,
  )

  if (!message) return null

  if (message.role === 'user') {
    return (
      <Paper
        variant="outlined"
        data-testid={`message-card-${ordinal}`}
        sx={{ p: 1, bgcolor: 'background.default', borderColor: 'divider' }}
      >
        <Stack direction="row" spacing={1} sx={{ alignItems: 'flex-start' }}>
          {/* The turn's mark, and nothing to act on: the old view drew it as a
              chip, not a button, and a button that does nothing is a trap. */}
          <Box sx={{ pt: 0.25, color: 'text.secondary' }} aria-hidden="true">
            <AccountCircleOutlinedIcon fontSize="small" />
          </Box>
          {/* The gesture returns the whole unanswered group to the strip, so it draws
              on the group's first message and says what it does rather than claiming
              to touch one message. */}
          {startsLastGroup && !busy ? (
            <IconButton
              size="small"
              data-testid="message-edit-last"
              aria-label={t('workbench.conversation.editLastLabel')}
              title={t('workbench.conversation.editLastTitle')}
              onClick={() => editLastGroup(useChatStore.getState().busy())}
              sx={{ p: 0.25, mr: 0.5, verticalAlign: 'top' }}
            >
              <EditOutlinedIcon fontSize="small" />
            </IconButton>
          ) : null}
          <Box sx={{ minWidth: 0, flex: 1 }}>
            {message.images.map((image, index) => (
              <IconButton
                key={`${image.name}-${index}`}
                size="small"
                aria-label={t('workbench.conversation.viewImage', { name: image.name })}
                title={t('workbench.conversation.viewImage', { name: image.name })}
                onClick={() => onPreview(image)}
                sx={{ p: 0.25, mr: 0.5, verticalAlign: 'top' }}
              >
                <Box
                  component="img"
                  src={image.dataUrl}
                  alt={image.name}
                  loading="lazy"
                  sx={{ width: 56, height: 56, objectFit: 'cover', borderRadius: 1 }}
                />
              </IconButton>
            ))}
            {message.raw ? <MarkdownStream raw={message.raw} sx={{ '& p': { m: 0 } }} /> : null}
          </Box>
        </Stack>
      </Paper>
    )
  }

  // The question the corner X acts on, read once so the chip and its gesture
  // cannot disagree about which one it is.
  const question = lastQuestion(message)

  return (
    <Paper
      data-testid={`message-card-${ordinal}`}
      sx={{
        p: 1.5,
        position: 'relative',
        bgcolor: 'background.paper',
        border: '1px solid',
        borderColor: 'divider',
        // The reply's own copy affordance: quiet at rest, and it answers the
        // pointer the moment the card does. The hook is a plain class, not the
        // testid — a testid is a contract with the specs and must not be what a
        // style hangs on.
        '&:hover .message-copy, &:focus-within .message-copy': {
          opacity: 1,
        },
      }}
    >
      {/* The corner pair: the X sits immediately left of the copy chip and answers
          the pointer the same way it does. A reply that asked nothing carries the
          copy chip alone. */}
      <InteractionDismissChip
        entry={question}
        onDismiss={() => dismissQuestion(messageId, question)}
      />
      <CopyChip
        text={messageClipboardText(message)}
        sx={{ position: 'absolute', top: 0.5, right: 0.5, opacity: 0.4 }}
      />
      {/* The reply as one flow: a piece of its text, the question asked at that
          place, the text the round wrote after the answer. The order is the pure
          rule's alone, and the slicing is for drawing only — the reply's own text
          is still the one string everything else reads. */}
      {replyFlow(message.raw, message.interactions).map((piece, index) =>
        piece.kind === 'panel' ? (
          <InteractionPanel
            key={piece.entry.id}
            entry={piece.entry}
            onAnswer={(label) => answerQuestion(messageId, piece.entry, label)}
          />
        ) : piece.text.trim() ? (
          <MarkdownStream key={`text-${index}`} raw={piece.text} mermaid />
        ) : null,
      )}
      {message.truncated ? (
        <Caption tone="error" icon>
          {t('workbench.conversation.cutShort')}
        </Caption>
      ) : null}
      {message.paused ? (
        <Caption tone="info" icon>
          {t('workbench.conversation.paused')}
        </Caption>
      ) : null}
      {message.streaming && !message.raw && !waitInProgress ? (
        <Caption tone="muted">{t('workbench.conversation.thinking')}</Caption>
      ) : null}
    </Paper>
  )
})

/** The reply's question the corner X acts on: its last one still on screen. There
 * is at most one pending question per reply, since the turn waits inside it. */
function lastQuestion(message: { interactions: InteractionEntry[] }): InteractionEntry | undefined {
  const onScreen = message.interactions.filter((entry) => entry.state !== 'dismissed')
  return onScreen.length ? onScreen[onScreen.length - 1] : undefined
}

// The panel's two gestures leave the card here. The card holds no interaction
// state: the request, the entry's new state and the composer's focus are the
// conversation's own.
function answerQuestion(messageId: string, entry: InteractionEntry, label: string): void {
  void useChatStore.getState().answerInteraction(messageId, entry.id, label)
}

function dismissQuestion(messageId: string, entry?: InteractionEntry): void {
  if (!entry) return
  void useChatStore.getState().dismissInteraction(messageId, entry.id)
}

// A caption about the turn, announced as a status: it appears when the reply
// ends, and the user may not be looking at it when it does.
function Caption({
  children,
  tone,
  icon = false,
}: {
  children: string
  tone: 'error' | 'info' | 'muted'
  icon?: boolean
}) {
  const color = tone === 'error' ? 'error.main' : tone === 'info' ? 'info.main' : 'text.secondary'
  return (
    <Stack direction="row" spacing={0.75} role="status" sx={{ mt: 1, alignItems: 'center' }}>
      {icon ? (
        tone === 'error' ? (
          <ErrorOutlineOutlinedIcon fontSize="small" sx={{ color }} />
        ) : (
          <PauseOutlinedIcon fontSize="small" sx={{ color }} />
        )
      ) : null}
      <Typography variant="body2" sx={{ color }}>
        {children}
      </Typography>
    </Stack>
  )
}
