import { useEffect } from 'react'

import {
  inferenceRunning,
  type BatchActivityState,
  type ChatPhaseState,
} from '../domain/inference-state'
import { workspaceLabel } from '../domain/workspace-label'

// The browser tab is the only thing visible while the app's tab is in the
// background, so it carries the two things worth reading there: which folder this
// tab works on, and whether a reply is in flight — ⚡ in front while an inference
// runs, ✨ when none does.
//
// The app's own name is read once, at import time, so it is the text index.html
// states; the leading-glyph strip guards a hot reload, where document.title may
// already hold a prefix written by the previous instance of this module.
const APP_TITLE = document.title.replace(/^(?:[⚡✨]\s*)*/, '')

/** The title a given folder and inference state produce. */
export function tabTitle(workspace: string, running: boolean): string {
  const name = workspace ? workspaceLabel(workspace) : APP_TITLE
  return running ? `⚡ ${name}` : `✨ ${name}`
}

/**
 * Mirrors this tab's folder and inference state into the tab title. Deliberately
 * two states only, since a background tab is read at a glance — and it reads the
 * same predicate as the chime, so the glyph and the sound cannot disagree.
 */
export function useTabTitle({
  chat,
  batch,
  workspace,
}: {
  chat: ChatPhaseState
  batch: BatchActivityState
  workspace: string
}) {
  const running = inferenceRunning({ chat, batch })

  useEffect(() => {
    document.title = tabTitle(workspace, running)
  }, [workspace, running])
}
