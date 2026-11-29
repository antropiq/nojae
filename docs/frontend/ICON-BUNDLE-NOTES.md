# File-icon bundle notes — the decision, with the number

Phase 0 exit criterion (MIGRATION-PLAN §1 deliverable 7). This answers the
tree-shaking question DESIGN-SYSTEM §4.3 asks, so FE-18 does not have to re-run
the probe and Phase 3 does not discover it.

## The choice: the generated module. The fallback is not needed.

`material-icon-theme` 5.40.0 is consumed through
`web-next/tools/file-icons-generate.mjs`, which reads
`dist/material-icons.json` and the `icons/*.svg` beside it and writes
`web-next/src/shared/domain/file-icons.generated.ts` — 105 inlined marks behind
184 table keys (137 extensions, 40 exact names, 7 stems). The package is never
imported: no `src/` file has it in its import graph, and the build never walks
its 1.68 MB. The emitted module is committed, and
`node tools/file-icons-generate.mjs --check` holds it to the generator.

## The measurement

Two commands, both reproducible, both building with the app's own bundler:

```
cd web-next
node tools/file-icons-measure.mjs          # the module on its own
node tools/file-icons-measure.mjs --app    # the whole app, with and without it
```

`--app` is the measurement MIGRATION-PLAN §1 asks for — the built chunk size
with and without the module. It builds the real app twice; the second build
injects an import of the module into `src/main.tsx` through a Vite plugin, so no
file under `src/` is edited to take the number.

| | raw | gzip | brotli |
|---|---:|---:|---:|
| app without the module | 381 984 B | 120 350 B | 103 792 B |
| app with the module | 450 528 B | 146 789 B | 126 752 B |
| **icon module, in the app** | **68 544 B** | **26 439 B** | **22 960 B** |

The isolated build agrees: baseline entry 75 B, entry plus module 71 137 B, so
**71 062 B raw / 26 262 B gzip / 22 717 B brotli**. The raw figures differ by
2.5 KB because the app build shares strings across the whole chunk; the transfer
size is the same either way.

Against the target: the two tree subsets it replaces are
`web/src/fonts/nerd-icons-400.woff2` (18 388 B) and `nerd-icons-700.woff2`
(18 340 B) — **36 728 B**, already compressed, so the honest comparison is
against the gzip and brotli columns. 26.4 KB gzip / 23.0 KB brotli is under it.
The raw figure is larger than the woff2 pair because minified source is not a
font; what travels over the wire is what the table's last two columns say.

So the payload is *near what it is today*, and smaller on the wire. Decision 3
holds as written.

Where the module lands in the chunk graph is FE-31's business, not this
document's: the tree lives in the lazy Editor subtree, so the 26 KB belongs to
that chunk unless something in the WorkBench starts importing it. The `--app`
number above is the pessimistic case — it puts the module in the entry chunk.

## What FE-18 must keep, whichever way the tables are cut

DESIGN-SYSTEM §4.3 says the lookup order, the `hasOwn` guard and the
independence from the backend's `LANGUAGE_BY_EXTENSION` survive the route
choice. They do. The generated module exports only the three tables and the
three state marks (`ICONS.file`, `ICONS.folder`, `ICONS.folderOpen`); the
resolver that reads them is FE-18's, and it owns the order
(`BY_NAME` → `BY_STEM` → `BY_EXTENSION`) and the guard.

## Two traps the probe found, both cheap to miss

1. **A mark must be sanitised wrapped in its own `<svg>` root.** DOMPurify
   applied to a bare fragment (`<path …/>`) parses it in the HTML namespace and
   returns an empty string — for all 105 marks. Sanitised as
   `<svg viewBox="…">…</svg>` it survives intact. Invariant 9 makes no exception
   for these, so the wrapper is where the rule is enforced, and unwrapping after
   the call is what keeps the `<svg>` under React's control.
2. **Inlined SVG ids are document-global.** Two marks (`kotlin`, `maven`) each
   define `id="a"` and paint themselves with `url(#a)`. Inlined side by side,
   the second resolves to the first's gradient — a `.kt` row under a `pom.xml`
   row would wear Maven's colours. The generator prefixes every id with the
   mark's name, which is why the emitted markup reads `id="mit-kotlin-a"`.

## Licence

The marks are MIT (`material-icon-theme`, `LICENSE` in the package); the
generated file carries the package name and version in its header. The OFL
obligations narrow to the four terminal files — `jetbrains-nerd-{400,700}[-italic].woff2`
with `OFL.txt` beside them — because the tree's face and the gutter's face are
retired (DESIGN-SYSTEM §4.4). `NOTICE` still names only `web/src/fonts/`; that
gap is bugs.md item 11 and closes at the cutover.
