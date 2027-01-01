// What one row of the session's file list means: the file buffer, the diff tab, or
// nothing. Pure, and the one place this rule lives — a new git kind extends this,
// not a click handler.
//
// It reads only the entry's `kind` and its `comparable` flag: never the app's busy
// state (that is the row's disabled presentation) and never the file's content —
// the list is a snapshot and holds no content verdict of its own.

import { i18n } from '../../../shared/i18n'
import type { FsStatusEntry } from '../../../shared/api/schema/fs'

/** What clicking an openable row does: show the file, or show it beside its last
 * committed version. */
export type SessionFileDestination = 'file' | 'diff'

/** One entry plus the group it arrived in. A group *is* the row's bullet: green for
 * a new file, amber for one that no longer matches the last commit. */
export interface SessionFileEntry {
  entry: FsStatusEntry
  group: 'new' | 'modified'
}

/** The row's answer, agreeing with its bullet by construction: a green row never
 * answers *diff*, an amber row never answers *file*, and neither ever answers with
 * a kind this build does not know. */
export interface SessionFileRowRule {
  destination: SessionFileDestination | null
  /** Why the row carries no action: the deleted file, or an unknown kind. */
  hint: string | null
}

/** The marker a deleted row carries, after the path and in its hint. */
export function sessionFileDeletedMarker(): string {
  return i18n.t('workbench.status.deletedMarker')
}

/** What a deleted row's hint says: the amber is not an invitation, there is nothing
 * left to open. */
export function sessionFileDeletedHint(): string {
  return i18n.t('workbench.status.deletedHint')
}

/** What a row whose kind this build does not know says: the list stays a plain
 * text, because a server that learns a new kind must not gain a clickable row by
 * accident. */
export function sessionFileUnknownKindHint(): string {
  return i18n.t('workbench.status.unknownKindHint')
}

/** The kinds the rule knows, and what each means. */
const KINDS: Record<string, SessionFileDestination | null> = {
  untracked: 'file',
  added: 'file',
  modified: 'diff',
  renamed: 'diff',
  conflict: 'diff',
  deleted: null,
}

/** Decide what one row means. The bullet never contradicts the outcome: the kind
 * chooses how the row opens, and the group and the `comparable` flag must both
 * agree with it or the row carries no action. */
export function sessionFileRowRule({ entry, group }: SessionFileEntry): SessionFileRowRule {
  const destination = KINDS[entry.kind]
  if (destination === undefined) {
    return { destination: null, hint: sessionFileUnknownKindHint() }
  }
  if (destination === null) {
    return { destination: null, hint: sessionFileDeletedHint() }
  }
  // A payload that contradicts itself — a diff kind with no committed side, or a
  // file kind in the modified group — is not a clickable row.
  const agrees =
    destination === 'file'
      ? group === 'new' && !entry.comparable
      : group === 'modified' && entry.comparable
  return agrees
    ? { destination, hint: null }
    : { destination: null, hint: sessionFileUnknownKindHint() }
}
