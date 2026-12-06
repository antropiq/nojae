// The e2e move gesture's one piece of arithmetic: which folder names the
// dialog's walk still has to press, and when it must go up first. The specs
// depend on it to reach a folder by its segments, so both separator
// spellings and both directions are pinned.

import { describe, expect, it } from 'vitest'

import { fold, nameOf, segmentsBelow } from '../e2e/support/browse-folder'

describe('the walk’s remaining folder names', () => {
  it('names the segments below the folder it stands on', () => {
    expect(segmentsBelow('/srv/app', '/srv/app/current/src')).toEqual(['current', 'src'])
    expect(segmentsBelow('/srv/app/current', '/srv/app/current/src')).toEqual(['src'])
  })

  it('asks for nothing when the folder is not below the walk', () => {
    // On it, above it, or outside its branch: chosen where it is reached.
    expect(segmentsBelow('/srv/app', '/srv/app')).toEqual([])
    expect(segmentsBelow('/srv/app/current', '/srv/app')).toEqual([])
    expect(segmentsBelow('/srv/app', '/home/user/project')).toEqual([])
  })

  it('walks a sibling as one name below their common level', () => {
    expect(segmentsBelow('/srv', '/srv/elsewhere')).toEqual(['elsewhere'])
  })

  it('folds the host’s own separators into one spelling', () => {
    expect(fold('C:\\srv\\app')).toBe('C:/srv/app')
    expect(segmentsBelow('C:\\srv\\app', 'C:\\srv\\app\\current')).toEqual(['current'])
    // One spelling on both sides is what the fold is for; a target on the
    // other drive is simply outside the walk's branch.
    expect(segmentsBelow('/srv/app', 'C:/srv/app/current')).toEqual([])
  })

  it('names a folder by the name its own level shows', () => {
    expect(nameOf('/srv/app/current')).toBe('current')
    expect(nameOf('C:\\srv\\app')).toBe('app')
  })
})
