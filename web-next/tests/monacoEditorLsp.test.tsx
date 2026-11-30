import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { act, cleanup } from '@testing-library/react'

import { fakeMonaco } from './support/monaco-fake'

// The code pane's language-server half: the model it builds, the view state it carries
// across a tab switch, the three providers it registers, and the two gestures that reach
// a definition.
//
// The rules under test: a synthetic scheme and never `file://`, a quiet answer producing
// no throw and no notice, the buffer's text travelling only when the buffer is dirty, the
// position converted in `monaco-lsp.ts` and never here, hover markdown handed over with
// HTML support off, and the shared-server rule — a server switched off in the Tools panel
// is a dead gesture in the Editor too.
//
// The providers and the gesture slot they answer through live in `features/editor/lsp/`;
// the model handling beside them is `use-monaco-models.ts`. The old file's source-reading
// case about marker ownership is not ported either — it is `local/one-marker-owner` now,
// and `monacoEditorSurface.test.tsx` is where that surface is pinned.
vi.mock('monaco-editor', () => fakeMonaco.module())

// The worker modules `monaco-surface.ts` imports: jsdom has no worker host, and the
// label -> worker wiring is `monacoSurface.test.ts`'s subject.
vi.mock('monaco-editor/editor/editor.worker.js?worker', () => ({ default: class {} }))
vi.mock('monaco-editor/language/json/json.worker.js?worker', () => ({ default: class {} }))
vi.mock('monaco-editor/language/css/css.worker.js?worker', () => ({ default: class {} }))
vi.mock('monaco-editor/language/html/html.worker.js?worker', () => ({ default: class {} }))
vi.mock('monaco-editor/language/typescript/ts.worker.js?worker', () => ({
  default: class {},
}))

import {
  callProvider,
  envelope,
  fake,
  fileRecord,
  jsonResponse,
  mountSurface,
  pane,
  resetSurface,
  sentBody,
  settle,
  surfaceRef,
  swap,
  TEN_LINES,
  theEditor,
  theModel,
  theOpener,
} from './support/monaco-surface-harness'
import { EDITOR_URI_SCHEME, editorUriFor } from '../src/features/editor/monaco-lsp'
import { useEditorLspStore } from '../src/features/editor/lsp/gesture-slot'
import { useEditorStore } from '../src/store/editor'
import { useHubStore } from '../src/store/hubs'
import { useNoticesStore } from '../src/store/notices'

beforeEach(() => {
  resetSurface()
})

afterEach(() => {
  cleanup()
})

describe('the model URI names the buffer on screen', () => {
  it('creates the model with a URI derived from the path, on a synthetic scheme', async () => {
    const view = await mountSurface()
    const model = theModel()

    expect(model.uri.toString()).toBe(editorUriFor('src/app.py'))
    expect(model.uri.toString().startsWith(`${EDITOR_URI_SCHEME}:/`)).toBe(true)
    expect(model.uri.toString().startsWith('file:')).toBe(false)
    view.unmount()
  })

  // Monaco has no "rename a model's URI", so a buffer swap is a model swap: the new
  // model carries the new path's URI and the old one is disposed. The *editor* is never
  // re-created — that is the invariant that matters.
  it('moves the URI with a buffer swap, without re-creating the editor', async () => {
    const view = await mountSurface()
    const editor = theEditor()
    const first = theModel()

    await swap({ path: 'src/other.py', content: 'y = 2\n' })

    expect(fake.state.editors).toHaveLength(1)
    expect(theEditor()).toBe(editor)
    expect(fake.state.models).toHaveLength(2)
    const second = theModel(1)
    expect(second.uri.toString()).toBe(editorUriFor('src/other.py'))
    expect(editor.getModel()).toBe(second)
    expect(first.disposed).toBe(true)
    view.unmount()
  })

  it('keeps the text on screen across the swap', async () => {
    const view = await mountSurface()
    await swap({ path: 'src/other.py', content: 'y = 2\n' })

    expect(theModel(1).getValue()).toBe('y = 2\n')
    view.unmount()
  })
})

