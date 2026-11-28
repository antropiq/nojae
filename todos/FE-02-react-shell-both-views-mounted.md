# FE-02 — React shell: providers, `App.tsx`, both views mounted, lazy Editor

## Context

FE-01 gave `web-next/` a toolchain. This task makes it boot an empty React shell
that already respects the two structural rules that are easiest to break later:
both views stay mounted, and the Editor subtree is lazy.

Read before starting: `docs/frontend/ARCHITECTURE.md` §2 (folder layout), §7 (no
router), §8 (both views stay mounted), §9 (code splitting); and the current
`web/src/App.vue` + `web/src/main.js` — the comments in `App.vue` explain *why*
the Editor is `defineAsyncComponent` behind a `v-if` + `v-show` pair. That is the
behaviour to reproduce.

## Deliver

* `web-next/src/main.tsx` — `createRoot`, the providers, nothing else (the
  layout says "nothing else"). Font imports kept from `web/src/main.js`:
  `@fontsource/inter` 400/500/600/700 and `@fontsource/jetbrains-mono`
  400/500, plus `katex/dist/katex.min.css`. **No Pico import.** The
  `nerd-fonts.css` import arrives in FE-04.
* `web-next/src/app/providers.tsx` — `QueryClientProvider`, MUI
  `ThemeProvider`/`CssBaseline`, and an error boundary. The QueryClient itself is
  created in FE-06; for now an empty `new QueryClient()` is fine, but it must be
  created in one place that FE-06 can edit.
* `web-next/src/app/App.tsx` — the shell: the AppBar slot, and **both views
  mounted**, the Editor one behind `React.lazy` + `Suspense` and hidden with
  `display: none` rather than conditional rendering. Mirror `App.vue`'s
  discipline: the lazy chunk is only *fetched* once the tab has been opened, but
  once mounted it stays mounted.
* `web-next/src/store/session.ts` — a minimal Zustand slice holding
  `activeView: 'workbench' | 'editor'` and the setter. This is the field that
  replaces a router (ARCHITECTURE §7). Anything else the session store will hold
  is added by FE-19/FE-20.
* Placeholder `web-next/src/features/workbench/WorkBenchView.tsx` and
  `web-next/src/features/editor/EditorView.tsx` — empty components with a
  `data-testid` each (`workbench-view`, `editor-view`) so FE-10's spec can see
  them. Phase 2/3 replace their bodies.
* A tab switch control in the AppBar slot for now (a plain MUI `Button` pair is
  enough; FE-20 replaces it with the real AppBar/`TabNav`).

## Files touched

`web-next/src/main.tsx`, `web-next/src/app/providers.tsx`,
`web-next/src/app/App.tsx`, `web-next/src/store/session.ts`,
`web-next/src/features/workbench/WorkBenchView.tsx`,
`web-next/src/features/editor/EditorView.tsx`.

## Rules it must not break

* Invariant 6 (ARCHITECTURE §7): no router, no route table, no `<Outlet>`, and
  nothing that touches `history` or `location.hash`.
* Invariant 8 (ARCHITECTURE §8): switching views must not unmount the other.
  `display: none` on a wrapper, never `{view === 'editor' && <EditorView/>}`.
* Invariant 7 (ARCHITECTURE §9): the WorkBench must not import anything from
  `features/editor/`, not even a type; Monaco and xterm are imported only inside
  the lazy subtree.
* AGENTS.md: no file over 1 000 lines; comments short and never referencing a
  plan or a task number.

## Depends on

FE-01.

## Done when

* `npm run build` in `web-next/` succeeds — and the built output shows the
  Editor in a **separate chunk** that the entry does not load (check the chunk
  list `vite build` prints; ARCHITECTURE §9 says this check is manual).
* `npm run typecheck` and `npm run lint` exit 0.
* `npm run dev` serves a page where clicking the two controls toggles
  `display` and the WorkBench placeholder never disappears from the DOM
  (verify in the browser, then say so in the commit body).
* One commit made, then this file moved to `todos/done/`.
