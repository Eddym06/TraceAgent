/**
 * Reads what the `env_doctor` script printed and turns it into problems and a short report.
 * @module @eddym06/traceagent-tool-env-doctor/report
 */

/** The operating systems the script tells apart. */
export type OsKind = 'windows' | 'macos' | 'linux'

/** One file `git ls-files --eol` reported. */
export interface EolFile {
  readonly index: string
  readonly worktree: string
  readonly attributes: string
  readonly path: string
}

/** What the script printed, line by line. */
export interface Report {
  os: OsKind
  osText: string
  shell: string
  cwd: string
  policy: string | undefined
  pathSeparator: string
  path: { readonly entry: string; readonly exists: boolean }[]
  where: Map<string, string[]>
  version: Map<string, string>
  longPaths: number | undefined
  /** The repository's top folder, `''` outside a repository. */
  repo: string
  git: Map<string, string>
  attributes: boolean
  eolCount: number
  eol: EolFile[]
  longest: string
}

/**
 * Read the script's lines.
 * @param stdout - what the script printed.
 * @param marker - the word that starts each of its lines.
 * @returns the report, or `undefined` when no line of the script is there.
 */
export function parseReport(stdout: string, marker: string): Report | undefined {
  const report: Report = {
    os: 'linux', osText: '', shell: '', cwd: '', policy: undefined, pathSeparator: ':', path: [], where: new Map(), version: new Map(),
    longPaths: undefined, repo: '', git: new Map(), attributes: false, eolCount: 0, eol: [], longest: '',
  }
  let seen = false
  for (const raw of stdout.replaceAll('\r\n', '\n').split('\n')) {
    if (!raw.startsWith(`${marker} `)) continue
    seen = true
    const line = raw.slice(marker.length + 1)
    const bar = line.indexOf('|')
    const kind = bar === -1 ? line : line.slice(0, bar)
    const rest = bar === -1 ? '' : line.slice(bar + 1)
    const [first = '', ...others] = rest.split('|')
    const second = others.join('|')
    if (kind === 'os') {
      report.os = first === 'windows' || first === 'macos' ? first : 'linux'
      report.osText = second.trim()
    } else if (kind === 'shell') report.shell = `${first} ${second.trim()}`.trim()
    else if (kind === 'cwd') report.cwd = rest
    else if (kind === 'policy') report.policy = rest.trim()
    else if (kind === 'pathsep') report.pathSeparator = rest
    else if (kind === 'path') report.path.push({ exists: first === '1', entry: second })
    else if (kind === 'where') report.where.set(first, [...report.where.get(first) ?? [], second])
    else if (kind === 'version') report.version.set(first, second.trim())
    else if (kind === 'longpaths') report.longPaths = rest.trim() === '' ? undefined : Number(rest.trim())
    else if (kind === 'repo') report.repo = rest
    else if (kind === 'git') report.git.set(first, second.trim())
    else if (kind === 'attributes') report.attributes = rest === '1'
    else if (kind === 'eolcount') report.eolCount = Number(rest) || 0
    else if (kind === 'eol') {
      const match = /^i\/(\S+)\s+w\/(\S*)\s+attr\/(.*?)\t(.*)$/.exec(rest)
      if (match !== null) {
        const [, index = '', worktree = '', attributes = '', path = ''] = match
        report.eol.push({ index, worktree, attributes: attributes.trim(), path })
      }
    } else if (kind === 'longest') report.longest = rest
  }
  return seen ? report : undefined
}

/**
 * The version number in a program's first line of `--version` output, or the line itself when it has none.
 * @param text - the line.
 * @returns the version to show.
 */
export function versionOf(text: string): string {
  const match = /\d+(?:\.\d+)+(?:[-+][\w.]+)?/.exec(text)
  if (match !== null) return match[0]
  return text.length > 60 ? `${text.slice(0, 59)}…` : text
}

/** The shells looked for, besides the one the check runs in. */
export const SHELLS = ['bash', 'pwsh', 'powershell', 'cmd', 'sh', 'zsh', 'wsl']

/** Shells named as missing on Windows; elsewhere only the shells found are named. */
const WINDOWS_SHELLS = new Set(['bash', 'pwsh', 'powershell', 'cmd', 'wsl'])

/** The checks' results. */
export interface Diagnosis {
  readonly problems: string[]
  readonly text: string
}

function count(value: number, noun: string, plural = `${noun}s`): string {
  return `${String(value)} ${value === 1 ? noun : plural}`
}

