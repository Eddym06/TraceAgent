import { spawnSync } from 'node:child_process'
import { mkdtemp, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, describe, expect, it } from 'vitest'
import { Context } from '@eddym06/cordis'
import { ToolCallId } from '@eddym06/traceagent-llm'
import SystemPrompt from '@eddym06/traceagent-system-prompt'
import ToolRuntime, { defineTool } from '@eddym06/traceagent-tools'
import * as EnvDoctor from '../src/index.ts'
import { bashScript, diagnose, parseReport, probesFor, pwshScript, validateEnvDoctorArgs, versionOf } from '../src/index.ts'
import type { EnvDoctorArgs, EnvDoctorValue, Report } from '../src/index.ts'

const roots: string[] = []
afterEach(async () => {
  for (const root of roots.splice(0)) await rm(root, { recursive: true, force: true })
})

const has = (command: string, args: string[]): boolean => spawnSync(command, args, { encoding: 'utf8' }).status === 0
const HAS_PWSH = has('pwsh', ['-NoProfile', '-Command', 'exit 0'])
const POSIX = process.platform !== 'win32'
const M = 'TAENV-000000000000'

/** The lines a Windows machine with most of the problems prints. */
const WINDOWS = [
  'os|windows|Microsoft Windows NT 10.0.22631.0',
  'shell|pwsh|7.4.1',
  'cwd|C:\\src\\app',
  'policy|Restricted',
  'pathsep|;',
  'path|1|C:\\Program Files\\nodejs\\',
  'path|1|c:\\program files\\nodejs',
  'path|0|C:\\Gone',
  'path|1|"C:\\Program Files\\Quoted"',
  'path|0|',
  `path|1|C:\\${'x'.repeat(1000)}`,
  'where|node|C:\\Program Files\\nodejs\\node.exe',
  'where|node|C:\\Users\\a\\AppData\\Roaming\\nvm\\node.exe',
  'where|node|c:/program files/nodejs/node.exe',
  'version|node|v22.11.0',
  'where|python|C:\\Users\\a\\AppData\\Local\\Microsoft\\WindowsApps\\python.exe',
  'where|git|C:\\Program Files\\Git\\cmd\\git.exe',
  'version|git|git version 2.47.0.windows.1',
  'where|java|C:\\jdk\\bin\\java.exe',
  'version|java|',
  'where|odd|C:\\odd.exe',
  `version|odd|${'no digits here '.repeat(6)}`,
  'where|pwsh|C:\\Program Files\\PowerShell\\7\\pwsh.exe',
  'where|cmd|C:\\Windows\\System32\\cmd.exe',
  'longpaths|0',
  'repo|C:/src/app',
  'git|core.autocrlf|',
  'git|core.longpaths|true',
  'attributes|0',
  'eolcount|6',
  'eol|i/crlf    w/crlf  attr/                 \tsrc/win.ts',
  'eol|i/crlf    w/crlf  attr/text eol=crlf    \tbuild.bat',
  'eol|i/mixed   w/mixed attr/                 \tsrc/mixed.ts',
  'eol|i/lf      w/crlf  attr/text eol=lf      \tsrc/lf.ts',
  'eol|i/lf      w/mixed attr/                 \tsrc/wm.ts',
  'eol|garbage',
  `longest|${'deep/'.repeat(50)}file.ts`,
]

/** A Linux machine with nothing wrong and no repository. */
const LINUX = ['os|linux|Linux 6.8.0 x86_64', 'shell|bash|5.2.21(1)-release', 'cwd|/work', 'path|1|/usr/bin', 'where|git|/usr/bin/git', 'repo|']

function lines(rows: readonly string[], marker = M): string {
  return `noise before\n${rows.map(row => `${marker} ${row}`).join('\r\n')}\n`
}

function report(rows: readonly string[]): Report {
  return parseReport(lines(rows), M) as Report
}

const OPTIONS = { tools: ['node', 'python', 'git', 'java', 'odd', 'cargo'], asked: ['cargo'], eolFiles: 2 }

