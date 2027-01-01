import '@testing-library/jest-dom/vitest'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { act, cleanup, fireEvent, render } from '@testing-library/react'

import { Providers } from '../src/app/providers'
import { queryClient } from '../src/app/query-client'
import { AgentsDialog } from '../src/features/settings/AgentsDialog/AgentsDialog'
import { CREATION_KEY, agentInPlay, useAgentsStore } from '../src/store/agents'
import { queryKeys } from '../src/shared/api/keys'
import type { AgentsPayload } from '../src/shared/api/schema/agents'
import {
  AUTOSAVE_DELAY_MS,
  noModelLabel,
  personaByteCount,
} from '../src/shared/domain/agent-rules'
import {
  APP_OWNED_ID,
  CAPS,
  agentsBody,
  dialogRows,
  jsonResponse,
  refusal,
  resetAgents,
  stubAgentRoutes,
  userRow,
  withRows,
  type RecordedCall,
  type StubOptions,
} from './support/agents-harness'

// ---------------------------------------------------------------------------
// The agent-list dialog, mounted for real.
//
// The component decides nothing — every rule it renders is a plain function from
// `shared/domain/agent-rules` and is judged in `agentModes.test.ts`. So this suite
// is about *what is on screen*: the toolbar's slots over the list and what they
// are named, one row per agent the **store** holds, a `readonly` agent's fields
// disabled with its model live, the model dropdown's empty option as an explicit
// choice, the card's **one message line** saying everything it has to say, and
// what a **keystroke** does to the routes: there is no `Save` verb, so a form is
// written when it stops changing (`settle()` below runs that pause), and every
// gesture that drops a form flushes what is still inside the window.
//
// The fixtures mirror the real `GET /api/agents` payload, so what renders here is
// the server's data and not a paraphrase. `readonly` and `deletable` are the only
// two flags the component reads — it never names an agent id, and the rules suite
// carries the lint rule that keeps that true.
//
// Wording, colour and geometry are the e2e spec's, not a unit test's.
// ---------------------------------------------------------------------------

let calls: RecordedCall[] = []

/** The four rows this card is driven over, and the payload that carries them. */
function dialogBody(): AgentsPayload {
  return agentsBody({ rows: dialogRows() })
}

/** The routes, over the dialog's rows. A case that wants a different list (a
 * user-created row, a failed read) says so. */
function stubDialog(options: StubOptions = {}): RecordedCall[] {
  return stubAgentRoutes({ agents: dialogBody(), ...options })
}

function mountDialog(): void {
  render(
    <Providers>
      <AgentsDialog />
    </Providers>,
  )
  act(() => useAgentsStore.getState().openDialog())
}

/** Let the queued reads answer and the render that follows them land. */
async function flush(): Promise<void> {
  await act(async () => {
    await vi.advanceTimersByTimeAsync(0)
  })
}

/** Let auto-save's pause run and the write it makes land. A case that types and
 * then asserts a route was called settles first; one that asserts nothing was
 * written never settles, which is how "not before the debounce has run" is read. */
async function settle(): Promise<void> {
  await act(async () => {
    await vi.advanceTimersByTimeAsync(AUTOSAVE_DELAY_MS + 50)
  })
}

function node(testid: string): HTMLElement {
  const found = document.querySelector<HTMLElement>(`[data-testid="${testid}"]`)
  if (!found) throw new Error(`no [data-testid=${testid}]`)
  return found
}

function maybeNode(testid: string): HTMLElement | null {
  return document.querySelector<HTMLElement>(`[data-testid="${testid}"]`)
}

function button(testid: string): HTMLButtonElement {
  return node(testid) as HTMLButtonElement
}

/** The list's rows only — the toolbar sits above them and is not part of the
 * list. */
function rowButtons(): HTMLButtonElement[] {
  return [...document.querySelectorAll<HTMLButtonElement>('[data-testid="agents-row"]')]
}

function rowCaptions(): string[] {
  return rowButtons().map((row) => row.textContent ?? '')
}

function rowByCaption(caption: string): HTMLButtonElement {
  const found = rowButtons().find((row) => row.textContent === caption)
  if (!found) throw new Error(`no agent row named ${caption}`)
  return found
}

/** The shown section of the form column. Every section stays in the DOM, so the
 * shown one is the one the card is editing — and while a new agent is being typed
 * it is the **creation** section, which has no row. */
function shownSection(): HTMLElement {
  const shown = document.querySelector<HTMLElement>(
    '[data-testid="agents-section"][data-shown="true"]',
  )
  if (!shown) throw new Error('no shown agent section')
  return shown
}

function sectionByKey(key: string): HTMLElement | null {
  return document.querySelector<HTMLElement>(
    `[data-testid="agents-section"][data-section-key="${key}"]`,
  )
}

function field(testid: string, scope: ParentNode = shownSection()): HTMLElement {
  const found = scope.querySelector<HTMLElement>(`[data-testid="${testid}"]`)
  if (!found) throw new Error(`no ${testid} in the shown section`)
  return found
}

function type(testid: string, value: string, scope?: ParentNode): void {
  fireEvent.change(field(testid, scope), { target: { value } })
}

function postCount(route: string): number {
  return calls.filter((call) => call.method === 'POST' && call.url.includes(route)).length
}

/** What the toolbar's question holds, '' while nothing is being confirmed. */
function questionText(): string {
  return node('agents-delete-question').textContent ?? ''
}

function messageText(): string {
  return node('agents-message').textContent ?? ''
}

/** The quiet line under the **shown** form's model dropdown. It is scoped because
 * every section stays in the DOM, and the first one in document order is not the
 * one being edited. */
function modelLine(): string {
  return field('agents-model-line').textContent ?? ''
}

function messageRole(): string | null {
  return node('agents-message').getAttribute('role')
}

function posts(): [string, Record<string, unknown>][] {
  return calls.filter((call) => call.method === 'POST').map((call) => [call.url, call.body])
}

function postFor(route: string): [string, Record<string, unknown>] | undefined {
  return posts().find(([url]) => url.includes(route))
}

beforeEach(() => {
  // The card's auto-save is a timer, so every case runs on fake ones: nothing is
  // written unless the case lets the pause pass (or closes the card, which
  // flushes). A test that only reads the screen never advances them.
  vi.useFakeTimers()
  resetAgents()
  calls = stubDialog()
})

afterEach(() => {
  cleanup()
  vi.useRealTimers()
  vi.unstubAllGlobals()
})

describe('the list', () => {
  it('opens one row per agent the store holds, in the store order', async () => {
    mountDialog()
    await flush()

    expect(rowCaptions()).toEqual(['Chat', 'Code', 'Architect', 'Reserved'])
    expect(document.body.textContent).not.toContain('Default mode')
  })

  it('lands on the composer’s current agent when the list holds it', async () => {
    calls = stubDialog()
    useAgentsStore.setState({ current: 'architect' })
    mountDialog()
    await flush()

    expect(rowByCaption('Architect')).toHaveAttribute('aria-current', 'true')
  })

  it('falls back to the first agent for an id the list does not hold', async () => {
    useAgentsStore.setState({ current: 'no-such-agent' })
    mountDialog()
    await flush()

    expect(rowButtons()[0]).toHaveAttribute('aria-current', 'true')
  })
})

describe('a per-agent form', () => {
  it('holds Label, the two switches, the prompt with its byte counter, the cap and Model', async () => {
    mountDialog()
    await flush()
    fireEvent.click(rowByCaption('Code'))
    await flush()

    const code = shownSection()
    // One text field only: a stored agent's id is not shown (see below).
    expect(code.querySelectorAll('input[type="text"]')).toHaveLength(1)
    expect(code.querySelectorAll('input[type="checkbox"]')).toHaveLength(2)
    expect(code.querySelector('textarea')).not.toBeNull()
    expect(code.querySelector('input[type="number"]')).not.toBeNull()
    expect(code.querySelector('select')).not.toBeNull()
    expect(code.textContent).toContain('Max tool iterations')

    const switches = [...code.querySelectorAll<HTMLInputElement>('input[type="checkbox"]')]
    expect(switches[0]?.checked).toBe(true) // MCP
    expect(switches[1]?.checked).toBe(true) // LSP
    expect((field('agents-persona') as HTMLTextAreaElement).value).toBe('You edit files.')
    expect((field('agents-max-iterations') as HTMLInputElement).value).toBe('25')
  })

  // The old file measured these two off `theme.css`. What survives is the
  // structure the measurement was protecting: which fields share a row, in what
  // order, and that the switches are not sitting where the prompt's label reads
  // as their caption. No box is pinned — Material's are not the app's to own.
  it('puts Max tool iterations beside Label at the top of the section', async () => {
    mountDialog()
    await flush()
    fireEvent.click(rowByCaption('Code'))
    await flush()

    const code = shownSection()
    const row = field('agents-fields-row')
    // The two short fields share the section's first row, so the number field is
    // no longer a block of its own lower down the column.
    expect(row.querySelector('[data-testid="agents-label"]')).not.toBeNull()
    expect(row.querySelector('[data-testid="agents-max-iterations"]')).not.toBeNull()
    // ...and that row is the **first** thing in the section.
    expect(code.firstElementChild).toBe(row)
    // The number field appears exactly once in the section, inside that row.
    expect(code.querySelectorAll('input[type="number"]')).toHaveLength(1)
  })

  it('keeps the two switches on their own row, clear of the prompt label', async () => {
    mountDialog()
    await flush()
    fireEvent.click(rowByCaption('Code'))
    await flush()

    const code = shownSection()
    const row = field('agents-switches')
    // Both switches are in that row, and the row is the section's own child — the
    // label below it is not inside it.
    expect(row.querySelectorAll('input[type="checkbox"]')).toHaveLength(2)
    expect(code.contains(row)).toBe(true)
    // The row is the line above the persona field, which is what the label needs
    // to itself.
    const persona = field('agents-persona')
    expect(row.parentElement?.contains(persona)).toBe(true)
    expect(row.contains(persona)).toBe(false)
    expect(row.nextElementSibling?.textContent).toContain('System prompt')
  })

  it('says what an empty persona means', async () => {
    const rows = dialogRows().map((row) => ({ ...row, systemMessage: '' }))
    calls = stubDialog({ agents: agentsBody({ rows }) })
    mountDialog()
    await flush()

    const persona = field('agents-persona') as HTMLTextAreaElement
    expect(persona.value).toBe('')
    expect(persona.placeholder).toContain("the model's own system prompt")
  })

  it('a stored agent shows no id field; a new one gets an editable one', async () => {
    mountDialog()
    await flush()

    // An existing row's id is immutable (renaming it would orphan the sessions
    // that name it) and is a value the user never acts on, so it is not rendered
    // at all — the room goes to the fields that can be edited.
    expect(shownSection().querySelectorAll('input[type="text"]')).toHaveLength(1)
    expect(shownSection().textContent).not.toMatch(/\bId\b/)

    fireEvent.click(button('agents-add'))
    await flush()
    type('agents-label', 'Reviewer')

    expect(sectionByKey(CREATION_KEY)).not.toBeNull()
    // The new agent's id is the one the slug generated, and it is live: the user
    // may still correct it before the row exists.
    const idField = field('agents-id') as HTMLInputElement
    expect(idField.disabled).toBe(false)
    expect(idField.value).toBe('reviewer')
    expect((field('agents-label') as HTMLInputElement).value).toBe('Reviewer')
  })

  it('a Label edit changes the row caption immediately', async () => {
    mountDialog()
    await flush()

    type('agents-label', 'Chatting')
    expect(rowCaptions()).toEqual(['Chatting', 'Code', 'Architect', 'Reserved'])

    // An empty label falls back to the id, which is the loader's own rule.
    type('agents-label', '')
    expect(rowCaptions()).toEqual(['chat', 'Code', 'Architect', 'Reserved'])
  })
})

