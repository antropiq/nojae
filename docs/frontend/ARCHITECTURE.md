# Target architecture

How the rewritten frontend is organised, where state lives, and which rules are
enforced by tooling rather than by review.

## 1. The three-layer split, kept

The current frontend separates three things, and that separation is one of its
best features. It survives unchanged in shape:

```
current                     target
───────                     ──────
lib/*.js          →         shared/domain, shared/render, shared/api   pure functions
composables/*.js  →         store slices + queries + hooks             state and I/O
components/*.vue  →         features/**/*.tsx                          rendering
```

What changes is *how* the middle layer is cut. Today a composable is a singleton
holding both the HTTP calls and the UI state of a whole screen. In the target,
those two responsibilities go to different tools, because they are different
kinds of state.

## 2. Folder layout

```
web/src/
  main.tsx                 createRoot, providers, nothing else
  app/
    App.tsx                the shell: AppBar + the two views, both mounted
    providers.tsx          QueryClientProvider, ThemeProvider, error boundary
    theme/                 createTheme, colorSchemes, typography, spacing
    pre-paint.ts           the theme script that runs before first paint
  shared/
    api/
      client.ts            fetch wrapper, transport retry, error shape
      keys.ts              every query key, typed, in one place
      schema/              zod schemas, one module per API area
    stream/
      frames.ts            the SSE frame union + zod per-frame schemas
      reader.ts            fetch + getReader + SSE line decoding
      reasoning-buffer.ts  coalescing buffer (ported from lib/)
    render/
      markdown.ts, hljs.ts, katex-brackets.ts, mermaid.ts, sanitize.ts
    domain/
      fuzzy-match.ts, path-location-policy.ts, file-icons.ts (name → SVG icon),
      tree-menu.ts, search-scope.ts, editor-keys.ts, editor-facts.ts,
      inference-state.ts, clipboard.ts, tab-strip-wheel.ts,
      reasoning-lines.ts, reasoning-window.ts, chat-hubs.ts
    hooks/
      use-auto-scroll.ts, use-splitter.ts, use-theme.ts,
      use-session-sound.ts, use-tab-title.ts
  store/
    workspace.ts           active folder, per-tab session, policy
    session.ts             active view, layout, panel visibility
    chat.ts                transcript, turn lifecycle, meters
    composer.ts            draft, staged strip, images, enter toggle
    batch.ts               lot state, task list, retries
    editor.ts              open buffers, tabs, active path, cursor memory
    notices.ts             editor notice stack
  features/
    workbench/
      WorkBenchView.tsx
      conversation/        MessageList, MessageCard, CopyChip, ImageLightbox
      composer/            Composer, StagedStrip, MemoryBullets, EnterToggle
      reasoning/           ReasoningPanel, ReasoningLine
      tools/               ToolsDock, McpPanel, LspPanel, FocusGutter
      stats/               SessionClock, StatBadges, GaugeBar
    editor/
      EditorView.tsx
      tree/                WorkspaceNavigator, TreeItem, TreeDialogs, context menu
      buffers/             TabStrip, EditorArea, MonacoEditor, MonacoDiffViewer
      terminal/            EditorTerminal, StatusBar
      diagnostics/         DiagnosticsStrip, triggers
      git/                 status badges
      search/              SearchDialog, QuickOpenDialog, MoveDialog
    settings/
      SettingsDialog/      ServersModels, Workspace, Boot flags
      AgentsDialog/
      ConnectorWizard/
```

Two naming rules: `kebab-case` for files, `PascalCase` for components. The
project's own rule is "intuitive names for files and folders", and the folder
names above are the vocabulary the app already uses in its UI copy.

## 3. State: three kinds, three homes

This is the central architectural decision, so it gets the most space.

### 3.1 Server state → TanStack Query

Anything the browser reads or writes through `/api` is server state. It is not
copied into a store. It is *referenced* by a query key.

The current frontend hand-rolls this. `useAppShell.js` is 1 215 lines and a large
part of it is cache management: `*Loaded` flags, `*Loading` flags, `*Error`
flags, refresh functions, and `fetchWithRetry`. All of that becomes a query
declaration.

