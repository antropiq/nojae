# Migration plan

Six phases. Each ends with something checkable, and no phase starts before the
one before it passes its own exit criteria.

## 0. Ground rules

**Parallel tree, clean cutover.** Decision 8: no continuity requirement. The
rewrite lives in `web-next/` and `web/` stays untouched and running until the
cutover. This is not a compromise — it is what makes the e2e gate (§7) usable,
because the old app keeps working while the new one is built.

**No mixed framework.** Vue and React share no runtime, no state model and no
rendering model. There is no component-by-component bridge and no attempt to run
both in one bundle. The unit of migration is a **feature**, delivered whole.

**No JavaScript in the new tree.** `web-next/src` is `.ts` and `.tsx` only. A
transitional `.jsx` file is how a rewrite ends up half-done two years later.

**The old code is the specification.** Every phase reads the current file's
comments first. They record *why* — the invariants, the traps, the reasoning
behind a number. That commentary is the most valuable asset in `web/` and it is
the reason a rewrite can preserve behaviour it never re-tests.

**Design is frozen at the principle level.** Decision 1. A phase may not change
what a control does or what a message says. It may change how it looks entirely.

## 1. Phase 0 — Foundation

Nothing user-visible. The scaffold everything else stands on.

Deliverables:

1. `web-next/` created: `package.json`, `vite.config.ts`, `vitest.config.ts`,
   `tsconfig.json`, `eslint.config.mjs`, `prettier` config, `index.html`.
2. React 19 + MUI v9 + Emotion installed and rendering an empty shell.
3. `tsc --noEmit` wired into `build`, and passing.
4. The MUI theme with both colour schemes, `colorSchemeSelector: 'data-theme'`,
   and the pre-paint script ported.
5. `@picocss/pico` **absent** from the dependency tree. Decision 4.
6. The terminal Nerd face and the reduced `nerd-fonts.css` imported, and prompt
   glyphs verified to render in a test page. The other two faces are **not**
   ported — decision 3 retires them.
7. The icon decision proven, not assumed: `material-icon-theme` consumed through
   a generated module, and the resulting **bundle size measured**. This is a
   Phase 0 exit criterion because it is the one open risk in decision 3
   (DESIGN-SYSTEM §4.3) and finding it in Phase 3 is expensive.
8. `shared/api/client.ts` with the transport-only retry rule, and the
   `QueryClient` configured around it.
9. `shared/stream/` with the frame union and the SSE reader, ported from
   `useChat.js`'s parsing half.
10. The local ESLint rules (ARCHITECTURE §6) written and unit-tested, including
    the PUA-range rule.
11. The `data-testid` convention (§7.1) written down and applied to the shell.

**Exit criteria**

- `npm run build` runs `tsc --noEmit` and succeeds.
- `npm run lint` succeeds with the local rules active, and a deliberate
  violation of each rule fails it.
- The shell boots against the real backend, `/api/health` answers, and the
  connection indicator reflects it.
- Light and dark both switch without a reload and without a flash, on MUI's
  default palettes.
- The terminal's Nerd glyphs render; ordinary Latin text is unaffected.
- The generated file-icon module exists and its contribution to the built bundle
  is measured and recorded. If it cannot be kept small, the fallback in
  DESIGN-SYSTEM §4.3 is chosen **here**, not in Phase 3.

## 2. Phase 1 — Port `shared/` to TypeScript

The 22 `lib/*.js` files, 1 986 lines, are pure functions with no Vue in them.
This is the only genuinely portable code in the frontend, and porting it first
buys a trust base for everything after.

Order inside the phase, cheapest and most depended-on first:

| Group | Files |
|---|---|
| Domain rules | `fuzzy-match`, `path-location-policy`, `search-scope`, `editor-keys`, `editor-facts`, `tree-menu`, `chat-hubs`, `inference-state` |
| Icons | `file-icons` — **rewritten, not ported.** The three-table lookup and the `hasOwn` guard are kept; the values become SVG. See DESIGN-SYSTEM §4.3. |
| Render | `markdown`, `markdown-preview`, `hljs`, `mermaid`, `markedKatexBrackets`, sanitiser |
| Stream helpers | `reasoning-buffer`, `reasoning-lines`, `reasoning-window` |
| Misc | `clipboard`, `tab-strip-wheel` |
| API | `api-fetch` → `shared/api/client.ts` (already started in Phase 0) |