describe('the app-owned agent', () => {
  it('renders every field disabled, except the model', async () => {
    mountDialog()
    await flush()
    fireEvent.click(rowByCaption('Reserved'))
    await flush()

    const owned = shownSection()
    // Every field the app owns is there — rendered, not hidden — and disabled.
    // (The id is the one field not rendered at all: it is nobody's to edit.)
    for (const input of owned.querySelectorAll<HTMLInputElement>('input[type="text"]')) {
      expect(input.disabled).toBe(true)
    }
    for (const toggle of owned.querySelectorAll<HTMLInputElement>('input[type="checkbox"]')) {
      expect(toggle.disabled).toBe(true)
    }
    expect((owned.querySelector('textarea') as HTMLTextAreaElement).disabled).toBe(true)
    expect((owned.querySelector('input[type="number"]') as HTMLInputElement).disabled).toBe(true)

    // ...and the model is live: it is the one field of this row the user owns.
    expect((owned.querySelector('select') as HTMLSelectElement).disabled).toBe(false)
  })

  it('shows the same model dropdown, with the same empty option', async () => {
    mountDialog()
    await flush()
    fireEvent.click(rowByCaption('Reserved'))
    await flush()

    const options = [...shownSection().querySelectorAll('option')].map((o) => o.textContent)
    expect(options[0]).toBe(noModelLabel())
    expect(options[1]).toBe('model-1')
  })

  it('drives all of that from the flag, not from the agent’s id', async () => {
    // The same payload, with a *different* id on the readonly row: the rendering
    // must not move. That is the whole rule.
    const rows = dialogRows().map((row) =>
      row.readonly === true ? { ...row, id: 'another-app-owned-id' } : row,
    )
    calls = stubDialog({ agents: agentsBody({ rows }) })
    mountDialog()
    await flush()
    fireEvent.click(rowByCaption('Reserved'))
    await flush()

    const owned = sectionByKey('another-app-owned-id') as HTMLElement
    expect((owned.querySelector('textarea') as HTMLTextAreaElement).disabled).toBe(true)
    expect((owned.querySelector('select') as HTMLSelectElement).disabled).toBe(false)
  })

  it('cannot be renamed or deleted by any path, and its model can be changed', async () => {
    calls = stubDialog()
    mountDialog()
    await flush()
    fireEvent.click(rowByCaption('Reserved'))
    await flush()

    // No field but the model can even be typed into. Material's multiline field
    // keeps a hidden measuring mirror, so the fields are named rather than swept.
    const owned = shownSection()
    for (const testid of ['agents-label', 'agents-max-iterations', 'agents-persona']) {
      const input = owned.querySelector<HTMLInputElement>(`[data-testid="${testid}"]`)
      expect(input?.disabled, testid).toBe(true)
    }
    for (const toggle of owned.querySelectorAll<HTMLInputElement>('input[type="checkbox"]')) {
      expect(toggle.disabled).toBe(true)
    }
    // Delete is inert, and its reason is the flag's answer, not an id.
    expect(button('agents-delete').disabled).toBe(true)
    expect(button('agents-delete').title).toContain('nojae owns')
    // A click on the inert verb asks nothing and writes nothing.
    fireEvent.click(button('agents-delete'))
    expect(maybeNode('agents-confirm-delete')).toBeNull()

    // The model is the user's, and moving it is the only write this row owes.
    fireEvent.change(field('agents-model'), { target: { value: '2' } })
    await settle()

    expect(postFor('/api/agents/save')?.[1]).toEqual({ id: APP_OWNED_ID, modelId: 2 })
    expect(postCount('/api/agents/add')).toBe(0)
    expect(postCount('/api/agents/delete')).toBe(0)
  })
})

describe('the model dropdown', () => {
  it('offers every configured model, grouped by server, with no “use the default” entry', async () => {
    mountDialog()
    await flush()
    fireEvent.click(rowByCaption('Code'))
    await flush()

    const select = shownSection().querySelector('select') as HTMLSelectElement
    const options = [...select.querySelectorAll('option')].map((o) => o.textContent)
    expect(options).toEqual([noModelLabel(), 'model-1', 'model-2'])
    expect(document.body.textContent?.toLowerCase()).not.toContain('use the default')

    const groups = [...select.querySelectorAll('optgroup')].map((g) => g.getAttribute('label'))
    expect(groups).toEqual(['Local', 'Remote'])
  })

  it('names the model the form will run on, server and model', async () => {
    mountDialog()
    await flush()

    expect(node('agents-model-line').textContent).toBe('Local · model-1')
  })

  it('the empty option is an explicit, legal choice with a visible cost', async () => {
    calls = stubDialog()
    mountDialog()
    await flush()

    fireEvent.change(field('agents-model'), { target: { value: '' } })
    await flush()

    // Choosing it is legal, the quiet line says what it costs, and the composer
    // then refuses to send. Nothing has been written yet: the pause has not run.
    expect(modelLine()).toBe(noModelLabel())
    expect(posts()).toHaveLength(0)

    await settle()
    expect(postFor('/api/agents/save')?.[1]).toMatchObject({ id: 'chat', modelId: null })
  })
})

// The problems the form can hold are not printed under the field each one names:
// the card says them once, in its one message line. With no `Save` to click, the
// other half of the rule is that auto-save **never posts** a form the store would
// refuse — the sentence is the answer, and the keystroke that completes the form
// is what gets written.
describe('the form-level problems', () => {
  it('a problem is said in the one message line, and its form is not posted', async () => {
    calls = stubDialog()
    mountDialog()
    await flush()

    type('agents-label', '')
    expect(messageText()).toContain('A label is required.')
    // Announced as a status, and it is the *only* thing the card says.
    expect(messageRole()).toBe('status')
    expect(document.querySelectorAll('[role="alert"]')).toHaveLength(0)
    // The pause runs, and nothing goes out: a half-typed agent is not posted just
    // to be answered with a 422.
    await settle()
    expect(posts()).toHaveLength(0)

    // The keystroke that completes the form is what gets written.
    type('agents-label', 'Chatter')
    expect(messageText()).toBe('')
    await settle()
    expect(postFor('/api/agents/save')?.[1]).toMatchObject({ label: 'Chatter' })
  })

  it('no field carries a message of its own, and no count is printed', async () => {
    mountDialog()
    await flush()
    type('agents-label', '')

    expect(shownSection().textContent).not.toMatch(/problem|finding|\b\d+ of \d+/)
    // Nothing at the top of the card either: the only announced thing is the line.
    expect(document.querySelectorAll('[role="status"], [role="alert"]')).toHaveLength(1)
  })

  it('a duplicate label is refused in the line, and the mark lands on that row', async () => {
    calls = stubDialog()
    mountDialog()
    await flush()

    type('agents-label', 'Code')
    expect(messageText()).toContain('already labelled')
    expect(rowButtons()[0]?.getAttribute('aria-invalid')).toBe('true')
    await settle()
    expect(posts()).toHaveLength(0)
  })

  it('the persona byte counter names the payload cap, not a literal', async () => {
    const rows = dialogRows().map((row, index) =>
      index === 0 ? { ...row, systemMessage: '日本語' } : row,
    )
    calls = stubDialog({ agents: agentsBody({ rows }) })
    mountDialog()
    await flush()

    const count = node('agents-persona-count').textContent ?? ''
    expect(count).toBe(`${personaByteCount('日本語')} / ${String(CAPS.maxPersonaBytes)} bytes`)
    expect(count).toContain('9') // bytes, not the 3 characters
  })

  it('a persona over the byte cap is refused in the line, not under its field', async () => {
    calls = stubDialog()
    mountDialog()
    await flush()
    fireEvent.click(rowByCaption('Architect'))
    await flush()

    type('agents-persona', 'x'.repeat((CAPS.maxPersonaBytes as number) + 1))
    expect(messageText()).toContain('over the')
    expect(shownSection().textContent).not.toContain('over the')
    await settle()
    expect(posts()).toHaveLength(0)
  })

  it('a cap below the floor is refused, and the number is the payload’s', async () => {
    calls = stubDialog()
    mountDialog()
    await flush()
    fireEvent.click(rowByCaption('Code'))
    await flush()

    type('agents-max-iterations', '0')
    expect(messageText()).toContain('at least 1')
    await settle()
    expect(posts()).toHaveLength(0)

    type('agents-max-iterations', '500')
    expect(messageText()).toBe('')
    await settle()
    expect(postFor('/api/agents/save')?.[1]).toMatchObject({ maxToolIteration: 500 })
  })

  it('clearing Max tool iterations is said in the line, and nothing is posted', async () => {
    calls = stubDialog()
    mountDialog()
    await flush()
    fireEvent.click(rowByCaption('Code'))
    await flush()

    // A cleared number field used to read as "no value" and then serialise to 0 —
    // a save the store refuses after the fact.
    type('agents-max-iterations', '')
    expect(messageText()).toContain('Max tool iterations')
    await settle()
    expect(posts()).toHaveLength(0)
  })

  it('a label over the payload’s cap is refused in the line, and marks its row', async () => {
    calls = stubDialog()
    mountDialog()
    await flush()

    type('agents-label', 'x'.repeat((CAPS.maxLabelChars as number) + 1))
    expect(messageText()).toContain(`at most ${String(CAPS.maxLabelChars)}`)
    expect(rowButtons()[0]?.getAttribute('aria-invalid')).toBe('true')
    await settle()
    expect(posts()).toHaveLength(0)

    // The cap itself is the payload's number: a label at it is fine, and written.
    type('agents-label', 'x'.repeat(CAPS.maxLabelChars as number))
    expect(messageText()).toBe('')
    expect(rowButtons()[0]?.getAttribute('aria-invalid')).toBeNull()
    await settle()
    expect(postFor('/api/agents/save')).toBeDefined()
  })
})

