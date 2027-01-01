import { beforeEach, describe, expect, it, vi } from 'vitest'

import {
  SESSION_HEADER,
  mintTabSession,
  resetTabSession,
  sessionRefusal,
  tabSessionId,
} from '../src/shared/api/tab-session'
import { useChatStore } from '../src/store/chat'
import {
  DONE,
  type RecordedCall,
  chatPosts,
  chatResponse,
  hangUntilAborted,
  jsonResponse,
  resetChat,
  sessionOf,
  stubRoutes,
  userTurn,
} from './support/chat-harness'

// ---------------------------------------------------------------------------
// The tab's session: one id per page load, held in memory only.
//
// The id names the caller, never a location, so it is the thing that lets two
// tabs on one folder each address their own reply. It is minted once at page
// load (one retry absorbs a blip), waits rather than going without the header,
// and is never written to the tab's storage: a reload is a new session.
// ---------------------------------------------------------------------------

const chat = () => useChatStore.getState()

/** Runs a retry's wait on a microtask: these cases count attempts, not seconds. */
function fastRetries(): void {
  vi.spyOn(globalThis, 'setTimeout').mockImplementation(((
    callback: (...args: unknown[]) => void,
  ) => {
    queueMicrotask(() => callback())
    return 0
  }) as unknown as typeof setTimeout)
}

function sessionCalls(calls: RecordedCall[]): RecordedCall[] {
  return calls.filter((call) => call.url.startsWith('/api/session'))
}

function pausePosts(calls: RecordedCall[]): RecordedCall[] {
  return calls.filter((call) => call.url.startsWith('/api/chat/pause'))
}

async function send(text: string): Promise<boolean> {
  return chat().send({ userMessages: [userTurn(text)], agentMode: 'code' })
}

beforeEach(() => {
  resetChat()
})

describe('the mint', () => {
  it('is asked once per page load, however many callers want the id', async () => {
    const calls = stubRoutes()

    const first = await tabSessionId()
    await mintTabSession()
    const second = await tabSessionId()

    expect(first).not.toBeNull()
    expect(second).toBe(first)
    expect(sessionCalls(calls)).toHaveLength(1)
  })

  it('answers a different id on each page load', async () => {
    stubRoutes()
    const first = await tabSessionId()

    // A reload: nothing survives it.
    resetTabSession()
    const second = await tabSessionId()

    expect(first).not.toBeNull()
    expect(second).not.toBeNull()
    expect(second).not.toBe(first)
  })

  it('retries a transport failure exactly once', async () => {
    fastRetries()
    let attempt = 0
    const calls = stubRoutes({
      onSession: () => {
        attempt += 1
        if (attempt === 1) throw new TypeError('Failed to fetch')
        return jsonResponse({ id: '3f2a1c00-0000-4000-8000-00000000000a' })
      },
    })

    await expect(tabSessionId()).resolves.toBe('3f2a1c00-0000-4000-8000-00000000000a')
    expect(sessionCalls(calls)).toHaveLength(2)
  })

  it('does not retry a mint that answered', async () => {
    const calls = stubRoutes()

    await tabSessionId()

    expect(sessionCalls(calls)).toHaveLength(1)
  })

  it('stays without an id when two attempts fail', async () => {
    fastRetries()
    const calls = stubRoutes({
      onSession: () => {
        throw new TypeError('Failed to fetch')
      },
    })

    await expect(tabSessionId()).resolves.toBeNull()
    expect(sessionCalls(calls)).toHaveLength(2)
    // The failure is final: a fresh case is a reload, not a third attempt.
    await expect(tabSessionId()).resolves.toBeNull()
    expect(sessionCalls(calls)).toHaveLength(2)
  })

  it('never writes the id to the tab storage', async () => {
    stubRoutes()

    const id = await tabSessionId()

    expect(id).not.toBeNull()
    expect(window.sessionStorage.length).toBe(0)
    expect(window.localStorage.length).toBe(0)
    expect(JSON.stringify(window.sessionStorage)).not.toContain(String(id))
    expect(JSON.stringify(window.localStorage)).not.toContain(String(id))
  })
})

describe('the header on the two requests that address a reply', () => {
  it('rides on the chat POST and on the Pause POST, and nowhere else', async () => {
    const calls = stubRoutes({ onChat: (init) => hangUntilAborted(init) })
    const turn = send('ask')
    await vi.waitFor(() => expect(chat().phase).not.toBe('idle'))

    await chat().pause()
    await vi.waitFor(() => expect(pausePosts(calls)).toHaveLength(1))
    chat().stop()
    await turn

    const id = await tabSessionId()
    expect(id).not.toBeNull()
    const posts = chatPosts(calls).filter((call) => !call.url.startsWith('/api/chat/pause'))
    expect(posts).toHaveLength(1)
    expect(sessionOf(posts[0] as RecordedCall)).toBe(id)
    expect(sessionOf(pausePosts(calls)[0] as RecordedCall)).toBe(id)

    // No other request carries it: the header names a caller, not a location.
    const carrier = calls.filter((call) => call.headers[SESSION_HEADER])
    expect(carrier.map((call) => call.url)).toEqual([posts[0]?.url, pausePosts(calls)[0]?.url])
  })

  it('a Send issued while the mint is in flight waits for it, then posts once', async () => {
    let release!: () => void
    const gate = new Promise<void>((resolve) => {
      release = resolve
    })
    const calls = stubRoutes({
      onSession: async () => {
        await gate
        return jsonResponse({ id: '3f2a1c00-0000-4000-8000-00000000000b' })
      },
      onChat: () => chatResponse(DONE),
    })

    const turn = send('too fast?')
    // Nothing went out while the mint was pending.
    expect(chatPosts(calls).filter((call) => !call.url.startsWith('/api/chat/pause'))).toHaveLength(
      0,
    )

    release()
    await expect(turn).resolves.toBe(true)

    const posts = chatPosts(calls).filter((call) => !call.url.startsWith('/api/chat/pause'))
    expect(posts).toHaveLength(1)
    expect(sessionOf(posts[0] as RecordedCall)).toBe('3f2a1c00-0000-4000-8000-00000000000b')
  })

  it('a tab whose mint failed twice refuses the Send instead of posting unaddressed', async () => {
    fastRetries()
    const calls = stubRoutes({
      onSession: () => {
        throw new TypeError('Failed to fetch')
      },
    })

    await expect(send('no id')).resolves.toBe(false)

    expect(chatPosts(calls).filter((call) => !call.url.startsWith('/api/chat/pause'))).toHaveLength(
      0,
    )
    expect(chat().phase).toBe('idle')
    expect(chat().error).toBe(sessionRefusal())
  })
})
