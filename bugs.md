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

## Frontend rewrite — findings from the `web-next/` file-icon pipeline probe

Seen while writing `web-next/tools/file-icons-generate.mjs`, the generated
`src/shared/domain/file-icons.generated.ts` and the probe page. Reported, not
fixed: each one is a property of the icon package or of the DOM, and the probe's
job was to find them, not to redesign around them. The decision and the number
are in `docs/frontend/ICON-BUNDLE-NOTES.md`.

21. **DOMPurify empties an SVG fragment. A mark has to be sanitised wrapped in
    its own `<svg>` root.** `sanitize('<path fill="#29b6f6" d="…"/>')` returns
    `''` — for all 105 marks, not some of them. The sanitiser parses its input in
    the HTML namespace, where `<path>` is not a known element, so everything is
    removed. `sanitize('<svg viewBox="…"><path …/></svg>')` keeps the mark
    intact. The probe does the wrap/sanitise/unwrap dance for that reason.
    Consequences nobody should rediscover:
    * `local/require-sanitizer` (FE-05) accepts
      `dangerouslySetInnerHTML={{ __html: DOMPurify.sanitize(x) }}`, so a bare
      mark passes the lint gate and renders **nothing** — a silent failure with a
      green gate.
    * FE-18's resolver and FE-31's tree row must both wrap before sanitising.
      The rule is "sanitise the whole `<svg>` element, never its content".
    Not fixed by exempting these marks from invariant 9: the invariant is right,
    the call shape was wrong.

22. **An inlined SVG's `id`s are global to the document, and two marks in the
    package use the same one.** `kotlin.svg` and `maven.svg` each define
    `<linearGradient id="a">` and paint themselves with `fill="url(#a)"`. Inlined
    into one page, `#a` resolves to whichever appears first in document order, so
    a `.kt` row sitting below a `pom.xml` row is painted with Maven's gradient.
    The generator now prefixes every `id` (and every reference to it) with the
    mark's name — `id="mit-kotlin-a"` — and the probe page puts `Main.kt` and
    `pom.xml` on screen together so the fix is visible. Two things follow:
    * the fallback route in DESIGN-SYSTEM §4.3 (hand-built tables pointing at
      SVGs) hits the same trap and needs the same namespacing;
    * a mark must never be rendered twice with its ids left as they are, which
      rules out `<use>`-based deduplication as an optimisation.

23. **`material-icon-theme`'s runtime entry has nothing the frontend can use.**
    The task says to inspect "the manifest and its typed helpers". The helpers
    (`fileIcons`, `folderIcons`, `generateManifest`, `Manifest`) are the
    *generator's* API — the code that builds a VS Code theme — and the shipped
    `dist/module/index.cjs` exports only `availableIconPacks` and
    `generateManifest`. There is no lookup function to call and no icon to
    import, so the only consumable surface is `dist/material-icons.json` plus the
    `icons/*.svg` files beside it, which is what the generator reads. Worth
    knowing before someone tries to "just import the package".
    Side note: importing it whole costs 136 689 B raw / 26 598 B gzip — the same
    size as the generated module, because the package is a table of *paths*, not
    the icons. The 1.68 MB never enters the bundle either way; the reason not to
    import it is that it answers no question, not that it is heavy.

24. **The marks carry their own colours, and the light scheme is where they
    wash out.** The old tree drew monochrome glyphs that inherited
    `--pico-muted-color`, so the tree's text colour set the contrast and it was
    the same for every file type. An SVG mark brings its own palette, and that
    colour is no longer the tree's to choose. Measured against the two stock
    surfaces — `#fff` (light `background.paper`) and `#121212` (dark) — taking
    the *best* contrast any part of a mark reaches:

    * **light: 9 of 105 marks reach nothing above 1.7:1** — effectively invisible
      at 16 px: `editorconfig` 1.21, `babel` 1.40, `deno` 1.45, `javascript`
      (`js`/`cjs`/`mjs`) 1.53, `database` (`db`/`sql`/`sqlite`/`psql`/`rdb`) 1.53,
      `ejs` 1.53, `mdx` 1.53, `contributing` 1.53, `tune` (`.env*`) 1.66.
      Widening the bar to 3:1 takes it to **43 marks**, and that includes
      `json`, `xml`, `zip`, `image`, `markdown`, `console` and
      the three state marks (`file`, `folder`, `folder-open`).
    * **dark: 1 mark** — `word` (`doc`, `docx`) at 2.53.

    So the light scheme is the problem, and it is a property of the icon set, not
    of one bad entry. Not fixed here: recolouring the marks would fork them from
    upstream and weaken the MIT attribution. It is a finding for the deferred
    palette decision (MIGRATION-PLAN §10) and for FE-31, which renders the rows
    and can put a surface behind the mark. The probe page shows both schemes side
    by side so the judgement is made against the real marks, and
    `docs/frontend/DESIGN-SYSTEM.md` §8 item 4 (a contrast check on the text the
    app renders) has to include the tree's icons, not only its labels.

## Frontend rewrite — findings from the `web-next/` e2e harness

Seen while building `web-next/playwright.config.ts`, `web-next/e2e/` and the
preview proxy. Reported, not fixed: each one is a property of the harness or of a
dependency, and the code follows what the tool actually does.

25. **Playwright starts its `webServer` entries *before* it runs `globalSetup`, so
    a build cannot be triggered from a global setup hook.** The task asks
    `web-next/e2e/global-setup.ts` to "build `web-next/dist` … instead of trusting
    a stale build". Read in the installed runner (`playwright@1.65.1`,
    `lib/runner/index.js`), `createGlobalSetupTasks` returns, in order:
    `createRemoveOutputDirsTask`, the **plugin setup** tasks — which is what
    `webServer` is turned into (`webServerPluginsForConfig` pushes a
    `WebServerPlugin` per entry) — then the global teardowns, then the global
    setups. Verified by probe: a marker written by the server process and one
    written by `globalSetup` land in that order. `web/`'s config gets away with a
    hook only because FastAPI serves `index.html` from a folder that already
    exists; `vite preview` **refuses to start** when `dist` is absent
    (`The directory "dist" does not exist. Did you build your project?`), so a
    hook that runs after the preview entry would only ever see the refusal. The
    new `global-setup.ts` therefore exports `prepareRun()` and the config calls it
    at evaluation time; the rule about a stale build still lives in that file, only
    the moment it is applied moves. Anyone who "restores" the registration loses
    the build and the run dies before a spec is loaded.

26. **The two suites pin different Chromium builds, so `web-next/` needs its own
    browser download.** `web/` has `@playwright/test` 1.64.1 (browser build
    `chromium-1248`) and `web-next/` resolves `^1.64` to 1.65.1 (`chromium-1255`).
    A machine that has run the old suite for months fails the new one with
    *"The Chromium this suite drives is not installed"* and a path under
    `~/Library/Caches/ms-playwright/chromium-1255/`. `cd web-next && npx playwright
    install chromium` fixes it. `docs/SETUP.md` names the command only for `web/`,
    and FE-49's documentation sweep should say it once per tree while both exist —
    or the harness's own error message (which does name the command) is the only
    guide.

27. **The preview proxy has to be configured in `vite.config.ts`, which the task's
    file list does not name.** `preview.proxy` is real and works in Vite 8.4
    (`PreviewOptions extends CommonServerOptions`, and `resolvePreviewConfig`
    answers `proxy: preview?.proxy ?? server.proxy`), but a Playwright `webServer`
    entry can only pass **command-line** options to `vite preview` — and
    `vite preview --help` lists no proxy flag. So the proxy lives in the config
    file, and the port it targets is handed to the preview process through the
    `NOJAE_API_ORIGIN` environment variable that entry sets. Verified end to end:
    with the API entry running, `GET /api/health` on the preview origin answers the
    real payload; with the API entry removed and the origin pointed at a free port,
    it answers **502** and the app's indicator reads `Disconnected`. `ws: true` is
    what will carry the terminal's socket through the same prefix in Phase 3 —
    Vite's proxy handles the `upgrade` event for a context whose `ws` is on.

28. **`tsconfig.json` now includes `playwright.config.ts`, and that immediately
    rejected the old config's `launchOptions` shape.** The quality gate says one
    tsconfig covers `src`, `tests` and `e2e`; the harness lives at
    `playwright.config.ts`, so it was added to `include`. With
    `exactOptionalPropertyTypes: true`, the shape `web/playwright.config.js` uses —
    `launchOptions: { executablePath: EXECUTABLE_PATH }` where the variable is
    `string | undefined` — is a type error (`TS2769`), because a key holding
    `undefined` is not the same to the launcher as an absent key. The new config
    writes `EXECUTABLE_PATH ? { executablePath: EXECUTABLE_PATH } : {}`. The old
    file is JavaScript and is never type-checked, so it carries the mistake
    unnoticed; a later task copying that line into a `.ts` config will hit it.

## Frontend rewrite — findings from porting the domain rules to TypeScript

Seen while porting `web/src/lib/{fuzzy-match,path-location-policy,search-scope}.js`
into `web-next/src/shared/domain/`. Reported, not fixed: `web/` is the reference
tree until the cutover.

29. **`web/src/lib/fuzzy-match.js` returns a span of `[undefined, NaN]` for a
    one-character query that is absent from the path.** Verified against the old
    module: `fuzzyMatch('z', 'a.py')` answers `{ score: -4, spans: [[undefined,
    NaN]] }`. The query's only character can be the one the skip tolerance drops,
    which leaves `bestSubsequence([])` succeeding with `indices: []`; the span
    merge then reads `indices[0]`, which is not there. `web/src/components/QuickOpenDialog.vue`'s
    `slices()` survives it by accident — `path.slice(undefined, NaN)` is `''` —
    so it renders an empty `<span>` rather than breaking. The port
    (`web-next/src/shared/domain/fuzzy-match.ts`) emits **no spans** when nothing
    was matched, and pins that with a case. Not fixed in `web/`: it is the
    reference tree until the cutover, and the ranking itself is unaffected.

## Frontend rewrite — finding from porting the editor facts and the tree menu

Seen while porting `web/src/lib/{editor-keys,editor-facts,tree-menu}.js` into
`web-next/src/shared/domain/`. Reported, not fixed: the fix is a decision about
who owns the state, and no task in the lot was written to make it.

30. **The status bar's buffer-facts sink has no owner in the target layout.** In
`web/`, `lib/editor-facts.js` formats the four labels and
`composables/useEditorFacts.js` *holds* them — a reactive object keyed by path,
with `reportFile` / `reportCursor` / `clearEditorFacts` as the only writers, and
`MonacoEditor.vue` as the only reporter. `web/tests/editorFacts.test.js` asserts
both halves: ten label cases and four sink cases (a cursor report is dropped for
a path it does not describe; a partial report replaces the whole set). The
target's `shared/domain/editor-facts.ts` is the label half only — `shared/` holds
pure functions, and a sink is session state, so it belongs in `store/`. But
`docs/frontend/ARCHITECTURE.md` §2 lists no `store/editor-facts.ts`, and no task
in the lot names it: FE-30 (`store/editor.ts`) delivers buffers, tabs and cursor
*memory*, FE-35 (Monaco) reports the facts, FE-38 (`DiagnosticsStrip`) renders
them. The four sink rules are behavioural and are not covered by any lint rule,
so nothing in the plan re-tests them. Whoever lands FE-35 or FE-38 has to give
the sink a home and carry those four cases with it; the "absent, not stale" rule
DESIGN-SYSTEM §1 states for a diff tab is the path-keying rule in that sink.

## Frontend rewrite — findings from porting the render layer

Seen while porting `web/src/lib/{markdown,markdown-preview,hljs,mermaid}.js` and
`markedKatexBrackets.js` into `web-next/src/shared/render/`. Reported, not fixed:
each one is a property of the enforcement mechanism or of a dependency, and the
code follows what the library actually answers.

31. **The private-use collision finding 15 predicted is resolved, and the
    resolution leaves a blind spot.** `TOOL_LINE_MARKER` now lives in
    `web-next/src/shared/render/markdown.ts` as
    `String.fromCharCode(0xe000)` — the same code point the current app uses, so a
    transcript written by either tree renders the same way, and `npm run lint`
    stays green. The consequence nobody should mistake for safety: `local/private-use-code-point`
    reads a literal's *value*, so a code point assembled by a call is invisible to
    it by construction. The rule cannot tell "a rendering sentinel" from "a Nerd
    glyph creeping back", and the only thing keeping that marker honest is the
    test `keeps the sentinel the chat store injects, spelled as a number` in
    `web-next/tests/sanitize.test.ts`. FE-21 (the chat store injects the marker)
    and FE-22 (the copy chip strips it) inherit that dependency.

32. **`local/require-sanitizer` matches a *name*, not an *origin*, so a direct
    DOMPurify call satisfies it.** Probed: `el.innerHTML = DOMPurify.sanitize(html)`
    in `src/features/workbench/` passes `npm run lint`. Invariant 9 is not broken
    by that line — DOMPurify does run — but the "one sanitizer entry point"
    discipline is: a second call site configures its own profile, and finding 21
    (DOMPurify empties a bare SVG fragment) is exactly what a locally configured
    call gets wrong. The same hole accepts any local function named `sanitize`.
    Closing it means checking the *import* of the name against
    `shared/render/sanitize.ts` — `eslint-local-rules/paths.mjs` already exports
    an unused `resolvesTo()` for that shape of question — and it would break every
    existing `RuleTester` case in `web-next/tests/eslint-local-rules.test.ts`,
    whose snippets declare no imports at all. Not done here: FE-14 authorises
    fixing the rule only when it fails to fire on a raw assignment, and it does
    fire (`el.innerHTML = html` → `local/require-sanitizer`, verified by probe).