// Everything the card says comes out of the rules module and lands in **one**
// element, on the footer's band, always present.
describe('the one message line', () => {
  it('a failed read is said in the line, as an alert, and nowhere at the top', async () => {
    calls = stubDialog({ agents: null })
    mountDialog()
    await flush()

    expect(messageText()).toContain('Could not read the agents')
    expect(messageRole()).toBe('alert')
    // There is nothing to edit — and nothing was printed above where the body
    // would have been.
    expect(rowButtons()).toHaveLength(0)
    expect(document.querySelectorAll('[data-testid="agents-section"]')).toHaveLength(0)
  })

  it('a failed write does not survive Close/Reopen as a fresh error', async () => {
    calls = stubDialog({
      saves: { '/api/agents/save': () => Promise.reject(new TypeError('Failed to fetch')) },
    })
    mountDialog()
    await flush()

    type('agents-label', 'Chatting')
    await settle()
    expect(messageText()).toContain('Network unavailable')
    act(() => useAgentsStore.getState().closeDialog())
    cleanup()

    // The card's state is dropped on the close, so reopening reads the store
    // afresh and says nothing about an action this visit never attempted.
    calls = stubDialog()
    render(
      <Providers>
        <AgentsDialog />
      </Providers>,
    )
    act(() => useAgentsStore.getState().openDialog())
    await flush()
    expect(messageText()).toBe('')
    expect(document.querySelectorAll('[role="alert"]')).toHaveLength(0)
  })

  it('the line occupies its band while empty: filling it changes no other element', async () => {
    mountDialog()
    await flush()

    const band = () => [...node('agents-band').children]
    const shape = () => band().map((child) => child.getAttribute('data-testid') ?? child.tagName)

    // Empty, and already in the band the button sits on.
    expect(messageText()).toBe('')
    const before = shape()
    expect(band()[0]).toBe(node('agents-message'))

    type('agents-label', '')
    expect(messageText()).toContain('must be completed')
    // Same elements, same order: the message filled a slot that was already there.
    expect(shape()).toEqual(before)
    expect(band()[0]).toBe(node('agents-message'))
  })

  it('the band holds the message and `Close`, and nothing else', async () => {
    mountDialog()
    await flush()

    expect(
      [...node('agents-band').children].map((child) => child.getAttribute('data-testid')),
    ).toEqual(['agents-message', 'agents-close'])
    // The delete pair belongs to the toolbar, never to the band: a second verb
    // here would be a second way to delete.
    expect(node('agents-band').querySelectorAll('[data-testid="agents-slot"]')).toHaveLength(0)
  })

  it('the toolbar holds nothing but fixed slots and the question’s reserved row', async () => {
    calls = stubDialog({ agents: withRows(dialogBody(), userRow('scribe', 'Scribe')) })
    mountDialog()
    await flush()

    const shape = (): string[] =>
      [...node('agents-toolbar').children].map((child) => child.getAttribute('data-testid') ?? '')

    const idle = shape()
    expect(idle).toEqual([
      'agents-slot',
      'agents-slot',
      'agents-slot',
      'agents-slot',
      'agents-delete-question',
    ])

    fireEvent.click(rowByCaption('Scribe'))
    await flush()
    fireEvent.click(button('agents-delete'))
    await flush()
    // The same children: the question filled the row that was already there, and
    // the pair arrived *inside* the two slots that were already there.
    expect(shape()).toEqual(idle)
  })

  it('every glyph is decorative, so it is never announced on top of the name', async () => {
    calls = stubDialog({ agents: withRows(dialogBody(), userRow('scribe', 'Scribe')) })
    mountDialog()
    await flush()

    const sweep = (): void => {
      const glyphs = [...node('agents-toolbar').querySelectorAll('svg')]
      expect(glyphs.length).toBeGreaterThan(0)
      for (const glyph of glyphs) {
        expect(glyph.getAttribute('aria-hidden')).toBe('true')
        expect(glyph.getAttribute('role')).toBeNull()
        expect(glyph.getAttribute('title')).toBeNull()
      }
    }

    sweep()
    fireEvent.click(rowByCaption('Scribe'))
    await flush()
    fireEvent.click(button('agents-delete'))
    await flush()
    sweep()
    expect(node('agents-toolbar').querySelectorAll('svg')).toHaveLength(4)
    fireEvent.click(button('agents-cancel-delete'))
    await flush()
  })

  it('the read’s findings are said in the line, as one message', async () => {
    calls = stubDialog({
      agents: agentsBody({
        rows: dialogRows(),
        findings: [
          { kind: 'error', message: 'The agent x holds label as null' },
          { kind: 'error', message: 'The agent y names model 9' },
        ],
      }),
    })
    mountDialog()
    await flush()

    const text = messageText()
    expect(text).toContain('label as null')
    expect(text).toContain('names model 9')
    // One element, not a block per finding.
    expect(document.querySelectorAll('[data-testid="agents-message"]')).toHaveLength(1)
    expect(messageRole()).toBe('alert')
  })

  it('a read in flight is progress, said in the same line and nowhere above', async () => {
    // The card's body is rendered while the read is still happening, so the only
    // place it can say so is the reserved line — which is also how an empty form
    // is told apart from a failed read.
    let release: ((value: Response) => void) | null = null
    const pending = new Promise<Response>((resolve) => void (release = resolve))
    calls = stubDialog({ read: () => pending })
    mountDialog()
    await flush()

    expect(messageText()).toBe('Reading the agents…')
    expect(messageRole()).toBe('status')
    // Nothing appeared above the body to say it: the line is the only announced thing.
    expect(document.querySelectorAll('[role="alert"], [role="status"]')).toHaveLength(1)

    await act(async () => {
      release?.(jsonResponse(agentsBody({ rows: dialogRows() })))
      await vi.advanceTimersByTimeAsync(0)
    })
    // And it clears when the read lands.
    expect(messageText()).toBe('')
  })
})