describe('helpers', () => {
  it('validates the arguments and builds the probes', () => {
    expect(() => { validateEnvDoctorArgs({ tools: ['cargo', 'terraform'], shell: 'pwsh' }) }).not.toThrow()
    expect(() => { validateEnvDoctorArgs({ tools: ['rm -rf'] }) }).toThrow('tools must be')
    expect(() => { validateEnvDoctorArgs({ tools: 'cargo' } as unknown as EnvDoctorArgs) }).toThrow('tools must be')
    expect(() => { validateEnvDoctorArgs({ tools: Array.from({ length: 21 }, (_, index) => `t${String(index)}`) }) }).toThrow('tools must be')
    expect(() => { validateEnvDoctorArgs({ shell: 'cmd' } as unknown as EnvDoctorArgs) }).toThrow('shell must be')
    const probes = probesFor(['go', 'java', 'node', 'bash', 'bad name'])
    expect(probes.slice(0, 4)).toEqual([
      { name: 'go', versionArg: 'version' }, { name: 'java', versionArg: '-version' }, { name: 'node', versionArg: '--version' }, { name: 'bash', versionArg: '--version' },
    ])
    expect(probes.map(probe => probe.name)).toEqual(['go', 'java', 'node', 'bash', 'pwsh', 'powershell', 'cmd', 'sh', 'zsh', 'wsl'])
    expect(versionOf('Python 3.12.1')).toBe('3.12.1')
    expect(versionOf('openjdk version "21.0.1-ea" 2023-10-17')).toBe('21.0.1-ea')
    expect(versionOf('short')).toBe('short')
  })

  it('writes scripts that mark every line and quote nothing from the call', () => {
    const plan = { probes: probesFor(['node']), eolFiles: 3, marker: M }
    const bash = bashScript(plan)
    expect(bash.startsWith('(\n')).toBe(true)
    expect(bash).toContain(`echo "${M} os|$ta_os|`)
    expect(bash).toContain('ta_probe node --version\nta_probe bash\n')
    expect(bash).toContain('head -n 3')
    expect(bash).not.toContain('## ')
    const pwsh = pwshScript(plan)
    expect(pwsh.startsWith('& {\n')).toBe(true)
    expect(pwsh).toContain('foreach ($taProbe in @(\'node|--version\', \'bash|\'')
    expect(pwsh).toContain('Select-Object -First 3')
    expect(pwsh).not.toContain('## ')
  })

  it('reads the script lines and nothing else', () => {
    expect(parseReport('no marker here\n', M)).toBeUndefined()
    const read = report([...WINDOWS, 'bare', 'longpaths|'])
    expect(read.os).toBe('windows')
    expect(read.osText).toBe('Microsoft Windows NT 10.0.22631.0')
    expect(read.shell).toBe('pwsh 7.4.1')
    expect(read.policy).toBe('Restricted')
    expect(read.path).toHaveLength(6)
    expect(read.where.get('node')).toHaveLength(3)
    expect(read.eol.map(file => file.path)).toEqual(['src/win.ts', 'build.bat', 'src/mixed.ts', 'src/lf.ts', 'src/wm.ts'])
    expect(read.longPaths).toBeUndefined()
    expect(report(['os|macos|Darwin 23.1.0 arm64']).os).toBe('macos')
    expect(report(['os|plan9|', 'eolcount|x']).os).toBe('linux')
    expect(report(['eolcount|x']).eolCount).toBe(0)
  })
})

