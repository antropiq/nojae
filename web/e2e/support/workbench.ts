/// <reference types="node" />

import { expect, type APIRequestContext, type Page } from '@playwright/test'

import { setRoot } from './browse-folder'

// The shared Browse-dialog move gesture, so every suite spells the handle once.
export { setRoot }

// The handles every WorkBench spec reaches the same way.
//
// A testid is a contract with the specs, so the names are spelled once here: a
// rename in `src/` then fails the specs that use it in the same change instead of
// turning an assertion into a no-op. Nothing below is a Material class, a generated
// `Mui-` id or a `theme.css` class — the hooks the old specs reached through do not
// exist in this tree.

export const APP_BAR = '[data-testid="appbar"]'
/** The read-only label that shows where this tab is working. */
export const LOCATION_FIELD = '[data-testid="appbar-location-field"]'
/** The button that opens the Browse for folder dialog. */
export const LOCATION_SET = '[data-testid="appbar-location-set"]'
export const AGENT_SELECT = '[aria-label="Agent mode"]'

export const CONVERSATION = '[data-testid="conversation-panel"]'
/** One card per message, in transcript order: `message-card-<ordinal>`. */
export const MESSAGE_CARD = '[data-testid^="message-card-"]'
// A reply is the only card that carries its own copy chip, so the chip — a testid,
// not a class — is what tells the two roles apart.
export const USER_CARD = '[data-testid^="message-card-"]:not(:has([data-testid="message-copy"]))'
export const REPLY_CARD = '[data-testid^="message-card-"]:has([data-testid="message-copy"])'
/** A thumbnail inside a card. Relative on purpose: it is chained onto the card. */
export const MESSAGE_THUMB = 'img[alt]'
export const MESSAGE_EDIT = '[data-testid="message-edit-last"]'
export const MESSAGE_COPY = '[data-testid="message-copy"]'

export const COMPOSER = '[data-testid="composer"]'
export const DRAFT = '[data-testid="composer-draft"]'
export const SEND = '[data-testid="composer-send"]'
export const STOP = '[data-testid="composer-stop"]'
export const PAUSE = '[data-testid="composer-pause"]'
export const STAGE = '[data-testid="composer-stage"]'
export const ENTER_TOGGLE = '[data-testid="composer-enter-toggle"]'
export const ATTACH = '[data-testid="composer-attach"]'
export const RESTART = '[data-testid="composer-restart"]'
export const IMAGE_INPUT = '[data-testid="composer-image-input"]'
export const SESSION_INPUT = '[data-testid="composer-session-input"]'
export const PENDING_IMAGE = '[data-testid^="composer-pending-image-"]'
export const COMPOSER_ERROR = '[data-testid="composer-error"]'
export const AGENT_WARNING = '[data-testid="composer-agent-warning"]'

export const STAGED_STRIP = '[data-testid="composer-staged-strip"]'
export const STAGED_ROW = '[data-testid^="staged-message-"]'
export const STAGED_THUMB = '[data-testid^="staged-message-"] img[alt]'

export const FOCUS_GUTTER = '[data-testid="workbench-focus-gutter"]'
/** The screen's status strip: the session's four readouts, above the columns. */
export const WORKBENCH_STATUS_BAR = '[data-testid="workbench-status-bar"]'
export const STATE_READOUT = '[data-testid="workbench-state-readout"]'
/** The thin column the gutter sits in: the box the marks are measured against. */
export const CARET_COLUMN = '[data-testid="workbench-caret"]'
/** The thin column at the very right of the row: the conversation's maximise strip. */
export const CONVERSATION_CARET = '[data-testid="workbench-conversation-caret"]'
export const GUTTER_FOCUS = '[data-testid="workbench-gutter-focus"]'
export const GUTTER_HIDE = '[data-testid="workbench-gutter-hide"]'
export const GUTTER_LIVE = '[data-testid="workbench-gutter-live-view"]'
export const GUTTER_CONVERSATION = '[data-testid="workbench-gutter-conversation"]'
// The conversation's text-size trio, below the maximise mark in the same strip.
export const GUTTER_TEXT_BIGGER = '[data-testid="workbench-gutter-text-bigger"]'
export const GUTTER_TEXT_SMALLER = '[data-testid="workbench-gutter-text-smaller"]'
export const GUTTER_TEXT_RESET = '[data-testid="workbench-gutter-text-reset"]'
export const LEFT_COLUMN = '[data-testid="workbench-left-column"]'
export const RIGHT_COLUMN = '[data-testid="workbench-right-column"]'
export const REASONING_PANEL = '[data-testid="reasoning-panel"]'
export const REASONING_SCROLLER = '[data-testid="reasoning-scroller"]'
export const TOOLS_DOCK = '[data-testid="workbench-tools-dock"]'
export const DOCK_RESIZER = '[data-testid="workbench-dock-resizer"]'