```ts
// shared/api/keys.ts — the only place a key string is written
export const queryKeys = {
  fsTree:   (workspace: string) => ['fs', 'tree', workspace] as const,
  fsFile:   (workspace: string, path: string) => ['fs', 'file', workspace, path] as const,
  fsStatus: (workspace: string) => ['fs', 'status', workspace] as const,
  servers:  () => ['config', 'servers'] as const,
  agents:   () => ['config', 'agents'] as const,
  mcp:      () => ['hubs', 'mcp'] as const,
  lsp:      () => ['hubs', 'lsp'] as const,
  // …
}
```

Why this matters more here than in a typical app: the current code already knows
this rule, and enforces it with a comment. `withWorkspace(url)` exists so that
the workspace field name is written once. Making `workspace` part of the query
key turns that discipline into a type: a query that reads the tree cannot be
asked for one without saying which workspace, and changing workspace invalidates
exactly the right cache and nothing else.

Retry policy stays ours, not the library's default. The current
`fetchWithRetry` retries **transport failures only** — a request that never got
an answer. A request that got a `4xx` is not retried. That distinction is a
product rule and it is configured once in the QueryClient.

### 3.2 Session state → Zustand

State that outlives a request and is not stored on the server: the transcript,
the turn lifecycle, the batch lot, the open buffers, the draft, the staged strip,
the active view, panel widths.

One store per domain, in slices, with typed selectors:

```ts
// store/chat.ts
interface ChatSlice {
  transcript: Message[]
  turn: TurnState              // 'idle' | 'streaming' | 'paused' | 'waiting'
  appendToken(text: string): void
  applyFrame(frame: ServerFrame): void
  // …
}
```

**The ten `register*` hooks disappear.** They exist today because two singletons
need to reach each other and a direct import would be circular. In a store,
`useBatch` reads the chat slice through a selector without importing the chat
module's instance. The wiring layer has no reason to exist.

| Current registry | Target |
|---|---|
| `registerBatchGuard` | `useBatch` selects `turn` from the chat slice |
| `registerChatBusyGuard` | same |
| `registerSettingsAutoSaveFlush` | a Query mutation with an `onMutate`; no registry |
| `registerReRootHandler` | a workspace query-key change; subscribers re-fetch |
| `registerCreateChord` / `DeleteChord` / `RenameChord` / `RefreshChord` | one editor command slice, dispatched by the key handler |
| `registerPaneFocus` / `registerDraftInput` | a `ref` registry inside the editor feature, not a global |

### 3.3 View state → React local state

A dialog being open, a lightbox image, which row is hovered, whether the terminal
pane is folded. `useState` / `useReducer`. It never leaves the component. The
mistake to avoid is hoisting these into Zustand because "we have a store now".

### 3.4 The streaming path — the one place to be careful

The chat transcript is the hot path, and it is where a Vue-to-React port breaks
if ported literally. Today the code **mutates** the transcript in place
(`assistant.raw += data.text`) and coalesces rendering with
`scheduleMarkdownRender`. In React, mutating an object that a component is
reading renders nothing.

The rules:

1. **Coalescing stays in the store, not in the component.** The buffer flushes on
   an animation frame, and each flush produces a new immutable transcript
   reference. Frames are applied in batches, never one token per update.
2. **A message renders from a narrow selector.** `MessageCard` subscribes to its
   own message by id. A token arriving must not re-render the whole list.
3. **The reasoning panel keeps its own window.** `lib/reasoning-window.js` and
   `lib/reasoning-buffer.js` already solve the "keep the tail, drop the head"
   problem. They are ported, not re-invented.
4. **This path is verified by e2e, not by unit tests.** Pause, stop, reconnect,
   the tool loop, the session clock excluding waits, tok/s: all of it is
   observable behaviour and belongs in Playwright.

## 4. File-size rule

The project rule is 1 000 lines maximum. Four files break it today, and decision
7 says they are split during the move. The split is by the responsibilities the
file already documents in its own comments:

