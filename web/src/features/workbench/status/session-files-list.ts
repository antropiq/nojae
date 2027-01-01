// The session's file list as the status bar reads it: the one answer, in the three
// pieces the control draws, plus the idle shape a screen with no folder arms.

import { i18n } from '../../../shared/i18n'
import type { FsSessionFilesPayload, FsStatusEntry } from '../../../shared/api/schema/fs'
import {
  sessionFileRowRule,
  sessionFileDeletedMarker,
  type SessionFileDestination,
} from './session-file-destination'

export interface SessionFilesList {
  body: FsSessionFilesPayload | undefined
  count: number | null
  error: string | null
}

/** What the bar reads until a tab knows its folder: no answer, so no figure. */
export const NO_SESSION_FILES: SessionFilesList = { body: undefined, count: null, error: null }

// -- the panel's own geometry and its two bullets --------------------------------
//
// Here rather than in the panel that draws them, because a component file exports
// components.

/** One row's height, and the ten rows the list holds without scrolling. */
export const SESSION_FILE_ROW_HEIGHT = 24

/** The rows the list shows before it scrolls. */
export const SESSION_FILE_VISIBLE_ROWS = 10

/** The bullet's size: a colour, not an icon. */
export const SESSION_FILE_BULLET_SIZE = 8

/** Catalogue key of one bullet's label, which is also the name a screen reader
 * gets. Colour is never the only signal, so each row says what its bullet means. */
export const SESSION_FILE_BULLET_LABELS = {
  isNew: 'workbench.status.bullet.new',
  isModified: 'workbench.status.bullet.modified',
} as const

/** Catalogue key of what a row's hint says while a lot runs: the same sentence
 * the screen tabs carry in that state. */
export const SESSION_FILE_LOT_HINT = 'workbench.status.lotHint'

/** The two bullets' theme roles, the way the tree's git marks read them: green for
 * something new, amber for a modification. */
export const SESSION_FILE_BULLET_ROLES = {
  isNew: 'success.main',
  isModified: 'warning.main',
} as const

/** One row's line: the file's path, the bullet's meaning, and — when the row carries
 * no action — the rule's reason as a hint. */
export interface SessionFileRowLine {
  path: string
  group: 'new' | 'modified'
  bullet: string
  /** Why the row carries no action; null when the row is openable. */
  hint: string | null
  /** What the row opens when it is asked for; null when it opens nothing. */
  destination: SessionFileDestination | null
  /** The parenthetical a deleted row adds to its path and to its name. */
  note: string | null
}

/** The answer's rows in the order it lists them: the new files first, then the
 * modified ones, each with what its row means. */
export function sessionFileRows(body: FsSessionFilesPayload | undefined): SessionFileRowLine[] {
  const group = (
    entries: FsStatusEntry[] | undefined,
    which: 'new' | 'modified',
  ): SessionFileRowLine[] =>
    (entries ?? []).map((entry) => {
      const rule = sessionFileRowRule({ entry, group: which })
      return {
        path: entry.path,
        group: which,
        bullet: i18n.t(
          which === 'new'
            ? SESSION_FILE_BULLET_LABELS.isNew
            : SESSION_FILE_BULLET_LABELS.isModified,
        ),
        hint: rule.hint,
        destination: rule.destination,
        note: entry.kind === 'deleted' ? sessionFileDeletedMarker() : null,
      }
    })
  return [...group(body?.new, 'new'), ...group(body?.modified, 'modified')]
}
