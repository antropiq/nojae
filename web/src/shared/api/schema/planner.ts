// The shape of the Planner screen's two reads — `GET /api/planner/tree` and
// `GET /api/planner/node`.
//
// The tree is the whole screen's answer in one request: every specification of
// the workspace whatever its status, each with its map and its tasks as
// **identities only**. No Markdown body travels in it, so no field here carries
// one — the body of a row is read when that row is selected.
//
// The node read is the other half, and it answers three bodies: one
// specification's, one task's with its remarks and the specification that owns it,
// and one drafting thread as ordered turns. The three carry different fields,
// which is what `kind` tells the compiler.
//
// The big picture is a task row in the store, so the tree names it as the lot's
// map and the node read answers it as a task saying `isBigPicture`.

import { z } from 'zod'

/** One task of a lot in the tree: its identity, its state and its weight. */
export const plannerTreeTask = z.object({
  id: z.number(),
  /** Its place in the run order — the only order a lot carries meaning in. */
  position: z.number(),
  title: z.string(),
  state: z.string(),
  /** The body's size in bytes, so a row can show weight without carrying it. */
  contentSize: z.number(),
})

/** A lot's map in the tree: an identity, or null for a specification with no lot. */
export const plannerTreeBigPicture = z.object({
  id: z.number(),
  title: z.string(),
  state: z.string(),
})

/** One specification of the tree, with its map and its tasks' identities. */
export const plannerTreeSpecification = z.object({
  id: z.number(),
  title: z.string(),
  status: z.string(),
  updatedAt: z.string(),
  contentSize: z.number(),
  /** How many tasks the lot has to run, the map excluded. */
  taskCount: z.number(),
  /** A drafting thread was captured. The thread itself never travels in the tree. */
  hasConversation: z.boolean(),
  bigPicture: plannerTreeBigPicture.nullable(),
  tasks: z.array(plannerTreeTask),
})

/** The payload of `GET /api/planner/tree`: the whole tree, about one workspace. */
export const plannerTreePayload = z.object({
  /** The canonical workspace the read was about — never a typed one. */
  workspace: z.string(),
  specifications: z.array(plannerTreeSpecification),
})

/** The three kinds a node of the tree is, as the node read names them. */
export const plannerNodeKind = z.enum(['documentation', 'task', 'conversation'])

/** A specification's body, with both of its stamps. */
export const plannerDocumentationNode = z.object({
  kind: z.literal('documentation'),
  id: z.number(),
  title: z.string(),
  status: z.string(),
  createdAt: z.string(),
  updatedAt: z.string(),
  content: z.string(),
})

/** A task's body and remarks, with the specification that owns it. */
export const plannerTaskNode = z.object({
  kind: z.literal('task'),
  id: z.number(),
  title: z.string(),
  state: z.string(),
  position: z.number(),
  /** True for the lot's map, which the head then labels rather than as a task. */
  isBigPicture: z.boolean(),
  createdAt: z.string(),
  updatedAt: z.string(),
  content: z.string(),
  /** The runner's dated notes, empty when nothing was recorded. */
  remarks: z.string(),
  documentationId: z.number(),
  documentationTitle: z.string(),
  documentationStatus: z.string(),
})

/** One turn of a drafting thread: who spoke, and what was said. */
export const plannerConversationTurn = z.object({
  role: z.enum(['user', 'assistant']),
  text: z.string(),
})

/** A specification's drafting thread, as ordered data. No `title` and no `content`:
 * the screen names the row, and the specification's own body is not part of it. */
export const plannerConversationNode = z.object({
  kind: z.literal('conversation'),
  id: z.number(),
  documentationId: z.number(),
  documentationTitle: z.string(),
  documentationStatus: z.string(),
  createdAt: z.string(),
  updatedAt: z.string(),
  agentMode: z.string().nullable(),
  /** How many turns the capture dropped for want of room, zero when none. */
  droppedTurns: z.number(),
  turns: z.array(plannerConversationTurn),
})

/** The payload of `GET /api/planner/node`: one node's body, whichever kind. */
export const plannerNodePayload = z.discriminatedUnion('kind', [
  plannerDocumentationNode,
  plannerTaskNode,
  plannerConversationNode,
])

/** `POST /api/planner/archive`'s answer: the specification that was moved, and
 * the status the planner connector put it in. */
export const plannerArchiveAnswer = z.object({
  documentation: z.number(),
  status: z.string(),
})

export type PlannerTreeTask = z.infer<typeof plannerTreeTask>
export type PlannerTreeBigPicture = z.infer<typeof plannerTreeBigPicture>
export type PlannerTreeSpecification = z.infer<typeof plannerTreeSpecification>
export type PlannerTreePayload = z.infer<typeof plannerTreePayload>
export type PlannerNodeKind = z.infer<typeof plannerNodeKind>
export type PlannerDocumentationNode = z.infer<typeof plannerDocumentationNode>
export type PlannerTaskNode = z.infer<typeof plannerTaskNode>
export type PlannerConversationTurn = z.infer<typeof plannerConversationTurn>
export type PlannerConversationNode = z.infer<typeof plannerConversationNode>
export type PlannerNodePayload = z.infer<typeof plannerNodePayload>
export type PlannerArchiveAnswer = z.infer<typeof plannerArchiveAnswer>
