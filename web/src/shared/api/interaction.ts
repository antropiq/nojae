// The one request the interaction panel makes: the click that answers a parked reply.
//
// It rides the seam the Pause request already uses — this folder as a query field,
// this tab's session as a header — so a sibling tab cannot answer another tab's
// question, and a tab with no session id posts nothing at all.
//
// It lives apart from the chat store so that store stays about the turn's
// lifecycle: this module spells the request and nothing else. No path and no
// header of its own, and no retry — a write that timed out in transit may already
// have settled the question.

import { apiSend, withWorkspace } from './client'
import { sessionHeaders, sessionRefusal, tabSessionId } from './tab-session'

/** The option the user clicked, as the answer the parked turn is offered back. */
export async function answerParkedQuestion(
  workspace: string,
  questionId: string,
  label: string,
): Promise<void> {
  await postAnswer(workspace, { questionId, label })
}

/** The panel's **X**: the user picked none of the options and will type instead. */
export async function dismissParkedQuestion(workspace: string, questionId: string): Promise<void> {
  await postAnswer(workspace, { questionId, dismiss: true })
}

async function postAnswer(workspace: string, body: Record<string, unknown>): Promise<void> {
  // No session id: the request would address no turn, so it is refused here as
  // the pause request refuses one.
  const session = await tabSessionId()
  if (!session) throw new Error(sessionRefusal())
  await apiSend(withWorkspace('/api/chat/answer', workspace), body, 'POST', sessionHeaders(session))
}
