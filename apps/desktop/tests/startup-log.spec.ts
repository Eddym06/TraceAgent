import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, describe, expect, it } from 'vitest'
import { openHostStartupLog } from '../../desktop-host/src/startup-log.ts'
import { openStartupLog, STARTUP_LOG_FILE } from '../src/startup-log.ts'

const homes: string[] = []
function home(): string {
  const path = mkdtempSync(join(tmpdir(), 'desktop-startup-log-'))
  homes.push(path)
  return path
}
const records = (path: string): Record<string, unknown>[] =>
  readFileSync(path, 'utf8').trim().split('\n').map(line => JSON.parse(line) as Record<string, unknown>)

afterEach(() => {
  for (const path of homes.splice(0)) rmSync(path, { recursive: true, force: true })
})

describe('desktop startup log', () => {
  it('collects app and host stages of one launch in one file', () => {
    const root = home()
    openStartupLog(join(root, 'desktop'))('app-ready')
    const host = openHostStartupLog(join(root, 'profiles', 'desktop'))
    host.record('plugin', { plugin: 'example', state: 1 })
    host.stop()
    expect(records(join(root, 'desktop', STARTUP_LOG_FILE))).toMatchObject([
      { source: 'app', stage: 'app-ready' },
      { source: 'host', stage: 'plugin', plugin: 'example', state: 1 },
    ])
  })

  it('moves an oversized log aside before a new launch', () => {
    const directory = home()
    const file = join(directory, STARTUP_LOG_FILE)
    writeFileSync(file, 'x'.repeat(2 * 1024 * 1024 + 1))
    openStartupLog(directory)('app-ready')
    expect(records(file)).toHaveLength(1)
    expect(readFileSync(`${file}.1`, 'utf8')).toHaveLength(2 * 1024 * 1024 + 1)
  })

  it('never fails a launch when the log cannot be written', () => {
    const blocked = join(home(), 'file')
    writeFileSync(blocked, '')
    expect(() => { openStartupLog(blocked)('app-ready') }).not.toThrow()
  })

  it('records nothing for a development project outside the profiles directory', () => {
    const root = home()
    const host = openHostStartupLog(join(root, 'development', 'project'))
    host.record('host-start')
    host.stop()
    expect(() => readFileSync(join(root, 'desktop', STARTUP_LOG_FILE))).toThrow()
  })
})