The tests for these files port almost unchanged: `fuzzy-match.test.js`,
`pathLocationPolicy.test.js`, `searchScope.test.js`, `editorKeys.test.js`,
`editorFacts.test.js`, `reasoningBuffer.test.js`, `reasoningLines.test.js`,
`reasoningWindow.test.js`, `markdownPreview.test.js`,
`markdownControlTokens.test.js`, `monacoLanguageMap.test.js`, `chatHubs.test.js`
and friends. They test pure functions, so the framework does not appear in them.

**Exit criteria**

- Every ported module has its test file ported and passing.
- `shared/` has no React import anywhere.
- No `any` in `shared/` except at a documented boundary.

## 3. Phase 2 — WorkBench

The default tab and the one that carries the app's value. It is also the hardest:
streaming, the composer, the hubs, the meters. It goes first on purpose — the
socle has to be proven against the hardest case, not against a settings form.

Sub-deliverables, in build order:

1. **Stores**: `chat`, `composer`, `batch`, `hubs`, `session`.
2. **Conversation rendering**: `MessageList`, `MessageCard`, `MarkdownStream`,
   `CopyChip`, `ImageLightbox`. The streaming rules from ARCHITECTURE §3.4 apply
   here and nowhere else matters as much.
3. **Composer**: draft, images, the enter toggle, Stage, the staged strip, the
   prompt-helper bullets, Save/Load conversation.
4. **Reasoning panel** and the tool panel: `ToolsDock`, `McpPanel`, `LspPanel`,
   `FocusGutter`.
5. **Meters**: `SessionClock`, `StatBadges`, `GaugeBar`. The wait-exclusion rule
   is the subtle one — the clock excludes endpoint waits, the turn's span keeps
   them, tok/s holds either way.
6. **Batch mode**: the dialog, the progress bar, the relaunch waits, the pinned
   agent.
7. **The caret column** and the splitter.

Tests to port in this phase: `chatLifecycle`, `chatFlush`, `chatStaging`,
`chatImagesPerMessage`, `chatEditGroup`, `chatBadToolCallFrames`,
`chatEndpointWaitLine`, `chatReconnectingPhase`, `chatTurnCarriesWorkspace`,
`composerEnterToggle`, `composerModelGate`, `workbenchStagedStrip`,
`workbenchMessageCopy`, `workbenchBadToolCall`, `workbenchGutter`,
`workbenchLspPanel`, `workbenchDockFold`, `workbenchToolsColumnWidth`,
`sessionStats`, `sessionSound`, `batchRetries`, `batchPrefixDropdown`,
`brandRunningLine`, `appBarConnectionOnSwitch`, `useChatLayoutFocus`,
`useWorkspaceSwitch`, `useAppShellRetry`, `apiFetchRetry`.

**Exit criteria**

- The WorkBench is usable end to end against a real endpoint: send, stream,
  pause, stop, tool loop, reconnecting, restart conversation.
- The meters match the old app on the same conversation.
- No file over 1 000 lines.
- The Editor chunk is **not** downloaded: verified by reading the built chunk
  graph, not by assertion in a test.

## 4. Phase 3 — Editor

The largest volume, but the most compartmentalised, so it parallelises.

Sub-deliverables:

1. **Stores**: `editor` (buffers, tabs, cursor memory), `notices`.
2. **Tree**: `x-tree-view` + virtualisation, the SVG `file-icons`, the context
   menu, git status badges, create / rename / delete / move-batch, the reveal
   wiring.
3. **Buffers**: `TabStrip`, `EditorArea`, `MonacoEditor`, `MonacoDiffViewer`,
   the diff-against-last-commit save.
4. **Terminal**: `EditorTerminal`, the fold, the header with pid / path / state,
   renew and kill.
