import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { act, cleanup } from '@testing-library/react'

import { fakeMonaco } from './support/monaco-fake'

// The code pane's marker surface, the per-buffer silencing of Monaco's built-in engine,
// the editor options the marks need, the facts the pane reports for the status bar, and
// the theme the pane is created with.
//
// The rules under test: one owner of Monaco's marker API, replacement that is always
// whole, the built-in engine silenced for a claimed buffer and untouched for any other,
// `renderValidationDecorations` staying `'on'` across a read-only toggle, the bar's
// buffer facts moving with the buffer, and a live editor re-theming without a reload.
//
// The old file's two source-reading cases — "exactly one file calls `setModelMarkers`"
// and "no `mouseover` handler and no tooltip component" — are not ported as source
// reading. The first is now a lint rule, `local/one-marker-owner`: it reports the *call*
// at its line, so a second owner of the marker API fails while it is being written
// instead of at test time. The second guarded a hover that was never re-implemented, and
// what keeps it that way is the option below that pins the marker decoration being
// rendered by Monaco.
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
  claim,
  envelope,
  fake,
  jsonResponse,
  mountSurface,
  publishBuiltin,
  resetSurface,
  settle,
  surfaceRef,
  swap,
  theEditor,
  theLastModel,
  theModel,
} from './support/monaco-surface-harness'
import { MONACO_DARK_THEME, MONACO_LIGHT_THEME } from '../src/features/editor/monaco-theme'
import { mono } from '../src/app/theme'
import { MONO_FONT_FAMILY_CSS_VAR } from '../src/app/theme/mono'
import { THEME_ATTRIBUTE } from '../src/app/pre-paint'
import { useEditorFactsStore } from '../src/store/editor-facts'
import { useEditorStatusStore } from '../src/store/editor-status'

const errorMarker = {
  startLineNumber: 2,
  startColumn: 1,
  endLineNumber: 2,
  endColumn: 6,
  severity: 8,
  message: 'boom',
}

const BUILTIN_OWNERS = ['typescript', 'javascript']

beforeEach(() => {
  resetSurface()
})

afterEach(() => {
  cleanup()
})

describe('the marker surface', () => {
  // Monaco's own API, called by the one owner in the app: what the pane hands over
  // becomes the marker set of the model on screen, under one owner name.
  it('applies a set to the model on screen, under one owner', async () => {
    const view = await mountSurface()
    const model = theModel()

    act(() => surfaceRef.current?.setMarkers([errorMarker]))

    expect(fake.state.markerCalls).toHaveLength(1)
    expect(fake.state.markerCalls[0]?.model).toBe(model)
    expect(fake.state.markerCalls[0]?.owner).toBe('nojae-editor')
    expect(model.markers['nojae-editor']).toEqual([errorMarker])
    view.unmount()
  })

  // Replacement, never merge: a second set is the buffer's whole set, so an item present
  // only in the first is gone — that is how a fixed defect's underline disappears.
  it('replaces the previous set whole', async () => {
    const view = await mountSurface()
    const model = theModel()
    const other = { ...errorMarker, message: 'still there', startLineNumber: 4, endLineNumber: 4 }

    act(() => surfaceRef.current?.setMarkers([errorMarker, other]))
    act(() => surfaceRef.current?.setMarkers([other]))

    expect(model.markers['nojae-editor']).toEqual([other])
    view.unmount()
  })

  // An empty set is a verdict and it clears the buffer, rather than leaving the last
  // analysis's squiggles behind.
  it('clears the buffer on an empty set', async () => {
    const view = await mountSurface()
    const model = theModel()

    act(() => surfaceRef.current?.setMarkers([errorMarker]))
    act(() => surfaceRef.current?.setMarkers([]))

    expect(model.markers['nojae-editor']).toEqual([])
    view.unmount()
  })

  // A model swap disposes the previous model — and the marks are the model's, so they went
  // with it. A set applied afterwards therefore has to reach the *new* model, which is why
  // the surface reads the current one at apply time instead of caching a set.
  it('sends a set applied after a buffer swap to the new model', async () => {
    const view = await mountSurface()
    const first = theModel()

    act(() => surfaceRef.current?.setMarkers([errorMarker]))
    await swap({ path: 'src/other.py', content: 'y = 2\n' })
    const second = theModel(1)
    act(() => surfaceRef.current?.setMarkers([errorMarker]))

    expect(first.disposed).toBe(true)
    expect(first.markers['nojae-editor']).toEqual([errorMarker])
    expect(second.markers['nojae-editor']).toEqual([errorMarker])
    expect(fake.state.markerCalls.at(-1)?.model).toBe(second)
    view.unmount()
  })

  // No buffer named yet: nothing to mark. A no-op, never a throw.
  it('is a no-op with no path named', async () => {
    const view = await mountSurface({ path: '' })

    expect(() => surfaceRef.current?.setMarkers([errorMarker])).not.toThrow()
    expect(fake.state.markerCalls).toHaveLength(0)
    view.unmount()
  })
})

