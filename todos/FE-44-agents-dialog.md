# FE-44 — Agents dialog: the list, the three verbs, the app-owned agent

## Context

The Agents settings dialog: edit an existing agent (select the targeted model,
set the persona) or create a new one (AGENTS.md, "Modal dialogs"). The rule that
matters most here is the one the Python suite guards: **the frontend never
contains a reserved agent id**. The app-owned agent is recognised by the
`readonly` and `deletable` flags the server sends, both of them data, so the
app-owned Todo builder cannot be drifted by any edit path.

Read before starting: `docs/FRONTEND-MIGRATION.md` §"Modal dialogs" (the Agents
settings dialog: edit an existing agent, create a new one);
`docs/frontend/DESIGN-SYSTEM.md` §1 WorkBench (four agents in the composer's
dropdown; Todo builder is app-owned and read-only apart from its model; the
pencil opens the Agents dialog: list, three verbs acting on the selected row,
save-writes-one-row, dialog stays open; an agent with no model warns beside the
pencil and cannot be sent to); `docs/frontend/MIGRATION-PLAN.md` §5 item 2 and
its exit criterion ("the app-owned agent cannot be drifted by any edit path");
`docs/frontend/ARCHITECTURE.md` §4 (`useAgentModes.js` 1 182 lines →
`store/agents.ts` + `features/settings/AgentsDialog/` +
`shared/domain/agent-rules.ts`); `docs/frontend/API-CONTRACT.md` §2 (Agents: the
four endpoints) and §4 (`agentMode` is required, no server-side default); and the
sources: `web/src/composables/useAgentModes.js` (read the header: one fetch fills
the dropdown, the panels' gray-out, the dialog and every payload's `agentMode`,
and **no cap is spelled in the frontend** — the byte counter, the id pattern and
the tool-iteration floor arrive in the payload's `caps`),
`web/src/components/AgentModesDialog.vue` (804 lines, split per form section),
plus `web/tests/agentModes.test.js`, `agentModesDialog.test.js`,
`agentModesPencil.test.js`.

## Deliver

* `web-next/src/store/agents.ts` — the list from `GET /api/agents`, the
  per-row form state, the add/save/delete mutations, the `caps` as data, and the
  tab's remembered agent (`sessionStorage`, beside the tab's folder, through the
  key FE-19 named).
* `web-next/src/shared/domain/agent-rules.ts` — the verdicts as plain functions:
  `agentCanRun`, `selectedAgentGateReason`, `agentNoModelSentence`, the mode
  hint, the disabled reason. Components render answers, they do not re-derive
  rules.
* `web-next/src/features/settings/AgentsDialog/` — the list, the three verbs
  acting on the selected row (Copy, Delete, Save — as the current dialog names
  them), the per-row form **split per form section** (ARCHITECTURE §4), the
  persona field, the model select, and the caps enforced **as you type**.
* The pencil beside the composer's dropdown opens it (FE-23 left the seam), and
  the dialog **stays open** after a save.
* Save writes **one row**.
* Ported tests: `agentModes.test.ts`, `agentModesDialog.test.tsx`,
  `agentModesPencil.test.tsx`. `agentModesDialog.test.js` is one of the 18 mixed
  files: port its behavioural half, and turn its structural half (it reads
  `src/styles/theme.css`, `package.json`, `src/composables/useAgentModes.js` and
  even `../src/core/agent_modes.py`) into a lint rule or a deliberate drop —
  record which, per MIGRATION-PLAN §8.

## Files touched

`web-next/src/store/agents.ts`, `web-next/src/shared/domain/agent-rules.ts`,
`web-next/src/features/settings/AgentsDialog/**`,
`web-next/tests/{agentModes,agentModesDialog,agentModesPencil}.test.tsx`.

## Rules it must not break

* **No reserved agent id anywhere in the new tree.** The app-owned agent is
  recognised by `readonly` and `deletable`, both server data. This is the
  invariant `tests/test_write_surface_isolation.py` asserts over `web/src`, and
  FE-48 re-points that scan at `web/src` after the promotion — so a literal id
  here would fail the Python suite at cutover.
* No cap is spelled in the frontend: the byte counter, the id pattern and the
  tool-iteration floor come from the payload's `caps`.
* The app-owned agent is read-only **apart from its model**.
* The last-used agent is **tab** state (`sessionStorage`), never `localStorage`,
  never the settings store.
* The composer's warning reads the row's `modelId`/`modelName`, it does not
  re-derive the rule.
* Dialogs keep normal density; no Material class in a selector.

## Depends on

FE-19, FE-23, FE-42.

## Done when

* `npm run test` passes for the three ported suites, same case count as the
  originals.
* `grep -rniE "todo[ _-]?builder" web-next/src` finds no agent **id** literal —
  only UI copy where the current app already has it. State the check in the
  commit body.
* A test proves the app-owned row cannot be renamed or deleted by any path, and
  that its model can be changed.
* The dialog stays open after a save, and one save writes one row.
* `npm run typecheck`, `npm run lint` exit 0.
* One commit made, then this file moved to `todos/done/`.
