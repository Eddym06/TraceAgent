import { Context } from '@eddym06/cordis'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { SettingsNavigation } from '../src/client/settings-navigation.ts'

const contexts: Context[] = []

afterEach(async () => {
  vi.useRealTimers()
  await Promise.all(contexts.splice(0).map(ctx => ctx.fiber.dispose()))
})

function service(): SettingsNavigation {
  const ctx = new Context()
  contexts.push(ctx)
  return new SettingsNavigation(ctx)
}

describe('SettingsNavigation', () => {
  it('advances the tick on every request and starts with nothing pending', () => {
    const navigation = service()
    expect(navigation.store.getSnapshot().seq).toBe(0)
    expect(navigation.claimSection()).toBeUndefined()
    navigation.open('plugins', 'mcp')
    navigation.open('models')
    expect(navigation.store.getSnapshot().seq).toBe(2)
  })

  it('hands the section to the shell once and the tab to that section once', () => {
    const navigation = service()
    navigation.open('plugins', 'mcp')
    expect(navigation.claimTab('models')).toBeUndefined()
    expect(navigation.claimSection()).toBe('plugins')
    expect(navigation.claimSection()).toBeUndefined()
    expect(navigation.claimTab('plugins')).toBe('mcp')
    expect(navigation.claimTab('plugins')).toBeUndefined()
  })

  it('clears a request that names no tab as soon as its section is taken', () => {
    const navigation = service()
    navigation.open('models')
    expect(navigation.claimSection()).toBe('models')
    expect(navigation.claimTab('models')).toBeUndefined()
  })

  it('lets a newer request replace an unclaimed one', () => {
    const navigation = service()
    navigation.open('plugins', 'mcp')
    navigation.open('models')
    expect(navigation.claimSection()).toBe('models')
    expect(navigation.claimTab('plugins')).toBeUndefined()
  })

  it('ignores a request nobody claimed within a few seconds', () => {
    vi.useFakeTimers()
    const navigation = service()
    navigation.open('plugins', 'mcp')
    vi.advanceTimersByTime(3500)
    expect(navigation.claimSection()).toBeUndefined()
    expect(navigation.claimTab('plugins')).toBeUndefined()
  })
})