// Monaco's own JavaScript/TypeScript checking is suppressed **per buffer**, and only while
// a declared server answers for that buffer's path.
//
// What the cases have to prove: a claimed buffer has both its validations suppressed; an
// unclaimed one hands the question back to the defaults; and a claim arriving after mount
// changes the answer without a re-created model.
//
// The answer itself is never invented here — these cases feed the status field's own
// state, which is the single source of "does a declared server serve this path", and
// assert what the pane does with it.
describe('the built-in engine is silenced per buffer', () => {
  it('registers the built-in channel listener once, and disposes it with the rest', async () => {
    const view = await mountSurface({ language: 'typescript' })
    expect(fake.state.markerListeners).toHaveLength(1)
    view.unmount()
    expect(fake.state.disposables.every((handle) => handle.disposed)).toBe(true)
  })

  // A buffer a declared server claims: the built-in set is dropped. Both owners are
  // dropped, so syntactic and semantic validation go silent together — one voice per file.
  it('drops the built-in set for a claimed buffer, both owners at once', async () => {
    vi.spyOn(globalThis, 'fetch').mockImplementation(() =>
      Promise.resolve(jsonResponse(envelope({ action: 'status', server: 'tsserver' }))),
    )
    const view = await mountSurface({ path: 'src/app.ts', language: 'typescript' })
    const model = theModel()

    // Both halves recorded under their owners, as Monaco publishes them.
    publishBuiltin(model, 'typescript', 'syntactic')
    publishBuiltin(model, 'javascript', 'semantic')
    await claim('src/app.ts')

    expect(fake.state.markerCalls.map((call) => call.owner)).toEqual(BUILTIN_OWNERS)
    for (const owner of BUILTIN_OWNERS) {
      expect(model.markers[owner]).toEqual([])
    }
    view.unmount()
  })

  // The rule's other half, and the case it exists to protect: a buffer nothing claims
  // keeps its built-in marks — and its options are handed back to the defaults rather than
  // overridden by the app.
  it('leaves an unclaimed buffer exactly as it is, marks included', async () => {
    vi.spyOn(globalThis, 'fetch').mockImplementation(() =>
      Promise.resolve(
        jsonResponse(
          envelope({
            action: 'status',
            status: 'no_server',
            server: null,
            reason: 'no active language server handles .ts',
          }),
        ),
      ),
    )
    const view = await mountSurface({ path: 'src/app.ts', language: 'typescript' })
    const model = theModel()

    const marker = publishBuiltin(model, 'typescript')
    // The field's own read lands: the hub says no declared server serves this path.
    await claim('src/app.ts')
    expect(useEditorStatusStore.getState().answer?.status).toBe('no_server')

    // The set the engine published is still there: the app took no decision it had nothing
    // to say about.
    expect(model.markers.typescript).toEqual([marker])
    // And no option write happened: a quiet answer never flips the engine.
    expect(fake.state.builtinOptionsWrites).toEqual([])
    view.unmount()
  })

  // The answer moves while the buffer does not. The suppression is read live, so a claim
  // arriving after mount silences the model — and the *model* is the same one, never
  // re-created.
  it('changes with a claim that arrives after mount, without re-creating the model', async () => {
    vi.spyOn(globalThis, 'fetch').mockImplementation(() =>
      Promise.resolve(jsonResponse(envelope({ action: 'status', server: 'tsserver' }))),
    )
    const view = await mountSurface({ path: 'src/app.ts', language: 'typescript' })
    const editor = theEditor()
    const model = theModel()
    const marker = publishBuiltin(model, 'typescript')
    expect(model.markers.typescript).toEqual([marker])

    await claim('src/app.ts')

    expect(model.markers.typescript).toEqual([])
    // The same editor and the same model: no re-created model, no re-opened document, no
    // reload.
    expect(fake.state.editors).toHaveLength(1)
    expect(theEditor()).toBe(editor)
    expect(fake.state.models).toHaveLength(1)
    expect(editor.getModel()).toBe(model)
    view.unmount()
  })

  // …and a claim that goes away restores the engine for that buffer, through the engine's
  // own revalidation trigger rather than by re-creating anything.
  it('restores the built-in engine when the claim goes away', async () => {
    const answer = vi
      .spyOn(globalThis, 'fetch')
      .mockImplementation(() =>
        Promise.resolve(jsonResponse(envelope({ action: 'status', server: 'tsserver' }))),
      )
    const view = await mountSurface({ path: 'src/app.ts', language: 'typescript' })
    const model = theModel()
    publishBuiltin(model, 'typescript')
    await claim('src/app.ts')
    expect(model.markers.typescript).toEqual([])

    // The server is switched off for the conversation: the hub now says so.
    answer.mockImplementation(() =>
      Promise.resolve(
        jsonResponse(
          envelope({
            action: 'status',
            status: 'no_server',
            server: null,
            reason: 'tsserver is disabled',
          }),
        ),
      ),
    )
    await claim('src/app.ts')

    // The engine's own recompute was requested — once, with the value it already carried —
    // and no model was re-created to make the marks come back.
    expect(fake.state.builtinOptionsWrites).toHaveLength(1)
    expect(fake.state.builtinOptionsWrites[0]?.language).toBe('typescript')
    expect(fake.state.builtinOptionsWrites[0]?.options).toEqual(
      fake.state.builtinDiagnosticsOptions.typescript,
    )
    expect(fake.state.models).toHaveLength(1)
    view.unmount()
  })

  // A buffer swap moves the answer with the buffer: the previous model's claim is never
  // applied to the new one.
  it('moves the answer with a buffer swap', async () => {
    vi.spyOn(globalThis, 'fetch').mockImplementation((_url, init) => {
      const body = JSON.parse(String((init as RequestInit).body))
      if (body.path === 'src/claimed.ts') {
        return Promise.resolve(jsonResponse(envelope({ action: 'status', server: 'tsserver' })))
      }
      return Promise.resolve(
        jsonResponse(
          envelope({
            action: 'status',
            status: 'no_server',
            server: null,
            reason: 'no active language server handles .ts',
          }),
        ),
      )
    })
    const view = await mountSurface({ path: 'src/claimed.ts', language: 'typescript' })
    await claim('src/claimed.ts')

    // A buffer no server claims replaces it.
    await swap({ path: 'src/other.ts', content: 'y = 2\n' })
    const second = theModel(1)
    const marker = publishBuiltin(second, 'typescript')

    // The new buffer is unclaimed, so its built-in marks stay — the previous buffer's
    // answer was not carried across.
    expect(second.markers.typescript).toEqual([marker])
    view.unmount()
  })

  // The declared server's marks are a different channel: silencing the built-in engine
  // never touches ours.
  it("never removes the declared server's own marker set", async () => {
    vi.spyOn(globalThis, 'fetch').mockImplementation(() =>
      Promise.resolve(jsonResponse(envelope({ action: 'status', server: 'tsserver' }))),
    )
    const view = await mountSurface({ path: 'src/app.ts', language: 'typescript' })
    const model = theModel()
    const ours = {
      startLineNumber: 3,
      startColumn: 1,
      endLineNumber: 3,
      endColumn: 5,
      severity: 8,
      message: 'from the declared server',
    }
    act(() => surfaceRef.current?.setMarkers([ours]))
    publishBuiltin(model, 'typescript')
    await claim('src/app.ts')

    expect(model.markers['nojae-editor']).toEqual([ours])
    expect(
      fake.state.markerCalls.every(
        (call) => call.owner !== 'nojae-editor' || call.markers.length > 0,
      ),
    ).toBe(true)
    view.unmount()
  })

  // A path-less model belongs to no server: nothing is silenced.
  it('silences nothing for a buffer with no path named', async () => {
    const view = await mountSurface({ path: '', language: 'typescript' })
    const model = theModel()
    const marker = publishBuiltin(model, 'typescript')

    expect(model.markers.typescript).toEqual([marker])
    expect(fake.state.markerCalls).toHaveLength(0)
    view.unmount()
  })
})

