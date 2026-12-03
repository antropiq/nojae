// A TOML grammar for the bundled editor, which ships none (its
// `languages/definitions/` has `ini` but no `toml`), so a `.toml` buffer would
// otherwise open as plain text.
//
// It is Monarch, the tokenizer Monaco itself uses for the grammars it does ship,
// and it is registered the same way those are. The rules are the ones TOML's own
// shape needs and `ini` cannot express: dotted and quoted keys, `[[array.of.
// tables]]` headers, booleans, RFC 3339 dates, and multi-line strings.
//
// Tokens are named by *class* (`type`, `string`, `number`, ...) rather than by a
// grammar-specific name, so the app's theme colours them from the roles it
// already maps (`monaco-theme.ts`) instead of needing a TOML entry of its own.

import * as monaco from 'monaco-editor'

export const TOML_LANGUAGE_ID = 'toml'

const TOML_LANGUAGE: monaco.languages.IMonarchLanguage = {
  defaultToken: '',
  tokenPostfix: '.toml',

  escapes: /\\(?:[abfnrtv\\"e]|x[0-9A-Fa-f]{2}|u[0-9A-Fa-f]{4}|U[0-9A-Fa-f]{8})/,

  tokenizer: {
    root: [
      [/^\s*#.*$/, 'comment'],
      // `[[a.b]]` is an array of tables, so it is tried before the plain header.
      [/^\s*\[\[[^[\]]*\]\]/, 'metatag'],
      [/^\s*\[[^[\]]*\]/, 'metatag'],
      // The whole left-hand side is one key, so a dotted `a.b.c` is not mistaken
      // for a value once the first segment has been consumed.
      [
        /^\s*(?:[A-Za-z0-9_-]+|"(?:[^"\\]|\\.)*"|'[^']*')(?:\s*\.\s*(?:[A-Za-z0-9_-]+|"(?:[^"\\]|\\.)*"|'[^']*'))*(?=\s*=)/,
        'type',
      ],
      [/[ \t]+/, ''],
      [/=/, 'delimiter'],
      { include: '@value' },
    ],

    value: [
      [/#.*$/, 'comment'],
      [/[ \t]+/, ''],
      [/"""/, { token: 'string', next: '@basicMultiline' }],
      [/'''/, { token: 'string', next: '@literalMultiline' }],
      [/"/, { token: 'string', next: '@basicString' }],
      [/'/, { token: 'string', next: '@literalString' }],
      [/\[/, { token: 'delimiter', next: '@array' }],
      [/\{/, { token: 'delimiter', next: '@inlineTable' }],
      // A date is matched before a number, which would otherwise take its year.
      [/\d{4}-\d{2}-\d{2}(?:[Tt ]\d{2}:\d{2}:\d{2}(?:\.\d+)?(?:[Zz]|[+-]\d{2}:\d{2})?)?/, 'number'],
      [/\d{2}:\d{2}:\d{2}(?:\.\d+)?/, 'number'],
      [/[+-]?(?:inf|nan)/, 'number'],
      [/[+-]?0[xob][0-9A-Fa-f_]+/, 'number'],
      [/[+-]?\d[\d_]*(?:\.[\d_]+)?(?:[eE][+-]?\d+)?/, 'number'],
      [/\b(?:true|false)\b/, 'keyword'],
    ],

    array: [
      [/#.*$/, 'comment'],
      [/[ \t]+/, ''],
      [/\]/, { token: 'delimiter', next: '@pop' }],
      [/,/, 'delimiter'],
      { include: '@value' },
    ],

    inlineTable: [
      [/#.*$/, 'comment'],
      [/[ \t]+/, ''],
      [/\}/, { token: 'delimiter', next: '@pop' }],
      [/[A-Za-z0-9_-]+(?=\s*[.=])/, 'type'],
      [/"(?:[^"\\]|\\.)*"(?=\s*[.=])/, 'type'],
      [/'[^']*'(?=\s*[.=])/, 'type'],
      [/[.=,]/, 'delimiter'],
      { include: '@value' },
    ],

    basicString: [
      [/[^\\"]+/, 'string'],
      [/@escapes/, 'string.escape'],
      [/\\./, 'string.escape.invalid'],
      [/"/, { token: 'string', next: '@pop' }],
    ],

    literalString: [
      [/[^']+/, 'string'],
      [/'/, { token: 'string', next: '@pop' }],
    ],

    basicMultiline: [
      [/"""/, { token: 'string', next: '@pop' }],
      [/@escapes/, 'string.escape'],
      [/[^\\"]+/, 'string'],
      [/["\\]/, 'string'],
    ],

    literalMultiline: [
      [/'''/, { token: 'string', next: '@pop' }],
      [/[^']+/, 'string'],
      [/'/, 'string'],
    ],
  },
}

// What the editor asks a language for besides its colours: the comment marker the
// toggle action writes, and the brackets it pairs.
const TOML_CONFIGURATION: monaco.languages.LanguageConfiguration = {
  comments: { lineComment: '#' },
  brackets: [
    ['[', ']'],
    ['{', '}'],
  ],
  autoClosingPairs: [
    { open: '[', close: ']' },
    { open: '{', close: '}' },
    { open: '"', close: '"' },
    { open: "'", close: "'" },
  ],
}

let registered = false

/** Register the TOML grammar, once per page. It must run before a `.toml` model is
 * created, which is why both Monaco surfaces call it beside their worker bootstrap. */
export function ensureTomlLanguage(): void {
  if (registered) return
  registered = true
  monaco.languages.register({
    id: TOML_LANGUAGE_ID,
    // The alias is the name the status bar shows for the buffer's kind.
    aliases: ['TOML', 'toml'],
    extensions: ['.toml'],
  })
  monaco.languages.setLanguageConfiguration(TOML_LANGUAGE_ID, TOML_CONFIGURATION)
  monaco.languages.setMonarchTokensProvider(TOML_LANGUAGE_ID, TOML_LANGUAGE)
}
