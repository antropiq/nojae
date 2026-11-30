import { act, render, type RenderResult } from '@testing-library/react'
import { vi } from 'vitest'

import { fakeMonaco } from './monaco-fake'
import {
  MonacoEditor,
  type MonacoEditorHandle,
} from '../../src/features/editor/buffers/MonacoEditor'
import { useEditorFactsStore } from '../../src/store/editor-facts'
import { useEditorStatusStore } from '../../src/store/editor-status'
import { useEditorStore } from '../../src/store/editor'
import { useEditorLspStore } from '../../src/features/editor/lsp/gesture-slot'
import { useHubStore } from '../../src/store/hubs'
import { useWorkspaceStore } from '../../src/store/workspace'
import type { FileRecord } from '../../src/shared/domain/editor-buffers'
import { THEME_ATTRIBUTE } from '../../src/app/pre-paint'

// The mount harness the three Monaco surface suites share.
//
// A real Monaco cannot be mounted in jsdom (it needs a canvas and a measured layout —
// see `probe-monaco.test.ts`), so `monaco-editor` is replaced by a recorded fake. What
// these suites assert is the component's *decisions* — which URI a model gets, when a
// model is replaced, which providers are registered against which scheme, what a
// provider answers, what the two gestures do, what the pane asks of the theme — never
// Monaco's rendering, which is e2e's.
//
// Each suite calls `vi.mock('monaco-editor', …)` at its own top: `vi.mock` is per file,
// and a file that mounts the surface without it would be mounting the real editor.

export const fake = fakeMonaco

/** The recorded instances, named once. Reading `state.models[0]` directly would have to
 * re-assert at every use that the mount produced one, and the interesting failure — the
 * pane created no model at all — would read as a type problem instead of a broken
 * expectation. */
export function theEditor(index = 0) {
  const editor = fake.state.editors[index]
  if (!editor) throw new Error('the surface created no editor')
  return editor
}

export function theModel(index = 0) {
  const model = fake.state.models[index]
  if (!model) throw new Error('the surface created no model')
  return model
}

export function theLastModel() {
  return fake.state.models.at(-1) ?? null
}

export function jsonResponse(body: unknown): Response {
  return { ok: true, status: 200, json: async () => body } as Response
}

/** The wire envelope, as `POST /api/lsp/query` answers it. */
export function envelope({
  status = 'ok',
  server = 'pyright',
  reason = null,
  action,
  result = null,
}: {
  status?: string
  server?: string | null
  reason?: string | null
  action?: string
  result?: unknown
}) {
  return { status, server, reason, action, result }
}

export function sentBody(
  fetchMock: { mock: { calls: unknown[][] } },
  index = 0,
): Record<string, unknown> {
  const init = fetchMock.mock.calls[index]?.[1] as RequestInit | undefined
  return JSON.parse(String(init?.body))
}

// Ten lines, so a reveal into the middle of the buffer is not clamped away by
// `clampReveal` — the clamp itself is `monacoRevealClamp.test.ts`'s subject.
export const TEN_LINES = Array.from({ length: 10 }, (_, index) => `x${index} = ${index}`).join('\n')

export interface SurfaceProps {
  content: string
  language: string
  path: string
  readonly: boolean
  ariaLabel: string
  /** Declared `| undefined` rather than optional: a case that wants *no* quick-open to
   * raise has to be able to say so. */
  onQuickOpen: (() => void) | undefined
  onDefinition: (target: { path: string; lineNumber: number; column: number }) => void
  onTextChange: (text: string) => void
}

/** What the pane was told, and how often. Reset by `resetSurface()`. */
export const pane = {
  definitions: [] as { path: string; lineNumber: number; column: number }[],
  quickOpens: 0,
  textChanges: [] as string[],
}

export const surfaceRef = { current: null as MonacoEditorHandle | null }

function propsFor(overrides: Partial<SurfaceProps> = {}): SurfaceProps {
  return {
    content: TEN_LINES,
    language: 'python',
    path: 'src/app.py',
    readonly: false,
    ariaLabel: 'Contents of src/app.py',
    onQuickOpen: () => {
      pane.quickOpens += 1
    },
    onDefinition: (target) => {
      pane.definitions.push(target)
    },
    onTextChange: (text) => {
      pane.textChanges.push(text)
    },
    ...overrides,
  }
}

let current = propsFor()
let view: RenderResult | null = null

