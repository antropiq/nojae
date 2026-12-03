// The `monaco-editor` stand-in the Editor's jsdom suites mount against.
//
// A real Monaco cannot be mounted in jsdom (it needs a canvas and a measured
// layout), so the component's *decisions* are what a suite here can assert: which
// URI a model gets, when a model is replaced, which providers are registered against
// which scheme, what a provider answers, what the two gestures do, and what the pane
// asks of the theme. What Monaco itself renders is the e2e layer's.
//
// Every call the pane makes is recorded, so a teardown can be asserted rather than
// assumed. The semantics that matter are reproduced, not stubbed away:
//
//   * `setModelMarkers` **replaces** the owner's whole set on that model, and the set
//     belongs to the model, so a disposed model takes its marks with it;
//   * `setModel` fires `onDidChangeModel`, which is the moment the pane withdraws its
//     Ctrl-hover underline;
//   * `saveViewState`/`restoreViewState` move the caret and the scroll offset, which is
//     the pair the per-tab memory is built on;
//   * `createDiffEditor` builds **two inner code editors** and takes its model pair
//     through `setModel`, which is the shape the diff surface depends on (and the
//     reason the pair is never handed to it as a construction option).

export interface FakeModel {
  value: string
  language: string
  uri: { toString: () => string }
  disposed: boolean
  markers: Record<string, unknown[]>
  options?: { tabSize?: number; indentSize?: number; insertSpaces?: boolean }
  getValue: () => string
  getLanguageId: () => string
  getOptions: () => { tabSize?: number; indentSize?: number; insertSpaces?: boolean }
  getEOL: () => string
  setValue: (next: string) => void
  getLineCount: () => number
  getLineMaxColumn: (line: number) => number
  getWordAtPosition: (position: { lineNumber: number; column: number }) => {
    word: string
    startColumn: number
    endColumn: number
  } | null
  isDisposed: () => boolean
  dispose: () => void
  onDidChangeContent: (listener: (event: { isEolChange?: boolean }) => void) => {
    dispose: () => void
  }
  onDidChangeOptions: (listener: () => void) => { dispose: () => void }
  onDidChangeLanguage: (listener: () => void) => { dispose: () => void }
  contentListeners: ((event: { isEolChange?: boolean }) => void)[]
}

export interface FakeEditor {
  host: unknown
  options: Record<string, unknown>
  model: FakeModel | null
  position: { lineNumber: number; column: number }
  revealed: number[]
  disposed: boolean
  scrollTop: number
  setModel: (next: FakeModel) => void
  getModel: () => FakeModel | null
  getPosition: () => { lineNumber: number; column: number }
  setPosition: (position: { lineNumber: number; column: number }) => void
  revealLineInCenter: (line: number) => void
  updateOptions: (next: Record<string, unknown>) => void
  focus: () => void
  addCommand: (keybinding: number, handler: () => void) => void
  saveViewState: () => unknown
  restoreViewState: (saved: unknown) => void
  createDecorationsCollection: () => FakeCollection
  onMouseMove: (
    listener: (event: { event: { ctrlKey: boolean; metaKey: boolean } }) => void,
  ) => void
  onDidChangeModelContent: (listener: () => void) => void
  onDidScrollChange: (listener: () => void) => void
  onDidChangeModel: (listener: () => void) => void
  onDidChangeCursorPosition: (
    listener: (event: { position: { lineNumber: number; column: number } }) => void,
  ) => void
  dispose: () => void
}

export interface FakeCollection {
  decorations: { range: Record<string, number>; options: Record<string, unknown> }[]
  length: number
  set: (list: { range: Record<string, number>; options: Record<string, unknown> }[]) => void
  clear: () => void
}

/** Monaco's own diff surface: the two editors it builds inside itself, the model pair
 * attached with `setModel`, and the options it forwards into each of them. */
export interface FakeDiffEditor {
  host: unknown
  options: Record<string, unknown>
  models: { original: FakeModel | null; modified: FakeModel | null }
  inner: FakeEditor[]
  disposed: boolean
  setModel: (pair: { original: FakeModel; modified: FakeModel }) => void
  getModel: () => { original: FakeModel | null; modified: FakeModel | null }
  getOriginalEditor: () => FakeEditor
  getModifiedEditor: () => FakeEditor
  updateOptions: (next: Record<string, unknown>) => void
  dispose: () => void
}

