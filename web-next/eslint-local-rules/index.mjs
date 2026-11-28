// The local plugin: the three invariants that a stock ESLint selector cannot
// express. Everything else in the invariant table is a core rule.

import { noForeignStreamReader } from './no-foreign-stream-reader.mjs'
import { privateUseCodePoint } from './private-use-code-point.mjs'
import { requireSanitizer } from './require-sanitizer.mjs'

export const localRules = {
  rules: {
    'no-foreign-stream-reader': noForeignStreamReader,
    'private-use-code-point': privateUseCodePoint,
    'require-sanitizer': requireSanitizer,
  },
}
