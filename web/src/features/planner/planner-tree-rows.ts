// The Planner tree's shape, with no JSX in it: the tree payload in, a flat list of
// rows out.
//
// Every row says its own id, the id of the row above it, how deep it sits, and what
// it draws. The id **is** the node read's key — `''` for the workspace, `spec:<id>`
// for a specification, `task:<id>` for the map and for a task alike — so a row and
// the body it opens cannot drift apart.
//
// The shape: under a specification come its drafting thread when one was captured,
// then its map and its tasks; a lot with no map puts its tasks directly under the
// specification; a specification with nothing below it is a leaf.
//
// **Nothing is sorted here.** The read already answered the specifications newest
// first by last update and the tasks in run order, and the position is the only
// order a lot carries meaning in — re-sorting would show a plan that could not be
// run that way. This layer copies that order out unchanged.

import type { PlannerTreePayload, PlannerTreeSpecification } from '../../shared/api/schema/planner'
import { PLANNER_ROOT, type PlannerSelection } from '../../store/planner'

/** What a row is, which is how the preview head names it. */
export type PlannerRowKind = 'workspace' | 'documentation' | 'conversation' | 'bigPicture' | 'task'

export interface PlannerRow {
  /** The tree item's id, and the node read's own key. */
  id: string
  /** How far below the workspace it sits: the root is 0. */
  depth: number
  /** The row above it, or null for the root. */
  parent: string | null
  kind: PlannerRowKind
  /** The node the preview reads; null on the workspace root. */
  node: PlannerSelection | null
  title: string
  /** The store's word this row is marked with — a status for a specification, a
   * state for a task — and null on the root. */
  marker: string | null
  /** Its place in the run order, which a task row is prefixed with; null off a task. */
  position: number | null
  /** An `archived` specification is drawn muted, and differs in nothing else. */
  muted: boolean
  /** Whether rows sit below it, so a branch is never drawn as a leaf. */
  branch: boolean
}

/** The one status a specification is displayed differently for. */
const ARCHIVED = 'archived'

/** The store's six specification statuses, in the order the census lists them. */
export const SPECIFICATION_STATUSES = [
  'draft',
  'ready',
  'taskified',
  'in_progress',
  'done',
  'archived',
] as const

/** The store's four task states, in the order the census lists them. */
export const TASK_STATES = ['ready', 'on_going', 'done', 'failed'] as const

/** The workspace's census: every status and every state, whatever its count. */
export interface PlannerCounts {
  statuses: Record<string, number>
  states: Record<string, number>
}

/** Count the tree's own payload: specifications per status, tasks per state over
 * every lot of that workspace. Nothing is read here — the payload already carries
 * both words — and every vocabulary word is keyed even at zero, so a count moving
 * never adds or drops a line. A word outside the vocabulary is not counted,
 * because the census lists the store's words and nothing else.
 *
 * The lot's map is not a work item of the census: it is the lot's own map, not one
 * of the tasks the lot runs. */
export function plannerCounts(payload: PlannerTreePayload | undefined): PlannerCounts {
  const statuses: Record<string, number> = Object.fromEntries(
    SPECIFICATION_STATUSES.map((status) => [status, 0]),
  )
  const states: Record<string, number> = Object.fromEntries(TASK_STATES.map((state) => [state, 0]))

  for (const specification of payload?.specifications ?? []) {
    if (specification.status in statuses)
      statuses[specification.status] = (statuses[specification.status] ?? 0) + 1
    for (const task of specification.tasks) {
      if (task.state in states) states[task.state] = (states[task.state] ?? 0) + 1
    }
  }

  return { statuses, states }
}

/** The store's vocabulary — six statuses and four states — as catalogue keys. Two
 * of them (`ready`, `done`) are the same word in both vocabularies and share an
 * entry. */
const MARKER_KEYS: Record<string, string> = {
  draft: 'draft',
  ready: 'ready',
  taskified: 'taskified',
  in_progress: 'inProgress',
  done: 'done',
  archived: 'archived',
  on_going: 'onGoing',
  failed: 'failed',
}

/** The catalogue entry a marker's word is spelled with — the one word the row's
 * tooltip and the preview head share — or null for a word the vocabulary has never
 * carried, which is then shown as itself rather than as a missing key. */
export function markerLabelKey(marker: string): string | null {
  const key = MARKER_KEYS[marker]
  return key === undefined ? null : `planner.markers.${key}`
}

/** Every row of the tree, in the read's own order. The workspace root is always the
 * first row, even for a folder nobody has planned in. */
export function plannerTreeRows(payload: PlannerTreePayload | undefined): PlannerRow[] {
  const specifications = payload?.specifications ?? []
  return [
    {
      id: PLANNER_ROOT,
      depth: 0,
      parent: null,
      kind: 'workspace',
      node: null,
      // The workspace's name is the folder's, which the tree payload does not carry:
      // the pane spells it from the tab's own folder.
      title: '',
      marker: null,
      position: null,
      muted: false,
      branch: specifications.length > 0,
    },
    ...specifications.flatMap(specificationRows),
  ]
}

/** One specification and what sits under it, in that order: its drafting thread, then
 * its map and its tasks. A specification with no thread shows no thread row. */
function specificationRows(specification: PlannerTreeSpecification): PlannerRow[] {
  const own = `spec:${specification.id}`
  const picture = specification.bigPicture
  const tasks = specification.tasks
  const muted = specification.status === ARCHIVED

  const rows: PlannerRow[] = [
    {
      id: own,
      depth: 1,
      parent: PLANNER_ROOT,
      kind: 'documentation',
      node: { kind: 'documentation', id: specification.id },
      title: specification.title,
      marker: specification.status,
      position: null,
      muted,
      branch: specification.hasConversation || picture !== null || tasks.length > 0,
    },
  ]

  // The thread is first among the children. Its node is keyed by the same store id as
  // the specification's row and told apart by its kind; the pane spells its name.
  if (specification.hasConversation) {
    rows.push({
      id: `conversation:${specification.id}`,
      depth: 2,
      parent: own,
      kind: 'conversation',
      node: { kind: 'conversation', id: specification.id },
      title: '',
      marker: null,
      position: null,
      muted,
      branch: false,
    })
  }

  // The map is the parent of the lot's tasks when there is one; without one the
  // tasks sit directly under the specification.
  const pictureId = picture === null ? null : `task:${picture.id}`
  if (picture !== null) {
    rows.push({
      id: `task:${picture.id}`,
      depth: 2,
      parent: own,
      kind: 'bigPicture',
      node: { kind: 'task', id: picture.id },
      title: picture.title,
      marker: picture.state,
      position: null,
      muted: false,
      branch: tasks.length > 0,
    })
  }

  for (const task of tasks) {
    rows.push({
      id: `task:${task.id}`,
      depth: pictureId === null ? 2 : 3,
      parent: pictureId ?? own,
      kind: 'task',
      node: { kind: 'task', id: task.id },
      title: task.title,
      marker: task.state,
      position: task.position,
      muted: false,
      branch: false,
    })
  }

  return rows
}
