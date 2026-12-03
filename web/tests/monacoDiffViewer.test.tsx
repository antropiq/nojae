import '@testing-library/jest-dom/vitest'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { act, cleanup, render, type RenderResult } from '@testing-library/react'

import { fakeMonaco } from './support/monaco-fake'

// The diff tab's surface: two texts for one path, read-only, themed by the app's own
// Monaco scheme, and **silent about the buffer facts**.
//
// A real Monaco cannot be mounted in jsdom (it needs a canvas and a measured layout), so
// what this suite asserts is the component's decisions — which models it creates, how
// they reach the diff editor, what happens when one text moves, what it disposes, and
// what it refuses to report. What Monaco actually draws is the e2e layer's.
//
// The rules under test:
//
//   * the model pair is attached with `setModel` **after** construction, never as a
//     `model` option — handing the pair to the constructor makes each inner editor build
//     editors again, which is a stack overflow, not a rendering bug;
//   * a text change goes through the **models**, so the computed diff, the folded
//     unchanged runs and the scroll position survive it, and the surface is not re-made;
//   * the surface is a reader: nothing can be typed into it, and it offers no way to
//     apply one side over the other;
//   * the status bar's line, column, indentation, line ending and grammar are **absent**
//     for a diff tab — never the previous buffer's values.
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
  DIFF_CONTEXT_LINES,
  DIFF_INLINE_BREAKPOINT,
  MonacoDiffViewer,
  type MonacoDiffViewerProps,
} from '../src/features/editor/buffers/MonacoDiffViewer'
import { MONACO_DARK_THEME, MONACO_LIGHT_THEME } from '../src/features/editor/monaco-theme'
import { mono } from '../src/app/theme'
import { MONO_FONT_FAMILY_CSS_VAR } from '../src/app/theme/mono'
import { THEME_ATTRIBUTE } from '../src/app/pre-paint'
import { useEditorFactsStore } from '../src/store/editor-facts'
import { useEditorStore } from '../src/store/editor'

const fake = fakeMonaco

function theDiff(index = 0) {
  const editor = fake.state.diffEditors[index]
  if (!editor) throw new Error('the surface created no diff editor')
  return editor
}

function theModel(index = 0) {
  const model = fake.state.models[index]
  if (!model) throw new Error('the surface created no model')
  return model
}

/** Let the queued microtasks run: the theme observer is one of them. */
async function settle(): Promise<void> {
  await act(async () => {
    await Promise.resolve()
    await Promise.resolve()
  })
}

function propsFor(overrides: Partial<MonacoDiffViewerProps> = {}): MonacoDiffViewerProps {
  return {
    original: 'one\n',
    modified: 'two\n',
    language: 'python',
    ariaLabel: 'Diff of src/a.py',
    ...overrides,
  }
}

let current = propsFor()
let view: RenderResult | null = null

function mountDiff(overrides: Partial<MonacoDiffViewerProps> = {}): RenderResult {
  current = propsFor(overrides)
  view = render(<MonacoDiffViewer {...current} />)
  return view
}

/** A re-render of the *same* surface: the texts move, the editor does not. */
function rerenderDiff(next: Partial<MonacoDiffViewerProps>): void {
  current = { ...current, ...next }
  view?.rerender(<MonacoDiffViewer {...current} />)
}

beforeEach(() => {
  fake.reset()
  useEditorStore.setState({ open: [], active: null, viewStates: {} })
  useEditorFactsStore.getState().clearEditorFacts()
  document.documentElement.removeAttribute(THEME_ATTRIBUTE)
  current = propsFor()
  view = null
  vi.restoreAllMocks()
})

afterEach(() => {
  cleanup()
  view = null
})

describe('the two sides of one path', () => {
  it('creates one model per side and attaches the pair after construction', () => {
    mountDiff()

    expect(fake.state.models).toHaveLength(2)
    const diff = theDiff()
    // The pair is Monaco's `IDiffEditorModel`, and each side is attached to the inner
    // editor it belongs to.
    expect(diff.models.original).toBe(theModel(0))
    expect(diff.models.modified).toBe(theModel(1))
    expect(diff.inner[0]?.getModel()).toBe(theModel(0))
    expect(diff.inner[1]?.getModel()).toBe(theModel(1))
    // …and it was *not* a construction option: the diff editor forwards its options
    // into each editor it builds, so a `model` option here recurses.
    expect(diff.options.model).toBeUndefined()
  })

  it('hands both sides the file’s own grammar', () => {
    mountDiff({ language: 'javascript' })

    expect(theModel(0).language).toBe('javascript')
    expect(theModel(1).language).toBe('javascript')
  })

  it('names each side, and names the tab', () => {
    mountDiff({ ariaLabel: 'Diff of notes.md' })
    const options = theDiff().options

    expect(options.ariaLabel).toBe('Diff of notes.md')
    expect(options.originalAriaLabel).toBe('Diff of notes.md — as of the last commit')
    expect(options.modifiedAriaLabel).toBe('Diff of notes.md — as it is on disk')
  })

  // The host is the element Monaco builds inside, and it must stay empty of app
  // markup: Monaco measures it, and anything drawn in it is measured as code.
  it('mounts inside an empty host that takes the pane', () => {
    const mounted = mountDiff()
    const host = mounted.container.querySelector('[data-testid="editor-diff-viewer"]')

    expect(host).not.toBeNull()
    expect(host?.children).toHaveLength(0)
    expect(host?.firstChild).toBeNull()
  })

  // The label is a construction-time option, so two diff tabs of two files in a row
  // must not leave the second one labelled with the first.
  it('moves the label with the tab', () => {
    mountDiff()
    rerenderDiff({ ariaLabel: 'Diff of src/b.py' })

    expect(theDiff().inner[0]?.options.ariaLabel).toBe('Diff of src/b.py')
  })
})

