import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

import { fakeMonaco } from './support/monaco-fake'

// The built-in engine's defaults are recorded rather than real: what this file can
// assert is how many times the app writes them, and with which flags.
vi.mock('monaco-editor', () => fakeMonaco.module())

import { theme, mono } from '../src/app/theme'
import { THEME_ATTRIBUTE } from '../src/app/pre-paint'
import { MONO_FONT_FAMILY_CSS_VAR } from '../src/app/theme/mono'
import {
  ensureBuiltinValidationSilenced,
  ensureMonacoWorkers,
  monoFontFamily,
  monacoThemeName,
} from '../src/features/editor/monaco-surface'

// Each worker module is replaced by a tagged constructor, so the label -> worker
// wiring can be asserted without a real Worker: jsdom has no worker host, and
// that wiring is the part most likely to regress.

interface TaggedWorker {
  worker: string
}

vi.mock('monaco-editor/editor/editor.worker.js?worker', () => ({
  default: class {
    worker = 'editor'
  },
}))
vi.mock('monaco-editor/language/json/json.worker.js?worker', () => ({
  default: class {
    worker = 'json'
  },
}))
vi.mock('monaco-editor/language/css/css.worker.js?worker', () => ({
  default: class {
    worker = 'css'
  },
}))
vi.mock('monaco-editor/language/html/html.worker.js?worker', () => ({
  default: class {
    worker = 'html'
  },
}))
vi.mock('monaco-editor/language/typescript/ts.worker.js?worker', () => ({
  default: class {
    worker = 'ts'
  },
}))

function workerFor(label: string): string {
  const worker = globalThis.MonacoEnvironment?.getWorker?.('any-id', label)
  return (worker as unknown as TaggedWorker).worker
}

beforeEach(() => {
  globalThis.MonacoEnvironment = undefined
  ensureMonacoWorkers()
})

afterEach(() => {
  document.documentElement.style.removeProperty(MONO_FONT_FAMILY_CSS_VAR)
})

describe('the worker wiring', () => {
  it('answers every label Monaco chooses with its own worker', () => {
    expect(workerFor('json')).toBe('json')
    for (const label of ['css', 'scss', 'less']) expect(workerFor(label)).toBe('css')
    for (const label of ['html', 'handlebars', 'razor']) expect(workerFor(label)).toBe('html')
    for (const label of ['typescript', 'javascript']) expect(workerFor(label)).toBe('ts')
  })

  it('falls back to the editor worker for anything unmapped', () => {
    // A missing worker fails the editor outright, so the default has to exist.
    expect(workerFor('editorWorkerService')).toBe('editor')
    expect(workerFor('python')).toBe('editor')
  })

  it('leaves an existing MonacoEnvironment alone', () => {
    // Configuring twice would replace a wiring another surface already relies on.
    const before = globalThis.MonacoEnvironment
    ensureMonacoWorkers()
    expect(globalThis.MonacoEnvironment).toBe(before)
  })
})

describe('monoFontFamily', () => {
  it('reads the published variable rather than a restated literal', () => {
    // Whatever the theme layer writes, the editor follows — that is the drift
    // this reader exists to stop.
    document.documentElement.style.setProperty(
      MONO_FONT_FAMILY_CSS_VAR,
      "'Something Else', monospace",
    )
    expect(monoFontFamily()).toBe("'Something Else', monospace")
  })

  it('falls back to the theme token while nothing published the variable', () => {
    // A surface mounted before the provider has written its variables still gets
    // the app's family, never a browser default.
    expect(monoFontFamily()).toBe(mono.fontFamily)
    expect(monoFontFamily()).toContain('JetBrains Mono')
  })

  it('names the variable the theme generates for that token', () => {
    expect(theme.getCssVar('mono-fontFamily')).toContain(MONO_FONT_FAMILY_CSS_VAR)
  })
})

describe('the built-in engine silencing', () => {
  it('writes all three layers off for both languages, once however often it is asked', () => {
    // Both surfaces ask, and a second write would re-fire the language service's
    // change event — which makes Monaco's built-in adapter re-validate every model.
    ensureBuiltinValidationSilenced()
    ensureBuiltinValidationSilenced()

    const written = fakeMonaco.state.builtinOptionsWrites
    expect(written.map((write) => write.language)).toEqual(['typescript', 'javascript'])
    for (const write of written) {
      expect(write.options).toEqual({
        noSyntaxValidation: true,
        noSemanticValidation: true,
        noSuggestionDiagnostics: true,
      })
    }
  })
})

describe('monacoThemeName', () => {
  it('follows the attribute the pre-paint script writes', () => {
    document.documentElement.setAttribute(THEME_ATTRIBUTE, 'light')
    expect(monacoThemeName()).toBe('vs')
    document.documentElement.setAttribute(THEME_ATTRIBUTE, 'dark')
    expect(monacoThemeName()).toBe('vs-dark')
  })

  it('re-reads the attribute, so a live editor can be re-themed', () => {
    document.documentElement.setAttribute(THEME_ATTRIBUTE, 'dark')
    const first = monacoThemeName()
    document.documentElement.setAttribute(THEME_ATTRIBUTE, 'light')
    expect(monacoThemeName()).not.toBe(first)
  })
})
