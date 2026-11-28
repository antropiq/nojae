# FE-01 — Scaffold `web-next/` with the React + TypeScript toolchain

## Context

The rewrite happens in a parallel tree (`web-next/`) while `web/` keeps running
(ground rule 1 in the big picture). This task creates that tree's tooling only:
nothing renders yet, and no user-visible behaviour exists.

Read before starting: `docs/frontend/STACK.md` in full (it is a dependency
table, every line of it applies here), and `docs/frontend/MIGRATION-PLAN.md` §1
deliverables 1–3 and 5.

## Deliver

Create `web-next/` with:

* `package.json` — name `web-next`, `"type": "module"`, and **exactly** the
  scripts listed in STACK §9 (`dev`, `build`, `preview`, `typecheck`, `lint`,
  `format`, `test`, `test:watch`, `test:coverage`, `test:e2e`,
  `test:e2e:headed`, `test:e2e:report`). `build` must be
  `tsc --noEmit && vite build`.
* Dependencies at the versions STACK §1–§4 name: React 19, `react-dom`,
  `@mui/material` v9, `@mui/icons-material` v9, `@mui/x-tree-view`,
  `@emotion/react`, `@emotion/styled`, `@tanstack/react-query`, `zustand`,
  `zod`, `material-icon-theme`, the unchanged editor/terminal/render packages
  (Monaco 0.57, `@xterm/*`, marked, highlight.js, katex, mermaid, dompurify),
  and the two `@fontsource` packages.
* Dev dependencies per STACK §5–§7: `vite` 8 + `@vitejs/plugin-react`,
  `typescript` 5.9, `eslint` 10 + `typescript-eslint` +
  `eslint-plugin-react-hooks` + `eslint-plugin-react-refresh`, `prettier`,
  `vitest` 5, `jsdom`, `@vitest/coverage-v8`, the four
  `@testing-library/*` packages, `@playwright/test`, `@types/node`.
* **`@picocss/pico`, `vue`, `@vitejs/plugin-vue` and `@vue/test-utils` must not
  appear anywhere in `web-next/package.json`** (decision 4).
* `vite.config.ts` — the React plugin, and the `/api` proxy copied from
  `web/vite.config.js` (target `http://localhost:8001`). API-CONTRACT §2 says
  that proxy config is kept as-is.
* `vitest.config.ts` — jsdom environment, tests under `web-next/tests`.
* `tsconfig.json` — the settings ARCHITECTURE §10 lists verbatim
  (`strict`, `noUncheckedIndexedAccess`, `noImplicitOverride`,
  `exactOptionalPropertyTypes`, `isolatedModules`, `jsx: react-jsx`) with
  `include: ["src", "tests", "e2e", "vite.config.ts", "vitest.config.ts"]`.
  There is **no** `jsconfig.json` in the new tree.
* `eslint.config.mjs` — flat config, TypeScript ESLint, the React hooks and
  refresh plugins. Leave a clearly marked place for the local rules FE-05 adds.
* `prettier` config (`.prettierrc.json` + `.prettierignore`) matching the
  current sources' style (no semicolons, single quotes — check `web/src`
  before deciding).
* `index.html` — a placeholder body with `<div id="root">` and a module script
  pointing at `/src/main.tsx`. The pre-paint script is FE-03's job; leave a
  comment naming that.
* `web-next/.gitignore` — copy the entries of `web/.gitignore` that concern
  build output, `node_modules`, `test-results`, `playwright-report`.
* `web-next/src/main.tsx` — may be a stub that only mounts nothing yet; FE-02
  replaces it.

Then run `npm install` in `web-next/` and **read the peer-dependency warnings**.
STACK §10 is explicit: MUI v9, React 19, Emotion 11 and `@mui/x-tree-view` 9
have to agree, and ESLint 10 plugin peers are the likeliest friction. A conflict
is a finding to record, not something to silence with `--force`.

## Files touched

`web-next/package.json`, `web-next/package-lock.json`, `web-next/vite.config.ts`,
`web-next/vitest.config.ts`, `web-next/tsconfig.json`,
`web-next/eslint.config.mjs`, `web-next/.prettierrc.json`,
`web-next/.prettierignore`, `web-next/index.html`, `web-next/.gitignore`,
`web-next/src/main.tsx`. Nothing under `web/`.

## Rules it must not break

* Ground rule 1: `web/` untouched.
* Decision 4: no Pico anywhere in the new dependency tree.
* "No JavaScript in the new tree": `web-next/src` is `.ts`/`.tsx` only.
* Do not add `@mui/material-pigment-css`, `@mui/x-data-grid`, `react-router` or
  `next` — STACK §1 and ARCHITECTURE §7 say they are deliberately not added.

## Depends on

FE-00 (this lot's big picture) only.

## Done when

* `npm install` completes with no unresolved peer conflict, and any warning you
  could not resolve is recorded in `bugs.md` (report, do not fix).
* `npm run typecheck` exits 0 in `web-next/`.
* `npm run lint` exits 0.
* `npm run test` exits 0 (there are no tests yet; the script passes with no
  tests).
* One commit made, then this file moved to `todos/done/`.
