# FE-26 — Tools dock, MCP and LSP panels, and the focus gutter on Material Icons

## Context

The left column's second panel and the caret column's six marks. The gutter is
decision 3's second casualty: its marks stop being glyphs of the generated
`JetBrains Mono Nerd Icons UI` face and become Material Icons, and that face is
retired. DESIGN-SYSTEM §4.2 gives the one-to-one mapping, and §4.6 records why
the e2e spec that guards the centring must be **rewritten, not deleted**.

Read before starting: `docs/frontend/DESIGN-SYSTEM.md` §4.1 (Material Icons,
**Outlined**, one style), §4.2 (the six-mark table and the centring explanation:
the face was subset from the *Propo* variant so each advance equalled its own
ink; an `SvgIcon` has no advance, so the marks centre by their own bounds once
the `SvgIcon` is the flex item), §4.6 (the three places that assert on the
mechanism); `docs/frontend/MIGRATION-PLAN.md` §7 (the one spec that changes for
a different reason) and §8 (the `workbenchGutter` exception: its structural half
is **dropped, not converted**); `docs/frontend/ARCHITECTURE.md` §2
(`tools/`: `ToolsDock`, `McpPanel`, `LspPanel`, `FocusGutter`); and the sources:
`web/src/components/WorkBenchFocusGutter.vue` (read its header: the gutter is
never hidden, it is where the way back always lives, and there is no size
animation because the target must not move under the cursor),
`web/src/components/WorkBenchToolsDock.vue`, `WorkBenchMcpPanel.vue`,
`WorkBenchLspPanel.vue`, `WorkBenchToolPanel.vue`, plus
`web/tests/workbenchGutter.test.js`, `web/tests/workbenchLspPanel.test.js`,
`web/tests/workbenchDockFold.test.js`, `web/tests/workbenchToolsColumnWidth.test.js`,
`web/tests/hubPanelsCarryWorkspace.test.js`, `web/tests/workbenchBadToolCall.test.js`.

## Deliver

* `web-next/src/features/workbench/tools/FocusGutter.tsx` — the six marks as
  Material **Outlined** icons, using DESIGN-SYSTEM §4.2's mapping:
  `fa-eye` → `Visibility`, `fa-eye_slash` → `VisibilityOff`, `fa-expand` →
  `OpenInFull`, `fa-compress` → `CloseFullscreen`, `fa-chevron_left` →
  `ChevronLeft`, `fa-chevron_right` → `ChevronRight`. No PUA character, no
  generated block, no font import.
* `ToolsDock.tsx`, `McpPanel.tsx`, `LspPanel.tsx` — the two hub panels fed by
  `store/hubs.ts` (FE-21): the switches, the folded summary
  (`MCP 2/3 · LSP 1/2`, from FE-13's `hubsSummary`), the restart button, and the
  route's refusal sentence when it refused this workspace.
* The panels' geometry rule from `web/src/lib/chat-hubs.js`: a hub with no
  declared entry is a panel that **says so**, never one that disappears — an
  unconfigured workspace must not cost the reasoning timeline half its column.
* Rewrite `workbenchGutter.test.js` as a normal component test on the six icons
  (DESIGN-SYSTEM §4.6: "becomes a normal component test on the six icons"). Its
  structural half — the assertion that the generated `BI-UI-GLYPHS` block is
  present — is **dropped, not converted**: a lint rule forbidding a marker that
  nothing writes would enforce nothing (MIGRATION-PLAN §8).
* Ported tests: `workbenchLspPanel`, `workbenchDockFold`,
  `workbenchToolsColumnWidth`, `hubPanelsCarryWorkspace`, `workbenchBadToolCall`.
* Do **not** touch `web/e2e/05-workbench-focus.spec.js`. The rewrite of that spec
  for the new tree happens in FE-29.

## Files touched

`web-next/src/features/workbench/tools/**`,
`web-next/tests/{workbenchGutter,workbenchLspPanel,workbenchDockFold,workbenchToolsColumnWidth,hubPanelsCarryWorkspace,workbenchBadToolCall}.test.tsx`.

## Rules it must not break

* Invariant 11 / decision 3: no private-use code point in this file. The FE-05
  PUA rule must be green, and it is the rule that stops these marks coming back.
* The gutter is never hidden by a state and never by conditional rendering: it is
  the one surface all three focalisations keep, because it is where the way back
  always lives.
* No size animation on a mark: the target must not move under the cursor.
* A bad tool call (`bad: true` on the frame) gets a red badge that is visually
  distinct from a connector's own badge (DESIGN-SYSTEM §2.1). Colour by role
  only.
* The panels carry the workspace in their reads (the current
  `hubPanelsCarryWorkspace` test is the rule).
* The conversation-scoped toggles freeze on the first accepted send (FE-21's
  `locked`) and are never persisted.
* Retiring the face does **not** mean deleting `web/src/fonts/nerd-ui-icons-*.woff2`
  or `tools/nerd_icons.py` yet — that is FE-48.

## Depends on

FE-03, FE-13, FE-21, FE-25.

## Done when

* `npm run test` passes for the six suites.
* `grep -n "u[fF]0" web-next/src/features/workbench/tools/FocusGutter.tsx` finds
  no PUA escape, and pasting one makes `npm run lint` fail (prove it, note it in
  the commit body).
* In a browser: each mark is one `SvgIcon`, each state draws a different one,
  and the mark's box is centred.
* `npm run typecheck`, `npm run lint` exit 0.
* One commit made, then this file moved to `todos/done/`.
