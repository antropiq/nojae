import { render } from '@testing-library/react'
import { Global } from '@emotion/react'
import type { SerializedStyles } from '@emotion/react'

/** One rule of an Emotion block, as it reaches the document.
 *
 * The blocks this app writes for surfaces it does not render through React (Monaco's
 * widgets, xterm's viewport) are Emotion's, so what a test can read honestly is what
 * they emit: the selectors and declarations of the style tags they put in the DOM.
 * Reading the source file instead would assert the wording of a template literal,
 * which is the habit the rewrite leaves behind. */
export interface EmittedRule {
  selector: string
  declarations: Record<string, string>
}

export function emotionRules(styles: SerializedStyles): EmittedRule[] {
  const { unmount } = render(<Global styles={styles} />)
  const rules = documentRules()
  unmount()
  return rules
}

/** Every rule the document's own style tags carry right now.
 *
 * The same reading, without rendering anything: what a component puts in `sx`
 * reaches the document as a generated class, and a rule that has to survive (a
 * focus ring, say) is only checkable there. */
export function documentRules(): EmittedRule[] {
  const css = [...document.querySelectorAll('style')].map((tag) => tag.textContent ?? '').join('\n')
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

/** The selectors one rule's list covers. */
function selectorList(rule: EmittedRule): string[] {
  return rule.selector.split(',').map((part) => part.replace(/\s+/g, ' ').trim())
}

/** What the block says about exactly this selector: the declarations of every rule
 * whose list covers it, merged in the order they are written — which is how the
 * browser applies them. `null` when no rule names it at all. */
export function ruleDeclarations(
  rules: readonly EmittedRule[],
  selector: string,
): Record<string, string> | null {
  const matching = rules.filter((rule) => selectorList(rule).includes(selector))
  if (matching.length === 0) return null
  return Object.assign({}, ...matching.map((rule) => rule.declarations))
}
