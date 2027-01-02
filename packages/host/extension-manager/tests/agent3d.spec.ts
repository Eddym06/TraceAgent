import { mkdtemp, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { askPort, connectionConfig, readInstalled, readProject, RELEASES } from '../src/agent3d.ts'
import { internals } from '../src/internals.ts'
import { FakeComputer, FakeProgram, freePort } from './stand-in.ts'

const closers: (() => Promise<void>)[] = []

afterEach(async () => {
  await Promise.all(closers.splice(0).map(close => close()))
  vi.unstubAllEnvs()
  vi.unstubAllGlobals()
})

async function program(): Promise<FakeProgram> {
  const open = await new FakeProgram().start(0)
  closers.push(() => open.stop())
  return open
}

describe('Agent3D on this computer', () => {
  it('recognizes an installed copy by the mark of its installer', async () => {
    const folder = await mkdtemp(join(tmpdir(), 'extension-agent3d-'))
    closers.push(() => rm(folder, { recursive: true, force: true }))
    const computer = new FakeComputer(folder, Buffer.alloc(0))
    expect(await readInstalled(folder)).toBeUndefined()
    await computer.place()
    expect(await readInstalled(folder)).toEqual({ directory: folder, executable: join(folder, 'Agent3D.exe'), version: '1.4.0', guides: join(folder, 'app') })
    await computer.place(folder, 'something else')
    expect(await readInstalled(folder)).toMatchObject({ version: '' })
  })

  it('tells the program from another one, from a closed port, and from one that is busy', async () => {
    const open = await program()
    expect(await askPort(open.port, 5000)).toBe('program')
    for (const health of ['hello', 'null', '{"version":1}', '{"version":"1"}', '{"version":"1","plugin_errors":{}}']) {
      open.health = health
      expect(await askPort(open.port, 5000)).toBe('other')
    }
    open.silent = true
    expect(await askPort(open.port, 50)).toBe('silent')
    expect(await askPort(await freePort(), 5000)).toBe('closed')
  })

  it('recognizes a closed port when the system reports one reason for each address, and a listener that breaks off', async () => {
    vi.stubGlobal('fetch', () => Promise.reject(new TypeError('fetch failed', { cause: { errors: [{ code: 'ECONNREFUSED' }] } })))
    expect(await askPort(1, 50)).toBe('closed')
    vi.stubGlobal('fetch', () => Promise.reject(new TypeError('fetch failed', { cause: { code: 'ECONNRESET' } })))
    expect(await askPort(1, 50)).toBe('other')
    vi.stubGlobal('fetch', () => Promise.reject(new TypeError('fetch failed')))
    expect(await askPort(1, 50)).toBe('other')
  })

  it('reads the name of the open project and whether it has unsaved changes', async () => {
    const open = await program()
    const address = `http://127.0.0.1:${String(open.port)}/`
    expect(await readProject(address, 5000)).toEqual({ name: 'Prensa de banco', unsaved: false })
    open.dirty = true
    expect(await readProject(address, 5000)).toEqual({ name: 'Prensa de banco', unsaved: true })
    open.state = '{}'
    expect(await readProject(address, 5000)).toEqual({ name: '', unsaved: false })
  })

  it('connects over MCP and keeps the user\'s agreement out of the model\'s hands', () => {
    expect(connectionConfig('http://127.0.0.1:8100/', { header: 'Agent3D', allow: 'Sí', refuse: 'No' })).toMatchObject({
      serverName: 'agent3d', url: 'http://127.0.0.1:8100/mcp/',
      confirmation: { argument: 'confirmed', errorCode: 'confirmation_required', header: 'Agent3D', allow: 'Sí', refuse: 'No' },
    })
  })

  it('looks for the program where its installer puts it', () => {
    vi.stubEnv('LOCALAPPDATA', join('C:', 'Local'))
    expect(internals.defaultDirectory()).toBe(join('C:', 'Local', 'Programs', 'Agent3D'))
    vi.stubEnv('LOCALAPPDATA', undefined)
    expect(internals.defaultDirectory()).toMatch(/AppData.Local.Programs.Agent3D$/)
    expect(internals.releases).toBe(RELEASES)
  })
})