// The nav's "New agent label" field and its Create button are **gone**, and what
// replaces them is a form-only state: the toolbar's `+` empties the form, the list
// gains nothing, and the agent exists only once a save succeeds.
describe('creation mode', () => {
  it('add clears the selection, empties the form, focuses Label, and writes nothing', async () => {
    calls = stubDialog()
    mountDialog()
    await flush()

    fireEvent.click(button('agents-add'))
    await flush()

    // The list is exactly what the store holds: no row was added for something
    // that does not exist yet, and no row carries the selected mark.
    expect(rowCaptions()).toEqual(['Chat', 'Code', 'Architect', 'Reserved'])
    expect(rowButtons().some((row) => row.getAttribute('aria-current') === 'true')).toBe(false)
    // The form is the shape a new entry already has (the rules module's own).
    expect((field('agents-label') as HTMLInputElement).value).toBe('')
    expect((field('agents-persona') as HTMLTextAreaElement).value).toBe('')
    const switches = [
      ...shownSection().querySelectorAll<HTMLInputElement>('input[type="checkbox"]'),
    ]
    expect(switches[0]?.checked).toBe(false)
    expect(switches[1]?.checked).toBe(false)
    expect((field('agents-max-iterations') as HTMLInputElement).value).toBe('1')
    expect(modelLine()).toBe(noModelLabel())
    // Focus landed on Label.
    expect(document.activeElement).toBe(field('agents-label'))
    // Nothing was written: only the reads happened.
    expect(posts()).toHaveLength(0)
  })

  it('announces itself in no words at all: the title and the heading are unchanged', async () => {
    mountDialog()
    await flush()
    fireEvent.click(button('agents-add'))
    await flush()

    // The dialog's title reads `Agents` in every state, and the list's own heading
    // too — no `New agent` caption, no banner, no badge anywhere.
    expect(node('agents-title').textContent).toBe('Agents')
    expect(node('agents-heading').textContent).toBe('Agents')
    expect(document.body.textContent).not.toMatch(/New agent/i)
    // The only thing the card says is the incomplete-form sentence — the same
    // words any empty label earns, in a slot that is always there, so nothing
    // appeared to announce the state.
    expect(messageText()).toContain('must be completed')
    expect(document.querySelectorAll('[data-testid="agents-message"]')).toHaveLength(1)
  })

  it('add is inert in creation mode, and its tooltip says so', async () => {
    mountDialog()
    await flush()

    fireEvent.click(button('agents-add'))
    await flush()

    expect(button('agents-add').disabled).toBe(true)
    expect(button('agents-add').title).toContain('Already adding')
    // The name and the tooltip are the same words, even when inert.
    expect(button('agents-add').getAttribute('aria-label')).toBe(button('agents-add').title)
    // A second click cannot empty the form the user may be typing into.
    type('agents-label', 'Reviewer')
    fireEvent.click(button('agents-add'))
    expect((field('agents-label') as HTMLInputElement).value).toBe('Reviewer')
  })

  it('a new agent may be written without a model, and the quiet line says it cannot run', async () => {
    calls = stubDialog()
    mountDialog()
    await flush()

    fireEvent.click(button('agents-add'))
    await flush()
    type('agents-label', 'Reviewer')

    expect(modelLine()).toBe(noModelLabel())
    // No model is a legal choice, so the completed form is owed a write — and it
    // goes to the add route.
    await settle()
    expect(postFor('/api/agents/add')?.[1]).toMatchObject({
      id: 'reviewer',
      label: 'Reviewer',
      modelId: null,
    })
  })

  it('clicking a row abandons the creation without asking and shows that agent', async () => {
    calls = stubDialog()
    mountDialog()
    await flush()

    fireEvent.click(button('agents-add'))
    await flush()
    type('agents-label', 'Reviewer')
    fireEvent.click(rowByCaption('Code'))
    await flush()

    // Nothing was written, so nothing needs confirming: the clicked agent is
    // shown, the half-typed form is gone, and the list never gained a row.
    expect(rowByCaption('Code')).toHaveAttribute('aria-current', 'true')
    expect((field('agents-persona') as HTMLTextAreaElement).value).toBe('You edit files.')
    expect(sectionByKey(CREATION_KEY)).toBeNull()
    expect(rowCaptions()).toEqual(['Chat', 'Code', 'Architect', 'Reserved'])
    expect(posts()).toHaveLength(0)
  })

  it('a creation write landing after a row click does not override the selection', async () => {
    // The add answer is held by a gate so the case can click a row while the
    // write is in flight — the late arrival must not drag the user back to the
    // new agent's form.
    let release: (answer: Response) => void = () => {}
    const gate = new Promise<Response>((resolve) => {
      release = resolve
    })
    calls = stubDialog({ saves: { '/api/agents/add': () => gate } })
    mountDialog()
    await flush()

    fireEvent.click(button('agents-add'))
    await flush()
    type('agents-label', 'Reviewer')
    // The pause runs and the write goes out, held by the gate.
    await settle()
    expect(postCount('/api/agents/add')).toBe(1)

    // The user clicks a row while the write is still in flight.
    fireEvent.click(rowByCaption('Code'))
    await flush()

    // The write's answer lands.
    const created = withRows(agentsBody({ rows: dialogRows() }), userRow('reviewer', 'Reviewer'))
    await act(async () => {
      release(jsonResponse(created))
      await vi.advanceTimersByTimeAsync(AUTOSAVE_DELAY_MS + 50)
    })

    // The clicked row is still the selection: the late answer re-baselined the
    // list but did not move the selection off the row the user chose.
    expect(rowByCaption('Code')).toHaveAttribute('aria-current', 'true')
    expect(sectionByKey(CREATION_KEY)).toBeNull()
  })

  it('names the collision instead of reusing an id', async () => {
    mountDialog()
    await flush()

    fireEvent.click(button('agents-add'))
    await flush()
    type('agents-label', 'Code')
    await flush()

    // The creation form's own section is not the stored `code` one, so both are
    // in the DOM at once and the typed id is the one the slug rule made unique.
    expect(rowCaptions()).toContain('Code')
    expect((field('agents-id') as HTMLInputElement).value).toBe('code-2')
    expect(sectionByKey('code')).not.toBeNull()
  })

  it('a hand-edited Id is not overwritten by the next Label edit', async () => {
    mountDialog()
    await flush()

    fireEvent.click(button('agents-add'))
    await flush()
    type('agents-label', 'Reviewer')
    expect((field('agents-id') as HTMLInputElement).value).toBe('reviewer')

    // The id is a choice a chat payload and a saved session name the agent by, so
    // correcting it by hand stops the Label from driving it.
    type('agents-id', 'my-custom-id')
    type('agents-label', 'Reviewer Bot')
    expect((field('agents-id') as HTMLInputElement).value).toBe('my-custom-id')

    // The untouched path still follows the Label: a fresh form slugs as before.
    fireEvent.click(rowByCaption('Chat'))
    await flush()
    fireEvent.click(button('agents-add'))
    await flush()
    type('agents-label', 'Scribe')
    expect((field('agents-id') as HTMLInputElement).value).toBe('scribe')
  })
})

