// One place to say what the workspace's read-write policy file is doing.
//
// `GET /api/workspace` reports `{state, path, error}` for it. The app bar's
// working-location field is the one surface that speaks about it, and it renders
// only the `warn` sentences, as the one line under its field — the bar has room
// for a warning, not for a caption. The sentences live here because the *tone*
// carries meaning: `failed` is a warning that the folder moved and the seed did
// not, `absent` is a plain fact, `created` is reassurance that the project's own
// config is readable and editable outside the app.
//
// This says *where* the file is and what the read made of it. Whether a path may
// be written stays the server's answer.

import { tr } from '../i18n'

export const POLICY_STATES = ['created', 'existing', 'absent', 'failed'] as const

export type PolicyState = (typeof POLICY_STATES)[number]

/** The `policy` block as the route spells it: the state may be one this file has never seen. */
export type PolicyBlock = {
  state?: string
  path?: string | null
  error?: string | null
}

/** How a caller renders the sentence: `warn` is a line to read, `plain` is context. */
export type PolicyTone = 'warn' | 'plain'

export type PolicyNote = { tone: PolicyTone; text: string }

// `tone` is what a caller renders it as: 'warn' is a line the user should read
// but not act on, 'plain' is context. A state the user has nothing to learn from
// answers `null`: `existing` is the ordinary case of a project that has had its
// file since the last switch, and naming the path of a file nobody asked about is
// noise.
export function describePolicy(policy: PolicyBlock | null | undefined): PolicyNote | null {
  if (!policy || !policy.state) return null
  switch (policy.state) {
    case 'created':
      return {
        tone: 'plain',
        text: tr('appbar.policy.created', { path: policy.path ?? '' }),
      }
    case 'existing':
      return null
    case 'absent':
      return {
        tone: 'plain',
        text: tr('appbar.policy.absent'),
      }
    case 'failed':
      // Deliberately NOT an error line: the location moved and both hubs
      // restarted, so the switch succeeded. Only the file could not be written.
      return {
        tone: 'warn',
        text: tr('appbar.policy.failed', {
          path: policy.path ?? '?',
          error: policy.error || tr('appbar.policy.unknownError'),
        }),
      }
    default:
      return null
  }
}
