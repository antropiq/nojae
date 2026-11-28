/**
 * Density.
 *
 * Four surfaces are denser than Material's default, because this is a desktop
 * workstation and the default wastes vertical space on them:
 *
 *   - the workspace tree (one row per file);
 *   - the editor's tab strip;
 *   - the WorkBench tool panel (the MCP and LSP switch lists);
 *   - the editor's status bar.
 *
 * Nothing else opts in. The dialogs, the composer and the conversation keep the
 * normal Material density, so a task that styles one of the four above takes its
 * padding and row heights from here rather than inventing a number. The theme's
 * own `spacing` unit is left at the default, because changing it app-wide is
 * exactly what the dialogs must not inherit.
 */
export const density = {
  /** One row of a dense list: a tree entry, a tab, a switch line. */
  rowHeight: 24,
  /** One row of a normal list, kept here so the two are never guessed. */
  normalRowHeight: 36,
  /** Gap between rows inside one dense strip. */
  rowGap: 4,
  /** Icon drawn inside a dense row. */
  iconSize: 16,
} as const

declare module '@mui/material/styles' {
  interface Theme {
    density: typeof density
  }
  interface ThemeOptions {
    density?: typeof density | undefined
  }
}