// The tool panels, for the specs that gate them by the agent in play. `HubPanel`
// draws both families from the kind's prefix, so these are the MCP spelling of a
// pair the LSP specs mirror. The row and the switch are prefixed rather than exact:
// one exists per declared entry, and the entry's id is the server's, never a word
// this suite may spell.
export const MCP_PANEL = '[data-testid="mcp-panel"]'
/** One declared entry's row: the box whose tooltip says why it answers nothing. */
export const MCP_ROW = '[data-testid^="mcp-row-"]'
/** The row's switch — the element that carries `role="switch"` and the name. */
export const MCP_SWITCH = '[data-testid^="mcp-switch-"]'

// A 1×1 PNG. The app never decodes the bytes: it checks the type and the size and
// carries the data URL, so a real image is the honest fixture.
export const PNG = Buffer.from(
  'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAAC0lEQVR42mNkYAAAAAYAAjCB0C8AAAAASUVORK5CYII=',
  'base64',
)

/**
 * A chat-template control-token run, assembled from its characters so this file
 * never carries a complete one. The server strips such a run from incoming text,
 * so a message made of nothing else looks non-empty in the strip and arrives
 * empty — the blank user turn a whole request is refused over.
 */
const PIPE = '|'
export const controlRun = (name: string): string => `<${PIPE}${name}${PIPE}>`
export const BLANK_MESSAGE = controlRun('im_start')

// The app spells a path the way `resolve()` does, so a canonical root carries the
// host separator. A comparison that must survive both spellings folds both sides.
export const foldPath = (value: string): string => value.replaceAll('\\', '/')

/** The WorkBench, on its own screen, with its composer on screen. */
export async function openWorkBench(page: Page): Promise<void> {
  await page.goto('/')
  await page.getByTestId('tab-workbench').click()
  await expect(page.getByTestId('workbench-view')).toBeVisible()
  await expect(page.locator(DRAFT)).toBeVisible()
}

/** The separator this run's paths use, asked of the app rather than assumed. */
export async function pathSeparator(request: APIRequestContext): Promise<string> {
  const root = await installationRoot(request)
  return root.includes('\\') ? '\\' : '/'
}

/** The folder a new tab lands on: the boot read names none, so it answers the installation. */
export async function installationRoot(request: APIRequestContext): Promise<string> {
  const res = await request.get('/api/workspace')
  expect(res.ok(), `GET /api/workspace failed: ${await res.text()}`).toBe(true)
  return String((await res.json()).workspace)
}

/** The folder this tab works on, read off the bar's read-only label. */
export async function folderText(page: Page): Promise<string> {
  return page.locator(LOCATION_FIELD).innerText()
}

/** The agent this tab answers as, read from the composer's own control. */
export async function selectedAgent(page: Page): Promise<string> {
  return page.locator(AGENT_SELECT).inputValue()
}

/**
 * A store whose every agent has no model: no turn can run, so Send refuses. The
 * rest of the payload is the server's, so the selection and the labels are real.
 */
export async function refuseAgents(page: Page): Promise<void> {
  await page.route(
    (url) => url.pathname === '/api/agents',
    async (route) => {
      const body = await (await route.fetch()).json()
      body.agents = (body.agents ?? []).map((agent: Record<string, unknown>) => ({
        ...agent,
        modelId: null,
        modelName: null,
      }))
      await route.fulfill({
        status: 200,
        contentType: 'application/json',
        body: JSON.stringify(body),
      })
    },
  )
}

/**
 * The suite's model need not take images, so the catalogue the composer reads is
 * re-served with every model declared vision-capable — the attach button's one
 * gate. Everything else in the payload is the server's own answer.
 */
export async function enableVision(page: Page): Promise<void> {
  await page.route(
    (url) => url.pathname === '/api/config',
    async (route) => {
      const body = await (await route.fetch()).json()
      for (const model of body.models ?? []) model.supportsVision = true
      await route.fulfill({
        status: 200,
        contentType: 'application/json',
        body: JSON.stringify(body),
      })
    },
  )
}

/**
 * One SSE block in the shape the backend writes it (`src/api/events.py`): the
 * sequence number, the name twice, and a payload whose `event` key agrees with
 * the `event:` line — the reader refuses a block whose two spellings disagree.
 */
export function sseBlock(sequence: number, payload: Record<string, unknown>): string {
  return (
    `id: ${sequence}\n` +
    `event: ${String(payload.event)}\n` +
    `data: ${JSON.stringify(payload)}\n` +
    '\n'
  )
}

