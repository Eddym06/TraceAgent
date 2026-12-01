/**
 * The Node.js floor the published launcher enforces before dispatching.
 *
 * Below Node.js 22.18 `import.meta.main` does not exist, so the entry file's dispatch guard never runs and the
 * process exits 0 having done nothing — a silent success that hides every failure behind it. The floor is
 * `package.json#engines.node`; this module parses that range, decides support, renders the rejection in English
 * or Spanish, and leaves the process.
 *
 * `install.mjs` renders the same text because it runs before any dependency or build exists;
 * [`tests/node-version.spec.ts`](../tests/node-version.spec.ts) fails when the two drift.
 *
 * @module @eddym06/traceagent/node-version
 */

import { systemPrefersSpanish } from './language.ts'

/** A dotted Node.js version. Pre-release and build suffixes do not change the floor comparison. */
export interface NodeVersion {
  readonly major: number
  readonly minor: number
  readonly patch: number
}

/** The version the process runs on and the range its manifest requires. */
export interface NodeRequirement {
  /** `process.versions.node`. */
  readonly detected: string
  /** `package.json#engines.node`. */
  readonly required: string
}

const VERSION = /^(\d+)(?:\.(\d+))?(?:\.(\d+))?$/u
const COMPARATOR = /^(\^|>=|<=|>|<|=)?(.*)$/u

/**
 * Parse one dotted version.
 * @param text - a version such as `24.21.0`, `22.19`, or `22`.
 * @returns the three numeric parts, with absent parts taken as 0.
 */
export function parseNodeVersion(text: string): NodeVersion {
  const match = VERSION.exec(text.trim())
  if (match === null) throw new TypeError(`not a Node.js version: ${JSON.stringify(text)}`)
  return { major: Number(match[1]), minor: Number(match[2] ?? 0), patch: Number(match[3] ?? 0) }
}

function compare(left: NodeVersion, right: NodeVersion): number {
  return left.major - right.major || left.minor - right.minor || left.patch - right.patch
}

/** The first version outside a caret range: the next minor below 1.0.0, the next major above it. */
function caretCeiling(version: NodeVersion): NodeVersion {
  if (version.major > 0) return { major: version.major + 1, minor: 0, patch: 0 }
  if (version.minor > 0) return { major: 0, minor: version.minor + 1, patch: 0 }
  return { major: 0, minor: 0, patch: version.patch + 1 }
}

/**
 * Whether one comparator (`>=22.19.0`, `^22.19.0`, `<24`, …) admits a version.
 * @param version - the version to test.
 * @param comparator - one comparator from an `engines.node` range.
 * @returns `true` when the comparator admits the version.
 */
function satisfiesComparator(version: NodeVersion, comparator: string): boolean {
  const match = COMPARATOR.exec(comparator.trim())
  if (match === null) throw new TypeError(`not an engines.node comparator: ${JSON.stringify(comparator)}`)
  const operator = match[1] ?? '='
  const bound = parseNodeVersion(match[2] ?? '')
  switch (operator) {
    case '>=':
      return compare(version, bound) >= 0
    case '>':
      return compare(version, bound) > 0
    case '<=':
      return compare(version, bound) <= 0
    case '<':
      return compare(version, bound) < 0
    case '^':
      return compare(version, bound) >= 0 && compare(version, caretCeiling(bound)) < 0
    case '=':
      return compare(version, bound) === 0
  }
  throw new TypeError(`unhandled engines.node comparator: ${JSON.stringify(operator)}`)
}

/**
 * Whether a Node.js version satisfies an `engines.node` range: a `||`-separated union of comparator sets that
 * are each whitespace-separated. To add a form, extend this parser and `parseNodeVersion` together.
 * @param detected - the running `process.versions.node`.
 * @param required - the `engines.node` range to test against.
 * @returns `true` when the version is inside the range.
 */
export function isSupportedNodeVersion(detected: string, required: string): boolean {
  if (required.trim() === '') throw new TypeError('empty engines.node range')
  const version = parseNodeVersion(detected)
  return required.split('||').some((set) => {
    const comparators = set.trim().split(/\s+/u).filter(comparator => comparator !== '')
    return comparators.length > 0 && comparators.every(comparator => satisfiesComparator(version, comparator))
  })
}

/**
 * Render the rejection: the version this process runs on, the range the manifest requires, and how to install a
 * supported Node.js. `install.mjs` prints the same lines.
 * @param requirement - the detected and required versions.
 * @param spanish - whether the reader's language is Spanish.
 * @returns the message, ending in one newline.
 */
export function unsupportedNodeMessage(requirement: NodeRequirement, spanish: boolean): string {
  const { detected, required } = requirement
  const lines = spanish
    ? [
      `traceagent: Node.js ${detected} no es compatible; esta versión necesita ${required}.`,
      'Windows instala Node.js 22.17 por defecto, y con esa versión TraceAgent se detiene sin hacer nada.',
      'Instala Node.js 24 desde https://nodejs.org/en/download (en Windows: winget install OpenJS.NodeJS.LTS) y vuelve a ejecutar el comando.',
    ]
    : [
      `traceagent: Node.js ${detected} is not supported; this release needs ${required}.`,
      'Windows installs Node.js 22.17 by default, and TraceAgent stops there without doing anything.',
      'Install Node.js 24 from https://nodejs.org/en/download (on Windows: winget install OpenJS.NodeJS.LTS) and run the command again.',
    ]
  return `${lines.join('\n')}\n`
}

/**
 * Print the rejection and leave with a nonzero status when the running Node.js is below the manifest's floor.
 * @param requirement - the detected and required versions.
 * @returns nothing, once the version is supported.
 */
export function assertSupportedNodeVersion(requirement: NodeRequirement): void {
  if (isSupportedNodeVersion(requirement.detected, requirement.required)) return
  process.stderr.write(unsupportedNodeMessage(requirement, systemPrefersSpanish()))
  process.exit(1)
}
