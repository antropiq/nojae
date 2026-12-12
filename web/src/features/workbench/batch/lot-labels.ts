// What the lot form states about a listing. Copy only: the numbers come from the
// server's payload and nothing here decides whether a lot can launch.

import { i18n } from '../../../shared/i18n'
import type { BatchTaskListing } from '../../../shared/api/schema/batch'

// The count line: how many task files are actually in the lot — `tasks.length`,
// not `taskCount`, which is the *highest* task number and would read as "N left
// to do" when earlier numbers already moved into done/. '—' before any listing.
export function countLabelOf(listing: BatchTaskListing | null): string {
  return listing
    ? i18n.t('workbench.batch.foundTasks', { count: listing.tasks.length })
    : '—'
}

/** Only the big-picture file matched, so there is nothing to run. */
export function countHintOf(listing: BatchTaskListing | null): string {
  if (!listing || listing.taskCount !== 0 || !listing.lot) return ''
  return ` ${i18n.t('workbench.batch.onlyBigPicture')}`
}

export function skippedLabelOf(skipped: readonly { reason: string }[]): string {
  if (!skipped.length) return ''
  const reasons = [...new Set(skipped.map((item) => item.reason))]
  return i18n.t('workbench.batch.skipped', {
    count: skipped.length,
    reasons: reasons.join('; '),
  })
}

export function lotLabelOf(lot: BatchTaskListing['lot']): string {
  return lot ? i18n.t('workbench.batch.lotLabel', { name: lot.name }) : i18n.t('workbench.batch.noLotFile')
}

// The absolute folder the listing scanned: the same honesty the app bar applies
// to the working location.
export function resolvedDirOf(listing: BatchTaskListing | null): string {
  if (!listing?.workspace) return ''
  return `${listing.workspace}/${listing.dir}`
}

// The empty case: the folder was read and holds no task lot at all — not while it
// is still being listed, and not when the read itself failed, where "no batch
// items" would be a lie about a folder the app could not open.
export function noBatchItemsOf(state: {
  prefixesLoading: boolean
  prefixes: readonly unknown[]
  error: string | null
}): boolean {
  return !state.prefixesLoading && state.prefixes.length === 0 && !state.error
}

// The instruction ends by moving each finished task file into `<dir>/done`, so a
// lot in a folder without that subfolder can never report itself finished. Batch
// mode never creates a folder of its own.
export function doneFolderHint(): string {
  return i18n.t('workbench.batch.doneFolderHint')
}

export const TRUNCATED_HINT = (kept: number): string =>
  i18n.t('workbench.batch.truncatedHint', { kept })