/** Let the queued microtasks run: the reveal drains on one, and so does the theme
 * observer. */
export async function settle(): Promise<void> {
  await act(async () => {
    await Promise.resolve()
    await Promise.resolve()
  })
}

export async function mountSurface(overrides: Partial<SurfaceProps> = {}): Promise<RenderResult> {
  current = propsFor(overrides)
  view = render(<MonacoEditor ref={surfaceRef} {...current} />)
  await settle()
  return view
}

/** A re-render of the *same* surface: the props move, the editor does not. That is the
 * whole shape of a tab switch, and the assertions downstream depend on the instance
 * surviving it. */
export async function swap(next: Partial<SurfaceProps>): Promise<void> {
  current = { ...current, ...next }
  view?.rerender(<MonacoEditor ref={surfaceRef} {...current} />)
  await settle()
}

/** The stores the surface reads, back to a blank slate, and the theme attribute cleared
 * so a case that does not set one starts from the same place as the app's own default. */
export function resetSurface(): void {
  fake.reset()
  useEditorStore.setState({ open: [], active: null, viewStates: {} })
  useEditorStatusStore.getState().clear()
  useEditorLspStore.getState().clear()
  useEditorFactsStore.getState().clearEditorFacts()
  useHubStore.setState({
    lsp: {
      servers: [],
      enabled: {},
      loaded: false,
      locked: false,
      restarting: false,
      error: null,
    },
  })
  useWorkspaceStore.setState({ workspace: '/work/demo' })
  pane.definitions = []
  pane.quickOpens = 0
  pane.textChanges = []
  surfaceRef.current = null
  view = null
  current = propsFor()
  document.documentElement.removeAttribute(THEME_ATTRIBUTE)
  vi.restoreAllMocks()
}

/** Ask one registered provider a question, through the fake's record of what the pane
 * registered. */
export function callProvider(
  kind: 'definition' | 'hover' | 'references',
  model: unknown,
  position: unknown,
): Promise<unknown> {
  const entry =
    kind === 'definition'
      ? fake.state.providers.definition[0]
      : kind === 'hover'
        ? fake.state.providers.hover[0]
        : fake.state.providers.references[0]
  if (!entry) throw new Error(`no ${kind} provider was registered`)
  const provider = entry.provider as unknown as Record<
    string,
    ((...args: unknown[]) => Promise<unknown>) | undefined
  >
  const method =
    kind === 'definition'
      ? provider.provideDefinition
      : kind === 'hover'
        ? provider.provideHover
        : provider.provideReferences
  if (!method) throw new Error(`the ${kind} provider answers no method`)
  return method(model, position)
}

/** The Ctrl+click opener the pane registered. */
export function theOpener() {
  const opener = fake.state.openers[0]
  if (!opener) throw new Error('no editor opener was registered')
  return opener as unknown as {
    openCodeEditor: (source: unknown, resource: unknown, position: unknown) => unknown
  }
}

/** A file record, without going through a read: these suites are about the surface's
 * decisions, and the dirty flag is the only field it reads. */
export function fileRecord(path: string, text: string, dirty: boolean): FileRecord {
  return {
    kind: 'file',
    key: path,
    path,
    name: path.slice(path.lastIndexOf('/') + 1),
    text,
    baseline: dirty ? '' : text,
    dirty,
    mtime: 1000,
    language: 'python',
    size: text.length,
    binary: false,
    truncated: false,
    truncatedAt: null,
    encoding: 'utf-8',
    stale: false,
    deleted: false,
    conflict: null,
    conflictAt: 0,
    conflictDetail: null,
    saving: false,
    reloadedAt: 0,
    savedAt: 0,
    editedAt: 0,
  }
}

/** The status field's answer for a path, asked the way the bar asks it. */
export async function claim(path: string): Promise<void> {
  await useEditorStatusStore.getState().ask(path)
  await settle()
}

/** The built-in engine publishing for a model: what Monaco's TypeScript worker does
 * under the model's language id as the owner. */
export function publishBuiltin(
  model: ReturnType<typeof theModel>,
  owner = 'typescript',
  message = 'builtin complaint',
) {
  const marker = {
    startLineNumber: 1,
    startColumn: 1,
    endLineNumber: 1,
    endColumn: 4,
    severity: 8,
    message,
  }
  model.markers[owner] = [marker]
  for (const listener of fake.state.markerListeners) listener([model.uri])
  return marker
}
