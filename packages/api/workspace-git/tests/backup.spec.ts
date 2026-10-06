import { execFileSync } from 'node:child_process'
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, describe, expect, it } from 'vitest'
import { BACKUP_REF_PREFIX, backupWorkspace, describeBackups, listBackups, restoreBackup } from '../src/backup.ts'

const dirs: string[] = []
afterEach(() => { for (const dir of dirs.splice(0)) rmSync(dir, { recursive: true, force: true }) })

function git(cwd: string, ...args: string[]): string {
  return execFileSync('git', args, { cwd, encoding: 'utf8', windowsHide: true }).trim()
}

function repo(): string {
  const dir = mkdtempSync(join(tmpdir(), 'ta-backup-'))
  dirs.push(dir)
  git(dir, 'init', '-q')
  git(dir, 'config', 'user.name', 'Test')
  git(dir, 'config', 'user.email', 'test@example.com')
  git(dir, 'config', 'commit.gpgsign', 'false')
  writeFileSync(join(dir, 'a.txt'), 'one\n')
  writeFileSync(join(dir, '.gitignore'), 'ignored.txt\n')
  git(dir, 'add', '-A')
  git(dir, 'commit', '-q', '-m', 'first')
  return dir
}

const at = (minute: number): Date => new Date(Date.UTC(2026, 9, 6, 12, minute, 0))

describe('safety copies of uncommitted work', { timeout: 30_000 }, () => {
  it('keeps nothing for a clean tree', async () => {
    const dir = repo()
    expect(await backupWorkspace(dir, 5, at(0))).toBeUndefined()
    expect(await listBackups(dir)).toEqual([])
  })

  it('captures edits and new files without touching the index, the branch, or ignored files', async () => {
    const dir = repo()
    writeFileSync(join(dir, 'a.txt'), 'one\ntwo\n')
    mkdirSync(join(dir, 'sub'))
    writeFileSync(join(dir, 'sub', 'new.txt'), 'brand new\n')
    writeFileSync(join(dir, 'ignored.txt'), 'secret\n')
    git(dir, 'add', 'a.txt')
    const statusBefore = git(dir, 'status', '--porcelain')
    const headBefore = git(dir, 'rev-parse', 'HEAD')

    const ref = await backupWorkspace(dir, 5, at(1))

    expect(ref).toBe(`${BACKUP_REF_PREFIX}20261006T120100Z`)
    expect(git(dir, 'show', `${ref ?? ''}:a.txt`)).toBe('one\ntwo')
    expect(git(dir, 'show', `${ref ?? ''}:sub/new.txt`)).toBe('brand new')
    expect(git(dir, 'ls-tree', '-r', '--name-only', ref ?? '').split('\n')).not.toContain('ignored.txt')
    // The user's own state is exactly as it was.
    expect(git(dir, 'status', '--porcelain')).toBe(statusBefore)
    expect(git(dir, 'rev-parse', 'HEAD')).toBe(headBefore)
    expect(git(dir, 'branch', '--show-current')).not.toBe('')
  })

  it('does not repeat itself when nothing changed, and adds one when something did', async () => {
    const dir = repo()
    writeFileSync(join(dir, 'a.txt'), 'edited\n')
    expect(await backupWorkspace(dir, 5, at(1))).toBeDefined()
    expect(await backupWorkspace(dir, 5, at(2))).toBeUndefined()
    writeFileSync(join(dir, 'a.txt'), 'edited again\n')
    expect(await backupWorkspace(dir, 5, at(3))).toBeDefined()
    expect((await listBackups(dir)).length).toBe(2)
  })

  it('drops the oldest copies beyond the number kept', async () => {
    const dir = repo()
    for (let minute = 1; minute <= 4; minute++) {
      writeFileSync(join(dir, 'a.txt'), `edit ${String(minute)}\n`)
      await backupWorkspace(dir, 2, at(minute))
    }
    const kept = await listBackups(dir)
    expect(kept).toHaveLength(2)
    expect(git(dir, 'show', `${kept[1] ?? ''}:a.txt`)).toBe('edit 4')
    expect(git(dir, 'show', `${kept[0] ?? ''}:a.txt`)).toBe('edit 3')
  })

  it('works in a repository with no commit yet', async () => {
    const dir = mkdtempSync(join(tmpdir(), 'ta-backup-'))
    dirs.push(dir)
    git(dir, 'init', '-q')
    writeFileSync(join(dir, 'first.txt'), 'hello\n')
    const ref = await backupWorkspace(dir, 5, at(1))
    expect(ref).toBeDefined()
    expect(git(dir, 'show', `${ref ?? ''}:first.txt`)).toBe('hello')
  })

  it('lists copies newest first with the number of files each holds', async () => {
    const dir = repo()
    writeFileSync(join(dir, 'a.txt'), 'edit 1\n')
    await backupWorkspace(dir, 5, at(1))
    writeFileSync(join(dir, 'b.txt'), 'second file\n')
    await backupWorkspace(dir, 5, at(2))
    expect(await describeBackups(dir)).toEqual([
      { ref: `${BACKUP_REF_PREFIX}20261006T120200Z`, takenAt: '2026-10-06T12:02:00Z', files: 2 },
      { ref: `${BACKUP_REF_PREFIX}20261006T120100Z`, takenAt: '2026-10-06T12:01:00Z', files: 1 },
    ])
  })

  it('restores a copy into its own folder and touches nothing else', async () => {
    const dir = repo()
    writeFileSync(join(dir, 'a.txt'), 'saved version\n')
    const ref = await backupWorkspace(dir, 5, at(1))
    writeFileSync(join(dir, 'a.txt'), 'later edit\n')
    const statusBefore = git(dir, 'status', '--porcelain', '--', 'a.txt')
    const restored = await restoreBackup(dir, ref ?? '')
    expect(restored.directory).toBe('.traceagent-restore/20261006T120100Z')
    expect(readFileSync(join(dir, restored.directory, 'a.txt'), 'utf8').trim()).toBe('saved version')
    expect(readFileSync(join(dir, 'a.txt'), 'utf8')).toBe('later edit\n')
    expect(existsSync(join(dir, restored.directory, '.gitignore'))).toBe(true)
    expect(git(dir, 'status', '--porcelain', '--', 'a.txt')).toBe(statusBefore)
    await expect(restoreBackup(dir, 'refs/heads/master')).rejects.toThrow(/not a safety copy/)
  })
})
