/**
 * Run serial browser owners before one bounded snapshot pool. A file that
 * fails runs once more by itself; the lane fails when it fails twice.
 */
import { spawn } from 'node:child_process'
import { existsSync, mkdtempSync, readFileSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { pnpmInvocation } from './pnpm-invocation.ts'
import { failedWebFiles, runWithSecondAttempt } from './web-snapshot-attempts.ts'
import type { WebAttempt } from './web-snapshot-attempts.ts'

const serialFiles = [
  'apps/web/tests/hmr-live.e2e.ts',
  'apps/web/tests/cordis-tool-round.e2e.ts',
]
const workerRaw = process.env.TA_WEB_SNAPSHOT_WORKERS
const workers = Number.parseInt(workerRaw ?? '', 10)
if (!Number.isSafeInteger(workers) || workers < 2 || String(workers) !== workerRaw) {
  throw new Error(`TA_WEB_SNAPSHOT_WORKERS must be an integer greater than 1, got ${JSON.stringify(workerRaw)}.`)
}
const invocation = pnpmInvocation(['exec', 'vitest', 'run', '--config', 'vitest.web.config.ts'])
const steps: string[][] = [
  ...serialFiles.map(file => [file]),
  [...serialFiles.map(file => `--exclude=${file}`), '--fileParallelism', `--maxWorkers=${String(workers)}`],
]
const reportRoot = mkdtempSync(join(tmpdir(), 'ta-web-snapshots-'))
const recovered: string[] = []
try {
  let status = 0
  for (const step of steps) {
    // The first attempt leaves out the GitHub reporter: its error annotations
    // would outlive a failure that the second attempt clears.
    const verdict = await runWithSecondAttempt(
      () => attempt(step, []),
      (files) => {
        console.log(`web snapshots: running again, one at a time: ${files.join(', ')}`)
        return attempt(files, process.env.GITHUB_ACTIONS === 'true' ? ['--reporter=github-actions'] : [])
      },
    )
    recovered.push(...verdict.recovered)
    status = verdict.status
    if (status !== 0) break
  }
  process.exitCode = status
} finally {
  rmSync(reportRoot, { recursive: true, force: true })
}
for (const file of recovered) {
  const prefix = process.env.GITHUB_ACTIONS === 'true' ? `::warning file=${file}::` : 'warning: '
  console.log(`${prefix}${file} failed once and passed on the second attempt`)
}

/** Run Vitest over `args` and read back which files failed. */
async function attempt(args: string[], reporters: string[]): Promise<WebAttempt> {
  const report = join(mkdtempSync(join(reportRoot, 'attempt-')), 'report.json')
  const status = await run(invocation.command, [
    ...invocation.args,
    ...args,
    '--reporter=default',
    '--reporter=json',
    `--outputFile.json=${report}`,
    ...reporters,
  ])
  return { status, failed: failedWebFiles(existsSync(report) ? readFileSync(report, 'utf8') : undefined, process.cwd()) }
}

function run(command: string, args: string[]): Promise<number> {
  return new Promise((resolveRun, reject) => {
    const child = spawn(command, args, { stdio: 'inherit' })
    child.once('error', reject)
    child.once('exit', (exitCode, signalCode) => {
      if (signalCode !== null) {
        console.error(`web snapshots terminated by ${signalCode}`)
        resolveRun(1)
        return
      }
      resolveRun(exitCode ?? 1)
    })
  })
}
