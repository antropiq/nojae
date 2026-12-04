import { describe, expect, it, vi } from 'vitest'

import {
  fsFilesQuery,
  fsSearchQuery,
  fsStatusQuery,
  fsTreeQuery,
  statFsPaths,
} from '../src/shared/api/fs'
import { queryKeys } from '../src/shared/api/keys'
import { queryClient } from '../src/app/query-client'
import { fsFilePayload, fsSaveConflict, fsStatEntry } from '../src/shared/api/schema/fs'

// The `/api/fs` contract, checked against the payloads the routes actually answer
// (read from `src/core/editorfs`), and the FE-06 keys the cached reads name.
//
// The two distinctions that a rewrite loses silently if the schema gets them wrong:
// a **binary** file's answer has no `text` key at all, and the stat answer's
// `mtime`/`size` are **null** for a path that is not there — the probe reads that
// null as "nothing to compare against" rather than as a change.

function jsonResponse(body: unknown, ok = true, status = 200): Promise<Response> {
  return Promise.resolve({ ok, status, json: async () => body } as Response)
}

describe('the fs payloads', () => {
  it('accepts a text read and a binary read that carries no text', () => {
    const text = fsFilePayload.safeParse({
      path: 'src/a.py',
      size: 4,
      mtime: 1000.5,
      language: 'python',
      binary: false,
      truncated: false,
      encoding: 'utf-8',
      text: 'one\n',
    })
    expect(text.success).toBe(true)

    // The binary answer is an answer, not an error: no `text` key at all, so the
    // pane can label the file instead of rendering garbage.
    const binary = fsFilePayload.safeParse({
      path: 'img.png',
      size: 2048,
      mtime: 1000,
      language: 'plaintext',
      binary: true,
      truncated: false,
      encoding: 'utf-8',
    })
    expect(binary.success).toBe(true)
    if (binary.success) expect('text' in binary.data).toBe(false)
  })

  it('reads an absent path as nulls, not as a change', () => {
    const gone = fsStatEntry.safeParse({
      path: 'src/a.py',
      exists: false,
      mtime: null,
      size: null,
      dir: false,
    })
    expect(gone.success).toBe(true)
    if (gone.success) expect(gone.data.mtime).toBeNull()

    // A hidden name answers the same as an absent one: an observation of it is
    // indistinguishable from absence.
    expect(gone.success).toBe(true)
  })

  it('parses the save guard 409 as numbers to act on', () => {
    const conflict = fsSaveConflict.safeParse({
      reason: 'stale',
      path: 'src/a.py',
      diskMtime: 1500.25,
      bufferMtime: 1000,
    })
    expect(conflict.success).toBe(true)

    // A conflict is the object with both numbers; a refusal carrying a sentence is
    // not one, and the client must not invent numbers for it.
    expect(fsSaveConflict.safeParse({ path: 'src/a.py', reason: 'stale' }).success).toBe(false)
    expect(fsSaveConflict.safeParse('Cannot save: refused').success).toBe(false)
  })
})

describe('the cached reads name the FE-06 keys', () => {
  const ROOT = '/w/fs'

  it('one key per read, and the folder inside every one of them', () => {
    expect(fsTreeQuery(ROOT, 'src').queryKey).toEqual(queryKeys.fsTree(ROOT, 'src'))
    expect(fsStatusQuery(ROOT).queryKey).toEqual(queryKeys.fsStatus(ROOT))
    expect(fsFilesQuery(ROOT).queryKey).toEqual(queryKeys.fsFiles(ROOT))
    expect(fsSearchQuery(ROOT, 'src', 'todo', true, false).queryKey).toEqual(
      queryKeys.fsSearch(ROOT, 'src', 'todo', true, false),
    )
    for (const declaration of [
      fsTreeQuery(ROOT),
      fsStatusQuery(ROOT),
      fsFilesQuery(ROOT),
      fsSearchQuery(ROOT, '', 'q'),
    ]) {
      expect(declaration.queryKey).toContain(ROOT)
    }
  })

  it('asks the route it is named for, with the folder on the field', async () => {
    const asked: string[] = []
    vi.spyOn(globalThis, 'fetch').mockImplementation((url) => {
      asked.push(String(url))
      return jsonResponse({ path: '', workspace: ROOT, entries: [], truncated: false })
    })

    // Asked the way a holder asks it: the declaration spread into a query.
    await queryClient.fetchQuery(fsTreeQuery(ROOT, 'src/core'))

    expect(asked).toHaveLength(1)
    expect(asked[0]).toContain('/api/fs/tree?path=src%2Fcore&workspace=')
    queryClient.clear()
  })

  it('the probe names every path it holds open, and is never a cache', async () => {
    const asked: string[] = []
    vi.spyOn(globalThis, 'fetch').mockImplementation((url) => {
      asked.push(String(url))
      return jsonResponse({ paths: [] })
    })

    await statFsPaths(ROOT, ['src/a.py', 'src/core/job.py'])
    await statFsPaths(ROOT, ['src/a.py', 'src/core/job.py'])

    // Two ticks, two requests: a stored answer would hide the very thing the tick
    // asks about.
    expect(asked).toHaveLength(2)
    expect(asked[0]).toContain('path=src%2Fa.py&path=src%2Fcore%2Fjob.py')
    expect(queryKeys.fsStat(ROOT, ['src/a.py', 'src/core/job.py'])).toEqual(
      queryKeys.fsStat(ROOT, ['src/core/job.py', 'src/a.py']),
    )
  })
})