// Delete is a **toolbar verb**: the third slot, offered only for a selected row
// that can be deleted and otherwise **disabled with its reason** in its tooltip —
// never hidden and never silently inert. Its confirmation is the pair at that
// toolbar's right end, carried by the two glyphs and their tooltips alone. The
// form holds no delete affordance at all.
describe('delete, as a toolbar verb', () => {
  it('is live for a user-created agent, and its click asks the pair without writing', async () => {
    calls = stubDialog({
      agents: withRows(agentsBody({ rows: dialogRows() }), userRow('scribe', 'Scribe')),
    })
    mountDialog()
    await flush()
    fireEvent.click(rowByCaption('Scribe'))
    await flush()

    expect(button('agents-delete').disabled).toBe(false)
    // The accessible name and the tooltip are the same words.
    expect(button('agents-delete').title).toBe('Delete agent')
    expect(button('agents-delete').getAttribute('aria-label')).toBe('Delete agent')

    fireEvent.click(button('agents-delete'))
    await flush()

    // The confirm is asked for; nothing has been sent yet, and the selection and
    // the form did not change.
    expect(posts()).toHaveLength(0)
    expect(maybeNode('agents-cancel-delete')).not.toBeNull()
    expect(maybeNode('agents-confirm-delete')).not.toBeNull()
    expect(rowByCaption('Scribe')).toHaveAttribute('aria-current', 'true')
    expect((field('agents-label') as HTMLInputElement).value).toBe('Scribe')
    // While the confirmation is pending both verbs are inert: one destructive
    // action is decided at a time. The card renders the verdicts.
    expect(button('agents-add').disabled).toBe(true)
    expect(button('agents-delete').disabled).toBe(true)
    expect(button('agents-add').title).toContain('confirmation is pending')
    // Focus landed on **Cancel** — the safe answer.
    expect(document.activeElement).toBe(maybeNode('agents-cancel-delete'))
  })

  it('is inert with a reason for a built-in agent, for nothing selected, and for a write in flight', async () => {
    // A built-in row: refused by its flag, and the reason is in the tooltip.
    calls = stubDialog({ agents: agentsBody({ rows: dialogRows() }) })
    mountDialog()
    await flush()
    fireEvent.click(rowByCaption('Code'))
    await flush()

    expect(maybeNode('agents-delete')).not.toBeNull()
    expect(button('agents-delete').disabled).toBe(true)
    expect(button('agents-delete').title).toContain('cannot be deleted')
    expect(button('agents-delete').getAttribute('aria-label')).toBe(button('agents-delete').title)
    // The refusal is a tooltip, not a message: the line stays empty.
    expect(messageText()).toBe('')
    // A click on the inert slot asks nothing.
    fireEvent.click(button('agents-delete'))
    expect(maybeNode('agents-cancel-delete')).toBeNull()
    act(() => useAgentsStore.getState().closeDialog())
    cleanup()

    // Nothing selected, in creation mode: nothing is stored to delete.
    calls = stubDialog({ agents: agentsBody({ rows: dialogRows() }) })
    render(
      <Providers>
        <AgentsDialog />
      </Providers>,
    )
    act(() => useAgentsStore.getState().openDialog())
    await flush()
    fireEvent.click(button('agents-add'))
    await flush()
    expect(button('agents-delete').disabled).toBe(true)
    expect(button('agents-delete').title).toContain('not stored yet')
    cleanup()

    // A write in flight: the reason is the write, not the row.
    let release: ((value: Response) => void) | null = null
    const pending = new Promise<Response>((resolve) => void (release = resolve))
    calls = stubDialog({
      agents: withRows(agentsBody({ rows: dialogRows() }), userRow('scribe', 'Scribe')),
      saves: { '/api/agents/save': () => pending },
    })
    render(
      <Providers>
        <AgentsDialog />
      </Providers>,
    )
    act(() => useAgentsStore.getState().openDialog())
    await flush()
    fireEvent.click(rowByCaption('Scribe'))
    await flush()
    // Typing is what starts the write: auto-save posts it when the form stops
    // changing, and this route never answers.
    type('agents-persona', 'being written')
    await settle()

    expect(button('agents-delete').disabled).toBe(true)
    expect(button('agents-delete').title).toContain('write is in flight')
    await act(async () => {
      release?.({
        ok: true,
        status: 200,
        json: async () => agentsBody({ rows: dialogRows() }),
      } as Response)
      await vi.advanceTimersByTimeAsync(0)
    })
  })

  it('the pair is **absent from the DOM**, and its question is asked beside the verb', async () => {
    calls = stubDialog({
      agents: withRows(agentsBody({ rows: dialogRows() }), userRow('scribe', 'Scribe')),
    })
    mountDialog()
    await flush()
    fireEvent.click(rowByCaption('Scribe'))
    await flush()

    // Not merely invisible: the toolbar holds four slots and two of them hold
    // nothing, so the pair is neither focusable nor announced — and the question's
    // place is already reserved, so nothing is said yet.
    expect(document.querySelectorAll('[data-testid="agents-slot"]')).toHaveLength(4)
    expect(maybeNode('agents-cancel-delete')).toBeNull()
    expect(maybeNode('agents-confirm-delete')).toBeNull()
    expect(questionText()).toBe('')

    fireEvent.click(button('agents-delete'))
    await flush()

    // Exactly two slots gained a button, and the toolbar still holds four slots —
    // so the two verbs kept the slots they were in and the height is the
    // toolbar's own, unchanged by content.
    const slots = [...document.querySelectorAll('[data-testid="agents-slot"]')]
    expect(slots).toHaveLength(4)
    expect(slots[1]?.querySelector('[data-testid="agents-delete"]')).not.toBeNull()
    expect(slots[2]?.querySelector('[data-testid="agents-cancel-delete"]')).not.toBeNull()
    expect(slots[3]?.querySelector('[data-testid="agents-confirm-delete"]')).not.toBeNull()

    // The question names the row and asks, and it sits **beside the verb that
    // asked** — the two answers are right after it.
    expect(questionText()).toBe('Delete agent “Scribe”?')
    // The two verbs and the pair's two slots, then the question on the row under
    // them: the answers are right beside the verb that asked, not at a far end.
    expect(
      [...node('agents-toolbar').children].map((child) => child.getAttribute('data-testid')),
    ).toEqual([
      'agents-slot',
      'agents-slot',
      'agents-slot',
      'agents-slot',
      'agents-delete-question',
    ])
    expect(button('agents-cancel-delete').title).toBe('Cancel delete')
    expect(button('agents-confirm-delete').title).toBe('Confirm delete')

    // The card's one message line stays out of it: the question is the toolbar's.
    expect(messageText()).toBe('')
  })

  it('`Cancel delete` hides the pair and restores **nothing** — including what was typed', async () => {
    calls = stubDialog({
      agents: withRows(agentsBody({ rows: dialogRows() }), userRow('scribe', 'Scribe')),
    })
    mountDialog()
    await flush()
    fireEvent.click(rowByCaption('Scribe'))
    await flush()

    type('agents-persona', 'typed and not saved')
    fireEvent.click(button('agents-delete'))
    await flush()
    fireEvent.click(button('agents-cancel-delete'))
    await flush()

    // The pair is gone, and nothing else changed: same selection, same form, same
    // typing — nothing was written, so there was nothing to restore.
    expect(maybeNode('agents-cancel-delete')).toBeNull()
    expect(maybeNode('agents-confirm-delete')).toBeNull()
    expect(rowByCaption('Scribe')).toHaveAttribute('aria-current', 'true')
    expect((field('agents-persona') as HTMLTextAreaElement).value).toBe('typed and not saved')
    expect(posts()).toHaveLength(0)
    // And the verb is live again: the card is back where it was.
    expect(button('agents-delete').disabled).toBe(false)
  })

  it('`Confirm delete` posts the delete and selects the **next** row', async () => {
    const rows = [
      ...dialogRows(),
      userRow('scribe', 'Scribe'),
      userRow('proofreader', 'Proofreader'),
    ]
    const answer = agentsBody({ rows: rows.filter((row) => row.id !== 'scribe') })
    calls = stubDialog({
      agents: agentsBody({ rows }),
      saves: { '/api/agents/delete': answer },
    })
    mountDialog()
    await flush()
    fireEvent.click(rowByCaption('Scribe'))
    await flush()

    fireEvent.click(button('agents-delete'))
    await flush()
    fireEvent.click(button('agents-confirm-delete'))
    await flush()

    expect(postFor('/api/agents/delete')?.[1]).toEqual({ id: 'scribe' })
    // The list is the store's answer, and the row after the deleted one is the
    // selected one.
    expect(rowCaptions()).toEqual(['Chat', 'Code', 'Architect', 'Reserved', 'Proofreader'])
    expect(rowByCaption('Proofreader')).toHaveAttribute('aria-current', 'true')
    expect((field('agents-label') as HTMLInputElement).value).toBe('Proofreader')
    // The pair went away with the delete it was asked for.
    expect(maybeNode('agents-cancel-delete')).toBeNull()
  })

  it('deleting one agent leaves another agent’s typed edits alone', async () => {
    const rows = [
      ...dialogRows(),
      userRow('scribe', 'Scribe'),
      userRow('proofreader', 'Proofreader'),
    ]
    const answer = agentsBody({ rows: rows.filter((row) => row.id !== 'scribe') })
    calls = stubDialog({
      agents: agentsBody({ rows }),
      saves: { '/api/agents/delete': answer },
    })
    mountDialog()
    await flush()

    // Type into Chat, then delete a different, deletable row.
    type('agents-label', 'Chatting')
    type('agents-persona', 'typed and not saved')
    fireEvent.click(rowByCaption('Scribe'))
    await flush()
    fireEvent.click(button('agents-delete'))
    await flush()
    fireEvent.click(button('agents-confirm-delete'))
    await flush()

    // Chat still holds what was typed in it — the delete was Scribe's alone, and
    // nothing has been written for Chat yet (the pause has not run).
    fireEvent.click(rowByCaption('Chatting'))
    expect((field('agents-label') as HTMLInputElement).value).toBe('Chatting')
    expect((field('agents-persona') as HTMLTextAreaElement).value).toBe('typed and not saved')
    expect(postCount('/api/agents/save')).toBe(0)

    // `Close` does not ask about it and does not lose it: the flush writes the row
    // the delete left behind, then leaves.
    fireEvent.click(button('agents-close'))
    await settle()
    expect(postFor('/api/agents/save')?.[1]).toMatchObject({ id: 'chat', label: 'Chatting' })
    expect(useAgentsStore.getState().dialogOpen).toBe(false)
  })

  it('deleting the **last** row selects the previous one', async () => {
    const rows = [
      ...dialogRows(),
      userRow('scribe', 'Scribe'),
      userRow('proofreader', 'Proofreader'),
    ]
    const answer = agentsBody({ rows: rows.filter((row) => row.id !== 'proofreader') })
    calls = stubDialog({
      agents: agentsBody({ rows }),
      saves: { '/api/agents/delete': answer },
    })
    mountDialog()
    await flush()
    fireEvent.click(rowByCaption('Proofreader'))
    await flush()

    fireEvent.click(button('agents-delete'))
    await flush()
    fireEvent.click(button('agents-confirm-delete'))
    await flush()

    expect(rowCaptions()).toEqual(['Chat', 'Code', 'Architect', 'Reserved', 'Scribe'])
    expect(rowByCaption('Scribe')).toHaveAttribute('aria-current', 'true')
  })

  it('a delete that leaves the list empty leaves **no selection**', async () => {
    calls = stubDialog({
      agents: withRows(agentsBody({ rows: dialogRows() }), userRow('scribe', 'Scribe')),
      saves: { '/api/agents/delete': { agents: [], caps: CAPS, findings: [] } },
    })
    mountDialog()
    await flush()
    fireEvent.click(rowByCaption('Scribe'))
    await flush()

    fireEvent.click(button('agents-delete'))
    await flush()
    fireEvent.click(button('agents-confirm-delete'))
    await flush()

    expect(rowButtons()).toHaveLength(0)
    expect(rowButtons().some((row) => row.getAttribute('aria-current') === 'true')).toBe(false)
    // With an empty list the delete verb is inert with its reason, and add stays
    // live — creating needs no existing row.
    expect(button('agents-delete').disabled).toBe(true)
    // "nothing selected" is its own reason — the delete verb has no row to act on,
    // which is not the same sentence as a row that cannot be deleted.
    expect(button('agents-delete').title).toContain('Select an agent')
    expect(button('agents-add').disabled).toBe(false)
  })

  it('selecting another agent while the confirmation is pending cancels it and deletes nothing', async () => {
    calls = stubDialog({
      agents: withRows(agentsBody({ rows: dialogRows() }), userRow('scribe', 'Scribe')),
    })
    mountDialog()
    await flush()
    fireEvent.click(rowByCaption('Scribe'))
    await flush()

    fireEvent.click(button('agents-delete'))
    await flush()
    expect(maybeNode('agents-cancel-delete')).not.toBeNull()

    fireEvent.click(rowByCaption('Code'))
    await flush()

    // The destructive action did not survive the selection moving.
    expect(maybeNode('agents-cancel-delete')).toBeNull()
    expect(maybeNode('agents-confirm-delete')).toBeNull()
    expect(posts()).toHaveLength(0)
    expect(rowByCaption('Code')).toHaveAttribute('aria-current', 'true')
    // And the verb now answers for the row that is selected: Code is a built-in.
    expect(button('agents-delete').disabled).toBe(true)
  })

  it('the per-agent form holds no delete affordance at all', async () => {
    calls = stubDialog({
      agents: withRows(agentsBody({ rows: dialogRows() }), userRow('scribe', 'Scribe')),
    })
    mountDialog()
    await flush()
    fireEvent.click(rowByCaption('Scribe'))
    await flush()

    for (const section of document.querySelectorAll('[data-testid="agents-section"]')) {
      expect(section.textContent).not.toMatch(/\bDelete\b/)
      expect(section.textContent).not.toMatch(/Keep it/)
      expect(section.querySelectorAll('button')).toHaveLength(0)
    }
  })
})