describe('the editor is created with the options the marks need', () => {
  // The default for `renderValidationDecorations` is `'editable'`, which hides every
  // marker while the pane is read-only — i.e. during a live reply. Pinned on the recorded
  // creation options, so an edit that drops the explicit value fails here rather than in
  // use.
  it('sets validation decorations explicitly on, at creation', async () => {
    const view = await mountSurface()

    expect(theEditor().options.renderValidationDecorations).toBe('on')
    view.unmount()
  })

  // The pane asks for the legacy hidden textarea rather than Monaco's experimental native
  // EditContext surface. Pinned on the recorded creation options because the option only
  // takes effect at creation, and a headless test cannot type a real AZERTY key.
  it('opts out of the EditContext input surface, at creation', async () => {
    const view = await mountSurface()

    expect(theEditor().options.editContext).toBe(false)
    view.unmount()
  })

  // The overview-ruler lanes are on, the gutter icon column stays off.
  it('turns the overview ruler on and leaves the glyph margin off', async () => {
    const view = await mountSurface()
    const options = theEditor().options

    expect(Number(options.overviewRulerLanes)).toBeGreaterThan(0)
    expect(options.glyphMargin).toBe(false)
    view.unmount()
  })

  // The headline regression, at the one layer that can hold it without a browser: the
  // read-only pane is entered and left, and neither transition may put the option back to
  // Monaco's default nor clear a mark. That is what the underline surviving a live reply
  // amounts to — the pane asks for `'on'` at creation and never overrides it afterwards.
  it('keeps the option on and the marks in place across a read-only toggle', async () => {
    const view = await mountSurface({ readonly: false })
    const editor = theEditor()
    const model = theModel()
    act(() => surfaceRef.current?.setMarkers([errorMarker]))
    const callsBefore = fake.state.markerCalls.length

    await swap({ readonly: true })

    expect(editor.options.readOnly).toBe(true)
    expect(editor.options.renderValidationDecorations).toBe('on')
    expect(model.markers['nojae-editor']).toEqual([errorMarker])
    // Nothing repainted the buffer on the way in: the marks were never ours to re-issue, so
    // a second write here would be the pane guessing.
    expect(fake.state.markerCalls).toHaveLength(callsBefore)
    view.unmount()
  })
})

