import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

import { useChatStore, type AssistantMessage } from '../src/store/chat'
import {
  chatPosts,
  chatResponse,
  frame,
  resetChat,
  stubRoutes,
  token,
  toolCall,
  toolResult,
  userTurn,
  DONE,
} from './support/chat-harness'

// ---------------------------------------------------------------------------
// What the store does with the frames of a repaired round. The server keeps a
// text-written tool call out of the answer, reports it as a `bad` tool call and
// carries on (the backend's own suite covers that half); this file pins the
// client's: the badge is marked as bad, its failure flips it, and the call's
// markup never lands in the conversation's raw text.
// ---------------------------------------------------------------------------

const chat = () => useChatStore.getState()

// The frames of one repaired reply: the bad call, its failed result, then the
// answer the model produced after it was corrected.
function repairedReply() {
  return [
    toolCall('bad-tool-call', 'read_files', { bad: true, server: '', argsPreview: '' }),
    toolResult('bad-tool-call', false, 'did not succeed'),
    token('Recovered.'),
    DONE,
  ].join('')
}

async function sendOne(frames: string) {
  stubRoutes({ onChat: () => chatResponse(frames) })
  await chat().send({ userMessages: [userTurn('read AGENTS.md')], agentMode: 'code' })
}

function lastAssistant(): AssistantMessage | undefined {
  const messages = chat().messages
  const message = messages[messages.length - 1]
  return message && message.role === 'assistant' ? message : undefined
}

function toolBadge() {
  const block = lastAssistant()?.blocks.find((entry) => entry.kind === 'tool')
  return block && block.kind === 'tool' ? block.tool : undefined
}

beforeEach(() => {
  resetChat()
})

afterEach(() => {
  vi.unstubAllGlobals()
  resetChat()
})

describe('a bad tool call in the reply', () => {
  it('lands in the timeline marked as bad', async () => {
    await sendOne(repairedReply())
    expect(toolBadge()?.bad).toBe(true)
    expect(toolBadge()?.tool).toBe('read_files')
  })

  it('flips to the failed state its result reports', async () => {
    await sendOne(repairedReply())
    expect(toolBadge()?.state).toBe('error')
    expect(toolBadge()?.resultPreview).toBe('did not succeed')
  })

  it('leaves no markup in the conversation text', async () => {
    await sendOne(repairedReply())
    const raw = lastAssistant()?.raw ?? ''
    // The tool icon's line sentinel prefixes the post-tool answer (unchanged
    // behaviour); what must be absent is the call's markup itself.
    expect(raw).toContain('Recovered.')
    expect(raw).not.toContain('tool_call')
    expect(raw).not.toContain('read_files')
  })

  it('reports a connector call as not bad', async () => {
    // The same frames without `bad`: an ordinary call must not be relabelled.
    const frames = [
      toolCall('c1', 'read_file', { server: 'fedit' }),
      toolResult('c1', true, 'ok'),
      token('done'),
      DONE,
    ].join('')
    await sendOne(frames)
    expect(toolBadge()?.bad).toBe(false)
    expect(toolBadge()?.state).toBe('ok')
  })

  it('keeps the whole arguments and result beside their previews', async () => {
    // The previews are cut for the badge's hover; the copy button reads the whole
    // text the frames also carry.
    const frames = [
      toolCall('c1', 'read_file', {
        server: 'fedit',
        argsPreview: '{"path": "a.ts"}\n... [truncated]',
        args: '{"path": "a.ts", "start": 1, "end": 9000}',
      }),
      toolResult(
        'c1',
        true,
        'first lines\n... [truncated]',
        'first lines\nand the rest of the file',
      ),
      token('done'),
      DONE,
    ].join('')
    await sendOne(frames)
    expect(toolBadge()?.args).toBe('{"path": "a.ts", "start": 1, "end": 9000}')
    expect(toolBadge()?.result).toBe('first lines\nand the rest of the file')
  })

  it('carries the server’s tool-loop position for the gauge', async () => {
    await sendOne(repairedReply())
    expect(lastAssistant()?.mcpIteration).toBe(1)
    expect(lastAssistant()?.mcpMax).toBe(25)
  })

  it('never leaves a badge stuck on running when the turn reaches no result', async () => {
    // The stream ends after the call: no `tool_result` will arrive, so the
    // end-of-turn fallback closes the badge off.
    await sendOne(toolCall('c9', 'slow', { server: 'fedit' }))
    const badge = lastAssistant()?.tools.find((tool) => tool.id === 'c9')
    expect(badge?.state).toBe('error')
  })

  it('posts the turn once, whatever the tool loop held', async () => {
    const calls = stubRoutes({ onChat: () => chatResponse(repairedReply()) })
    await chat().send({ userMessages: [userTurn('read AGENTS.md')], agentMode: 'code' })
    expect(chatPosts(calls)).toHaveLength(1)
  })

  it('keeps thinking before the badge it belongs after', async () => {
    // A `reasoning_delta` still buffered when the call arrives belongs EARLIER in
    // the timeline, so the tool round flushes it first; the thinking that follows
    // the round opens a second flow.
    const frames = [
      frame('reasoning', {}),
      frame('reasoning_delta', { text: 'thinking' }),
      toolCall('c2', 'read_file', { server: 'fedit' }),
      toolResult('c2', true, 'ok'),
      frame('reasoning_delta', { text: 'after' }),
      DONE,
    ].join('')
    await sendOne(frames)
    const blocks = lastAssistant()?.blocks ?? []
    expect(blocks.map((block) => block.kind)).toEqual(['reasoning', 'tool', 'reasoning'])
    const first = blocks[0]
    expect(first && first.kind === 'reasoning' ? first.text : '').toBe('thinking')
    const last = blocks[2]
    expect(last && last.kind === 'reasoning' ? last.text : '').toBe('after')
  })
})