describe('diagnose', () => {
  it('finds what goes wrong on Windows', () => {
    const { problems, text } = diagnose(report(WINDOWS), OPTIONS)
    expect(problems).toHaveLength(9)
    expect(text).toContain('env_doctor: Windows (Microsoft Windows NT 10.0.22631.0), checked through pwsh 7.4.1 in C:\\src\\app; 9 problems.')
    expect(text).toContain('- PowerShell\'s execution policy is Restricted, so script shims such as npm.ps1 and pnpm.ps1 do not run')
    expect(text).toContain('- python is the Microsoft Store alias (C:\\Users\\a\\AppData\\Local\\Microsoft\\WindowsApps\\python.exe)')
    expect(text).toContain('- cargo is not on PATH.')
    expect(text).toContain('- The PATH entry "C:\\Program Files\\Quoted" is wrapped in quotes')
    expect(text).toContain('- PATH has an empty entry')
    expect(text).toContain('- 1 file committed with CRLF line endings: src/win.ts.')
    expect(text).toContain('- 2 files with mixed line endings: src/mixed.ts, src/wm.ts.')
    expect(text).toContain('- 1 file checked out with CRLF though .gitattributes asks for LF')
    expect(text).toContain('past Windows\' 260 limit, and long paths are off in Windows: ')
    expect(text).toContain('- node 22.11.0: C:\\Program Files\\nodejs\\node.exe; 1 other copy later on PATH: C:\\Users\\a\\AppData\\Roaming\\nvm\\node.exe')
    expect(text).toContain('- git 2.47.0: C:\\Program Files\\Git\\cmd\\git.exe\n')
    expect(text).toContain('- java: C:\\jdk\\bin\\java.exe\n')
    expect(text).toContain('- odd no digits here no digits here no digits here no digits here…: C:\\odd.exe')
    expect(text).toContain('Not found: cargo.')
    expect(text).toContain('Shells: pwsh (C:\\Program Files\\PowerShell\\7\\pwsh.exe), cmd (C:\\Windows\\System32\\cmd.exe); not found: bash, powershell, wsl.')
    expect(text).toContain('PATH: 6 entries, ')
    expect(text).toContain('1 missing (C:\\Gone); 1 duplicate (c:\\program files\\nodejs).')
    expect(text).toContain('setx cuts a value at 1024 characters')
    expect(text).toContain('Git (C:/src/app): core.autocrlf=(unset), core.longpaths=true; .gitattributes absent.')
    expect(text).toContain('Line endings: 6 files have a problem; the first 5 are listed.')
    expect(text).toContain('core.autocrlf is not on and there is no .gitattributes')
    expect(text).toContain('Long paths: Windows off (LongPathsEnabled 0), git core.longpaths on.')
    expect(text).toContain('Longest tracked path: 268 characters')
  })

  it('names where long paths are off, and stays quiet when nothing is wrong', () => {
    const base = WINDOWS.filter(row => !/^(?:policy|path|where|version|eol|longpaths|git)\|/.test(row))
    const bothOff = diagnose(report([...base, 'git|core.autocrlf|true']), { tools: [], asked: [], eolFiles: 2 })
    expect(bothOff.text).toContain('long paths are off in Windows and git: ')
    expect(bothOff.text).toContain('Long paths: Windows off (LongPathsEnabled unset), git core.longpaths off.')
    expect(bothOff.text).not.toContain('core.autocrlf is not on')
    const gitOff = diagnose(report([...base, 'longpaths|1', 'policy|RemoteSigned']), { tools: [], asked: [], eolFiles: 2 })
    expect(gitOff.text).toContain('long paths are off in git: ')
    expect(gitOff.text).toContain('Shells: none found on PATH; not found: bash, pwsh, powershell, cmd, wsl.')
    const shortRepo = diagnose(report([...base.filter(row => !row.startsWith('longest|')), 'longpaths|1', 'git|core.longpaths|true']), { tools: [], asked: [], eolFiles: 2 })
    expect(shortRepo.problems).toEqual([])
    expect(shortRepo.text).not.toContain('Longest tracked path')
    const many = report(WINDOWS)
    many.eol = Array.from({ length: 4 }, (_, index) => ({ index: 'crlf', worktree: 'crlf', attributes: '', path: `f${String(index)}.ts` }))
    expect(diagnose(many, OPTIONS).text).toContain('4 files committed with CRLF line endings: f0.ts, f1.ts, and 2 more.')
  })

  it('reports a Linux machine outside a repository', () => {
    const { problems, text } = diagnose(report(LINUX), { tools: ['git', 'node'], asked: [], eolFiles: 2 })
    expect(problems).toEqual([])
    expect(text).toBe([
      'env_doctor: Linux (Linux 6.8.0 x86_64), checked through bash 5.2.21(1)-release in /work; no problems found.',
      '',
      'Tools:',
      '- git: /usr/bin/git',
      'Not found: node.',
      '',
      'Shells: none found on PATH.',
      '',
      'PATH: 1 entry, 8 characters.',
      '',
      'Git: the folder is not in a git repository, or git is not on PATH; line endings and path lengths were not checked.',
    ].join('\n'))
    const repo = diagnose(report([...LINUX.slice(0, -1), 'where|bash|/bin/bash', 'where|bash|/usr/bin/bash', 'repo|/work', 'attributes|1', 'longest|src/a.ts']), { tools: ['bash'], asked: [], eolFiles: 2 })
    expect(repo.text).toContain('- bash: /bin/bash\n')
    expect(repo.text).toContain('.gitattributes present.')
    expect(repo.text).toContain('Longest tracked path: 14 characters (src/a.ts).')
    expect(diagnose(report(['os|linux|', 'shell|bash|5', 'cwd|/w', 'repo|/w']), { tools: [], asked: [], eolFiles: 2 }).text)
      .toContain('env_doctor: Linux, checked through bash 5 in /w; no problems found.\n\nShells:')
  })
})