// ---------------------------------------------------------------------------
// A tab switch is a model swap, and Monaco's scroll position and caret live on the
// *editor's* view model — which `setModel` replaces together with the old model. So
// without a save/restore the user came back to a file at line 1, with the caret at
// (1, 1), however far down they had been reading.
//
// The mechanism is Monaco's own, not an in-house scroll arithmetic: `saveViewState()`
// answers a plain serialisable object and `restoreViewState()` puts it back. These cases
// pin the *decisions* around it — when the save is taken, which key it is filed under,
// and that a deliberate reveal still wins over it.
// ---------------------------------------------------------------------------
describe('the view state survives a tab switch', () => {
  // "The user read line 200 of A, then B, then came back."
  const DEEP = { lineNumber: 200, column: 7 }

  it('saves before the swap, under the buffer that is being left', async () => {
    const view = await mountSurface()
    const editor = theEditor()
    editor.position = { ...DEEP }
    editor.scrollTop = 4210

    await swap({ path: 'src/other.py', content: 'y = 2\n' })

    expect(fake.state.viewStateSaves).toHaveLength(1)
    // Filed under the *old* path, and captured from the *old* model: after the swap
    // `saveViewState` would answer about the new buffer.
    expect(fake.state.viewStateSaves[0]?.model?.uri.toString()).toBe(editorUriFor('src/app.py'))
    expect(fake.state.viewStateSaves[0]?.position).toEqual(DEEP)
    view.unmount()
  })

  it('restores the remembered position when the buffer comes back', async () => {
    const view = await mountSurface()
    const editor = theEditor()
    editor.position = { ...DEEP }
    editor.scrollTop = 4210

    // A → B: the swap home captures nothing (B was never shown), so the editor is left
    // where a fresh model puts it.
    await swap({ path: 'src/other.py', content: 'y = 2\n' })
    expect(editor.getPosition()).toEqual(DEEP) // the fake leaves it alone…
    // …so move it, which is what a real `setModel` would have done.
    editor.position = { lineNumber: 1, column: 1 }
    editor.scrollTop = 0

    // B → A: back to where the user was reading.
    await swap({ path: 'src/app.py', content: TEN_LINES })

    expect(fake.state.viewStateRestores).toHaveLength(1)
    expect(editor.getPosition()).toEqual(DEEP)
    expect(editor.scrollTop).toBe(4210)
    view.unmount()
  })

  it('asks for nothing when the buffer has never been shown', async () => {
    const view = await mountSurface()
    await swap({ path: 'src/other.py', content: 'y = 2\n' })

    // A save for the buffer being left, and no restore: there is no remembered position
    // for a file opened for the first time.
    expect(fake.state.viewStateSaves).toHaveLength(1)
    expect(fake.state.viewStateRestores).toHaveLength(0)
    view.unmount()
  })

  // A reveal — a search hit, a definition — is a request about where to *be*, and it must
  // not be overruled by the position the user merely *was* at. The restore is synchronous
  // inside the swap, and a reveal drains at the end of that same swap or on a later
  // microtask, so "the reveal wins" is a consequence of the order — which is what this
  // pins.
  it('lets a queued reveal win over the remembered position', async () => {
    const view = await mountSurface()
    const editor = theEditor()
    editor.position = { ...DEEP }
    await swap({ path: 'src/other.py', content: 'y = 2\n' })
    editor.position = { lineNumber: 1, column: 1 }
    await swap({ path: 'src/app.py', content: TEN_LINES })

    // The hit is queued *for the buffer on screen*, which is the state the pane is in when
    // a search row is clicked for the file it is already showing.
    act(() => surfaceRef.current?.revealPosition({ line: 3, column: 2 }))
    await settle()

    expect(editor.revealed).toEqual([3])
    expect(editor.getPosition()).toEqual({ lineNumber: 3, column: 2 })
    view.unmount()
  })

  it('files nothing for a buffer with no path named', async () => {
    const view = await mountSurface({ path: '', content: 'a\n' })
    await swap({ path: 'src/other.py', content: 'y = 2\n' })

    // No key to file it under, so the save is skipped rather than guessed at.
    expect(fake.state.viewStateSaves).toHaveLength(0)
    view.unmount()
  })

  // The code pane is replaced when a diff or a preview tab is activated, so the surface
  // unmounts — and the position of the buffer it was showing has to be filed then, not
  // only on a swap. Coming back to the file is a return to where it was left.
  it('files the position of the buffer on screen when the surface goes away', async () => {
    const view = await mountSurface()
    const editor = theEditor()
    editor.position = { lineNumber: 88, column: 3 }
    editor.scrollTop = 1200

    view.unmount()

    expect(useEditorStore.getState().viewStateFor('src/app.py')).toMatchObject({
      cursorState: { lineNumber: 88, column: 3 },
      viewState: { scrollTop: 1200 },
    })
  })

  // The hazard that made the save/restore a no-op at first. A tab switch moves `path` and
  // `content` in the same commit, and a write could observe the content change while the
  // model on screen is still the outgoing buffer's. Writing B's text into A's model with
  // `setValue` would wipe A's caret and scroll offset out from under the save that is
  // about to run — which is exactly what happened, and why the remembered state was the
  // top of the file.
  //
  // The content write therefore refuses a text that belongs to another buffer: that text
  // is the swap's to apply, in the model the swap creates. Asserted here as the two facts
  // that make it true — the outgoing model keeps its text and its caret, and the save
  // records the real position.
  it("never writes another buffer's text into the model on screen", async () => {
    const view = await mountSurface()
    const editor = theEditor()
    const outgoing = theModel()
    editor.position = { ...DEEP }

    // Both props in one move, as a tab click really delivers them.
    await swap({ path: 'src/other.py', content: 'y = 2\n' })

    // The outgoing model was not overwritten: the swap replaced it instead.
    expect(outgoing.getValue()).toBe(TEN_LINES)
    expect(outgoing.disposed).toBe(true)
    // The state saved for it is the position the user was reading, not (1, 1).
    expect(fake.state.viewStateSaves).toHaveLength(1)
    expect(fake.state.viewStateSaves[0]?.position).toEqual(DEEP)
    // …and the new model holds the new buffer's text.
    expect(theModel(1).getValue()).toBe('y = 2\n')
    view.unmount()
  })

  // The identity guard must not swallow an ordinary reload of a buffer that has no path
  // yet (an unnamed model): there the model's own path is `null` while the prop is the
  // empty string, so the two are compared with `|| null` rather than `!==` — otherwise a
  // reload would silently never reach the model.
  it('still applies a reload to a buffer with no path named', async () => {
    const view = await mountSurface({ path: '', content: 'a\n' })
    const model = theModel()

    await swap({ content: 'a\nb\n' })

    expect(model.getValue()).toBe('a\nb\n')
    view.unmount()
  })

  // A reload of the buffer that *is* on screen goes through the model, and the pane is not
  // told about it: the pane wrote that text, and an echo would mark the buffer dirty a
  // second time.
  it('does not report a reload as an edit', async () => {
    const view = await mountSurface()
    await swap({ content: `${TEN_LINES}\nx10 = 10\n` })

    expect(theModel().getValue()).toBe(`${TEN_LINES}\nx10 = 10\n`)
    expect(pane.textChanges).toEqual([])
    view.unmount()
  })

  // The one channel that does report an edit: the caret typed into the model.
  it('reports a typed edit once, with the model text', async () => {
    const view = await mountSurface()
    const model = theModel()

    model.setValue('typed\n')
    for (const listener of model.contentListeners) listener({})

    expect(pane.textChanges).toEqual(['typed\n'])
    view.unmount()
  })
})