33. **`renderMarkdown`'s `mermaid: true` placeholder is invisible to the
    sanitizer only because DOMPurify's default profile allows `data-*`.** The
    fence's source travels as `data-src`, base64 of UTF-8, and survives
    `sanitize()` with no options — an earlier draft of `sanitize.ts` passed
    `ADD_ATTR: ['data-src']` and that option is dead weight, since DOMPurify
    accepts `data-*` by default. Verified both ways: with the option the output is
    byte-identical. Recorded because the next person to touch `sanitize.ts` will
    reach for an allow-list when a placeholder stops hydrating, and the real
    answer is in `shouldMutateType`-style DOMPurify defaults, not in this file.
    The behaviour itself is pinned by `a closed mermaid fence survives as a
    placeholder carrying its source`.

34. **Mermaid's `parse` answers `ParseResult | false`, not `boolean`.** The old
    `mermaid.js` is untyped and tests the return value for truthiness, which still
    works; the typed port cannot *declare* it as `Promise<boolean>` —
    `mermaid.d.ts` answers `parse(text, { suppressErrors: true }): Promise<ParseResult | false>`.
    `web-next/src/shared/render/mermaid.ts` therefore imports mermaid's own
    `Mermaid` type for the lazy promise instead of restating a signature, and the
    `if (!ok)` test is unchanged. Not a bug in mermaid; it is the one place where
    porting "unchanged" still needs a type note, and a later task copying the old
    file's shape into a `.ts` signature will hit it.

## Frontend rewrite — findings from porting the Monaco surface and the LSP bridge

Seen while porting `web/src/lib/{monaco-surface,monaco-lsp}.js` into
`web-next/src/features/editor/`. Reported, not fixed: each one is a property of a
dependency or of the layout, and the code follows what the library answers.

35. **Material UI 9 has no monospace typography token to read.** DESIGN-SYSTEM §5
    says `monoFontFamily()` is renamed to "read the MUI theme token", and §4.5
    repeats it — but `@mui/material@9.6` declares no `fontFamilyMono`: it is
    absent from `FontStyle`/`FontStyleOptions` (`styles/createTypography.d.ts`),
    absent from the emitted variables (the `--mui-font-*` set is exactly the 14
    variants — `grep -rl fontFamilyMono node_modules/@mui` answers nothing), and
    `theme.typography.fontFamilyMono` is `undefined` at runtime. There is
    therefore **no existing token to point the reader at**, and the rewrite has to
    name one. `web-next/src/app/theme/mono.ts` adds a `mono.fontFamily` theme key
    (the same augmentation pattern FE-03 used for `density`), which MUI's variable
    layer publishes as `--mui-mono-fontFamily`; `monoFontFamily()` reads that
    variable and falls back to the same token. Two consequences for later tasks:
    the variable's *name* is a string the reader spells, so
    `web-next/tests/monacoSurface.test.ts` pins it against
    `theme.getCssVar('mono-fontFamily')` — renaming the theme key without that
    test makes the reader silently fall back forever; and FE-35's custom Monaco
    theme should derive its colours the same way, through
    `theme.getCssVar(...)`, because that is the only form both sides can read.

36. **The monospace variable does not exist until React has mounted, which is a
    real change from the Pico tree.** In `web/`, `--pico-font-family-monospace`
    came from `src/styles/theme.css`, a static stylesheet: it was on
    `<html>` before any script ran, so `monoFontFamily()` could never miss it. In
    the target the variables are injected at runtime by `ThemeProvider`, so a
    Monaco surface that asks before the provider has written its style sheets
    reads an empty string. The port handles it by falling back to the theme
    token itself rather than to a browser default, and
    `web-next/tests/monacoSurface.test.ts` asserts both halves (the published
    variable wins; the token answers when nothing is published). The same
    difference applies to every colour role in `app/theme/roles.ts` — they are all
    CSS variables now, so a non-React surface that reads one at boot gets nothing
    unless it is under the provider. Not a defect; it is what "the theme lives in
    `app/theme/`" costs, and it is the reason the fallback has to be the token.
37. **`monaco-editor@0.57`'s `typings` field points at a file the package does not
    ship.** `package.json` says `"typings": "./esm/vs/editor/editor.main.d.ts"`,
    and that path does not exist in the installed tree; the real type entry is the
    `exports` map's `"."` → `./esm/vs/index.d.ts`. It costs nothing today because
    every resolver used here (tsc with `moduleResolution: bundler`, Vite, Vitest)
    reads `exports`, but it is why `web-next/src/env.d.ts` exists: the surface
    module imports only `?worker` specifiers, never `monaco-editor` itself, so
    nothing loads the package's `declare global { var MonacoEnvironment }`, and
    without that reference the worker assignment is implicit `any` and the
    type-check gate stays green on a lie.

## Frontend rewrite — findings from the `web-next/` session and workspace stores

Seen while writing `web-next/src/store/workspace.ts`, `web-next/src/store/session.ts`
and their tests. Reported, not fixed: each one is a property of TanStack Query or
of the split the task draws, and the code follows what the library answers.

38. **`invalidateQueries` refetches a workspace-scoped key *for the folder that was
    just left*, unless `refetchType: 'none'` is set.** The default is
    `refetchType: 'active'`, and a workspace-scoped query is still `active` at the
    instant of the move: the component that holds it has not re-rendered with its
    new key yet, so the old key (`['fs','tree',OLD_ROOT,…]`) is live and gets
    refetched. Verified by probe — with the default, a switch to a second folder
    put a third `GET /api/fs/tree?workspace=<old folder>` on the wire after the
    `POST`-equivalent read had already adopted the new one. That is the exact stale
    request the feature exists to prevent, and it is invisible in the UI because
    the answer lands under a key nobody reads. `invalidateWorkspaceScoped()`
    therefore passes `refetchType: 'none'`: the group is marked stale and dropped,
    and each holder re-fetches on its **own new key**, which it gets by selecting
    the folder from the store. Anyone who "simplifies" that call back to the
    one-argument form reintroduces the request; `tests/workspaceSwitch.test.ts`
    asserts the folder each listing named, in order.

39. **A store that invalidates has to reach the *same* `QueryClient` the components
    render against, so the instance is now a module export.** `providers.tsx` used
    to build its own client with `useState(createQueryClient)`; a store calling
    `createQueryClient()` would have invalidated a copy and left every answer the
    screen was showing exactly as stale as it was, with a green test suite either
    way. `src/app/query-client.ts` now exports `queryClient` (the instance) beside
    `createQueryClient` (the factory, kept so a test can set its own waits), and
    `Providers` uses the instance. Consequence for the rest of the lot: a unit test
    that renders a query holder must wrap it in
    `QueryClientProvider client={queryClient}` — the app's client, not a fresh one —
    or the invalidation under test cannot be observed. `tests/apiClient.test.ts`
    still tests the *defaults* through the factory, which is the split the export
    comment states.

40. **An invalidated query is not removed from the cache, so `getQueryData` is the
    wrong thing to assert after a switch.** With `refetchType: 'none'` and no
    observer left, the old key's entry keeps its previous `data` and only flips
    `isInvalidated: true`; it disappears when the garbage collector runs, which in
    a test is a `gcTime` away. The first version of `workspaceSwitch.test.ts`
    asserted `toBeUndefined()` and failed with the old root's rows still in hand —
    a genuinely correct cache being read as a bug. The suite asserts
    `getQueryState(key)?.isInvalidated === true` plus "no later request names the
    old folder", which is the behaviour that actually matters. A later task that
    wants the entry gone has to wait for `gcTime`, not for the switch.

41. **`sessionStorage` and `localStorage` are read at module load, so a suite that
    wants to watch hydration must `vi.resetModules()`.** `store/session.ts`
    hydrates its panel widths and its two layout flags when it is imported, and
    `store/workspace.ts` does the same for the tab's folder. That is deliberate (a
    splitter's first paint is the width the user left, and a reload shows its
    folder instead of an empty box while the boot read is in flight), but it means
    "what a reload restores" is not observable through the already-imported
    singleton. `tests/chatLayoutFocus.test.tsx` imports a fresh instance of the
    store for that one case. Writing the stored value and then asserting against
    the live store — the obvious shortcut — tests nothing.

42. **There is no `POST /api/workspace`, so "set the workspace as a mutation" cannot
    be a mutation against a write route.** The task's deliver list says *"the `POST`
    that sets it as a mutation"*; `src/api/routes/workspace.py` declares one route,
    `@router.get("/workspace")`, and API-CONTRACT §2's inventory lists only that GET.
    The gesture is a **read asked about the typed folder** — the client asks *before*
    adopting the answer, which is what makes the server's canonicalisation the value
    the tab stores. `setWorkspace()` is therefore written as a mutation in behaviour
    but not in transport: one attempt (`apiGet`, no retry — a second attempt would be
    the doubling API-CONTRACT §7 refuses), no cache entry (a folder the user was
    refused must not be able to answer a later request), and the workspace-scoped key
    group invalidated on success. The boot read *is* a Query read, under
    `queryKeys.workspace(stored)`, because there the folder is known in advance and
    the answer is cacheable. Anyone who adds a `POST /api/workspace` to the backend
    gets to collapse this; until then the one-route shape is the contract.

## Frontend rewrite — findings from the `web-next/` conversation rendering

Seen while writing `web-next/src/features/workbench/conversation/`. Reported, not
fixed: both are properties of Material UI 9, and the code follows what the
library does.

43. **MUI 9's slot props reject a `data-*` key, so a testid on a slot is a type
    error.** `Dialog`'s `slotProps.paper` is typed as
    `SlotProps<ElementType<PaperProps>, …>`, and `tsc` answers *"'data-testid'
    does not exist in type …"* — MUI widens slot props through
    `WithDataAttributes<T>`, which is a **no-op until the consumer opts in** by
    augmenting `DataAttributesOverrides` in `@mui/utils/types`. The package
    documents the opt-in and its two forms (a loose `` data-${string} `` index
    signature, or explicit keys). `src/mui-testids.d.ts` declares the one key the
    convention uses, because the loose form would let a misspelt testid through
    the gate that exists to catch exactly that. Two consequences for the rest of
    the lot: any task putting a testid on a MUI **slot** (`slotProps.paper`,
    `slotProps.backdrop`, …) needs that declaration, and a task putting one on a
    component that forwards its own props (`Paper`, `Box`, `Button`) does not —
    which is why the trap looks arbitrary. The same widening covers `ownerState`
    callbacks: a slot prop written as a function needs the key inside the
    returned object, not beside it.

44. **An open MUI modal marks the rest of the document `aria-hidden`, so a role
    query cannot reach the surface behind it.** With the lightbox open,
    `screen.getByRole('button', …)` finds nothing outside the dialog — Testing
    Library honours `aria-hidden`, and the thumbnails that opened it are now
    unreachable by name. `chatImagesPerMessage.test.tsx` therefore reaches a
    thumbnail through the card's own `[aria-label^="View "]` when a second card
    has to be clicked while the lightbox is up. This is correct behaviour for a
    screen reader and a trap for a test: an e2e spec that clicks a second
    thumbnail by role while the lightbox is open will time out rather than fail
    with a message naming the reason.

## Frontend rewrite — findings from the `web-next/` composer

Seen while writing `web-next/src/features/workbench/composer/` and its suites.
Reported, not fixed: each one is a property of Material UI 9 or of React, and the
code follows what the library answers.

45. **MUI 9's `NativeSelect` sends unknown props to the wrapper, not to the
    `<select>`.** `<NativeSelect title="…" aria-label="…">` renders the title on the
    `MuiInputBase` div and leaves the real `select` unnamed, so
    `screen.getByLabelText('Agent mode')` finds nothing and a spec's
    `toHaveAttribute('title', …)` reads `null`. Verified against the installed
    source: `NativeSelect` spreads `...other` onto the cloned `Input` and forwards
    only `inputProps` to `NativeSelectInput`, which is the component that renders
    the `select`. The fix is `inputProps={{ 'aria-label', title }}`. Consequence for
    the rest of the lot: any MUI component whose *label* or *tooltip* must land on
    the native element (`NativeSelect`, `TextField`'s `htmlInput` slot) needs the
    slot form, and the rule is invisible in a screenshot — it only shows up as a
    query that cannot find the control.

46. **React 19's synthetic keyboard event does not carry `isComposing`, so the IME
    guard has to read the native event.** `web/src/components/WorkBenchInput.vue`
    tests `event.isComposing` on the event Vue hands it, which *is* the native one;
    React's `KeyboardEvent` synthetic has no such field (`KeyboardEventInterface` in
    `react-dom` lists `key`, `code`, the modifiers, `repeat`, `locale`, `charCode`,
    `keyCode`, `which` — no `isComposing`). A port that keeps the check on the
    synthetic object reads `undefined` and treats every IME-candidate Enter as a
    send, which is the exact bug the guard exists for, and the ported test fails
    with `defaultPrevented: true` where the old one had `false`.
    `Composer.tsx` reads `event.nativeEvent.isComposing`. Anyone adding another key
    handler with an IME guard has to do the same, and `tests/composerEnterToggle.test.tsx`
    is the only thing that notices when they do not.

47. **The composer's own testids replace the class hooks the old e2e spec
    `10-composer-enter-toggle.spec.js` queries.** That spec reaches the toggle, the
    Stage button, Send and the textarea through `.chat-enter-mode`, `.chat-stage`,
    `.chat-send:not(.chat-stop)` and `.chat-textarea`; the new tree names them
    `composer-enter-toggle`, `composer-send`, `composer-stop`, `composer-draft`
    (TESTIDS.md), and there is no Stage button until FE-24. This is the intended
    direction — a testid is the contract and a Material or Pico class is not — but
    it means the old spec cannot run against `web-next/` unchanged, and
    MIGRATION-PLAN §7 says specs are re-pointed rather than deleted. FE-29 owns that
    rewrite; until then the row-order assertions in
    `tests/composerEnterToggle.test.tsx` pin only the two controls this task ships
    (the toggle and Send/Stop), not the three-verb row.

## Frontend rewrite — findings from the `web-next/` staged strip

Seen while writing `web-next/src/features/workbench/composer/StagedStrip.tsx`,
`use-composer-staging.ts` and the two ported suites. Reported, not fixed: each one
is a difference the task's own file list creates, and the fix belongs to the task
that owns the surface.

