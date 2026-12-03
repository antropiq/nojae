import { beforeEach, describe, expect, it, vi } from 'vitest'

import { useChatStore } from '../src/store/chat'
import {
  DONE,
  chatResponse,
  chatPosts,
  hangUntilAborted,
  resetChat,
  stubRoutes,
  userTurn,
  workspaceOf,
} from './support/chat-harness'
import { withWorkspace } from '../src/shared/api/client'
import { useWorkspaceStore } from '../src/store/workspace'

// ---------------------------------------------------------------------------
// A chat turn is about **this tab's** folder.
//
// The change is one line — the turn opens its request through `withWorkspace` —
// and this suite is the reason that line is load-bearing: the server answers the
// system prompt's project-instructions block, and roots the agent's tools, from
// the folder the request names. Two tabs on two folders must therefore produce two
// requests naming two folders, and Pause must reach the reply of the tab that
// pressed it.
//
// The stream's own behaviour is untouched and stays asserted where it always was:
// same body, same SSE frames, same cancellation-on-disconnect, and a paused reply
// still ends on its own `pause_ack`.
// ---------------------------------------------------------------------------

const chat = () => useChatStore.getState()

function pointTabAt(root: string): string {
  useWorkspaceStore.setState({ workspace: root, field: root })
  return root
}

async function typeAndSend(text: string) {
  await chat().send({ userMessages: [userTurn(text)], agentMode: 'code' })
}

beforeEach(() => {
  resetChat()
})

describe('a turn names the folder its tab is on', () => {
  it('posts the request with the tab workspace on the URL', async () => {
    const root = pointTabAt('/w/workspace-a')
    const calls = stubRoutes({ onChat: () => chatResponse(DONE) })
    await typeAndSend('hello')

    const posts = chatPosts(calls)
    expect(posts).toHaveLength(1)
    const [post] = posts
    expect(post?.url).toBe(withWorkspace('/api/chat', root))
    expect(workspaceOf(post?.url ?? '')).toBe(root)
    // The field is a query parameter, never a body field: the body is exactly what
    // it was before this task.
    const body = post?.body as { messages: { content: string }[]; workspace?: string }
    expect('workspace' in body).toBe(false)
    expect(body.messages.at(-1)?.content).toBe('hello')
  })

  it('two tabs on two folders send two different requests', async () => {
    const calls = stubRoutes({ onChat: () => chatResponse(DONE) })

    pointTabAt('/w/workspace-a')
    await typeAndSend('from A')
    pointTabAt('/w/workspace-b')
    await typeAndSend('from B')

    const folders = chatPosts(calls).map((call) => workspaceOf(call.url))
    expect(folders).toEqual(['/w/workspace-a', '/w/workspace-b'])
  })

  it('a tab with no folder yet sends no field at all', async () => {
    const calls = stubRoutes({ onChat: () => chatResponse(DONE) })
    await typeAndSend('boot')

    const [post] = chatPosts(calls)
    expect(post?.url).toBe('/api/chat')
    expect(workspaceOf(post?.url ?? '')).toBe('')
  })

  it('Pause carries the same field, so it reaches this tab reply', async () => {
    const root = pointTabAt('/w/workspace-a')
    const calls = stubRoutes({ onChat: (init) => hangUntilAborted(init) })
    const turn = chat().send({ userMessages: [userTurn('ask')], agentMode: 'code' })
    await vi.waitFor(() => expect(chat().phase).toBe('waiting'))

    await chat().pause()

    const pauses = calls.filter((call) => call.url.startsWith('/api/chat/pause'))
    expect(pauses).toHaveLength(1)
    expect(pauses[0]?.url).toBe(withWorkspace('/api/chat/pause', root))
    expect(workspaceOf(pauses[0]?.url ?? '')).toBe(root)

    chat().stop()
    await turn
  })

  it('a task turn names the folder its lot pinned instead', async () => {
    pointTabAt('/w/workspace-a')
    const calls = stubRoutes({ onChat: () => chatResponse(DONE) })

    await chat().send({
      userMessages: [userTurn('one task')],
      history: [{ role: 'user', content: 'one task' }],
      agentMode: 'code',
      workspace: '/w/task-folder',
    })

    const [post] = chatPosts(calls)
    expect(workspaceOf(post?.url ?? '')).toBe('/w/task-folder')
  })
})
