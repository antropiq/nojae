import js from '@eslint/js'
import reactHooks from 'eslint-plugin-react-hooks'
import reactRefresh from 'eslint-plugin-react-refresh'
import tseslint from 'typescript-eslint'

import { localRules } from './eslint-local-rules/index.mjs'

// The architectural invariants of the target layout, enforced while typing
// instead of by reading source files as text. Each message names the decision it
// protects, because the person reading it did not make that decision.

// The features of the app, in the layout the architecture names.
const FEATURES = ['workbench', 'editor', 'settings', 'shell']

// Monaco and xterm are heavy, and they belong to the lazy subtree only.
const vendorModules = {
  group: ['monaco-editor', 'monaco-editor/**', '@xterm/*', '@xterm/**'],
  message:
    'Monaco and xterm are imported only inside features/editor/: the default screen must ' +
    'never download the Editor chunk.',
}

// The Editor subtree is lazy, so nothing outside it may reach it — not even for
// a type. A type-only import is erased at build time, and forbidding both is the
// only way this stays one rule.
const lazySubtree = {
  regex: '(^|/)features/editor/',
  message:
    'features/editor/ is a lazy subtree: importing it here pulls Monaco and xterm into the ' +
    'default screen. Share the code through store/ or shared/ instead.',
}

// A feature owns its internals: only store/ and shared/ are shared. The pattern
// is built per feature, so reaching into a *sibling* is what fails and a feature
// importing its own folders stays legal. Both the relative form (`../settings/`)
// and the root-relative form (`../features/settings/`) are named.
function siblingFeaturePattern(feature) {
  const siblings = FEATURES.filter((name) => name !== feature)
  return {
    regex: `^(?:\\.\\./)+(?:features/)?(?:${siblings.join('|')})/`,
    message:
      'Features do not import each other. Only store/ and shared/ are shared: move the ' +
      'code there, or read the other feature through a store selector.',
  }
}

// The URL bar is never touched: two tabs on one address may sit on two
// different folders, so neither the view nor the workspace is addressable state.
// Each selector covers the bare global and the `window.` form.
const urlBarSelectors = [
  {
    selector:
      "MemberExpression[object.name='history'][property.name=/^(replaceState|pushState)$/]," +
      "MemberExpression[object.object.name='window'][object.property.name='history'][property.name=/^(replaceState|pushState)$/]",
    message:
      'The URL bar is never touched: no query string, no hash, no history entry. The active ' +
      'view lives in store/session.ts and the workspace in sessionStorage.',
  },
  {
    selector:
      "AssignmentExpression[left.object.name='location'][left.property.name='hash']," +
      "AssignmentExpression[left.object.object.name='window'][left.object.property.name='location'][left.property.name='hash']",
    message:
      'The URL bar is never touched: no query string, no hash, no history entry. The active ' +
      'view lives in store/session.ts and the workspace in sessionStorage.',
  },
]

// One transport owner: shared/api/ for requests, shared/stream/ for the one
// streamed response. A fetch elsewhere is a second retry story.
const fetchSelectors = [
  {
    selector: "CallExpression[callee.name='fetch']",
    message:
      'Only shared/api/ and shared/stream/ call fetch. Everything else goes through the ' +
      'client, which owns the transport-only retry rule.',
  },
  {
    selector: "CallExpression[callee.object.name='window'][callee.property.name='fetch']",
    message:
      'Only shared/api/ and shared/stream/ call fetch. Everything else goes through the ' +
      'client, which owns the transport-only retry rule.',
  },
]

const eventSourceRule = {
  name: 'EventSource',
  message:
    'No EventSource: the chat is a POST returning a stream, which EventSource cannot do. ' +
    'shared/stream/reader.ts owns that transport.',
}

const webSocketRule = {
  name: 'WebSocket',
  message:
    'No WebSocket: the terminal socket inside features/editor/terminal/ is the one owner, ' +
    'and a second socket is a second shell session.',
}

