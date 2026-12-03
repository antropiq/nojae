import { useEffect } from 'react'

import {
  inferenceRunning,
  type BatchActivityState,
  type ChatPhaseState,
} from '../domain/inference-state'

// The browser tab is the only thing visible while the app's tab is in the
// background, so it carries the one bit that matters there: ⚡ in front of the
// title while an inference runs, ✨ when none does.
//
// The base text is read once, at import time, so the prefix never stacks up;
// the leading-glyph strip guards a hot reload, where document.title may already
// hold a prefix written by the previous instance of this module.
const BASE_TITLE = document.title.replace(/^(?:[⚡✨]\s*)*/, '')

/**
 * Mirrors the inference state into the tab title. Deliberately two states only,
 * since a background tab is read at a glance — and it reads the same predicate
 * as the chime, so the glyph and the sound cannot disagree.
 */
export function useTabTitle({ chat, batch }: { chat: ChatPhaseState; batch: BatchActivityState }) {
  const running = inferenceRunning({ chat, batch })

  useEffect(() => {
    document.title = running ? `⚡ ${BASE_TITLE}` : `✨ ${BASE_TITLE}`
  }, [running])
}
