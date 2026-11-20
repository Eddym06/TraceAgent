/**
 * Minimal CSS design-token lint rules for client stylesheets.
 * Enforces: no hex literals outside token sheets, no literal px border-radius,
 * and no fixed-width outline (use --ta-ring-width and --ta-* tokens instead).
 */
export default {
  ignoreFiles: [
    '**/node_modules/**',
    '**/lib/**',
    '**/dist/**',
    'packages/client/ui-theme/src/styles/traceagent-tokens.css',
    'packages/client/ui-theme/src/styles/design-platform.css',
    'packages/client/ui-theme/src/styles/traceagent-brand.css',
    'packages/client/ui-theme/src/styles/shiki.css',
    'packages/client/ui-theme/src/styles/base.css',
  ],
  rules: {
    'color-no-hex': true,
    'declaration-property-value-disallowed-list': {
      'border-radius': ['/\\d+(?:\\.\\d+)?px/'],
      '/^outline(?:-width)?$/': ['/\\b\\d+(?:\\.\\d+)?px\\b/'],
    },
  },
}
