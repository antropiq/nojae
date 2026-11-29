import { Box, Stack, Typography } from '@mui/material'
import DOMPurify from 'dompurify'

import {
  BY_EXTENSION,
  BY_NAME,
  BY_STEM,
  ICONS,
  type FileIconMark,
} from '../shared/domain/file-icons.generated'

// Dev-only check of the generated file-icon module: the tree's rows at the
// tree's size, in both colour schemes, side by side. Open it, look at it, then
// run `node tools/file-icons-measure.mjs` for what it costs the bundle.
//
// A mark is markup plus the viewBox it was drawn in, and it reaches the DOM
// through DOMPurify like any other markup. It has to be sanitised *wrapped in
// its own `<svg>` root*: sanitised bare, the sanitiser's HTML rules drop every
// element and the mark comes back empty.

// The column a tree row gives its icon: 16px of mark inside a 16.8px box, which
// is the 1.05rem the tree's icon column has always been.
const MARK_SIZE = 16
const MARK_BOX = 16.8

function markOf(table: Record<string, FileIconMark>, key: string): FileIconMark {
  const mark = table[key]
  if (!mark) throw new Error(`the generated module has no mark for ${key}`)
  return mark
}

function Mark({ mark, name }: { mark: FileIconMark; name: string }) {
  return (
    <Box
      component="span"
      aria-hidden="true"
      data-testid={`icon-probe-mark-${name}`}
      sx={{
        flex: '0 0 auto',
        width: `${MARK_BOX}px`,
        height: `${MARK_BOX}px`,
        display: 'inline-flex',
        alignItems: 'center',
        justifyContent: 'center',
      }}
    >
      <Box
        component="span"
        sx={{
          width: MARK_SIZE,
          height: MARK_SIZE,
          display: 'inline-flex',
          '& > svg': { width: '100%', height: '100%', display: 'block' },
        }}
        dangerouslySetInnerHTML={{
          __html: DOMPurify.sanitize(`<svg viewBox="${mark.viewBox}">${mark.markup}</svg>`),
        }}
      />
    </Box>
  )
}

