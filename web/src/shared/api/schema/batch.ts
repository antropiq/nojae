// The shape of the two batch reads — `GET /api/batch/documentations` and
// `GET /api/batch/tasks` — and of the two background-lot answers beside them.
//
// A lot is a **documentation's tasks, and its map**: no path, no prefix, no
// folder. `documentations` is the launchable documents of the request's
// workspace — `taskified`, and `in_progress` too, a lot a run left behind —
// with their task count; one document's lot then answers the big picture's body
// (every task turn sends it as `batchContext`) and each task's id, `position`,
// title, `state` and body.
//
// A task's body travels because the browser's loop composes the turn itself: the
// model has no file to open, so the app hands the row over verbatim. `state` is
// the store's word (`ready`, `on_going`, `done`, `failed`), which is what the
// loop's completion check reads.

import { z } from 'zod'

/** One task of a lot: its identity, its state and its markdown body. */
export const batchLotTask = z.object({
  id: z.number(),
  position: z.number(),
  title: z.string(),
  state: z.string(),
  /** The body the turn that runs this task sends, verbatim. */
  content: z.string(),
  /** The body's size in bytes. */
  contentSize: z.number().optional(),
})

/** The lot's map: the one `is_big_picture` row, body included. */
export const batchBigPicture = z.object({
  id: z.number(),
  title: z.string(),
  /** Its state: the row that says whether the lot itself is in a run. */
  state: z.string(),
  content: z.string(),
})

/** One documentation's lot: its map's body, and each task's identity. */
export const batchLot = z.object({
  id: z.number(),
  title: z.string(),
  status: z.string(),
  bigPicture: batchBigPicture.nullable(),
  tasks: z.array(batchLotTask),
  taskCount: z.number(),
})

/** The payload of `GET /api/batch/tasks`: the lot, about one workspace. */
export const batchLotPayload = batchLot.extend({
  /** The canonical workspace the read was about — never a typed one. */
  workspace: z.string(),
})

/** One launchable documentation offered by the dropdown. */
export const batchDocumentationEntry = z.object({
  id: z.number(),
  title: z.string(),
  taskCount: z.number(),
})

/** One connector a lot needs, as the server's gate names it. */
export const batchRequiredConnector = z.object({
  id: z.string(),
  what: z.string(),
})

/**
 * The agent a lot runs its tasks in, named by the server rather than spelled by
 * the client: no agent id is written anywhere in this tree. `runnable` is the
 * launch's first question about it — an agent with no model runs no task, and no
 * other agent stands in for it.
 */
export const batchRunnerAgent = z.object({
  id: z.string().nullable(),
  label: z.string().nullable(),
  runnable: z.boolean(),
})

export const batchDocumentationsPayload = z.object({
  workspace: z.string(),
  documentations: z.array(batchDocumentationEntry),
  /** The connectors the launch gate requires, in the order it names them. The
   * dialog's guard reads this list rather than keeping a copy of its own. */
  requiredConnectors: z.array(batchRequiredConnector),
  /** The agent every task turn of every lot here runs as. */
  runnerAgent: batchRunnerAgent,
})

/** What the background launch route answers: the run it started, named. */
export const batchBackgroundLaunchAnswer = z.object({
  /** The canonical workspace the run was pinned to. */
  workspace: z.string(),
  /** The documentation whose lot it walks, and the title it is named by. */
  documentation: z.number(),
  title: z.string(),
  taskCount: z.number(),
  status: z.literal('running'),
})

// The vocabulary the server's status field carries — the same five words the
// progress state uses from the moment it is armed to the moment it ends.
export const batchBackgroundLotStatus = z.enum([
  'running',
  'stopped',
  'failed',
  'aborted',
  'finished',
])

// The progress read is one answer for the requested workspace: either its
// running lot's progress, or "nothing running here". The fields are the
// registry's, kept exactly as the server spells them.
export const batchBackgroundProgressPayload = z.discriminatedUnion('running', [
  z.object({
    running: z.literal(true),
    /** The specification the lot runs on. */
    documentationId: z.number(),
    /** The documentation's title — what the run is about. */
    lot: z.string(),
    agent: z.string(),
    taskTotal: z.number(),
    /** The task's title, or null before the run opens on its first task. */
    currentTask: z.string().nullable(),
    /** The task's `position` for the counter, or null before the first task. */
    currentTaskPosition: z.number().nullable(),
    status: batchBackgroundLotStatus,
    workspace: z.string(),
  }),
  z.object({
    running: z.literal(false),
  }),
])

/** The stop route's answer: whether a lot was actually stopped. */
export const batchBackgroundStopAnswer = z.object({
  workspace: z.string(),
  stopped: z.boolean(),
})

/** One frame of a running lot's trace: the task that emitted it, its kind, and
 * the frame as the server's own JSON text, untouched. `task` is null when no
 * task was running. */
export const batchBackgroundTraceFrame = z.object({
  task: z.number().nullable(),
  kind: z.string(),
  text: z.string(),
})

/** `GET /api/batch/background/trace`: the frames this workspace's trace holds,
 * oldest first, or `present: false` when it holds none. The cap is the server's;
 * the count of frames it dropped is reported, never applied here. */
export const batchBackgroundTracePayload = z.discriminatedUnion('present', [
  z.object({
    present: z.literal(true),
    /** The canonical workspace the trace belongs to. */
    workspace: z.string(),
    /** The specification the traced lot runs on. */
    documentation: z.number(),
    /** The lot's title. */
    lot: z.string(),
    taskTotal: z.number(),
    /** The task's `position` for the counter, null once the lot is not running. */
    currentTaskPosition: z.number().nullable(),
    status: batchBackgroundLotStatus,
    frames: z.array(batchBackgroundTraceFrame),
    /** How many of the oldest frames the cap dropped. */
    dropped: z.number(),
  }),
  z.object({
    present: z.literal(false),
  }),
])

export type BatchLotTask = z.infer<typeof batchLotTask>
export type BatchBigPicture = z.infer<typeof batchBigPicture>
export type BatchLot = z.infer<typeof batchLot>
export type BatchLotPayload = z.infer<typeof batchLotPayload>
export type BatchDocumentationEntry = z.infer<typeof batchDocumentationEntry>
export type BatchRequiredConnector = z.infer<typeof batchRequiredConnector>
export type BatchDocumentationsPayload = z.infer<typeof batchDocumentationsPayload>
export type BatchRunnerAgent = z.infer<typeof batchRunnerAgent>
export type BatchBackgroundLaunchAnswer = z.infer<typeof batchBackgroundLaunchAnswer>
export type BatchBackgroundLotStatus = z.infer<typeof batchBackgroundLotStatus>
export type BatchBackgroundProgressPayload = z.infer<typeof batchBackgroundProgressPayload>
export type BatchBackgroundStopAnswer = z.infer<typeof batchBackgroundStopAnswer>
export type BatchBackgroundTraceFrame = z.infer<typeof batchBackgroundTraceFrame>
export type BatchBackgroundTracePayload = z.infer<typeof batchBackgroundTracePayload>
