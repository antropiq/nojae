// The local plugin: the invariants that a stock ESLint selector cannot express.
// Everything else in the invariant table is a core rule.

import { noAppRegistry } from './no-app-registry.mjs'
import { noForeignStreamReader } from './no-foreign-stream-reader.mjs'
import { oneDiagnosticsTimer } from './one-diagnostics-timer.mjs'
import { oneLspDiagnosticsQuestion, oneLspStatusQuestion } from './one-lsp-question.mjs'
import { oneSeverityCount } from './one-severity-count.mjs'
import { privateUseCodePoint } from './private-use-code-point.mjs'
import { requireSanitizer } from './require-sanitizer.mjs'

export const localRules = {
  rules: {
    'no-app-registry': noAppRegistry,
    'no-foreign-stream-reader': noForeignStreamReader,
    'one-diagnostics-timer': oneDiagnosticsTimer,
    'one-lsp-status-question': oneLspStatusQuestion,
    'one-lsp-diagnostics-question': oneLspDiagnosticsQuestion,
    'one-severity-count': oneSeverityCount,
    'private-use-code-point': privateUseCodePoint,
    'require-sanitizer': requireSanitizer,
  },
}
