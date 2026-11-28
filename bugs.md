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

## Frontend rewrite — findings from the `web-next/` theme and pre-paint work

Seen while building `web-next/src/app/theme/` and the pre-paint script. Reported,
not fixed: the code follows what the library actually accepts.

8. **The `createTheme` snippet in `docs/frontend/DESIGN-SYSTEM.md` §2 does not
   type-check against `@mui/material` 9.6.** The snippet writes
   `cssVariables: true` and `colorSchemeSelector: 'data-theme'` as siblings.
   `ThemeOptions` rejects the second key — `tsc` answers *"'colorSchemeSelector'
   does not exist in type 'ThemeOptions'"* — because in v9 the selector is part of
   the `cssVariables` object (`cssVariables: { colorSchemeSelector: … }`), which
   is also what turns variables on. The shipped theme uses the second form; the
   behaviour is the same, the document's shape is not. Copying the snippet into a
   later task will fail the build gate.

9. **The stock palettes give the two background tokens the same colour, so
   "neutral surface levels" has no colour difference to name.** In both schemes
   `palette.background.default` and `palette.background.paper` are identical
   (`#fff` light, `#121212` dark). The role map therefore has `surface` and
   `raised` pointing at two tokens that resolve the same, and the level between a
   panel and the page is carried by elevation and `palette.divider` instead. That
   is a consequence of decision 9, not a defect, but it means the surface-level
   row of the role table is only meaningful once the palette is refined — which
   is the deferred decision. Recorded so the refinement is not mistaken for a
   rename of an existing difference.

10. **`vitest.config.ts` sets `globals: false`, so a component test file must
    import its own matchers and register its own cleanup.** `describe`/`it` come
    from `vitest`, `toHaveAttribute` and friends come from
    `@testing-library/jest-dom/vitest`, and because Testing Library only
    auto-registers cleanup when globals are present, each file has to call
    `afterEach(cleanup)` itself. Without it, two tests in one file both find
    `data-testid="theme-toggle"` and the second fails with *found multiple
    elements*. Not a bug in the app; it is the cost of the no-globals decision,
    and it will look like a broken component to whoever writes the next test.

## Frontend rewrite — findings from the `web-next/` terminal font face

Seen while carrying the terminal's Nerd face into `web-next/src/fonts/`. Reported,
not fixed: the fix belongs to the cutover task, which is the one allowed to touch
the paths involved.