// There is no `Save` verb: a form is written when it **stops changing**. The card
// stays open through a write, the written agent stays selected, and the list
// re-baselines on the store's answer — which is also how another agent's typing
// survives it.
describe('auto-save (a form is written when it stops changing)', () => {
  it('has no Save verb anywhere, in any state', async () => {
    calls = stubDialog({
      agents: withRows(agentsBody({ rows: dialogRows() }), userRow('scribe', 'Scribe')),
    })
    mountDialog()
    await flush()

    expect(document.body.textContent).not.toMatch(/\bSave\b/)
    fireEvent.click(button('agents-add'))
    await flush()
    expect(document.body.textContent).not.toMatch(/\bSave\b/)
  })

  it('posts the edited agent to the save route once the form stops changing, and stays open', async () => {
    const saved = dialogRows().map((row) => (row.id === 'code' ? { ...row, label: 'Coder' } : row))
    calls = stubDialog({
      agents: agentsBody({ rows: dialogRows() }),
      saves: { '/api/agents/save': agentsBody({ rows: saved }) },
    })
    mountDialog()
    await flush()
    fireEvent.click(rowByCaption('Code'))
    await flush()

    type('agents-label', 'Coder')
    type('agents-persona', 'You edit files.\nNever guess.')
    const switches = [
      ...shownSection().querySelectorAll<HTMLInputElement>('input[type="checkbox"]'),
    ]
    fireEvent.click(switches[0] as HTMLInputElement)
    // Nothing goes out while the hand is still typing.
    expect(posts()).toHaveLength(0)

    await settle()

    expect(postFor('/api/agents/save')?.[1]).toMatchObject({
      id: 'code',
      label: 'Coder',
      mcpEnable: false,
      lspEnable: true,
      systemMessage: 'You edit files.\nNever guess.',
      modelId: 2,
      maxToolIteration: 25,
    })
    // The answer re-baselines the card, so the caption follows the server's row.
    expect(rowCaptions()).toContain('Coder')
    // ...the written agent is still the selected one, and the card is still open.
    expect(rowByCaption('Coder')).toHaveAttribute('aria-current', 'true')
    expect(useAgentsStore.getState().dialogOpen).toBe(true)
  })

  it('writes one form per shape: the same bytes are never posted twice', async () => {
    calls = stubDialog()
    mountDialog()
    await flush()
    fireEvent.click(rowByCaption('Code'))
    await flush()

    type('agents-persona', 'You edit files. Carefully.')
    await settle()
    expect(posts()).toHaveLength(1)

    // A pause with no keystroke re-runs the schedule and owes nothing: a write the
    // store answered without taking must not loop.
    await settle()
    await settle()
    expect(posts()).toHaveLength(1)

    // The next keystroke is a new shape, and is written again.
    type('agents-persona', 'You edit files. Carefully, then verify.')
    await settle()
    expect(posts()).toHaveLength(2)
  })

  it('writes every form the card holds, not only the one on screen', async () => {
    calls = stubDialog()
    mountDialog()
    await flush()

    // Type into Chat, switch to Code and type there too.
    type('agents-label', 'Chatting')
    fireEvent.click(rowByCaption('Code'))
    await flush()
    type('agents-persona', 'You edit files. Carefully.')
    await settle()

    expect(
      posts()
        .map(([, body]) => body.id)
        .sort(),
    ).toEqual(['chat', 'code'])
    // Each write answers the whole list and re-baselines only the row it wrote: the
    // other agent keeps what was typed in it.
    fireEvent.click(rowByCaption('Chatting'))
    await flush()
    expect((field('agents-label') as HTMLInputElement).value).toBe('Chatting')
  })

  it('switching rows and back preserves what was typed in each form', async () => {
    mountDialog()
    await flush()

    type('agents-label', 'Chatting')
    type('agents-persona', 'one')
    fireEvent.click(rowByCaption('Code'))
    await flush()
    type('agents-label', 'Coding')
    type('agents-persona', 'two')
    fireEvent.click(rowByCaption('Architect'))
    await flush()
    fireEvent.click(rowByCaption('Chatting'))
    await flush()

    expect((field('agents-label') as HTMLInputElement).value).toBe('Chatting')
    expect((field('agents-persona') as HTMLTextAreaElement).value).toBe('one')
    fireEvent.click(rowByCaption('Coding'))
    await flush()
    expect((field('agents-label') as HTMLInputElement).value).toBe('Coding')
    expect((field('agents-persona') as HTMLTextAreaElement).value).toBe('two')
  })

  it('a new agent arrives from the completed form, its row appears selected, and the card stays open', async () => {
    const created = [...dialogRows(), userRow('scribe', 'Scribe')]
    calls = stubDialog({
      agents: agentsBody({ rows: dialogRows() }),
      saves: { '/api/agents/add': agentsBody({ rows: created }) },
    })
    mountDialog()
    await flush()

    fireEvent.click(button('agents-add'))
    await flush()
    type('agents-label', 'Scribe')

    // Nothing was written by adding, and the list gained no row for it — and the
    // pause has not run yet either.
    expect(posts()).toHaveLength(0)
    expect(rowCaptions()).toEqual(['Chat', 'Code', 'Architect', 'Reserved'])

    await settle()

    expect(postFor('/api/agents/add')?.[1]).toMatchObject({ id: 'scribe', label: 'Scribe' })
    // The new agent's row is there now, selected, and the form stayed open on it.
    expect(rowCaptions()).toEqual(['Chat', 'Code', 'Architect', 'Reserved', 'Scribe'])
    expect(rowByCaption('Scribe')).toHaveAttribute('aria-current', 'true')
    expect(sectionByKey(CREATION_KEY)).toBeNull()
    expect((field('agents-label') as HTMLInputElement).value).toBe('Scribe')
    expect(useAgentsStore.getState().dialogOpen).toBe(true)
  })

  // The Phase 4 exit criterion, in one case: the card's write is the composer's
  // read. A saved row has to be what the dropdown answers with, with no reload and
  // no refetch of its own — which is only true because the write replaces the one
  // cache entry both surfaces read.
  it('a write lands in the cache the composer’s dropdown reads', async () => {
    const saved = dialogRows().map((row) => (row.id === 'code' ? { ...row, label: 'Coder' } : row))
    calls = stubDialog({
      agents: agentsBody({ rows: dialogRows() }),
      saves: { '/api/agents/save': agentsBody({ rows: saved }) },
    })
    useAgentsStore.setState({ current: 'code' })
    mountDialog()
    await flush()

    expect(queryClient.getQueryData<AgentsPayload>(queryKeys.agents())?.agents).toHaveLength(4)

    type('agents-label', 'Coder')
    await settle()

    const cached = queryClient.getQueryData<AgentsPayload>(queryKeys.agents())
    expect(cached?.agents.find((row) => row.id === 'code')?.label).toBe('Coder')
    // The card and the dropdown name one list: the row the composer would run as
    // is the row the write answered, not the one it read.
    expect(agentInPlay({ data: cached }, 'code')?.label).toBe('Coder')
  })

  it('an untouched agent is never written — the baseline is the gate', async () => {
    calls = stubDialog()
    mountDialog()
    await flush()

    // Open, look around, touch nothing: the store already holds every form, so
    // auto-save has nothing to post.
    fireEvent.click(rowByCaption('Code'))
    await flush()
    await settle()
    expect(posts()).toHaveLength(0)
  })

  it('a refused write keeps the card open with the server’s sentence in the line', async () => {
    const detail = "label: an agent labelled 'Code' already exists."
    calls = stubDialog({
      agents: agentsBody({ rows: dialogRows() }),
      saves: { '/api/agents/save': () => Promise.resolve(refusal(detail)) },
    })
    mountDialog()
    await flush()

    type('agents-label', 'Chatter')
    await settle()

    // The store's own words, verbatim, announced as an alert, and nowhere else.
    expect(messageText()).toBe(detail)
    expect(messageRole()).toBe('alert')
    expect(document.querySelectorAll('[role="alert"]')).toHaveLength(1)
    expect(useAgentsStore.getState().dialogOpen).toBe(true)
    // A refusal is not a write that happened: the card stays open and closes nothing.
  })

  it('the next keystroke after a refusal earns a new write, and its success empties the line', async () => {
    const rows = dialogRows()
    calls = stubDialog({
      agents: agentsBody({ rows }),
      saves: {
        '/api/agents/save': [refusal('the store refused'), agentsBody({ rows })],
      },
    })
    mountDialog()
    await flush()

    type('agents-label', 'Chatter')
    await settle()
    expect(messageText()).toBe('the store refused')

    // The refused bytes are not posted again on their own: a refusal is said, and
    // the next thing typed is what asks the store again.
    await settle()
    expect(messageText()).toBe('the store refused')

    type('agents-label', 'Chatter Two')
    await settle()
    expect(messageText()).toBe('')
  })

  it('a write that never reached the store is owed again on the next pause', async () => {
    const rows = dialogRows()
    let attempts = 0
    calls = stubDialog({
      agents: agentsBody({ rows }),
      saves: {
        '/api/agents/save': () => {
          attempts += 1
          return attempts === 1
            ? Promise.reject(new TypeError('Failed to fetch'))
            : Promise.resolve(jsonResponse(agentsBody({ rows })))
        },
      },
    })
    mountDialog()
    await flush()

    type('agents-label', 'Chatter')
    await settle()
    // The bytes never reached the store: the band says so, and the write is owed.
    expect(messageText()).toContain('Network unavailable')
    expect(postCount('/api/agents/save')).toBe(1)

    // The next pause posts the owed bytes again, and the success empties the line.
    await settle()
    expect(postCount('/api/agents/save')).toBe(2)
    expect(messageText()).toBe('')
  })

  it('keeps the characters typed while a save was in flight', async () => {
    // Every save is held by hand, so a case releases them one at a time.
    const releases: ((value: Response) => void)[] = []
    const answer = (persona: string) =>
      withRows(agentsBody({ rows: dialogRows() }), {
        ...userRow('scribe', 'Scribe'),
        systemMessage: persona,
      })
    calls = stubDialog({
      agents: withRows(agentsBody({ rows: dialogRows() }), userRow('scribe', 'Scribe')),
      saves: {
        '/api/agents/save': () => new Promise<Response>((resolve) => void releases.push(resolve)),
      },
    })
    mountDialog()
    await flush()
    fireEvent.click(rowByCaption('Scribe'))
    await flush()

    // The pause posts the form, and the route holds the answer.
    type('agents-persona', 'first')
    await settle()
    // A character typed while the write is in flight.
    type('agents-persona', 'first and more')

    // The first answer lands holding the bytes that were sent. The form keeps the
    // character typed during the write — it is not eaten by the re-baseline.
    await act(async () => {
      releases[0]?.({ ok: true, status: 200, json: async () => answer('first') } as Response)
      await vi.advanceTimersByTimeAsync(0)
    })
    expect((field('agents-persona') as HTMLTextAreaElement).value).toBe('first and more')

    // The moved value is owed the next write, which lands and stores what the form held.
    await act(async () => {
      releases[1]?.({
        ok: true,
        status: 200,
        json: async () => answer('first and more'),
      } as Response)
      await vi.advanceTimersByTimeAsync(0)
    })
    expect((field('agents-persona') as HTMLTextAreaElement).value).toBe('first and more')
  })

  it('keeps the characters typed while a delete was in flight', async () => {
    let release: ((value: Response) => void) | null = null
    const pending = new Promise<Response>((resolve) => void (release = resolve))
    calls = stubDialog({
      agents: withRows(agentsBody({ rows: dialogRows() }), userRow('scribe', 'Scribe')),
      saves: { '/api/agents/delete': () => pending },
    })
    mountDialog()
    await flush()
    fireEvent.click(rowByCaption('Scribe'))
    await flush()
    fireEvent.click(button('agents-delete'))
    await flush()
    fireEvent.click(button('agents-confirm-delete'))
    await flush()

    // Typing into another agent's form while the delete is in flight.
    fireEvent.click(rowByCaption('Code'))
    await flush()
    type('agents-persona', 'typed during delete')

    await act(async () => {
      release?.({
        ok: true,
        status: 200,
        json: async () => agentsBody({ rows: dialogRows() }),
      } as Response)
      await vi.advanceTimersByTimeAsync(0)
    })

    const code = useAgentsStore.getState().draft?.entries.find((entry) => entry.id === 'code')
    expect(code?.personaText).toBe('typed during delete')
  })
})

