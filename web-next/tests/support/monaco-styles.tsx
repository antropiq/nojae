import { emotionRules, type EmittedRule } from './emotion-rules'
import { monacoWidgetStyles } from '../../src/features/editor/monaco-theme'

/** One rule of the Monaco widget block, as it reaches the document.
 *
 * The reading is the shared one (`support/emotion-rules`): what a test can assert
 * honestly about a block Emotion emits is the style tags it puts in the DOM. */
export function monacoWidgetRules(): EmittedRule[] {
  return emotionRules(monacoWidgetStyles)
}

export type { EmittedRule }
