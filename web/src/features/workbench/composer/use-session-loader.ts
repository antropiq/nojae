// Loading a session file back into the conversation.
//
// The file describes a conversation, so loading **replaces** the thread: the
// composer's draft, its images and its strip belonged to what it replaced and go
// with it, and the meters start from nothing (keeping the previous total would
// credit these turns with time they never spent).
//
// A loaded conversation counts as started: the hub toggles freeze as after a first
// accepted send. The agent the file names **wins over the tab's memory** — the
// file describes the conversation and `sessionStorage` describes the tab, and the
// more specific one answers a resume — and an unknown id falls back to the list's
// first entry with one notice line, never a silent swap of persona.
//
// The "must not be running" rule lives here, not only on the button: a reply
// streaming owns the thread, and replacing it mid-turn is the one thing the user
// did not ask for.

import { useCallback } from 'react'

import { i18n } from '../../../shared/i18n'
import { emptyAssistant, nextMessageId, useChatStore } from '../../../store/chat'
import { useComposerStore } from '../../../store/composer'
import { useHubStore } from '../../../store/hubs'
import { useAgentsStore } from '../../../store/agents'
import { sessionAgentMode } from '../../../shared/domain/agent-rules'
import type { AgentRow, AgentsPayload } from '../../../shared/api/schema/agents'
import type { ChatMessage } from '../../../shared/domain/chat-message'
import type { LoadedSession } from './session-file'

/**
 * The thread a loaded file describes, in the shape the transcript renders.
 *
 * A restored reply carries its thinking flows as the panel timeline and nothing
 * else: the badges, the tool loop's position and every measured figure start
 * zeroed, because the browser never saw the turn that produced them.
 */
export function loadedMessages(session: LoadedSession): ChatMessage[] {
  return session.messages.map((turn) => {
    const id = nextMessageId()
    if (turn.role === 'user') {
      return {
        id,
        role: 'user',
        raw: turn.content,
        streaming: false,
        images: turn.images,
      }
    }
    return {
      ...emptyAssistant(id),
      raw: turn.content,
      images: turn.images,
      streaming: false,
      blocks: turn.reasoning.map((text) => ({ kind: 'reasoning' as const, text })),
      // A loaded question is never pending: a pending question is a live stream's
      // fact and does not outlive its stream. The id is local — nothing can answer
      // this one any more.
      interactions: turn.interactions.map((asked, index) => ({
        id: `${id}-asked-${index}`,
        question: asked.question,
        options: asked.options,
        state: 'record' as const,
        ...(asked.answer ? { answer: asked.answer } : {}),
        // The file's number is already an index into this turn's text, which is the
        // string the flow is drawn against.
        ...(asked.position === undefined ? {} : { position: asked.position }),
      })),
    }
  })
}

/**
 * The load's one verb. It answers whether the thread was replaced, so the caller
 * can say what happened where the user asked for it.
 */
export function applySession(
  session: LoadedSession,
  { agents, rows }: { agents: AgentsPayload | undefined; rows: readonly AgentRow[] },
): boolean {
  if (useChatStore.getState().busy()) {
    useChatStore.setState({ error: i18n.t('workbench.composer.cannotLoadBusy') })
    return false
  }
  const messages = loadedMessages(session)
  useChatStore.setState({
    messages,
    error: null,
    // A loaded conversation replaces the one the meters measured.
    session: { startedAt: 0, spentMs: 0, agentMode: null },
    turn: null,
    endpointWait: null,
    pausePending: false,
  })
  // The strip belonged to the conversation this file replaced, and a staged
  // message never travels in either direction.
  useComposerStore.getState().clear()
  if (messages.length) useHubStore.getState().lock()
  else void useHubStore.getState().loadAll()

  const resolved = sessionAgentMode(rows, session.agentMode, agents !== undefined)
  useAgentsStore.setState({ notice: resolved.notice })
  const store = useAgentsStore.getState()
  if (resolved.current) store.select(resolved.current, rows)
  else if (!store.current) store.adopt(rows)
  return true
}

export function useSessionLoader({
  agents,
  rows,
}: {
  agents: AgentsPayload | undefined
  rows: readonly AgentRow[]
}) {
  return useCallback(
    (session: LoadedSession) => applySession(session, { agents, rows }),
    [agents, rows],
  )
}