// ---------------------------------------------------------------------------
// The bar's editor facts: the four things about the buffer on screen that the strip shows
// at its right edge. The surface is the only thing that can see them, so it reports and
// the store holds — nothing here renders.
//
// The fake model answers `getOptions`, `getEOL` and `getLanguageId` the way the real one
// does, so what is asserted is the component's decisions: which facts it reads, what it
// reports for a buffer swap, and that a caret report names the buffer it belongs to.
// ---------------------------------------------------------------------------
describe('the editor facts it reports for the bar', () => {
  const facts = () => useEditorFactsStore.getState()

  it('reports every fact for the buffer it mounts on', async () => {
    const view = await mountSurface()

    expect(facts().path).toBe('src/app.py')
    expect(facts().cursor).toBe('Ln 1, Col 1')
    // The fake's default resolved options: four spaces, an LF file, the id the pane was
    // created with.
    expect(facts().indentation).toBe('Spaces: 4')
    expect(facts().eol).toBe('LF')
    expect(facts().language).toBe('Python')
    view.unmount()
  })

  // A line ending is a fact the model reports on the content channel, and it is the only
  // place it arrives: a CRLF buffer must say so.
  it('reports CRLF for a buffer whose model resolved that ending', async () => {
    const view = await mountSurface({ content: 'x = 1\r\ny = 2\r\n' })

    expect(facts().eol).toBe('CRLF')
    view.unmount()
  })

  // The indentation can move without the buffer changing, so the model's own option
  // channel is a report path rather than a read taken once at mount.
  it('reports an indentation the model re-resolved', async () => {
    const view = await mountSurface()
    expect(facts().indentation).toBe('Spaces: 4')

    const model = theLastModel()
    if (model) model.options = { insertSpaces: false, indentSize: 4, tabSize: 2 }
    act(() => {
      for (const listener of fake.state.optionListeners) listener()
    })

    expect(facts().indentation).toBe('Tab: 2')
    view.unmount()
  })

  // A swap moves every fact with the buffer: the new model's own numbers, never the
  // previous one's.
  it('moves the facts with a buffer swap', async () => {
    const view = await mountSurface()
    await swap({ content: 'a\r\nb\r\n', path: 'notes/a.md', language: 'markdown' })

    expect(facts().path).toBe('notes/a.md')
    expect(facts().eol).toBe('CRLF')
    // `markdown` is not in this suite's registry: the id itself is the honest answer,
    // which is what the fallback is for.
    expect(facts().language).toBe('markdown')
    view.unmount()
  })

  it('reports the caret alone, keyed by the buffer it is in', async () => {
    const view = await mountSurface()
    expect(fake.state.cursorListeners).toHaveLength(1)

    act(() => {
      for (const listener of fake.state.cursorListeners) {
        listener({ position: { lineNumber: 7, column: 3 } })
      }
    })

    expect(facts().cursor).toBe('Ln 7, Col 3')
    expect(facts().path).toBe('src/app.py')
    view.unmount()
  })

  it('forgets everything when the surface goes away', async () => {
    const view = await mountSurface()
    expect(facts().path).toBe('src/app.py')

    view.unmount()

    expect(facts().path).toBeNull()
    expect(facts().cursor).toBeNull()
  })
})