// One name per table, plus the two states a folder row has and the default that
// answers for anything the tables miss.
const ROWS: Array<{ name: string; mark: FileIconMark; table: string }> = [
  { name: 'main.py', mark: markOf(BY_EXTENSION, 'py'), table: 'extension' },
  { name: 'client.ts', mark: markOf(BY_EXTENSION, 'ts'), table: 'extension' },
  { name: 'App.tsx', mark: markOf(BY_EXTENSION, 'tsx'), table: 'extension' },
  { name: 'index.html', mark: markOf(BY_EXTENSION, 'html'), table: 'extension' },
  { name: 'styles.css', mark: markOf(BY_EXTENSION, 'css'), table: 'extension' },
  { name: 'query-client.js', mark: markOf(BY_EXTENSION, 'js'), table: 'extension' },
  { name: 'main.rs', mark: markOf(BY_EXTENSION, 'rs'), table: 'extension' },
  { name: 'server.go', mark: markOf(BY_EXTENSION, 'go'), table: 'extension' },
  { name: 'Parser.scala', mark: markOf(BY_EXTENSION, 'scala'), table: 'extension' },
  // `Main.kt` and `pom.xml` below both paint themselves with a gradient, and the
  // package gives both of them the id `a`. An inlined SVG's ids are global to
  // the document, so the generator namespaces them — these two rows on one page
  // is what shows each mark still wearing its own colours.
  { name: 'Main.kt', mark: markOf(BY_EXTENSION, 'kt'), table: 'extension' },
  { name: 'graph.cpp', mark: markOf(BY_EXTENSION, 'cpp'), table: 'extension' },
  { name: 'notebook.ipynb', mark: markOf(BY_EXTENSION, 'ipynb'), table: 'extension' },
  { name: 'nojae.db', mark: markOf(BY_EXTENSION, 'db'), table: 'extension' },
  { name: 'queries.sql', mark: markOf(BY_EXTENSION, 'sql'), table: 'extension' },
  { name: 'loader.so', mark: markOf(BY_EXTENSION, 'so'), table: 'extension' },
  { name: 'jetbrains-nerd-400.woff2', mark: markOf(BY_EXTENSION, 'woff2'), table: 'extension' },
  { name: 'screenshot.png', mark: markOf(BY_EXTENSION, 'png'), table: 'extension' },
  { name: 'logo.svg', mark: markOf(BY_EXTENSION, 'svg'), table: 'extension' },
  { name: 'clip.mp3', mark: markOf(BY_EXTENSION, 'mp3'), table: 'extension' },
  { name: 'demo.webm', mark: markOf(BY_EXTENSION, 'webm'), table: 'extension' },
  { name: 'release.tar', mark: markOf(BY_EXTENSION, 'tar'), table: 'extension' },
  { name: 'manual.pdf', mark: markOf(BY_EXTENSION, 'pdf'), table: 'extension' },
  { name: 'pyproject.toml', mark: markOf(BY_EXTENSION, 'toml'), table: 'extension' },
  { name: 'settings.yaml', mark: markOf(BY_EXTENSION, 'yaml'), table: 'extension' },
  { name: 'package-lock.json', mark: markOf(BY_NAME, 'package-lock.json'), table: 'name' },
  { name: 'package.json', mark: markOf(BY_NAME, 'package.json'), table: 'name' },
  { name: 'tsconfig.json', mark: markOf(BY_NAME, 'tsconfig.json'), table: 'name' },
  { name: 'vite.config.ts', mark: markOf(BY_NAME, 'vite.config.ts'), table: 'name' },
  { name: 'Dockerfile', mark: markOf(BY_NAME, 'dockerfile'), table: 'name' },
  { name: 'Makefile', mark: markOf(BY_NAME, 'makefile'), table: 'name' },
  { name: '.gitignore', mark: markOf(BY_NAME, '.gitignore'), table: 'name' },
  { name: '.env.local', mark: markOf(BY_NAME, '.env.local'), table: 'name' },
  { name: '.eslintrc', mark: markOf(BY_NAME, '.eslintrc'), table: 'name' },
  { name: '.prettierrc', mark: markOf(BY_NAME, '.prettierrc'), table: 'name' },
  { name: 'yarn.lock', mark: markOf(BY_NAME, 'yarn.lock'), table: 'name' },
  { name: 'nginx.conf', mark: markOf(BY_NAME, 'nginx.conf'), table: 'name' },
  { name: 'pom.xml', mark: markOf(BY_NAME, 'pom.xml'), table: 'name' },
  { name: 'README.md', mark: markOf(BY_STEM, 'readme'), table: 'stem' },
  { name: 'LICENSE', mark: markOf(BY_STEM, 'license'), table: 'stem' },
  { name: 'CHANGELOG.md', mark: markOf(BY_STEM, 'changelog'), table: 'stem' },
  { name: 'CONTRIBUTING', mark: markOf(BY_STEM, 'contributing'), table: 'stem' },
  { name: 'AUTHORS', mark: markOf(BY_STEM, 'authors'), table: 'stem' },
  { name: 'notes.txt', mark: ICONS.file, table: 'default' },
  { name: 'src', mark: ICONS.folder, table: 'folder' },
  { name: 'src (open)', mark: ICONS.folderOpen, table: 'folder' },
]

/**
 * The same rows twice: one panel forced light, one forced dark. The scheme is
 * carried by a wrapper, because the theme writes its variables under
 * `[data-theme="<scheme>"] &` — the attribute has to sit above the elements
 * that read the palette, not on them.
 */
export function FileIconProbe() {
  return (
    <Stack
      data-testid="icon-probe"
      direction="row"
      spacing={4}
      sx={{ p: 3, alignItems: 'flex-start' }}
    >
      {(['light', 'dark'] as const).map((scheme) => (
        <Box key={scheme} data-theme={scheme}>
          <Box
            data-testid={`icon-probe-${scheme}`}
            sx={{
              p: 2,
              border: '1px solid',
              borderColor: 'divider',
              borderRadius: 1,
              bgcolor: 'background.paper',
              color: 'text.secondary',
            }}
          >
            <Typography variant="caption" sx={{ display: 'block', mb: 1 }}>
              {scheme} scheme — {ROWS.length} tree rows
            </Typography>
            <Stack spacing={0.25}>
              {ROWS.map((row) => (
                <Stack
                  key={`${scheme}-${row.name}`}
                  direction="row"
                  spacing={0.75}
                  data-testid={`icon-probe-row-${scheme}-${row.name}`}
                  sx={{
                    alignItems: 'center',
                    fontFamily: "'JetBrains Mono', monospace",
                    fontSize: '0.8rem',
                  }}
                >
                  <Mark mark={row.mark} name={`${scheme}-${row.name}`} />
                  <Box component="span" sx={{ whiteSpace: 'nowrap' }}>
                    {row.name}
                  </Box>
                  <Box component="span" sx={{ fontSize: '0.68rem', opacity: 0.6 }}>
                    {row.table}
                  </Box>
                </Stack>
              ))}
            </Stack>
          </Box>
        </Box>
      ))}
    </Stack>
  )
}
