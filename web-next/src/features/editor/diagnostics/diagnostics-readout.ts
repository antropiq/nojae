// The two readings of one diagnostics answer: the counts the status bar shows, and the
// Monaco marker set the code pane draws.
//
// They live here, in the feature, because both are the mapping module's work — one
// `+1`, one severity rule — and the store that holds the answer must not reach into the
// lazy Editor subtree to build them. What the store keeps is the *answer* (`items`,
// keyed by the path it describes); this module turns that one array into the number and
// the squiggles, from one call, so the two cannot disagree.
//
// Both readings are **keyed by the buffer on screen**: an answer about another path is
// read as nothing, which is what stops a field carrying the previous buffer's numbers
// for the tick between a tab switch and the re-application that follows it.
//
// The severity rule is stated once, in `monaco-lsp.ts`: errors and warnings are
// underlined, hints and information are counted only. A hint-only buffer therefore has
// a count and no squiggle, and that is the answer, not a mismatch.

import { useMemo } from 'react'

import {
  diagnosticCounts,
  markersForDiagnostics,
  type DiagnosticCounts,
  type MonacoMarker,
} from '../monaco-lsp'
import type { WireDiagnostic } from '../../../shared/api/schema/lsp'
import { shownOnScreenFor, useDiagnosticsStore } from '../../../store/diagnostics'
import { activeBufferPathOf, useEditorStore } from '../../../store/editor'

/** What one answer says about the buffer on screen: its counts, and the markers for it.
 * `counts` is all zeroes and `markers` is empty when the shown answer describes another
 * path — which is the honest reading, not a verdict. */
export interface DiagnosticsReadout {
  counts: DiagnosticCounts
  markers: MonacoMarker[]
}

/** One answer, both readings, over the same array. An answer that does not describe the
 * buffer on screen is read as nothing. */
export function readoutFor(items: readonly WireDiagnostic[], shown: boolean): DiagnosticsReadout {
  const answer = shown ? items : []
  return { counts: diagnosticCounts(answer), markers: markersForDiagnostics(answer) }
}

/** The readout for whatever buffer is on screen right now.
 *
 * The bar and the code pane both call this, so the number in the strip and the
 * underlines in the pane are one derivation of one answer. The set's identity is stable
 * while the answer is, which is what lets the pane hand it to Monaco on a real change
 * rather than on every re-render.
 */
export function useDiagnosticsReadout(): DiagnosticsReadout {
  const bufferPath = useEditorStore((state) => activeBufferPathOf(state))
  const path = useDiagnosticsStore((state) => state.path)
  const items = useDiagnosticsStore((state) => state.items)
  return useMemo(
    () => readoutFor(items, shownOnScreenFor(path, bufferPath)),
    [items, path, bufferPath],
  )
}