// ---------------------------------------------------------------------------
// The theme and the font, at the layer that can be seen without a browser: the pane asks
// for one of the app's two registered schemes, never a built-in one, and it re-reads both
// the scheme and the monospace family when the document's attribute moves — without
// re-creating the editor.
// ---------------------------------------------------------------------------
/** The colour map last defined under a scheme name. */
function colorsOf(name: string): Record<string, string> {
  const entry = [...fake.state.definedThemes].reverse().find((item) => item.name === name)
  if (!entry) throw new Error(`${name} was never defined`)
  return entry.data.colors
}

describe('the live editor follows the app theme', () => {
  it('is created with the registered app scheme, not a built-in one', async () => {
    document.documentElement.setAttribute(THEME_ATTRIBUTE, 'dark')
    const view = await mountSurface()

    expect(theEditor().options.theme).toBe(MONACO_DARK_THEME)
    // The scheme the document is on is the one defined — over its built-in base, so the
    // built-in rules stay as the fallback.
    const defined = fake.state.definedThemes
    expect(defined.map((entry) => entry.name)).toEqual([MONACO_DARK_THEME])
    expect(defined[0]?.data.base).toBe('vs-dark')
    view.unmount()
  })

  // The point of the MutationObserver: an editor can be created long after boot, and the
  // theme can change under it. A reload is not the answer.
  it('re-themes a live editor when the scheme flips, without re-creating it', async () => {
    document.documentElement.setAttribute(THEME_ATTRIBUTE, 'dark')
    const view = await mountSurface()
    const editor = theEditor()

    act(() => document.documentElement.setAttribute(THEME_ATTRIBUTE, 'light'))
    await settle()

    expect(fake.state.themes).toContain(MONACO_LIGHT_THEME)
    expect(fake.state.editors).toHaveLength(1)
    expect(theEditor()).toBe(editor)
    view.unmount()
  })

  // The scheme that gets selected is **re-derived from the palette of the scheme being
  // switched to**, not reused from the one that was current when the editor was created.
  // The variables carry only the active scheme, so a scheme defined once and kept would
  // paint the previous scheme's colours under the new scheme's name — a white surface on
  // a dark app, which is the failure this pins. The variables are set by hand here because
  // jsdom does not apply MUI's generated stylesheet; the browser check covers the real
  // cascade.
  it('re-derives the colours for the scheme it is switching to', async () => {
    document.documentElement.setAttribute(THEME_ATTRIBUTE, 'light')
    act(() => {
      document.documentElement.style.setProperty('--mui-palette-background-paper', '#ffffff')
      document.documentElement.style.setProperty('--mui-palette-text-primary', '#111111')
    })
    const view = await mountSurface()
    expect(colorsOf(MONACO_LIGHT_THEME)['editor.background']).toBe('#ffffff')

    // The flip: the attribute moves and the variables move with it, as MUI's provider
    // leaves them.
    act(() => {
      document.documentElement.setAttribute(THEME_ATTRIBUTE, 'dark')
      document.documentElement.style.setProperty('--mui-palette-background-paper', '#121212')
      document.documentElement.style.setProperty('--mui-palette-text-primary', '#eeeeee')
    })
    await settle()

    expect(fake.state.themes.at(-1)).toBe(MONACO_DARK_THEME)
    expect(colorsOf(MONACO_DARK_THEME)['editor.background']).toBe('#121212')
    expect(colorsOf(MONACO_DARK_THEME)['editor.foreground']).toBe('#eeeeee')

    document.documentElement.style.removeProperty('--mui-palette-background-paper')
    document.documentElement.style.removeProperty('--mui-palette-text-primary')
    view.unmount()
  })

  // One source for the monospace family: the theme's own token. The editor's text cannot
  // drift from the rest of the UI's.
  it('is created with the theme’s monospace family', async () => {
    const view = await mountSurface()

    expect(theEditor().options.fontFamily).toBe(mono.fontFamily)
    expect(String(theEditor().options.fontFamily)).toContain('JetBrains Mono')
    view.unmount()
  })

  // …and re-read on change, because the token can move under a live editor.
  it('re-reads the monospace family when the token changes', async () => {
    document.documentElement.setAttribute(THEME_ATTRIBUTE, 'dark')
    const view = await mountSurface()

    act(() => {
      document.documentElement.style.setProperty(MONO_FONT_FAMILY_CSS_VAR, "'Elsewhere', monospace")
      document.documentElement.setAttribute(THEME_ATTRIBUTE, 'light')
    })
    await settle()

    expect(theEditor().options.fontFamily).toBe("'Elsewhere', monospace")
    document.documentElement.style.removeProperty(MONO_FONT_FAMILY_CSS_VAR)
    view.unmount()
  })
})

