// The Planner toolbar's decisions, with nothing rendered: the tree payload, the
// selection and the workspace's running lot in, a target and two gates out.
//
// Both icons act on one target — the specification the selection resolves to — and
// each says why it is disabled, so the tooltip is a sentence the caller spells from
// a reason rather than a rule this layer hides.

import type { PlannerTreePayload, PlannerTreeSpecification } from '../../shared/api/schema/planner'
import type { PlannerSelection } from '../../store/planner'

/** The running background lot of one workspace: which specification it runs on, and
 * the lot's own title. Composed by the toolbar from the background slice. */
export interface RunningLot {
  documentation: number
  lot: string
}

/** Why an icon is off. */
export type GateReason = 'noTarget' | 'wrongStatus' | 'noLot' | 'otherSpecification'

/** A disabled gate: the reason, and the word the reason's sentence needs — a status
 * word for `wrongStatus`, the other lot's title for `otherSpecification`. */
export interface DisabledGate {
  enabled: false
  reason: GateReason
  status?: string
  lot?: string
}

/** One icon's answer: on, or off saying why. */
export type Gate = { enabled: true } | DisabledGate

export type ArchiveGate = Gate
export type SpyGate = Gate

/** The specification the selection resolves to, or null for the workspace root, no
 * selection, a payload still loading, or an id the payload holds no row for. */
export function targetSpecification(
  payload: PlannerTreePayload | undefined,
  selection: PlannerSelection | null,
  rootSelected: boolean,
): PlannerTreeSpecification | null {
  if (rootSelected || selection === null) return null
  const specifications = payload?.specifications ?? []
  if (selection.kind === 'task') {
    return (
      specifications.find(
        (specification) =>
          specification.bigPicture?.id === selection.id ||
          specification.tasks.some((task) => task.id === selection.id),
      ) ?? null
    )
  }
  // A drafting thread is keyed by its specification's own id.
  return specifications.find((specification) => specification.id === selection.id) ?? null
}

/** Archive is a Done specification's move, and nothing about the move's own legality
 * is judged here. */
export function archiveGate(target: PlannerTreeSpecification | null): ArchiveGate {
  if (target === null) return { enabled: false, reason: 'noTarget' }
  if (target.status !== 'done')
    return { enabled: false, reason: 'wrongStatus', status: target.status }
  return { enabled: true }
}

/** Watch a lot: the target is In progress **and** the running lot runs on it. The
 * reason is the first condition that fails, in this order. */
export function spyGate(
  target: PlannerTreeSpecification | null,
  running: RunningLot | null,
): SpyGate {
  if (target === null) return { enabled: false, reason: 'noTarget' }
  if (target.status !== 'in_progress')
    return { enabled: false, reason: 'wrongStatus', status: target.status }
  if (running === null) return { enabled: false, reason: 'noLot' }
  if (running.documentation !== target.id)
    return { enabled: false, reason: 'otherSpecification', lot: running.lot }
  return { enabled: true }
}
