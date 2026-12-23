/** Whether Git would commit a file. @module @eddym06/traceagent-envyclock/ignored */

import { execFile } from 'node:child_process'
import { dirname } from 'node:path'

/**
 * Ask Git whether it would leave a file out.
 * @param path - the file, which need not exist.
 * @returns false when Git tracks it or would add it; true when it is ignored, or outside a repository.
 */
export async function leftOutOfGit(path: string): Promise<boolean> {
  return await new Promise((resolve) => {
    execFile('git', ['-C', dirname(path), 'check-ignore', '-q', '--', path], { timeout: 5_000, windowsHide: true }, (error) => {
      // Git answers 1 for a file it would take. Any other failure means that there is no repository here, or no Git.
      resolve(error?.code !== 1)
    })
  })
}