export interface FakeState {
  models: FakeModel[]
  editors: FakeEditor[]
  /** The diff surfaces, each holding the two editors Monaco builds inside it. */
  diffEditors: FakeDiffEditor[]
  providers: {
    definition: {
      selector: unknown
      provider: { provideDefinition: (...args: never[]) => unknown }
    }[]
    hover: { selector: unknown; provider: { provideHover: (...args: never[]) => unknown } }[]
    references: {
      selector: unknown
      provider: { provideReferences: (...args: never[]) => unknown }
    }[]
  }
  openers: { openCodeEditor: (...args: never[]) => unknown }[]
  commands: { keybinding: number; handler: () => void }[]
  disposed: unknown[]
  disposables: { disposed: boolean }[]
  markerCalls: { model: FakeModel; owner: string; markers: unknown[] }[]
  markerListeners: ((uris: { toString: () => string }[]) => void)[]
  builtinDiagnosticsOptions: Record<string, Record<string, unknown>>
  builtinOptionsWrites: { language: string; options: unknown }[]
  decorationCollections: FakeCollection[]
  mouseMoveListeners: ((event: { event: { ctrlKey: boolean; metaKey: boolean } }) => void)[]
  contentListeners: (() => void)[]
  scrollListeners: (() => void)[]
  modelChangeListeners: (() => void)[]
  cursorListeners: ((event: { position: { lineNumber: number; column: number } }) => void)[]
  optionListeners: (() => void)[]
  languageListeners: (() => void)[]
  viewStateSaves: { model: FakeModel | null; position: unknown; scrollTop: number }[]
  viewStateRestores: { model: FakeModel | null; saved: unknown }[]
  registeredLanguages: { id: string; aliases: string[] }[]
  languageConfigurations: { id: string; configuration: unknown }[]
  monarchProviders: { id: string; language: unknown }[]
  themes: string[]
  definedThemes: {
    name: string
    data: {
      base: string
      colors: Record<string, string>
      rules: { token: string; foreground: string }[]
    }
  }[]
}

