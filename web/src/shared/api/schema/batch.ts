// The shape of the two batch reads — `GET /api/batch/tasks` and
// `GET /api/batch/prefixes`.
//
// Both are **names, sizes and the first heading**: the listing endpoint is the
// whole file surface batch mode has, because the app never reads a task body —
// the instruction names the file's path and the agent opens it with its own
// connectors. The one body that does travel is `lot.text`, the lot's big
// picture, which a task turn sends as `batchContext` (the cap and the note that
// explains its absence are the server's, in `src/core/batch.py`).
//
// `taskLocation` is kept exactly as the server spells it: it is the string the
// per-task instruction interpolates, so the client never assembles a path from
// parts. `taskCount` is the **highest** task number, not a file count, which is
// what lets a gap in the numbering fill the progress bar honestly.

import { z } from 'zod'

/** One numbered task file still sitting in the lot folder. */
export const batchTaskEntry = z.object({
  number: z.number(),
  name: z.string(),
  size: z.number(),
  /** Root-relative path — the exact text the instruction names. */
  taskLocation: z.string(),
  heading: z.string().nullable().optional(),
})

/** The `NN == 0` big-picture file, when the lot has one. */
export const batchLotFile = z.object({
  name: z.string(),
  path: z.string(),
  size: z.number(),
  heading: z.string().nullable().optional(),
  /** Null when the server dropped it (over its cap, or unreadable) and said so in `lotNote`. */
  text: z.string().nullable().optional(),
})

/** A file the listing refused, and why — reported rather than silently dropped. */
export const batchSkippedEntry = z.object({
  name: z.string(),
  reason: z.string(),
})

export const batchTaskListing = z.object({
  /** The normalised lot folder, relative to the workspace the read named. */
  dir: z.string(),
  /** The canonical workspace the listing scanned — the dialog states it, never a typed one. */
  workspace: z.string(),
  prefix: z.string(),
  taskCount: z.number(),
  /** The `<dir>/done` folder exists, which is what the instruction's move needs. */
  doneFolder: z.boolean(),
  lot: batchLotFile.nullable(),
  lotNote: z.string().nullable(),
  tasks: z.array(batchTaskEntry),
  skipped: z.array(batchSkippedEntry),
  truncated: z.boolean(),
})

/** One prefix the folder actually holds a lot for. */
export const batchPrefixEntry = z.object({
  prefix: z.string(),
  tasks: z.number(),
  hasLot: z.boolean(),
})

export const batchPrefixesPayload = z.object({
  dir: z.string(),
  workspace: z.string(),
  doneFolder: z.boolean(),
  prefixes: z.array(batchPrefixEntry),
})

/** What the launch route answers: the run it started, named. */
export const batchBackgroundLaunchAnswer = z.object({
  /** The canonical workspace the run was pinned to. */
  workspace: z.string(),
  prefix: z.string(),
  folder: z.string(),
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
    prefix: z.string(),
    folder: z.string(),
    agent: z.string(),
    taskTotal: z.number(),
    /** The task's name, or null before the run opens on its first task. */
    currentTask: z.string().nullable(),
    /** The task's number for the counter, or null before the first task. */
    currentTaskNumber: z.number().nullable(),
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

export type BatchTaskEntry = z.infer<typeof batchTaskEntry>
export type BatchLotFile = z.infer<typeof batchLotFile>
export type BatchSkippedEntry = z.infer<typeof batchSkippedEntry>
export type BatchTaskListing = z.infer<typeof batchTaskListing>
export type BatchPrefixEntry = z.infer<typeof batchPrefixEntry>
export type BatchPrefixesPayload = z.infer<typeof batchPrefixesPayload>
export type BatchBackgroundLaunchAnswer = z.infer<typeof batchBackgroundLaunchAnswer>
export type BatchBackgroundLotStatus = z.infer<typeof batchBackgroundLotStatus>
export type BatchBackgroundProgressPayload = z.infer<typeof batchBackgroundProgressPayload>
export type BatchBackgroundStopAnswer = z.infer<typeof batchBackgroundStopAnswer>
