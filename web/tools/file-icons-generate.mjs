#!/usr/bin/env node
// Generate the workspace tree's file-type icons as SVG.
//
// The icons come from `material-icon-theme` (MIT): its manifest answers
// "what is this file?" per extension and per basename, and the SVG files beside
// it are the marks. The package is an icon *theme* — 1.68 MB, 1 256 files — so
// it is never imported by the app. This tool reads it once, at generation time,
// and writes a module that holds only the icons the app can ask for, inlined.
//
//     node tools/file-icons-generate.mjs           # rewrite the module
//     node tools/file-icons-generate.mjs --check   # is the committed module current?
//
// The keys below are the file types the tree has always answered for. The
// manifest decides which mark each one gets; where it has no entry, the override
// names a mark it does have. A key that resolves to nothing is a bug in this
// table, not a reason to emit an empty entry, so the generator fails instead.
//
// Lookup order and the `hasOwn` guard belong to the resolver that reads these
// tables (shared/domain/file-icons.ts), not to this file.

import { mkdirSync, readFileSync, writeFileSync } from 'node:fs'
import path from 'node:path'
import { fileURLToPath } from 'node:url'

const PACKAGE = 'material-icon-theme'
const TOOLS_DIR = path.dirname(fileURLToPath(import.meta.url))
const WEB_NEXT = path.resolve(TOOLS_DIR, '..')
const PACKAGE_DIR = path.join(WEB_NEXT, 'node_modules', PACKAGE)
const MANIFEST_PATH = path.join(PACKAGE_DIR, 'dist', 'material-icons.json')
const OUTPUT_PATH = path.join(WEB_NEXT, 'src', 'shared', 'domain', 'file-icons.generated.ts')

// Extension -> icon. Lowercase, no leading dot.
const EXTENSIONS = [
  '7z',
  'astro',
  'avif',
  'bash',
  'bin',
  'bmp',
  'bz2',
  'c',
  'cc',
  'cfg',
  'cjs',
  'class',
  'clj',
  'conf',
  'cpp',
  'cs',
  'css',
  'csv',
  'cts',
  'cxx',
  'dart',
  'db',
  'dll',
  'doc',
  'docx',
  'ejs',
  'el',
  'erl',
  'ex',
  'exe',
  'exs',
  'fish',
  'flac',
  'gif',
  'go',
  'gql',
  'graphql',
  'gz',
  'handlebars',
  'hbs',
  'hs',
  'htm',
  'html',
  'hpp',
  'h',
  'ico',
  'ini',
  'ipynb',
  'jade',
  'java',
  'jl',
  'jinja',
  'jinja2',
  'jpeg',
  'jpg',
  'jar',
  'js',
  'json',
  'json5',
  'jsonc',
  'jsx',
  'kt',
  'kts',
  'less',
  'log',
  'lua',
  'markdown',
  'md',
  'mdx',
  'ml',
  'mjs',
  'mov',
  'mp3',
  'mp4',
  'mts',
  'mustache',
  'o',
  'otf',
  'pdf',
  'php',
  'pl',
  'png',
  'ps1',
  'psql',
  'py',
  'pyi',
  'pyc',
  'ppt',
  'pptx',
  'pug',
  'r',
  'rb',
  'rdb',
  'rs',
  'rst',
  'sass',
  'scala',
  'scss',
  'sh',
  'so',
  'sql',
  'sqlite',
  'sqlite3',
  'styl',
  'stylus',
  'svelte',
  'svg',
  'swift',
  'tar',
  'tgz',
  'text',
  'tf',
  'tfvars',
  'toml',
  'ts',
  'tsv',
  'tsx',
  'twig',
  'ttf',
  'txt',
  'vim',
  'vue',
  'wasm',
  'wav',
  'webm',
  'webp',
  'woff',
  'woff2',
  'xls',
  'xlsx',
  'xml',
  'xhtml',
  'xz',
  'yaml',
  'yml',
  'zsh',
  'zip',
]

// Exact basename -> icon, for the names an extension cannot identify. Checked
// before the extension, so it wins.
const NAMES = [
  '.babelrc',
  '.bash_profile',
  '.bashrc',
  '.editorconfig',
  '.env',
  '.env.example',
  '.env.local',
  '.eslintrc',
  '.gitattributes',
  '.github',
  '.gitignore',
  '.gitlab-ci.yml',
  '.prettierrc',
  '.profile',
  '.vimrc',
  '.zprofile',
  '.zshenv',
  '.zshrc',
  'build.gradle',
  'bun.lockb',
  'cmakelists.txt',
  'containerfile',
  'deno.json',
  'dockerfile',
  'gnumakefile',
  'gradlew',
  'init.vim',
  'jsconfig.json',
  'makefile',
  'nginx.conf',
  'package-lock.json',
  'package.json',
  'pnpm-lock.yaml',
  'pom.xml',
  'tailwind.config.js',
  'tailwind.config.ts',
  'tsconfig.json',
  'vite.config.js',
  'vite.config.ts',
  'yarn.lock',
]

