// The phases that mean "a reply is in flight" — every value of the chat store's
// `phase` except 'idle'.
//
// This is the app's **only** copy of that list: a phase added to one copy and not
// another makes the app go quiet mid-turn — the chime rings as though the reply
// had ended, the glyph stops, the composer stays locked. So the app bar, the tab
// title and the end-of-session chime all read this module instead of restating
// the list, and one test asserts every surface answers the same question for
// every phase.
//
// `reconnecting` belongs here as much as the others: the endpoint refused a
// round and the app is waiting to ask again, so the turn is every bit as much in
// flight as one that is thinking.
//
// The two tool phases are the tool loop's own steps, and they are in flight for
// the same reason: a call is submitted and its result is on the way back. They
// are what the app bar's badge distinguishes — the round is neither thinking nor
// answering while a connector works, and reading it as `answering` (which the
// first token of the round had set) would say the opposite of what is happening.
//
// `awaiting_user` is in flight for the same reason though the wait is not the
// endpoint's: the turn is parked on a question the user has to answer, so the slot
// stays held and the composer keeps its lock until they do.

/**
 * Every phase a turn can sit in, including the resting one. The chat store
 * types its `phase` with this, so the store and these predicates cannot name
 * two different vocabularies.
 */
export type ChatPhase =
  | 'idle'
  | 'waiting'
  | 'reasoning'
  | 'answering'
  | 'tool_call'
  | 'tool_result'
  | 'reconnecting'
  | 'awaiting_user'

/** The members of `ChatPhase` that mean a reply is in flight. */
export type ChatPhaseInFlight = Exclude<ChatPhase, 'idle'>

/**
 * The list, as a value, so a surface that walks the phases (a status line, a
 * test) reads it instead of transcribing the union. `satisfies` keeps every
 * entry inside `ChatPhaseInFlight`; the test's own table over `ChatPhase` is
 * what fails the build when a phase joins the union and this list does not.
 */
export const PHASES_IN_FLIGHT = [
  'waiting',
  'reasoning',
  'answering',
  'tool_call',
  'tool_result',
  'reconnecting',
  'awaiting_user',
] as const satisfies readonly ChatPhaseInFlight[]

/**
 * The phase-only half of the verdict, so a surface with no batch state to read
 * (the app bar's pill) asks the *same* question instead of writing the list out.
 */
export function phaseInFlight(phase: ChatPhase): boolean {
  return PHASES_IN_FLIGHT.some((inFlight) => inFlight === phase)
}

/** The half of the chat state this verdict reads — a selector, not the store. */
export type ChatPhaseState = { phase: ChatPhase }

/** The half of the batch state this verdict reads. */
export type BatchActivityState = { active: boolean }

/**
 * "Is an inference in flight right now?", derived from the two states that can
 * own one:
 *
 *   * WorkBench reply — waiting, reasoning, answering or waiting on a refused
 *     endpoint (a batch turn too);
 *   * batch lot — stays busy across the gap between two task turns, which is
 *     when the chat phase is back to 'idle' but a task is still owed.
 *
 * Both the browser-tab glyph and the end-of-session chime read it, so the two
 * can never disagree about which turn just ended. It stays a pure function of
 * the two states rather than importing the stores: the dependency graph stays
 * acyclic (the batch store already reads the chat store) and the rule is
 * testable on its own.
 */
export function inferenceRunning({
  chat,
  batch,
}: {
  chat: ChatPhaseState
  batch: BatchActivityState
}): boolean {
  if (batch.active) return true
  return phaseInFlight(chat.phase)
}
