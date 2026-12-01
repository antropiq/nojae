// The rules need to know where a file sits in the target layout, and ESLint
// hands them an absolute path when run by the CLI and the path as written when
// run by RuleTester. Both are reduced to the layout-relative form here.

export function projectPath(filename) {
  const posix = String(filename).split('\\').join('/')
  const match = /(?:^|\/)src\/(.*)$/.exec(posix)
  return match ? match[1] : posix.replace(/^\.\//, '')
}

export function isUnder(path, directory) {
  return path === directory || path.startsWith(`${directory}/`)
}

// A relative import specifier resolved to the same layout-relative form, so a
// rule can ask "does this import land inside that folder?" without a resolver.
export function resolvesTo(importSource, fromPath, directory) {
  if (typeof importSource !== 'string' || !importSource.startsWith('.')) return false
  const fromDir = fromPath.includes('/') ? fromPath.slice(0, fromPath.lastIndexOf('/')) : ''
  const segments = fromDir ? fromDir.split('/') : []
  for (const part of importSource.split('/')) {
    if (part === '.' || part === '') continue
    if (part === '..') segments.pop()
    else segments.push(part)
  }
  return isUnder(segments.join('/'), directory)
}
