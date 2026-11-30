import { render } from '@testing-library/react'
import { Global } from '@emotion/react'

import { monacoWidgetStyles } from '../../src/features/editor/monaco-theme'

/** One rule of the Monaco widget block, as it reaches the document.
 *
 * The block is Emotion's, so what a test can read honestly is what it emits: the
 * selectors and declarations of the style tags it puts in the DOM. Reading the source
 * file instead would assert the wording of a template literal, which is the habit the
 * rewrite leaves behind. */
export interface EmittedRule {
  selector: string
  declarations: Record<string, string>
}

export function monacoWidgetRules(): EmittedRule[] {
  const { unmount } = render(<Global styles={monacoWidgetStyles} />)
  const css = [...document.querySelectorAll('style')].map((tag) => tag.textContent ?? '').join('\n')
  unmount()

  const rules: EmittedRule[] = []
  for (const chunk of css.split('}')) {
    const [selector, body] = chunk.split('{')
    if (!selector || body === undefined) continue
    const declarations: Record<string, string> = {}
    for (const entry of body.split(';')) {
      const [name, ...rest] = entry.split(':')
      if (!name || rest.length === 0) continue
      declarations[name.trim()] = rest.join(':').trim()
    }
    rules.push({ selector: selector.trim(), declarations })
  }
  return rules
}
