// Highlighting for fenced code. Only the languages the app's fences actually
// carry are registered, so the bundle stays small; a fence in anything else is
// handed back untouched (see `highlight`), which is what makes an unregistered
// language render as plain text rather than as broken markup.

import hljs from 'highlight.js/lib/core'
import bash from 'highlight.js/lib/languages/bash'
import c from 'highlight.js/lib/languages/c'
import cpp from 'highlight.js/lib/languages/cpp'
import diff from 'highlight.js/lib/languages/diff'
import go from 'highlight.js/lib/languages/go'
import ini from 'highlight.js/lib/languages/ini'
import java from 'highlight.js/lib/languages/java'
import javascript from 'highlight.js/lib/languages/javascript'
import json from 'highlight.js/lib/languages/json'
import python from 'highlight.js/lib/languages/python'
import rust from 'highlight.js/lib/languages/rust'
import sql from 'highlight.js/lib/languages/sql'
import typescript from 'highlight.js/lib/languages/typescript'
import yaml from 'highlight.js/lib/languages/yaml'

hljs.registerLanguage('bash', bash)
hljs.registerLanguage('c', c)
hljs.registerLanguage('cpp', cpp)
hljs.registerLanguage('diff', diff)
hljs.registerLanguage('go', go)
hljs.registerLanguage('ini', ini)
hljs.registerLanguage('java', java)
hljs.registerLanguage('javascript', javascript)
hljs.registerLanguage('json', json)
hljs.registerLanguage('python', python)
hljs.registerLanguage('rust', rust)
hljs.registerLanguage('sql', sql)
hljs.registerLanguage('typescript', typescript)
hljs.registerLanguage('yaml', yaml)

// Cached per code+language: completed fences are immutable while streaming,
// so each token re-renders hit the cache instead of re-highlighting.
const cache = new Map<string, string>()

const CACHE_LIMIT = 200

export function highlight(code: string, lang: string | null | undefined): string {
  if (!lang || !hljs.getLanguage(lang)) return code
  const key = `${lang}\u0000${code}`
  const hit = cache.get(key)
  if (hit !== undefined) return hit
  const html = hljs.highlight(code, { language: lang, ignoreIllegals: true }).value
  if (cache.size > CACHE_LIMIT) cache.clear()
  cache.set(key, html)
  return html
}