5. **Diagnostics**: the status bar, the triggers, the overview ruler, the
   honest `analysing…` / `no problems` / `no server claims this file` states.
6. **Search and QuickOpen**, the move dialog, the notice stack.
7. **LSP wiring** — `lib/monaco-lsp.js` ported, and the rule that a server off
   in the Tools panel is dead here too.

Tests to port: `useEditorWrite`, `useEditorWriteMatrix`, `useEditorFilesSave`,
`useEditorFilesDiff`, `useEditorFilesPreview`, `useEditorMove`,
`useEditorRename`, `useEditorStatus`, `useEditorMode`, `useEditorNotices`,
`useEditorLsp`, `useWorkspaceTreeCommands`, `useWorkspaceTreeCreate`,
`workspaceTreeMenu`, `workspaceInterface`, `editorStatusBar`,
`editorTabStripShape`, `editorTabTreeRefresh`, `editorTerminalFold`,
`editorTerminalSurface`, `editorChordWiring`, `editorRevealWiring`,
`editorDiagnostics`, `editorDiagnosticsTriggers`, `editorLspWiring`,
`monacoEditorLsp`, `monacoLsp`, `monacoLspUri`, `monacoDiagnostics`,
`monacoRevealClamp`, `quickOpenDialog`, `searchDialog`, `useWorkspaceSearch`,
`useQuickOpen`, `terminalWorkspace`, `hubPanelsCarryWorkspace`,
`useWorkspaceSession`, `tabStripWheel`.

**Exit criteria**

- Both tabs are mounted at once and switching preserves buffers, tree state and
  the live terminal session (ARCHITECTURE §8).
- The status bar's three diagnostic states are distinguishable and honest.
- Editor writes are refused while a reply streams, and the lint rule that
  enforces browser-only writes is active.
- Monaco and xterm load only inside the lazy subtree.

## 5. Phase 4 — Dialogs

Form-heavy, and the most mechanisable part once the theme exists. Deliberately
last: it is the lowest-risk surface, and putting it here means the risky phases
got the attention first.

1. **Settings**: servers, models, inference properties, workspace, boot flags,
   the auto-save behaviour, the API-key field, the disclosure focus behaviour.
2. **Agents**: the list, the three verbs, the per-row form, the app-owned
   read-only Todo builder, the caps enforced as you type.
3. **Connector wizard**: catalogue, connection, scan, propose, prepare.
4. **Registration memory dialog** and the memory bullets.

Tests to port: `settingsServersReadFailure`, `settingsAutoSave`,
`settingsWorkspaceFileNote`, `settingsDisclosureFocus`, `agentModes`,
`agentModesDialog`, `agentModesPencil`, `promptHelpers`,
`connectorWizardDialog`, `connectorWizardButtons`, `connectorWizardRules`.

**Exit criteria**

- Every settings change is live the moment it saves, matching the current app;
  only boot flags still need a restart.
- The app-owned agent cannot be drifted by any edit path.

## 6. Phase 5 — Cleanup and cutover

1. Delete `web/` and promote `web-next/` to `web/`.
2. Confirm no reference to `pico` remains anywhere in `web/src`.
3. Confirm `theme.css` and `monaco-pico.css` are gone.
4. Confirm decision 3 landed: `tools/nerd_icons.py`, `tests/test_file_icons.py`,
   `web/src/fonts/nerd-icons-*.woff2` and `nerd-ui-icons-*.woff2` are deleted,
   and `nerd-fonts.css` carries only the four terminal faces. `OFL.txt` and the
   root `NOTICE` still cover the four files that remain.
5. Update the three Python tests that scan the frontend — see §6.1, and do it in
   the same change as the promotion, because they only break at this moment.
6. Update `README.md` (the "Vue 3 in front" line) and — if you authorise it —
   `AGENTS.md`, which is user-owned and will not be touched without that.
7. Re-run the full Python suite once, since the e2e specs drive the real app —
   and note that it is one file shorter than today.

**Exit criteria**