function sameDir(os: OsKind, path: string): string {
  const dir = path.replace(/[\\/][^\\/]*$/, '')
  // /bin and /usr/bin are one folder on most Linux systems, so a program in both is one copy.
  return os === 'windows' ? dir.replaceAll('/', '\\').replace(/\\$/, '').toLowerCase() : dir.replace(/^\/usr(?=\/)/, '')
}

function list(items: readonly string[], most: number): string {
  return items.length > most ? `${items.slice(0, most).join(', ')}, and ${String(items.length - most)} more` : items.join(', ')
}

const OS_NAMES: Record<OsKind, string> = { windows: 'Windows', macos: 'macOS', linux: 'Linux' }

/** What `diagnose` needs besides the report. */
export interface DiagnoseOptions {
  /** The programs looked for, in order. */
  readonly tools: readonly string[]
  /** Programs the call asked for by name, a problem when missing. */
  readonly asked: readonly string[]
  /** Most files listed for each line ending problem. */
  readonly eolFiles: number
}

function toolLines(report: Report, options: DiagnoseOptions, problems: string[]): string[] {
  const found: string[] = []
  const missing: string[] = []
  for (const tool of options.tools) {
    const where = report.where.get(tool) ?? []
    if (where.length === 0) {
      missing.push(tool)
      if (options.asked.includes(tool)) problems.push(`${tool} is not on PATH.`)
      continue
    }
    const first = where[0] as string
    if (report.os === 'windows' && /\\WindowsApps\\/i.test(first) && /^python3?$/.test(tool)) {
      problems.push(`${tool} is the Microsoft Store alias (${first}), not an installed Python: install Python, `
        + 'or turn the alias off in Windows Settings under App execution aliases.')
    }
    const version = report.version.get(tool)
    const copies = [...new Map(where.map(path => [sameDir(report.os, path), path])).values()]
    const others = copies.length > 1 ? `; ${count(copies.length - 1, 'other copy', 'other copies')} later on PATH: ${list(copies.slice(1), 3)}` : ''
    found.push(`- ${tool}${version === undefined || version === '' ? '' : ` ${versionOf(version)}`}: ${first}${others}`)
  }
  const lines = found.length > 0 ? ['', 'Tools:', ...found] : []
  if (missing.length > 0) lines.push(`Not found: ${missing.join(', ')}.`)
  return lines
}

function shellLine(report: Report): string {
  const shells = SHELLS.filter(shell => (report.where.get(shell) ?? []).length > 0 || (report.os === 'windows' && WINDOWS_SHELLS.has(shell)))
  const found = shells.filter(shell => (report.where.get(shell) ?? []).length > 0).map(shell => `${shell} (${(report.where.get(shell) as string[])[0] as string})`)
  const missing = shells.filter(shell => (report.where.get(shell) ?? []).length === 0)
  return `Shells: ${found.length > 0 ? found.join(', ') : 'none found on PATH'}${missing.length > 0 ? `; not found: ${missing.join(', ')}` : ''}.`
}

function pathLines(report: Report, problems: string[]): string[] {
  const windows = report.os === 'windows'
  const entries = report.path.map(item => item.entry)
  const length = entries.join(report.pathSeparator).length
  const missing = report.path.filter(item => item.entry !== '' && !item.exists).map(item => item.entry)
  const seen = new Set<string>()
  const duplicates: string[] = []
  for (const entry of entries.filter(item => item !== '')) {
    const key = windows ? entry.replace(/[\\/]+$/, '').toLowerCase() : entry.replace(/\/+$/, '')
    if (seen.has(key)) duplicates.push(entry)
    seen.add(key)
  }
  const quoted = entries.filter(entry => entry.startsWith('"'))
  for (const entry of quoted) problems.push(`The PATH entry ${entry} is wrapped in quotes; some programs then cannot find what is in it.`)
  if (entries.some(entry => entry === '') && entries.length > 1) problems.push('PATH has an empty entry, which some shells read as the current folder.')
  const facts = [`${count(entries.length, 'entry', 'entries')}, ${String(length)} characters`]
  if (missing.length > 0) facts.push(`${String(missing.length)} missing (${list(missing, 4)})`)
  if (duplicates.length > 0) facts.push(`${count(duplicates.length, 'duplicate')} (${list(duplicates, 4)})`)
  const lines = ['', `PATH: ${facts.join('; ')}.`]
  if (windows && length > 1024) lines.push('setx cuts a value at 1024 characters, so change PATH in the System Properties dialog rather than with setx.')
  return lines
}