type Answer = (args: Record<string, unknown>) => unknown

function foreground(stdout: string, extra: Record<string, unknown> = {}): Record<string, unknown> {
  return { kind: 'foreground', exitCode: 0, timedOut: false, stdout: { text: stdout }, stderr: { text: '' }, ...extra }
}

/** Answers with these lines under the marker the call chose. */
function canned(rows: readonly string[]): Answer {
  return args => foreground(lines(rows, /TAENV-[0-9a-f]{12}/.exec(args.command as string)?.[0]))
}

/** Runs the script for real with `program`. */
function realShell(root: string, program: 'bash' | 'pwsh'): Answer {
  return (args) => {
    const argv = program === 'bash' ? ['-c', args.command as string] : ['-NoProfile', '-NonInteractive', '-Command', args.command as string]
    const run = spawnSync(program, argv, { cwd: root, encoding: 'utf8' })
    return foreground(run.stdout, { exitCode: run.status, stderr: { text: run.stderr } })
  }
}

interface Shell {
  ctx: Context
  calls: { name: string; command: string }[]
}

async function setup(answer: Answer, options: { shells?: string[]; config?: EnvDoctor.Config } = {}): Promise<Shell> {
  const ctx = new Context()
  await ctx.plugin(SystemPrompt)
  await ctx.plugin(ToolRuntime)
  const calls: Shell['calls'] = []
  for (const shell of options.shells ?? ['bash']) {
    ctx.tools.register(defineTool({
      name: shell,
      description: 'fake shell',
      parameters: { command: { type: 'string', required: true }, description: { type: 'string', required: true }, timeoutMs: { type: 'number' } },
      output: { schema: { type: 'object', additionalProperties: true }, render: () => [{ type: 'text', text: 'shell' }] },
      async execute(args: Record<string, unknown>) {
        calls.push({ name: shell, command: args.command as string })
        return await Promise.resolve(answer(args)) as never
      },
    }))
  }
  await ctx.plugin(EnvDoctor, options.config ?? {})
  return { ctx, calls }
}

let counter = 0
interface Outcome {
  isError: boolean | undefined
  text: string
  value: EnvDoctorValue
}

async function doctor(shell: Shell, args: EnvDoctorArgs = {}): Promise<Outcome> {
  const result = await shell.ctx.tools.execute({
    callId: ToolCallId(`doctor-${String(++counter)}`), name: 'env_doctor', arguments: args, signal: new AbortController().signal,
  })
  return {
    isError: result.isError,
    text: result.content.map(block => (block.type === 'text' ? block.text : '')).join(''),
    value: (result as unknown as { value: EnvDoctorValue }).value,
  }
}