/** `done` carries all of its fields: the frame union requires them. */
export function donePayload(took: number, ttft: number, decode: number): Record<string, unknown> {
  return {
    event: 'done',
    took,
    ttft,
    decode,
    waited: 0,
    tokens: 12,
    tokensEstimated: false,
    contextTokens: 240,
    contextEstimated: false,
  }
}

/** The frames of one complete answer: a token, then the terminal `done`. */
export function replyFrames(text: string): string {
  return sseBlock(0, { event: 'token', text }) + sseBlock(1, donePayload(0.2, 0.1, 0.1))
}

export interface ChatStub {
  /** The body of each intercepted request, in the order they were made. */
  bodies: Record<string, unknown>[]
  /** Let the held turn read its frames: the conversation goes idle again. */
  release: () => void
}

/**
 * Every `/api/chat` the app makes is answered here, never forwarded: `'reply'`
 * streams a complete answer at once, `'hold'` keeps the turn in flight until
 * `release()` is called — which is how a busy conversation and a Stop or Pause are
 * reached without a timer and without a model.
 */
export async function stubChat(
  page: Page,
  {
    mode = 'reply',
    body = replyFrames('e2e stub reply'),
  }: { mode?: 'reply' | 'hold'; body?: string } = {},
): Promise<ChatStub> {
  const bodies: Record<string, unknown>[] = []
  let gate: Promise<void> | null = null
  let open: (() => void) | null = null
  let released = false
  await page.route(
    (url) => url.pathname === '/api/chat',
    async (route) => {
      bodies.push(route.request().postDataJSON() as Record<string, unknown>)
      if (mode === 'hold') {
        gate ??= new Promise((resolve) => {
          open = resolve
        })
        if (!released) await gate
      }
      try {
        await route.fulfill({
          status: 200,
          contentType: 'text/event-stream',
          body,
        })
      } catch {
        // A Stop aborts the fetch, so there is nobody left to answer.
      }
    },
  )
  return {
    bodies,
    release() {
      released = true
      open?.()
    },
  }
}

/** The pause route the app arms before it waits for the stream's own ack. */
export async function stubPause(page: Page): Promise<void> {
  await page.route(
    (url) => url.pathname === '/api/chat/pause',
    (route) =>
      route.fulfill({
        status: 200,
        contentType: 'application/json',
        body: JSON.stringify({ paused: 'requested' }),
      }),
  )
}

/** The tab session header, spelled as `src/shared/api/tab-session.ts` spells it: a
 * wire name, read off the answer request rather than assumed. */
const SESSION_HEADER = 'nojae-session-id'

/** The page-side hook the two-phase turn writes through. */
const STREAM_HOOK = 'nojaeParkedStream'

/** One answer post: where it went, which tab sent it, and what it carried. */
export interface AnswerPost {
  url: string
  /** The tab's session header, or null when the request went out unaddressed. */
  session: string | null
  body: Record<string, unknown>
}

export interface ParkedTurn {
  /** The answer posts, in arrival order. */
  answers: AnswerPost[]
  /** The pause posts: a dismissal must leave this empty. */
  pauses: string[]
  /** The id the question frame carries, so an answer can be checked against it. */
  questionId: string
}

/**
 * A turn that parks on a question, streamed in two phases: `token` → `tool_call` →
 * the `interaction` frame, then — held until the answer request arrives —
 * `tool_result` → `token` → `done`.
 *
 * `route.fulfill` writes a whole body at once, so a body that has to stay **open**
 * across the answer cannot come from a route: the reader would see the end of the
 * body, close the turn, and the question would be a record before anybody clicked.
 * So the page is handed a stream of its own for `/api/chat`, and the second phase
 * is written into it when the answer lands — `stubChat`'s gate, held by a request
 * instead of by a `release()` call.
 *
 * Arm it **before** the page loads: the stream hook is installed by an init script.
 */
