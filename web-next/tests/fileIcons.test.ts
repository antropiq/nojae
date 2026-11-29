import { describe, expect, it } from 'vitest'

import { fileIcon, type FileIconMark } from '../src/shared/domain/file-icons'
import { BY_EXTENSION, BY_NAME, BY_STEM, ICONS } from '../src/shared/domain/file-icons.generated'

// The resolver is the half of the file-icon pair that is hand-written: the
// three tables read in order, the `hasOwn` guard, and the folder states. The
// marks it hands back are generated, so what is asserted here is *which* mark a
// name answers with, and that every answer is an SVG mark rather than a code
// point — the shape the tree row renders.

function mark(
  name: string | null | undefined,
  state?: { dir?: boolean; open?: boolean },
): FileIconMark {
  return fileIcon(name, state)
}

function isMark(mark: unknown): mark is FileIconMark {
  return (
    typeof mark === 'object' &&
    mark !== null &&
    typeof (mark as FileIconMark).viewBox === 'string' &&
    typeof (mark as FileIconMark).markup === 'string'
  )
}

// The representative set the old table covered: source files, config, dotfiles,
// images, archives, and the stem families whose name is the point.
const RECOGNISED = [
  // source
  'main.py',
  'stub.pyi',
  'client.ts',
  'App.tsx',
  'query-client.js',
  'graph.cpp',
  'header.hpp',
  'server.go',
  'main.rs',
  'Parser.scala',
  'Main.kt',
  'index.html',
  'styles.css',
  'app.vue',
  'Loader.java',
  'script.rb',
  'notebook.ipynb',
  'mod.swift',
  'model.ex',
  'config.php',
  'legacy.pl',
  'Parser.hs',
  'game.lua',
  'shape.jl',
  'view.svelte',
  'page.astro',
  'template.ejs',
  'layout.hbs',
  'theme.scss',
  'legacy.styl',
  'module.dart',
  'head.erl',
  'tree.ml',
  'grid.fish',
  'tool.tf',
  'Runner.cs',
  'calc.clj',
  'run.ps1',
  'init.vim',
  // config and data
  'pyproject.toml',
  'settings.yaml',
  'compose.yml',
  'notes.json',
  'notes.jsonc',
  'table.csv',
  'table.tsv',
  'config.ini',
  'app.conf',
  'app.cfg',
  'nojae.db',
  'cache.sqlite3',
  'queries.sql',
  'replica.psql',
  'schema.xml',
  'manual.pdf',
  'report.docx',
  'deck.pptx',
  'sheet.xlsx',
  'model.wasm',
  'notes.md',
  'notes.mdx',
  'notes.rst',
  'notes.txt',
  'run.log',
  'face.woff2',
  'face.otf',
  'binary.bin',
  'object.o',
  'bytecode.pyc',
  'shared.so',
  'native.dll',
  'app.exe',
  'class.class',
  // exact names an extension cannot identify
  'package.json',
  'package-lock.json',
  'yarn.lock',
  'pnpm-lock.yaml',
  'bun.lockb',
  'tsconfig.json',
  'jsconfig.json',
  'vite.config.ts',
  'tailwind.config.js',
  'deno.json',
  'Dockerfile',
  'containerfile',
  'Makefile',
  'CMakeLists.txt',
  'build.gradle',
  'gradlew',
  'pom.xml',
  'nginx.conf',
  '.editorconfig',
  '.babelrc',
  '.eslintrc',
  '.prettierrc',
  '.env',
  '.env.local',
  // dotfiles
  '.gitignore',
  '.gitattributes',
  '.github',
  '.gitlab-ci.yml',
  '.bashrc',
  '.bash_profile',
  '.profile',
  '.zshrc',
  '.zprofile',
  '.vimrc',
  // images, audio, video, archives
  'screenshot.png',
  'photo.jpeg',
  'icon.svg',
  'banner.webp',
  'favicon.ico',
  'anim.gif',
  'clip.mp3',
  'voice.flac',
  'demo.mp4',
  'demo.webm',
  'release.tar',
  'bundle.zip',
  'data.tar.gz',
  'app.jar',
  'archive.7z',
  'backup.bz2',
  'archive.xz',
  // stem families
  'LICENSE',
  'LICENSE.md',
  'License.txt',
  'COPYING',
  'README',
  'README.md',
  'CHANGELOG.md',
  'CONTRIBUTING.md',
  'AUTHORS',
  'NOTICE',
]