describe('the three providers', () => {
  it("are registered once at mount, against this pane's scheme", async () => {
    const view = await mountSurface()

    for (const kind of ['definition', 'hover', 'references'] as const) {
      expect(fake.state.providers[kind]).toHaveLength(1)
      expect(fake.state.providers[kind][0]?.selector).toEqual({ scheme: EDITOR_URI_SCHEME })
    }
    view.unmount()
  })

  // A remount registers a fresh set — but the previous set was disposed with its editor,
  // so exactly one set is ever live. Two live sets would answer every question twice.
  it('leave exactly one live set after a remount', async () => {
    const first = await mountSurface()
    first.unmount()
    const second = await mountSurface()

    for (const kind of ['definition', 'hover', 'references'] as const) {
      expect(fake.state.providers[kind]).toHaveLength(2)
    }
    // The first mount's registrations (three providers, the opener and the built-in marker
    // channel's listener) are disposed; the second mount's are live.
    expect(fake.state.disposables.slice(0, 5).every((handle) => handle.disposed)).toBe(true)
    expect(fake.state.disposables.slice(5).some((handle) => handle.disposed)).toBe(false)
    second.unmount()
  })

  it('answer nothing for a model this pane did not create', async () => {
    const view = await mountSurface()
    const foreign = { uri: { toString: () => 'file:///tmp/app.py' }, isDisposed: () => false }
    const position = { lineNumber: 1, column: 1 }

    expect(await callProvider('definition', foreign, position)).toBeNull()
    expect(await callProvider('hover', foreign, position)).toBeNull()
    expect(await callProvider('references', foreign, position)).toBeNull()
    view.unmount()
  })
})

