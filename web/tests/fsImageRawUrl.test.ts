import { describe, expect, it } from 'vitest'

import { fsImageRawUrl } from '../src/shared/api/fs'

const ROOT = '/workspace/tab'

/** The `path` the URL asks for, decoded back to a workspace-relative string. */
function requestedPath(url: string | null): string | null {
  if (url === null) return null
  const query = url.slice(url.indexOf('?') + 1)
  const path = new URLSearchParams(query).get('path')
  return path
}

describe('fsImageRawUrl — relative references', () => {
  it('anchors a bare reference on the previewed file\'s folder', () => {
    const url = fsImageRawUrl(ROOT, 'docs/guide.md', 'diagram.png')
    expect(requestedPath(url)).toBe('docs/diagram.png')
    expect(url).toContain('/api/fs/raw?path=')
  })

  it('anchors a reference of a root-level file at the workspace root', () => {
    expect(requestedPath(fsImageRawUrl(ROOT, 'readme.md', 'imgs/plan.png'))).toBe(
      'imgs/plan.png',
    )
  })

  it('folds a `./` prefix', () => {
    expect(requestedPath(fsImageRawUrl(ROOT, 'docs/guide.md', './imgs/plan.png'))).toBe(
      'docs/imgs/plan.png',
    )
  })

  it('folds a `..` that stays inside the folder tree', () => {
    expect(requestedPath(fsImageRawUrl(ROOT, 'a/b/c/page.md', '../shared/x.png'))).toBe(
      'a/b/shared/x.png',
    )
    expect(requestedPath(fsImageRawUrl(ROOT, 'a/b/page.md', '../c/img.svg'))).toBe('a/c/img.svg')
  })

  it('carries the workspace field once, through the usual spelling', () => {
    const url = fsImageRawUrl(ROOT, 'docs/guide.md', 'diagram.png')
    expect(new URLSearchParams(url!.slice(url!.indexOf('?') + 1)).get('workspace')).toBe(ROOT)
  })
})

describe('fsImageRawUrl — references left as-is', () => {
  it('never resolves an absolute reference', () => {
    expect(fsImageRawUrl(ROOT, 'docs/guide.md', '/imgs/plan.png')).toBeNull()
  })

  it('never resolves a scheme-bearing reference', () => {
    expect(fsImageRawUrl(ROOT, 'docs/guide.md', 'https://x.example/a.png')).toBeNull()
    expect(fsImageRawUrl(ROOT, 'docs/guide.md', 'http://x.example/a.png')).toBeNull()
    expect(fsImageRawUrl(ROOT, 'docs/guide.md', 'data:image/png;base64,AA==')).toBeNull()
    expect(fsImageRawUrl(ROOT, 'docs/guide.md', 'C:\\imgs\\plan.png')).toBeNull()
  })

  it('never builds a request a `..` past the workspace root cannot answer', () => {
    expect(fsImageRawUrl(ROOT, 'readme.md', '../secret.png')).toBeNull()
    expect(fsImageRawUrl(ROOT, 'a/page.md', '../../secret.png')).toBeNull()
  })

  it('never builds a request for a non-image extension', () => {
    expect(fsImageRawUrl(ROOT, 'docs/guide.md', 'notes.md')).toBeNull()
    expect(fsImageRawUrl(ROOT, 'docs/guide.md', 'drawing')).toBeNull()
    expect(fsImageRawUrl(ROOT, 'docs/guide.md', 'plan.pdf')).toBeNull()
    expect(fsImageRawUrl(ROOT, 'docs/guide.md', '')).toBeNull()
  })

  it('matches the extension case-insensitively', () => {
    expect(requestedPath(fsImageRawUrl(ROOT, 'docs/guide.md', 'A.PNG'))).toBe('docs/A.PNG')
    expect(requestedPath(fsImageRawUrl(ROOT, 'docs/guide.md', 'b.JPEG'))).toBe('docs/b.JPEG')
    expect(requestedPath(fsImageRawUrl(ROOT, 'docs/guide.md', 'c.Svg'))).toBe('docs/c.Svg')
  })
})