describe('env_doctor', () => {
  it('adds its prompt section and reports through the shell it picks', async () => {
    const shell = await setup(canned(WINDOWS), { shells: ['bash', 'pwsh'] })
    const section = (await shell.ctx.systemPrompt.assemble()).sections.find(entry => entry.name === 'tool:env_doctor')?.text
    expect(section).toContain('## env_doctor')
    const result = await doctor(shell, { tools: ['cargo'] })
    expect(result.value).toMatchObject({ status: 'problems', os: 'windows', problems: 9 })
    expect(shell.calls.at(-1)?.name).toBe('pwsh')
    expect(shell.calls.at(-1)?.command).toContain('\'cargo|--version\'')
    await doctor(shell, { shell: 'bash' })
    expect(shell.calls.at(-1)?.name).toBe('bash')
    const bashOnly = await setup(canned(LINUX))
    expect((await doctor(bashOnly)).value).toMatchObject({ status: 'ok', os: 'linux', problems: 0 })
    expect(bashOnly.calls[0]?.name).toBe('bash')
    const fixed = await setup(canned(LINUX), { shells: ['bash', 'pwsh'], config: { shell: 'bash' } })
    await doctor(fixed)
    expect(fixed.calls[0]?.name).toBe('bash')
  })

  it('fails with what the shell said when the check cannot run', async () => {
    const failing = await setup(() => { throw new Error('shell is down') })
    expect((await doctor(failing)).text).toContain('env_doctor: the check could not run through bash: ')
    const background = await setup(() => ({ kind: 'background', jobId: 'job-1' }))
    expect((await doctor(background)).text).toContain('moved to the background as job job-1')
    const silent = await setup(() => foreground('', { stderr: { text: 'bash: syntax error\n' } }))
    expect((await doctor(silent)).text).toContain('env_doctor: bash printed nothing the check could read:\nbash: syntax error')
    const empty = await setup(() => foreground(''))
    expect((await doctor(empty)).text).toContain('env_doctor: bash printed nothing the check could read.')
    expect((await doctor(empty, { tools: ['bad name'] })).text).toContain('tools must be')
  })

  it('describes its call', async () => {
    const shell = await setup(canned(LINUX))
    const tool = shell.ctx.tools.get('env_doctor')
    const present = (args: EnvDoctorArgs): unknown => tool?.presentCall?.(args)
    expect(present({})).toMatchObject({ title: 'env_doctor', kind: 'execute' })
    expect(present({ tools: [] })).toMatchObject({ title: 'env_doctor' })
    expect(present({ tools: ['cargo', 'go'] })).toMatchObject({ title: 'env_doctor: also cargo, go' })
  })

  async function crlfRepository(): Promise<string> {
    const root = await mkdtemp(join(tmpdir(), 'ta-env-doctor-'))
    roots.push(root)
    const git = (...args: string[]): void => {
      const run = spawnSync('git', ['-c', 'user.name=Test', '-c', 'user.email=test@example.test', '-c', 'commit.gpgsign=false', '-c', 'core.autocrlf=false', ...args], { cwd: root })
      if (run.status !== 0) throw new Error(`git ${args.join(' ')} failed`)
    }
    git('init', '-q')
    await writeFile(join(root, 'win.txt'), 'one\r\ntwo\r\n')
    await writeFile(join(root, 'unix.txt'), 'one\ntwo\n')
    git('add', '-A')
    git('commit', '-q', '-m', 'start')
    return root
  }

  // A real check starts every probed program once; on a busy Windows coverage runner that has taken over a minute.
  const REAL_MACHINE_MS = 240_000

  it.skipIf(!POSIX)('checks a real machine through bash', async () => {
    const root = await crlfRepository()
    const shell = await setup(realShell(root, 'bash'))
    const result = await doctor(shell, { tools: ['git', 'no-such-tool-xyz'] })
    expect(result.text).toContain('- git ')
    expect(result.text).toContain('- no-such-tool-xyz is not on PATH.')
    expect(result.text).toContain('- 1 file committed with CRLF line endings: win.txt.')
    expect(result.text).toContain('Longest tracked path: ')
    expect(result.value.status).toBe('problems')
  }, REAL_MACHINE_MS)

  it.skipIf(!HAS_PWSH)('checks a real machine through pwsh', async () => {
    const root = await crlfRepository()
    const shell = await setup(realShell(root, 'pwsh'), { shells: ['pwsh'] })
    const result = await doctor(shell, { tools: ['git', 'no-such-tool-xyz'] })
    expect(result.text, result.text).toContain('- git ')
    expect(result.text).toContain('- no-such-tool-xyz is not on PATH.')
    expect(result.text).toContain('- 1 file committed with CRLF line endings: win.txt.')
    expect(result.text).toContain('checked through pwsh ')
  }, REAL_MACHINE_MS)
})
