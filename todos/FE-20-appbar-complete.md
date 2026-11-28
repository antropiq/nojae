# FE-20 — AppBar complete: tabs, workspace field, running line, indicators

## Context

FE-09 put the AppBar's frame and its health indicator in. This task finishes the
bar: the two tabs, the editable working-location field with its Set button, the
brand's running line, the store-level warning line, the batch pill, and the
sound toggle. The AppBar is the one surface that is always visible (AGENTS.md:
"The AppBar is always visible and holds the navigation between pages,
indicators, and several other UI elements"), and its comments in the current
code carry several deliberate "this is deliberately **not** said here" rules.

Read before starting: `docs/frontend/DESIGN-SYSTEM.md` §1 App-wide and §4.1
(Material Icons, Outlined); `docs/frontend/ARCHITECTURE.md` §2 (`features/shell/`
is not in the layout — the AppBar belongs to the shell, `app/App.tsx` + a shell
feature), §5 invariant 6; and the sources: `web/src/components/AppBar.vue`
(read the comments on the store line, the busy pill, and the three things
deliberately not reloaded on a tab switch), `web/src/components/TabNav.vue`,
`web/src/components/ThemeToggle.vue`, `web/src/components/SoundToggle.vue`,
plus `web/tests/brandRunningLine.test.js`,
`web/tests/appBarConnectionOnSwitch.test.js`, `web/tests/sessionSound.test.js`.

## Deliver

* `web-next/src/features/shell/AppBar.tsx` completed:
  - `TabNav` as two controls with `role="tab"` and `aria-selected`, WorkBench
    selected by default, Material `Outlined` icons. Switching sets the session
    store field only.
  - the working-location field and its Set button, driven by the workspace store
    (FE-19): the field holds what is typed, Set is enabled only on a real
    difference, and the server's sentence is shown verbatim beside it.
  - the brand's running line: `Running <model> on <server>` for as long as a
    reply streams, naming the agent the turn was **sent** as, never the
    composer's current selection.
  - the store-level line: an unusable store answers 422 with a sentence shown
    verbatim; "no model configured" is the bar's own sentence for a usable but
    empty store.
  - the batch pill: a running batch reads `Batch` ahead of the chat branch, and
    the outcome keeps the pill for ~2 s after the lot ends, then the chat state
    takes over.
  - the theme toggle (FE-03) and the sound toggle.
* The reads the bar needs (`/api/config`, `/api/workspace`) go through Query with
  the FE-06 keys, and the boot order from FE-19 is preserved.
* Ported tests: `brandRunningLine.test.tsx`, `appBarConnectionOnSwitch.test.tsx`
  — rewritten with Testing Library + user-event, same intent, same names as the
  testids.

## Files touched

`web-next/src/features/shell/**`, `web-next/src/app/App.tsx`,
`web-next/tests/{brandRunningLine,appBarConnectionOnSwitch}.test.tsx`.

## Rules it must not break

* Invariant 6: the tab controls never touch the URL.
* The bar says **nothing about the selected agent** — that is the composer's
  answer, where the fix is one click away. One warning in two places would mean
  two sentences to keep in step (the current comment says so).
* The busy state is answered through `phaseInFlight` / `inferenceRunning`
  (FE-13), never by restating the phase list.
* On a tab switch, the three things the current AppBar deliberately does **not**
  reload stay not reloaded — read that comment before deciding what to fetch.
* Testids follow `docs/frontend/TESTIDS.md`; no Material class in a selector.
* No file over 1 000 lines: split the bar into shell sub-components if it grows.

## Depends on

FE-09, FE-13, FE-19.

## Done when

* `npm run test` passes for the two ported suites.
* In a browser: switching tabs keeps both views in the DOM, the location field
  edits and applies, and the running line appears and disappears with a stream
  (drive it with the stub model server if a turn can be started; otherwise note
  which half FE-21 completes).
* `npm run typecheck`, `npm run lint` exit 0.
* One commit made, then this file moved to `todos/done/`.
