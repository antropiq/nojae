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

import { useCallback, useRef, useState } from 'react'
import { Box, Stack } from '@mui/material'

import { useChatStore } from '../../../store/chat'
import type { ChatImage } from '../../../shared/domain/chat-message'
import { useAutoScroll } from '../../../shared/hooks/use-auto-scroll'
import { ImageLightbox } from './ImageLightbox'
import { MessageCard } from './MessageCard'

export function MessageList() {
  // The transcript reference is what the store replaces on every flush, so this
  // component re-renders on a flush — and only it: the cards below subscribe to
  // their own message by id. The same value is what the auto-scroll re-anchors
  // on. The composer's draft, its images and its staged rows are not in this box,
  // so they change neither the pane's height nor what it scrolls to.
  const transcript = useChatStore((state) => state.messages)
  const panelRef = useRef<HTMLDivElement>(null)
  const { onScroll } = useAutoScroll(panelRef, transcript)

  const [preview, setPreview] = useState<ChatImage | null>(null)
  const openPreview = useCallback((image: ChatImage) => setPreview(image), [])

  return (
    <Box
      // The container a spec scopes the transcript's queries to — the pane has
      // no name-bearing role to reach it by, and which card is where is asserted
      // by the card's own ordinal testid.
      data-testid="conversation-panel"
      ref={panelRef}
      aria-label="WorkBench conversation"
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
      </Stack>
      <ImageLightbox image={preview} onClose={() => setPreview(null)} />
    </Box>
  )
}
