import '@testing-library/jest-dom/vitest'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { act, cleanup, fireEvent, render } from '@testing-library/react'

import { Providers } from '../src/app/providers'
import { theme } from '../src/app/theme'
import { colorRoles } from '../src/app/theme/roles'
import { SettingsDialog } from '../src/features/settings/SettingsDialog/SettingsDialog'
import { useSettingsStore } from '../src/store/settings'
import { documentRules, type EmittedRule } from './support/emotion-rules'
import { resetSettings, stubSettingsRoutes } from './support/settings-harness'

// ---------------------------------------------------------------------------
// The servers tree's disclosure arrow, and where the caret is.
//
// Two things are pinned here, and both are interaction principles.
//
// **The ring.** Material draws a focused control as an outline in the primary
// colour. On the bare glyph that opens a server's model list that reads as a stray
// border, so the **colour** is retargeted to the surface it sits on — and only the
// colour. The outline stays, with its width and its offset, and becomes invisible
// against the background behind it; deleting it would take the focus affordance
// with it. And the retarget belongs to that one control: a rule on the theme or on
// the page would silence every focus ring in the app, which is the opposite of what
// the arrow asked for.
//
// jsdom lays nothing out and resolves no `var()`, so a computed-style assertion
// would pass whatever the theme said. The rules are therefore read out of the style
// tags the components emit — the same reading the terminal's and Monaco's surface
// blocks get (`support/emotion-rules`) — which is what actually reaches the document
// rather than a template literal in a source file.
//
// **The caret.** Opening a section must not move it. The arrow is its own control,
// separate from the row's name, so opening a list without editing its server is
// possible — and after the gesture the caret is still on the arrow, whose icon just
// changed under it. The one place the tree *does* move the caret is a model added
// from the listing: its row takes the focus, because the name is already in the
// field and the tree's keyboard position has to agree with it.
// ---------------------------------------------------------------------------

function mountDialog(): void {
  render(
    <Providers>
      <SettingsDialog />
    </Providers>,
  )
  act(() => useSettingsStore.getState().openDialog())
}

/** Let the queued reads answer and the render that follows them land. */
async function flush(): Promise<void> {
  await act(async () => {
    await vi.advanceTimersByTimeAsync(0)
  })
}

function node(testid: string, at = 0): HTMLElement {
  const found = [...document.querySelectorAll<HTMLElement>(`[data-testid="${testid}"]`)]
  const one = found[at]
  if (!one) throw new Error(`no [data-testid="${testid}"] on screen`)
  return one
}

/** The class a generated selector is about: its first token, minus the state
 * suffix it carries. `css-1x-MuiButtonBase-root-MuiIconButton-root.Mui-focusVisible`
 * is that button's class, in the focus state. */
function ownerClass(selector: string): string {
  const head = selector.split(/\s+/)[0] ?? ''
  return head.replace('.Mui-focusVisible', '').replace(/^\./, '')
}

/** The focus rules this element's own classes carry, in the order the document
 * states them. The browser applies them in that order, so the last rule holding a
 * declaration is the one that wins. */
function ringRules(element: HTMLElement): EmittedRule[] {
  const classes = [...element.classList]
  return (documentRules() as EmittedRule[]).filter(
    (rule) =>
      rule.selector.includes('.Mui-focusVisible') && classes.includes(ownerClass(rule.selector)),
  )
}

/** What the document finally says about this element's focus ring. The property
 * names are the ones CSS spells, kebab-case, because that is what the style tags
 * carry. */
function ringFor(element: HTMLElement): Record<string, string> {
  return Object.assign({}, ...ringRules(element).map((rule) => rule.declarations))
}

beforeEach(() => {
  vi.useFakeTimers()
  resetSettings()
  stubSettingsRoutes()
})

afterEach(() => {
  cleanup()
  vi.useRealTimers()
  vi.unstubAllGlobals()
})