11. **The root `NOTICE` does not name the copies it now has to cover.** Its font
    section attributes `web/src/fonts/*.woff2` and points at
    `web/src/fonts/OFL.txt`. While both trees exist, the four terminal faces and
    the `OFL.txt` beside them also live at `web-next/src/fonts/`, which that glob
    does not match — so OFL condition 2 ("the licence file must accompany every
    copy") is satisfied in spirit by the identical `OFL.txt` sitting in the new
    folder, but the root attribution names only the old path. `NOTICE` was left
    untouched: rewriting it now would make it describe a tree that is still being
    built. It becomes true again at the cutover, when `web/` is deleted and
    `web-next/` is promoted to `web/` — which is exactly what MIGRATION-PLAN §6
    item 4 checks. If the cutover is ever *not* a rename, that item has to add the
    new path to the glob.

## Frontend rewrite — findings from the terminal Nerd face (`web-next/src/fonts/`)

Seen while copying the four `@font-face` blocks and rendering them in a probe
page. Reported, not fixed: the ranges are the specification
(DESIGN-SYSTEM §4.4) and the subsets are the shipped artefacts, so changing
either is not this task's call.

12. **The face's first `unicode-range` block is empty — the subset has no glyph
    for any code point in it.** All four `jetbrains-nerd-*.woff2` files carry
    1036 code points: 1001 in the private-use area plus 35 arrows in
    `U+2190-21EA`. Read from the `cmap` of each file, the coverage of the four
    declared blocks is:

    | Declared range | Glyphs present |
    |---|---|
    | `U+2B80-2B83` | **0** |
    | `U+E0A0-E0FF` | 40 (`U+E0A0-E0D7` — the Powerline separators stop there) |
    | `U+E700-E7C0` | 193 (complete) |
    | `U+F000-F2FF` | 768 (complete) |

    So `U+2B80-2B83` can never match: a prompt that emits it gets the browser's
    missing-glyph box, which is the very symptom the face exists to remove. The
    arrows the subset *does* hold (`U+2190-21EA`, the plain arrows block) are
    outside every declared range, so the face is skipped for them and plain
    JetBrains Mono answers — which is harmless today, because that font has
    those arrows. The consequence is that the header comment's "box-drawing
    arrows" names a block the shipped font lacks, and the probe page shows a
    tofu box on that line. Not corrected here: fixing it means either editing
    the ranges (and re-subsetting, which changes a shipped font) or accepting
    that the block is inert.

## Frontend rewrite — findings from the `web-next/` local ESLint rules

Seen while writing `web-next/eslint-local-rules/` and wiring it into
`web-next/eslint.config.mjs`. Reported, not fixed: each one is a property of the
enforcement mechanism, and changing the mechanism is this task's own deliverable,
so the fix belongs to whoever is blocked by it.

13. **`no-restricted-imports` does not see a dynamic `import()`.** The rule's
    visitors are `ImportDeclaration`, `ExportNamedDeclaration`,
    `ExportAllDeclaration` and `TSImportEqualsDeclaration` — there is no
    `ImportExpression` case, verified against the installed rule source
    (`eslint@10.16.0`) and by probing. Two consequences:

    * wanted: `src/app/App.tsx`'s `import('../features/editor/EditorView')` stays
      legal, which is what makes the lazy Editor chunk possible at all;
    * unwanted: the same hole lets `await import('monaco-editor')` pass from any
      file, so the vendor-module and lazy-subtree patterns guard only the
      *static* graph. The build's chunk graph is the backstop, and
      MIGRATION-PLAN §9 says that check is manual at the end of Phase 4.

    Not closed with a fourth local rule: the task names three, and the dynamic
    form is how the architecture *wants* the Editor to be loaded.

14. **A later config block *replaces* a core rule's options, it does not add to
    them.** `no-restricted-imports` and `no-restricted-syntax` each take one
    options object, so the per-feature blocks and the `fetch` block in
    `eslint.config.mjs` must repeat every pattern and selector that still
    applies — dropping one silently stops enforcing it, with no warning and no
    red gate. `eslint.config.mjs` repeats them and says so in a comment. Anyone
    adding a block that touches either rule has to do the same.

15. **The private-use rule will reject a marker the app genuinely uses.**
    `web/src/lib/markdown.js:37` defines `TOOL_LINE_MARKER = '\uE000'` — a PUA
    character that is not a font glyph but an inter-round separator injected by
    `useChat.js` and stripped again by the renderer. In the target layout that
    constant lives in `shared/render/`, which invariant 11 does not exempt, so
    FE-14's port of `markdown.js` fails `npm run lint` on it. The resolution is a
    decision, not a mechanical fix: move the marker to a numeric expression
    (`String.fromCharCode(0xe000)`, which the rule does not and should not flag),
    or give the rule an allowlist option. Not pre-empted here: the rule is
    written to the invariant as written, and the marker's home is FE-14's call.

16. **Two `RuleTester` facts that look like a broken test file.**

    * `RuleTester.describe` / `RuleTester.it` must be assigned at **module
      scope**. Assigned inside `beforeAll`, they arrive after `run()` has already
      collected its cases, and vitest reports *No test found in suite* for every
      `describe` in the file — while the rules themselves are fine.
    * `context.filename` is passed through verbatim: the CLI hands a rule an
      absolute path, `RuleTester` hands it whatever the test wrote. A rule that
      reasons about the layout therefore needs its own normalisation
      (`eslint-local-rules/paths.mjs`), and a test that omits `filename` gets
      `<input>`, which matches nothing.

    Together: a path-aware local rule and its test are coupled through a string
    that ESLint does not normalise for either of them.

## Frontend rewrite — findings from the `web-next/` API client and query keys

Seen while writing `web-next/src/shared/api/`, `web-next/src/app/query-client.ts`
and their tests. Reported, not fixed: each one is a property of the library or of
the split the task draws, and the code follows what the library actually answers.

17. **`react-refresh/only-export-components` fires on any non-component export
    from a file that exports a component.** `providers.tsx` is that file, so the
    QueryClient's defaults cannot live beside `Providers` without a lint warning.
    They were moved to `src/app/query-client.ts`, which keeps the config
    importable by a test without pulling in the theme or MUI. The rule is set to
    `warn`, so a later task that puts a helper back in `providers.tsx` gets a
    warning and not a red gate — the gate only says "lint exits 0".

18. **TanStack Query's `retry` predicate is called with the *count of failures so
    far*, not the failure number of the attempt about to run.** With
    `retry: shouldRetryFailure` and `TRANSPORT_RETRIES = 2`, the predicate sees
    `failureCount` 0 and 1 and answers `false` at 2, which is two retries — the
    same total the old `fetchWithRetry` made. The two paths agree only because
    that off-by-one was checked; a later change to either constant has to keep
    the comparison in `shouldRetryFailure` and the loop bound in
    `fetchWithRetry` in step, and the test asserts both counts.

19. **The retry budget has to sit in exactly one place per request, and the
    client cannot both offer it and use it.** `fetchWithRetry` retries, and the
    QueryClient retries; a query whose fetcher called `fetchWithRetry` would get
    three attempts times three, which is the doubling API-CONTRACT §7 names twice.
    So `apiGet` — the fetcher a query declares — makes **one** attempt, and
    `fetchWithRetry` is left for the reads that live outside Query. That split is
    not written down in the task's deliver list, and it is easy to undo by
    "helpfully" adding a retry inside `apiGet`; the test
    *makes one attempt per call, so a query adds exactly one budget* is the guard.

20. **Zod 4's issue message already names the expectation, so a schema error
    reads `models.0.id: Invalid input: expected number, received string`.** The
    helper's own prefix is added on top (`Unexpected server response: …`), which
    makes a long line. Not shortened: the path and the expectation are the two
    things a person needs to tell which side broke, and the payload travels as the
    error's `cause` for the console rather than in the sentence.
