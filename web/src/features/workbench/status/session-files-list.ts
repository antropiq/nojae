// The session's file list as the status bar reads it: the one answer, in the three
// pieces the control draws, plus the idle shape a screen with no folder arms.

import type { FsSessionFilesPayload } from '../../../shared/api/schema/fs'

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

/** The label of one bullet, which is also the name a screen reader gets. Colour is
 * never the only signal, so each row says what its bullet means. */
export const SESSION_FILE_BULLET_LABELS = {
  isNew: 'new since the last commit',
  isModified: 'modified since the last commit',
} as const

/** The two bullets' theme roles, the way the tree's git marks read them: green for
 * something new, amber for a modification. */
export const SESSION_FILE_BULLET_ROLES = {
  isNew: 'success.main',
  isModified: 'warning.main',
} as const
