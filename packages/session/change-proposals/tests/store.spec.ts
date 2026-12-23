import { mkdir, mkdtemp, readdir, rm, utimes, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { brandString } from '@eddym06/traceagent-brand'
import { ProposalStore } from '../src/store.ts'
import type { ProposalId } from '../src/types.ts'

const id = (value: string): ProposalId => brandString<ProposalId>(value)
const content = { root: '/project', files: new Map([['a.css', { before: 'blue', after: null }]]) }

let root: string
let store: ProposalStore

beforeEach(async () => {
  root = await mkdtemp(join(tmpdir(), 'ta-proposals-'))
  store = new ProposalStore(root)
})

afterEach(async () => { await rm(root, { recursive: true, force: true }) })

describe('ProposalStore', () => {
  it('keeps the content and the pictures of each proposal', async () => {
    await store.save('s:1', id('p1'), content, [
      { side: 'before', view: 'desktop', mediaType: 'image/png', image: Buffer.from('png') },
      { side: 'after', view: 'mobile', mediaType: 'image/jpeg', image: Buffer.from('jpeg') },
    ])
    expect(await store.content('s:1', id('p1'))).toEqual(content)
    expect(await store.picture('s:1', id('p1'), 'before', 'desktop')).toEqual({ mediaType: 'image/png', data: Buffer.from('png').toString('base64') })
    expect(await store.picture('s:1', id('p1'), 'after', 'mobile')).toEqual({ mediaType: 'image/jpeg', data: Buffer.from('jpeg').toString('base64') })
    expect(await store.picture('s:1', id('p1'), 'after', 'desktop')).toBeUndefined()
    expect(await store.content('s:2', id('p1'))).toBeUndefined()
  })

  it('forgets one proposal at a time', async () => {
    await store.save('s', id('p1'), content, [])
    await store.save('s', id('p2'), content, [])
    await store.remove('s', id('p1'))
    expect(await store.content('s', id('p1'))).toBeUndefined()
    expect(await store.content('s', id('p2'))).toEqual(content)
  })

  it('forgets old proposals and the folders they leave empty', async () => {
    await store.save('s1', id('p1'), content, [])
    await store.save('s2', id('p1'), content, [])
    await store.save('s2', id('p2'), content, [])
    const long = new Date(Date.now() - 1_000_000)
    for (const session of await readdir(root)) await utimes(join(root, session, 'p1'), long, long)
    await store.removeOlderThan(Date.now() - 500_000)
    expect(await readdir(root)).toHaveLength(1)
    expect(await store.content('s2', id('p2'))).toEqual(content)
    expect(await store.content('s2', id('p1'))).toBeUndefined()
  })

  it('has nothing to forget before the first proposal', async () => {
    await expect(new ProposalStore(join(root, 'none')).removeOlderThan(Date.now())).resolves.toBeUndefined()
  })

  it('reports a file it cannot read', async () => {
    await store.save('s', id('p1'), content, [])
    const [session] = await readdir(root)
    const file = join(root, session as string, 'p1', 'proposal.json')
    await rm(file)
    await mkdir(file)
    await writeFile(join(file, 'x'), '')
    await expect(store.content('s', id('p1'))).rejects.toThrow()
  })
})
