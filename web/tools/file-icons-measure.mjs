#!/usr/bin/env node
// Measure what the generated file-icon module costs the built bundle.
//
//     node tools/file-icons-measure.mjs          # the module on its own
//     node tools/file-icons-measure.mjs --app    # the whole app, with and without it
//
// Both modes build twice with the app's own bundler and report the difference.
// The number that matters is the transfer size, so the raw minified bytes are
// printed beside their gzip and brotli figures: the comparison in
// DESIGN-SYSTEM §4.3 is against two woff2 files, which are already compressed.
//
// `--app` answers the question as MIGRATION-PLAN §1 phrases it — the built chunk
// size with and without the module — by building the real app and, in the second
// build, injecting an import of the module into the entry. Nothing under `src/`
// is edited to make that measurement.

import { gzipSync, brotliCompressSync } from 'node:zlib'
import { mkdirSync, rmSync, writeFileSync } from 'node:fs'
import path from 'node:path'
import { build } from 'vite'

const WEB_NEXT = path.resolve(import.meta.dirname, '..')
const SCRATCH = path.join(WEB_NEXT, '.icon-measure')
const MODULE = path.join(WEB_NEXT, 'src', 'shared', 'domain', 'file-icons.generated.ts')
const ENTRY = path.join(WEB_NEXT, 'src', 'main.tsx')

function sizes(code) {
  return {
    raw: Buffer.byteLength(code),
    gzip: gzipSync(code).length,
    brotli: brotliCompressSync(code).length,
  }
}

function report(label, { raw, gzip, brotli }, note) {
  console.log(
    `${label.padEnd(12)} ${String(raw).padStart(7)} B raw  ` +
      `${String(gzip).padStart(7)} B gzip  ${String(brotli).padStart(7)} B brotli  ${note ?? ''}`,
  )
}

function delta(label, before, after) {
  report(label, {
    raw: after.raw - before.raw,
    gzip: after.gzip - before.gzip,
    brotli: after.brotli - before.brotli,
  })
}

function codeOf(result) {
  const output = Array.isArray(result) ? result[0] : result
  const chunks = output.output.filter((chunk) => chunk.type === 'chunk')
  return {
    code: chunks.map((chunk) => chunk.code).join(''),
    modules: chunks.reduce((n, chunk) => n + Object.keys(chunk.modules).length, 0),
  }
}

// The module alone: two throwaway entries, so the figure is the module and
// nothing else. `with` re-exports the tables so no part of them can be shaken
// away by the bundler.
async function measureModule() {
  const entries = {
    without: 'export const ICONS = { file: null }',
    with: [
      `import { BY_EXTENSION, BY_NAME, BY_STEM, ICONS } from ${JSON.stringify(MODULE)}`,
      'export { BY_EXTENSION, BY_NAME, BY_STEM, ICONS }',
    ].join('\n'),
  }

  mkdirSync(SCRATCH, { recursive: true })
  const results = {}
  try {
    for (const [label, source] of Object.entries(entries)) {
      const file = path.join(SCRATCH, `${label}.ts`)
      writeFileSync(file, `${source}\n`)
      const built = codeOf(
        await build({
          configFile: false,
          logLevel: 'silent',
          root: WEB_NEXT,
          build: {
            write: false,
            minify: true,
            target: 'esnext',
            lib: { entry: file, formats: ['es'], fileName: label },
          },
        }),
      )
      results[label] = sizes(built.code)
      report(label, results[label], `(${built.modules} modules)`)
    }
  } finally {
    rmSync(SCRATCH, { recursive: true, force: true })
  }
  delta('icon module', results.without, results.with)
}

// The whole app. The second build appends an import of the module to the entry
// and reads one table, so the module survives minification and lands in the
// entry chunk exactly as FE-31 would ship it.
async function measureApp() {
  const inject = (enabled) => ({
    name: 'icon-measure-inject',
    transform(code, id) {
      if (!enabled || path.resolve(id) !== ENTRY) return null
      return `${code}\nimport { BY_EXTENSION, BY_NAME, BY_STEM, ICONS } from ${JSON.stringify(MODULE)}\nglobalThis.__iconMeasure = [BY_EXTENSION, BY_NAME, BY_STEM, ICONS].map((t) => Object.keys(t).length)\n`
    },
  })

  const results = {}
  for (const [label, enabled] of [
    ['app without', false],
    ['app with', true],
    ['icon module', null],
  ]) {
    if (enabled === null) continue
    const built = codeOf(
      await build({
        configFile: path.join(WEB_NEXT, 'vite.config.ts'),
        logLevel: 'silent',
        root: WEB_NEXT,
        plugins: [inject(enabled)],
        build: { write: false, minify: true, target: 'esnext' },
      }),
    )
    results[label] = sizes(built.code)
    report(label, results[label], `(${built.modules} modules)`)
  }
  delta('icon module', results['app without'], results['app with'])
}

async function main() {
  if (process.argv.includes('--app')) {
    await measureApp()
  } else {
    await measureModule()
  }
}

main()
