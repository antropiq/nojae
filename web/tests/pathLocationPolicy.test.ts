import { describe, expect, it } from 'vitest'

import {
  POLICY_STATES,
  describePolicy,
  type PolicyBlock,
} from '../src/shared/domain/path-location-policy'
import { tr } from '../src/shared/i18n'

// ---------------------------------------------------------------------------
// What the working-location payload's `policy` block becomes on screen.
//
// The rule this pins is the *tone*, not the wording: a move that could not leave
// a file behind **succeeded**, so it must not be reported as the session's error
// (the bar renders that as a refusal, and the folder really did move). It goes to
// a separate note. And `GET /api/workspace` never seeds — the read reports
// `absent` without writing into a browsed project — so the client has to carry
// that state rather than invent one.
//
// The surface that renders this is the app bar's working-location field, which is
// what the switch is made from; the settings dialog has no part in it. The cases
// that used to mount that field — the one line it shows, the Set button being
// inert during a reply or a lot, the status pill — travel with the field itself.
// ---------------------------------------------------------------------------

const policyPath = '/srv/proj/.nojae/read-write-policy.json'

/** The one line the bar shows for a block: its text when its tone is a warning. */
function warnLine(block: PolicyBlock | null): string | null {
  const described = describePolicy(block)
  return described && described.tone === 'warn' ? described.text : null
}

describe('describePolicy — the tone of each state', () => {
  it('names the four states the route can answer with', () => {
    expect(POLICY_STATES).toEqual(['created', 'existing', 'absent', 'failed'])
  })

  it('says nothing alarming when the policy file was created', () => {
    const described = describePolicy({ state: 'created', path: policyPath, error: null })
    expect(described?.tone).toBe('plain')
    expect(described?.text).toContain(policyPath)
    expect(described?.text).toBe(
      tr('appbar.policy.created', { path: policyPath }),
    )
    // The bar has room for a warning, not for a caption: a plain line is not one.
    expect(warnLine({ state: 'created', path: policyPath, error: null })).toBeNull()
  })

  it('reports a failed seed as a warning, never as a failed move', () => {
    const described = describePolicy({
      state: 'failed',
      path: policyPath,
      error: 'Read-only file system',
    })
    expect(described?.tone).toBe('warn')
    expect(described?.text).toBe(
      tr('appbar.policy.failed', { path: policyPath, error: 'Read-only file system' }),
    )
  })

  it('words an absent file as a plain fact', () => {
    const described = describePolicy({ state: 'absent', path: policyPath, error: null })
    expect(described?.tone).toBe('plain')
    // `absent` is not an error and not a note — the bar leaves it out of its line.
    expect(warnLine({ state: 'absent', path: policyPath, error: null })).toBeNull()
  })

  it('stays silent for the ordinary case', () => {
    expect(describePolicy({ state: 'existing', path: policyPath, error: null })).toBeNull()
  })

  it('stays silent for a state it does not know', () => {
    expect(describePolicy({ state: 'relocated', path: policyPath, error: null })).toBeNull()
  })
})

describe('describePolicy — a block that is not there', () => {
  it('survives a payload with no policy block at all', () => {
    expect(describePolicy(null)).toBeNull()
    expect(describePolicy(undefined)).toBeNull()
    expect(warnLine(null)).toBeNull()
  })

  it('declines a block whose state never arrived', () => {
    expect(describePolicy({ path: policyPath, error: null })).toBeNull()
    expect(describePolicy({ state: '', path: policyPath, error: null })).toBeNull()
  })

  it('still warns when the failed block carries no path and no error', () => {
    const described = describePolicy({ state: 'failed' })
    expect(described?.tone).toBe('warn')
    expect(described?.text).toBe(
      tr('appbar.policy.failed', { path: '?', error: tr('appbar.policy.unknownError') }),
    )
  })
})

describe('the bar shows one line, and only the warn one', () => {
  it('a seed that did not land is the warn line', () => {
    // The point is that the one surface holding the field is also the one that
    // answers the move, and that a seed which did not land is the warn line —
    // the red one belongs to a refusal alone.
    const block: PolicyBlock = {
      state: 'failed',
      path: policyPath,
      error: 'Read-only file system',
    }
    expect(warnLine(block)).toContain('Read-only file system')
  })

  it('a switch that had nothing to say leaves the line out', () => {
    expect(warnLine({ state: 'existing', path: policyPath, error: null })).toBeNull()
  })

  it('the next attempt clears a stale note', () => {
    // The store keeps only a warn line, so a read that answered `created` — or
    // `existing`, or nothing at all — leaves it with nothing to overwrite.
    expect(warnLine({ state: 'failed', path: '/x', error: 'nope' })).not.toBeNull()
    expect(warnLine({ state: 'created', path: '/x', error: null })).toBeNull()
    expect(warnLine({ state: 'existing', path: '/x', error: null })).toBeNull()
  })
})
