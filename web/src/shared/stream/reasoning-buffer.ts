// Thinking arrives as one `reasoning_delta` frame per chunk, a rate set by the
// network and far above the frame clock. Writing that text into the reply's
// block per chunk re-cuts the panel's rows and re-runs its autoscroll — which
// reads `scrollHeight` and so forces a synchronous layout — dozens of times per
// painted frame. This buffer defers only the DRAWING: deltas accumulate in a
// plain string and the block is touched once per animation frame.
//
// Measurement is deliberately NOT deferred, and stays with the frame that
// arrived rather than with this buffer: the reply's `reasoningChars` counter and
// its generation window are what a `usage` frame snapshots its baseline from, so
// deferring them would count the buffered tail a second time.
//
// The write also happens later than the frame that requested it, so chronology
// is enforced here: consecutive thinking extends the current reasoning block,
// and anything else appended in between (a tool-call badge, written
// synchronously by its own frame) starts a new one. Reading the block back off
// `blocks` at flush time keeps that order exact.

/** One flow of streamed thinking, as the reply's panel timeline holds it. */
export interface ReasoningBlock {
  kind: 'reasoning'
  text: string
}

/**
 * Any entry of that timeline. A tool badge is opaque here: only its kind is
 * read, and its presence between two deltas is what ends a flow.
 */
export type TimelineBlock = ReasoningBlock | { kind: 'tool'; tool: unknown }

/**
 * The one write: extend the flowing block, or open a new one when the
 * timeline's tail is not thinking.
 */
export function appendReasoning(blocks: TimelineBlock[], text: string): void {
  const last = blocks[blocks.length - 1]
  if (last && last.kind === 'reasoning') last.text += text
  else blocks.push({ kind: 'reasoning', text })
}

/** The frame clock, injectable so the coalescing is testable without a browser one. */
export interface FrameClock {
  schedule: (run: () => void) => number
  unschedule: (handle: number) => void
}

export interface ReasoningBuffer {
  append: (blocks: TimelineBlock[], text: string) => void
  flush: () => void
  readonly pendingChars: number
}

export function createReasoningBuffer({
  schedule = (run: () => void) => requestAnimationFrame(run),
  unschedule = (handle: number) => cancelAnimationFrame(handle),
}: Partial<FrameClock> = {}): ReasoningBuffer {
  // Keyed by the reply's `blocks` array, which keeps its identity through the
  // store's immutable transcript, so a buffered turn cannot be confused with
  // the next one.
  const pending = new Map<TimelineBlock[], string>()
  let frame = 0

  function applyAll(): void {
    if (!pending.size) return
    for (const [blocks, text] of pending) appendReasoning(blocks, text)
    pending.clear()
  }

  function append(blocks: TimelineBlock[], text: string): void {
    const held = pending.get(blocks)
    pending.set(blocks, held ? held + text : text)
    if (!frame) {
      frame = schedule(() => {
        frame = 0
        applyAll()
      })
    }
  }

  /**
   * Draws everything held, now. Called when a reply ends: its thinking must
   * already be in its blocks before anything reads them — session saving and
   * the payload of the next send both do, and neither waits for a frame.
   */
  function flush(): void {
    if (frame) {
      unschedule(frame)
      frame = 0
    }
    applyAll()
  }

  return {
    append,
    flush,
    /**
     * Characters still awaiting a frame. Only the tests read it: it is what
     * lets them assert coalescing happened without a frame clock.
     */
    get pendingChars() {
      let total = 0
      for (const text of pending.values()) total += text.length
      return total
    },
  }
}
