import { beforeEach, describe, expect, it, vi } from 'vitest'

import { useEditorStore } from '../src/store/editor'
import { useWorkspaceStore } from '../src/store/workspace'
import { isServedImagePath } from '../src/shared/api/fs'
import { imageKeyFor } from '../src/shared/domain/editor-buffers'

// The image tab: an image opened from the tree is a view tab like a preview — its
// own `image:` key, its bytes on the server's byte route (`GET /api/fs/raw`) —
// never a text buffer. The text read behind a `.png` answers only `binary`, so
// the click that opens a path routes served extensions to the image tab and
// leaves every other open gesture (tree, quick-open, definition jump, WorkBench
// handoff) unchanged. What lives here is the routing rule, the focus-not-stack
// rule and the tab lifecycle; the pane's own rendering is e2e's, since mounting
// EditorArea in jsdom would mean mounting Monaco.

const ROOT = '/w/img'

const store = () => useEditorStore.getState()

function jsonResponse(body: unknown, ok = true, status = 200): Response {
  return { ok, status, json: async () => body } as Response
}

function textBody(path: string, text = 'one\n') {
  return {
    path,
    text,
    mtime: 1000,
    size: text.length,
    binary: false,
    truncated: false,
    encoding: 'utf-8',
    language: 'python',
  }
}

function reset() {
  useWorkspaceStore.setState({ workspace: ROOT, booted: true })
  useEditorStore.setState({
    open: [],
    active: null,
    loading: false,
    message: null,
    probeError: null,
    closePrompt: null,
    deletePrompt: null,
    conflict: null,
    conflictDismissedAt: 0,
    viewStates: {},
  })
}

function callsTo(needle: string): unknown[][] {
  const mock = globalThis.fetch as unknown as { mock?: { calls: unknown[][] } }
  return (mock.mock?.calls ?? []).filter(([url]) => String(url).includes(needle))
}

describe('which paths are served images', () => {
  it('answers on the served extensions, whatever their case', () => {
    expect(isServedImagePath('shots/pic.PNG')).toBe(true)
    expect(isServedImagePath('a/b/c.webp')).toBe(true)
  })

  it('is not fooled by a dotfile, a folder-shaped name or no extension', () => {
    expect(isServedImagePath('.png')).toBe(false)
    expect(isServedImagePath('dir.png/inner')).toBe(false)
    expect(isServedImagePath('notes.txt')).toBe(false)
    expect(isServedImagePath('archive')).toBe(false)
    expect(isServedImagePath('')).toBe(false)
    expect(isServedImagePath(null)).toBe(false)
  })
})

describe('an image opened from the tree', () => {
  beforeEach(() => {
    reset()
    vi.restoreAllMocks()
  })

  it('opens an image as its own tab, keyed apart from a text buffer', async () => {
    vi.spyOn(globalThis, 'fetch').mockImplementation(() =>
      Promise.resolve(jsonResponse(textBody('src/a.py'))),
    )
    await store().openFile('src/a.py')

    const record = await store().openFile('shots/pic.png')

    expect(record?.kind).toBe('image')
    expect(record?.key).toBe(imageKeyFor('shots/pic.png'))
    expect(record?.name).toBe('pic.png')
    expect(store().active).toBe('image:shots/pic.png')
    // The image made no request of its own: the bytes are the byte route's job,
    // and the only fetch is the text read that opened the file beside it.
    expect(callsTo('/api/fs/file?path=shots%2Fpic.png')).toHaveLength(0)
    expect(callsTo('/api/fs/')).toHaveLength(1)
    // Two tabs about one workspace, side by side.
    expect(store().open.map((item) => item.key)).toEqual(['src/a.py', 'image:shots/pic.png'])
  })

  it('points the tab at the byte route, carrying the workspace', async () => {
    vi.spyOn(globalThis, 'fetch').mockImplementation(() => Promise.resolve(jsonResponse({})))
    const record = await store().openImage('shots/pic.png')

    // The byte route, workspace-scoped, and tokenised: the token is the
    // cache-buster, so an open tab's URL never repeats.
    expect(record?.url).toMatch(
      new RegExp(
        `^/api/fs/raw\\?path=shots%2Fpic\\.png&workspace=${encodeURIComponent(ROOT)}&v=\\d+$`,
      ),
    )
  })

  it('focuses an already-open image instead of stacking a second tab', async () => {
    vi.spyOn(globalThis, 'fetch').mockImplementation(() => Promise.resolve(jsonResponse({})))
    await store().openImage('pic.png')
    const first = store().open[0]

    const again = await store().openImage('pic.png')

    expect(again).toBe(first)
    expect(store().open).toHaveLength(1)
    expect(store().active).toBe('image:pic.png')
  })

  it('closes on its chip and focuses its neighbour', async () => {
    vi.spyOn(globalThis, 'fetch').mockImplementation(() =>
      Promise.resolve(jsonResponse(textBody('a.py'))),
    )
    await store().openFile('a.py')
    await store().openImage('pic.png')

    store().closeTab('image:pic.png')

    expect(store().open.map((item) => item.key)).toEqual(['a.py'])
    expect(store().active).toBe('a.py')
  })

  it('closes with the tab when its folder is trashed under it', async () => {
    vi.spyOn(globalThis, 'fetch').mockImplementation((_url, init) =>
      init?.method === 'DELETE'
        ? Promise.resolve(
            jsonResponse({
              path: 'shots',
              dir: true,
              entries: 2,
              trashedTo: '.nojae/trash/x/shots',
            }),
          )
        : Promise.resolve(jsonResponse({})),
    )
    await store().openImage('shots/pic.png')

    await store().trashPath('shots')

    expect(store().open).toHaveLength(0)
    expect(store().active).toBeNull()
  })

  it('leaves with every other tab on a workspace switch', async () => {
    vi.spyOn(globalThis, 'fetch').mockImplementation(() => Promise.resolve(jsonResponse({})))
    await store().openImage('pic.png')

    store().forgetWorkspaceBuffers({ workspace: '/other' })

    expect(store().open).toHaveLength(0)
    expect(store().active).toBeNull()
  })
})
