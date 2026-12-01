#!/usr/bin/env node
/**
 * TraceAgent installer: prepares a fresh checkout so nothing has to be set up by hand.
 *
 *   node install.mjs [--check] [--skip-deps] [--skip-build] [--skip-tools] [--home <dir>]
 *
 * TraceAgent keeps everything under ~/.ta (override: --home, $TA_HOME or $DSH_HOME).
 * It never touches ~/.dsh, the folder of the older npm-installed `dsh`.
 *
 * It uses only Node's standard library, so it runs before any dependency exists.
 * Steps, in order:
 *   1. check Node and get pnpm;
 *   2. install the workspace dependencies;
 *   3. build the harness;
 *   4. install the optional helper tools into a private folder under the harness
 *      home (`<home>/tools`): markitdown in a Python virtual environment and the
 *      TypeScript language server. Nothing is installed globally;
 *   5. mount the language server in the web profile when it installed.
 *
 * A helper-tool failure is reported as a warning, never as a failed install: the
 * matching agent tool then explains what is missing when it is used.
 * `--check` changes nothing and only reports what is present.
 */

import { spawnSync } from 'node:child_process'
import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs'
import { homedir } from 'node:os'
import { dirname, join, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'

// Windows needs a shell to run pnpm.cmd; Node's warning about that is noise here.
process.noDeprecation = true

const root = dirname(fileURLToPath(import.meta.url))
const isWindows = process.platform === 'win32'
const args = process.argv.slice(2)
const flag = name => args.includes(name)
const option = (name) => {
  const at = args.indexOf(name)
  return at >= 0 ? args[at + 1] : undefined
}
const checkOnly = flag('--check')
// TraceAgent's home is ~/.ta. The older npm-installed `dsh` uses ~/.dsh, which this
// installer never reads or writes.
const envHome = [process.env.TA_HOME, process.env.DSH_HOME].find(value => value !== undefined && value.trim() !== '')
const home = resolve(option('--home') ?? envHome ?? join(homedir(), '.ta'))
const toolsDir = join(home, 'tools')
const warnings = []

const say = message => { console.log(message) }
const step = message => { console.log(`\n== ${message}`) }
const warn = (message) => { warnings.push(message); console.log(`  ! ${message}`) }

/** Quote one argument for the Windows shell when it holds a space. */
const quote = value => (isWindows && /\s/.test(value) ? `"${value}"` : value)

/** Run a command, streaming its output; returns whether it exited 0. */
function run(command, commandArgs, options = {}) {
  const shell = options.shell ?? isWindows
  const result = spawnSync(shell ? quote(command) : command, shell ? commandArgs.map(quote) : commandArgs, { cwd: root, stdio: 'inherit', ...options, shell })
  return result.status === 0
}

/** Run a command and capture its stdout; undefined when it fails or is missing. */
function capture(command, commandArgs, options = {}) {
  const shell = options.shell ?? isWindows
  const result = spawnSync(shell ? quote(command) : command, shell ? commandArgs.map(quote) : commandArgs, { encoding: 'utf8', shell, ...options.cwd === undefined ? {} : { cwd: options.cwd } })
  return result.status === 0 ? result.stdout.trim() : undefined
}

// ── 1. Node and pnpm ─────────────────────────────────────────────────────────

/** A dotted version as three numbers, with absent parts taken as 0. */
function parseVersion(text) {
  const match = /^(\d+)(?:\.(\d+))?(?:\.(\d+))?$/u.exec(text.trim())
  if (match === null) throw new TypeError(`not a Node.js version: ${JSON.stringify(text)}`)
  return [Number(match[1]), Number(match[2] ?? 0), Number(match[3] ?? 0)]
}

/** Compare two parsed versions. */
const compareVersions = (left, right) => left[0] - right[0] || left[1] - right[1] || left[2] - right[2]

/** The first version outside a caret range: the next minor below 1.0.0, the next major above it. */
function caretCeiling([major, minor, patch]) {
  if (major > 0) return [major + 1, 0, 0]
  if (minor > 0) return [0, minor + 1, 0]
  return [0, 0, patch + 1]
}

/** Whether one comparator (`>=22.19.0`, `^22.19.0`, `<24`, …) admits a version. */
function satisfiesComparator(version, comparator) {
  const match = /^(\^|>=|<=|>|<|=)?(.*)$/u.exec(comparator.trim())
  if (match === null) throw new TypeError(`not an engines.node comparator: ${JSON.stringify(comparator)}`)
  const operator = match[1] ?? '='
  const bound = parseVersion(match[2] ?? '')
  if (operator === '>=') return compareVersions(version, bound) >= 0
  if (operator === '>') return compareVersions(version, bound) > 0
  if (operator === '<=') return compareVersions(version, bound) <= 0
  if (operator === '<') return compareVersions(version, bound) < 0
  if (operator === '^') return compareVersions(version, bound) >= 0 && compareVersions(version, caretCeiling(bound)) < 0
  if (operator === '=') return compareVersions(version, bound) === 0
  throw new TypeError(`unhandled engines.node comparator: ${JSON.stringify(operator)}`)
}

/**
 * Whether a Node.js version satisfies an `engines.node` range: a `||`-separated union of whitespace-separated
 * comparator sets. This mirrors `apps/cli/src/node-version.ts`, which cannot be imported here because the
 * installer runs before any dependency or build exists; `apps/cli/tests/node-version.spec.ts` fails when the two
 * checks or their messages drift apart.
 */
function isSupportedNode(detected, required) {
  const version = parseVersion(detected)
  return required
    .split('||')
    .some(comparators => comparators.trim().split(/\s+/u).filter(text => text !== '').every(text => satisfiesComparator(version, text)))
}

/** Whether the person running the installer reads Spanish; mirrors `apps/cli/src/language.ts`. */
function prefersSpanish() {
  const named = [process.env.TRACEAGENT_LANG, process.env.LC_ALL, process.env.LC_MESSAGES, process.env.LANG]
    .find(value => value !== undefined && value !== '')
  return /^es/iu.test(named ?? Intl.DateTimeFormat().resolvedOptions().locale)
}

/** The rejection text; identical to `unsupportedNodeMessage` in `apps/cli/src/node-version.ts`. */
function unsupportedNodeMessage(detected, required) {
  const lines = prefersSpanish()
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
  return lines.join('\n')
}

function checkNode() {
  step('Node')
  const engines = JSON.parse(readFileSync(join(root, 'package.json'), 'utf8')).engines?.node ?? ''
  say(`  Node ${process.versions.node} (needs ${engines})`)
  if (!isSupportedNode(process.versions.node, engines)) {
    console.error(unsupportedNodeMessage(process.versions.node, engines))
    process.exit(1)
  }
}

function ensurePnpm() {
  step('pnpm')
  let version = capture('pnpm', ['--version'])
  if (version === undefined && !checkOnly) {
    say('  pnpm not found; enabling it through corepack')
    if (!run('corepack', ['enable']) || !run('corepack', ['prepare', 'pnpm@latest', '--activate'])) {
      say('  corepack did not work; installing pnpm with npm')
      run('npm', ['install', '--global', 'pnpm'])
    }
    version = capture('pnpm', ['--version'])
  }
  if (version === undefined) {
    console.error('  pnpm is not available. Install it (https://pnpm.io/installation) and run this again.')
    process.exit(1)
  }
  say(`  pnpm ${version}`)
}

// ── 2-3. dependencies and build ──────────────────────────────────────────────

function installDeps() {
  step('Workspace dependencies')
  if (flag('--skip-deps')) return say('  skipped')
  if (checkOnly) return say(existsSync(join(root, 'node_modules')) ? '  node_modules present' : '  node_modules missing')
  if (!run('pnpm', ['install'])) {
    console.error('  pnpm install failed.')
    process.exit(1)
  }
}

function build() {
  step('Build')
  if (flag('--skip-build')) return say('  skipped')
  if (checkOnly) return say(existsSync(join(root, 'apps', 'web', 'dist')) ? '  web build present' : '  not built yet')
  // A download without Git metadata (a zip, or Git not installed) has no commit to
  // stamp into the build; the build accepts one from the environment, so give it a
  // placeholder rather than failing on `git rev-parse`.
  const hasCommit = capture('git', ['rev-parse', 'HEAD'], { cwd: root }) !== undefined
  const env = hasCommit ? process.env : { ...process.env, DSH_CLIENT_COMMIT_HASH: process.env.DSH_CLIENT_COMMIT_HASH ?? '0000000' }
  if (!hasCommit) say('  no Git checkout found; building without a commit stamp')
  if (!run('pnpm', ['run', 'build'], { env })) {
    console.error('  The build failed. Fix the errors above and run this again.')
    process.exit(1)
  }
}

// ── 4. helper tools ──────────────────────────────────────────────────────────

/** First Python 3.10+ on this machine, as a command and its leading arguments. */
function findPython() {
  const candidates = isWindows ? [['py', '-3'], ['python'], ['python3']] : [['python3'], ['python']]
  for (const [command, ...lead] of candidates) {
    // Real executables, so no shell: the one-liner keeps its quotes and spaces.
    const out = capture(command, [...lead, '-c', 'import sys; print(str(sys.version_info[0]) + "." + str(sys.version_info[1]))'], { shell: false })
    if (out === undefined) continue
    const [major, minor] = out.split('.').map(Number)
    if (major === 3 && minor >= 10) return { command, lead, version: out }
  }
  return undefined
}

const venvBin = () => join(toolsDir, 'venv', isWindows ? 'Scripts' : 'bin')
const markitdownPath = () => join(venvBin(), isWindows ? 'markitdown.exe' : 'markitdown')
const lspCli = () => join(toolsDir, 'node', 'node_modules', 'typescript-language-server', 'lib', 'cli.mjs')
// TraceAgent's own TypeScript, the language server's fallback when a workspace has none. It must
// be a release that ships lib/tsserver.js: an unpinned install fetches the native 7.x line, which
// does not, and the server then reports "Could not find a valid TypeScript installation".
const TYPESCRIPT_SPEC = 'typescript@^6.0.3'
const tsserverJs = () => join(toolsDir, 'node', 'node_modules', 'typescript', 'lib', 'tsserver.js')

function installMarkitdown() {
  step('markitdown (read PDF, Office and other documents)')
  if (existsSync(markitdownPath())) return say(`  present: ${markitdownPath()}`)
  if (checkOnly) return say('  not installed')
  const python = findPython()
  if (python === undefined) return warn('Python 3.10+ was not found, so markitdown was not installed. Install Python from https://python.org and run this again.')
  say(`  using Python ${python.version}`)
  mkdirSync(toolsDir, { recursive: true })
  const venv = join(toolsDir, 'venv')
  if (!existsSync(venv) && !run(python.command, [...python.lead, '-m', 'venv', venv], { shell: false })) return warn('Could not create the Python virtual environment for markitdown.')
  const python3 = join(venvBin(), isWindows ? 'python.exe' : 'python')
  if (!run(python3, ['-m', 'pip', 'install', '--upgrade', 'pip'], { shell: false }) || !run(python3, ['-m', 'pip', 'install', 'markitdown[all]'], { shell: false })) {
    return warn('pip could not install markitdown (no network?). The read_document tool will say how to install it.')
  }
  say('  installed')
}

function installLanguageServer() {
  step('TypeScript language server (code navigation)')
  if (existsSync(lspCli()) && existsSync(tsserverJs())) return say(`  present: ${lspCli()}`)
  if (checkOnly) return say(existsSync(lspCli()) ? '  installed, but its TypeScript has no tsserver.js (run the installer to repair it)' : '  not installed')
  const prefix = join(toolsDir, 'node')
  mkdirSync(prefix, { recursive: true })
  if (!existsSync(join(prefix, 'package.json'))) writeFileSync(join(prefix, 'package.json'), '{ "name": "traceagent-tools", "private": true }\n')
  if (!run('npm', ['install', '--prefix', prefix, '--no-audit', '--no-fund', TYPESCRIPT_SPEC, 'typescript-language-server'])) {
    return warn('npm could not install typescript-language-server (no network?). Code navigation stays off.')
  }
  say('  installed')
}

// ── 5. mount the language server ─────────────────────────────────────────────

const BEGIN = '# >>> traceagent-lsp (written by install.mjs; delete this block to unmount)'
const END = '# <<< traceagent-lsp'

function lspBlock() {
  const extensions = { '.ts': 'typescript', '.tsx': 'typescriptreact', '.js': 'javascript', '.jsx': 'javascriptreact', '.mjs': 'javascript', '.cjs': 'javascript' }
  const lines = Object.entries(extensions).map(([ext, lang]) => `              '${ext}': ${lang}`)
  return [
    BEGIN,
    '- insert:',
    '    - id: lsp',
    "      name: '@eddym06/traceagent-lsp'",
    '    - id: lsp-stdio',
    "      name: '@eddym06/traceagent-lsp-stdio'",
    '      config:',
    '        servers:',
    '          typescript:',
    '            command: node',
    `            args: [${JSON.stringify(lspCli())}, '--stdio']`,
    '            initializationOptions:',
    '              tsserver:',
    '                # A workspace with its own TypeScript keeps using it; this one is only the fallback.',
    `                fallbackPath: ${JSON.stringify(tsserverJs())}`,
    '            extensionToLanguage:',
    ...lines,
    END,
    '',
  ].join('\n')
}

function mountLanguageServer() {
  step('Mount the language server in the web profile')
  if (!existsSync(lspCli())) return say('  skipped (language server not installed)')
  const patch = join(home, 'profiles', 'web', 'cordis.patch.yml')
  if (checkOnly) return say(existsSync(patch) && readFileSync(patch, 'utf8').includes(BEGIN) ? '  mounted' : '  not mounted')
  mkdirSync(dirname(patch), { recursive: true })
  let text = existsSync(patch) ? readFileSync(patch, 'utf8') : '[]\n'
  const block = lspBlock()
  const start = text.indexOf(BEGIN)
  const end = text.indexOf(END)
  if (start >= 0 && end > start) {
    text = text.slice(0, start) + block + text.slice(end + END.length).replace(/^\r?\n/, '')
  } else if (/^\[\]\s*$/m.test(text.replaceAll(/^\s*#.*$/gm, ''))) {
    text = text.replace(/^\[\]\s*$/m, block.trimEnd())
  } else {
    text = `${text.trimEnd()}\n\n${block}`
  }
  writeFileSync(patch, text)
  say(`  wrote ${patch}`)
}

// ── run ──────────────────────────────────────────────────────────────────────

say(`TraceAgent installer${checkOnly ? ' (check only)' : ''}`)
say(`  harness home: ${home}`)
checkNode()
ensurePnpm()
installDeps()
build()
if (flag('--skip-tools')) {
  step('Helper tools')
  say('  skipped')
} else {
  installMarkitdown()
  installLanguageServer()
  mountLanguageServer()
}

step('Done')
if (warnings.length > 0) {
  say('Finished with warnings:')
  for (const message of warnings) say(`  - ${message}`)
}
say(checkOnly ? '' : '\nStart the web UI with:  pnpm traceagent web')
