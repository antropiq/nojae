# FE-37 — Terminal pane: xterm, the one socket, the fold, the header

## Context

The Editor's bottom panel. The packages are unchanged (xterm 6 + fit +
web-links, STACK §2); only the wrapper changes from `.vue` to `.tsx`. This is
also the one place decision 3 permits a Nerd Font, and the one place a
`WebSocket` is legitimate (invariant 2). The current composable's header is the
contract: one socket, no silent reconnect, the frame protocol, and the workspace
named in exactly one place.

Read before starting: `docs/frontend/ARCHITECTURE.md` §2 (`terminal/`:
`EditorTerminal`, `StatusBar`), §5 invariants 2, 3, 7, 8, 11;
`docs/frontend/DESIGN-SYSTEM.md` §1 Editor ("Tree, Monaco pane, **one terminal
per connection**, terminal header with pid / path / state, renew and kill
buttons, and a chevron that folds the pane and restores its height"), §4.4 (the
terminal's font stack keeps the plain family first), §2 (the terminal is a dense
surface); `docs/frontend/STACK.md` §2; and the sources:
`web/src/composables/useTerminal.js` (read the whole header: the lazy xterm
import, the frame contract `input`/`resize`/`kill` out and
`open`/`output`/`exit`/`error` in, the close codes 4403/4429/4501, and the
"the socket's URL is the one place this composable names a workspace" rule),
`web/src/components/EditorTerminal.vue`, plus `web/tests/editorTerminalFold.test.js`,
`web/tests/editorTerminalSurface.test.js`, `web/tests/terminalWorkspace.test.js`.

## Deliver

* `web-next/src/features/editor/terminal/EditorTerminal.tsx` — the xterm host.
  The xterm classes (`Terminal`, `FitAddon`, `WebLinksAddon`) are imported
  **lazily inside the attach path**, never at module top and never in `main.tsx`,
  so the WorkBench tab never downloads the terminal; their base CSS is imported
  statically by this component so it lands in the same lazy chunk.
* `web-next/src/store/terminal.ts` — the connection state (`idle → connecting →
  open → (closed | error)`), the pid, the path, the one socket. **No silent
  reconnect**: a dropped socket may have orphaned a shell, so the pane shows its
  reason and waits for an explicit New session.
* The header: pid / path / state, the renew and kill buttons, and the fold
  chevron that collapses the pane and **restores its height** on unfold.
* The frame protocol unchanged: `input`/`resize`/`kill` out, `open`/`output`/
  `exit`/`error` in, all JSON text. The server owns the shell, the PTY and the
  process-tree teardown; this layer only relays frames and reflects the
  connection to the header.
* The font stack: `'JetBrains Mono', 'JetBrains Mono Nerd', …` — plain family
  first, the Nerd face from FE-04 as the fallback for PUA ranges only.
* The socket URL names the workspace in one place, through the FE-06 discipline.
  A shell is born in the folder the tab holds when the socket opens and keeps it;
  a folder change reaches the **next** shell, never an open one.
* Ported tests: `editorTerminalFold.test.tsx`, `editorTerminalSurface.test.tsx`,
  `terminalWorkspace.test.ts`.

## Files touched

`web-next/src/features/editor/terminal/**`, `web-next/src/store/terminal.ts`,
`web-next/tests/{editorTerminalFold,editorTerminalSurface,terminalWorkspace}.test.tsx`.

## Rules it must not break

* Invariant 2: this is the **only** `WebSocket` in the app. The FE-05 rule allows
  it here and forbids it elsewhere.
* Invariant 3: one poll owner — the terminal has one timer, owned by one module.
* Invariant 8: the shell session survives a peek at the WorkBench tab. A second
  mount of the pane must never open a second socket behind the user's back.
* Invariant 7: xterm is imported only inside the lazy subtree.
* Invariant 11: the terminal's font stack is the only place a Nerd face appears.
* The close codes (4403 policy, 4429 capacity, 4501 unsupported) keep their
  distinct messages.
* The fold restores the previous height; it does not reset it.
* No file over 1 000 lines.

## Depends on

FE-04, FE-06, FE-16, FE-30.

## Done when

* `npm run test` passes for the three ported suites, same case count as the
  originals.
* In a browser against the real backend: a shell opens in the tab's folder, the
  header shows pid / path / state, kill and renew work, folding and unfolding
  restores the height, and switching to the WorkBench and back leaves the shell
  running (record the pid before and after in the commit body).
* A prompt glyph (Starship/powerlevel10k-style PUA character) renders; ordinary
  Latin text is unaffected.
* `npm run typecheck`, `npm run lint` exit 0, and a `WebSocket` outside
  `features/editor/terminal/` fails lint.
* One commit made, then this file moved to `todos/done/`.