describe('a quiet answer is a no-op', () => {
  // Every non-`ok` status collapses to "nothing", so Monaco falls through to whatever it
  // would have done on its own.
  for (const quiet of ['no_server', 'starting']) {
    it(`answers nothing for a ${quiet} envelope, without throwing`, async () => {
      vi.spyOn(globalThis, 'fetch').mockImplementation(() =>
        Promise.resolve(
          jsonResponse(
            envelope({ status: quiet, server: null, reason: 'nothing here', action: 'definition' }),
          ),
        ),
      )
      const view = await mountSurface()

      const answer = await callProvider('definition', theModel(), { lineNumber: 2, column: 3 })

      expect(answer).toBeNull()
      view.unmount()
    })
  }

  it('answers nothing when the server found no definition', async () => {
    vi.spyOn(globalThis, 'fetch').mockImplementation(() =>
      Promise.resolve(jsonResponse(envelope({ action: 'definition', result: null }))),
    )
    const view = await mountSurface()

    expect(await callProvider('definition', theModel(), { lineNumber: 2, column: 3 })).toBeNull()
    view.unmount()
  })

  it('answers nothing when the API cannot be reached', async () => {
    vi.spyOn(globalThis, 'fetch').mockRejectedValue(new Error('down'))
    const view = await mountSurface()

    expect(await callProvider('definition', theModel(), { lineNumber: 2, column: 3 })).toBeNull()
    view.unmount()
  })
})

describe('the definition provider', () => {
  it("asks in the app's vocabulary, at the 0-based position, and maps the answer", async () => {
    const fetchMock = vi.spyOn(globalThis, 'fetch').mockImplementation(() =>
      Promise.resolve(
        jsonResponse(
          envelope({
            action: 'definition',
            result: { path: 'src/app.py', line: 4, character: 2 },
          }),
        ),
      ),
    )
    const view = await mountSurface()

    const answer = (await callProvider('definition', theModel(), {
      lineNumber: 3,
      column: 4,
    })) as { uri: { toString: () => string }; range: Record<string, number> }

    // The `-1` happened in `monaco-lsp.ts`, never here.
    expect(sentBody(fetchMock)).toEqual({
      action: 'definition',
      path: 'src/app.py',
      line: 2,
      character: 3,
    })
    // …and the `+1` back, in the same module.
    expect(answer.uri.toString()).toBe(editorUriFor('src/app.py'))
    expect(answer.range).toMatchObject({ startLineNumber: 5, startColumn: 3 })
    view.unmount()
  })

  // The buffer is the source of truth, so a dirty buffer sends its text and a clean one
  // omits it — the hub reads the file in that case.
  it('sends the text only when the buffer is dirty', async () => {
    const fetchMock = vi
      .spyOn(globalThis, 'fetch')
      .mockImplementation(() =>
        Promise.resolve(jsonResponse(envelope({ action: 'definition', result: null }))),
      )
    const view = await mountSurface()

    useEditorStore.setState({
      open: [fileRecord('src/app.py', 'x = 1\n', false)],
      active: 'src/app.py',
    })
    await callProvider('definition', theModel(), { lineNumber: 1, column: 1 })
    expect('text' in sentBody(fetchMock, 0)).toBe(false)

    useEditorStore.setState({
      open: [fileRecord('src/app.py', 'x = 2\n', true)],
      active: 'src/app.py',
    })
    await callProvider('definition', theModel(), { lineNumber: 1, column: 1 })
    expect(sentBody(fetchMock, 1).text).toBe('x = 2\n')
    view.unmount()
  })

  // The shared-server rule: a server switched off in the Tools panel is a dead gesture in
  // the Editor, and the allowlist that says so is the panel's, not a copy.
  it('sends the panel’s allowlist with the question', async () => {
    const fetchMock = vi
      .spyOn(globalThis, 'fetch')
      .mockImplementation(() =>
        Promise.resolve(jsonResponse(envelope({ action: 'definition', result: null }))),
      )
    useHubStore.setState({
      lsp: {
        servers: [
          { id: 'pyright', label: 'pyright', status: 'running' },
          { id: 'basedpyright', label: 'basedpyright', status: 'running' },
        ],
        enabled: { pyright: true, basedpyright: false },
        loaded: true,
        locked: false,
        restarting: false,
        error: null,
      },
    })
    const view = await mountSurface()
    await callProvider('definition', theModel(), { lineNumber: 1, column: 1 })

    expect(sentBody(fetchMock).lspEnabled).toEqual(['pyright'])
    view.unmount()
  })

  // A failed snapshot sends no filter at all: the pane must not blind itself because the
  // panel could not load.
  it('sends no filter when the panel could not load', async () => {
    const fetchMock = vi
      .spyOn(globalThis, 'fetch')
      .mockImplementation(() =>
        Promise.resolve(jsonResponse(envelope({ action: 'definition', result: null }))),
      )
    const view = await mountSurface()
    await callProvider('definition', theModel(), { lineNumber: 1, column: 1 })

    expect('lspEnabled' in sentBody(fetchMock)).toBe(false)
    view.unmount()
  })
})