- `npm run build`, `npm run lint`, `npm run test`, `npm run test:e2e` all green.
- `tsc --noEmit` covers `src`, `tests` and `e2e`. Today it reaches only the 54
  `.js` files in `src/`; the target covers the whole tree. That single number is
  the cleanest measure of whether this effort succeeded.
- No file in `web/src` exceeds 1 000 lines.

### 6.1 The Python suite scans the frontend — it must be updated at cutover

Not obvious, and it will not fail until the day `web-next/` becomes `web/`.
Three Python test files read frontend sources as text and hard-code the current
shape of them:

| File | What it assumes | What breaks |
|---|---|---|
| `tests/test_file_icons.py` | the icon mapping, the woff2 subsets and the `unicode-range` coexist | deleted outright with the generator (§6, item 4) |
| `tests/test_write_surface_isolation.py` | 22 literal `web/src/...` paths, `.js`/`.vue`/`.css`/`.json` suffix filters, and exact expected file lists such as `["web/src/composables/useConnectorWizard.js"]` | every scan returns nothing, and the assertions that compare a scan to a fixed list fail |
| `tests/test_workspace_acceptance.py` | `client_source_files()` filters to `.js` and `.vue` under `web/src` | the filter matches no `.ts`/`.tsx` file, and three invariant tests then pass **vacuously** |

The last one is the dangerous case. `test_both_tab_keys_are_held_in_session_storage`
asserts `keys == {"WORKSPACE", "AGENT"}` over the scanned set, so an empty scan
fails — good. But `test_no_browser_wide_storage_holds_a_tab_key` asserts the
offender list is empty, so an empty scan **passes while checking nothing**. The
invariant it guards (per-tab state never in `localStorage`) would silently stop
being enforced.

Action, part of Phase 5, item 5 above:

1. Re-point the three files at the new tree and the `.ts`/`.tsx` suffixes.
2. Give every source-scanning helper a **non-empty guard** — the
   `assert scanned, "the scan found nothing to scan"` line already in
   `test_write_surface_isolation.py:726` is the right pattern, and the other two
   files lack it. Without that guard, a rename turns an invariant test into a
   no-op that reports success.
3. Re-check the expected-path literals: they name composables and `.vue`
   components that will have different names in the target layout
   (ARCHITECTURE §2).

This is the same failure mode decision 5 exists to fix, on the other side of the
repo. It is not in scope to convert these scans to lint rules — they guard
backend-facing invariants and reading source is arguably right for them — but the
vacuous-pass risk is in scope, and the guard is two lines per file.

## 7. The e2e gate

Decision 6. The 14 Playwright specs are the non-regression gate, and they are the
reason a rewrite of this size is tractable at all: they drive the app through the
DOM and do not care whether Vue or React produced it.

| Spec | Guards |
|---|---|
| `01-app-boot` | the shell, the theme, the connection indicator |
| `02-editor-write` | the write path, and that it is browser-only |
| `03-workspace-switch` | the per-tab workspace, and the no-URL rule |
| `04-agent-modes` | the four agents, the pencil, the model gate |
| `05-workbench-focus` | the caret column, panel visibility |
| `06-tree-search` | search answering for the same file set as the tree |
| `07-quick-open` | fuzzy open |
| `08-editor-lsp` | definition, hover, references, and the shared-server rule |
| `09-workbench-message-copy` | the per-reply copy button |
| `10-composer-enter-toggle` | the Enter/Shift+Enter swap and its persistence |
| `11-two-tabs` | two tabs, two folders, one address |
| `12-staged-messages` | the staged strip as one turn, the six-image cap |
| `13-connector-wizard` | the whole wizard flow |
| `14-editor-diagnostics` | the honest status bar and the underlines |

They will need editing during the rewrite — selectors, and the class names they
assert on. To keep that editing mechanical, the specs target `data-testid`
instead of classes or text where text is fragile. The convention is defined in
§7.1 and lands in Phase 0, before any feature is written.