function gitLines(report: Report, options: DiagnoseOptions, problems: string[]): string[] {
  if (report.repo === '') return ['', 'Git: the folder is not in a git repository, or git is not on PATH; line endings and path lengths were not checked.']
  const settings = [...report.git].map(([key, value]) => `${key}=${value === '' ? '(unset)' : value}`)
  const lines = ['', `Git (${report.repo}): ${settings.join(', ')}; .gitattributes ${report.attributes ? 'present' : 'absent'}.`]
  const show = (files: readonly EolFile[]): string => list(files.map(file => file.path), options.eolFiles)
  const committed = report.eol.filter(file => file.index === 'crlf' && !/eol=crlf/.test(file.attributes))
  const mixed = report.eol.filter(file => file.index === 'mixed' || file.worktree === 'mixed')
  const checkedOut = report.eol.filter(file => file.index === 'lf' && file.worktree === 'crlf' && /eol=lf/.test(file.attributes))
  if (committed.length > 0) problems.push(`${count(committed.length, 'file')} committed with CRLF line endings: ${show(committed)}.`)
  if (mixed.length > 0) problems.push(`${count(mixed.length, 'file')} with mixed line endings: ${show(mixed)}.`)
  if (checkedOut.length > 0) {
    problems.push(`${count(checkedOut.length, 'file')} checked out with CRLF though .gitattributes asks for LF `
      + `(checked out before the rule, or saved by an editor that writes CRLF): ${show(checkedOut)}.`)
  }
  if (report.eolCount > report.eol.length) lines.push(`Line endings: ${String(report.eolCount)} files have a problem; the first ${String(report.eol.length)} are listed.`)
  const autocrlf = report.git.get('core.autocrlf') ?? ''
  if (report.os === 'windows' && !report.attributes && (autocrlf === '' || autocrlf === 'false')) {
    lines.push('core.autocrlf is not on and there is no .gitattributes, so each file keeps whatever line endings the last editor wrote.')
  }
  return lines
}

function longPathLines(report: Report, problems: string[]): string[] {
  const root = report.repo === '' ? report.cwd : report.repo
  const total = report.longest === '' ? 0 : root.length + 1 + report.longest.length
  if (report.os !== 'windows') return total > 0 ? ['', `Longest tracked path: ${String(total)} characters (${report.longest}).`] : []
  const registry = report.longPaths === 1 ? 'on' : 'off'
  const git = (report.git.get('core.longpaths') ?? '') === 'true' ? 'on' : 'off'
  const lines = ['', `Long paths: Windows ${registry} (LongPathsEnabled ${report.longPaths === undefined ? 'unset' : String(report.longPaths)}), git core.longpaths ${git}.`]
  if (total > 0) lines.push(`Longest tracked path: ${String(total)} characters (${report.longest}).`)
  if (total >= 260 && (registry === 'off' || git === 'off')) {
    problems.push(`The longest tracked path is ${String(total)} characters, past Windows' 260 limit, and long paths are off in `
      + `${registry === 'off' && git === 'off' ? 'Windows and git' : registry === 'off' ? 'Windows' : 'git'}: `
      + 'tools can fail to read or check out such files. Ask the user to turn long paths on, or work from a shorter folder.')
  }
  return lines
}

/**
 * Turn a report into problems and the text the model reads.
 * @param report - what the script printed.
 * @param options - the programs looked for and the list limits.
 * @returns the problems and the text.
 */
export function diagnose(report: Report, options: DiagnoseOptions): Diagnosis {
  const problems: string[] = []
  const policy = report.policy ?? ''
  if (report.os === 'windows' && /^(?:Restricted|AllSigned)$/i.test(policy)) {
    problems.push(`PowerShell's execution policy is ${policy}, so script shims such as npm.ps1 and pnpm.ps1 do not run in PowerShell: `
      + 'call npm.cmd or pnpm.cmd, or ask the user to run Set-ExecutionPolicy -Scope CurrentUser RemoteSigned.')
  }
  const body = [
    ...toolLines(report, options, problems),
    '',
    shellLine(report),
    ...pathLines(report, problems),
    ...gitLines(report, options, problems),
    ...longPathLines(report, problems),
  ]
  const where = `${OS_NAMES[report.os]}${report.osText === '' ? '' : ` (${report.osText})`}, checked through ${report.shell} in ${report.cwd}`
  const header = `env_doctor: ${where}; ${problems.length === 0 ? 'no problems found' : count(problems.length, 'problem')}.`
  const head = problems.length === 0 ? [header] : [header, '', 'Problems:', ...problems.map(problem => `- ${problem}`)]
  return { problems, text: [...head, ...body].join('\n') }
}