| Current | Lines | Becomes |
|---|---|---|
| `useChat.js` | 1 758 | `shared/stream/reader.ts` (transport + frames) · `store/chat.ts` (transcript + turn) · `features/workbench/composer/` (draft, staged, images) · `store/hubs.ts` (MCP/LSP allowlists) |
| `useEditorFiles.js` | 1 463 | `store/editor.ts` (buffers, tabs) · `features/editor/tree/` (create, rename, move, delete) · `shared/api/schema/fs.ts` |
| `useAppShell.js` | 1 215 | mostly deleted — it is manual server-state caching. What remains: `app/App.tsx`, `store/session.ts`, `shared/api/client.ts` |
| `useAgentModes.js` | 1 182 | `store/agents.ts` · `features/settings/AgentsDialog/` · `shared/domain/agent-rules.ts` |
| `MonacoEditor.vue` | 953 | `MonacoEditor.tsx` + `use-monaco-models.ts` + `use-monaco-view-state.ts` |
| `WorkBenchInput.vue` | 815 | `Composer.tsx` + `use-composer-keys.ts` + `use-attachments.ts` |
| `useConnectorWizard.js` | 926 | `store/wizard.ts` + `features/settings/ConnectorWizard/` |
| `useBatch.js` | 863 | `store/batch.ts` + `features/workbench/batch/` |
| `useSettingsServers.js` | 842 | `store/settings.ts` + `features/settings/ServersModels/` |
| `AgentModesDialog.vue` | 804 | split per form section |

## 5. Invariants that must survive

These are the rules the current test suite guards by reading source text. Each
one is restated here as a rule, and §6 says how it is enforced in the target.

1. **One stream owner.** Exactly one module reads a response body. No component
   calls `getReader()`.
2. **No `EventSource`, no `WebSocket`.** The chat is a POST; `EventSource` cannot
   do it. Three current tests assert this.
3. **One poll owner.** Terminal and diagnostics each have one timer, owned by one
   module.
4. **Editor writes are browser-only.** No connector, tool or chat path can reach
   the Editor's write surface, and writes are refused while a reply streams. The
   current suite asserts this deliberately.
5. **The workspace field name is written once.** `withWorkspace(url)` today;
   `queryKeys` in the target.
6. **The URL bar is never touched.** No query string, no hash, no
   `history.replaceState`. See §7.
7. **The default tab never downloads the Editor chunk.** Monaco and xterm are
   lazy; the WorkBench must not import them, even for a type.
8. **Both views stay mounted.** Switching tabs must not destroy buffers, tree
   state, or the running terminal session. See §8.
9. **Every markdown render goes through the sanitizer.** No path from model
   output to DOM bypasses DOMPurify.
10. **Chat image validation mirrors the backend.** Today a comment says so; in
    the target a shared zod schema says so.
11. **Nerd Font is the exception, not a source.** No private-use code point
    anywhere in `src/` except the terminal's font stack in
    `shared/`/`features/editor/terminal/`. Decision 3, and the one rule here that
    is a *prohibition on adding* rather than on changing.

## 6. Enforcement moves from tests to ESLint

Decision 5. The 27 test files that read source code as text — 9 that only do
this, and 18 that mix it with behavioural tests — are replaced by local ESLint
rules. The intent of each is preserved; the mechanism changes.

| Rule | Replaces the grep for |
|---|---|
| `no-restricted-imports` | `EventSource`, `WebSocket` |
| `no-restricted-syntax` on `MemberExpression` | `.getReader(` outside `shared/stream/` |
| `no-restricted-syntax` on `CallExpression` | `fetch(` outside `shared/api/` and `shared/stream/` |
| `no-restricted-syntax` on `history.*` | `replaceState`, `pushState`, `location.hash =` |
| `no-restricted-imports` with `patterns` | `monaco-editor` and `@xterm/*` outside `features/editor/` |
| `no-restricted-syntax` on `innerHTML` | any assignment not wrapped in the sanitizer |
| `no-restricted-imports` with `patterns` on relative paths | feature A importing feature B's internals; only `store/` and `shared/` are shared |
| `no-restricted-syntax` on a string `Literal` in the PUA range | a Nerd code point outside the terminal — decision 3, §5.11. Likely a local rule rather than a stock selector: matching a *value* range is awkward in `no-restricted-syntax`. |