**One spec changes for a different reason.** `05-workbench-focus` asserts that the
gutter marks are glyphs of the `JetBrains Mono Nerd Icons UI` face and that each
is centred on its own ink. Decision 3 moves those marks to Material Icons, so the
mechanism it describes no longer exists. The spec is **rewritten to assert the
behaviour** — one icon per mark, a different icon per state, the mark centred in
its box — not deleted. This is the intentional change §7 requires to be recorded,
and DESIGN-SYSTEM §4.6 is that record.

**Three measurements in `04-agent-modes` measured Pico, and are re-expressed.**
Decision 4 removes Pico, and these three rows only held because of a rule it
injected:

| Old assertion | Why it cannot survive | What the spec says now |
|---|---|---|
| the Agents toolbar's glyph buttons are 36 px **circles** with `border-radius: 50%` | Pico's `[role="group"] button { width: auto }` outranked the app's own icon-button width and drew an ellipse; the case existed to catch that collision. There is no Pico here, and MUI's `IconButton` is square by construction. | The toolbar holds exactly its two verbs, and four while a delete is pending — counted by role, which is what a reader can act on. |
| the composer's agent select is as **tall** as the icon button beside it | Pico's `input-group` forced every control in the row to one height. | The select and the pencil are children of `composer-actions-left`, in order, left of the bullets — asserted in the DOM as well as by geometry. |
| the pencil and the select share a **top edge** | A consequence of the same forced height. MUI centres a row's items, and a `NativeSelect` and an `IconButton` are not the same height. | They share the row's centre band, which is what "one line" means when the row centres; a control that moved to a second line still fails it. |

No claim about what the user can do was dropped: the four agents, the pencil, the
model gate, the three verbs, save-writes-one-row and the dialog staying open are
all still asserted, and the geometry rows above are the only ones re-expressed.

**Rule:** a spec is never deleted to make the suite pass. If a spec fails and the
behaviour it guards was intentionally changed, that is a decision to record here,
not a test to remove.

### 7.1 The `data-testid` convention

The current specs reach into Pico's markup and into class names from
`theme.css`. Both disappear by design, so the new tree needs hooks that survive a
restyling.

Shape: `<feature>-<role>[-<qualifier>]`, kebab-case, on the element the user
acts on or the element whose state is asserted.

```tsx
<button data-testid="composer-send" …>
<button data-testid="composer-stage" …>
<div  data-testid="composer-staged-strip" …>
<li  data-testid="staged-message-2" …>        // ordinal qualifier
<button data-testid="tree-rename" …>
<div  data-testid="statusbar-problems" …>
<button data-testid="terminal-fold" …>
```

Four rules:

1. **Names describe the user's word, not the implementation.** `composer-stage`,
   not `btn-stage-3`. The button is labelled *Stage* in the UI, so the id says
   *stage*. This is what lets the id survive a component split.
2. **Never a Material class.** No `.MuiButton-root`, no generated `Mui-` id. MUI's
   class names are internal API and will change between minor versions.
3. **Prefer role + name; add a testid only where that is ambiguous.** A dialog
   with one *Save* button needs no testid. A row list with one *Save* per row
   does. This keeps the attributes off the majority of the markup.
4. **A testid is a contract with the e2e suite.** Renaming one means editing the
   specs in the same change, and that is the point: the rename becomes visible
   instead of silently turning an assertion into a no-op.

Unit tests follow the same convention, so a component's Testing Library queries
and its e2e spec use the same names. The convention as contributors see it, with
the ids the shell already uses, is [TESTIDS.md](TESTIDS.md).

## 8. Test-suite triage

90 unit test files. The two obvious groups overlap, so the triage is four fates,
counted from the tree rather than estimated:

| Fate | Count | How it was counted |
|---|---|---|
| **Ported nearly as-is** | 36 | Neither `mount(` nor `readFileSync` |
| **Rewritten** | 27 | `mount(` only — same intent, Testing Library body |
| **Converted to ESLint rules** | 9 | `readFileSync` only — pure source-structure assertions |
| **Split in two** | 18 | Both `mount(` and `readFileSync` |