describe('the servers-tree disclosure arrow', () => {
  it('retargets the focus colour to the surface it sits on', async () => {
    mountDialog()
    await flush()

    const arrow = node('tree-server-disclosure')
    const ring = ringFor(arrow)
    // The theme's own surface variable, not a hard-coded colour: the ring has to
    // match the card in light and dark alike, which is the only way it stays
    // invisible in both.
    expect(ring['outline-color'], 'the arrow carries a focus rule of its own').toBe(
      theme.getCssVar(colorRoles.surface),
    )
  })

  it('keeps the focus outline — the ring is hidden, never removed', async () => {
    mountDialog()
    await flush()

    const arrow = node('tree-server-disclosure')
    const ring = ringFor(arrow)
    // Deleting the outline would take the focus affordance with it; only its
    // colour is negotiable here, so the rest of the theme's ring still stands on
    // this element, at the width and the offset that make it a ring anywhere.
    expect(ring['outline-style']).toBe('solid')
    expect(ring['outline-width']).toBe('2px')
    expect(ring['outline-offset']).toBe('2px')
    // And no rule on this element takes the outline away outright.
    for (const rule of ringRules(arrow)) {
      expect(rule.declarations.outline).not.toBe('none')
      expect(rule.declarations.outline).not.toBe('0')
      expect(rule.declarations['outline-width']).not.toBe('0')
    }
  })

  it('narrows the change to the arrow: no app-wide focus-ring removal', async () => {
    mountDialog()
    await flush()

    // The other glyph button in the same toolbar keeps the theme's ring: the colour
    // is retargeted only where a control needs it.
    const other = node('servers-add')
    expect(ringFor(other)['outline-color']).toBe(theme.getCssVar(colorRoles.primary))

    // The token may be retargeted only where a control needs it. A `:root`, `html`
    // or `body` redefinition — or a rule on the dialog itself — would silence every
    // focus ring in the app, which is the opposite of what the arrow asked for, so
    // every rule that recolours the ring has to be a component layer's own.
    const recoloured = (documentRules() as EmittedRule[]).filter(
      (rule) => rule.declarations['outline-color'] === theme.getCssVar(colorRoles.surface),
    )
    expect(recoloured.length).toBeGreaterThan(0)
    for (const rule of recoloured) {
      expect(rule.selector).toMatch(/^\.css-.*MuiIconButton-root\.Mui-focusVisible$/)
    }
    // And the arrow is the only IconButton in the dialog with one: its two toolbar
    // siblings keep the theme's ring.
    for (const testid of ['servers-add', 'servers-delete']) {
      expect(ringFor(node(testid))['outline-color']).toBe(theme.getCssVar(colorRoles.primary))
    }
  })
})

describe('where the caret is around a disclosure', () => {
  it('stays on the arrow when it opens, and when it closes', async () => {
    mountDialog()
    await flush()

    const arrow = node('tree-server-disclosure')
    arrow.focus()
    expect(document.activeElement).toBe(arrow)

    // The keyboard gesture: the icon under the caret is replaced by the open arrow
    // and the model rows appear, but the caret does not move — not to the body, and
    // not into the list it just grew.
    fireEvent.click(arrow)
    await flush()
    expect(node('tree-server-models').textContent).toContain('alpha')
    expect(document.activeElement).toBe(arrow)

    fireEvent.click(node('tree-server-disclosure'))
    await flush()
    expect(document.querySelectorAll('[data-testid="tree-server-models"]')).toHaveLength(0)
    expect(document.activeElement).toBe(node('tree-server-disclosure'))
  })

  it('opens a list without selecting its server', async () => {
    mountDialog()
    await flush()

    // One control doing both would make "open without editing" impossible, which is
    // why the arrow and the name are two buttons — and why the caret's landing point
    // is the arrow's own gesture, not the row's.
    fireEvent.click(node('tree-server-disclosure'))
    await flush()
    expect(useSettingsStore.getState().selectedServerId).toBeNull()
    expect(useSettingsStore.getState().serverDraft).toBeNull()
  })

  it('lands the caret on a model row when the listing adds one', async () => {
    mountDialog()
    await flush()
    act(() => {
      useSettingsStore.getState().selectServer(1)
      useSettingsStore.getState().toggleServerExpanded(1)
    })
    await flush()

    // The name is already in the field, so focusing the row is what makes the tree's
    // keyboard position coherent and lets Tab walk into the form from there.
    act(() => {
      useSettingsStore.setState({ focusTreeRowId: 10 })
    })
    await flush()

    const row = node('tree-model-name')
    expect(document.activeElement).toBe(row)
    // The ask is spent: a flag left standing would re-steal the caret on the next
    // render of the row.
    expect(useSettingsStore.getState().focusTreeRowId).toBeNull()
  })
})
