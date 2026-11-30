// The one Monaco colour scheme, derived from the MUI palette, plus the small Emotion
// block for the DOM widgets Monaco cannot theme.
//
// Monaco's built-in `vs` / `vs-dark` are not used directly: they are Visual Studio's
// colours, and they will not match a Material surface. The app's scheme is therefore
// registered as a *custom* theme over the built-in base of the same colour scheme, so the
// built-in rules stay as the fallback and only the colours the app names are replaced.
//
// Two rules make this the only place colour enters the editor:
//
//   * **The values are read from the theme's CSS variables**, the same variables the
//     React components resolve through a role. A hex literal here would be a second
//     palette, and the drift between the editor and the UI is the bug this module exists
//     to prevent. Those variables carry only the scheme the document is on, so the
//     scheme about to be selected is re-derived from them at that moment — never cached
//     from an earlier one.
//   * **The scheme is re-read, never captured.** The attribute MUI writes is the one
//     the pre-paint script writes, so a MutationObserver on it is the honest
//     listener, and a live editor changes colour without a reload.
//
// The colour variables are only published while a MUI provider is mounted, so the
// fallbacks are the stock Material values this theme is built from: a surface created
// before the provider still gets a Material scheme, never a browser default.

import { css } from '@emotion/react'
import * as monaco from 'monaco-editor'

import { theme } from '../../app/theme'
import { THEME_ATTRIBUTE } from '../../app/pre-paint'
import { colorRoles, type ColorRole } from '../../app/theme/roles'
import { monoFontFamily, monacoThemeName } from './monaco-surface'

/** The two names the app registers, one per scheme. */
export const MONACO_LIGHT_THEME = 'nojae-light'
export const MONACO_DARK_THEME = 'nojae-dark'

/** The Ctrl-hover indicator's class: applied by the pane's own decoration, styled by
 * the block below. Only the underline is drawn, so the mark says "there is a target
 * here" without repainting the code around it. */
export const DEFINITION_LINK_CLASS = 'nojae-definition-link'

const FALLBACK: Record<ColorRole, string> = {
  primary: '#1976d2',
  success: '#2e7d32',
  error: '#d32f2f',
  warning: '#ed6c02',
  info: '#0288d1',
  surface: '#ffffff',
  raised: '#ffffff',
  text: 'rgba(0, 0, 0, 0.87)',
  textMuted: 'rgba(0, 0, 0, 0.6)',
  border: 'rgba(0, 0, 0, 0.12)',
}