The 18 in the last row are the interesting ones and the ones most likely to be
mishandled. A file like `agentModesDialog.test.js` mounts the dialog to check
behaviour **and** reads `src/styles/theme.css`, `package.json`,
`src/composables/useAgentModes.js` and even `../src/core/agent_modes.py` to
check structure. Porting it whole carries the source-reading habit into the new
suite; deleting the source-reading half loses a real invariant. Each of the 18
needs its behavioural half ported and its structural half turned into a lint
rule or a deliberate drop.

The 27 that read source text (9 + 18) are the ones to think about, because their
*intent* is good and their *mechanism* is bad. `editorDiagnosticsSweep.test.js` asserts that no file
contains `EventSource`, `WebSocket` or `getReader(`. That is an architectural
rule worth enforcing. Reading files as strings to enforce it is not: it survives
no rename, it reports no line number, and it runs at test time rather than at
write time.

The conversion is one-to-one with the rules in ARCHITECTURE §6. Three of them need
a small hand-written plugin; that plugin gets a normal unit test.

**One exception, created by decision 3.** The structural half of
`workbenchGutter.test.js` asserts that the generated `BI-UI-GLYPHS` block is
present in the component. There is no generated block in the target, so that half
is **dropped, not converted** — a lint rule forbidding a marker that nothing
writes would enforce nothing. Its behavioural half ports, and the centring
behaviour it was protecting moves to the rewritten e2e spec (§7). The counts in
the table above are unchanged: this file was already in the "split in two" bucket.

**Do not port the 27 as-is.** That is the single most tempting shortcut in this
plan and it would carry the worst habit of the current suite into the new one.

## 9. Risks, ranked

1. **The streaming path.** The transcript mutates in place today and coalesces
   rendering. A literal port renders nothing, and a wrong fix re-renders the whole
   conversation per token. Mitigation: ARCHITECTURE §3.4, and verification in
   e2e rather than unit tests.
2. **Underestimating the re-skin.** 40 components, 4 902 lines of CSS, and
   decision 1 says rebuild rather than port. This is the largest single work
   item and it is not a React problem.
3. **Losing an invariant that was only in a comment.** The current code documents
   its traps well — the wait-exclusion rule for the clock, `took` vs `waited`,
   `contextTokens` being the final round and not a sum, the absent-not-stale
   status fields. Mitigation: each phase starts by reading the old file's
   comments, and the invariants list (ARCHITECTURE §5) is the checklist.
4. **The contract drifting anyway.** Zod validates shape, not meaning. A field
   that changes semantics without changing type passes. Mitigation: API-CONTRACT
   §6 keeps OpenAPI generation as the stated end state.
5. **Monaco and xterm regressions.** Both are integration-heavy and hard to unit
   test. Mitigation: specs `02`, `08`, `14` and the `monaco*` tests are the net.
6. **The file-icon swap.** Decision 3 replaces a working, tested icon pipeline
   with a dependency whose bundle behaviour is unproven for this app, on a surface
   (the tree) where the icons carry real meaning. Mitigation: it is a Phase 0 exit
   criterion with a named fallback, so the risk is retired before any tree code is
   written.

## 10. Out of scope for this effort

Stated so they are not mistaken for omissions:

- Any UX change beyond the visual language. Decision 1.
- Backend changes, including adding `response_model`. Deferred to API-CONTRACT
  §6.
- **Refining the colour palette.** Decision 9: MUI's stock light and dark
  palettes ship as-is. A palette is a design decision with no dependency on the
  rewrite, and doing it now would block Phase 2 on something that can be changed
  in an afternoon later. The theme must therefore be written so that colour is
  only ever reached through a role (§DESIGN-SYSTEM 2.1) — that constraint is what
  makes the deferral safe rather than debt.
- Monaco using a Nerd Font face. Decision 3 settles it: Monaco renders text and
  keeps plain JetBrains Mono (DESIGN-SYSTEM §4.5).
- Routing and deep links. ARCHITECTURE §7 explains why this is deliberate.
- Mobile or narrow-viewport layouts. The app is scoped to a single local user on
  a desktop.