// The gate in the other direction: what the pane *does* with the answer a switched-off
// server produces. The hub refuses the question rather than the browser doing so — the
// allowlist is only what travels — so the dead gesture has to be quiet, has to be
// finished, and has to leave the reason where the bar can name it.
describe('a server switched off in the panel is a dead gesture here too', () => {
  beforeEach(() => {
    useHubStore.setState({
      lsp: {
        servers: [{ id: 'pyright', label: 'pyright', status: 'running' }],
        enabled: { pyright: false },
        loaded: true,
        locked: false,
        restarting: false,
        error: null,
      },
    })
  })

  it('answers nothing, in one request, and names the hub’s reason', async () => {
    const fetchMock = vi.spyOn(globalThis, 'fetch').mockImplementation(() =>
      Promise.resolve(
        jsonResponse(
          envelope({
            status: 'no_server',
            server: null,
            reason: 'pyright is switched off for this conversation',
            action: 'definition',
          }),
        ),
      ),
    )
    const view = await mountSurface()

    const answer = await callProvider('definition', theModel(), { lineNumber: 1, column: 1 })

    // Dead, and finished: the provider answered, so nothing is left hanging, and the
    // `no_server` envelope is never retried the way a cold `starting` one is.
    expect(answer).toBeNull()
    expect(fetchMock).toHaveBeenCalledTimes(1)
    expect(sentBody(fetchMock).lspEnabled).toEqual([])
    // The reason is held where the bar can read it, and it is the hub's sentence.
    expect(useEditorLspStore.getState().answer?.reason).toBe(
      'pyright is switched off for this conversation',
    )
    view.unmount()
  })

  it('raises no notice for it', async () => {
    vi.spyOn(globalThis, 'fetch').mockImplementation(() =>
      Promise.resolve(
        jsonResponse(
          envelope({
            status: 'no_server',
            server: null,
            reason: 'pyright is switched off for this conversation',
            action: 'definition',
          }),
        ),
      ),
    )
    const view = await mountSurface()
    await callProvider('definition', theModel(), { lineNumber: 1, column: 1 })
    await settle()

    expect(useNoticesStore.getState().notices).toHaveLength(0)
    view.unmount()
  })

  // The same dead end for the keyboard half of the gesture: `F12` asks the same question
  // through the same spelling, so it cannot disagree with `Ctrl`+click.
  it('leaves F12 with nothing to do', async () => {
    const fetchMock = vi.spyOn(globalThis, 'fetch').mockImplementation(() =>
      Promise.resolve(
        jsonResponse(
          envelope({
            status: 'no_server',
            server: null,
            reason: 'pyright is switched off for this conversation',
            action: 'definition',
          }),
        ),
      ),
    )
    const view = await mountSurface()
    const editor = theEditor()
    const f12 = fake.state.commands.find((entry) => entry.keybinding === 70)

    act(() => f12?.handler())
    await settle()

    expect(fetchMock).toHaveBeenCalledTimes(1)
    expect(editor.revealed).toEqual([])
    expect(pane.definitions).toEqual([])
    view.unmount()
  })
})