export default tseslint.config(
  {
    ignores: [
      'dist/**',
      'node_modules/**',
      'coverage/**',
      'test-results/**',
      'playwright-report/**',
    ],
  },

  {
    files: ['**/*.{ts,tsx,mjs}'],
    extends: [js.configs.recommended, ...tseslint.configs.recommended],
    languageOptions: {
      ecmaVersion: 2023,
      sourceType: 'module',
    },
    rules: {
      '@typescript-eslint/no-unused-vars': [
        'error',
        { argsIgnorePattern: '^_', varsIgnorePattern: '^_' },
      ],
    },
  },

  // The hooks rules cover `.ts` as well as `.tsx`: `shared/hooks/` holds real
  // hooks, and a violated rule there is as broken as in a component.
  {
    files: ['src/**/*.{ts,tsx}'],
    plugins: {
      'react-hooks': reactHooks,
      'react-refresh': reactRefresh,
      local: localRules,
    },
    rules: {
      ...reactHooks.configs['recommended-latest'].rules,
      'react-refresh/only-export-components': ['warn', { allowConstantExport: true }],

      'no-restricted-globals': ['error', eventSourceRule, webSocketRule],
      'no-restricted-syntax': ['error', ...urlBarSelectors],
      'no-restricted-imports': ['error', { patterns: [vendorModules, lazySubtree] }],

      'local/no-foreign-stream-reader': 'error',
      'local/no-app-registry': 'error',
      'local/no-id-literal-comparison': 'error',
      'local/require-sanitizer': 'error',
      'local/private-use-code-point': 'error',
    },
  },

  // The diagnostics feature's own owners: one clock, one spelling of each query
  // action, one severity count. These are the invariants the old source-grep sweep
  // test asserted, restated where they fire while typing.
  {
    files: ['src/store/diagnostics.ts', 'src/features/editor/diagnostics/**/*.{ts,tsx}'],
    rules: {
      'local/one-diagnostics-timer': 'error',
    },
  },
  {
    files: ['src/**/*.{ts,tsx}'],
    rules: {
      'local/one-marker-owner': 'error',
      'local/one-lsp-status-question': 'error',
      'local/one-lsp-diagnostics-question': 'error',
      'local/one-lsp-definition-question': 'error',
      'local/one-lsp-hover-question': 'error',
      'local/one-lsp-references-question': 'error',
      'local/one-severity-count': 'error',
    },
  },

  // `fetch` is banned everywhere except its two owners, so the owners keep the
  // shorter selector list above and everyone else gets this one.
  {
    files: ['src/**/*.{ts,tsx}'],
    ignores: ['src/shared/api/**', 'src/shared/stream/**'],
    rules: {
      'no-restricted-syntax': ['error', ...urlBarSelectors, ...fetchSelectors],
    },
  },

  // Inside a feature, its siblings are out of reach. A later block replaces the
  // rule's options rather than adding to them, so each one repeats the patterns
  // that still apply — and the Editor subtree is where the vendor modules live.
  ...FEATURES.map((feature) => ({
    files: [`src/features/${feature}/**/*.{ts,tsx}`],
    rules: {
      'no-restricted-imports': [
        'error',
        {
          patterns:
            feature === 'editor'
              ? [siblingFeaturePattern(feature)]
              : [vendorModules, lazySubtree, siblingFeaturePattern(feature)],
        },
      ],
    },
  })),

  // The terminal's own socket: the invariant forbids a second one, not that one.
  {
    files: ['src/features/editor/terminal/**/*.{ts,tsx}'],
    rules: {
      'no-restricted-globals': ['error', eventSourceRule],
    },
  },

  // `shared/domain/` is the pure layer: the same code a unit test can call with
  // plain objects. React belongs to `shared/hooks/` and to the features, so a
  // hook reaching a domain module means the split was drawn in the wrong place.
  {
    files: ['src/shared/domain/**/*.{ts,tsx}'],
    rules: {
      'no-restricted-imports': [
        'error',
        {
          patterns: [
            vendorModules,
            lazySubtree,
            {
              group: ['react', 'react-dom', 'react/**', 'react-dom/**'],
              message:
                'shared/domain/ holds pure functions and imports no React: the React-facing half of a ' +
                'helper lives in shared/hooks/.',
            },
          ],
        },
      ],
    },
  },
)
