import type { Theme, ThemeCssVar } from '@mui/material/styles'

/**
 * The semantic colour roles.
 *
 * A component never asks for a colour: it asks for a role, and the role answers
 * with the Material token that carries it. That indirection is what makes a
 * later palette refinement a change to this folder and to nothing else.
 *
 * | Role | Answers |
 * | --- | --- |
 * | `primary` | the running indicator, the active tab, the primary action |
 * | `success` | a tool result that came back ok, a clean git status |
 * | `error` | a failed tool result, a bad tool call badge, a real defect |
 * | `warning` | an agent with no model, a hub that failed to start |
 * | `info` | reasoning output, the reconnecting line |
 * | `surface` | the page behind everything |
 * | `raised` | conversation cards, panels, the tree, the terminal |
 * | `text` / `textMuted` | body copy and the quiet line beside it |
 * | `border` | the rule between two surfaces |
 *
 * A bad tool call and a connector's own failure must not end up the same red:
 * the first is `error`, the second is `warning`.
 *
 * `surface` and `raised` answer with the two background tokens. The light scheme
 * gives them the same colour, so the level between a page and its cards is carried
 * by elevation and by `border`; the dark scheme gives them two Solarized tones.
 *
 * The values are CSS custom properties rather than colours, so a surface that
 * is not rendered by React — an editor colour scheme, a canvas drawing — can
 * read the same tokens instead of copying values.
 */
export const colorRoles = {
  primary: 'palette-primary-main',
  success: 'palette-success-main',
  error: 'palette-error-main',
  warning: 'palette-warning-main',
  info: 'palette-info-main',
  surface: 'palette-background-default',
  raised: 'palette-background-paper',
  text: 'palette-text-primary',
  textMuted: 'palette-text-secondary',
  border: 'palette-divider',
} as const satisfies Record<string, ThemeCssVar>

export type ColorRole = keyof typeof colorRoles

/** The CSS custom property a role resolves to, for use in a style value. */
export function roleColor(theme: Theme, role: ColorRole): string {
  return theme.getCssVar(colorRoles[role])
}