describe('the hover provider', () => {
  // The markdown is handed to Monaco with HTML support off, so the server's text is
  // escaped rather than interpreted. This component renders nothing itself — the app's
  // markdown rule is honoured by configuration here.
  it('returns the markdown with HTML support off', async () => {
    vi.spyOn(globalThis, 'fetch').mockImplementation(() =>
      Promise.resolve(
        jsonResponse(
          envelope({
            action: 'hover',
            result: { markdown: '**bold** and <b>not markup</b>', range: null },
          }),
        ),
      ),
    )
    const view = await mountSurface()

    const answer = (await callProvider('hover', theModel(), {
      lineNumber: 1,
      column: 1,
    })) as { contents: { value: string; supportHtml: boolean }[] }

    expect(answer.contents).toEqual([
      { value: '**bold** and <b>not markup</b>', supportHtml: false },
    ])
    view.unmount()
  })

  it('answers nothing when the server has no hover', async () => {
    vi.spyOn(globalThis, 'fetch').mockImplementation(() =>
      Promise.resolve(jsonResponse(envelope({ action: 'hover', result: null }))),
    )
    const view = await mountSurface()

    expect(await callProvider('hover', theModel(), { lineNumber: 1, column: 1 })).toBeNull()
    view.unmount()
  })
})

describe('the references provider', () => {
  it("returns the locations in the server's order", async () => {
    vi.spyOn(globalThis, 'fetch').mockImplementation(() =>
      Promise.resolve(
        jsonResponse(
          envelope({
            action: 'references',
            result: [
              { path: 'src/app.py', line: 0, character: 0 },
              { path: 'src/other.py', line: 9, character: 4 },
            ],
          }),
        ),
      ),
    )
    const view = await mountSurface()

    const answer = (await callProvider('references', theModel(), {
      lineNumber: 1,
      column: 1,
    })) as { uri: { toString: () => string }; range: Record<string, number> }[]

    expect(answer.map((item) => item.uri.toString())).toEqual([
      editorUriFor('src/app.py'),
      editorUriFor('src/other.py'),
    ])
    expect(answer[1]?.range).toMatchObject({ startLineNumber: 10, startColumn: 5 })
    view.unmount()
  })

  it('answers an empty list when the server found none', async () => {
    vi.spyOn(globalThis, 'fetch').mockImplementation(() =>
      Promise.resolve(jsonResponse(envelope({ action: 'references', result: [] }))),
    )
    const view = await mountSurface()

    expect(await callProvider('references', theModel(), { lineNumber: 1, column: 1 })).toEqual([])
    view.unmount()
  })
})

