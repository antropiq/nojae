// One reply's own copy button.
//
// The composer carries a different button, which copies the whole conversation;
// this one copies **this** reply, as the model wrote it — the sentinel-free text
// `shared/domain/message-clipboard.ts` answers. The states are the current
// component's: idle, then a confirmation that goes quiet by itself, or an honest
// failure when the browser refused.
//
// Half-visible at rest is styling; the affordance, the wording and the timer are
// the behaviour, and they are what a spec asserts.

import { useEffect, useRef, useState } from 'react'
import { IconButton, type IconButtonProps } from '@mui/material'
import CheckOutlinedIcon from '@mui/icons-material/CheckOutlined'
import ContentCopyOutlinedIcon from '@mui/icons-material/ContentCopyOutlined'

import { useTranslation } from '../../../shared/i18n'
import { copyText } from '../../../shared/domain/clipboard'

/** How long the confirmation stays before the chip goes quiet. */
export const COPY_FEEDBACK_MS = 1500

type CopyState = 'idle' | 'copied' | 'failed'

// Catalogue keys: the chip's title per state.
const TITLE: Record<CopyState, string> = {
  idle: 'workbench.conversation.copyIdle',
  copied: 'workbench.conversation.copyDone',
  failed: 'workbench.conversation.copyFailed',
}

export interface CopyChipProps extends Omit<IconButtonProps, 'onClick' | 'children'> {
  /** The reply as the model wrote it, sentinels removed. */
  text: string
}

export function CopyChip({ text, ...iconButton }: CopyChipProps) {
  const { t } = useTranslation()
  const [state, setState] = useState<CopyState>('idle')
  const canCopy = text.trim().length > 0

  // The timer belongs to the chip, and a re-click restarts it rather than
  // stacking confirmations that would each reset the label on their own schedule.
  const timer = useRef<ReturnType<typeof setTimeout> | null>(null)
  useEffect(
    () => () => {
      if (timer.current) clearTimeout(timer.current)
    },
    [],
  )

  async function copy() {
    if (!canCopy) return
    const ok = await copyText(text)
    setState(ok ? 'copied' : 'failed')
    if (timer.current) clearTimeout(timer.current)
    timer.current = setTimeout(() => setState('idle'), COPY_FEEDBACK_MS)
  }

  return (
    <IconButton
      size="small"
      className="message-copy"
      data-testid="message-copy"
      disabled={!canCopy}
      aria-label={
        state === 'copied'
          ? t('workbench.conversation.replyCopied')
          : t('workbench.conversation.copyAria')
      }
      title={t(TITLE[state])}
      onClick={() => void copy()}
      {...iconButton}
    >
      {state === 'copied' ? (
        <CheckOutlinedIcon fontSize="small" />
      ) : (
        <ContentCopyOutlinedIcon fontSize="small" />
      )}
    </IconButton>
  )
}
