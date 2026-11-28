# Bugs and findings

Findings to report, not to fix. Each entry says what was seen, where, and what
was deliberately **not** done about it.

## Frontend rewrite — toolchain findings from the `web-next/` install

Recorded while scaffolding `web-next/` (React + TypeScript toolchain). `npm
install` there completes with **no unresolved peer-dependency conflict**, so
nothing below blocks the build. They are recorded because each one is a
disagreement between the stack document and what the registry actually answers,
or a warning that will look like a failure to the next person reading the log.

1. **`@eslint/js` is not part of ESLint 10 and is not in the STACK table.**
   `docs/frontend/STACK.md` §6 lists `eslint` ^10.16 and `typescript-eslint`
   ^8.74 as the whole linter install. A flat config that wants
   `js.configs.recommended` must import `@eslint/js`, and ESLint 10 no longer
   ships that package inside its own dependency tree — `npm ls @eslint/js` after
   a plain install answers `(empty)`, and `eslint .` then dies with
   `ERR_MODULE_NOT_FOUND`. It was added to `web-next/package.json` as a dev
   dependency (`^10.0.1`) because the lint gate cannot start without it; the
   STACK table is missing the line. `typescript-eslint` cannot substitute for it
   either: `tseslint.config()` refuses `extends: ['eslint:recommended']` with
   "This is a feature of eslint's `defineConfig()` helper and is not supported by
   typescript-eslint".

2. **`@types/react` / `@types/react-dom` are likewise absent from the STACK
   table.** They are not named in §1 or §5, but `jsx: "react-jsx"` cannot
   type-check a `.tsx` file without them, and `@mui/material` 9.6.0 declares
   `@types/react` as an *optional* peer. Added as dev dependencies
   (`^19.3.3`, `^19.3.0`).

3. **`@mui/material@9.6.0` lists an unmet optional peer
   `@mui/material-pigment-css@^9.6.0`.** `npm ls --all` prints it as
   `UNMET OPTIONAL DEPENDENCY`. That is the intended state — STACK §1 says
   Pigment CSS is deliberately not added — but the line reads like a conflict.
   **Do not "fix" it by installing the package**: it would put a second styling
   engine next to Emotion, which is the exact cohabitation decision 4 refuses.

4. **`eslint-plugin-react-hooks` reports the wrong version in its own
   metadata.** The installed package is `7.1.1` (`npm ls`), but the plugin
   object's `meta.version` is `7.0.0`, so `eslint --print-config` prints
   `react-hooks:eslint-plugin-react-hooks@7.0.0`. Cosmetic, upstream, and it
   makes a version check against the lint output unreliable. Not worked around.

5. **npm 11 warns about an install script it does not cover.** Every
   `npm install` in `web-next/` ends with
   `npm warn install-scripts … fsevents@2.3.3 (install: (install scripts
   present))`. `fsevents` is an optional macOS dependency of Vite's watcher; the
   warning is npm's script-approval policy speaking, not a peer conflict, and
   the build works with the script unapproved. Left unapproved rather than
   silenced.

6. **Two STACK version ranges resolve above the version the document names.**
   `@playwright/test` ^1.64 resolves to 1.65.1 and `dompurify` ^3.4 resolves to
   3.5.0. Both satisfy the written range, so nothing was pinned down; noted
   because the document's "current registry latest" figures are already one
   minor behind.

7. **`vitest.config.ts` must import `./vite.config.ts` with the extension.**
   Vite 8 warns that an extension-less relative import is unsupported by
   `configLoader: 'native'`, which becomes the default in a later major. The
   extension is therefore written out, which in turn needs
   `allowImportingTsExtensions: true` in `tsconfig.json` (legal only because
   `noEmit` is on). ARCHITECTURE §10's list of compiler options does not mention
   it, and it is not one of the six it names.
