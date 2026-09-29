import { Context } from '@eddym06/cordis'
import { FsTargetKey } from '@eddym06/traceagent-fs'
import { describe, expect, it, vi } from 'vitest'
import { describeMutations, runMutation, validatesMutations } from '../src/mutation.ts'

const signal = new AbortController().signal
const target = { targetKey: FsTargetKey('target'), displayPath: '/workspace/file.txt' }

describe('validated filesystem mutations', () => {
  it('uses the direct mutation path when checks or rollback support are absent', async () => {
    const ctx = new Context()
    const mutate = vi.fn(async () => ({ value: 'written' }))
    expect(validatesMutations(ctx)).toBe(false)
    expect(describeMutations(ctx)).toBe('')
    await expect(runMutation(ctx, { signal }, target, mutate)).resolves.toEqual({ value: 'written' })
    ctx.provide('editValidation', { commands: [{ name: 'typecheck' }] } as never)
    expect(validatesMutations(ctx)).toBe(false)
    expect(describeMutations(ctx)).toBe('`typecheck`')
    await expect(runMutation(ctx, { signal }, target, mutate)).resolves.toEqual({ value: 'written' })
  })

  it('commits an active transaction after validation succeeds', async () => {
    const ctx = new Context()
    const commit = vi.fn()
    const rollback = vi.fn(async () => ({ failures: [] }))
    const verify = vi.fn(async () => ({ ok: true as const }))
    ctx.provide('executionSafety', { begin: vi.fn(async () => ({ commit, rollback })) } as never)
    ctx.provide('editValidation', { commands: [{ name: 'lint' }, { name: 'test' }], verify } as never)
    expect(validatesMutations(ctx)).toBe(true)
    expect(describeMutations(ctx)).toBe('`lint`, `test`')
    await expect(runMutation(ctx, { signal }, target, async () => ({ value: 42 }))).resolves.toEqual({ value: 42 })
    expect(verify).toHaveBeenCalledWith(signal)
    expect(commit).toHaveBeenCalledOnce()
    expect(rollback).not.toHaveBeenCalled()
  })

  it('reports the original failure and rollback failures when restoration is incomplete', async () => {
    const ctx = new Context()
    const rollback = vi.fn(async () => ({ failures: [{ path: '/workspace/file.txt', reason: 'permission denied' }] }))
    ctx.provide('executionSafety', { begin: vi.fn(async () => ({ commit: vi.fn(), rollback })) } as never)
    ctx.provide('editValidation', { commands: [{ name: 'lint' }], verify: vi.fn() } as never)
    await expect(runMutation(ctx, { signal }, target, async () => { throw 'write failed' }))
      .rejects.toThrow('write failed — and the rollback could not restore 1 file(s): /workspace/file.txt: permission denied')
    expect(rollback).toHaveBeenCalledOnce()
  })

  it('preserves an Error message when rollback reports a failure', async () => {
    const ctx = new Context()
    const original = new Error('validation rejected the write')
    const rollback = vi.fn(async () => ({ failures: [{ path: '/workspace/file.txt', reason: 'changed externally' }] }))
    ctx.provide('executionSafety', { begin: vi.fn(async () => ({ commit: vi.fn(), rollback })) } as never)
    ctx.provide('editValidation', { commands: [{ name: 'lint' }], verify: vi.fn() } as never)
    await expect(runMutation(ctx, { signal }, target, async () => { throw original }))
      .rejects.toThrow('validation rejected the write — and the rollback could not restore 1 file(s): /workspace/file.txt: changed externally')
    expect(rollback).toHaveBeenCalledOnce()
  })
})