48. **The strip moved out of the conversation pane, so the pane's auto-scroll no
    longer counts a stage.** In `web/`, `WorkBenchView.vue` draws
    `StagedMessageStrip` **inside** `.chat-output`, and `contentVersion` (line 75)
    feeds `state.staged` into the string the pane's auto-scroll re-anchors on — so
    staging scrolls the pane the way typing does, and `workbenchStagedStrip.test.js`
    asserts exactly that ("the pane's auto-scroll tracks the strip"). ARCHITECTURE
    §2 puts `StagedStrip` in `features/workbench/composer/`, and the composer is a
    sibling of `MessageList`, not a child: a stage now changes neither the pane's
    height nor its scroll source, and the case is **dropped with the mechanism**.
    Nothing is lost that the user can notice (the flush, which does grow the pane,
    still re-anchors), but the old assertion cannot be ported and FE-29 must not
    re-add it. `MessageList`'s comment now states the new fact.

49. **The edit-last gesture has no affordance in `web-next/`, and no task names
    one.** `store/chat.ts` owns both halves of the verdict — `lastUserGroup()` and
    `dropLastUserGroup()` — and `tests/chatEditGroup.test.ts` holds the store to
    them, including "the group's first message is the strip's first row". But
    `prependStagedRows()` has **no caller** in `src/`, and no card draws the pencil
    `web/src/components/WorkBenchView.vue` renders on the group's first message
    (`aria-label="Edit the last unanswered messages"`). Three cases of the e2e spec
    `12-staged-messages` drive that button, and FE-29 is told to port the spec; the
    Phase 2 task list (FE-22 conversation rendering, FE-23 composer, FE-24 staged
    strip) never names the affordance. Whoever lands FE-29 either adds the pencil
    and the `dropLastUserGroup` → `prependStagedRows` wiring, or the spec's three
    cases have nothing to click. Not added here: FE-24's deliver list is the strip,
    the Stage control and the flush.

50. **A folder move no longer discards the strip, and the old app reported the
    loss.** `web/src/composables/useChat.js:299` `discardStagedForReRoot()` empties
    `state.staged` when the tab's working location is replaced, and writes the
    sentence "`N staged messages were discarded before being sent`" to the chat
    error line — through the `registerReRootHandler('chatStrip', …)` registry that
    ARCHITECTURE §3.2 deletes. The target's replacement for that registry is
    `invalidateWorkspaceScoped()` (`store/workspace.ts`), which invalidates query
    keys only and reaches no store slice, so staged rows now **survive a move** to
    a folder they were not written for. FE-24's own rule list says "a restart of the
    conversation and a flush are the only things that empty it", so this task
    implements the survival rather than the discard; the discarded-and-reported
    behaviour is unowned by any task in the lot. If it is wanted, it is one call in
    `setWorkspace()`'s success path — and it needs its sentence, because a silent
    loss is what the old comment refused.