describe('the two gestures reach the definition path', () => {
  it('Ctrl+P is still registered, beside F12', async () => {
    const view = await mountSurface()
    const keys = fake.state.commands.map((entry) => entry.keybinding)

    expect(keys).toContain(2048 | 41) // CtrlCmd | KeyP
    expect(keys).toContain(70) // F12

    const ctrlP = fake.state.commands.find((entry) => entry.keybinding === (2048 | 41))
    act(() => ctrlP?.handler())
    expect(pane.quickOpens).toBe(1)
    view.unmount()
  })

  // A pane with no dialog to raise claims no chord: consuming Ctrl+P and answering nothing
  // is worse than leaving the key to the browser.
  it('claims no Ctrl+P while the pane has no quick-open to raise', async () => {
    const view = await mountSurface({ onQuickOpen: undefined })
    const keys = fake.state.commands.map((entry) => entry.keybinding)

    expect(keys).not.toContain(2048 | 41)
    expect(keys).toContain(70)
    view.unmount()
  })

  it("F12 reveals a target in the same file through the pane's own reveal", async () => {
    vi.spyOn(globalThis, 'fetch').mockImplementation(() =>
      Promise.resolve(
        jsonResponse(
          envelope({
            action: 'definition',
            result: { path: 'src/app.py', line: 6, character: 2 },
          }),
        ),
      ),
    )
    const view = await mountSurface()
    const editor = theEditor()
    const f12 = fake.state.commands.find((entry) => entry.keybinding === 70)

    act(() => f12?.handler())
    await settle()

    expect(editor.revealed).toEqual([7])
    expect(editor.getPosition()).toEqual({ lineNumber: 7, column: 3 })
    expect(pane.definitions).toEqual([])
    view.unmount()
  })

  it('F12 hands a target in another file to the pane', async () => {
    vi.spyOn(globalThis, 'fetch').mockImplementation(() =>
      Promise.resolve(
        jsonResponse(
          envelope({
            action: 'definition',
            result: { path: 'src/other.py', line: 2, character: 0 },
          }),
        ),
      ),
    )
    const view = await mountSurface()
    const f12 = fake.state.commands.find((entry) => entry.keybinding === 70)

    act(() => f12?.handler())
    await settle()

    expect(pane.definitions).toEqual([{ path: 'src/other.py', lineNumber: 3, column: 1 }])
    view.unmount()
  })

  it('F12 does nothing when the answer is empty', async () => {
    vi.spyOn(globalThis, 'fetch').mockImplementation(() =>
      Promise.resolve(
        jsonResponse(envelope({ status: 'no_server', server: null, action: 'definition' })),
      ),
    )
    const view = await mountSurface()
    const editor = theEditor()
    const f12 = fake.state.commands.find((entry) => entry.keybinding === 70)

    act(() => f12?.handler())
    await settle()

    expect(editor.revealed).toEqual([])
    expect(pane.definitions).toEqual([])
    view.unmount()
  })

  // Ctrl+click is Monaco's own gesture for "go to definition", so it needs no keybinding:
  // it arrives through the editor opener, which is the seam a standalone editor has for
  // opening a resource other than the attached model.
  it('Ctrl+click reveals a target in the same file', async () => {
    const view = await mountSurface()
    const editor = theEditor()

    const handled = await theOpener().openCodeEditor(
      editor,
      { toString: () => editorUriFor('src/app.py') },
      { lineNumber: 4, column: 2 },
    )

    await settle()
    expect(handled).toBe(true)
    expect(editor.revealed).toEqual([4])
    expect(pane.definitions).toEqual([])
    view.unmount()
  })

  it('Ctrl+click hands a target in another file to the pane', async () => {
    const view = await mountSurface()

    const handled = await theOpener().openCodeEditor(
      theEditor(),
      { toString: () => editorUriFor('src/other.py') },
      { lineNumber: 4, column: 2 },
    )

    expect(handled).toBe(true)
    expect(pane.definitions).toEqual([{ path: 'src/other.py', lineNumber: 4, column: 2 }])
    view.unmount()
  })

  // A resource this pane does not own is not handled, so the gesture falls through to
  // whatever Monaco would have done on its own.
  it('Ctrl+click falls through for a resource this pane does not own', async () => {
    const view = await mountSurface()

    const handled = await theOpener().openCodeEditor(
      theEditor(),
      { toString: () => 'file:///tmp/app.py' },
      { lineNumber: 1, column: 1 },
    )

    expect(handled).toBe(false)
    expect(pane.definitions).toEqual([])
    view.unmount()
  })
})