// Bare stem -> icon, for the family whose name is the point: `LICENSE`,
// `LICENSE.md` and `License.txt` all answer to one entry. Checked after the
// exact name and before the extension.
const STEMS = ['authors', 'changelog', 'contributing', 'copying', 'license', 'notice', 'readme']

// The manifest has no entry under these keys; each override names a mark it
// does have, chosen for the same answer the old table gave.
const OVERRIDES = {
  el: 'document',
  rdb: 'database',
  stylus: 'stylus',
  text: 'document',
  '.bash_profile': 'console',
  '.bashrc': 'console',
  '.profile': 'console',
  '.env': 'tune',
  '.github': 'git',
  '.gitlab-ci.yml': 'gitlab',
  '.vimrc': 'vim',
  '.zprofile': 'console',
  '.zshenv': 'console',
  '.zshrc': 'console',
  'build.gradle': 'gradle',
  'init.vim': 'vim',
  notice: 'document',
}

// A mark is emitted only if it is safe to inline as markup. These are the
// things that make an SVG file un-inlinable: script, a stylesheet, an event
// handler, a reference out of the document, or a private-use code point.
function rejectReason(markup) {
  if (/<\?|<!DOCTYPE/i.test(markup)) return 'an XML declaration or doctype'
  if (/<script/i.test(markup)) return 'a script element'
  if (/<style/i.test(markup)) return 'a style element'
  if (/<image/i.test(markup)) return 'an embedded raster image'
  if (/\son[a-z]+=/i.test(markup)) return 'an event handler attribute'
  if (/href\s*=\s*["'](?!#)/i.test(markup)) return 'a reference outside the document'
  for (const character of markup) {
    const codePoint = character.codePointAt(0)
    if (codePoint >= 0xe000 && codePoint <= 0xf8ff) {
      return `a private-use code point (U+${codePoint.toString(16).toUpperCase()})`
    }
  }
  return null
}

// Two marks define a gradient with `id="a"` and reference it with `url(#a)`.
// An inlined SVG's ids belong to the whole document, so the second one would
// paint itself with the first one's gradient. Prefixing every id with the
// mark's own name is what keeps 105 marks in one page honest.
function namespaceIds(markup, iconName) {
  const prefix = `mit-${iconName.replace(/[^A-Za-z0-9_-]/g, '_')}-`
  const ids = new Set([...markup.matchAll(/\bid="([^"]+)"/g)].map((match) => match[1]))
  if (ids.size === 0) return markup
  let out = markup.replace(/\bid="([^"]+)"/g, (_all, id) => `id="${prefix}${id}"`)
  for (const id of ids) {
    out = out.split(`url(#${id})`).join(`url(#${prefix}${id})`)
    out = out.split(`="#${id}"`).join(`="#${prefix}${id}"`)
  }
  return out
}

function readManifest() {
  return JSON.parse(readFileSync(MANIFEST_PATH, 'utf8'))
}

// The manifest's iconPath is relative to `dist`, and the SVG files sit outside
// it (`./../icons/`).
function readSvg(manifest, iconName) {
  const definition = manifest.iconDefinitions[iconName]
  if (!definition) throw new Error(`${iconName}: the manifest names it but defines no iconPath`)
  const file = path.resolve(PACKAGE_DIR, 'dist', definition.iconPath)
  const svg = readFileSync(file, 'utf8')

  const open = /^<svg\b[^>]*>/.exec(svg)
  if (!open) throw new Error(`${iconName}: no <svg> root element`)
  const viewBox = /\sviewBox="([^"]+)"/.exec(open[0])?.[1]
  if (!viewBox) throw new Error(`${iconName}: the root element has no viewBox`)

  const markup = svg.slice(open[0].length, svg.lastIndexOf('</svg>')).trim()
  if (!markup) throw new Error(`${iconName}: no content inside the root element`)
  const reason = rejectReason(markup)
  if (reason) throw new Error(`${iconName}: cannot be inlined — it holds ${reason}`)

  return { viewBox, markup: namespaceIds(markup, iconName) }
}

// One constant per mark, named after the manifest's own key so the emitted
// module can be read against it. `g_` keeps a key like `3d` or `class` legal.
function constantName(iconName) {
  return `g_${iconName.replace(/[^A-Za-z0-9_]/g, '_')}`
}

