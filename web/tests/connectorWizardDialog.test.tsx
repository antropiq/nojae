import '@testing-library/jest-dom/vitest'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { act, cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react'

import { Providers } from '../src/app/providers'
import { ConnectorWizardDialog } from '../src/features/settings/ConnectorWizard/ConnectorWizardDialog'
import { queryClient } from '../src/app/query-client'
import { useChatStore } from '../src/store/chat'
import { useComposerStore } from '../src/store/composer'
import { useWizardStore, wizardSnippet } from '../src/store/wizard'
import {
  NOT_INSTALLED,
  READY,
  setMeUpLabel,
  failureNothingSentence,
  stopSentence,
} from '../src/shared/domain/wizard-rules'
import { tr } from '../src/shared/i18n'
import {
  PREPARED,
  SNIPPET,
  ROW_WITH_MODEL,
  jsonResponse,
  refusal,
  resetWizard,
  seedAgents,
  stubWizardRoutes,
  wizardState,
} from './support/wizard-harness'

// ---------------------------------------------------------------------------
// The connector wizard's dialog, mounted for real.
//
// The component decides nothing — every sentence, every verdict and every
// disabled state is a function from `shared/domain/wizard-rules`, judged in
// `connectorWizardRules.test.ts`. So this suite is about *what is on screen*: that
// the header line is on every page and no page carries a figure, that page 1
// renders whichever list the walk loaded and starts the work only on a click, that
// the stop leaves no way on and no field anywhere, that a failure is its own
// sentence with a way to press again, that page 3 prints the member verbatim from
// a read-only block with copy as the primary action, and that no control in the
// card writes, restarts or toggles anything.
//
// The fixtures mirror the real route payloads, so what renders here is the
// server's data and not a paraphrase. `fetch` is stubbed throughout: this file
// never reaches an endpoint.
//
// The old file's structural half — reading the component's source for `v-html` and
// for a markdown import — became the `local/require-sanitizer` lint rule (FE-05),
// which fires on a DOM sink that skips the sanitiser instead of on a string in a
// file. What is kept here is the behavioural form: the snippet block holds text
// and no control.
// ---------------------------------------------------------------------------

const state = () => wizardState()

function mountDialog() {
  render(
    <Providers>
      <ConnectorWizardDialog />
    </Providers>,
  )
}

/** Raise the card through the panel's own entry point, then read the DOM back. */
async function openOn(family: 'mcp' | 'lsp', prepared = PREPARED): Promise<void> {
  stubWizardRoutes({ routes: { '/api/wizard/prepare': () => jsonResponse(prepared) } })
  await act(async () => {
    await useWizardStore.getState().openDialog(family)
  })
}

async function walkToPrepare(family: 'mcp' | 'lsp' = 'mcp', prepared = PREPARED): Promise<void> {
  await openOn(family, prepared)
  await act(async () => {
    useWizardStore.getState().select(state().candidates[0] ?? null)
    await useWizardStore.getState().goOn()
  })
}

async function walkToApply(family: 'mcp' | 'lsp' = 'mcp', prepared = PREPARED): Promise<void> {
  await walkToPrepare(family, prepared)
  await act(async () => {
    await useWizardStore.getState().goOn()
  })
}

/** Every rendered string of the card, in one read: the assertion "no token and no
 * cost number on any page" is over the *whole* text, not over the header alone. */
function renderedText(): string {
  return screen.getByTestId('wizard-dialog').textContent ?? ''
}

/** The card's own element. The card is mounted closed, so it reaches the document
 * only once a walk has been opened. */
function dialog(): HTMLElement {
  return screen.getByRole('dialog')
}

/** Every free-text control **inside the card** — the point of the assertion is that
 * the wizard offers nowhere to type, not that the tab holds no input at all. */
function textControls(): number {
  return dialog().querySelectorAll('input, textarea, select').length
}

function candidateRows(): HTMLElement[] {
  return screen.queryAllByTestId('wizard-candidate')
}

function press(testId: string): void {
  fireEvent.click(screen.getByTestId(testId))
}

/** The first candidate row, which is what a case chooses. */
function pressCandidate(): void {
  fireEvent.click(candidateRows()[0] as HTMLElement)
}

// jsdom ships no `navigator.clipboard`, so the copy cases install the one they
// need and put it back afterwards.
const CLIPBOARD_DESCRIPTOR = Object.getOwnPropertyDescriptor(globalThis.navigator, 'clipboard')

function stubClipboard(impl: () => Promise<void>): ReturnType<typeof vi.fn> {
  const writeText = vi.fn(impl)
  Object.defineProperty(globalThis.navigator, 'clipboard', {
    value: { writeText },
    configurable: true,
  })
  return writeText
}

beforeEach(() => {
  resetWizard()
  seedAgents([ROW_WITH_MODEL])
})

afterEach(() => {
  cleanup()
  vi.unstubAllGlobals()
  queryClient.clear()
  resetWizard()
  if (CLIPBOARD_DESCRIPTOR) {
    Object.defineProperty(globalThis.navigator, 'clipboard', CLIPBOARD_DESCRIPTOR)
  } else {
    // `clipboard` is declared read-only, so the way back is to drop the own
    // property rather than delete it.
    Reflect.deleteProperty(globalThis.navigator, 'clipboard')
  }
})

// -- the card's dialog conventions -------------------------------------------

describe('the card follows the app’s dialog conventions', () => {
  it('is mounted closed, and is an aria-labelled dialog once a walk opens it', async () => {
    mountDialog()

    // The card is mounted closed and only ever opened by a button: nothing is in
    // the document until the walk starts.
    expect(screen.queryByTestId('wizard-dialog')).not.toBeInTheDocument()
    expect(state().open).toBe(false)

    await openOn('mcp')
    // The accessible name is the title's, the way every card in this family names
    // itself.
    expect(dialog()).toHaveAttribute('aria-labelledby', 'wizard-title')
    expect(screen.getByTestId('wizard-title').textContent).toBe(setMeUpLabel())
    expect(dialog()).toHaveAccessibleName(setMeUpLabel())

    // One card for both families: the other button's walk is titled the same, and
    // the accessible name follows it.
    act(() => useWizardStore.getState().closeDialog())
    await waitFor(() => expect(state().open).toBe(false))
    await openOn('lsp')
    expect(screen.getByTestId('wizard-title').textContent).toBe(setMeUpLabel())
    expect(dialog()).toHaveAccessibleName(setMeUpLabel())
  })

  it('raises and hides the card as the walk opens and closes it', async () => {
    mountDialog()
    expect(screen.queryByTestId('wizard-dialog')).not.toBeInTheDocument()

    await openOn('mcp')
    expect(dialog()).toBeVisible()

    act(() => useWizardStore.getState().closeDialog())
    await waitFor(() => expect(screen.queryByTestId('wizard-dialog')).not.toBeInTheDocument())
  })

  // Focus is kept where a keyboard user expects it: the first candidate once the
  // list arrives, then the page's own action as the walk moves — never `<body>`,
  // and never a verb that belongs to another page.
  it('keeps focus inside the card, and on the page’s own action as it moves', async () => {
    mountDialog()
    await openOn('mcp')
    // The list arrives after the card is up, so the first row takes the focus once
    // there is one to take.
    expect(document.activeElement).toBe(candidateRows()[0])

    await walkToPrepare()
    // Page 2 has no list: the page's own action takes the focus.
    expect(document.activeElement).toBe(screen.getByTestId('wizard-continue'))

    await walkToApply()
    // Page 3's one action is copy — the primary button, not the footer's Close.
    expect(document.activeElement).toBe(screen.getByTestId('wizard-copy'))
  })

  // The backdrop is `Close` in every respect, so it goes through the same verb:
  // the walk is discarded and nothing is left for a re-open.
  it('treats a backdrop click as `Close`', async () => {
    mountDialog()
    await walkToApply()

    // The dimmed area the user clicks to leave.
    const backdrop = screen.getByTestId('wizard-backdrop')
    fireEvent.click(backdrop)
    await act(async () => {
      await Promise.resolve()
    })

    expect(state().open).toBe(false)
    expect(wizardSnippet(state().prepared)).toBeNull()
  })
})

// -- every page's header line, and no numbers anywhere -----------------------

describe('the header line, and no number on any page', () => {
  const PAGES_UNDER_TEST = ['page 1', 'page 2', 'page 3'] as const

  it.each(PAGES_UNDER_TEST)('names agent, server and model on %s', async (page) => {
    mountDialog()
    if (page === 'page 1') await openOn('mcp')
    else if (page === 'page 2') await walkToPrepare()
    else await walkToApply()

    expect(screen.getByTestId('wizard-header').textContent).toBe(
      `${tr('settings.wizard.headerLead')} Chat on Local server — a-model`,
    )
  })

  it.each(PAGES_UNDER_TEST)('carries no token or cost figure on %s', async (page) => {
    mountDialog()
    if (page === 'page 1') await openOn('mcp')
    else if (page === 'page 2') await walkToPrepare()
    else await walkToApply()

    const text = renderedText()
    // No token count, no cost figure, no rate and no timing: the wizard's model
    // calls belong to no conversation, so they enter neither the session clock nor
    // the cost badges — and the dialog shows no number at all.
    expect(text).not.toMatch(/\btokens?\b/i)
    expect(text).not.toMatch(/\bcost\b/i)
    expect(text).not.toMatch(/[$€£]\s?\d/)
    expect(text).not.toMatch(/\bt\/s\b/)
    expect(text).not.toMatch(/\b\d+(?:\.\d+)?\s?(?:s|ms|seconds?)\b/i)
  })
})

// -- page 1: the two lists, and what only a click starts ---------------------

describe('page 1 renders the list the walk loaded', () => {
  // The MCP list is the committed catalogue, and opening the dialog posts nothing
  // — no model has run for this page.
  it('shows the catalogue with each entry’s one line, and posts nothing', async () => {
    mountDialog()
    const calls = stubWizardRoutes()
    await act(async () => {
      await useWizardStore.getState().openDialog('mcp')
    })

    expect(candidateRows()).toHaveLength(2)
    expect(
      candidateRows().map((row) => within(row).getByTestId('wizard-candidate-name').textContent),
    ).toEqual(['Fetch', 'context7'])
    expect(
      within(candidateRows()[0] as HTMLElement).getByTestId('wizard-candidate-line').textContent,
    ).toBe('Fetches a page')

    // The catalogue was read; the two model steps were not run.
    expect(calls.some((call) => call.url.includes('/api/wizard/catalogue'))).toBe(true)
    expect(calls.some((call) => call.url.includes('/api/wizard/propose'))).toBe(false)
    expect(calls.some((call) => call.url.includes('/api/wizard/prepare'))).toBe(false)
  })

  it('shows the proposed servers with their evidence line beneath', async () => {
    mountDialog()
    await openOn('lsp')

    const rows = candidateRows()
    expect(rows).toHaveLength(1)
    expect(within(rows[0] as HTMLElement).getByTestId('wizard-candidate-name').textContent).toBe(
      'fake-langserver',
    )
    expect(
      within(rows[0] as HTMLElement).getByTestId('wizard-candidate-line').textContent,
    ).toContain('142 .py files')
  })

  it('starts the work on a selection, not before it', async () => {
    mountDialog()
    const calls = stubWizardRoutes()
    await act(async () => {
      await useWizardStore.getState().openDialog('mcp')
    })

    expect(screen.getByTestId('wizard-continue')).toBeDisabled()
    expect(calls.some((call) => call.url.includes('/api/wizard/prepare'))).toBe(false)

    await act(async () => {
      pressCandidate()
    })

    // The row carries the chosen mark, and the one button is live.
    expect(candidateRows()[0]).toHaveAttribute('aria-pressed', 'true')
    expect(screen.getByTestId('wizard-continue')).toBeEnabled()

    await act(async () => {
      press('wizard-continue')
    })
    expect(calls.some((call) => call.url.includes('/api/wizard/prepare'))).toBe(true)
  })
})

// -- the stop: one sentence, and nothing to type into ------------------------

describe('an empty candidate answer is a stop', () => {
  it('renders the stop sentence and the way on is gone', async () => {
    mountDialog()
    stubWizardRoutes({
      routes: {
        '/api/wizard/propose': () =>
          jsonResponse({
            outcome: 'empty',
            sentence: 'No language server found for this folder.',
            proposals: [],
            notes: [],
            declarationPath: '/w/.nojae/lsp-settings.json',
          }),
      },
    })
    await act(async () => {
      await useWizardStore.getState().openDialog('lsp')
    })

    expect(candidateRows()).toHaveLength(0)
    const message = screen.getByTestId('wizard-message')
    expect(message.textContent).toBe(
      `${stopSentence('/w/.nojae/lsp-settings.json')}`,
    )
    // The road ends here: no "continue", no entry, no field, no link to the JSON.
    expect(screen.queryByTestId('wizard-continue')).not.toBeInTheDocument()
    expect(textControls()).toBe(0)
    expect(renderedText()).not.toContain('none of these')
  })

  // There is nowhere to type a candidate of your own, on any page.
  it('has no free-text control anywhere in the dialog', async () => {
    mountDialog()
    await walkToApply()

    expect(textControls()).toBe(0)
    // Nor a "none of these" entry, in either list.
    expect(renderedText()).not.toContain('none of these')
  })
})

// -- a failure is its own sentence, with a way to press again ----------------

describe('a failure is a named sentence, not an empty page', () => {
  it('renders the sentence and a way to press again, distinct from the stop', async () => {
    mountDialog()
    let attempts = 0
    stubWizardRoutes({
      routes: {
        '/api/wizard/propose': () => {
          attempts += 1
          return jsonResponse({
            outcome: 'failed',
            sentence: 'The model call failed: [Errno 111] Connection refused',
            proposals: [],
            notes: [],
            declarationPath: '/w/.nojae/lsp-settings.json',
          })
        },
      },
    })
    await act(async () => {
      await useWizardStore.getState().openDialog('lsp')
    })

    const message = screen.getByTestId('wizard-message')
    expect(message.textContent).toContain('Connection refused')
    expect(message).toHaveAttribute('role', 'alert')
    // Not the empty list's sentence: the two renderings differ.
    expect(message.textContent).not.toBe(failureNothingSentence())

    await act(async () => {
      press('wizard-retry')
    })
    await waitFor(() => expect(attempts).toBe(2))
  })

  // A route refusal is the page's sentence: the wizard keeps no list of reserved
  // ids of its own, so a 422 from prepare is rendered verbatim rather than being
  // turned into a second wording.
  it('renders the refusal a prepare post answered with', async () => {
    mountDialog()
    const sentence =
      'candidate: the id "some-id" belongs to the app — Nojaé defines this connector itself, so choose another id.'
    stubWizardRoutes({
      routes: { '/api/wizard/prepare': () => refusal(sentence) },
    })
    await act(async () => {
      await useWizardStore.getState().openDialog('mcp')
      useWizardStore.getState().select(state().candidates[0] ?? null)
      await useWizardStore.getState().goOn()
    })

    const message = screen.getByTestId('wizard-message')
    expect(message.textContent).toContain('belongs to the app')
    expect(message).toHaveAttribute('role', 'alert')
    // And the card stayed on page 1: nothing was prepared.
    expect(screen.queryByTestId('wizard-member')).not.toBeInTheDocument()
  })
})

// -- page 2: the complete member, the readiness pair, the install line -------

describe('page 2 prepares the entry', () => {
  it('shows the complete member with every resolved value inside it', async () => {
    mountDialog()
    await walkToPrepare()

    const block = screen.getByTestId('wizard-member')
    expect(block.textContent).toContain('"uvx"')
    expect(block.textContent).toContain('"mcp-server-fetch"')
    // The member's own halves, not a summary of them.
    expect(JSON.parse(block.textContent ?? '{}')).toEqual(PREPARED.member)
  })

  it('shows a not-installed candidate, flagged, with its install line', async () => {
    mountDialog()
    await walkToPrepare()

    expect(screen.getByTestId('wizard-readiness').textContent).toBe(NOT_INSTALLED)
    expect(screen.getByTestId('wizard-install-line').textContent).toBe(
      'npm install -g @playwright/mcp',
    )
    expect(screen.getByTestId('wizard-hand-over')).toBeInTheDocument()
    // The reasoning that shaped the member is visible, one line each.
    expect(screen.getByTestId('wizard-decisions').textContent).toContain(
      'The root is the workspace itself.',
    )
  })

  it('says `looks installed` when nothing has to be installed', async () => {
    mountDialog()
    await walkToPrepare('mcp', {
      ...PREPARED,
      readiness: READY,
      install: {},
      requiresInstall: false,
      program: '/usr/bin/uvx',
      searched: null,
    })

    expect(screen.getByTestId('wizard-readiness').textContent).toBe(READY)
    expect(screen.queryByTestId('wizard-install-line')).not.toBeInTheDocument()
    expect(screen.queryByTestId('wizard-hand-over')).not.toBeInTheDocument()
  })

  it('shows the per-platform lines where they differ', async () => {
    mountDialog()
    await walkToPrepare('mcp', {
      ...PREPARED,
      install: { any: 'a line', windows: 'the windows one' },
    })

    const platform = screen.getByTestId('wizard-platform-lines').textContent
    expect(platform).toContain('any: a line')
    expect(platform).toContain('windows: the windows one')
  })

  // The waiting state is a status line, never a token stream: the step that is in
  // flight says so, in one sentence, and the line is gone once it answers.
  it('shows one waiting line while the prepare step is in flight', async () => {
    mountDialog()
    let release!: () => void
    stubWizardRoutes({
      routes: {
        '/api/wizard/prepare': () =>
          new Promise<Response>((resolve) => {
            release = () => resolve(jsonResponse(PREPARED))
          }),
      },
    })
    await act(async () => {
      await useWizardStore.getState().openDialog('mcp')
    })
    await act(async () => {
      pressCandidate()
    })

    // The press is fired, then the store's update and the in-flight request are
    // flushed — the request is never released here, so the page sits on its
    // waiting line.
    await act(async () => {
      press('wizard-continue')
      await Promise.resolve()
    })
    // Page 2 with its step running: one line, and a status role rather than an
    // alert, because nothing has failed.
    expect(screen.getByTestId('wizard-page-prepare')).toBeInTheDocument()
    const line = screen.getByTestId('wizard-waiting')
    expect(line.textContent).toBe(tr('settings.wizard.waitingPrepare'))
    expect(line).toHaveAttribute('role', 'status')

    release()
    await act(async () => {
      await Promise.resolve()
    })
    expect(screen.queryByTestId('wizard-waiting')).not.toBeInTheDocument()
  })

  // The loader's own words, on the page, before any restart.
  it('shows the loader’s refusal here rather than after a restart', async () => {
    const verdict = 'mcp-settings.json: entry "fetch": "command" must be a list of strings'
    mountDialog()
    await walkToPrepare('mcp', {
      ...PREPARED,
      accepted: false,
      verdict,
      verdictNotes: ['the reach refusal applies: a local candidate cannot start here'],
      offered: false,
    })

    expect(screen.getByTestId('wizard-verdict').textContent).toBe(verdict)
    expect(screen.getByTestId('wizard-notes').textContent).toContain(
      'a local candidate cannot start here',
    )
  })

  it('hands the install line into the composer and nothing else', async () => {
    mountDialog()
    await walkToPrepare()

    useComposerStore.getState().setDraft('')
    await act(async () => {
      press('wizard-hand-over')
    })

    // The draft, verbatim — and no message, no staged row, no turn begun.
    expect(useComposerStore.getState().draft).toBe('npm install -g @playwright/mcp')
    expect(useComposerStore.getState().staged).toEqual([])
    expect(useChatStore.getState().messages).toEqual([])
    expect(useChatStore.getState().phase).toBe('idle')
    // No send control is reached: the composer's own textarea is not in this dialog
    // at all, so nothing here could have focused one.
    expect(textControls()).toBe(0)
  })
})

// -- page 3: the member verbatim, copy as the primary action ----------------

describe('page 3 applies the member', () => {
  // The block's text **is** the payload's string, and it is read-only.
  it('prints the member verbatim from a read-only block', async () => {
    mountDialog()
    await walkToApply()

    const block = screen.getByTestId('wizard-snippet')
    expect(block.textContent).toBe(SNIPPET)
    // A `<pre>` holds text: there is no editable control and nothing inside it but
    // the one text node the member is.
    expect(block.querySelectorAll('input, textarea, button')).toHaveLength(0)
    expect(block.querySelectorAll('code')).toHaveLength(1)
  })

  it('makes copy the primary action and confirms only after the helper answered', async () => {
    // A clipboard the test releases itself, so "before" and "after" are two states
    // of the same press rather than two ticks of the event loop.
    let release!: () => void
    const writeText = stubClipboard(
      () =>
        new Promise<void>((resolve) => {
          release = resolve
        }),
    )
    mountDialog()
    await walkToApply()

    const copy = screen.getByTestId('wizard-copy')
    // The primary button: the only filled one on the page, inside the primary band,
    // while every footer verb is secondary.
    expect(within(screen.getByTestId('wizard-primary')).getByTestId('wizard-copy')).toBe(copy)
    expect(copy).toHaveAttribute('aria-label', tr('settings.wizard.copyMember'))
    // Nothing is confirmed before the click.
    expect(copy.textContent).toBe(tr('settings.wizard.copyMember'))

    await act(async () => {
      press('wizard-copy')
    })
    // The helper has not answered yet, so nothing is confirmed.
    expect(writeText).toHaveBeenCalledWith(SNIPPET)
    expect(screen.getByTestId('wizard-copy').textContent).toBe(tr('settings.wizard.copyMember'))

    release()
    await waitFor(() =>
      expect(screen.getByTestId('wizard-copy').textContent).toBe(tr('settings.wizard.copied')),
    )
  })

  it('names the declaration file’s absolute path and the restart sentence', async () => {
    mountDialog()
    await walkToApply()

    expect(screen.getByTestId('wizard-path').textContent).toContain('/w/.nojae/mcp-settings.json')
    const restart = screen.getByTestId('wizard-restart').textContent ?? ''
    expect(restart).toBe(tr('settings.wizard.restart'))
  })

  // A missing declaration file prints the path to create, and the block is still a
  // **member**, never a whole file.
  it('prints the path to create when the file does not exist, and still a member', async () => {
    mountDialog()
    await walkToApply('lsp', {
      ...PREPARED,
      family: 'lsp',
      declarationPath: '/w/.nojae/lsp-settings.json',
      declarationExists: false,
    })

    const missing = screen.getByTestId('wizard-missing').textContent ?? ''
    expect(missing).toContain('/w/.nojae/lsp-settings.json')
    expect(missing).toBe(
      tr('settings.wizard.missingFile', { path: '/w/.nojae/lsp-settings.json' }),
    )
    // The block still opens with the entry's id, not with a file's outer braces.
    expect(screen.getByTestId('wizard-snippet').textContent).toBe(SNIPPET)
  })

  // The sentinel warning appears exactly when a slot carries it.
  it('shows the sentinel warning exactly when the payload says so', async () => {
    mountDialog()
    await walkToApply('mcp', PREPARED)
    expect(screen.queryByTestId('wizard-warning')).not.toBeInTheDocument()
    cleanup()

    mountDialog()
    await walkToApply('mcp', {
      ...PREPARED,
      valueForm: 'sentinel',
      valueWarning:
        'This entry carries __put_your_api_key_here__ in the value slot: it will ' +
        'not authenticate until that slot is replaced with your key.',
    })

    const warning = screen.getByTestId('wizard-warning').textContent ?? ''
    expect(warning).toContain('__put_your_api_key_here__')
    expect(warning).toContain('will not authenticate until')
    // And there is no field to type a key into, anywhere.
    expect(textControls()).toBe(0)
  })

  // A duplicate id is a warning, and the snippet is still offered.
  it('shows the duplicate id as a warning and still offers the member', async () => {
    mountDialog()
    await walkToApply('mcp', {
      ...PREPARED,
      duplicate: "'fetch' mcp-settings.json already declares an entry of that id",
    })

    expect(screen.getByTestId('wizard-warning').textContent).toContain(
      'already declares an entry of that id',
    )
    expect(screen.getByTestId('wizard-copy')).toBeEnabled()
    expect(screen.getByTestId('wizard-snippet').textContent).toBe(SNIPPET)
  })
})

// -- close, and nothing left behind -----------------------------------------

describe('closing leaves nothing for a re-open', () => {
  it('closes on the button, and the next open starts on page 1 with no member', async () => {
    mountDialog()
    await walkToApply()
    expect(screen.getByTestId('wizard-snippet')).toBeInTheDocument()

    act(() => useWizardStore.getState().closeDialog())
    await waitFor(() => expect(screen.queryByTestId('wizard-dialog')).not.toBeInTheDocument())

    // No draft, no cached snippet: the feature has no memory by design.
    expect(wizardSnippet(state().prepared)).toBeNull()
    expect(state().prepared).toBeNull()
    expect(state().selected).toBeNull()

    await openOn('mcp')
    expect(dialog()).toBeVisible()
    expect(screen.getByTestId('wizard-candidates')).toBeInTheDocument()
    expect(screen.queryByTestId('wizard-snippet')).not.toBeInTheDocument()
  })

  // Escape is `Close` in every respect, so it takes the same path.
  it('treats Escape as `Close`', async () => {
    mountDialog()
    await walkToApply()

    fireEvent.keyDown(dialog(), { key: 'Escape' })
    await waitFor(() => expect(state().open).toBe(false))

    expect(state().open).toBe(false)
    expect(wizardSnippet(state().prepared)).toBeNull()
  })
})

// -- nothing writes ----------------------------------------------------------

describe('nothing in the dialog writes, starts or restarts anything', () => {
  // Every page's own action, clicked: the choice, the two continues, the install
  // hand-over and the copy. What the whole walk reached must be the wizard's five
  // routes and nothing else — no hub, no file route, no settings-store write, and
  // above all no chat turn.
  it('issues no hub call and no chat send on any page', async () => {
    mountDialog()
    const writeText = stubClipboard(async () => {})
    const calls = stubWizardRoutes()
    await act(async () => {
      await useWizardStore.getState().openDialog('mcp')
    })
    // Page 1: choose, then the one button.
    await act(async () => {
      pressCandidate()
    })
    // Page 2: the hand-over, then the one button.
    await act(async () => {
      press('wizard-continue')
      await Promise.resolve()
    })
    await act(async () => {
      press('wizard-hand-over')
    })
    // Page 3: copy. It issues no request of its own.
    await act(async () => {
      press('wizard-continue')
      await Promise.resolve()
    })
    await act(async () => {
      press('wizard-copy')
    })

    expect(state().page).toBe('apply')
    expect(writeText).toHaveBeenCalled()
    expect(useComposerStore.getState().draft).toBe('npm install -g @playwright/mcp')
    expect(useChatStore.getState().phase).toBe('idle')
    expect(useChatStore.getState().messages).toEqual([])

    for (const call of calls) {
      expect(call.url).not.toContain('/api/mcp')
      expect(call.url).not.toContain('/api/lsp')
      expect(call.url).not.toContain('/api/fs')
      expect(call.url).not.toContain('/api/settings')
      expect(call.url).not.toContain('/api/agents')
      expect(call.url).not.toContain('/api/chat')
      // Page 3 issues no request at all, and this walk ended on it: every call the
      // wizard made is one of its own five routes.
      if (call.url.includes('/api/wizard/')) {
        expect(call.url).toMatch(/\/api\/wizard\/(catalogue|connection|propose|prepare|scan)/)
      }
    }
  })

  it('holds no control that writes: no save, remember, apply, restart or toggle', async () => {
    mountDialog()
    await walkToApply()

    const labels = screen
      .getAllByRole('button')
      .map((button) =>
        `${button.textContent ?? ''} ${button.getAttribute('aria-label') ?? ''}`.toLowerCase(),
      )
    for (const label of labels) {
      expect(label).not.toContain('save')
      expect(label).not.toContain('remember')
      expect(label).not.toContain('restart')
      expect(label).not.toContain('toggle')
    }
    // The dialog's only enabled non-footer verb on page 3 is copy.
    expect(within(screen.getByTestId('wizard-page-apply')).getAllByRole('button')).toHaveLength(1)
  })

  // The snippet is text, never markup: the block carries a text node and no
  // element that could interpret one.
  it('renders the snippet as text, not as markup', async () => {
    mountDialog()
    await walkToApply('mcp', {
      ...PREPARED,
      snippet: '"fetch": {\n  "<img src=x onerror=alert(1)>": true\n}',
    })

    const block = screen.getByTestId('wizard-snippet')
    expect(block.querySelector('img')).toBeNull()
    expect(block.textContent).toContain('<img src=x onerror=alert(1)>')
  })
})

// The card is mounted once for both panels, so its title is the button's own name
// whichever family opened it — asserted above, where the card's conventions are.