51. **`stageDraft`/`dropStagedRow`/`pullStagedRowBack` take `busy` as an argument,
    which is not the shape the other composer hooks have.** `use-attachments.ts`
    receives `{ locked }` and `use-composer-send.ts` receives `{ busy }`, so the
    staging verbs follow them rather than reading the chat slice: the composer's
    busy answer is `phaseInFlight(phase) || batch.active`, and `batch.active` is a
    **prop** (the lot is FE-28's), so a verb that asked `useChatStore.busy()` alone
    would stage into a strip it could not empty while a lot ran — the first version
    of this file did exactly that, and `composerEnterToggle.test.tsx`'s
    batch case caught it. Consequence for FE-28: the batch store's `lotActive` flag
    and the `batch` prop must stay in step, or the Stage button and the Send button
    disagree about who owns the conversation.

52. **A staged row carries no `html`, so the strip renders `raw` — a deliberate
    change from the old row shape.** `web/`'s rows hold `html`, produced by
    `flushDraftHtml()` at stage time, and `StagedMessageStrip.vue` paints it with
    `MarkdownStream :html=`. The target's transcript holds `raw` everywhere
    (`shared/domain/chat-message.ts`) and `MarkdownStream` is the one seam that
    renders it, so a row that carried pre-rendered HTML would put a second copy of
    one message in the state and a second render path in the feature. The old
    suite's assertion that a row's `html` is the renderer's output is therefore
    ported as its opposite: the row's `raw` is the trimmed text as typed and
    `html` is **absent** (`chatStaging.test.tsx`, "keeps the row's text raw"), and
    the rendered result is asserted on the DOM (`<strong>` in the row). The
    `chatStagedRow`-class and `theme.css` assertions of the original have no target
    to read in a tree with no stylesheet, so the two that carried real behaviour —
    the refused row is marked by more than colour, and the strip is a scroll box —
    are ported against computed styles instead.

## Frontend rewrite — findings from the `web-next/` reasoning panel and caret column

Seen while writing `web-next/src/features/workbench/reasoning/`,
`caret/CaretColumn.tsx`, the rewritten `WorkBenchView.tsx` and the focus axis in
`store/session.ts`. Reported, not fixed: each one is a property of React, of
Material UI, or of a seam this task opens for the next.

53. **The row cache cannot be keyed on the block object, which is what the ported
    module's comment implies.** `web/src/components/WorkBenchToolPanel.vue` keeps
    its line caches in a `WeakMap` keyed by the block, and that works because
    Vue's reactivity mutates `block.text` on the *same* object. The target's
    transcript is immutable: `snapshotAssistant` copies every block on every
    flush (`shared/domain/chat-message.ts`), so a `WeakMap` keyed by the block
    misses on every painted frame and re-wraps the whole session each time — the
    exact cost `shared/domain/reasoning-lines.ts` exists to avoid.
    `features/workbench/reasoning/timeline.ts` therefore keys on
    `${message.id}:${blockIndex}`, which is stable through every flush, and
    `pruneRowCaches` releases the entries of a thread that left (Restart, the
    edit gesture) so the cache is bounded by the conversation. Anyone reading the
    FE-15 module's "keyed by the block" note against the new tree should not
    take it literally.

54. **`sx` does not scale `height` by the spacing factor, and a 1.25 px splitter
    is an un-draggable one.** `barStyle` in `WorkBenchView.tsx` first read
    `height: 1.25`, expecting the 8 px spacing unit that `p`, `m`, `gap` and
    `width` use. `height` is not one of MUI system's scaled keys, so the number
    went through as raw CSS: the bar rendered 1.25 px tall, `elementFromPoint`
    answered the composer instead of the separator, and the drag silently did
    nothing — a green unit suite (jsdom lays nothing out) and a broken splitter
    in the browser. Found only by driving a real Chromium and reading
    `getBoundingClientRect()`. Written as `'10px'` now. The rule for the rest of
    the lot: in `sx`, a bare number is a spacing multiple only for the properties
    the system scales; anything that is a plain CSS length (`height`,
    `min-height`, `line-height`, `fontSize`) needs its unit.

55. **ESLint 10 with `react-hooks/recommended-latest` rejects a `setState` in an
    effect body, so the frozen window has to be adjusted while rendering.**
    `web/`'s panel decides its pinned row count in a `watch(busy, …)`; the
    React-port equivalent — `useEffect(() => setPinnedRows(busy ? rows : 0),
    [busy, …])` — fails `npm run lint` with
    `react-hooks/set-state-in-effect`. The accepted form is the documented
    "adjust state when a prop changes" pattern: compare during render and
    `setState` from the render body (`if (pinned.busy !== busy) setPinned(...)`),
    which also removes the one frame at the unfrozen size an effect would paint
    first. Later tasks hitting the same rule (FE-27's clock, FE-30's editor
    state) should reach for that form rather than for an effect.

56. **`useSplitter`'s handle props had to become a named type, and it gained
    `onPointerCancel`.** FE-16 returned `handleProps` as an inline `as const`
    object, whose literal `cursor`/`role` types fight MUI's `Box` prop types once
    the same element also carries `sx` and `data-testid`. `SplitterHandleProps` is
    now exported from `shared/hooks/use-splitter.ts` so a caller can name what it
    spreads. The same edit re-added `onPointerCancel`, which `web/`'s template
    bound (`@pointercancel="…onPointerUp"`) and the React hook did not: a touch
    gesture the OS takes over left the drag armed, so the next move resized without
    a button held. FE-30/FE-34 reuse the same hook and get both changes for free.

57. **The tools dock is a wired empty pane until FE-26, and its geometry is
    already fixed.** `workbench-tools-dock` carries the ref the splitter
    measures, the dragged `chatToolsColumn` basis, the 104 px floor and the
    `display: none` that the reasoning focus puts on it; the dock's panels, its
    head strip and its fold control are FE-26's deliverables and are not here.
    FE-26 renders *into* that box and must not re-do the wiring — and the fold's
    busy guard is already in `store/session.ts` as `foldDock(collapsed, busy)`,
    so the dock's button only has to be disabled beside it. The column's width is
    likewise a JS constant here (`2 × 248 + 8`); if FE-26 wants the panels' width
    in the theme instead, that constant is the one place to change.

58. **The focus axis lives in `store/session.ts`, not in a `store/layout.ts`.**
    The task's file list names `store/session.ts` (layout fields) and
    ARCHITECTURE §2 lists `session.ts — active view, layout, panel visibility`,
    so the axis is three fields of that store (`focusView`, plus the two
    persisted flags) read through the exported `focusOf(state)` selector. An
    earlier draft put it in its own slice with a `useSessionStore.subscribe`
    keeping the derived value in step; that worked but added a second store and a
    subscription whose only job was to prevent a stale derived field. `focusOf`
    is computed at read time, so no field can lag. Recorded because
    `docs/frontend/ARCHITECTURE.md` §2 does not name the axis at all, and a later
    task looking for `store/layout.ts` will not find one.

## Frontend rewrite — findings from the `web-next/` tools dock and focus gutter

Seen while writing `web-next/src/features/workbench/tools/` and its six suites.
Reported, not fixed: each one is a property of Material UI, of the read
discipline, or of a testid contract this task renames.

59. **A Material icon's `data-testid` exists only in a development build.**
    `@mui/material/SvgIcon/createSvgIcon.js` writes
    `"data-testid": process.env.NODE_ENV !== 'production' ? `${displayName}Icon` : undefined`,
    so the name that identifies *which* icon was drawn — `OpenInFullOutlinedIcon`,
    `ChevronLeftOutlinedIcon`, … — is **absent from `web-next/dist`**. Verified
    against the built app in Chromium: the three gutter marks render as
    `<svg class="MuiSvgIcon-root …">` with `data-testid` `null`, and the only
    thing that distinguishes them is their `<path d>`.

    Consequence, and it is FE-29's: the rewritten `05-workbench-focus.spec.js` is
    told to assert "each mark is one `SvgIcon`, each state draws a different one".
    It cannot do that by testid against the built app. It has to either compare
    the `d` attribute (a Material path string is a design detail, so that is a
    brittle contract), or the marks need their own `data-testid` written by the
    app (`<OpenInFullOutlinedIcon data-testid="…">` — `SvgIcon` spreads `...other`
    onto the `<svg>`, so it works, and `src/mui-testids.d.ts` already types the
    key). Not done here: the unit suite runs in development mode, where the
    Material name *is* present, so `tests/workbenchGutter.test.tsx` asserts on it
    and is honest about what it reads. Whoever lands FE-29 decides the e2e form.

60. **MUI 9's `Switch` sends `aria-label` to the wrapper, not to the
    `role="switch"` input** — the same trap finding 45 records for
    `NativeSelect`, on a different component. `<Switch aria-label="…">` puts the
    name on the `MuiSwitch-root` span, which carries no role, and leaves the
    element that *is* the switch unnamed: `getByRole('switch')` then answers an
    element with no accessible name, and a spec reaching a hub row by name times
    out. Verified in the browser: `input[role=switch]` had `aria-label` `null`
    while its ancestor span held the sentence. The fix is
    `slotProps={{ input: { 'aria-label', 'data-testid' } }}`, which is also where
    the testid has to go for the same reason (TESTIDS rule 1: the attribute belongs
    on the element the user acts on). `tests/workbenchLspPanel.test.tsx` now
    asserts the name and that the testid and the role resolve to one element.

61. **The dock is the first component-driven workspace-scoped read, and it has to
    wait for `booted` like every other one.** `store/hubs.ts` reads `GET /api/mcp`
    and `GET /api/lsp` through `queryKeys.mcp(root)` / `queryKeys.lsp(root)`, and
    `ToolsDock` triggers the snapshot on mount. Mounted at boot, it fires before
    `loadWorkspace()` has answered, so the folder it names is `''` and the server
    refuses with **422** — two red console errors on every load, and the panels
    start empty until the next move. `App.tsx`'s comment already states the rule
    ("each such read stays `enabled` until `booted` turns true … issued early, one
    of those reads would name no folder and answer about the server's own"), but
    nothing enforces it, so the effect now checks `booted` first. Verified in
    Chromium: before, `GET /api/mcp` and `GET /api/lsp` with no `workspace` param
    answered 422; after, zero console errors and the rows arrive. The same trap is
    open for every workspace-scoped read FE-30 → FE-41 mount from a component
    (the tree, git status, batch tasks, search): none of them is gated by a lint
    rule, and a jsdom suite that seeds the store never sees the failure.

62. **Two testid renames landed in this change, and the specs that use them are
    FE-29's.** The caret column's three controls were `workbench-caret-focus /
    -hide / -live-view` in FE-25; the strip that holds them is now a component of
    its own (`tools/FocusGutter.tsx`), so they are `workbench-gutter-focus /
    -hide / -live-view` and the strip is `workbench-focus-gutter`. The dock adds
    `workbench-tools-dock-body` (the dock's own element) beside the existing
    `workbench-tools-dock` (the pane the splitter sizes) — the two are different
    elements and a spec that means one must name it. `tests/workbenchCaretColumn.test.tsx`
    was updated in the same change, per TESTIDS rule 4; `web/e2e/05-workbench-focus.spec.js`
    is untouched by instruction and is rewritten by FE-29.

63. **Three of the ported files' structural halves had nothing to read, and where
    their assertions went instead.** `web/tests/workbenchToolsColumnWidth.test.js`
    read `src/styles/theme.css` for two cases: the selector list that reaches
    `.chat-col--left` (proof that no width variant targets the column) and the
    `.chat-hub-empty { overflow-wrap: break-word }` rule. The target ships no
    stylesheet — the geometry is `sx` on the elements — so both are ported as
    assertions on the rendered elements: the column's `flex` basis is one value in
    all four hub states, each panel keeps `1 1 248px`, and the empty line resolves
    to `overflow-wrap: break-word`. `web/tests/workbenchGutter.test.js`'s
    `BI-UI-GLYPHS` block check is **dropped, not converted** (MIGRATION-PLAN §8:
    a lint rule forbidding a marker nothing writes would enforce nothing); what
    replaces it is the FE-05 PUA rule, which was proven to fire — pasting
    `\uF066` into `FocusGutter.tsx` fails `npm run lint` with
    `Private-use code point U+F066 … Use a Material Icon or an SVG instead`.
    `web/tests/hubPanelsCarryWorkspace.test.js` also drove the two **Settings**
    hub reads (`useAppShell.loadMcp/loadLsp`); those are the Settings task's, and
    the ported file covers the conversation-scoped pair and the restarts.

## Frontend rewrite — finding from the `web-next/` session meters

Seen while porting `sessionStats` (the clock, the two counters, the gauge).
Reported, not fixed: the file that owns it belongs to an earlier task.

64. **A `done` frame's `contextTokens` never reaches the transcript message, so
    the occupancy badge reads `— ctx` for every turn that ran no tool round.**
    `web-next/src/shared/stream/turn-writer.ts` `done` handler builds the
    occupancy pair and puts it **only** into the `turn` effects
    (`ask({ turn: { …, ...occupancy } })`); `store/chat.ts` `applyEffects` merges
    that into `state.turn` and nowhere else. The message's own
    `contextTokens` is written by the `usage` handler alone — and the backend
    emits `usage` only around a tool round (`src/core/chat.py`: the two `usage`
    emits are inside the tool-loop branches), so a plain answer carries its
    occupancy on `done` and nothing copies it.

    The old composable writes it to the message (`web/src/composables/useChat.js`
    `case 'done'`: `if (typeof data.contextTokens === 'number' && … > 0)
    assistant.contextTokens = …`), which is why the same fixture reads
    `ctx 900 / 8.2k` in `web/tests/sessionStats.test.js` and `— ctx` in the
    ported one. Verified by dumping the transcript after a `DONE`-only turn:
    the assistant message holds `contextTokens: 0` while `state.turn` holds
    `contextTokens: 120`.

    Consequence for the meters: the occupancy badge and the context gauge are
    blank between turns for a conversation that never called a tool — the figure
    the badge is supposed to **keep until the conversation is restarted** never
    arrives. `contextUsage()` reads the newest *message* with a figure, exactly
    as the old composable does, so the derivation is right and the write is
    missing. Not fixed here: the fix is one line in the `done` handler
    (`assistant.contextTokens = frame.contextTokens` when it is > 0), which is
    FE-21's file and its suite. The ported `sessionStats` case asserts the
    occupancy path through a `usage` frame, which is the one that works today,
    and says so where it stands.

65. **One `web-next/` unit test is red before this task, and it is not the meters'.
    ** `tests/appBar.test.tsx` › "applies on Enter, and asks for nothing else"
    asserts that a folder move asks for **one** request; it now sees three, the
    two extra being `GET /api/mcp` and `GET /api/lsp` for the new folder. Verified
    red on a clean tree (`git stash` of the FE-27 changes, same failure), so it
    landed with FE-26's component-driven hub read — which finding 61 already
    describes as the trap, and the dock's snapshot on a folder move is arguably
    correct behaviour that the older assertion predates. Not fixed and not
    re-asserted here: deciding whether the test or the read is wrong belongs to
    FE-26's perimeter (or to FE-29, which rewrites the workspace-switch specs).

## Frontend rewrite — findings from the Phase 2 e2e gate (`web-next/e2e/`)

Seen while porting the seven WorkBench specs. Reported, not fixed: each one is a
gap between what a spec needs and what the Phase 2 tree ships, or a measurement
that belongs to an earlier task's file.

66. **The `done` frame's occupancy gap is now confirmed end to end, and it is the
    one meter the two trees do **not** match on.** The Phase 2 gate asks for the
    meters to be compared on the same conversation, so the same scenario ran
    against both builds on one API and one stub model server: open the app, send
    `Reply with exactly one word.`, wait for Send to come back (the stream's own
    end), read the three readings once they stop moving.

    ```
    web/       clock 00:00:03   rate 19.5 t/s   ctx  ctx 1.1k / 8.2k
    web-next/  clock 00:00:03   rate 19.3 t/s   ctx  — ctx
    ```

    The reply is identical (294 characters, no truncation caption, no error line),
    the clock agrees to the tick, and the rate agrees inside the timing noise of a
    0.05 s frame gap. The occupancy badge is the one figure that differs, and it is
    finding 64 exactly: the `done` frame carries `contextTokens` and nothing copies
    it onto the message, so `contextUsage()` — which reads the newest *message* with
    a figure, as the old composable does — finds none. Not fixed here: the fix is
    one line in FE-21's `turn-writer.ts`. **No spec asserts the `ctx` figure after a
    tool-less turn**, so the gate stays green over it; when the line lands, the
    assertion worth adding is the one above (`ctx <n> / 8.2k` after one plain
    reply), and it belongs to FE-21's suite, not to a spec.

67. **Three cases of `web/e2e/03-workspace-switch.spec.js` and one of
    `11-two-tabs.spec.js` drive surfaces Phase 2 does not ship, and no task's file
    list names them.** The old `03` has five tests; three of them are Editor
    cases — *a move closes the tabs of the root it leaves*, *unsaved edits are
    reported when the move closes their tab*, and *a delete in a moved workspace
    trashes under that workspace* — and the old `11` proves "each tab lists its own
    files" through `.tree-row[data-path=…]`. The Editor's tree, buffers and notices
    arrive in FE-30 → FE-41, and **FE-41's deliver list is `02`, `06`, `07`, `08`,
    `14`** — it does not name `03` or `11`. So those four cases currently have no
    owner in the lot.

    They are **not deleted** (MIGRATION-PLAN §7's rule): the ported `03` states in
    its header which cases moved out and where they go, and the ported `11` proves
    the per-tab rule where it is decided in this phase — the **requests** each tab
    makes, each naming its own folder and never the other's, which is the same fact
    the tree listing used to show. Whoever owns the four cases still has to re-add
    `11-two-tabs`'s `waitForShellsGone` teardown: once a spec opens the Editor
    again, a live shell holds the scratch folder as its cwd and `rmSync` fails with
    `EPERM` on Windows (win-02). Not decided here: re-opening `03` and `11` in
    Phase 3 is a plan decision, not a test to write blind against a tree that does
    not exist yet.

68. **How `05-workbench-focus` answers "a different icon per state" in a
    production build** — the decision finding 59 left to FE-29. The spec compares
    the `<path d>` of the one `svg` each control draws, and asserts only that two
    marks **differ** (three marks three ways; the focus control's mark changes when
    the state changes; the other two do not). It never compares a path against a
    spelled-out string, so a Material release that redraws an icon cannot break it,
    and it never reads a `data-testid` off the icon, because `createSvgIcon`
    writes that only when `NODE_ENV !== 'production'` and the suite drives
    `web-next/dist`. The unit suite keeps asserting the Material **names**
    (`tests/workbenchGutter.test.tsx`), which is honest: it runs in development
    mode, where the name is present. The two layers therefore check the same rule
    by different handles, and the e2e half is deliberately weaker on identity and
    stronger on "the mechanism is an icon, not a code point" — which it checks
    directly: the strip's `textContent` is empty.

69. **The edit-last affordance landed with the gate, and it is the one source
    change the specs forced.** Finding 49 said FE-29 must add the pencil or three
    cases of `12-staged-messages` have nothing to click. It is now
    `data-testid="message-edit-last"` on the user card that starts the last
    unanswered group (`conversation/MessageCard.tsx`), calling
    `editLastGroup()` in `composer/use-composer-staging.ts`, which is the wiring
    `dropLastUserGroup()` → `prependStagedRows()` that had no caller. Two notes for
    whoever touches this next. (a) The card subscribes to
    `lastUserGroupStart(messages) + 1 === ordinal` — a **boolean**, not the index —
    so a streamed token cannot re-render the card; a selector returning the index
    would compare unequal on every flush and defeat the per-card subscription rule
    ARCHITECTURE §3.4 is built on. (b) The pencil is hidden rather than disabled
    while `busy()`, matching the old view's `state.phase === 'idle' &&
    !batch.active` gate; `docs/frontend/TESTIDS.md` does not yet list the id, and
    FE-47's testid sweep is the task that updates that file.

70. **`appBar.test.tsx`'s folder-move case was red before this task (finding 65)
    and is resolved in favour of the read, not the assertion.** The Phase 2 gate
    now *depends* on that behaviour: `03-workspace-switch` arms
    `waitForResponse` on `GET /api/mcp?workspace=<new root>` and `GET /api/lsp?…`
    before pressing Set, and passes — so the two hub snapshots re-reading on a move
    is what the app does and what the architecture wants (the dock holds them under
    a key that names the folder, so a move gives them a new key and they fetch on
    their own). The unit case was re-asserted to the three requests it actually
    makes, with the reason in its comment, and the case is renamed to say so. The
    install-scoped reads (`/api/config`, `/api/agents`, `/api/prompt-helpers`) are
    still asserted absent — that half of the original intent is unchanged, and
    `03-workspace-switch`'s "a move leaves the store unchanged" case is the
    end-to-end version of it.

71. **A `:has()` chain cannot repeat its own prefix.** Two of the ported specs
    first failed on `CONVERSATION → USER_CARD → MESSAGE_THUMB` where `MESSAGE_THUMB`
    was spelled `[data-testid^="message-card-"] img[alt]`: the descendant combinator
    asked for a card **inside** a card, and the count came back 0 for reasons that
    looked like a rendering bug. The helper is card-relative (`img[alt]`) now. Worth
    remembering because the role split itself is expressed with `:has()` — a reply
    card is the one that contains `message-copy`, a user card is the one that does
    not — so the same trap is one edit away for any future card-scoped handle.

72. **Two of Phase 2's seven exit-criterion behaviours have no e2e case in any of
    the 14 specs, and no spec file owns them.** The criterion is "the WorkBench is
    usable end to end against the stub: send, stream, pause, stop, tool loop,
    reconnecting, restart conversation". After the WorkBench gate: **send, stream,
    pause, stop and restart are covered** (`12-staged-messages` drives all five
    through the real reader and the real store with a stubbed `/api/chat`, and
    `03-workspace-switch`'s last case streams from the real stub model server);
    **the tool loop and `reconnecting` are covered only by unit tests**
    (`chatBadToolCallFrames`, `workbenchBadToolCall`, `chatReconnectingPhase`,
    `chatEndpointWaitLine`, `composerEndpointWait`).

    That matters because ARCHITECTURE §3.4 rule 4 says the streaming path is
    *verified by e2e, not by unit tests*, and the two paths it names by hand —
    "reconnect, the tool loop, the session clock excluding waits, tok/s" — are
    exactly the two that are missing. None of the 14 is about them: the old suite
    had no spec for either either, so this is a hole inherited from `web/e2e/`, not
    one the port created. Not closed here by inventing an eighth file: the task's
    file list is the seven, and a spec nobody asked for is a design choice. The
    cheapest honest closure is a case in one of the existing WorkBench specs that
    answers `/api/chat` with `reconnecting` → `token` → `done` and asserts
    `composer-endpoint-wait` appears and then disappears, plus one that answers
    `tool_call` → `tool_result` → `token` → `done` and asserts
    `reasoning-tool-badge` and the iteration gauge — both are stub-frame tests, so
    they cost no model and no timer.

## Frontend rewrite — findings from the `web-next/` editor and notices stores

Seen while porting `web/src/composables/useEditorFiles.js` (1 463 lines),
`useEditorNotices.js`, `useEditorMode.js` and `useEditorStatus.js` into
`web-next/src/store/`. Reported, not fixed: each one is a gap between the task's
file list and what the project's own rules or the code being ported require.

73. **A literal port of `useEditorFiles.js` lands at ~1 660 lines, which breaks
    AGENTS.md's 1 000-line cap, and the task's file list names only
    `store/editor.ts`.** ARCHITECTURE §4 says the file splits into
    `store/editor.ts` + `features/editor/tree/` + `shared/api/schema/fs.ts`, but
    the buffers-and-tabs half alone is still over the cap once the save path, the
    probe and the conflict logic come with it. It is therefore three files:
    `store/editor.ts` (buffers, tabs, delete, rename, view state),
    `store/editor-writes.ts` (the guarded save, the freshness probe, the
    conflict) and `store/editor-types.ts` (the shape both slices implement, so
    neither imports the other). The record shapes, the key/label rules and the
    payload-to-record mapping went to `shared/domain/editor-buffers.ts`. One
    store, not three: the write slice mutates the records the tab strip renders.
    A later task that "helpfully" merges them back puts the cap over again.

74. **`queryKeys.fsStat` exists and nothing uses it — the probe must not be
    cached.** FE-06's key builder is documented as "the freshness probe for the
    buffers that are open", keyed by the sorted path list. But the whole point of
    the tick is that the disk may have moved since the last one, so serving a
    stored answer would hide exactly what is being asked about. The probe is
    therefore a one-shot `apiGet` (`statFsPaths`), never a Query read, and the
    key stays unused. `tests/fsSchema.test.ts` asserts the two ticks make two
    requests so nobody re-decides this by "fixing" the missing key. Either the
    key goes from `keys.ts` or the comment there says it is identity-only; not
    this task's call, since `keys.ts` is FE-06's file.

75. **The status field's trigger has no import-time owner in the target, so it
    needs an explicit call that a component must not forget.** The old
    `useEditorStatus.js` arms its watcher at module import, inside
    `effectScope(true)`: any import of the file starts the answering, and the
    scope is detached so an unmounting bar cannot stop it. A Zustand store has no
    safe equivalent — an import-time `subscribe` survives HMR by stacking a
    second listener each reload. So the trigger is `armEditorStatusWatch()`,
    idempotent and returning a disposer, and **FE-38's status bar has to call
    it**; a port that renders the field without arming it shows
    `no buffer on screen` / a blank forever, with every unit test still green
    because the tests call `ask` or arm it themselves.

76. **The task's "Done when" asks for a 409 test that its own file list has no
    home for.** "A test proves a stale `mtime` produces a 409 path and not an
    overwrite" is a save-guard case, and the three named suites are the notices,
    the status field and the mode. It lives in `tests/editorBuffers.test.ts`
    (the guard, the close path, the three record kinds, the per-tab view state,
    the rename re-key, the folder-switch forget) alongside `tests/fsSchema.test.ts`
    for the schema and the keys. Same case counts as the originals elsewhere:
    `editorNotices` 13, `editorStatus` 15, `editorMode` 13.

77. **`useEditorStatus.test.js`'s LSP-gesture case cannot be ported as written,
    because the gesture slot does not exist in `web-next/` yet.** The old case
    calls `lsp.query({ action: 'definition', … })` from `useEditorLsp`, which is
    FE-40's deliverable. What the case actually proves — that the two slots are
    separate, so a status read never discards a definition request — is asserted
    against the route instead: a `definition` request is left in flight on
    `POST /api/lsp/query` while the field answers, and the field is then checked
    to hold only its own envelope. FE-40 should re-run the pairing with the real
    gesture slot; until then this is the weaker of the two assertions, and it is
    the one place in the three ported suites where the target is not yet the
    same shape as the reference.

## Frontend rewrite — findings from the `web-next/` workspace navigator

Seen while porting `web/src/components/WorkspaceNavigator.vue` +
`WorkspaceTreeItem.vue` onto `@mui/x-tree-view`. Reported, not fixed: each one is a
disagreement between the design documents and the installed library, or a property of
the library itself.

78. **`@mui/x-tree-view` 9.18 has no virtualisation in its MIT tier — STACK §1 and
    DESIGN-SYSTEM §6 both say otherwise.** STACK §1's row reads "MIT package,
    virtualisation built in", and DESIGN-SYSTEM §6's table row reads "`SimpleTreeView`
    with virtualisation". In the installed package there is no `virtualized` prop on
    `SimpleTreeView` or `TreeItem` (`grep -rn virtual SimpleTreeView/*.d.ts` answers
    nothing), and the CHANGELOG's own entry is "Add support for virtualized items on
    `<RichTreeViewPro />`" — the Pro component, which is not in the dependency tree
    and cannot be (decision 4 and STACK §1 keep the tree MIT-only). So FE-31's
    "virtualisation is on" cannot be delivered as written, and the alternative the
    tree uses is a **page**: `shared/domain/tree-rows.ts` draws `TREE_PAGE_SIZE` rows
    per branch and offers the rest with a "Show N more" row. Consequences a later
    task has to live with: the rendered-row count is bounded by the page, not by the
    viewport; a `Shift` range can only walk rows that were drawn (which is the safe
    direction — a range that marked an undrawn row would mark something invisible);
    and `reveal()` grows the page of the branch it reveals rather than scrolling to
    it. The page size is a measured number, not a guess: the library's `TreeItem` is
    superlinear in jsdom (100 rows ≈ 1 s, 200 rows ≈ 3 s, 400 rows ≈ 6.7 s), and a
    row of our own costs ~10 ms of mount time there, so 60 rows keeps a branch's
    first paint inside a second of test time. A browser is far cheaper than jsdom,
    but the shape of the curve is the same, and the cap is what stops a 2 000-entry
    folder (the server's own listing cap) from mounting 2 000 rows.

79. **Anything rendered inside an open branch is inside the branch row's own element,
    so its click collapses the branch.** `TreeItem` puts its children in the row's
    `<li>`, and our row handler is on that same `<li>` with `stopPropagation` so a
    nested row wins its own gesture. The two non-row things the navigator renders
    there — the "Show N more" button and the inline name input's row — therefore
    bubble to the *branch's* click, and `select()` toggles the folder: clicking
    "Show more" collapses the folder it was about to grow, and clicking the name
    input's ✓ does the same to the folder being typed into. Found by the paging case,
    which saw one row instead of 141. Both wrappers now carry
    `onClick={(event) => event.stopPropagation()}`. Any later feature that renders a
    control inside a branch (FE-33's git badge popover, a rename affordance) needs the
    same stop, and it is easy to forget because the symptom looks like a state bug.

80. **The old tree's keyboard model is not ported, and two of its cases cannot be.**
    `web/tests/workspaceTreeMenu.test.js` has 18 cases and the port has 27 (17
    behavioural in `workspaceTreeMenu.test.tsx` plus the 10 of the table's own
    `workspaceTreeMenu.test.ts`, which FE-12 wrote). The three that did not port
    one-for-one: the search **dialog** cases (`the dialog is mounted inside the
    navigator…` and its scope-label assertion) belong to FE-39, so the navigator
    hands over the subject and the test asserts the hand-over, not the dialog; the
    old `Shift+ArrowUp` case is `Shift+ArrowDown` here, because the library's own
    range is what produces the marks and the direction is the library's choice; and
    the header button's "raises the dialog" case is the same FE-39 boundary.
    `web/tests/useWorkspaceTreeCreate.test.js` has 21 cases and the port has 24, but
    the two sets are not the same 21: the nine `useEditorCreate` request cases (the
    POST, the 409 wording, the 422 passthrough, opening the new file) are FE-32's
    flow, and the four chord cases (`n`/`N`, the input owning the keyboard) are
    FE-32's chords. What FE-31 owns — the shape half of the name answer, the store's
    create/rename state, the reads and what a refresh costs, the paging — is all
    here. `editorTabTreeRefresh` is 4 and 4.

81. **`web/tests/editorChordWiring.test.js` cannot be ported at all, and its name is
    misleading.** Its four cases are the *code pane's* wiring — the Monaco
    `quick-open` emit, a pick returning focus through `registerPaneFocus`, and the
    window-level `Ctrl`+P chord on the Editor tab. None of those surfaces exists in
    `web-next/` yet (the pane is FE-34/FE-35, Quick Open is FE-39), and the
    `registerPaneFocus` slot is deliberately not a global any more (ARCHITECTURE
    §3.2: "a `ref` registry inside the editor feature"). What the file's title
    promises — that the tree's four chords reach the flow that owns the answer —
    was never in it: the old suite only proved that four `register*Chord` slots had
    been filled. In the target that fact is a lint rule
    (`local/no-app-registry`, which forbids *defining* a `register*` function) plus
    13 behavioural cases in `web-next/tests/editorChordWiring.test.tsx`, which
    dispatch the real keystrokes against real rows of the mounted navigator. So the
    "same case count as the originals" criterion of this task cannot be met for
    that file, and the structural half is a lint rule rather than a deliberate drop
    (MIGRATION-PLAN §8, ARCHITECTURE §6). The three pane cases must be re-asserted
    where the pane lands.

    The other four counts differ for the same kind of reason, all of them moves
    rather than losses: `useWorkspaceTreeCommands.test.js` 33 → 35 (the four
    slot-filled assertions became a dispatch table — `treeCommand` answers which
    command a key means, `dispatchTreeCommand` routes it, and two new cases cover
    the row a re-list dropped and the root row declining rename/delete);
    `useEditorRename.test.js` 27 → 26 (its two `F2` cases are the chord wiring's
    subject now, and one new case covers the name input running the rename flow);
    `useEditorMove.test.js` 20 → 20, but the working-location case sits in
    `workspaceTreeCommands.test.ts` because the re-root is store behaviour, and the
    one-request-per-batch claim is asserted twice on purpose — once against the
    flow, once through the mounted navigator in `editorMoveDialog.test.tsx`.

    One invariant worth stating rather than leaving to be inferred: invariant 4
    ("writes are refused while a reply streams") has exactly **one** client-side
    gate in the ported surface — the move dialog's submit, which is disabled by
    `usePaneEditable()`. The create, rename and delete flows have none, and the
    refusal comes back from the server as its own sentence. That matches the old
    `EditorTreeDialogs.vue`, whose delete button is disabled only by `busy`, and
    the server-side gate is asserted in `tests/test_editorfs_write.py`; but it means
    a `grep` for a streaming guard in `features/editor/tree/` finds one file out of
    four, which reads like an omission.

## Frontend rewrite — findings from the `web-next/` git status badges

Seen while writing `web-next/src/features/editor/git/` and porting
`web/src/composables/useGitStatus.js` plus the marker half of
`web/src/components/WorkspaceTreeItem.vue`. Reported, not fixed: each one is a
difference between what the reference tree *stores* and what it *shows*, or a
consequence of the role-only colour rule.

82. **The reference tree never renders the git failure, nor its cap.** The task's
    rule list says "`error` and 'no entries' stay distinguishable", and
    `useGitStatus.js` does keep them apart — `state.error` versus `entries: []`,
    with the 504's own sentence kept verbatim. But nothing reads `state.error`: the
    only `state.error` in `WorkspaceNavigator.vue:453` is the **tree** state's
    (`useWorkspaceTree`), and `git.state.truncated` is written and never read
    anywhere either. So in `web/` a broken git answers with a silent absence of
    markers, which is exactly the blur the state was built to prevent. `web-next/`
    renders both (`tree-git-error`, `tree-git-truncated`), which means the new tree
    shows two lines the old one did not — a visual difference, not a behaviour
    change, and the copy is new: `more changed files are not listed` mirrors the
    listing's own `more entries are not listed` because the old app had no wording
    for this case to preserve.

83. **DESIGN-SYSTEM §2.1's `success` row ("clean git status") does not describe what
    the app draws.** A clean work tree draws **nothing** — no marker, no line — in
    both trees, and there is no "clean" badge anywhere. What `success` is actually
    used for is git's green for *new*: `web/src/styles/theme.css:3473` paints
    `.tree-mark--untracked` and `.tree-mark--added` with `--bi-success`. The port
    follows the CSS, not the table. The row is worth correcting when the palette is
    refined (MIGRATION-PLAN §10), or the next task will read it as licence to paint
    a clean tree green.

84. **Two of the old marker colours have no role to map to, and one is a judgement
    call.** `theme.css` uses four tokens for six kinds: `--bi-warning` (modified),
    `--bi-success` (untracked, added), `--bi-danger` (deleted), **`--bi-violet`**
    (conflict) and a 70 %-alpha `--pico-muted-color` for the folder hint. MUI's
    stock palette has no violet, and the task forbids a hex outside `app/theme/`,
    so `conflict` is `error.main` (it is a real defect, and it is the only red left
    once `deleted` took it) and the folder hint is `text.secondary` rather than a
    tinted warning — a subtree hint should not compete with the file's own marker.
    `renamed` is not coloured at all in the old CSS (the class exists, no rule
    targets it), so it falls to `warning.main` with its modified sibling. All four
    are recorded because they are the kind of choice the deferred palette decision
    may want to revisit, and `MARK_ROLES` in `git-marks.ts` is the one place to
    change them.

85. **The old composable's `reset()` + generation token has no equivalent, and needs
    none.** `useGitStatus` carries a `generation` counter whose whole job is to drop
    an answer that landed after a working-location switch, plus `reset()` clearing
    `inflight` so a new `load()` does not join the abandoned query. In the target
    the folder is inside the query key (`queryKeys.fsStatus(folder)`), so a switch
    gives the read a new key: the old answer stays under a key nothing selects, and
    `invalidateWorkspaceScoped()` drops it with `refetchType: 'none'` (finding 38).
    `useGitStatus.js`'s header comment describes machinery that the key replaced —
    worth knowing before someone ports the token as well and builds a second
    answer about which folder is current.

86. **`web/src/components/WorkspaceTreeItem.vue` will draw a git kind on a folder
    row.** `markKind` reads `git.statusFor(path)` first and only falls back to the
    subtree hint, so a path that the listing reports as a directory and the status
    answer reports as a changed file (a file deleted and re-created as a folder,
    still uncommitted) gets that file's colour and its `title`. It cannot happen
    through git — git reports files — so it is a stale-payload race, not a normal
    state. `buildGitMarks().markFor` answers it the other way round: a folder row is
    drawn from the folder set only, and a file row from the entry index, so the two
    can never be confused. Pinned by `never draws a git kind on a folder row`.

87. **The status schema and the query declaration were already in place, so "extend
    `schema/fs.ts`" added only the kind list.** `fsStatusPayload`, `fsStatusEntry`,
    `queryKeys.fsStatus` and `fsStatusQuery` all landed with FE-06 and FE-30 and
    were already asserted by `tests/fsSchema.test.ts` and `tests/queryKeys.test.ts`.
    What FE-33 added is `fsStatusKinds` — the six names the server's `classify()`
    answers with — kept as a **list beside the schema rather than a `z.enum` inside
    it**: an entry whose kind this build does not know must leave that row unmarked,
    not fail the whole read, because the marks are a decoration the tree does not
    depend on. `kind` therefore stays `z.string()`, and `tests/editorGitBadges.test.tsx`
    pins the unknown-kind case.

88. **The marker is now part of the row's accessible name, where the old one was
    hidden twice over.** The old row put the marker's words in a visually-hidden
    `.tree-mark-sr` span *and* `aria-hidden` on the dot; the target gives the dot
    `role="img"` with `aria-label`, which is one element instead of two and puts the
    same words into the `treeitem`'s name ("notes.md modified since the last
    commit"). Consequence for FE-41's e2e gate: a spec that matches a row by
    accessible name now matches those words too, and `data-kind` is the handle that
    does not move with the copy.

89. **The conflict dialog has no owner in the task list.**
    `EditorTreeDialogs.vue` holds three confirms: delete, close, and the **conflict**
    answer set (Reload / Compare / Overwrite). FE-34 took the close confirm (it is the
    other half of `requestCloseTab`, which is this task's deliverable) and FE-32
    already took the delete one. No remaining task's *Files touched* names the conflict
    dialog: FE-36 owns the save path and the recorded conflict, FE-38 the status bar,
    FE-39 the notice stack, FE-40 the LSP wiring. The store half is complete and tested
    (`raiseConflict`, `dismissConflict`, `openConflictedDiff`,
    `saveFile(key, { force: true })`), and the tab strip's freshness marker already
    reaches it, so the missing piece is only the modal — but FE-41's e2e gate cannot
    assert an answer set that is never rendered. Recorded, not fixed: FE-34 delivered
    its own perimeter.

90. **`tabStripWheel.test.ts` was already ported, so FE-34 did not re-port it.** The
    task's *Files touched* names it among the five suites to bring across, but FE-16
    landed `shared/domain/tab-strip-wheel.ts` and its 9-case suite unchanged. The case
    count is therefore the same, and what FE-34 added is the *mount* half the helper
    suite cannot show — the listener bound to the real scroller with `passive: false`,
    and the two overflow states (scrolls when the chips overflow, cancels nothing when
    they fit) asserted on the element.

91. **The Editor's pane host has no height, so a real Monaco draws a 5 px tall
    surface.** Measured in Chromium against the built `web-next/dist` while verifying
    FE-35's live re-theme claim — the first time a Monaco surface has been mounted in a
    browser in this tree:

    ```
    [data-testid="editor-view"]        1280 x 658
    [data-testid="editor-area-slot"]    165 x 658   (starts at x=275, ends at x=440)
    [data-testid="editor-area"]         165 x  33
    [data-testid="editor-code-surface"] 165 x   5
    .monaco-editor                      165 x   5
    ```

    Two separate causes, both in FE-34's layout rather than in the surface:

    * **height** — `EditorArea`'s root `Box` sets `display: flex`,
      `flexDirection: column` and `minHeight: 0` but no height of its own, so the
      section is content-sized; the inner `Box` that carries `flex: 1` (the row the
      three surfaces live in) therefore has nothing to fill, and the tab strip's 33 px
      is the whole pane. `WorkBenchView`'s root does set `height: '100%'`, which is why
      the same shape works there.
    * **width** — `useSplitter` answers `sizedPaneStyle`/`otherPaneStyle` as `undefined`
      until a size exists (`web-next/src/shared/hooks/use-splitter.ts:137-138`), and
      `EditorView` spreads those into its two `Box`es with no fallback. With no
      `panelSizes.editorSidebar` stored, neither pane gets a `flex`, so the row is
      content-sized and stops at 440 px of a 1280 px window. `WorkBenchView` guards the
      same pair with `?? { flex: '4 1 0' }` / `?? { flex: '1 1 0' }`; the Editor does
      not.

    Not fixed: it is FE-34's delivered perimeter, and FE-35's own criteria do not depend
    on the pane's size — the re-theme and the mono family both verified at 5 px of
    height. It **is** a blocker for FE-41's `02-editor-write` / `08-editor-lsp` /
    `14-editor-diagnostics` specs, which click in `.view-lines` and measure line numbers:
    Playwright reports the click as intercepted by `editor-area-slot` and the AppBar's
    toolbar. Whoever takes it should also decide whether the splitter's unset-size state
    belongs in the hook (a default basis) or at each call site, since the two answers
    differ per surface.

## Frontend rewrite — findings from the `web-next/` diff viewer and the guarded save

Seen while landing `web-next/src/features/editor/buffers/MonacoDiffViewer.tsx` and
re-checking the save path against the wire contract. Reported, not fixed: each one is
a property of Monaco, of the server's answer, or of a perimeter an earlier task
already drew.

92. **The save path FE-36 asks for was delivered by FE-30, and its file list names
    the wrong file.** The task says *"The save path in `store/editor.ts` (extended):
    `saveFile` as the only writer, sending the record's `mtime` back as the
    `ifUnmodifiedSince` token, a half-read buffer refused, and a 409 handled as the
    current code does"*. All four of those are already in place and already tested —
    `saveFile` lives in `store/editor-writes.ts` (the write slice FE-30 split out,
    finding 73), and `tests/editorBuffers.test.ts`, `tests/editorWrite.test.ts` and
    `tests/editorWriteMatrix.test.tsx` assert the token, the truncated refusal, the
    one-write-per-409 and the recorded conflict. FE-36 therefore **extended nothing in
    the save logic**; what it changed is the shape the save is sent through:

    * `fsSaveInput` is now the **contract** of the write body rather than a declared
      unused schema — `saveFsFile` parses the body through it before sending, like the
      tree's three writes already did, so a body that does not match the route's shape
      never reaches the wire;
    * `ifUnmodifiedSince` is `z.number().optional()` instead of
      `.nullable().optional()`, and `editor-writes.ts` omits the key rather than
      sending `null`. The server treats the two identically (`FileSaveIn` defaults it
      to `None`) and **logs a token-less save as the shape of a client bug**, so a
      silent `null` was indistinguishable from that bug in the server log. A record
      whose `mtime` is `null` (an old record, or a read that carried none) now sends
      no key at all, which is the honest spelling of "no expectation".

    No test was re-written to prove the guard again; `tests/editorFilesSave.test.ts`
    is the ported `useEditorFilesSave.test.js` (10 cases, same count) and it asserts
    the new body shape on the wire.

93. **Monaco's per-side aria labels are construction-only, so a conflict comparison
    is labelled with the git wording.** `originalAriaLabel` and `modifiedAriaLabel`
    are on `IDiffEditorConstructionOptions` (monaco.d.ts:6276), **not** on
    `IDiffEditorOptions`, and `IStandaloneDiffEditor.updateOptions` takes the latter —
    so the two inner editors' names cannot be changed after the surface is built. The
    strings are the old component's, kept verbatim (`… — as of the last commit` /
    `… as it is on disk`), and they are right for a git diff tab. For a
    **conflict-sourced** Compare tab the polarity is the opposite (`original` is the
    disk, `modified` is the unsaved buffer — `conflictDiffRecord` says so and
    `diffNote()` says it to the eye), so a screen reader hears "as of the last commit"
    over the disk copy. The visible note line is correct in both cases. Not fixed:
    changing the wording would break rule 5 (the messages are frozen), and making the
    labels correct would mean re-creating the surface on every tab switch, which is
    the one thing the component's header forbids. The fix is a decision about whether
    the two labels should be derived at mount time from `record.source` — which is
    true for the tab that was open when the surface was built and stale for the next
    one — or dropped in favour of the pane's note line.

94. **`backedUp` is parsed and never shown.** The save route answers
    `{"path", "size", "mtime", "backedUp": true}` (`src/core/editorfs/files.py:484`)
    and `fsWritePayload` keeps the field, so the contract records that the copy this
    save replaced still exists. Nothing in `web-next/src` reads it, and the old tree
    never did either. That is *correct* against the task's rule ("Saves keep backups —
    that is the server's doing; the frontend must not offer a 'discard the old copy'
    path"): the promise is stated by the answer rather than assumed by the client, and
    there is deliberately no affordance that consumes it. Recorded so nobody later
    "completes" the field by adding a restore or a purge control — the only
    user-facing half of that promise is the delete dialog's 30-day trash line, which
    is a different folder and a different route.

95. **A real Monaco diff editor cannot be mounted in jsdom, so `editorArea.test.tsx`
    now has to mock *two* surfaces.** Mounting `MonacoDiffViewer` against the actual
    package in jsdom throws `mainWindow.matchMedia is not a function` from
    `StandaloneThemeService._onOSSchemeChanged` (the same high-contrast probe the
    code-pane probe avoids by shimming `matchMedia` before importing — see
    `tests/probe-monaco.test.ts`). `createDiffEditor` instantiates the standalone
    services, so it hits that path even though `create` for the code pane never got
    far enough in any existing suite to show it. `tests/editorArea.test.tsx` therefore
    mocks `MonacoDiffViewer` beside `MonacoEditor`; the diff surface's own decisions
    are asserted against the recorded fake, which now reproduces Monaco's diff shape —
    `createDiffEditor` builds **two inner code editors** and takes its model pair
    through `setModel`, which is the exact shape the "never pass the pair as a
    construction option" rule depends on.

96. **The "absent, not stale" rule for a diff tab is enforced twice, and the second
    time is the one that matters.** `MonacoEditor`'s unmount already calls
    `clearEditorFacts()`, and React runs that cleanup before the diff surface's mount
    effect in the same commit, so the facts are already null when the diff viewer
    mounts. `MonacoDiffViewer` clears them again on purpose: the absence should be
    *this tab's* promise, not a side effect of the order two conditional branches
    swap in. If a later task makes the three surfaces coexist (or keeps the code pane
    mounted and hides it, which is what invariant 8 does at the *view* level and
    `EditorArea` deliberately does not do at the *surface* level), the code pane's
    cleanup stops running and only the diff surface's own clear keeps the bar honest.

97. **`useEditorFilesDiff.test.js`'s 13 cases are 6 + 7, and the 7 were ported by
    FE-33.** The old file's second describe (`useGitStatus: what the tree asks per
    row`) is the git index — `isUnstaged` / `isDiffable` / `hasUnstagedBelow` / one
    request per work tree / the failed-query-vs-clean distinction — and FE-33 already
    carried all seven into `tests/editorGitBadges.test.tsx`, where the marks and the
    *View diff…* affordance are actually drawn. `tests/editorFilesDiff.test.ts` is
    therefore the diff-tab half only (6 cases, same count as its describe), and says
    so in its header rather than re-testing the index. The same case-count criterion
    is met for the save suite (10 → 10).

98. **The diff viewer's buffer-facts silence is asserted; the status bar that reads
    them is still FE-38's.** Finding 30 recorded that the facts sink had no home in
    the plan; FE-35 gave it one (`store/editor-facts.ts`) and FE-36 is the first task
    to make a *non-code* tab prove the absence. Nothing renders those fields yet, so
    the user-visible half of DESIGN-SYSTEM §1's "absent, not stale" sentence lands
    with FE-38's `DiagnosticsStrip`.

99. **The terminal's capacity refusal (4429) cannot reach the browser through the
    dev/preview proxy, and the old app behaves exactly the same.** The task asks the
    three close codes to keep their distinct messages. `src/api/routes/terminal.py`
    checks `hub.is_full()` **before** `websocket.accept()`, so the upgrade is refused
    at the HTTP layer; Vite's proxy (`ws: true`) then answers the failed handshake
    with `Unexpected response code: 403`, and the browser's `onclose` carries code
    **1006** with no reason. The pane therefore shows `Connection closed.` rather
    than `Too many terminal sessions — close one and retry.` Verified in Chromium
    against both trees with four live sessions: identical. The 4429 branch in
    `store/terminal.ts` is kept (it is the server's documented code, and a direct
    origin without a proxy does deliver it) and is unit-tested at the store level,
    but it is **not observable end-to-end in this harness**. Not fixed: the fix is
    server-side (accept, send the `error` frame, then close) and the backend is out
    of this lot's scope.

100. **`page.close()` does not run the terminal's `pagehide` teardown — a Playwright
    fact, not an app one.** FE-37's check is "a refresh cannot leave a shell alive".
    Driving that with `page.close()` leaves the session registered for minutes, which
    reads as a broken teardown. `page.goto('about:blank')` — the document really
    going away — reaps it within ~6 s, and so does `page.reload()`. Any future
    terminal e2e spec must navigate away rather than close the page, or it will
    assert against a process the browser never told the app about.

101. **The WebLinksAddon's hover tooltip has nothing to hover on, in either tree.**
    `EditorTerminal` loads the addon with the `{hover, leave}` handler the old
    composable used, and the `.term-link-tooltip` rule is in the surface block. But
    with xterm 6's DOM renderer no `.xterm-link` element or decoration is produced
    for a printed URL — checked against `web/` on the same boot, same result: zero
    link decorations. The wiring is ported unchanged because the *contract* is the
    old component's; the addon simply does not decorate in this configuration. A
    later task that wants the affordance has to look at the addon's options, not at
    this wrapper.

102. **`EditorTerminal` disposes its emulator when the pane unmounts, and a remount
    would attach a blank grid to a still-open session.** The old component deliberately
    left the `Terminal` instance alive (the composable owned it) and only the view's
    `v-show` ever hid it. In the target the store owns the *session* and the pane owns
    the *drawing*, so the pane cannot leak an emulator past its own host element —
    but the trade is that a remount shows an empty scrollback while the header still
    says `running`. It is latent: `App.tsx` mounts the Editor once and never unmounts
    it (invariant 8), so the only path to it is a future task that re-mounts the view.
    Recorded rather than solved, because solving it means either replaying output or
    keeping the emulator in the store, and both are bigger than this task.

103. **Two of the old fold test's ten cases cannot be ported one-for-one, and the
    reason is recorded here rather than in a skipped test.** `editorTerminalFold.test.js`
    asserted the fold's geometry by reading `theme.css`: the 1024 px breakpoint's
    restated track list, and the `width/height: 28px` + `flex: none` of the fold
    button. There is no stylesheet to read in the target, so the button's box is now
    asserted on the element (`editorTerminalFold.test.tsx`, same case count), and the
    breakpoint case became "the fold's row basis is `auto` whatever the shell's width"
    — narrow layouts are out of scope for this rewrite (MIGRATION-PLAN §10), so the
    property that breakpoint existed to protect is stated once. `editorTerminalSurface`
    and `terminalWorkspace` port at the same count (3 and 7).

104. **FE-37 asks `store/terminal.ts` to hold "the one socket"; the FE-05 lint gate
    forbids a `WebSocket` outside `features/editor/terminal/`.** The two cannot both
    be met, and the task's own "Rules it must not break" settles it ("this is the
    **only** `WebSocket` in the app. The FE-05 rule allows it here and forbids it
    elsewhere"). The split is therefore: `store/terminal.ts` owns the **state**
    (`idle → connecting → open → closed|error`, the pid, the path, and the verdict
    each close code leaves in words) and `features/editor/terminal/terminal-socket.ts`
    owns the **socket** (the URL, the frame protocol, the keystroke queue, the one
    debounce timer, the `pagehide` teardown). Proved: a `new WebSocket(...)` in
    `src/features/editor/buffers/` fails `no-restricted-globals`, and the same call
    inside `features/editor/terminal/` passes. The pane installs its three output
    verbs (`write` / `fitNow` / `resetScrollback`) into that module while its host is
    mounted, which is also what keeps xterm out of the store (invariant 7).

105. **FE-38 asks `store/diagnostics.ts` to hold the diagnostics state *and* the counts
    and the Monaco markers to come from one answer — but the FE-05 lint gate forbids
    `store/` importing `features/editor/`, which is where the mapping module lives.**
    The old composable imported `diagnosticCounts`/`markersForDiagnostics` from
    `lib/monaco-lsp.js` and kept the marker array in its own state; in the target that
    import is the lazy-subtree rule's exact prohibition (invariant 7: the default
    screen must not reach the Editor chunk, not even for a type). Proved: adding
    `import { markersForDiagnostics } from '../features/editor/monaco-lsp'` to
    `src/store/diagnostics.ts` fails `no-restricted-imports`.
    The split that satisfies both: the store keeps the **answer** (`items`, `version`,
    `suppressed`, keyed by the path it describes) and
    `features/editor/diagnostics/diagnostics-readout.ts` turns that one array into the
    counts *and* the marker set in one call, which `EditorArea` feeds to the pane's
    `setMarkers` and the strip renders. "The counts and the Monaco markers come from one
    answer" is then structural — there is one derivation — rather than a shared array
    the two consumers happen to read. The wire item shape moved to
    `shared/api/schema/lsp.ts` for the same reason: the store and the mapping both read
    it, and a shape declared in one of them is the other one's guess.

106. **`web/src/lib/monaco-lsp.js` passes a diagnostic's `code` through untouched, and
    Monaco's marker API does not accept a number.** LSP allows a numeric `code` and
    `core/lsphub/rendering.py` prints whatever it is given, so the wire can carry one;
    `IMarkerData.code` is `string | { value: string; target: Uri }`. The old tree never
    noticed because it is JavaScript and `setModelMarkers` swallows the number at
    runtime. In the target the mismatch is a build error: under
    `exactOptionalPropertyTypes`, `tsc` refuses to hand a `string | number` marker to
    `setModelMarkers`, which FE-38 hit the first time it fed the pane from the
    diagnostics answer. `monaco-lsp.ts` now stringifies `code` and `source` and says so
    at the declaration. The old file is the reference tree and was not touched.

## Frontend rewrite — findings from the `web-next/` search, QuickOpen and notice stack

Seen while porting the two dialogs, the reveal path and the notice stack. Reported,
not fixed: each one is a property of the library, of the wire contract, or a test that
was already red before this task.

107. **`appBar.test.tsx` › "keeps both views in the DOM across a switch" is red at the
    Phase 3 tip, and the cause is the lazy boundary, not the assertion.** The case clicks
    the Editor tab and then `waitFor`s `data-testid="editor-view"`, but that element only
    exists once `App.tsx`'s `import('../features/editor/EditorView')` resolves — and in
    jsdom that import alone measures **5.7 s** (Monaco, xterm, mermaid: 14 900 modules
    transformed by Vite on first touch). Testing Library's `waitFor` defaults to 1 s and
    vitest's test timeout is 5 s, so the spec cannot go green however invariant 8 is
    implemented. Verified pre-existing: stashing every file this task touched leaves the
    same single failure. Not fixed here — the fix is a decision about the suite, either a
    `vi.mock` of the Editor subtree in that one file (which stops it proving the real
    thing) or a raised timeout, and invariant 8 is what FE-41's e2e gate proves properly.
    Whoever runs the Phase 3 gate will see it and has to choose.

108. **The quick-open footer names a backend cap the payload never sends.** The task's
    rule is that "the footer sentence is the server's", and for the *search* that holds:
    `GET /api/fs/search` answers `footerNote`, composed in `editorfs/search.py` from its
    own caps. `GET /api/fs/files` answers only `{files, fileCount, truncated}` — there is
    no sentence to render — so `QuickOpenDialog` composes
    `showing the first 5000 files — narrow with the policy or type to filter` and the
    number `5000` is a second spelling of `MAX_QUICKOPEN_FILES` in
    `src/core/editorfs/constants.py`. The old `QuickOpenDialog.vue` did the same, so this
    is a preserved wart rather than a new one, and it is the one place in the three
    surfaces where the "the caps are backend numbers" rule cannot be honoured as written.
    The honest fix is a `footerNote` on the files route (backend work, out of this lot).

109. **A Material `Dialog` puts its `data-testid` on the modal root, and `keepMounted`
    keeps that root in the document while closed.** Both dialogs are mounted-and-hidden
    rather than unmounted (the old `<dialog>` carried no `v-if` for the same reason: the
    field's caret and the results' scroll position survive a close). Consequences for the
    e2e port of `06-tree-search` and `07-quick-open`:
    * `page.locator('[data-testid="search-dialog"]')` matches **always**, so "closed" has
      to be `toBeHidden()`, never `toHaveCount(0)` — the same shape the old specs used,
      but now the element also carries `aria-hidden="true"` and `display: none` on the
      *root*, while the old code hid the `<dialog>` itself;
    * the backdrop is `.MuiDialog-container`, not the element the testid sits on, so the
      old `event.target === dialogEl` trick has no equivalent — the unit suites assert the
      backdrop gesture through MUI's own container.
    No Material class belongs in a spec's selector (TESTIDS rule 2), so FE-41's specs
    should assert on the testids and on `toBeHidden()`, and the row-level hooks
    (`search-row`, `search-hit`, `search-line`, `search-snippet`, `search-mark`,
    `quick-open-row`, `quick-open-mark`) are what replace the old class selectors.

110. **The notice line cannot carry `data-path`.** The tree's rows and the code surface
    already answer to `data-path`, and three unit suites plus the e2e specs reach a row
    with `[data-path="…"]`; a toast that reuses the attribute makes those selectors match
    the stack as well. The line therefore carries `data-notice-path`. Recorded because it
    is a testid that is *not* in the task's list and a later spec that guesses
    `data-path` on a notice will silently query the tree instead.

111. **Two of the old dialog suites' cases cannot be ported, and they are the two that
    read the component's own source.** `searchDialog.test.js` asserted
    `componentSource` contains no `v-html` and no `markdown` import, and
    `quickOpenDialog.test.js` asserted the same for `v-html`. ARCHITECTURE §6 is explicit
    that this whole class of test is replaced by the lint gate, and it is: a
    `dangerouslySetInnerHTML` whose value is not a `sanitize`/`renderMarkdown` call fails
    `local/require-sanitizer` (proved by `tests/eslint-local-rules.test.ts`). The
    behavioural half of both cases — a path or a snippet that *looks* like markup stays
    text — is ported and asserted on the DOM instead, so the five ported suites come out
    at 19 / 13 / 21 / 19 / 7 cases against the originals' 17 / 11 / 20 / 13 / 6: nothing
    was dropped, and the extra cases are the ones the target's shape needs (the
    `keepMounted` closed state, the clamped selection after typing, the Ctrl+P chord, the
    reveal queue's single owner).

## Frontend rewrite — findings from the `web-next/` Editor LSP wiring

Seen while wiring the code pane's three providers to the shared hub and verifying the
gesture against a real backend with a real language server. Reported, not fixed.

112. **`Ctrl`+click is `Cmd`+click on macOS, and the old e2e spec spells it `Control`.**
    Monaco's go-to-definition modifier is `KeyMod.CtrlCmd`, which on macOS resolves to
    **Cmd**; a literal `Control`+click there is the platform's secondary click. Verified
    against the built `web-next/dist` on this machine: a `Control`+click produced **no**
    `/api/lsp/query` request at all, and the same gesture with `Meta` produced the
    `definition` request, painted the Ctrl-hover underline and moved the caret to the
    answered line. `web/e2e/08-editor-lsp.spec.js` clicks with `modifiers: ['Control']`
    and then *waits for* the `definition` response, so on this platform that spec cannot
    pass — it is a platform assumption in the spec, not a change this task made. FE-41's
    port should use Playwright's `ControlOrMeta`, and the DESIGN-SYSTEM §1 wording ("a
    dead `Ctrl`+click in the Editor") is the platform-generic name for that gesture, not
    a literal key.

113. **The status bar's server field can name a server the panel has just switched off,
    until the buffer changes.** With the conversation's LSP switch moved to OFF, the
    gesture died correctly on the first try (`no_server`, the hub's own sentence, no
    notice, no hang), but `editor-status-server` still read `fake` — the answer the bar
    holds from before the switch. It corrected to `no active language server handles
    .txt` only after the tab was closed and reopened. That follows FE-38's trigger rule
    exactly (the status read is asked when the buffer on screen changes, never on a
    toggle), so it is the contract rather than a regression — but it is the one place
    where the shared-server rule is *not* shown in the same instant it is enforced, and
    a user who switches a server off and looks at the bar sees the old name. Whether the
    hub toggle should be a fifth trigger is FE-38's owner's decision, not this task's.

114. **The hover widget did not render in the browser check, although the provider
    answered.** The `hover` query reached the hub and came back `status: ok` with
    `{"markdown": "hover at 2", …}`, and no `.monaco-editor-hover` node appeared. Almost
    certainly bugs.md 91 again — the pane host is 5 px tall, and the inline height this
    check applied to the surface box is not what Monaco's hover widget measures against.
    Recorded rather than chased: the hover *answer* is pinned by
    `monacoEditorLsp.test.tsx` (markdown handed over with `supportHtml: false`), and the
    widget rendering is e2e's question, which FE-41 can only answer once 91 is fixed.

## Frontend rewrite — findings from the Phase 3 e2e gate (`web-next/e2e/`)

Seen while porting specs `02`, `06`, `07`, `08` and `14` and running them against the
built `web-next/dist`. Four of the five files were red on their first run; each red was
a real app defect, not a selector to re-tune. Those four are **fixed** (they are this
lot's own surfaces) and are listed here so the shape of the miss is on the record. The
last two are reported and left alone.

Fixed, in `src/`:

* **The Editor's two splitters handed out no size until a user dragged one.**
  `useSplitter`'s `sizedPaneStyle`/`otherPaneStyle` are `null` with no stored size, and
  the two boxes carried no `flex` of their own, so the code row was content-sized: the
  tree column took its `minWidth` and the code pane was a few pixels wide — Monaco
  rendered a surface nothing could be clicked in, and every Editor spec that clicks a
  line timed out. `EditorView` now falls back to the shell's own default (the tree's
  width, and the terminal row's height, which already had that fallback).
* **The tree's column was content-tall.** `tree-navigator` is a stretched child of a
  flex row, and a stretched *block* is still content-sized, so the tree's scroll area
  got only the rows it happened to have and the status bar was not the bottom edge of
  the screen. `height: 100%` on the column, and on `EditorArea`.
* **A folder row stopped being a branch when its listing said it had no children —
  including a branch the user had just opened.** The `children` flag belongs to the
  listing *above* the row, and it goes stale the moment the user creates the folder's
  first entry from inside it: `New folder…` → `New file…` then had no inline name input
  at all, because the input is a row of that branch's group and the group was not
  rendered. `hasBranch` now treats an **open** branch as a branch whatever the flag
  above it remembered; the flag still decides for a closed row, which is the rule the
  chevron exists for.
* **The mode badge sampled the stores instead of subscribing to them.**
  `WorkspaceNavigator` called `badgeTitle()` at render time, so the sentence about
  unsaved work was the sentence of the moment the navigator last rendered: typing into
  a buffer left the badge saying "not written to disk yet" without the `Ctrl+S` half.
  The badge is now its own component over primitive selectors, so it moves with the
  buffer without re-rendering the tree per keystroke.
* **A refused batch move left the keyboard outside its own dialog.** Every control of
  the move dialog is disabled while the request runs, and a browser blurs a control it
  disables — so after a refusal the caret was on `body`, where `Escape` is not the
  modal's and `Enter` is not the form's. The dialog stayed open holding what was typed
  (by design) but could no longer be closed from the keyboard. The field takes the caret
  back when the request settles.

115. **A `data-testid="tree-row-*"` element is the `role="treeitem"`, and it *contains*
    the rows of an open branch — so it is not a pointer target.** `TreeItem` puts the
    branch's `<ul role="group">` inside the row's own `<li>`, so the box of an open row
    is its whole subtree and a click at its centre lands on one of its children (the
    first spec to try it right-clicked `inner` and got `inner/note.txt`'s menu). The
    attributes a spec reads (`aria-expanded`, `aria-selected`, `data-dir`,
    `data-marked`) live on that element and the keyboard focuses it, so it is the right
    handle for those; the *line* is what a user aims at. `TreeItem` therefore also
    publishes `tree-row-line-<path>` on the content slot, and the specs click that and
    assert on the treeitem. Any later spec or test that clicks a tree row has to make
    the same split, and it fails silently for a closed row (which works) while breaking
    for an open one — the shape that gets missed.

116. **bugs.md 112's advice is wrong for the suite's browser, and the port does not
    follow it.** 112 concluded that FE-41 should spell the go-to-definition gesture
    `ControlOrMeta`. It should not, and `08-editor-lsp` passes with a bare `Control`:
    Monaco's `CtrlCmd` resolves against the platform **the page reports**, and the
    Chromium this harness drives answers a Windows user-agent, so the trigger is
    `ctrlKey`. `ControlOrMeta` on this host would send `Meta` and Monaco would ignore
    it — the port would have reproduced the very failure 112 was describing. The
    distinction to keep is that the *batch-marking* gesture (02) is the app's own
    handler, which accepts either modifier, and is spelled `ControlOrMeta` because a
    held `Control` left-click is macOS's secondary click; the two gestures have
    different owners and so different spellings. 112's underlying observation about the
    **old** spec still stands — `web/e2e/08-editor-lsp.spec.js` cannot pass on a browser
    that reports a Mac platform.

117. **Monaco's hover widget still does not render in the built app (bugs.md 114,
    confirmed at the e2e layer).** Hovering a name in the code pane produces no
    `.monaco-editor-hover` node, and the surface box is a healthy 996×392 — so 114's
    guess (the 5 px host of finding 91) is not the reason here. The `hover` *provider*
    is registered and its answer is pinned by `monacoEditorLsp.test.tsx`; what is
    missing is the widget. Not chased: it needs the pane's own task, and `08` cannot
    assert a positive hover answer under `NOJAE_DISABLE_LSP=1` anyway, so nothing in
    this gate is red because of it.

118. **`02-editor-write.spec.ts` is 1 153 lines, over AGENTS.md's 1 000.** The rule's
    remedy ("refactor it by domain") does not fit a spec file whose whole value is that
    one scratch, one worker and one ordering: splitting it would duplicate the fixture
    and let two files race the same folder. The old file was 1 222 lines. Flagged rather
    than worked around — the task's own criterion is scoped to `web-next/src`, where the
    largest file is `store/batch.ts` at 953.

119. **A `Set me up!` button's disabled name starts with `Agent`, so a name query for
    the composer's agent dropdown is no longer unique.** `agentNoModelSentence()`
    (`shared/domain/agent-rules.ts:59`) is `Agent <label> has no model to run with.
    Please assign a model in the Agent modes dialog.` — the leading word is how the
    old app spelled it too (`web/src/composables/useAgentModes.js:236`), and the
    WorkBench's two hub panels put that whole sentence on their wizard button as both
    `aria-label` and `title` (`features/workbench/tools/HubPanel.tsx:152`). With the
    composer's `select` named `Agent mode`, Playwright's `getByLabel('Agent mode')`
    resolves to **three** elements in strict mode (the select plus `mcp-setup` and
    `lsp-setup`), and Testing Library's `getByRole('combobox', { name: 'Agent mode' })`
    is only safe because the role excludes the buttons. Confirmed by reading the
    two places that spell it: the sentence and the two wizard buttons that put it
    on their `aria-label`. Not fixed: the sentence is the app's existing
    copy (MIGRATION-PLAN ground rule 5 — a task may not change what a message says),
    and FE-44 owns the Agent dialog where the wording could be revisited. **FE-46 and
    FE-47 must not reach the dropdown by name**: use a testid on the select, or the
    `combobox` role with `exact: true`. This is the trap TESTIDS.md rule 3 warns about,
    arriving from the tooltip side rather than the markup side.

120. **`tests/appBar.test.tsx` › "keeps both views in the DOM across a switch" is red
    on the committed tree, before FE-42.** Confirmed by stashing every FE-42 change and
    re-running: the same failure, the same line. `await userEvent.click(getByTestId('tab-editor'))`
    sets `editorMounted`, which mounts `React.lazy(() => import('../features/editor/EditorView'))`.
    That import **does** settle under jsdom — a probe case with a 20 s `waitFor` and a
    60 s test timeout passed in **5.1 s** — but the case as written gives it neither:
    `waitFor`'s default is 1 s and vitest's `testTimeout` is 5 s, so it fails on the
    *first* assertion (`getByTestId('editor-view')`), before the "still attached" ones
    that make the point. The Editor chunk is 4.2 MB (`EditorView-*.js`), which is where
    the 5 s goes. Not fixed: it is Phase 3's surface, and the fix is a decision (stub the
    import in a `tests/support/` helper, or raise that one case's timeout — a bare
    `waitFor` bump is not enough, the 5 s test timeout binds first) rather than a
    correction to FE-42's perimeter. The behaviour itself is guarded by
    `e2e/01-app-boot.spec.ts`, which runs against the real build. Recorded because the
    gate for every later task is
    "`npm run test` passes for the suites in your perimeter", and this one is red for
    reasons that are not a regression.

121. **FE-42 asks `ApiKeyField.tsx` for a "leave blank to keep" behaviour the current
    component does not have.** The task names it as something to port "as the current
    component has it", and the current component is 66 lines: a password input, a
    show/hide button, and a `not-needed` placeholder — no blank-means-keep logic, no
    sentence saying so, and no test asserting it (`grep -ri "leave blank" web/src src
    docs` answers nothing; `git log -- web/src/components/ApiKeyField.vue` has one
    commit). The backend agrees with the component rather than with the task:
    `post_servers_save` writes every column, so an empty `apiKey` **clears** the row
    ("a cleared key clears", `src/api/routes/connection.py:176`). Ported as the source
    has it — show/hide only — with that rule stated in the new file's header. If
    blank-means-keep is genuinely wanted it is a **backend** change first (the write
    would have to distinguish "absent" from "empty"), and a frontend that silently
    re-sent the stored key on a blank field would make the key impossible to remove.

122. **FE-43's `Workspace.tsx` is a footer band, not a section — and the store-level
    sentence it carries was already wired by FE-42.** The task lists it as the
    store-level note ("is the store usable, and does it hold at least one model?"),
    and `messageFor` in `shared/domain/connection-rules.ts` already answered both
    halves when FE-42 ported it, with the band already rendered inside
    `SettingsDialog.tsx`. What FE-43 could therefore add was the **component** the
    band renders (so the note has a named home in the layout ARCHITECTURE §2 draws)
    and one missing reading: a **failed** `GET /api/config` is also an answer about
    the store. `web/src/composables/useAppShell.js:448,455` builds
    `storeState = { usable: false, sentence: configError }` for both the 422 and the
    transport failure, and `use-servers-section.ts` did not — so an unusable store
    that refuses the read left the band silent in the target while the app bar spoke.
    That is now restored, and it is what the ported third case asserts. The old
    suite's two other cases needed no change of mechanism: `store.usable === false`
    with a `sentence` was already the shape the route answers with.

123. **`web/tests/settingsDisclosureFocus.test.js` is not a focus test, and its
    behavioural half was unowned.** Its three cases read `src/styles/theme.css` for
    the `.models-disclosure` rule — the colour retarget, the absence of
    `box-shadow: none`, and the single `--pico-primary-focus` redefinition. Per
    MIGRATION-PLAN §8 that whole file is in the "readFileSync only" bucket, so its
    fate is *convert to a lint rule or drop*. Neither fits: there is no stylesheet in
    `web-next/` to grep, and the invariant it guards (a focus ring that is recoloured
    rather than deleted, on one control rather than app-wide) is not the kind a lint
    rule can see. Meanwhile the behaviour DESIGN-SYSTEM §7 says **survives** — "the
    settings disclosure focus test … assert[s] where the caret lands" — was asserted
    by **no** test in either tree: the caret-landing rule lived only in
    `SettingsDialog.vue`'s `focusTreeRowId` watcher, and the only test touching it
    was `settingsServersReadFailure.test.js`, which resets the flag without asserting
    anything about the focus. So the ported file is the inverse of the original:
    three cases on the ring, read out of the style tags Emotion actually emits
    (`tests/support/emotion-rules.tsx` gained `documentRules()` for it), and three
    on the caret — **3 → 6 cases**, the extra three being the caret behaviour the
    original never tested. `settingsWorkspaceFileNote` ports at 3 → 3. The same six
    facts were then confirmed in a real Chromium against `web-next/dist` — keyboard
    focus gives the arrow `outline: solid 2px` in `rgb(255,255,255)` (= the light
    surface, so invisible) at `2px` offset while its toolbar siblings keep
    `rgb(25,118,210)`, and `Enter` on the arrow leaves `document.activeElement` on the
    arrow, opens the list, and selects no server.

124. **MUI 9 draws no focus ring at all until the theme opts in, so the old test's
    "the ring is kept" assertion had nothing to assert.** `ButtonBase`'s own root sets
    `outline: 0`, and the ring is a **theme** feature: `createTheme` only builds
    `theme.focusVisible` when `focusVisible` is authored, and `ButtonBase` attaches
    `&.Mui-focusVisible` styles through a variant gated on it. With the FE-03 theme as
    it stood, `theme.focusVisible` was `undefined` and a keyboard-focused button in
    Chromium showed **no** ring — a real accessibility regression the Pico tree did
    not have, and one no spec in either tree would have caught. `web-next/src/app/theme/index.ts`
    now sets `focusVisible: true`, which resolves per colour scheme to
    `outline: solid 2px / offset 2px` in that scheme's `primary.main`. Consequence for
    the rest of the lot: every surface now has a ring, so a task that wants one gone
    must retarget its **colour** (the disclosure's move) and not delete it — and a
    test that asserts a ring must run under the app's theme, not a bare
    `ThemeProvider`.

125. **The boot flags are readable from two routes, and only one carries all four.**
    FE-43 asks for "the boot flags that still need a restart". The backend has no
    write route for them (`grep -rn "@router" src/api/routes` lists no flag route) —
    `docs/CONFIGURATION.md` §"The install's technical settings" is explicit that
    "Nothing the boot flags decide is editable from the dialog" — so the section can
    only **state** them, and it does: four read-only lines and the sentence saying a
    reboot is the only verb. The values arrive twice: `GET /api/config` answers
    `retryBudget: {maxRetry, waitSeconds}` (`src/api/routes/config.py:86`) and
    `GET /api/health` answers `boot: {llmDebug, networkMaxRetry, networkWaitFor,
    port}` (`src/api/server.py:190`). The health block is the only one with all four,
    so it is what the section reads — and `healthPayload`'s schema comment ("read by
    the settings screens, not by the bar") turns out to have been written for a
    reader that did not exist until now. Two consequences: `healthQuery()` moved to
    `shared/api/queries.ts` with its `refetchInterval` on the declaration, because
    the bar's indicator and this section now hold **one key** and two observers with
    different options would leave whichever mounted last deciding whether the poll
    runs; and `config.retryBudget` remains parsed and unread, the same shape as
    finding 94's `backedUp` — the contract records it, no surface consumes it.

126. **A Material `Dialog` blocks the app bar's own controls, where the old
    `<dialog>` did not — and that is a difference FE-47's specs will hit.** The
    current app uses a native `<dialog>` with `showModal()`, which is modal to
    everything but its own subtree, so `web/e2e/01-app-boot.spec.js:74-77` can click
    the section strip and the Close button but never reaches the bar while the dialog
    is up. MUI's `Dialog` puts a `MuiDialog-container` with `role="presentation"` over
    the viewport, so a Playwright `click()` on `tab-editor` while Settings is open
    retries for 30 s and times out with "subtree intercepts pointer events". The
    behaviour matches the old app from a user's point of view (the bar's buttons are
    inert behind a modal backdrop in both), so nothing was changed — but "the dialog
    stays mounted across a tab switch" (invariant 8) cannot be asserted by **clicking**
    a tab while the dialog is open. It is asserted by what the mount guarantees: the
    dialog is rendered by `app/App.tsx`, outside both views, and the unit suites reach
    the switch through the session store instead of the pointer.

127. **FE-43 asks for the dialog's open/close as "local view state (ARCHITECTURE
    §3.3)"; that shape is unreachable, and FE-42 already settled it.** The control
    that opens the dialog is the **app bar's** `SettingsButton`, and the control that
    must react to it is the auto-save (`use-settings-auto-save.ts` refuses a write
    when `open` is false, and `use-connection-writes.ts` drops the forms when a write
    lands after a close). A `useState` inside `SettingsDialog` cannot be reached from
    the bar without a cross-feature registry — which `local/no-app-registry` forbids
    and ARCHITECTURE §3.2 deletes. So `open` stays a field of `store/settings.ts`,
    which is what FE-42 shipped and what its two suites drive. What the task's
    *intent* is about — the dialog surviving a tab switch — is delivered by the other
    half of the sentence: it is mounted once by `app/App.tsx`, outside both views, and
    no view owns it. Recorded because the §3.3 wording reads like an open item and is
    not one. Verified in Chromium against `web-next/dist`: the dialog's element is a
    direct child of `<body>` (MUI's portal) and is **not** inside the shell's Stack,
    so neither view contains it and no view switch can unmount it; and a form keeps
    what was typed across a section switch. What could *not* be driven from the
    pointer is the view switch itself, for the reason finding 126 records.

128. **`useServersSection` now holds a fourth read, and that is the only way a
    section's failure can reach the one band.** The dialog has a single message area,
    and `messageFor` is built in one place (`use-servers-section.ts`) — so a
    boot-flags read failure has to be visible to that function, which means the hook
    has to hold the read. `BootFlags.tsx` runs the **same** `healthQuery()` (same key,
    so no second request — confirmed in the browser: switching through all four
    sections adds no read beyond the indicator's own 5 s poll) and renders only the
    flags; the sentence goes to the band. The alternative — the section printing its
    own error line — is what the old dialog's header comment refuses ("the dialog has
    one message area and not six that each push different content down at a different
    moment"), so `boot-flags-error` was deliberately **not** added as a testid. FE-47
    should assert a failed boot read through `settings-message`, not through a node
    that does not exist.

129. **Asserting a focus ring needs Material's state class, which the testid rule
    forbids "in a selector" — and the two are not actually in conflict, but the line
    is easy to misread.** TESTIDS rule 2 says no `.MuiButton-root` and no generated
    `Mui-` id in a testid or a selector. `settingsDisclosureFocus.test.tsx` mentions
    `Mui-focusVisible` and matches selectors ending in `MuiIconButton-root`, so it
    reads like a breach. It is not one: the rule is about **reaching an element**, and
    every element in that file is reached by testid. The Material names appear only
    while reading the document's own style tags, to answer "what CSS applies to this
    element in its focus state" — which is what the old file answered by grepping
    `theme.css`, and the same reading `editorTerminalSurface.test.tsx` and
    `monacoTheme.test.ts` already use for Emotion blocks. Two things keep it honest:
    the generated `css-<hash>` half is never spelled, it is taken from the element's
    own `classList`, so a MUI release that renames or re-hashes a class makes the
    lookup answer nothing and the case **fails** rather than passing vacuously; and
    `Mui-focusVisible` is MUI's documented public state class (the one
    `focusVisibleClassName` exists to replace), not an internal hook. FE-47's e2e
    specs should still assert the ring's *effect* — a screenshot, or
    `toHaveCSS('outline-style', 'solid')` — and never a class.
