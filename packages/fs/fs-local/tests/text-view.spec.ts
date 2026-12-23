/** Text operations under a view show and accept another spelling than the stored one; byte operations do not. */
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { Context } from '@eddym06/cordis'
import type { FsTarget } from '@eddym06/traceagent-fs'
import { LocalFileSystem } from '@eddym06/traceagent-fs-local'

let dir: string
let ctx: Context
let stored: (string | undefined)[]
let remove: () => void

beforeEach(async () => {
  dir = mkdtempSync(join(tmpdir(), 'ta-fs-view-'))
  ctx = new Context()
  await ctx.plugin(LocalFileSystem, { cwd: dir })
  stored = []
  remove = ctx.fs.setTextView({
    covers: target => target.displayPath.endsWith('.view'),
    show: (_target, text) => text.replaceAll('real', '<label>'),
    store: (_target, text, before) => {
      if (text.includes('<unknown>')) throw new Error('unknown label')
      stored.push(before)
      return text.replaceAll('<label>', 'real')
    },
  })
  writeFileSync(join(dir, 'a.view'), 'A=real\r\nB=1\r\n')
  writeFileSync(join(dir, 'a.txt'), 'A=real\n')
})

afterEach(async () => {
  await ctx.fiber.dispose()
  rmSync(dir, { recursive: true, force: true })
})

const at = (name: string): Promise<FsTarget> => ctx.fs.resolve(name)
const disk = (name: string): string => readFileSync(join(dir, name), 'utf8')

describe('a text view', () => {
  it('changes what text reads return, for the files it covers', async () => {
    expect(await ctx.fs.readText(await at('a.view'))).toBe('A=<label>\r\nB=1\r\n')
    expect(await ctx.fs.readText(await at('a.txt'))).toBe('A=real\n')
    const chunks: string[] = []
    for await (const chunk of await ctx.fs.streamText(await at('a.view'))) chunks.push(chunk)
    expect(chunks.join('')).toBe('A=<label>\r\nB=1\r\n')
    expect(Buffer.from(await ctx.fs.readBytes(await at('a.view'), undefined, 100)).toString()).toContain('real')
  })

  it('stores what an edit means, with the line endings of the file, and reports the shown text', async () => {
    const outcome = await ctx.fs.editText(await at('a.view'), { oldString: 'A=<label>\nB=1', newString: 'C=<label>\nB=2', replaceAll: false })
    expect(disk('a.view')).toBe('C=real\r\nB=2\r\n')
    expect(outcome.before + outcome.after).not.toContain('real')
  })

  it('stores a whole write, and tells the view what was there', async () => {
    const update = await ctx.fs.writeText(await at('a.view'), 'Z=<label>\n')
    expect(update).toMatchObject({ operation: 'update' })
    expect(JSON.stringify(update)).not.toContain('real')
    await ctx.fs.writeText(await at('new.view'), 'N=<label>\n')
    expect([disk('a.view'), disk('new.view')]).toEqual(['Z=real\n', 'N=real\n'])
    expect(stored).toEqual(['A=real\r\nB=1\r\n', undefined])
  })

  it('writes nothing when the view refuses', async () => {
    await expect(ctx.fs.writeText(await at('a.view'), '<unknown>')).rejects.toThrow('unknown label')
    await expect(ctx.fs.editText(await at('a.view'), { oldString: 'B=1', newString: '<unknown>', replaceAll: false })).rejects.toThrow('unknown label')
    expect(disk('a.view')).toBe('A=real\r\nB=1\r\n')
  })

  it('exists once at a time', async () => {
    const view = { covers: () => true, show: () => 'x', store: () => 'x' }
    expect(() => ctx.fs.setTextView(view)).toThrow('already set')
    remove()
    ctx.fs.setTextView(view)
    expect(await ctx.fs.readText(await at('a.txt'))).toBe('x')
  })
})