describe('the lookup answers for the names the tree has always answered for', () => {
  it('every representative name resolves to its own mark, not the default', () => {
    for (const name of RECOGNISED) {
      const result = mark(name)
      expect(isMark(result), `${name} did not answer with a mark`).toBe(true)
      expect(result.viewBox, `${name} has no viewBox`).toMatch(/^[-0-9. ]+$/)
      expect(result.markup, `${name} has no markup`).toContain('<')
      expect(result, `${name} fell through to the default`).not.toBe(ICONS.file)
    }
  })

  it('names the old table grouped together still share one mark', () => {
    // The grouping is the table's, and it is what makes the tree read as sets:
    // every image wears the same mark, every archive another.
    expect(mark('a.png')).toBe(mark('b.jpeg'))
    expect(mark('a.png')).toBe(mark('c.gif'))
    expect(mark('a.zip')).toBe(mark('b.tar'))
    expect(mark('a.zip')).toBe(mark('b.7z'))
    expect(mark('a.py')).toBe(mark('b.pyi'))
    expect(mark('a.cpp')).toBe(mark('b.cxx'))
    expect(mark('a.yaml')).toBe(mark('b.yml'))
    expect(mark('LICENSE')).toBe(mark('LICENSE.md'))
    expect(mark('README')).toBe(mark('README.md'))
    // …and the sets stay apart from each other.
    expect(mark('a.png')).not.toBe(mark('a.zip'))
    expect(mark('a.py')).not.toBe(mark('a.ts'))
    expect(mark('a.py')).not.toBe(mark('a.tsx'))
    expect(mark('LICENSE')).not.toBe(mark('README'))
  })

  it('the answer does not depend on the name being lowercase', () => {
    expect(mark('Main.PY')).toBe(mark('main.py'))
    expect(mark('README.MD')).toBe(mark('readme.md'))
    expect(mark('DockerFile')).toBe(mark('dockerfile'))
    expect(mark('TSCONFIG.JSON')).toBe(mark('tsconfig.json'))
  })
})

describe('the order the tables are read in', () => {
  it('the exact name wins over the extension', () => {
    // `tsconfig.json` is a TypeScript project, not "a json file".
    expect(mark('tsconfig.json')).toBe(BY_NAME['tsconfig.json'])
    expect(mark('tsconfig.json')).not.toBe(BY_EXTENSION['json'])
    expect(mark('vite.config.ts')).toBe(BY_NAME['vite.config.ts'])
    expect(mark('vite.config.ts')).not.toBe(BY_EXTENSION['ts'])
    expect(mark('package.json')).not.toBe(BY_EXTENSION['json'])
  })

  it('the stem wins over the extension, and only for a bare stem', () => {
    expect(mark('readme.py')).toBe(BY_STEM['readme'])
    expect(mark('readme.py')).not.toBe(BY_EXTENSION['py'])
    expect(mark('notice.json')).toBe(BY_STEM['notice'])
    expect(mark('notice.json')).not.toBe(BY_EXTENSION['json'])
    // A stem is the whole name before the first dot, so a name merely *ending*
    // in one of the family names is not in the family.
    expect(mark('myreadme.md')).toBe(BY_EXTENSION['md'])
    expect(mark('license_helper.py')).toBe(BY_EXTENSION['py'])
  })

  it('a dotfile keeps its leading dot, so `.github` is not read as the stem `github`', () => {
    expect(mark('.github')).toBe(BY_NAME['.github'])
    // `.license` has no entry of its own and no extension after its first dot:
    // the stem is `.license`, not `license`, so the answer is the default.
    expect(mark('.license')).toBe(ICONS.file)
    expect(mark('.license')).not.toBe(BY_STEM['license'])
  })

  it('the extension is read after the last dot, and never from a leading one', () => {
    expect(mark('archive.tar.gz')).toBe(BY_EXTENSION['gz'])
    expect(mark('data.json5')).toBe(BY_EXTENSION['json5'])
    expect(mark('.gitignore')).toBe(BY_NAME['.gitignore'])
    expect(mark('.gitignore')).not.toBe(BY_EXTENSION['gitignore'])
  })
})

