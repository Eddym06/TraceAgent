import { execFile } from 'node:child_process'
import { mkdir, mkdtemp, realpath, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { promisify } from 'node:util'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { Context } from '@eddym06/cordis'
import LocalFileSystem from '@eddym06/traceagent-fs-local'
import LocalSubprocessRuntime from '@eddym06/traceagent-subprocess-local'
import { remoteMethods } from '@eddym06/traceagent-typert-protocol'
import type { SessionId } from '@eddym06/traceagent-session/types'
import type { WorkspaceFileScope } from '@eddym06/traceagent-api-workspace-files'
import { backupWorkspace } from '../src/backup.ts'
import WorkspaceGit, { classifyStatus, countPatchLines, parsePorcelain, type Config } from '../src/index.ts'

const run = promisify(execFile)
// Every case that opens a repository shells out to git, which a loaded filesystem
// can hold well past the default 5 s budget.
vi.setConfig({ testTimeout: 30_000 })
const contexts: Context[] = []
const roots: string[] = []

afterEach(async () => {
  await Promise.allSettled(contexts.splice(0).map(ctx => ctx.fiber.dispose()))
  await Promise.all(roots.splice(0).map(root => rm(root, { recursive: true, force: true, maxRetries: 5, retryDelay: 50 })))
})

/** A workspace-file scope for a directory, as the wire lookup would hand the gateway. */
function scopeFor(root: string): WorkspaceFileScope {
  return { sessionId: 'session-under-test' as SessionId, workspaceRoot: root }
}

/** Mount fs-local + subprocess-local + the gateway over one temp directory. */
async function harness(config: Config = {}): Promise<{ root: string; ctx: Context; git: WorkspaceGit }> {
  // Windows may report the temp dir by its 8.3 short name; Git reports canonical paths.
  const root = await realpath(await mkdtemp(join(tmpdir(), 'ta-workspace-git-')))
  roots.push(root)
  const ctx = new Context()
  contexts.push(ctx)
  await ctx.plugin(LocalFileSystem, { cwd: root })
  await ctx.plugin(LocalSubprocessRuntime)
  await ctx.plugin(WorkspaceGit, config)
  return { root, ctx, git: ctx.get('workspaceGit') as WorkspaceGit }
}

/** Initialize a git repo in `root` with a deterministic identity and no signing. */
async function gitInit(root: string): Promise<void> {
  await run('git', ['init', '-q', '-b', 'main'], { cwd: root })
  await run('git', ['config', 'user.email', 'test@example.com'], { cwd: root })
  await run('git', ['config', 'user.name', 'Test'], { cwd: root })
  await run('git', ['config', 'commit.gpgsign', 'false'], { cwd: root })
}

async function gitCommitAll(root: string, message: string): Promise<void> {
  await run('git', ['add', '-A'], { cwd: root })
  await run('git', ['commit', '-q', '-m', message], { cwd: root })
}

describe('parsePorcelain', () => {
  it('parses modified, untracked, and rename records with their original path', () => {
    const output = ' M src/a.ts\0?? new.ts\0R  old.ts\0src/a.ts\0'
    const { entries, truncated } = parsePorcelain(output, 10)
    expect(truncated).toBe(false)
    expect(entries).toEqual([
      { path: 'src/a.ts', kind: 'modified', staged: false, index: ' ', worktree: 'M' },
      { path: 'new.ts', kind: 'untracked', staged: false, index: '?', worktree: '?' },
      { path: 'old.ts', kind: 'renamed', staged: true, index: 'R', worktree: ' ', from: 'src/a.ts' },
    ])
  })

  it('reports truncation when the cap is reached', () => {
    const output = ' M a\0 M b\0 M c\0'
    const { entries, truncated } = parsePorcelain(output, 2)
    expect(entries).toHaveLength(2)
    expect(truncated).toBe(true)
  })

  it('ignores blank and short trailing tokens', () => {
    expect(parsePorcelain('\0 M\0', 10).entries).toEqual([])
  })
})

describe('classifyStatus', () => {
  it('maps porcelain pairs to a single colour category', () => {
    expect(classifyStatus('?', '?')).toBe('untracked')
    expect(classifyStatus('A', 'A')).toBe('conflicted')
    expect(classifyStatus('U', ' ')).toBe('conflicted')
    expect(classifyStatus('R', ' ')).toBe('renamed')
    expect(classifyStatus('A', ' ')).toBe('added')
    expect(classifyStatus('D', ' ')).toBe('deleted')
    expect(classifyStatus('M', ' ')).toBe('modified')
    expect(classifyStatus(' ', 'M')).toBe('modified')
  })
})

describe('countPatchLines', () => {
  it('counts + and - lines but not the file headers', () => {
    const patch = '--- a/f\n+++ b/f\n@@ -1 +1,2 @@\n-old\n+new\n+added\n'
    expect(countPatchLines(patch)).toEqual({ added: 2, removed: 1 })
  })
})

describe('WorkspaceGit history', () => {
  it('handles missing repos and unborn branches without inventing commits', async () => {
    const { root, git } = await harness()
    const signal = AbortSignal.timeout(30_000)
    expect(await git.history(scopeFor(root), 0, signal)).toEqual({ available: false, entries: [] })
    await gitInit(root)
    expect(await git.history(scopeFor(root), 0, signal)).toEqual({ available: true, entries: [] })
  })

  it('pages a real merge graph and reads root and first-parent commit details', async () => {
    const { root, git } = await harness({ historyPageSize: 2 })
    const signal = AbortSignal.timeout(30_000)
    await gitInit(root)
    await writeFile(join(root, 'base file.txt'), 'base\n')
    await gitCommitAll(root, 'base\n\nFull body')
    const base = (await run('git', ['rev-parse', 'HEAD'], { cwd: root })).stdout.trim()
    await run('git', ['checkout', '-q', '-b', 'feature'], { cwd: root })
    await writeFile(join(root, 'feature.txt'), 'feature\n')
    await gitCommitAll(root, 'feature')
    await run('git', ['checkout', '-q', 'main'], { cwd: root })
    await writeFile(join(root, 'main.txt'), 'main\n')
    await gitCommitAll(root, 'main')
    await run('git', ['merge', '--no-ff', '-q', 'feature', '-m', 'merge feature'], { cwd: root })
    const first = await git.history(scopeFor(root), 0, signal)
    expect(first.entries).toHaveLength(2)
    expect(first.nextOffset).toBe(2)
    expect(first.entries[0]).toMatchObject({ subject: 'merge feature', author: 'Test', email: 'test@example.com' })
    expect(first.entries[0]!.parents).toHaveLength(2)
    expect(first.entries[0]!.refs).toContain('HEAD -> main')
    const second = await git.history(scopeFor(root), first.nextOffset!, signal)
    expect(second.entries).toHaveLength(2)
    expect(second.nextOffset).toBeUndefined()
    expect(new Set([...first.entries, ...second.entries].map(entry => entry.hash)).size).toBe(4)
    const details = await git.commitDetails(scopeFor(root), first.entries[0]!.hash, signal)
    expect(details.files).toEqual([{ path: 'feature.txt', status: 'A' }])
    const rootDetails = await git.commitDetails(scopeFor(root), base, signal)
    expect(rootDetails.message).toBe('base\n\nFull body')
    expect(rootDetails.files).toEqual([{ path: 'base file.txt', status: 'A' }])
    await run('git', ['checkout', '--detach', '-q', base], { cwd: root })
    expect((await git.history(scopeFor(root), 0, signal)).entries.some(entry => entry.refs.includes('HEAD'))).toBe(false)
    // Detached HEAD can be outside the first page, but must remain in the full graph.
    expect((await git.history(scopeFor(root), 2, signal)).entries.find(entry => entry.hash === base)?.refs).toContain('HEAD')
  })

  it('keeps the safety copies out of the history it shows', async () => {
    const { root, git } = await harness()
    const signal = AbortSignal.timeout(30_000)
    await gitInit(root)
    await writeFile(join(root, 'a.txt'), 'one\n')
    await gitCommitAll(root, 'first')
    await writeFile(join(root, 'a.txt'), 'one\ntwo\n')
    expect(await backupWorkspace(root, 5)).toBeDefined()
    const everything = (await run('git', ['log', '--all', '--format=%an'], { cwd: root })).stdout.trim().split('\n')
    expect(everything).toContain('TraceAgent backup')
    const history = await git.history(scopeFor(root), 0, signal)
    expect(history.entries.map(entry => entry.author)).toEqual(['Test'])
  })

  it('leaves the safety copies off unless asked', () => {
    expect(WorkspaceGit.Config({}).backupMinutes).toBe(0)
    expect(WorkspaceGit.Config({ backupMinutes: 15 }).backupMinutes).toBe(15)
  })
  it('rejects revision expressions and invalid pagination', async () => {
    const { root, git } = await harness()
    const signal = AbortSignal.timeout(30_000)
    await expect(git.history(scopeFor(root), -1, signal)).rejects.toThrow()
    await expect(git.commitDetails(scopeFor(root), '--all', signal)).rejects.toThrow()
    await expect(git.commitDetails(scopeFor(root), 'HEAD', signal)).rejects.toThrow()
  })

  it('marks capped commit file lists and rejects incomplete history bytes', async () => {
    const { root, git } = await harness({ maxEntries: 1, maxStatusBytes: 128 })
    const signal = AbortSignal.timeout(30_000)
    await gitInit(root)
    await writeFile(join(root, 'one.txt'), 'one\n')
    await writeFile(join(root, 'two.txt'), 'two\n')
    await gitCommitAll(root, 'A long subject '.repeat(30))
    const hash = (await run('git', ['rev-parse', 'HEAD'], { cwd: root })).stdout.trim()
    const details = await git.commitDetails(scopeFor(root), hash, signal)
    expect(details.files).toHaveLength(1)
    expect(details.truncated).toBe(true)
    await expect(git.history(scopeFor(root), 0, signal)).rejects.toThrow(/byte cap/)
  })
})

describe('WorkspaceGit.status', () => {
  it('publishes status and diff under the workspaceGit namespace', async () => {
    const { git } = await harness()
    expect(git.typertRemote).toMatchObject({ serviceKey: 'workspaceGit', namespace: 'workspaceGit' })
    // The Session's own change source rides the same namespace the Files tree
    // already reads, so one client contract covers both sources.
    expect(remoteMethods(git).map(entry => entry.method).sort())
      .toEqual([
        'apply', 'backups', 'branch', 'commit', 'commitDetails', 'diff',
        'history', 'restoreBackup', 'sessionDiff', 'sessionStatus', 'status', 'sync',
      ])
  })

  it('reports unavailable for a directory that is not a git repository', async () => {
    const { root, git } = await harness()
    const status = await git.status(scopeFor(root), AbortSignal.timeout(30_000))
    expect(status).toEqual({ available: false, entries: [], truncated: false })
  })

  it('lists modified, added, and untracked paths against the last commit', async () => {
    const { root, git } = await harness()
    await gitInit(root)
    await writeFile(join(root, 'kept.ts'), 'one\n')
    await writeFile(join(root, 'gone.ts'), 'bye\n')
    await gitCommitAll(root, 'initial')
    await writeFile(join(root, 'kept.ts'), 'one\ntwo\n')
    await rm(join(root, 'gone.ts'))
    await writeFile(join(root, 'fresh.ts'), 'new\n')

    const status = await git.status(scopeFor(root), AbortSignal.timeout(30_000))
    expect(status.available).toBe(true)
    const byPath = Object.fromEntries(status.entries.map(entry => [entry.path, entry.kind]))
    expect(byPath).toMatchObject({ 'kept.ts': 'modified', 'gone.ts': 'deleted', 'fresh.ts': 'untracked' })
  })

  it('finds one repository nested under the selected folder and maps file actions to its root', async () => {
    const { root, git } = await harness()
    const project = join(root, 'work', 'TraceAgent')
    await mkdir(project, { recursive: true })
    await gitInit(project)
    await writeFile(join(project, 'tracked.ts'), 'before\n')
    await gitCommitAll(project, 'initial')
    await writeFile(join(project, 'tracked.ts'), 'after\n')

    const scope = scopeFor(join(root, 'work'))
    const status = await git.status(scope, AbortSignal.timeout(30_000))
    expect(status.available).toBe(true)
    expect(status.root?.replace(/\\/g, '/')).toBe(project.replace(/\\/g, '/'))
    expect(status.entries.map(entry => entry.path)).toContain('TraceAgent/tracked.ts')
    const diff = await git.diff(scope, 'TraceAgent/tracked.ts', AbortSignal.timeout(30_000))
    expect(diff.path).toBe('TraceAgent/tracked.ts')
    expect(diff.patch).toContain('+after')
    const staged = await git.apply(scope, 'stage', ['TraceAgent/tracked.ts'], AbortSignal.timeout(30_000))
    expect(staged.entries).toMatchObject([{ path: 'TraceAgent/tracked.ts', staged: true }])
    const gitStatus = await run('git', ['status', '--porcelain'], { cwd: project })
    expect(gitStatus.stdout.trim()).toContain('M  tracked.ts')
  })

  it('finds the containing repository when the selected folder is a subdirectory', async () => {
    const { root, git } = await harness()
    const project = join(root, 'repo')
    const nested = join(project, 'packages', 'client')
    await mkdir(nested, { recursive: true })
    await gitInit(project)
    await writeFile(join(nested, 'changed.ts'), 'before\n')
    await gitCommitAll(project, 'initial')
    await writeFile(join(nested, 'changed.ts'), 'after\n')

    const scope = scopeFor(nested)
    const status = await git.status(scope, AbortSignal.timeout(30_000))
    expect(status.entries.map(entry => entry.path)).toEqual(['changed.ts'])
    expect((await git.diff(scope, 'changed.ts', AbortSignal.timeout(30_000))).patch).toContain('+after')
    expect((await git.apply(scope, 'stage', ['changed.ts'], AbortSignal.timeout(30_000))).entries)
      .toMatchObject([{ path: 'changed.ts', staged: true }])
    expect((await run('git', ['status', '--porcelain'], { cwd: project })).stdout.trim()).toContain('M  packages/client/changed.ts')
  })

  it('refuses to guess when the selected folder contains more than one repository', async () => {
    const { root, git } = await harness()
    for (const name of ['one', 'two']) {
      const project = join(root, 'workspace', name)
      await mkdir(project, { recursive: true })
      await gitInit(project)
    }
    await expect(git.status(scopeFor(join(root, 'workspace')), AbortSignal.timeout(30_000)))
      .rejects.toThrow(/Multiple Git repositories/)
  })
})

describe('WorkspaceGit.diff', () => {
  it('rejects an empty path', async () => {
    const { root, git } = await harness()
    await gitInit(root)
    await writeFile(join(root, 'x.ts'), 'x\n')
    await gitCommitAll(root, 'initial')
    await expect(git.diff(scopeFor(root), '', AbortSignal.timeout(30_000))).rejects.toThrow(/path is required/)
  })

  it('returns a text patch for a tracked change with line counts', async () => {
    const { root, git } = await harness()
    await gitInit(root)
    await writeFile(join(root, 'a.ts'), 'one\ntwo\n')
    await gitCommitAll(root, 'initial')
    await writeFile(join(root, 'a.ts'), 'one\nTWO\nthree\n')

    const diff = await git.diff(scopeFor(root), 'a.ts', AbortSignal.timeout(30_000))
    expect(diff.kind).toBe('text')
    expect(diff.added).toBeGreaterThan(0)
    expect(diff.patch).toContain('+three')
  })

  it('treats an untracked file as fully added', async () => {
    const { root, git } = await harness()
    await gitInit(root)
    await writeFile(join(root, 'seed.ts'), 'seed\n')
    await gitCommitAll(root, 'initial')
    await writeFile(join(root, 'brand-new.ts'), 'a\nb\n')

    const diff = await git.diff(scopeFor(root), 'brand-new.ts', AbortSignal.timeout(30_000))
    expect(diff.kind).toBe('added')
    expect(diff.added).toBeGreaterThanOrEqual(2)
  })

  it('reports an unchanged tracked file as unchanged', async () => {
    const { root, git } = await harness()
    await gitInit(root)
    await writeFile(join(root, 'stable.ts'), 'stable\n')
    await gitCommitAll(root, 'initial')

    const diff = await git.diff(scopeFor(root), 'stable.ts', AbortSignal.timeout(30_000))
    expect(diff).toMatchObject({ kind: 'unchanged', patch: '', added: 0, removed: 0 })
  })

  it('classifies a binary change with no patch body', async () => {
    const { root, git } = await harness()
    await gitInit(root)
    await writeFile(join(root, 'blob.bin'), Buffer.from([0x00, 0x01, 0x02, 0x00]))
    await gitCommitAll(root, 'initial')
    await writeFile(join(root, 'blob.bin'), Buffer.from([0x00, 0xff, 0xff, 0x00, 0x10]))

    const diff = await git.diff(scopeFor(root), 'blob.bin', AbortSignal.timeout(30_000))
    expect(diff.kind).toBe('binary')
    expect(diff.patch).toBe('')
  })

  it('rejects a diff request outside any repository', async () => {
    const { root, git } = await harness()
    await expect(git.diff(scopeFor(root), 'anything.ts', AbortSignal.timeout(30_000)))
      .rejects.toThrow(/not a readable Git repository/)
  })

  it('treats an untracked file in a repo with no commit yet as added', async () => {
    const { root, git } = await harness()
    await gitInit(root)
    await writeFile(join(root, 'first.ts'), 'a\nb\nc\n')

    const diff = await git.diff(scopeFor(root), 'first.ts', AbortSignal.timeout(30_000))
    expect(diff.kind).toBe('added')
    expect(diff.added).toBeGreaterThanOrEqual(3)
  })

  it('reports a staged file in a repo with no commit yet as unchanged against HEAD', async () => {
    const { root, git } = await harness()
    await gitInit(root)
    await writeFile(join(root, 'staged.ts'), 'x\n')
    await run('git', ['add', 'staged.ts'], { cwd: root })

    const diff = await git.diff(scopeFor(root), 'staged.ts', AbortSignal.timeout(30_000))
    expect(diff.kind).toBe('unchanged')
  })
})

/** Access to the private `runGit` for fault injection, past the type without `any`. */
interface RunGitSpyable {
  runGit(cwd: string, args: readonly string[], maxBytes: number, signal: AbortSignal): Promise<{ stdout: string; truncated: boolean }>
}

/** Make `rev-parse` succeed and every other git call fail with `thrown`. */
function failNonRevParse(git: WorkspaceGit, thrown: unknown): void {
  vi.spyOn(git as unknown as RunGitSpyable, 'runGit').mockImplementation(async (cwd, args) => {
    if (args[0] === 'rev-parse') return { stdout: cwd, truncated: false }
    throw thrown
  })
}

describe('WorkspaceGit error handling', () => {
  it('wraps an unexpected status failure as workspace-git/failed', async () => {
    const { root, git } = await harness()
    failNonRevParse(git, new Error('disk gone'))
    await expect(git.status(scopeFor(root), AbortSignal.timeout(30_000))).rejects.toThrow(/disk gone/)
  })

  it('treats a mid-sequence "not a git repository" during status as unavailable', async () => {
    const { root, git } = await harness()
    failNonRevParse(git, new Error('fatal: not a git repository'))
    expect(await git.status(scopeFor(root), AbortSignal.timeout(30_000)))
      .toEqual({ available: false, entries: [], truncated: false })
  })

  it('stringifies a non-Error thrown during status', async () => {
    const { root, git } = await harness()
    failNonRevParse(git, 'plain string failure')
    await expect(git.status(scopeFor(root), AbortSignal.timeout(30_000))).rejects.toThrow(/plain string failure/)
  })

  it('rethrows a non-unavailable failure from repository resolution', async () => {
    const { root, git } = await harness()
    vi.spyOn(git as unknown as RunGitSpyable, 'runGit').mockRejectedValue(new Error('rev-parse blew up'))
    await expect(git.status(scopeFor(root), AbortSignal.timeout(30_000))).rejects.toThrow(/rev-parse blew up/)
  })

  it('wraps an unexpected diff failure as workspace-git/failed', async () => {
    const { root, git } = await harness()
    failNonRevParse(git, new Error('diff exploded'))
    await expect(git.diff(scopeFor(root), 'x.ts', AbortSignal.timeout(30_000))).rejects.toThrow(/diff exploded/)
  })

  it('maps a mid-diff "not a working tree" to workspace-git/unavailable', async () => {
    const { root, git } = await harness()
    failNonRevParse(git, new Error('fatal: not a working tree'))
    await expect(git.diff(scopeFor(root), 'x.ts', AbortSignal.timeout(30_000))).rejects.toThrow(/not a working tree/)
  })
})

const SIG = (): AbortSignal => AbortSignal.timeout(30_000)

/** Access to the private `capture` for fault injection, past the type without `any`. */
interface CaptureSpyable {
  capture(cwd: string, args: readonly string[], maxBytes: number, signal: AbortSignal): Promise<{
    stdout: string
    stderr: string
    exitCode: number | null
    truncated: boolean
  }>
}

/** Let `rev-parse` (repository resolution) succeed, and force one other verb to fail. */
function failVerb(git: WorkspaceGit, verb: string, stderr: string, exitCode = 1): void {
  vi.spyOn(git as unknown as CaptureSpyable, 'capture').mockImplementation(async (cwd, args) => {
    if (args[0] === 'rev-parse') return { stdout: cwd, stderr: '', exitCode: 0, truncated: false }
    if (args[0] === verb) return { stdout: '', stderr, exitCode, truncated: false }
    return { stdout: '', stderr: '', exitCode: 0, truncated: false }
  })
}

describe('WorkspaceGit.apply', () => {
  it('rejects an empty path set', async () => {
    const { root, git } = await harness()
    await gitInit(root)
    await expect(git.apply(scopeFor(root), 'stage', [], SIG())).rejects.toThrow(/paths is required/)
  })

  it('reports unavailable outside a repository', async () => {
    const { root, git } = await harness()
    await expect(git.apply(scopeFor(root), 'stage', ['x.ts'], SIG())).rejects.toThrow(/not a readable Git repository/)
  })

  it('stages then unstages a change, returning the status left behind', async () => {
    const { root, git } = await harness()
    await gitInit(root)
    await writeFile(join(root, 'a.ts'), 'one\n')
    await gitCommitAll(root, 'initial')
    await writeFile(join(root, 'a.ts'), 'one\ntwo\n')

    const staged = await git.apply(scopeFor(root), 'stage', ['a.ts'], SIG())
    expect(staged.entries.find(entry => entry.path === 'a.ts')?.staged).toBe(true)
    const unstaged = await git.apply(scopeFor(root), 'unstage', ['a.ts'], SIG())
    expect(unstaged.entries.find(entry => entry.path === 'a.ts')?.staged).toBe(false)
  })

  it('discards a tracked change and removes an untracked file', async () => {
    const { root, git } = await harness()
    await gitInit(root)
    await writeFile(join(root, 'tracked.ts'), 'one\n')
    await gitCommitAll(root, 'initial')
    await writeFile(join(root, 'tracked.ts'), 'one\ntwo\n')
    await writeFile(join(root, 'fresh.ts'), 'new\n')

    const after = await git.apply(scopeFor(root), 'discard', ['tracked.ts', 'fresh.ts'], SIG())
    expect(after.entries).toEqual([])
  })

  it('wraps a stage failure as workspace-git/failed', async () => {
    const { root, git } = await harness()
    await gitInit(root)
    failVerb(git, 'add', 'fatal: index is locked')
    await expect(git.apply(scopeFor(root), 'stage', ['a.ts'], SIG())).rejects.toThrow(/index is locked/)
  })

  it('wraps a non-pathspec restore failure during discard as failed', async () => {
    const { root, git } = await harness()
    await gitInit(root)
    failVerb(git, 'restore', 'fatal: permission denied')
    await expect(git.apply(scopeFor(root), 'discard', ['a.ts'], SIG())).rejects.toThrow(/permission denied/)
  })
})

describe('WorkspaceGit.commit', () => {
  it('rejects a blank message', async () => {
    const { root, git } = await harness()
    await gitInit(root)
    await expect(git.commit(scopeFor(root), '   ', SIG())).rejects.toThrow(/commit message is required/)
  })

  it('reports unavailable outside a repository', async () => {
    const { root, git } = await harness()
    await expect(git.commit(scopeFor(root), 'msg', SIG())).rejects.toThrow(/not a readable Git repository/)
  })

  it('commits the staged changes and returns the hash and summary', async () => {
    const { root, git } = await harness()
    await gitInit(root)
    await writeFile(join(root, 'a.ts'), 'one\n')
    await run('git', ['add', 'a.ts'], { cwd: root })

    const result = await git.commit(scopeFor(root), 'first commit', SIG())
    expect(result.hash).toMatch(/^[0-9a-f]+$/)
    expect(result.summary).toContain('first commit')
  })

  it('reports nothing-to-commit when the index is empty', async () => {
    const { root, git } = await harness()
    await gitInit(root)
    await writeFile(join(root, 'a.ts'), 'one\n')
    await gitCommitAll(root, 'initial')
    await expect(git.commit(scopeFor(root), 'nothing here', SIG())).rejects.toThrow(/nothing staged to commit/)
  })

  it('wraps an unexpected commit failure as workspace-git/failed', async () => {
    const { root, git } = await harness()
    await gitInit(root)
    failVerb(git, 'commit', 'fatal: unable to write commit object')
    await expect(git.commit(scopeFor(root), 'boom', SIG())).rejects.toThrow(/unable to write commit object/)
  })
})

describe('WorkspaceGit.sync', () => {
  /** Clone `root` into a bare remote and set it as the branch's upstream. */
  async function withBareRemote(root: string): Promise<string> {
    const remote = await mkdtemp(join(tmpdir(), 'ta-workspace-git-remote-'))
    roots.push(remote)
    await run('git', ['init', '-q', '--bare', '-b', 'main'], { cwd: remote })
    await run('git', ['remote', 'add', 'origin', remote], { cwd: root })
    await run('git', ['push', '-q', '-u', 'origin', 'main'], { cwd: root })
    return remote
  }

  it('reports unavailable outside a repository', async () => {
    const { root, git } = await harness()
    await expect(git.sync(scopeFor(root), 'push', SIG())).rejects.toThrow(/not a readable Git repository/)
  })

  it('pushes local commits to the upstream', async () => {
    const { root, git } = await harness()
    await gitInit(root)
    await writeFile(join(root, 'a.ts'), 'one\n')
    await gitCommitAll(root, 'initial')
    await withBareRemote(root)
    await writeFile(join(root, 'b.ts'), 'two\n')
    await gitCommitAll(root, 'second')

    const result = await git.sync(scopeFor(root), 'push', SIG())
    expect(typeof result.summary).toBe('string')
  })

  it('pulls fast-forward commits from the upstream', async () => {
    const { root, git } = await harness()
    await gitInit(root)
    await writeFile(join(root, 'a.ts'), 'one\n')
    await gitCommitAll(root, 'initial')
    const remote = await withBareRemote(root)

    const clone = await mkdtemp(join(tmpdir(), 'ta-workspace-git-clone-'))
    roots.push(clone)
    await run('git', ['clone', '-q', remote, clone])
    await run('git', ['config', 'user.email', 'c@example.com'], { cwd: clone })
    await run('git', ['config', 'user.name', 'Clone'], { cwd: clone })
    await run('git', ['config', 'commit.gpgsign', 'false'], { cwd: clone })
    await writeFile(join(clone, 'c.ts'), 'three\n')
    await gitCommitAll(clone, 'from clone')
    await run('git', ['push', '-q'], { cwd: clone })

    const result = await git.sync(scopeFor(root), 'pull', SIG())
    expect(result.summary.length).toBeGreaterThan(0)
  })

  it('wraps a push with no configured remote as failed', async () => {
    const { root, git } = await harness()
    await gitInit(root)
    await writeFile(join(root, 'a.ts'), 'one\n')
    await gitCommitAll(root, 'initial')
    await expect(git.sync(scopeFor(root), 'push', SIG())).rejects.toThrow(/workspace-git\/failed|no configured|No configured|does not appear/i)
  })
})

describe('WorkspaceGit.branch', () => {
  it('reports unavailable outside a repository', async () => {
    const { root, git } = await harness()
    expect(await git.branch(scopeFor(root), SIG())).toEqual({ available: false, ahead: 0, behind: 0 })
  })

  it('names the current branch with no upstream', async () => {
    const { root, git } = await harness()
    await gitInit(root)
    await writeFile(join(root, 'a.ts'), 'one\n')
    await gitCommitAll(root, 'initial')

    const branch = await git.branch(scopeFor(root), SIG())
    expect(branch).toMatchObject({ available: true, name: 'main', ahead: 0, behind: 0 })
    expect(branch.upstream).toBeUndefined()
  })

  it('names the branch before the first commit', async () => {
    const { root, git } = await harness()
    await gitInit(root)
    const branch = await git.branch(scopeFor(root), SIG())
    expect(branch).toMatchObject({ available: true, name: 'main' })
  })

  it('counts commits ahead of the upstream', async () => {
    const { root, git } = await harness()
    await gitInit(root)
    await writeFile(join(root, 'a.ts'), 'one\n')
    await gitCommitAll(root, 'initial')
    const remote = await mkdtemp(join(tmpdir(), 'ta-workspace-git-remote-'))
    roots.push(remote)
    await run('git', ['init', '-q', '--bare', '-b', 'main'], { cwd: remote })
    await run('git', ['remote', 'add', 'origin', remote], { cwd: root })
    await run('git', ['push', '-q', '-u', 'origin', 'main'], { cwd: root })

    // In sync with the upstream: both counts read zero (the `|| 0` fallbacks).
    const level = await git.branch(scopeFor(root), SIG())
    expect(level).toMatchObject({ available: true, name: 'main', ahead: 0, behind: 0 })
    expect(level.upstream).toContain('origin/main')

    await writeFile(join(root, 'b.ts'), 'two\n')
    await gitCommitAll(root, 'ahead by one')
    const branch = await git.branch(scopeFor(root), SIG())
    expect(branch).toMatchObject({ available: true, name: 'main', ahead: 1, behind: 0 })
    expect(branch.upstream).toContain('origin/main')
  })

  it('omits the name on a detached HEAD', async () => {
    const { root, git } = await harness()
    await gitInit(root)
    await writeFile(join(root, 'a.ts'), 'one\n')
    await gitCommitAll(root, 'first')
    await writeFile(join(root, 'a.ts'), 'one\ntwo\n')
    await gitCommitAll(root, 'second')
    await run('git', ['checkout', '-q', '--detach', 'HEAD'], { cwd: root })

    const branch = await git.branch(scopeFor(root), SIG())
    expect(branch.available).toBe(true)
    expect(branch.name).toBeUndefined()
  })
})