// The Ctrl-hover indicator: the underline that tells the user a Ctrl+click would land
// somewhere. Monaco paints one itself, but only after its own contribution has asked the
// text-model service for the *target* document — and a standalone editor's service answers
// only for models that already exist, so an answer pointing at another file (the ordinary
// case) throws `Model not found` and the decoration is never applied. Verified in the real
// app before this was written; the underline is therefore this pane's own decoration, and
// these cases pin the rules it obeys.
describe('the Ctrl-hover link', () => {
  // A definition answer that lands in *another* file: the shape that defeats Monaco's own
  // contribution, and so the one that has to work here.
  function answerInAnotherFile() {
    vi.spyOn(globalThis, 'fetch').mockImplementation(() =>
      Promise.resolve(
        jsonResponse(
          envelope({
            action: 'definition',
            result: { path: 'src/other.py', line: 2, character: 0 },
          }),
        ),
      ),
    )
  }

  async function hoverWithTarget() {
    const view = await mountSurface({ content: 'value = other_name\n' })
    await callProvider('definition', theModel(), { lineNumber: 1, column: 10 })
    await settle()
    return view
  }

  // A hover that resolves nothing must underline nothing — a mark under a word with no
  // target would be the indicator lying about what a click does.
  it('paints nothing when the answer is empty', async () => {
    vi.spyOn(globalThis, 'fetch').mockImplementation(() =>
      Promise.resolve(jsonResponse(envelope({ action: 'definition', result: null }))),
    )
    const view = await mountSurface()
    await callProvider('definition', theModel(), { lineNumber: 1, column: 5 })
    await settle()

    expect(fake.state.decorationCollections[0]?.length).toBe(0)
    view.unmount()
  })

  // The indicator arrives on the hover alone: no click, no second request. The provider
  // answered, so the pane paints over the word it was asked about.
  it('underlines the word under a hover that found a target', async () => {
    answerInAnotherFile()
    const view = await hoverWithTarget()
    const painted = fake.state.decorationCollections[0]?.decorations

    expect(painted).toHaveLength(1)
    // `other_name` spans columns 9..19 in `value = other_name`.
    expect(painted?.[0]?.range).toMatchObject({
      startLineNumber: 1,
      startColumn: 9,
      endLineNumber: 1,
      endColumn: 19,
    })
    expect(painted?.[0]?.options.inlineClassName).toBe('nojae-definition-link')
    view.unmount()
  })

  // Releasing the modifier withdraws it: the underline describes a gesture that is no
  // longer being made. The release is heard on the window, because the modifier is let go
  // wherever the focus is — the pointer hovered the pane and never had to focus it.
  it('withdraws the underline when the modifier is released', async () => {
    answerInAnotherFile()
    const view = await hoverWithTarget()
    expect(fake.state.decorationCollections[0]?.length).toBe(1)

    act(() => window.dispatchEvent(new KeyboardEvent('keyup', { key: 'Control' })))

    expect(fake.state.decorationCollections[0]?.length).toBe(0)
    view.unmount()
  })

  // Any other key released mid-hover must leave the underline alone, or the indicator
  // would vanish under a gesture that is still being made.
  it('keeps the underline when another key is released', async () => {
    answerInAnotherFile()
    const view = await hoverWithTarget()

    act(() => window.dispatchEvent(new KeyboardEvent('keyup', { key: 'a' })))

    expect(fake.state.decorationCollections[0]?.length).toBe(1)
    view.unmount()
  })

  // Moving the pointer with no modifier down clears it too, which is what makes the
  // indicator follow the gesture rather than stick to the last word.
  it('withdraws the underline on a pointer move with no modifier', async () => {
    answerInAnotherFile()
    const view = await hoverWithTarget()

    act(() => {
      for (const listener of fake.state.mouseMoveListeners) {
        listener({ event: { ctrlKey: false, metaKey: false } })
      }
    })

    expect(fake.state.decorationCollections[0]?.length).toBe(0)
    view.unmount()
  })

  // An edit makes the painted range meaningless, so it goes with the text.
  it('withdraws the underline on an edit', async () => {
    answerInAnotherFile()
    const view = await hoverWithTarget()

    act(() => {
      for (const listener of fake.state.contentListeners) listener()
    })

    expect(fake.state.decorationCollections[0]?.length).toBe(0)
    view.unmount()
  })

  // A buffer swap is the case a model-scoped decoration would get wrong: the underline
  // belongs to the word in the file that was on screen, never to the one that replaced it.
  it('withdraws the underline when the buffer is swapped', async () => {
    answerInAnotherFile()
    const view = await hoverWithTarget()

    await swap({ path: 'src/other.py', content: 'y = 2\n' })

    expect(fake.state.decorationCollections[0]?.length).toBe(0)
    view.unmount()
  })

  // An answer that lands after the user has already moved to another file must not paint
  // over the buffer that replaced it.
  it('ignores an answer for a model that is no longer on screen', async () => {
    answerInAnotherFile()
    const view = await mountSurface({ content: 'value = other_name\n' })
    const stale = theModel()

    const pending = callProvider('definition', stale, { lineNumber: 1, column: 10 })
    await swap({ path: 'src/other.py', content: 'y = 2\n' })
    await pending
    await settle()

    expect(fake.state.decorationCollections[0]?.length).toBe(0)
    view.unmount()
  })
})