describe('the folder states', () => {
  it('a folder answers with its own state, whatever its name is', () => {
    expect(mark('src', { dir: true })).toBe(ICONS.folder)
    expect(mark('src', { dir: true, open: true })).toBe(ICONS.folderOpen)
    expect(mark('', { dir: true })).toBe(ICONS.folder)
    expect(mark('README.md', { dir: true })).toBe(ICONS.folder)
  })

  it('`open` only means anything for a folder', () => {
    expect(mark('src', { open: true })).toBe(ICONS.file)
    expect(mark('src', { open: true })).not.toBe(ICONS.folderOpen)
  })
})

describe('a miss is a miss', () => {
  it('an unknown name answers with the default file mark', () => {
    for (const name of ['nope', 'nope.zzz', 'archive.zip.bak', 'Makefile.am', 'a.b.c.unknown']) {
      expect(mark(name)).toBe(ICONS.file)
    }
    expect(mark('')).toBe(ICONS.file)
    expect(mark(null)).toBe(ICONS.file)
    expect(mark(undefined)).toBe(ICONS.file)
  })

  it('an `Object.prototype` key never answers with an inherited icon', () => {
    // A plain lookup on an object literal would answer for these with whatever
    // `Object.prototype` holds — a function, not a mark — and paint a real file
    // with it. The `hasOwn` guard is what makes the miss reach the default.
    for (const key of [
      'constructor',
      'toString',
      'valueOf',
      'hasOwnProperty',
      '__proto__',
      'isPrototypeOf',
    ]) {
      const result = mark(key)
      expect(result, `${key} answered with something`).toBe(ICONS.file)
      expect(isMark(result)).toBe(true)
      // The same key reached through the stem and through the extension is
      // guarded too: `constructor.py` is a Python file, not `Object`.
      expect(mark(`${key}.py`)).toBe(BY_EXTENSION['py'])
      expect(mark(`${key}.json`)).toBe(BY_EXTENSION['json'])
      expect(isMark(mark(`${key}.py`))).toBe(true)
    }
    for (const table of [BY_NAME, BY_STEM, BY_EXTENSION]) {
      expect(Object.hasOwn(table, 'constructor')).toBe(false)
      expect(Object.hasOwn(table, 'toString')).toBe(false)
    }
  })
})

describe('the marks are SVG, not font glyphs', () => {
  it('no value in the module holds a private-use code point', () => {
    // Invariant 11: Nerd Font is the exception, not a source. The tree's marks
    // used to be PUA code points; nothing in this module may be one again.
    const marks: Array<[string, FileIconMark]> = [
      ...Object.entries(BY_NAME),
      ...Object.entries(BY_STEM),
      ...Object.entries(BY_EXTENSION),
      ...Object.entries(ICONS),
      ['resolver:file', ICONS.file],
      ['resolver:folder', ICONS.folder],
      ['resolver:folderOpen', ICONS.folderOpen],
    ]
    expect(marks.length).toBeGreaterThan(180)

    for (const [key, value] of marks) {
      expect(isMark(value), `${key} is not a mark`).toBe(true)
      for (const text of [value.viewBox, value.markup]) {
        for (const character of text) {
          const codePoint = character.codePointAt(0) ?? 0
          const privateUse =
            (codePoint >= 0xe000 && codePoint <= 0xf8ff) ||
            (codePoint >= 0xf0000 && codePoint <= 0x18fff) ||
            (codePoint >= 0x1b0000 && codePoint <= 0x1b0fff)
          expect(privateUse, `${key} holds U+${codePoint.toString(16).toUpperCase()}`).toBe(false)
        }
      }
    }
  })

  it('every mark a lookup can answer with is drawable markup', () => {
    // A mark reaches the DOM wrapped in its own `<svg>` root, so the module must
    // not carry a nested root, a script, a style block, an event handler or a
    // reference out of the document.
    const answers = new Set<FileIconMark>()
    for (const name of RECOGNISED) answers.add(mark(name))
    for (const state of [{ dir: true }, { dir: true, open: true }, {}]) {
      answers.add(mark('whatever', state))
    }
    for (const value of answers) {
      expect(value.markup).not.toMatch(/<svg/i)
      expect(value.markup).not.toMatch(/<script|<style|<image/i)
      expect(value.markup).not.toMatch(/\son[a-z]+=/i)
      expect(value.markup).not.toMatch(/href\s*=\s*["'](?!#)/i)
    }
  })
})