// A close drops the forms on purpose, so a read or a delete still in flight when
// the card leaves must not bring them back when its answer lands late.
describe('a close during a read or a delete', () => {
  it('a late read answer does not repopulate the forms after a close', async () => {
    let release: ((value: Response) => void) | null = null
    const pending = new Promise<Response>((resolve) => void (release = resolve))
    calls = stubDialog({ read: () => pending })
    mountDialog()
    await flush()

    // The read is still in flight: the card holds no forms yet.
    expect(useAgentsStore.getState().draft).toBeNull()

    fireEvent.click(button('agents-close'))
    await flush()
    expect(useAgentsStore.getState().dialogOpen).toBe(false)

    await act(async () => {
      release?.(jsonResponse(agentsBody({ rows: dialogRows() })))
      await vi.advanceTimersByTimeAsync(0)
    })

    // The close dropped the forms; the late answer must not bring them back.
    expect(useAgentsStore.getState().draft).toBeNull()
    expect(useAgentsStore.getState().sectionKey).toBeNull()
  })

  it('a late delete answer does not repopulate the forms after a close', async () => {
    let release: ((value: Response) => void) | null = null
    const pending = new Promise<Response>((resolve) => void (release = resolve))
    calls = stubDialog({
      agents: withRows(agentsBody({ rows: dialogRows() }), userRow('scribe', 'Scribe')),
      saves: { '/api/agents/delete': () => pending },
    })
    mountDialog()
    await flush()
    fireEvent.click(rowByCaption('Scribe'))
    await flush()
    fireEvent.click(button('agents-delete'))
    await flush()
    fireEvent.click(button('agents-confirm-delete'))
    await flush()

    // The delete is in flight; the card closes before it answers.
    fireEvent.click(button('agents-close'))
    await flush()
    expect(useAgentsStore.getState().dialogOpen).toBe(false)

    await act(async () => {
      release?.(jsonResponse(agentsBody({ rows: dialogRows() })))
      await vi.advanceTimersByTimeAsync(0)
    })

    // The close dropped the forms; the late answer must not bring them back.
    expect(useAgentsStore.getState().draft).toBeNull()
    expect(useAgentsStore.getState().sectionKey).toBeNull()
  })
})

// `Close` is the card's only exit, and it asks nothing: auto-save has already
// written what stopped changing, so the only thing leaving could drop is a
// keystroke still inside the debounce window — and the close flushes that first.
// Escape and a backdrop click are the same verb, so they flush too rather than
// being a silent way out that loses typing.
describe('nothing typed is left behind by a gesture', () => {
  it('`Close` inside the debounce window writes the keystroke and leaves', async () => {
    calls = stubDialog()
    mountDialog()
    await flush()
    type('agents-label', 'Chatting')

    // Nothing has gone out yet: the pause has not run.
    expect(posts()).toHaveLength(0)

    fireEvent.click(button('agents-close'))
    await settle()

    // The flush wrote it, and the card left on the spot: there is no question
    // left to ask, because leaving loses nothing.
    expect(postFor('/api/agents/save')?.[1]).toMatchObject({ id: 'chat', label: 'Chatting' })
    expect(useAgentsStore.getState().dialogOpen).toBe(false)
  })

  it('`Close` abandons a pending delete and still writes the form', async () => {
    calls = stubDialog({
      agents: withRows(agentsBody({ rows: dialogRows() }), userRow('scribe', 'Scribe')),
    })
    mountDialog()
    await flush()
    fireEvent.click(rowByCaption('Scribe'))
    await flush()
    type('agents-persona', 'typed before the close')
    // The pending question holds auto-save back.
    fireEvent.click(button('agents-delete'))
    await flush()
    expect(maybeNode('agents-confirm-delete')).not.toBeNull()

    fireEvent.click(button('agents-close'))
    await settle()

    // The close drops the question and still writes the form it is leaving.
    expect(useAgentsStore.getState().dialogOpen).toBe(false)
    expect(postFor('/api/agents/save')?.[1]).toMatchObject({
      id: 'scribe',
      systemMessage: 'typed before the close',
    })
  })

  it('with nothing owed, `Close` writes nothing and leaves at once', async () => {
    calls = stubDialog()
    mountDialog()
    await flush()

    fireEvent.click(button('agents-close'))
    await flush()

    expect(useAgentsStore.getState().dialogOpen).toBe(false)
    expect(posts()).toHaveLength(0)
  })

  it('a keystroke in a row the user left behind is written by the close too', async () => {
    calls = stubDialog()
    mountDialog()
    await flush()
    type('agents-label', 'Chatting')
    fireEvent.click(rowByCaption('Code'))
    await flush()

    fireEvent.click(button('agents-close'))
    await settle()

    // The card holds one form per agent, so the flush writes that row too.
    expect(posts().map(([, body]) => body.id)).toEqual(['chat'])
    expect(useAgentsStore.getState().dialogOpen).toBe(false)
  })

  it('Escape and a backdrop click are `Close`, so they flush as it does', async () => {
    // Escape: Material routes it through the same close handler the button uses,
    // so it cannot be a silent way out that drops a keystroke.
    calls = stubDialog()
    mountDialog()
    await flush()
    type('agents-label', 'Chatting')

    // The keydown belongs to the open dialog's root, which is where Material's
    // Modal listens for it.
    const root = document.querySelector('[role="presentation"]') as HTMLElement
    fireEvent.keyDown(root, { key: 'Escape' })
    await settle()
    expect(postFor('/api/agents/save')?.[1]).toMatchObject({ label: 'Chatting' })
    expect(useAgentsStore.getState().dialogOpen).toBe(false)
    cleanup()

    // A backdrop click is the same gesture and the same flush.
    calls = stubDialog()
    render(
      <Providers>
        <AgentsDialog />
      </Providers>,
    )
    act(() => useAgentsStore.getState().openDialog())
    await flush()
    fireEvent.click(rowByCaption('Code'))
    await flush()
    type('agents-persona', 'typed')

    // The container is the dimmed area: a click that starts and ends there is the
    // backdrop, and Material hands it to the same close verb.
    const backdrop = node('agents-backdrop')
    fireEvent.mouseDown(backdrop)
    fireEvent.click(backdrop)
    await settle()
    expect(posts().map(([, body]) => body.id)).toEqual(['code'])
    expect(useAgentsStore.getState().dialogOpen).toBe(false)
  })

  it('closing straight after a write costs nothing and posts nothing more', async () => {
    const saved = dialogRows().map((row) => (row.id === 'code' ? { ...row, label: 'Coder' } : row))
    calls = stubDialog({
      agents: agentsBody({ rows: dialogRows() }),
      saves: { '/api/agents/save': agentsBody({ rows: saved }) },
    })
    mountDialog()
    await flush()
    fireEvent.click(rowByCaption('Code'))
    await flush()

    type('agents-label', 'Coder')
    await settle()
    expect(posts()).toHaveLength(1)

    // The write made the stored state the truth, so the close has nothing left to
    // flush: it just leaves.
    fireEvent.click(button('agents-close'))
    await settle()

    expect(posts()).toHaveLength(1)
    expect(useAgentsStore.getState().dialogOpen).toBe(false)
  })

  it('focus returns to the toolbar when a delete pair is cancelled or answered', async () => {
    const rows = [
      ...dialogRows(),
      userRow('scribe', 'Scribe'),
      userRow('proofreader', 'Proofreader'),
    ]
    const answer = agentsBody({ rows: rows.filter((row) => row.id !== 'scribe') })
    calls = stubDialog({
      agents: agentsBody({ rows }),
      saves: { '/api/agents/delete': answer },
    })
    mountDialog()
    await flush()
    fireEvent.click(rowByCaption('Scribe'))
    await flush()

    // Cancel: the Delete verb that asked takes focus back.
    fireEvent.click(button('agents-delete'))
    await flush()
    expect(document.activeElement).toBe(maybeNode('agents-cancel-delete'))
    fireEvent.click(button('agents-cancel-delete'))
    await flush()
    expect(document.activeElement).toBe(maybeNode('agents-delete'))

    // Confirm: the pair leaves the DOM, so focus lands on the successor row the
    // delete selects — not at the start of the page.
    fireEvent.click(button('agents-delete'))
    await flush()
    fireEvent.click(button('agents-confirm-delete'))
    await flush()
    const successor = rowByCaption('Proofreader')
    expect(successor).toHaveAttribute('aria-current', 'true')
    expect(document.activeElement).toBe(successor)
  })

  it('a pending delete is abandoned when `Close` is clicked, and nothing was written', async () => {
    calls = stubDialog({
      agents: withRows(agentsBody({ rows: dialogRows() }), userRow('scribe', 'Scribe')),
    })
    mountDialog()
    await flush()
    fireEvent.click(rowByCaption('Scribe'))
    await flush()
    fireEvent.click(button('agents-delete'))
    await flush()
    expect(maybeNode('agents-confirm-delete')).not.toBeNull()

    fireEvent.click(button('agents-close'))
    await flush()

    // The delete is gone — nothing was written for it — and the card leaves at
    // once: there is no question left to ask on the way out.
    expect(maybeNode('agents-confirm-delete')).toBeNull()
    expect(maybeNode('agents-cancel-delete')).toBeNull()
    expect(useAgentsStore.getState().dialogOpen).toBe(false)
    expect(posts()).toHaveLength(0)
  })

  it('a pending delete holds auto-save back until it is answered', async () => {
    calls = stubDialog({
      agents: withRows(agentsBody({ rows: dialogRows() }), userRow('scribe', 'Scribe')),
    })
    mountDialog()
    await flush()
    fireEvent.click(rowByCaption('Scribe'))
    await flush()
    type('agents-persona', 'typed while asked')
    fireEvent.click(button('agents-delete'))
    await flush()

    // A keystroke cannot answer a destructive question: the write waits, and the
    // typing is held rather than lost.
    await settle()
    expect(posts()).toHaveLength(0)

    // Answering it lets the owed write through.
    fireEvent.click(button('agents-cancel-delete'))
    await settle()
    expect(posts().map(([, body]) => body.id)).toEqual(['scribe'])
  })
})

