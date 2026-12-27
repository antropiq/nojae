// What the lot form states about a lot. Copy only: the numbers come from the
// server's payload and nothing here decides whether a lot can launch.

import { i18n } from '../../../shared/i18n'
import type { BatchLot } from '../../../shared/api/schema/batch'
import { runnableTasksOf } from '../../../shared/domain/batch-lot-rules'

// The count line: how many tasks the lot has to run. A lot whose tasks were all
// marked `done` has nothing left to run, which is the sentence's own answer.
export function countLabelOf(lot: BatchLot | null): string {
  if (!lot) return '—'
  return i18n.t('workbench.batch.foundTasks', { count: runnableTasksOf(lot).length })
}

/** A lot holding no task to run, so there is nothing left to run. */
export function countHintOf(lot: BatchLot | null): string {
  if (!lot || runnableTasksOf(lot).length > 0) return ''
  return ` ${i18n.t('workbench.batch.noReadyHint')}`
}

// The lot's map, by its title: the one row every task turn is given as context.
// '—' before any lot is chosen, and "no map" only for a lot that really holds
// none — the line keeps its place either way, so choosing a lot never resizes
// the dialog.
export function lotLabelOf(lot: BatchLot | null): string {
  if (!lot) return '—'
  return lot.bigPicture
    ? i18n.t('workbench.batch.lotLabel', { title: lot.bigPicture.title })
    : i18n.t('workbench.batch.noBigPicture')
}

// The empty case: the workspace was read and holds no runnable lot at all — not
// while it is still being read, and not when the read itself failed, where "no
// runnable lot" would be a lie about a workspace the app could not read.
export function noBatchItemsOf(state: {
  documentationsLoading: boolean
  documentations: readonly unknown[]
  error: string | null
}): boolean {
  return !state.documentationsLoading && state.documentations.length === 0 && !state.error
}
