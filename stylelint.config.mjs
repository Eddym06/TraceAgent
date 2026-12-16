/**
 * Minimal CSS design-token lint rules for client stylesheets.
 * Enforces: no hex literals outside token sheets, no literal px border-radius,
 * no fixed-width outline (use --ta-ring-width and --ta-* tokens instead), no legacy
 * --dsw-* or --ds-* token reads outside the theme sheets, and no
 * overshooting easing in transitions or animations: the only overshooting curve is
 * --ta-ease-pop, reserved for completed actions (docs/design/UI-Motion-Design.md).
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
      // --ta-* is the official token layer; --dsw-* and --ds-* are legacy aliases kept for
      // stylesheets outside this repository and may only appear in the theme's own sheets.
      '/.*/': ['/var\\(\\s*--dsw?-/'],
      // A literal cubic-bezier whose first y control point exceeds 1 overshoots its target.
      '/^(?:transition|animation)(?:-timing-function)?$/': [
        '/cubic-bezier\\(\\s*[\\d.]+\\s*,\\s*(?:1\\.\\d*[1-9]|[2-9])/',
        '/--ta-ease-spring-bounce/',
      ],
    },
  },
}