// Monaco reads a theme colour through `Color.fromHex`, which understands only
// `#RRGGBB` and `#RRGGBBAA` — and a value it cannot parse does not fail, it becomes
// **red**, in the middle of an otherwise correct scheme. The token rules are stricter
// still: an unparseable foreground throws. Material's palette is half `rgba(...)`, so
// every value is normalised here before it is handed over.
function toMonacoColor(value: string): string {
  const raw = value.trim()
  const hex = raw.match(/^#?([0-9a-f]{3}|[0-9a-f]{4}|[0-9a-f]{6}|[0-9a-f]{8})$/i)
  const digits = hex?.[1]
  if (digits) {
    if (digits.length === 3 || digits.length === 4) {
      return `#${digits
        .split('')
        .map((part) => part + part)
        .join('')
        .toLowerCase()}`
    }
    return `#${digits.toLowerCase()}`
  }
  const rgb = raw.match(
    /^rgba?\(\s*([\d.]+)[\s,]+([\d.]+)[\s,]+([\d.]+)(?:[\s,/]+([\d.]+))?\s*\)$/i,
  )
  if (rgb) {
    const channel = (index: number, scale = 1) =>
      Math.round(Math.min(255, Math.max(0, Number(rgb[index]) * scale)))
        .toString(16)
        .padStart(2, '0')
    return `#${channel(1)}${channel(2)}${channel(3)}${rgb[4] === undefined ? '' : channel(4, 255)}`
  }
  // Nothing parseable: black, which is at least a colour the rest of the scheme sits on.
  return '#000000'
}

/** The same colour at an alpha, for the translucent layers (the selection, the find
 * match, the widget's hover). An existing alpha is multiplied, not replaced, so a role
 * that is already semi-transparent stays semi-transparent. */
function withAlpha(color: string, alpha: number): string {
  const body = color.slice(1, 7)
  const existing = color.length === 9 ? parseInt(color.slice(7, 9), 16) / 255 : 1
  const total = Math.round(Math.min(255, Math.max(0, existing * alpha)) * 255)
    .toString(16)
    .padStart(2, '0')
  return `#${body}${total}`
}

// One role -> the colour the published variable carries, normalised to what Monaco can
// parse, or the stock Material value it would carry.
function resolveRole(role: ColorRole): string {
  const name = theme.getCssVar(colorRoles[role]).slice(4, -1)
  const value = getComputedStyle(document.documentElement).getPropertyValue(name).trim()
  return toMonacoColor(value || FALLBACK[role])
}

/** The colour one role answers with, for anything outside MUI that has to draw what the
 * UI draws — the minimap's slider, for instance. */
export function monacoRoleColor(role: ColorRole): string {
  return resolveRole(role)
}

// The colour map: surfaces, text, the caret, the selection, the ruler's problem
// marks, and the widget chrome. The severity colours are the app's roles, which is
// what makes a squiggle here and a badge in the WorkBench the same red.
function colorMap(): Record<string, string> {
  const paper = resolveRole('raised')
  return {
    'editor.background': paper,
    'editor.foreground': resolveRole('text'),
    'editorGutter.background': paper,
    'editorLineNumber.foreground': resolveRole('textMuted'),
    'editorLineNumber.activeForeground': resolveRole('text'),
    'editorCursor.foreground': resolveRole('primary'),
    'editor.selectionBackground': withAlpha(resolveRole('primary'), 0.25),
    'editor.inactiveSelectionBackground': withAlpha(resolveRole('primary'), 0.15),
    'editor.lineHighlightBackground': withAlpha(resolveRole('text'), 0.04),
    'editor.findMatchBackground': withAlpha(resolveRole('warning'), 0.35),
    'editor.findMatchHighlightBackground': withAlpha(resolveRole('warning'), 0.2),
    'editor.rangeHighlightBackground': withAlpha(resolveRole('primary'), 0.15),
    'editorWhitespace.foreground': withAlpha(resolveRole('text'), 0.16),
    'editorIndentGuide.background1': withAlpha(resolveRole('text'), 0.15),
    'editorIndentGuide.activeBackground1': resolveRole('textMuted'),
    'editorRuler.foreground': resolveRole('border'),
    'editorBracketMatch.background': withAlpha(resolveRole('primary'), 0.15),
    'editorBracketMatch.border': resolveRole('primary'),
    'editorOverviewRuler.border': '#00000000',
    'editorOverviewRuler.errorForeground': resolveRole('error'),
    'editorOverviewRuler.warningForeground': resolveRole('warning'),
    'editorOverviewRuler.infoForeground': resolveRole('info'),
    'editorError.foreground': resolveRole('error'),
    'editorWarning.foreground': resolveRole('warning'),
    'editorInfo.foreground': resolveRole('info'),
    'editorHint.foreground': resolveRole('textMuted'),
    'editorWidget.background': paper,
    'editorWidget.foreground': resolveRole('text'),
    'editorWidget.border': resolveRole('border'),
    'editorSuggestWidget.background': paper,
    'editorSuggestWidget.border': resolveRole('border'),
    'editorSuggestWidget.foreground': resolveRole('text'),
    'editorSuggestWidget.selectedBackground': withAlpha(resolveRole('primary'), 0.15),
    'editorHoverWidget.background': paper,
    'editorHoverWidget.border': resolveRole('border'),
    'editorHoverWidget.foreground': resolveRole('text'),
    'editorMarkerNavigation.background': paper,
    'editorMarkerNavigationError.background': withAlpha(resolveRole('error'), 0.15),
    'editorMarkerNavigationWarning.background': withAlpha(resolveRole('warning'), 0.15),
    'editorMarkerNavigationInfo.background': withAlpha(resolveRole('info'), 0.15),
    'input.background': paper,
    'input.foreground': resolveRole('text'),
    'input.border': resolveRole('border'),
    'inputOption.activeBorder': resolveRole('primary'),
    'list.highlightForeground': resolveRole('primary'),
    'list.activeSelectionBackground': withAlpha(resolveRole('primary'), 0.15),
    'list.activeSelectionForeground': resolveRole('text'),
    'list.hoverBackground': withAlpha(resolveRole('text'), 0.04),
    'scrollbarSlider.background': withAlpha(resolveRole('text'), 0.15),
    'scrollbarSlider.hoverBackground': withAlpha(resolveRole('text'), 0.22),
    'scrollbarSlider.activeBackground': withAlpha(resolveRole('text'), 0.3),
    'minimapSlider.background': withAlpha(resolveRole('text'), 0.1),
    'minimapSlider.hoverBackground': withAlpha(resolveRole('text'), 0.15),
    'minimapSlider.activeBackground': withAlpha(resolveRole('text'), 0.2),
    'textLink.foreground': resolveRole('primary'),
    'textLink.activeForeground': resolveRole('primary'),
    'button.background': resolveRole('primary'),
    'button.foreground': paper,
    'badge.background': resolveRole('primary'),
    'badge.foreground': paper,
    'selection.background': withAlpha(resolveRole('primary'), 0.25),
    focusBorder: resolveRole('primary'),
  }
}

// The token colours. Monaco's built-in grammar scopes are named by their *type*, so
// each one takes a role: a keyword is `primary`, an invalid token is `error`. A later
// palette refinement changes the editor with it, which is the point of addressing
// colour by role here as everywhere else.
const TOKEN_RULES: readonly { token: string; foreground: ColorRole }[] = [
  { token: 'comment', foreground: 'textMuted' },
  { token: 'keyword', foreground: 'primary' },
  { token: 'keyword.modifier', foreground: 'primary' },
  { token: 'storage', foreground: 'primary' },
  { token: 'string', foreground: 'success' },
  { token: 'string.regexp', foreground: 'warning' },
  { token: 'number', foreground: 'warning' },
  { token: 'constant', foreground: 'warning' },
  { token: 'constant.language', foreground: 'warning' },
  { token: 'variable', foreground: 'text' },
  { token: 'variable.predefined', foreground: 'info' },
  { token: 'type', foreground: 'info' },
  { token: 'type.identifier', foreground: 'info' },
  { token: 'identifier', foreground: 'text' },
  { token: 'delimiter', foreground: 'textMuted' },
  { token: 'operator', foreground: 'textMuted' },
  { token: 'tag', foreground: 'primary' },
  { token: 'metatag', foreground: 'info' },
  { token: 'invalid', foreground: 'error' },
]

/** Define the scheme the document is on, derived from the palette it publishes, and
 * answer its registered name.
 *
 * A CSS-variable theme carries only the **active** scheme, so this derives that one and
 * re-defines it under its own name — called before an editor is created and again on every
 * theme flip. That order is what lets a live editor change colour without a reload: the
 * name about to be selected is re-derived first, so a scheme is never painted with the
 * colours of the one that was current when it was last defined. The other name is
 * untouched, and re-derived the same way when it becomes active.
 *
 * Defining a name that already exists replaces its colours, so this is safe to call more
 * than once and cheap enough to call on every change. */
export function defineAppMonacoTheme(): string {
  const light = monacoThemeName() === 'vs'
  const name = light ? MONACO_LIGHT_THEME : MONACO_DARK_THEME
  const colors = colorMap()
  const rules = TOKEN_RULES.map(({ token, foreground }) => ({
    token,
    // Monaco's token colour map wants the digits without the `#`.
    foreground: resolveRole(foreground).slice(1),
  }))
  // The app's scheme sits over the built-in one of the same colour scheme, so it inherits
  // the built-in rules and replaces only the colours it names.
  monaco.editor.defineTheme(name, {
    base: light ? 'vs' : 'vs-dark',
    inherit: true,
    rules,
    colors,
  })
  return name
}

/** The registered name for the scheme the document is on. */
export function appMonacoTheme(): string {
  return monacoThemeName() === 'vs' ? MONACO_LIGHT_THEME : MONACO_DARK_THEME
}

/** Re-derive from the current palette and apply it. A live editor changes colour with
 * this: `setTheme` is Monaco's own hot switch. */
export function applyMonacoTheme(): void {
  monaco.editor.setTheme(defineAppMonacoTheme())
}

// The DOM widgets Monaco cannot theme through a colour map.
//
// There is no framework left to fight here — the old stylesheet existed to undo a
// CSS layer's bare-element rules reaching into Monaco's own DOM — so what is left is
// the three things the browser or the widget itself gets wrong:
//
//   * the box Monaco's widgets and inputs are measured in. The app's baseline puts
//     `border-box` on every element, and Monaco sizes its find field, its `.inputarea`
//     and its scrollbars in content-box terms, so a padding lands *inside* the width
//     it computed and the caret sits behind the widget's edge;
//   * the find widget's buttons, whose `font` shorthand resets the family Monaco's own
//     theme service set for the codicon face — without this the buttons draw a box
//     instead of an arrow;
//   * the Ctrl-hover indicator, which is the pane's decoration, not Monaco's.
//
// Nothing here restates a colour: the widget colours come from the colour map above.
// It is an Emotion `css` block, rendered through MUI's engine by every Monaco surface,
// so it lands in the Editor's lazy chunk beside the editor it protects.
export const monacoWidgetStyles = css`
  .monaco-editor,
  .monaco-editor .inputarea,
  .monaco-editor .find-widget,
  .monaco-editor .find-widget .find-input,
  .monaco-editor .find-widget .button,
  .monaco-editor .suggest-widget,
  .monaco-editor .hover-widget,
  .monaco-editor .monaco-scrollable-element {
    box-sizing: content-box;
  }

  .monaco-editor .find-widget .button,
  .monaco-editor .find-widget .codicon-find-selection {
    font-family: codicon;
  }

  .monaco-editor .${DEFINITION_LINK_CLASS} {
    text-decoration: underline;
    cursor: pointer;
  }
`

/** The one wiring both Monaco surfaces need: the scheme defined and applied for whatever
 * the document says, and re-derived whenever its attribute moves.
 *
 * Returns the disposer. A second call is harmless — the definition replaces itself — but
 * the observer is one per call, so a surface that mounts twice must dispose the first. */
export function ensureMonacoTheme(): () => void {
  defineAppMonacoTheme()
  const observer = new MutationObserver(() => {
    applyMonacoTheme()
    updateMonacoFont()
  })
  observer.observe(document.documentElement, {
    attributes: true,
    attributeFilter: [THEME_ATTRIBUTE],
  })
  return () => observer.disconnect()
}

/** The font family the editor is created with — the theme's own monospace token, so
 * the editor's text and the UI's cannot drift. Read at creation, and re-applied by
 * `updateMonacoFont` when the theme changes under a live editor. */
export function monacoFontOptions(): { fontFamily: string } {
  return { fontFamily: monoFontFamily() }
}

/** Hand the current monospace family to every live editor. Monaco has no global font
 * switch, so this walks the editors it knows about — the code pane and the diff
 * viewer's two panes included. */
export function updateMonacoFont(): void {
  const fontFamily = monoFontFamily()
  for (const editor of monaco.editor.getEditors()) editor.updateOptions({ fontFamily })
}