function build(manifest) {
  const marks = new Map()
  const tables = {
    BY_NAME: {
      source: 'fileNames',
      keys: NAMES,
      comment: 'Exact basename -> mark. Wins over the stem and the extension.',
      entries: new Map(),
    },
    BY_STEM: {
      source: 'fileNames',
      keys: STEMS,
      comment: 'Bare stem -> mark. Checked after the exact name and before the extension.',
      entries: new Map(),
    },
    BY_EXTENSION: {
      source: 'fileExtensions',
      keys: EXTENSIONS,
      comment: 'Extension -> mark. Lowercase, no leading dot.',
      entries: new Map(),
    },
  }

  for (const table of Object.values(tables)) {
    for (const key of table.keys) {
      const iconName = manifest[table.source][key] ?? OVERRIDES[key]
      if (!iconName) throw new Error(`${key}: the manifest has no entry and no override`)
      if (!marks.has(iconName)) marks.set(iconName, readSvg(manifest, iconName))
      table.entries.set(key, iconName)
    }
  }

  const defaults = {
    file: manifest.file,
    folder: manifest.folder,
    folderOpen: manifest.folderExpanded,
  }
  for (const iconName of Object.values(defaults)) {
    if (!marks.has(iconName)) marks.set(iconName, readSvg(manifest, iconName))
  }

  return { marks, tables, defaults }
}

function emit({ marks, tables, defaults }, version) {
  const lines = []
  lines.push(
    '// GENERATED by tools/file-icons-generate.mjs — do not edit by hand.',
    `// Marks: ${PACKAGE} ${version} (MIT), from dist/material-icons.json and icons/*.svg.`,
    '//',
    '// The tree asks "what is this file?" and gets one of these marks. They are',
    '// inlined so the build never walks the 1.68 MB package: the only entry points',
    '// are the three tables below and the three defaults, and each holds one mark.',
    '//',
    '// A mark is markup plus the viewBox it was drawn in, not a font glyph: it',
    '// needs no face to be installed, and it carries its own colours. The lookup',
    '// order (name, then stem, then extension) and the `hasOwn` guard live in the',
    '// resolver that reads these tables.',
    '',
    '/** One file-type mark: the SVG content of a `material-icon-theme` icon. */',
    'export type FileIconMark = {',
    '  viewBox: string',
    '  markup: string',
    '}',
    '',
  )

  const quoted = (value) => JSON.stringify(value)

  const sorted = [...marks.keys()].sort()
  for (const iconName of sorted) {
    const mark = marks.get(iconName)
    lines.push(`const ${constantName(iconName)}: FileIconMark = {`)
    lines.push(`  viewBox: ${quoted(mark.viewBox)},`)
    lines.push(`  markup: ${quoted(mark.markup)},`)
    lines.push('}', '')
  }

  for (const [name, table] of Object.entries(tables)) {
    lines.push(`/** ${table.comment} */`)
    lines.push(`export const ${name}: Record<string, FileIconMark> = {`)
    for (const [key, iconName] of table.entries) {
      lines.push(`  ${JSON.stringify(key)}: ${constantName(iconName)},`)
    }
    lines.push('}', '')
  }

  lines.push(
    '/** The marks for the states a row can be in, and the answer for a file nothing matches. */',
  )
  lines.push('export const ICONS = {')
  lines.push(`  file: ${constantName(defaults.file)},`)
  lines.push(`  folder: ${constantName(defaults.folder)},`)
  lines.push(`  folderOpen: ${constantName(defaults.folderOpen)},`)
  lines.push('} satisfies Record<string, FileIconMark>')
  lines.push('')

  return lines.join('\n')
}

function main() {
  const check = process.argv.includes('--check')
  const manifest = readManifest()
  const version = JSON.parse(readFileSync(path.join(PACKAGE_DIR, 'package.json'), 'utf8')).version
  const built = build(manifest)
  const generated = emit(built, version)
  mkdirSync(path.dirname(OUTPUT_PATH), { recursive: true })

  const existing = (() => {
    try {
      return readFileSync(OUTPUT_PATH, 'utf8')
    } catch {
      return null
    }
  })()

  if (check) {
    if (existing === generated) {
      console.log(`${path.relative(WEB_NEXT, OUTPUT_PATH)} is up to date.`)
      return
    }
    console.error(
      `${path.relative(WEB_NEXT, OUTPUT_PATH)} is stale: run \`node tools/file-icons-generate.mjs\`.`,
    )
    process.exitCode = 1
    return
  }

  writeFileSync(OUTPUT_PATH, generated)
  console.log(
    `${path.relative(WEB_NEXT, OUTPUT_PATH)}: ${generated.length} bytes, ` +
      `${built.marks.size} marks from ${PACKAGE} ${version}.`,
  )
}

main()
