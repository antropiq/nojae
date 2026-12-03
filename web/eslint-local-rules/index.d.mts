import type { Rule } from 'eslint'

// The plugin itself is plain ESM JavaScript: the ESLint config imports it
// directly and ESLint has no TypeScript loader. This declaration is only for
// the test that runs the rules.

export declare const localRules: {
  rules: {
    'no-app-registry': Rule.RuleModule
    'no-foreign-stream-reader': Rule.RuleModule
    'no-id-literal-comparison': Rule.RuleModule
    'one-diagnostics-timer': Rule.RuleModule
    'one-marker-owner': Rule.RuleModule
    'one-lsp-status-question': Rule.RuleModule
    'one-lsp-diagnostics-question': Rule.RuleModule
    'one-lsp-definition-question': Rule.RuleModule
    'one-lsp-hover-question': Rule.RuleModule
    'one-lsp-references-question': Rule.RuleModule
    'one-severity-count': Rule.RuleModule
    'private-use-code-point': Rule.RuleModule
    'require-sanitizer': Rule.RuleModule
  }
}
