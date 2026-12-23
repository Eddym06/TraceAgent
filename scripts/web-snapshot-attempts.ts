/** Second attempt for the browser files that failed in one Vitest run. */
import { relative, sep } from 'node:path'

/** One file entry of Vitest's JSON report. */
interface ReportedFile {
  name: string
  status: string
}

/**
 * Read which files failed from Vitest's JSON report.
 * @param report - the report text, or `undefined` when the run wrote none.
 * @param root - the directory that file names are made relative to.
 * @returns the failed files with `/` separators, or an empty list when the
 * report names none and the failure therefore belongs to the run itself.
 */
export function failedWebFiles(report: string | undefined, root: string): string[] {
  if (report === undefined) return []
  const { testResults } = JSON.parse(report) as { testResults: ReportedFile[] }
  return testResults
    .filter(file => file.status === 'failed')
    .map(file => relative(root, file.name).split(sep).join('/'))
}

/** How one attempt ended. */
export interface WebAttempt {
  /** Vitest's exit status. */
  status: number
  /** Files the attempt reports as failed. */
  failed: string[]
}

/** The verdict over both attempts. */
export interface WebVerdict {
  /** Exit status for the lane. */
  status: number
  /** Files that failed once and passed when they ran again. */
  recovered: string[]
}

/**
 * Run the browser files once and give the failed ones a second attempt. A file
 * that fails twice fails the lane. A run that fails without naming a file, such
 * as a crash or an unhandled error, is never repeated.
 * @param first - runs every file of this step.
 * @param again - runs only the named files, one at a time.
 * @returns the lane status and the files that needed the second attempt.
 */
export async function runWithSecondAttempt(
  first: () => Promise<WebAttempt>,
  again: (files: string[]) => Promise<WebAttempt>,
): Promise<WebVerdict> {
  const attempt = await first()
  if (attempt.status === 0) return { status: 0, recovered: [] }
  if (attempt.failed.length === 0) return { status: attempt.status, recovered: [] }
  const second = await again(attempt.failed)
  return {
    status: second.status,
    recovered: attempt.failed.filter(file => second.status === 0 || (second.failed.length > 0 && !second.failed.includes(file))),
  }
}
