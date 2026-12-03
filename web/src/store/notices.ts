// The Editor's write-feedback channel: a small stack of notices, fixed at the
// bottom-centre of the app.
//
// The pane's own message line is the right shape for a refused *open* and the
// wrong shape for a write: a failed save is news about work the user still
// holds, so a click on another tab must not eat the reason, and a refused
// rename or delete happens while the user looks at the tree, which that line
// does not reach. So this channel is dismissible, does not clear on the next
// click, and is visible from whichever half of the Editor the eyes are on.
//
// Three rules hold it together:
//
//   * **dedupe** — the same (tone, text, path) inside a short window is one
//     notice, so anything that can be asked repeatedly (a held chord, the
//     freshness tick) makes noise at most once;
//   * **a refusal never times out** — only `ok` expires, because a refusal that
//     vanishes on a timer is the bug this channel exists to avoid;
//   * **a success answers the failure it was about** — `dismissForPath` drops
//     the error line once that path's write lands, so the stack never claims a
//     buffer is still unwritten.
//
// Nothing here decides *what* a refusal means: callers pass the server's own
// `detail` verbatim, prefixed by what was attempted, and this layer only decides
// how long it stays and how many are on screen. The stack is a store rather than
// a component's state because the notice has to be visible from the tree *and*
// from the pane, and survives a tab switch.

import { create } from 'zustand'

/** How long a confirmation stays up on its own. `error` and `warn` never do:
 * they leave when the user dismisses them or when the thing they are about is
 * fixed. */
export const NOTICE_TTL_MS = 4000

/** Inside this window, an identical notice is silence rather than a new row.
 * Longer than the freshness poll so a tick re-reporting the same news cannot add
 * one per tick, short enough that a genuinely repeated failure is reported again. */
export const NOTICE_DEDUPE_WINDOW_MS = 8000

/** The stack's size: three lines is what a bottom-centre stack holds without
 * covering the pane. */
export const MAX_VISIBLE_NOTICES = 3

export type NoticeTone = 'error' | 'warn' | 'ok'

export interface Notice {
  id: number
  tone: NoticeTone
  text: string
  /** The path the news is about, or null when it is about the pane as a whole. */
  path: string | null
  at: number
}

export interface NoticesState {
  notices: Notice[]
  /** Raise one notice, or say nothing when it is the same news as one already on
   * screen. Returns the notice that stands, so a caller can compare if it cares. */
  notice: (tone: NoticeTone, text: string, path?: string | null) => Notice
  /** A second dismiss of an id that is gone is silence, not an error. */
  dismiss: (id: number) => void
  clear: () => void
  /** Drop the error/warn lines about a path (or its subtree); `tone` narrows that
   * to one kind. `ok` lines are left alone. */
  dismissForPath: (path: string | null, tone?: NoticeTone | null) => void
  /** A rename re-points the refusals that name the old path. */
  repointNotices: (from: string | null, to: string | null) => void
}

let nextId = 1
const timers = new Map<number, ReturnType<typeof setTimeout>>()

function sameNews(item: Notice, tone: NoticeTone, text: string, path: string | null): boolean {
  return item.tone === tone && item.text === text && (item.path ?? null) === path
}

// True when `candidate` is the path itself or below it — the same prefix rule the
// buffer records use, so "the news about this path" means the same thing in both
// layers. The trailing '/' is what keeps `src/x.pyw` from matching `src/x.py`.
function sameOrUnder(candidate: string | null, path: string): boolean {
  if (typeof candidate !== 'string' || typeof path !== 'string') return false
  return candidate === path || candidate.startsWith(`${path}/`)
}

function stopTimer(id: number): void {
  const timer = timers.get(id)
  if (timer === undefined) return
  clearTimeout(timer)
  timers.delete(id)
}

export const useNoticesStore = create<NoticesState>()((set, get) => ({
  notices: [],

  notice: (tone, text, path = null) => {
    const at = Date.now()
    const target = path ?? null
    const existing = get().notices.find((item) => sameNews(item, tone, text, target))
    if (existing && at - existing.at <= NOTICE_DEDUPE_WINDOW_MS) return existing

    const item: Notice = { id: nextId, tone, text, path: target, at }
    nextId += 1
    set((state) => {
      // Oldest first: what the user has already seen (and not acted on) is the
      // first thing to make room.
      const notices = [...state.notices, item]
      const dropped = notices.splice(0, Math.max(0, notices.length - MAX_VISIBLE_NOTICES))
      for (const gone of dropped) stopTimer(gone.id)
      return { notices }
    })
    if (tone === 'ok')
      timers.set(
        item.id,
        setTimeout(() => get().dismiss(item.id), NOTICE_TTL_MS),
      )
    return item
  },

  dismiss: (id) => {
    stopTimer(id)
    set((state) =>
      state.notices.some((item) => item.id === id)
        ? { notices: state.notices.filter((item) => item.id !== id) }
        : {},
    )
  },

  clear: () => {
    for (const item of [...get().notices]) get().dismiss(item.id)
  },

  // A write that landed answers the refusal it was fighting: drop the error/warn
  // lines about that path (or its subtree) rather than leave them describing work
  // that is safely on disk.
  //
  // `tone` narrows that to one kind, which lets a probe that found the disk back
  // in agreement silence *its* warning without swallowing an unrelated save
  // refusal about the same file.
  dismissForPath: (path, tone = null) => {
    if (!path) return
    for (const item of [...get().notices]) {
      if (item.tone === 'ok') continue
      if (tone !== null && item.tone !== tone) continue
      if (sameOrUnder(item.path, path)) get().dismiss(item.id)
    }
  },

  // A rename re-points the refusals that name the old path — those are about
  // buffers the user still holds, and those buffers now live at the new path. A
  // *confirmation* of a past mutation keeps naming the path it happened at, which
  // the move just un-named, so it goes away instead of lying.
  repointNotices: (from, to) => {
    if (!from || !to) return
    for (const item of [...get().notices]) {
      if (!sameOrUnder(item.path, from)) continue
      if (item.tone === 'ok') {
        get().dismiss(item.id)
        continue
      }
      set((state) => ({
        notices: state.notices.map((entry) =>
          entry.id === item.id
            ? { ...entry, path: to + (entry.path ?? '').slice(from.length) }
            : entry,
        ),
      }))
    }
  },
}))

/** The refusal a path currently carries, if any: the read-only badge quotes it so
 * the pane can answer "why did Ctrl+S do nothing?" where the user is looking. */
export function noticeForPath(notices: readonly Notice[], path: string | null): Notice | null {
  return notices.find((item) => item.tone !== 'ok' && item.path === path) ?? null
}