describe('a reader, not a second code pane', () => {
  it('cannot be typed into, and offers no way to apply one side over the other', () => {
    mountDiff()
    const options = theDiff().options

    expect(options.readOnly).toBe(true)
    expect(options.originalEditable).toBe(false)
    // The margin's revert icon and the gutter menu are both ways of moving a change
    // from one side to the other. Choosing what survives happens in the buffer.
    expect(options.renderMarginRevertIcon).toBe(false)
    expect(options.renderGutterMenu).toBe(false)
  })

  // Git's own default for a plain `git diff`: whitespace *is* a change, and it is the
  // difference a reader came here to see.
  it('counts whitespace as a change', () => {
    mountDiff()
    expect(theDiff().options.ignoreTrimWhitespace).toBe(false)
  })

  // A pane this narrow cannot hold two columns, and a diff already spends its width on
  // them: the minimap stays off (unlike the code pane), there is no sticky scroll and
  // no overview ruler, and the unchanged runs fold with enough context to place the
  // hunk.
  it('is laid out for a narrow pane', () => {
    mountDiff()
    const options = theDiff().options

    expect(options.renderSideBySide).toBe(true)
    expect(options.useInlineViewWhenSpaceIsLimited).toBe(true)
    expect(options.renderSideBySideInlineBreakpoint).toBe(DIFF_INLINE_BREAKPOINT)
    expect(options.compactMode).toBe(true)
    expect(options.minimap).toEqual({ enabled: false })
    expect(options.stickyScroll).toEqual({ enabled: false })
    expect(options.renderOverviewRuler).toBe(false)
    expect(Number(options.overviewRulerLanes)).toBe(0)
    expect(options.hideUnchangedRegions).toMatchObject({
      enabled: true,
      contextLineCount: DIFF_CONTEXT_LINES,
    })
  })

  // The surface's colours and its monospace family come from the app's theme, never
  // from a literal here.
  it('is created with the registered app scheme and the theme’s monospace family', () => {
    document.documentElement.setAttribute(THEME_ATTRIBUTE, 'dark')
    mountDiff()

    expect(theDiff().options.theme).toBe(MONACO_DARK_THEME)
    expect(fake.state.definedThemes.map((entry) => entry.name)).toContain(MONACO_DARK_THEME)
    expect(theDiff().options.fontFamily).toBe(mono.fontFamily)
  })

  // A diff tab can be opened long after boot, and the theme can change under it. A
  // reload is not the answer, and the two inner editors are the ones that draw the
  // text — so the sweep has to reach them.
  it('re-themes a live diff when the scheme flips, without re-creating it', async () => {
    document.documentElement.setAttribute(THEME_ATTRIBUTE, 'dark')
    mountDiff()
    const diff = theDiff()

    act(() => document.documentElement.setAttribute(THEME_ATTRIBUTE, 'light'))
    await settle()

    expect(fake.state.themes).toContain(MONACO_LIGHT_THEME)
    expect(fake.state.diffEditors).toHaveLength(1)
    expect(theDiff()).toBe(diff)
    expect(theDiff().inner[0]?.options.fontFamily).toBe(mono.fontFamily)
  })

  it('re-reads the monospace family when the token changes', async () => {
    document.documentElement.setAttribute(THEME_ATTRIBUTE, 'dark')
    mountDiff()

    act(() => {
      document.documentElement.style.setProperty(MONO_FONT_FAMILY_CSS_VAR, "'Elsewhere', monospace")
      document.documentElement.setAttribute(THEME_ATTRIBUTE, 'light')
    })
    await settle()

    for (const inner of theDiff().inner) {
      expect(inner.options.fontFamily).toBe("'Elsewhere', monospace")
    }
    document.documentElement.style.removeProperty(MONO_FONT_FAMILY_CSS_VAR)
  })
})

