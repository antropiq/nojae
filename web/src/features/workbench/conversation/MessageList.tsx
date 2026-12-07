// The transcript: conversation order, one card per message.
//
// The list is the part that re-renders on a flush, and the cards are not: each
// one subscribes to its own message by id (see `MessageCard`) and is memoised,
// so a token landing in one reply costs that card and nothing else. Virtualising
// nothing yet — the transcript is a conversation, not a log.
//
// The pane is also where the lightbox lives: an image is opened from the card
// that carries it, and which image is open is view state, so it stays here and
// never reaches a store.
//
// The draft the user is writing, and the stack of messages staged ahead of it, are
// drawn here too, as the last things in the flow (see `StagedPreview` and
// `DraftPreview`): they are the turn that is about to be sent, so they read in the
// place it will take. Neither is a card and neither ever reaches `messages`.

import { useCallback, useRef, useState } from 'react'
import { Box, Stack } from '@mui/material'

import { useTranslation } from '../../../shared/i18n'
import { useChatStore } from '../../../store/chat'
import { useComposerStore } from '../../../store/composer'
import type { ChatImage } from '../../../shared/domain/chat-message'
import { useAutoScroll } from '../../../shared/hooks/use-auto-scroll'
import { DraftPreview } from './DraftPreview'
import { ImageLightbox } from './ImageLightbox'
import { MessageCard } from './MessageCard'
import { StagedPreview } from './StagedPreview'

export function MessageList() {
  const { t } = useTranslation()
  // The transcript reference is what the store replaces on every flush, so this
  // component re-renders on a flush — and only it: the cards below subscribe to
  // their own message by id. The same value is what the auto-scroll re-anchors
  // on, together with the two composer surfaces drawn in this box: the staged
  // rows and the draft preview. The pending images stay in the composer.
  const transcript = useChatStore((state) => state.messages)
  const draftPreview = useComposerStore((state) => state.previewRaw)
  const stagedCount = useComposerStore((state) => state.staged.length)
  const panelRef = useRef<HTMLDivElement>(null)
  const { onScroll } = useAutoScroll(panelRef, [transcript, draftPreview, stagedCount])

  const [preview, setPreview] = useState<ChatImage | null>(null)
  const openPreview = useCallback((image: ChatImage) => setPreview(image), [])

  return (
    <Box
      // The container a spec scopes the transcript's queries to — the pane has
      // no name-bearing role to reach it by, and which card is where is asserted
      // by the card's own ordinal testid.
      data-testid="conversation-panel"
      ref={panelRef}
      aria-label={t('workbench.conversation.panelLabel')}
      onScroll={onScroll}
      sx={{ flex: 1, minHeight: 0, overflowY: 'auto' }}
    >
      <Stack spacing={1} sx={{ p: 1 }}>
        {transcript.map((message, index) => (
          <MessageCard
            key={message.id}
            messageId={message.id}
            ordinal={index + 1}
            onPreview={openPreview}
          />
        ))}
        <StagedPreview />
        <DraftPreview />
      </Stack>
      <ImageLightbox image={preview} onClose={() => setPreview(null)} />
    </Box>
  )
}