Note the tooling constraint: `no-restricted-modules` no longer exists, and
`import/no-restricted-paths` would mean pulling in `eslint-plugin-import`. The
vendor-module boundary and the feature-boundary rule are both covered by core
`no-restricted-imports` with `patterns`, which keeps the config small and avoids a
plugin whose semantics overlap ESLint's own.

Three of these need a small hand-written plugin rather than a stock config
(`getReader` ownership, the sanitizer wrapper being *required* rather than raw
`innerHTML` being forbidden, and the PUA-range rule, which matches a literal's
*value* and not its syntax). That plugin lives in `web-next/eslint-local-rules/`
and gets its own small unit test — which is a normal test, not a source-reading
test.

The PUA rule is the one worth writing first, because it is the only rule in this
table that stops something from *coming back*. Decision 3 will feel wrong to a
future contributor the way every icon decision does, and a lint rule that fires on
`\uE606` with a message pointing at the decision is cheaper than re-litigating it.

Why this is better: it fails in the editor while typing, it runs in
milliseconds, it follows renames, and it reports the offending line rather than
"some file somewhere contains this string".

## 7. No router

Stated explicitly because "React app ⇒ add react-router" is the most likely
regression in this whole effort.

`useWorkspaceSession.js:31` says, in the current code:

> The address bar is **never** touched: no query string, no hash, no
> `history.replaceState`. Two tabs showing the same address may be on two
> different folders.

That is a product decision, not an omission. The workspace is the identity of
the browser tab, held in `sessionStorage`. Two tabs on the same URL are
deliberately allowed to be on different folders. A router would put the folder in
the URL and break that.

So: the active view (`workbench` | `editor`) is a field in `store/session.ts`. No
`react-router`, no route table, no `<Outlet>`. Deep links are out of scope for
this app, and this is the place where that is written down.

## 8. Both views stay mounted

The current app keeps WorkBench and Editor both in the DOM and toggles them with
`v-show`, so open buffers, tree expansion state and a live terminal session
survive a glance at the other tab.

The React equivalent is `display: none` on a wrapper, **not** conditional
rendering. `{view === 'editor' && <EditorView/>}` unmounts the terminal and kills
the shell session. This is the single easiest way to break the app during the
port, and it is why it is in the invariants list (§5.8) as well as here.

## 9. Code splitting

Preserved exactly as today:

- `features/editor/` is loaded with `React.lazy` + `Suspense`.
- The WorkBench must not import anything from `features/editor/`, including for
  types — a type-only import is erased, but the rule is easier to enforce if the
  import is simply forbidden.
- Monaco and xterm are imported only inside that lazy subtree.
- The build must be checked for the resulting chunk sizes, and the check is
  manual at the end of Phase 4, not automated.

## 10. TypeScript configuration

One `tsconfig.json`, replacing `jsconfig.json`.

```
strict: true
noUncheckedIndexedAccess: true
noImplicitOverride: true
exactOptionalPropertyTypes: true
isolatedModules: true
jsx: react-jsx
include: ["src", "tests", "e2e", "vite.config.ts", "vitest.config.ts"]
```

`noUncheckedIndexedAccess` is the one that pays for itself on this codebase: the
transcript, the staged strip and the tree are all indexed collections, and today
they are indexed without checks.

`exactOptionalPropertyTypes` is included because the API responses distinguish
"field absent" from "field null", and the current code relies on that
distinction in the diagnostics status bar ("absent — not stale").

## 11. Error handling

Three distinct failure kinds, and the current code already separates them. The
target keeps the separation and gives it types:

| Kind | Who handles it | UI |
|---|---|---|
| Transport failure (no answer at all) | QueryClient retry, transport-only | the `Reconnecting 2/3` line in the strip |
| Endpoint refusal that says *ask again later* | the **backend**, not the browser | nothing new on screen; the turn stays in flight |
| Hard refusal (revoked key, unknown model, malformed request) | the mutation's `onError` | one error line, final |

The second row is the one to keep straight. The retry budget
(`--network-max-retry`) sits between the server and the model endpoint. The
browser's own link is never watched and never retried at that level. A frontend
that adds its own retry on top would double the budget and break the batch lot's
outcome accounting.