describe('a text change goes through the models', () => {
  // A new model pair would throw away the computed diff, the folded unchanged runs and
  // the scroll position for what is usually one edited line.
  it('updates the models and keeps the surface', () => {
    mountDiff()
    const diff = theDiff()
    const left = theModel(0)
    const right = theModel(1)

    rerenderDiff({ original: 'one\nmore\n', modified: 'two\nchanged\n' })

    expect(left.value).toBe('one\nmore\n')
    expect(right.value).toBe('two\nchanged\n')
    expect(fake.state.models).toHaveLength(2)
    expect(fake.state.diffEditors).toHaveLength(1)
    expect(theDiff()).toBe(diff)
    expect(diff.models.original).toBe(left)
  })

  // The guard is the whole point: an unrelated re-render of the pane must not `setValue`
  // and reset the diff.
  it('writes nothing when the text already matches', () => {
    mountDiff()
    const writes: string[] = []
    for (const model of fake.state.models) {
      const before = model.setValue
      model.setValue = (next: string) => {
        writes.push(next)
        before(next)
      }
    }

    rerenderDiff({ language: 'python' })

    expect(writes).toEqual([])
  })

  // Both sides take the grammar: it is what colourises the changed lines.
  it('moves the grammar with the record, on both sides', () => {
    mountDiff()
    rerenderDiff({ language: 'json' })

    expect(theModel(0).language).toBe('json')
    expect(theModel(1).language).toBe('json')
  })
})

// The status bar's editor facts belong to a buffer, and a diff tab has two texts and no
// buffer. The fields are **absent, not stale** — which is why this surface clears the
// sink rather than leaving the code pane's numbers under a tab that cannot answer them.
describe('the buffer facts a diff tab does not have', () => {
  const facts = () => useEditorFactsStore.getState()

  it('reports none of its own', () => {
    mountDiff()

    expect(facts().path).toBeNull()
    expect(facts().cursor).toBeNull()
    expect(facts().indentation).toBeNull()
    expect(facts().eol).toBeNull()
    expect(facts().language).toBeNull()
  })

  // The regression this pins: the pane swaps the code surface for the diff surface, and
  // a bar that still reads `Ln 12, Col 4 · Spaces: 2 · LF · Python` is describing a
  // buffer nobody is looking at.
  it('withdraws the facts the code pane reported before it', () => {
    useEditorFactsStore.getState().reportFile({
      path: 'src/a.py',
      cursor: 'Ln 12, Col 4',
      indentation: 'Spaces: 2',
      eol: 'LF',
      language: 'Python',
    })
    expect(facts().cursor).toBe('Ln 12, Col 4')

    mountDiff()

    expect(facts().path).toBeNull()
    expect(facts().cursor).toBeNull()
    expect(facts().indentation).toBeNull()
    expect(facts().eol).toBeNull()
    expect(facts().language).toBeNull()
  })

  // …and it stays silent across a text change, which is the moment a naive surface
  // would re-report from the model it just wrote.
  it('still reports nothing after the texts move', () => {
    mountDiff()
    rerenderDiff({ original: 'a\n', modified: 'b\n', language: 'json' })

    expect(facts().path).toBeNull()
    expect(facts().language).toBeNull()
  })
})

describe('disposal', () => {
  // Both halves: the editor (its DOM, its two inner editors, the ResizeObserver behind
  // `automaticLayout`) and the models (their worker-side mirrors and tokenization
  // caches).
  it('disposes the diff editor and both models', () => {
    const mounted = mountDiff()
    const diff = theDiff()

    mounted.unmount()

    expect(diff.disposed).toBe(true)
    for (const inner of diff.inner) expect(inner.disposed).toBe(true)
    expect(theModel(0).disposed).toBe(true)
    expect(theModel(1).disposed).toBe(true)
  })

  // A diff tab is one surface per open tab, and a second mount must not leave the first
  // one's observer re-theming a disposed editor.
  it('leaves one live surface across a tab switch', async () => {
    document.documentElement.setAttribute(THEME_ATTRIBUTE, 'dark')
    const first = mountDiff()
    const surface = theDiff()
    first.unmount()
    mountDiff({ ariaLabel: 'Diff of src/b.py' })

    act(() => document.documentElement.setAttribute(THEME_ATTRIBUTE, 'light'))
    await settle()

    expect(fake.state.diffEditors).toHaveLength(2)
    expect(surface.disposed).toBe(true)
    expect(theDiff(1).disposed).toBe(false)
    // The last theme applied is the one the surviving surface's scheme names.
    expect(fake.state.themes.at(-1)).toBe(MONACO_LIGHT_THEME)
  })
})
