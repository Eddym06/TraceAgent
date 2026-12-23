import { Context } from '@eddym06/cordis'
import { describe, expect, it, vi } from 'vitest'
import { apply } from '../src/service.ts'
import { scheduleProjectionDefinition } from '../src/projection.ts'

describe('schedule projection service row', () => {
  it('registers the schedule projection while mounted', async () => {
    const ctx = new Context()
    const register = vi.fn(() => () => {})
    ctx.provide('sessionProjections', { register } as never)
    await ctx.plugin({ apply }).await()
    expect(register).toHaveBeenCalledWith(scheduleProjectionDefinition)
    await ctx.fiber.dispose()
  })
})