// ---------------------------------------------------------------------------
// What the derived scheme actually hands Monaco.
//
// The trap this pins is the loud one: `Color.fromHex` does not reject a value it cannot
// parse, it answers **red**, so a single `rgba(...)` or `transparent` in the colour map
// paints one wrong colour inside an otherwise correct theme — and the token rules are
// stricter still, throwing on an unparseable foreground. Material's palette is half
// `rgba(...)`, so the normalisation is the whole job, and it is only visible here.
//
// The other half is the point of deriving at all: the values come from the variables the
// document publishes, so a palette change reaches the editor with no code in between.
// ---------------------------------------------------------------------------
describe('the derived scheme', () => {
  it('hands Monaco only colours it can parse', async () => {
    document.documentElement.setAttribute(THEME_ATTRIBUTE, 'light')
    const view = await mountSurface()

    const colors = colorsOf(MONACO_LIGHT_THEME)
    expect(Object.keys(colors).length, 'the scheme names more than a surface').toBeGreaterThan(30)
    for (const [id, value] of Object.entries(colors)) {
      expect(value, `${id} is not a colour Monaco can read`).toMatch(/^#[0-9a-f]{6}([0-9a-f]{2})?$/)
    }
    view.unmount()
  })

  // The token colour map wants the digits without the `#`; anything else throws inside
  // Monaco's theme service rather than failing here.
  it('spells the token colours the way Monaco’s colour map wants them', async () => {
    document.documentElement.setAttribute(THEME_ATTRIBUTE, 'light')
    const view = await mountSurface()
    const rules =
      [...fake.state.definedThemes].reverse().find((entry) => entry.name === MONACO_LIGHT_THEME)
        ?.data.rules ?? []

    expect(rules.length).toBeGreaterThan(10)
    for (const rule of rules) {
      // 6 or 8 digits: Monaco's colour map accepts an alpha, and the quiet roles carry
      // one — what must never happen is a value it cannot parse at all.
      expect(rule.foreground, `${rule.token} has no colour`).toMatch(/^[0-9a-f]{6}([0-9a-f]{2})?$/)
    }
    view.unmount()
  })

  // The derivation, not a copy: what the document publishes is what the editor draws.
  it('takes its colours from the variables the document publishes', async () => {
    document.documentElement.setAttribute(THEME_ATTRIBUTE, 'dark')
    act(() => {
      document.documentElement.style.setProperty('--mui-palette-primary-main', '#ff0055')
      document.documentElement.style.setProperty('--mui-palette-error-main', 'rgb(1, 2, 3)')
      document.documentElement.style.setProperty('--mui-palette-text-primary', 'rgba(4, 5, 6, 0.5)')
    })
    const view = await mountSurface()

    const colors = colorsOf(MONACO_DARK_THEME)
    expect(colors['editorCursor.foreground']).toBe('#ff0055')
    expect(colors['editorError.foreground']).toBe('#010203')
    // An alpha survives the normalisation instead of being dropped.
    expect(colors['editor.foreground']).toBe('#04050680')

    document.documentElement.style.removeProperty('--mui-palette-primary-main')
    document.documentElement.style.removeProperty('--mui-palette-error-main')
    document.documentElement.style.removeProperty('--mui-palette-text-primary')
    view.unmount()
  })

  // The severity colours are the app's roles, which is what makes a squiggle in the pane
  // and a badge in the WorkBench the same colour — and keeps a bad tool call's red apart
  // from a connector's warning.
  it('colors the problem marks by role, and keeps error apart from warning', async () => {
    document.documentElement.setAttribute(THEME_ATTRIBUTE, 'light')
    const view = await mountSurface()
    const colors = colorsOf(MONACO_LIGHT_THEME)

    expect(colors['editorError.foreground']).toBe(colors['editorOverviewRuler.errorForeground'])
    expect(colors['editorError.foreground']).not.toBe(colors['editorWarning.foreground'])
    expect(colors['editorWarning.foreground']).not.toBe(colors['editorInfo.foreground'])
    view.unmount()
  })
})

describe('disposal', () => {
  // The providers and the opener are registered against a scheme this pane's models no
  // longer use once it is gone, and a second mount would otherwise register a second set
  // that answers every question twice.
  it('disposes the providers, the opener, the editor and the model', async () => {
    const view = await mountSurface()
    const editor = theEditor()
    const model = theModel()
    // Five registrations: three providers, the opener and the built-in marker channel's
    // listener.
    expect(fake.state.disposables).toHaveLength(5)

    view.unmount()

    expect(fake.state.disposables.every((handle) => handle.disposed)).toBe(true)
    expect(editor.disposed).toBe(true)
    expect(model.disposed).toBe(true)
  })
})