export async function stubParkedTurn(
  page: Page,
  {
    question,
    options,
    opening,
    tail,
  }: {
    question: string
    options: string[]
    /** The reply's text before the question. */
    opening: string
    /** The reply's text after the answer: the round the question produced. */
    tail: string
  },
): Promise<ParkedTurn> {
  const answers: AnswerPost[] = []
  const pauses: string[] = []
  const questionId = 'q-1'
  const callId = 'call-1'
  const callArgs = JSON.stringify({ question, options })

  // The frames in the field names `src/core/chat.py` emits and
  // `web/src/shared/stream/frames.ts` validates, so a stub that drifts from the
  // wire fails the app's own schema rather than quietly testing nothing.
  const phaseOne =
    sseBlock(0, { event: 'token', text: opening }) +
    sseBlock(1, {
      event: 'tool_call',
      id: callId,
      tool: 'ask_user',
      server: 'interaction',
      argsPreview: callArgs,
      args: callArgs,
      iteration: 1,
      maxIterations: 8,
    }) +
    sseBlock(2, { event: 'interaction', id: questionId, question, options })
  const phaseTwo =
    sseBlock(3, {
      event: 'tool_result',
      id: callId,
      ok: true,
      preview: 'answered',
      result: 'answered',
    }) +
    sseBlock(4, { event: 'token', text: tail }) +
    sseBlock(5, donePayload(0.2, 0.1, 0.1))

  // The hook's name travels with the frames: an init script is serialised on its
  // own, so nothing from this module's scope reaches the page but its argument.
  await page.addInitScript(
    ({ hook, frames }) => {
      const realFetch = globalThis.fetch
      const encoder = new TextEncoder()
      const hooks = globalThis as unknown as Record<
        string,
        { write: (text: string) => void; close: () => void }
      >
      let source: ReadableStreamDefaultController<Uint8Array> | null = null
      let closed = false
      globalThis.fetch = (input, init) => {
        const target =
          typeof input === 'string' ? input : input instanceof URL ? input.href : input.url
        const url = new URL(target, location.href)
        if (url.pathname !== '/api/chat') return realFetch(input, init)
        const stream = new ReadableStream<Uint8Array>({
          start(controller) {
            source = controller
            controller.enqueue(encoder.encode(frames))
          },
        })
        hooks[hook] = {
          write(text) {
            if (!closed) source?.enqueue(encoder.encode(text))
          },
          close() {
            closed = true
            source?.close()
          },
        }
        return Promise.resolve(
          new Response(stream, { status: 200, headers: { 'Content-Type': 'text/event-stream' } }),
        )
      }
    },
    { hook: STREAM_HOOK, frames: phaseOne },
  )

  await page.route(
    (url) => url.pathname === '/api/chat/answer',
    async (route) => {
      const request = route.request()
      const body = (request.postDataJSON() ?? {}) as Record<string, unknown>
      answers.push({
        url: request.url(),
        session: request.headers()[SESSION_HEADER] ?? null,
        body,
      })
      await page.evaluate(
        ([hook, frames]) => {
          const stream = (
            globalThis as unknown as Record<
              string,
              { write: (text: string) => void; close: () => void }
            >
          )[hook]
          stream?.write(frames)
          stream?.close()
        },
        [STREAM_HOOK, phaseTwo] as const,
      )
      await route.fulfill({
        status: 200,
        contentType: 'application/json',
        body: JSON.stringify(body.dismiss ? { dismissed: 'accepted' } : { answered: 'accepted' }),
      })
    },
  )

  // Recorded rather than answered blind: a dismissal is not a pause, and "none was
  // requested" is only provable against a route that would have seen one.
  await page.route(
    (url) => url.pathname === '/api/chat/pause',
    (route) => {
      pauses.push(route.request().url())
      return route.fulfill({
        status: 200,
        contentType: 'application/json',
        body: JSON.stringify({ paused: 'requested' }),
      })
    },
  )

  return { answers, pauses, questionId }
}

/** Staging as the user does it: the draft moves to the strip and the composer empties. */
export async function stageDraft(page: Page, text: string): Promise<void> {
  await page.locator(DRAFT).fill(text)
  await expect(page.locator(STAGE)).toBeEnabled()
  await page.keyboard.press('Control+Enter')
  await expect(page.locator(DRAFT)).toHaveValue('')
}

/**
 * Attach one image through the input the attach button opens, and wait for the
 * chip the file reader produces — the list grows asynchronously, so counting it
 * right after the pick would measure nothing. The button being live is the
 * catalogue's own answer, so it is awaited rather than assumed.
 */
export async function attach(page: Page, name: string): Promise<void> {
  await expect(page.locator(ATTACH)).toBeEnabled()
  const before = await page.locator(PENDING_IMAGE).count()
  await page.locator(IMAGE_INPUT).setInputFiles({ name, mimeType: 'image/png', buffer: PNG })
  await expect(page.locator(PENDING_IMAGE)).toHaveCount(before + 1)
}

/** "No request has been made" — polled once, so a request that was issued has time to appear. */
export async function expectNoRequest(chat: ChatStub): Promise<void> {
  await expect.poll(() => chat.bodies.length, { timeout: 1000 }).toBe(0)
}

/** The `image_url` parts of one posted message. */
export function imageParts(message: unknown): unknown[] {
  const content = (message as { content?: unknown } | undefined)?.content
  return Array.isArray(content)
    ? content.filter((part) => (part as { type?: string } | undefined)?.type === 'image_url')
    : []
}

/** The messages one intercepted `/api/chat` body posted, in flush order. */
export function postedMessages(body: Record<string, unknown> | undefined): unknown[] {
  const messages = body?.messages
  return Array.isArray(messages) ? messages : []
}
