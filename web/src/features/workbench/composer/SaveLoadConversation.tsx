// The session file round-trip the composer offers: save the thread as JSON, load
// one back.
//
// Both verbs answer about the **thread**, never about the composer: a staged
// message never travels in either direction, and loading is a replacement rather
// than an addition. The file's shape and its rules are `session-file.ts`'s; this
// component only holds the two file handles and the picker.
//
// An oversized file is refused **before it is read**, so a stray blob cannot
// freeze the tab inside JSON.parse. Loading asks once, through the browser's own
// confirm, because it throws away a conversation the user may not have saved.

import { useCallback, useRef, type ChangeEvent } from 'react'
import { IconButton } from '@mui/material'
import DownloadOutlinedIcon from '@mui/icons-material/DownloadOutlined'
import UploadOutlinedIcon from '@mui/icons-material/UploadOutlined'

import { useTranslation } from '../../../shared/i18n'
import { humanFileSize } from '../../../shared/api/schema/chat'
import { useChatStore } from '../../../store/chat'
import {
  conversationJson,
  MAX_SESSION_FILE_BYTES,
  parseSessionFile,
  sessionFileName,
  type LoadedSession,
} from './session-file'

export interface SaveLoadConversationProps {
  /** The composer is shut: a reply streams, or a lot owns the conversation. */
  locked: boolean
  /** There is nothing to save or copy while a lot runs. */
  hasThread: boolean
  /** The agent the thread was written by, or null when the list is not loaded. */
  agentMode: string | null
  /** A loaded session's agent, judged against the loaded list by the caller. */
  onLoadSession: (session: LoadedSession) => void
}

export function SaveLoadConversation({
  locked,
  hasThread,
  agentMode,
  onLoadSession,
}: SaveLoadConversationProps) {
  const { t } = useTranslation()
  const sessionInputRef = useRef<HTMLInputElement>(null)
  const canSave = hasThread && !locked

  const saveSession = useCallback(() => {
    if (!canSave) return
    const file = conversationJson(useChatStore.getState().messages, agentMode)
    const blob = new Blob([JSON.stringify(file, null, 2)], { type: 'application/json' })
    const url = URL.createObjectURL(blob)
    const link = document.createElement('a')
    link.href = url
    // The browser's native Save-As lets the user rename it from here.
    link.download = sessionFileName()
    document.body.appendChild(link)
    link.click()
    document.body.removeChild(link)
    URL.revokeObjectURL(url)
    useChatStore.setState({ error: null })
  }, [canSave, agentMode])

  const onSessionFilePicked = useCallback(
    async (event: ChangeEvent<HTMLInputElement>) => {
      const input = event.target
      const file = input.files?.[0]
      // Reset so picking the same file again still fires the change event.
      input.value = ''
      if (!file || locked) return
      if (file.size > MAX_SESSION_FILE_BYTES) {
        useChatStore.setState({
          error: t('workbench.composer.sessionTooLarge', {
            size: humanFileSize(file.size),
            max: humanFileSize(MAX_SESSION_FILE_BYTES),
          }),
        })
        return
      }
      let text: string
      try {
        text = await file.text()
      } catch {
        useChatStore.setState({ error: t('workbench.composer.sessionUnreadable') })
        return
      }
      let parsed: LoadedSession
      try {
        parsed = parseSessionFile(text)
      } catch (exc) {
        useChatStore.setState({
          error: t('workbench.composer.cannotLoad', {
            detail: exc instanceof Error ? exc.message : String(exc),
          }),
        })
        return
      }
      if (
        useChatStore.getState().messages.length > 0 &&
        !window.confirm(t('workbench.composer.replaceConfirm'))
      ) {
        return
      }
      onLoadSession(parsed)
    },
    [locked, onLoadSession, t],
  )

  return (
    <>
      <input
        ref={sessionInputRef}
        data-testid="composer-session-input"
        type="file"
        accept="application/json,.json"
        tabIndex={-1}
        aria-hidden="true"
        style={{ display: 'none' }}
        onChange={(event) => void onSessionFilePicked(event)}
      />
      <IconButton
        data-testid="composer-save-session"
        size="small"
        disabled={!canSave}
        aria-label={t('workbench.composer.saveSessionAria')}
        title={t('workbench.composer.saveSessionTitle')}
        onClick={saveSession}
      >
        <DownloadOutlinedIcon fontSize="small" />
      </IconButton>
      <IconButton
        data-testid="composer-load-session"
        size="small"
        disabled={locked}
        aria-label={t('workbench.composer.loadSessionAria')}
        title={t('workbench.composer.loadSessionTitle')}
        onClick={() => sessionInputRef.current?.click()}
      >
        <UploadOutlinedIcon fontSize="small" />
      </IconButton>
    </>
  )
}