describe('the toolbar over the list', () => {
  it('the card is titled `Agents` and its accessible name follows', async () => {
    mountDialog()
    await flush()

    expect(node('agents-title').textContent).toBe('Agents')
    // The named element is the dialog itself, which Material puts on the paper.
    expect(document.querySelector('[role="dialog"]')).toHaveAccessibleName('Agents')
  })

  // The old file read the body's four children off Pico's class names. The
  // structure it described is the card's, not the framework's: the three parts of
  // the left column in order, and the form as the column beside it.
  it('holds the heading, the toolbar and the list in the left column, the form beside it', async () => {
    mountDialog()
    await flush()

    const column = node('agents-nav').parentElement as HTMLElement
    expect([...column.children].map((child) => child.getAttribute('data-testid'))).toEqual([
      'agents-heading',
      'agents-toolbar',
      'agents-nav',
    ])
    // The form column is the left column's sibling, not something nested in it.
    expect(column.parentElement?.contains(node('agents-section'))).toBe(true)
    expect(column.contains(node('agents-section'))).toBe(false)
  })

  it('the heading reads `Agents` in every state, creation mode included', async () => {
    mountDialog()
    await flush()

    expect(node('agents-heading').textContent).toBe('Agents')
    fireEvent.click(button('agents-add'))
    await flush()
    expect(node('agents-heading').textContent).toBe('Agents')
    expect(node('agents-title').textContent).toBe('Agents')
  })

  it('holds four fixed slots, two of them verbs', async () => {
    mountDialog()
    await flush()

    const slots = [...document.querySelectorAll('[data-testid="agents-slot"]')]
    expect(slots).toHaveLength(4)
    // The two verbs are always in the first two slots — delete disabled with its
    // reason, never hidden, and no `Save` among them. The confirmation pair's two
    // slots are empty until a confirmation is pending.
    expect(slots[0]?.querySelector('[data-testid="agents-add"]')).not.toBeNull()
    expect(slots[1]?.querySelector('[data-testid="agents-delete"]')).not.toBeNull()
    expect(slots[2]?.querySelector('button')).toBeNull()
    expect(slots[3]?.querySelector('button')).toBeNull()
  })

  it('the verbs are Material icon buttons: a decorative glyph, named, no inline svg of our own', async () => {
    mountDialog()
    await flush()

    for (const testid of ['agents-add', 'agents-delete']) {
      const verb = button(testid)
      const glyph = verb.querySelector('svg') as SVGSVGElement
      expect(glyph).not.toBeNull()
      // The glyph is decorative: the button's own name says what it does.
      expect(glyph.getAttribute('aria-hidden')).toBe('true')
      // The accessible name and the tooltip are the same words.
      expect(verb.getAttribute('aria-label')).toBe(verb.title)
    }
  })

  it('the two slots say their own names when they are live', async () => {
    calls = stubDialog({
      agents: withRows(agentsBody({ rows: dialogRows() }), userRow('scribe', 'Scribe')),
    })
    mountDialog()
    await flush()
    fireEvent.click(rowByCaption('Scribe'))
    await flush()

    expect(button('agents-add').getAttribute('aria-label')).toBe('Add agent')
    expect(button('agents-add').disabled).toBe(false)
    expect(button('agents-delete').getAttribute('aria-label')).toBe('Delete agent')
    expect(button('agents-delete').disabled).toBe(false)
  })

  it('an inert slot always says why, in the words a reader and a hover both get', async () => {
    calls = stubDialog({ agents: null })
    mountDialog()
    await flush()

    // Nothing was read: both verbs are inert, and each explains itself.
    for (const testid of ['agents-add', 'agents-delete']) {
      const verb = button(testid)
      expect(verb.disabled).toBe(true)
      expect(verb.title).toContain('not been read')
      expect(verb.getAttribute('aria-label')).toBe(verb.title)
    }
  })

  it('a write in flight says so in the band, not on a verb', async () => {
    // With no `Save` slot there is no `Saving…` label to keep together: progress is
    // the one message line's, and the verbs answer only for themselves.
    let release: ((value: Response) => void) | null = null
    const pending = new Promise<Response>((resolve) => void (release = resolve))
    calls = stubDialog({
      agents: withRows(agentsBody({ rows: dialogRows() }), userRow('scribe', 'Scribe')),
      saves: { '/api/agents/save': () => pending },
    })
    mountDialog()
    await flush()
    fireEvent.click(rowByCaption('Scribe'))
    await flush()

    type('agents-persona', 'being written')
    await settle()

    expect(messageText()).toBe('Saving…')
    // Both verbs are inert for the same write, and each says so. The delete slot's
    // reason here is the write and not the row's own flag, because Scribe is a
    // deletable row.
    for (const testid of ['agents-add', 'agents-delete']) {
      expect(button(testid).disabled, testid).toBe(true)
      expect(button(testid).title, testid).toContain('write is in flight')
      expect(button(testid).getAttribute('aria-label')).toBe(button(testid).title)
    }

    await act(async () => {
      release?.({
        ok: true,
        status: 200,
        json: async () => agentsBody({ rows: dialogRows() }),
      } as Response)
      await vi.advanceTimersByTimeAsync(0)
    })
    expect(messageText()).toBe('')
  })

  it('in creation mode both verbs are inert, each with its reason', async () => {
    mountDialog()
    await flush()
    fireEvent.click(button('agents-add'))
    await flush()

    // Nothing is selected, add is inert because a creation is already being typed,
    // and delete has no stored row to act on.
    expect(button('agents-add').disabled).toBe(true)
    expect(button('agents-delete').disabled).toBe(true)
    expect(button('agents-delete').title).toContain('not stored yet')
  })

  it('renders no Edit button anywhere — the selection is the edit mode', async () => {
    mountDialog()
    await flush()

    expect(document.body.textContent).not.toMatch(/\bEdit\b/)
    // Clicking a row shows that agent's form; that is the only way in.
    fireEvent.click(rowByCaption('Architect'))
    await flush()
    expect(rowByCaption('Architect')).toHaveAttribute('aria-current', 'true')
    expect(sectionByKey(CREATION_KEY)).toBeNull()
    // The other sections stay in the DOM, hidden rather than unmounted.
    expect(
      document.querySelectorAll('[data-testid="agents-section"][data-shown="false"]').length,
    ).toBeGreaterThan(0)
  })
})

describe('the accessible names and the absent pairs', () => {
  const LIVE_SLOT_LABELS: Record<string, string> = {
    'agents-add': 'Add agent',
    'agents-delete': 'Delete agent',
    'agents-cancel-delete': 'Cancel delete',
    'agents-confirm-delete': 'Confirm delete',
  }

  function slotButtons(): HTMLButtonElement[] {
    return [...node('agents-toolbar').querySelectorAll<HTMLButtonElement>('button')]
  }

  it('every rendered slot button, in every state, has a name equal to its tooltip', async () => {
    calls = stubDialog({
      agents: withRows(agentsBody({ rows: dialogRows() }), userRow('scribe', 'Scribe')),
    })
    mountDialog()
    await flush()

    const checked: string[] = []
    const sweep = (where: string): void => {
      for (const verb of slotButtons()) {
        const name = verb.getAttribute('aria-label')
        // The equality, not the two strings: an edit to one side fails here.
        expect(name, `${where}: a slot has no accessible name`).toBeTruthy()
        expect(name, `${where}: name and tooltip disagree`).toBe(verb.title)
        const testid = verb.getAttribute('data-testid')
        if (testid && LIVE_SLOT_LABELS[testid]) checked.push(testid)
      }
    }

    sweep('idle')
    fireEvent.click(rowByCaption('Scribe'))
    await flush()
    fireEvent.click(button('agents-delete'))
    await flush()
    sweep('a delete confirmation pending')
    expect(maybeNode('agents-cancel-delete')).not.toBeNull()
    expect(maybeNode('agents-confirm-delete')).not.toBeNull()
    fireEvent.click(button('agents-cancel-delete'))
    await flush()

    // All four spellings were reached, so no slot escaped the equality check.
    expect([...new Set(checked)].sort()).toEqual(Object.keys(LIVE_SLOT_LABELS).sort())
  })

  it('every disabled slot explains itself, in words that are not its live name', async () => {
    calls = stubDialog({
      agents: withRows(agentsBody({ rows: dialogRows() }), userRow('scribe', 'Scribe')),
    })
    mountDialog()
    await flush()

    const sweep = (where: string): void => {
      for (const verb of slotButtons()) {
        if (!verb.disabled) continue
        const testid = verb.getAttribute('data-testid')
        expect(
          testid && LIVE_SLOT_LABELS[testid],
          `${where}: a slot carries no known verb`,
        ).toBeTruthy()
        const reason = verb.title
        expect(reason, `${where}: an inert slot says nothing`).toBeTruthy()
        expect(reason, `${where}: an inert slot repeats its live name`).not.toBe(
          LIVE_SLOT_LABELS[testid as string],
        )
        expect(verb.getAttribute('aria-label')).toBe(reason)
      }
    }

    sweep('a built-in selected')
    fireEvent.click(button('agents-add'))
    await flush()
    sweep('creation mode')
    fireEvent.click(rowByCaption('Scribe'))
    await flush()
    fireEvent.click(button('agents-delete'))
    await flush()
    sweep('a delete confirmation pending')
    fireEvent.click(button('agents-cancel-delete'))
    await flush()
  })

  it('the delete pair is absent from the DOM until its confirmation is pending', async () => {
    calls = stubDialog({
      agents: withRows(agentsBody({ rows: dialogRows() }), userRow('scribe', 'Scribe')),
    })
    mountDialog()
    await flush()

    // Absent, not hidden: no element, so nothing focusable and nothing announced.
    expect(document.querySelectorAll('[data-testid="agents-cancel-delete"]')).toHaveLength(0)
    expect(document.querySelectorAll('[data-testid="agents-confirm-delete"]')).toHaveLength(0)
    expect(node('agents-dialog').querySelectorAll('[data-testid="agents-close"]')).toHaveLength(1)

    fireEvent.click(rowByCaption('Scribe'))
    await flush()
    fireEvent.click(button('agents-delete'))
    await flush()
    expect(document.querySelectorAll('[data-testid="agents-cancel-delete"]')).toHaveLength(1)
    expect(document.querySelectorAll('[data-testid="agents-confirm-delete"]')).toHaveLength(1)
    fireEvent.click(button('agents-cancel-delete'))
    await flush()
    expect(document.querySelectorAll('[data-testid="agents-cancel-delete"]')).toHaveLength(0)
    expect(document.querySelectorAll('[data-testid="agents-confirm-delete"]')).toHaveLength(0)
  })
})