export function createFakeMonaco() {
  const state: FakeState = {
    models: [],
    editors: [],
    diffEditors: [],
    providers: { definition: [], hover: [], references: [] },
    openers: [],
    commands: [],
    disposed: [],
    disposables: [],
    markerCalls: [],
    markerListeners: [],
    builtinDiagnosticsOptions: {
      typescript: { noSyntaxValidation: false, noSemanticValidation: false },
      javascript: { noSyntaxValidation: false, noSemanticValidation: false },
    },
    builtinOptionsWrites: [],
    decorationCollections: [],
    mouseMoveListeners: [],
    contentListeners: [],
    scrollListeners: [],
    modelChangeListeners: [],
    cursorListeners: [],
    optionListeners: [],
    languageListeners: [],
    viewStateSaves: [],
    viewStateRestores: [],
    registeredLanguages: [],
    languageConfigurations: [],
    monarchProviders: [],
    themes: [],
    definedThemes: [],
  }

  function disposable() {
    const handle = {
      disposed: false,
      dispose() {
        handle.disposed = true
      },
    }
    state.disposables.push(handle)
    return handle
  }

  function makeModel(value: string, language: string, uri?: { toString: () => string }): FakeModel {
    const model: FakeModel = {
      value,
      language,
      uri: uri ?? { toString: () => `inmemory://model/${state.models.length}` },
      disposed: false,
      markers: {},
      contentListeners: [],
      onDidChangeContent(listener) {
        model.contentListeners.push(listener)
        return { dispose() {} }
      },
      getValue: () => model.value,
      getLanguageId: () => model.language,
      getOptions: () => model.options ?? { tabSize: 4, indentSize: 4, insertSpaces: true },
      getEOL: () => (model.value.includes('\r\n') ? '\r\n' : '\n'),
      onDidChangeOptions(listener) {
        state.optionListeners.push(listener)
        return { dispose() {} }
      },
      onDidChangeLanguage(listener) {
        state.languageListeners.push(listener)
        return { dispose() {} }
      },
      setValue(next) {
        model.value = next
      },
      getLineCount: () => model.value.split('\n').length,
      // The real model's longest column on a line, which is what `clampReveal` caps a
      // reveal's column to.
      getLineMaxColumn: (line) => (model.value.split('\n')[line - 1] ?? '').length + 1,
      // The word under a position, in Monaco's own shape: the identifier around the
      // given column, which is what the pane paints its Ctrl-hover underline over.
      getWordAtPosition(position) {
        const line = model.value.split('\n')[position.lineNumber - 1] ?? ''
        const index = position.column - 1
        const isWordChar = (ch: string | undefined) => ch !== undefined && /[A-Za-z0-9_$]/.test(ch)
        if (!isWordChar(line[index])) return null
        let start = index
        while (start > 0 && isWordChar(line[start - 1])) start -= 1
        let end = index
        while (end < line.length && isWordChar(line[end])) end += 1
        return { word: line.slice(start, end), startColumn: start + 1, endColumn: end + 1 }
      },
      isDisposed: () => model.disposed,
      dispose() {
        model.disposed = true
        state.disposed.push(model)
      },
    }
    state.models.push(model)
    return model
  }

  function makeEditor(host: unknown, options: Record<string, unknown>): FakeEditor {
    const editor = {
      host,
      options,
      model: (options.model as FakeModel) ?? null,
      position: { lineNumber: 1, column: 1 },
      revealed: [] as number[],
      disposed: false,
      // The scroll offset, which only `saveViewState`/`restoreViewState` move in this
      // fake: a test sets it to stand for "the user scrolled to line 200".
      scrollTop: 0,
      listenerHandles: [] as { disposed: boolean }[],
      saveViewState() {
        state.viewStateSaves.push({
          model: editor.model,
          position: { ...editor.position },
          scrollTop: editor.scrollTop,
        })
        return {
          cursorState: { ...editor.position },
          viewState: { scrollTop: editor.scrollTop },
        }
      },
      restoreViewState(saved: unknown) {
        state.viewStateRestores.push({ model: editor.model, saved })
        const place = saved as {
          cursorState?: { lineNumber: number; column: number }
          viewState?: { scrollTop: number }
        } | null
        if (!place) return
        if (place.viewState) editor.scrollTop = place.viewState.scrollTop
        if (place.cursorState) editor.position = { ...place.cursorState }
      },
      track(handlers: unknown[], listener: unknown) {
        handlers.push(listener)
        const handle = {
          disposed: false,
          dispose() {
            handle.disposed = true
          },
        }
        editor.listenerHandles.push(handle)
        return handle
      },
      addCommand(keybinding: number, handler: () => void) {
        state.commands.push({ keybinding, handler })
      },
      // Monaco fires `onDidChangeModel` on a model swap, which is the moment the pane
      // withdraws the link — so the fake does too, rather than letting the swap pass
      // silently.
      setModel(next: FakeModel) {
        editor.model = next
        for (const listener of state.modelChangeListeners) listener()
      },
      getModel: () => editor.model,
      getPosition: () => editor.position,
      setPosition(position: { lineNumber: number; column: number }) {
        editor.position = position
      },
      revealLineInCenter(line: number) {
        editor.revealed.push(line)
      },
      updateOptions(next: Record<string, unknown>) {
        editor.options = { ...editor.options, ...next }
      },
      focus() {},
      createDecorationsCollection(): FakeCollection {
        const collection: FakeCollection = {
          decorations: [],
          get length() {
            return collection.decorations.length
          },
          set(list) {
            collection.decorations = list
          },
          clear() {
            collection.decorations = []
          },
        }
        // `length` is a getter on the object, which the interface declares as a number.
        state.decorationCollections.push(collection)
        return collection
      },
      // The events the link is withdrawn on. Each handler is recorded so a test can fire
      // one. These handles belong to the **editor**, not to the pane — the pane keeps no
      // reference and Monaco disposes them with the editor it created them on — so they
      // are tracked on `editor` and not in the shared disposable list, and `dispose()`
      // below is what ends them.
      onMouseMove(listener: (event: { event: { ctrlKey: boolean; metaKey: boolean } }) => void) {
        return editor.track(state.mouseMoveListeners, listener)
      },
      onDidChangeModelContent(listener: () => void) {
        return editor.track(state.contentListeners, listener)
      },
      onDidScrollChange(listener: () => void) {
        return editor.track(state.scrollListeners, listener)
      },
      onDidChangeModel(listener: () => void) {
        return editor.track(state.modelChangeListeners, listener)
      },
      onDidChangeCursorPosition(
        listener: (event: { position: { lineNumber: number; column: number } }) => void,
      ) {
        return editor.track(state.cursorListeners, listener)
      },
      dispose() {
        editor.disposed = true
        for (const handle of editor.listenerHandles) handle.disposed = true
      },
    }
    state.editors.push(editor)
    return editor
  }

  function makeDiffEditor(host: unknown, options: Record<string, unknown>): FakeDiffEditor {
    // Monaco's own shape: the diff surface is a *pair* of code editors, each of which
    // is registered with the code editor service (so the font sweep and the theme
    // reach them), and the model pair arrives afterwards through `setModel`.
    const original = makeEditor(host, { ...options, model: null })
    const modified = makeEditor(host, { ...options, model: null })
    const editor: FakeDiffEditor = {
      host,
      options,
      models: { original: null, modified: null },
      inner: [original, modified],
      disposed: false,
      setModel(pair: { original: FakeModel; modified: FakeModel }) {
        editor.models = { original: pair.original, modified: pair.modified }
        original.setModel(pair.original)
        modified.setModel(pair.modified)
      },
      getModel: () => editor.models,
      getOriginalEditor: () => original,
      getModifiedEditor: () => modified,
      updateOptions(next: Record<string, unknown>) {
        editor.options = { ...editor.options, ...next }
        for (const inner of editor.inner) inner.updateOptions(next)
      },
      dispose() {
        editor.disposed = true
        for (const inner of editor.inner) inner.dispose()
      },
    }
    state.diffEditors.push(editor)
    return editor
  }

  function reset() {
    state.models.length = 0
    state.editors.length = 0
    state.diffEditors.length = 0
    state.providers.definition.length = 0
    state.providers.hover.length = 0
    state.providers.references.length = 0
    state.openers.length = 0
    state.commands.length = 0
    state.disposed.length = 0
    state.disposables.length = 0
    state.markerCalls.length = 0
    state.markerListeners.length = 0
    state.builtinOptionsWrites.length = 0
    state.decorationCollections.length = 0
    state.mouseMoveListeners.length = 0
    state.contentListeners.length = 0
    state.scrollListeners.length = 0
    state.modelChangeListeners.length = 0
    state.cursorListeners.length = 0
    state.optionListeners.length = 0
    state.languageListeners.length = 0
    state.viewStateSaves.length = 0
    state.viewStateRestores.length = 0
    state.registeredLanguages.length = 0
    state.languageConfigurations.length = 0
    state.monarchProviders.length = 0
    state.themes.length = 0
    state.definedThemes.length = 0
    state.builtinDiagnosticsOptions.typescript = {
      noSyntaxValidation: false,
      noSemanticValidation: false,
    }
    state.builtinDiagnosticsOptions.javascript = {
      noSyntaxValidation: false,
      noSemanticValidation: false,
    }
  }

  /** The module object `vi.mock('monaco-editor')` answers with. */
  function module(): Record<string, unknown> {
    return {
      KeyMod: { CtrlCmd: 2048, Shift: 1024, Alt: 512 },
      KeyCode: { KeyP: 41, F12: 70 },
      Range: class Range {
        startLineNumber: number
        startColumn: number
        endLineNumber: number
        endColumn: number
        constructor(a: number, b: number, c: number, d: number) {
          this.startLineNumber = a
          this.startColumn = b
          this.endLineNumber = c
          this.endColumn = d
        }
      },
      Uri: { parse: (value: string) => ({ toString: () => value }) },
      editor: {
        createModel: (value: string, language: string, uri?: { toString: () => string }) =>
          makeModel(value, language, uri),
        create: (host: unknown, options: Record<string, unknown>) => makeEditor(host, options),
        createDiffEditor: (host: unknown, options: Record<string, unknown>) =>
          makeDiffEditor(host, options),
        getEditors: () => state.editors,
        getDiffEditors: () => state.diffEditors,
        getModels: () => state.models,
        registerEditorOpener: (opener: { openCodeEditor: (...args: never[]) => unknown }) => {
          state.openers.push(opener)
          return disposable()
        },
        setModelLanguage: (model: FakeModel, language: string) => {
          model.language = language
        },
        setTheme: (name: string) => {
          state.themes.push(name)
        },
        defineTheme: (
          name: string,
          data: {
            base: string
            colors: Record<string, string>
            rules: { token: string; foreground: string }[]
          },
        ) => {
          state.definedThemes.push({ name, data })
        },
        // Monaco's own semantics, reproduced so the pane's decisions can be asserted: the
        // set handed over *becomes* the model's whole marker set for that owner (that is
        // what makes an empty set clear the buffer), and it belongs to the model, so a
        // disposed model takes its marks with it.
        setModelMarkers: (model: FakeModel, owner: string, markers: unknown[]) => {
          state.markerCalls.push({ model, owner, markers })
          model.markers = { ...model.markers, [owner]: markers }
        },
        // The read half, so the suppression can decide whether it has anything to drop —
        // Monaco's own rule is that an empty set for an owner is a removal.
        getModelMarkers: ({
          owner,
          resource,
        }: {
          owner: string
          resource: { toString: () => string }
        }) => {
          const model = state.models.find(
            (candidate) => candidate.uri?.toString?.() === resource?.toString?.(),
          )
          return model?.markers?.[owner] ?? []
        },
        onDidChangeMarkers: (listener: (uris: { toString: () => string }[]) => void) => {
          state.markerListeners.push(listener)
          return disposable()
        },
      },
      // The built-in engine's own defaults: the options the suppression restores by
      // re-setting them, and the channel it publishes under. Recorded so the per-buffer
      // silencing can be asserted without a TypeScript worker.
      typescript: {
        typescriptDefaults: {
          getDiagnosticsOptions: () => state.builtinDiagnosticsOptions.typescript,
          setDiagnosticsOptions: (options: unknown) => {
            state.builtinOptionsWrites.push({ language: 'typescript', options })
          },
        },
        javascriptDefaults: {
          getDiagnosticsOptions: () => state.builtinDiagnosticsOptions.javascript,
          setDiagnosticsOptions: (options: unknown) => {
            state.builtinOptionsWrites.push({ language: 'javascript', options })
          },
        },
      },
      languages: {
        registerDefinitionProvider: (selector: unknown, provider: never) => {
          state.providers.definition.push({
            selector,
            provider: provider as { provideDefinition: (...args: never[]) => unknown },
          })
          return disposable()
        },
        registerHoverProvider: (selector: unknown, provider: never) => {
          state.providers.hover.push({
            selector,
            provider: provider as { provideHover: (...args: never[]) => unknown },
          })
          return disposable()
        },
        registerReferenceProvider: (selector: unknown, provider: never) => {
          state.providers.references.push({
            selector,
            provider: provider as { provideReferences: (...args: never[]) => unknown },
          })
          return disposable()
        },
        // The registry the bar's file-kind label reads its display name from. Two entries
        // are enough to tell "found an alias" from "fell back to the id": `python` has one,
        // `plaintext` is the id an unknown extension gets.
        getLanguages: () => [
          { id: 'python', aliases: ['Python', 'py'] },
          { id: 'plaintext', aliases: ['Plain Text', 'text'] },
          ...state.registeredLanguages,
        ],
        // The app registers its own grammar (`monaco-toml.ts`), so the three calls
        // that registration makes are recorded rather than stubbed away: what a
        // suite can assert is that the grammar was installed *before* a model
        // asked for it.
        register: (language: { id: string; aliases?: string[] }) => {
          state.registeredLanguages.push({
            id: language.id,
            aliases: language.aliases ?? [],
          })
          return disposable()
        },
        setLanguageConfiguration: (id: string, configuration: unknown) => {
          state.languageConfigurations.push({ id, configuration })
          return disposable()
        },
        setMonarchTokensProvider: (id: string, language: unknown) => {
          state.monarchProviders.push({ id, language })
          return disposable()
        },
      },
    }
  }

  return { state, module, reset }
}

/** One fake per test file: `vi.mock`'s factory runs before the file's imports, so the
 * instance is created here and read back by the suite through the same module. */
export const fakeMonaco = createFakeMonaco()
