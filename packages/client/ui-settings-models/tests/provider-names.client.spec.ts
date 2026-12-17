/** Brand names for catalog routes that the directory names by route key. */
import { describe, expect, it } from 'vitest'
import { providerBrandName } from '../src/client/provider-names.ts'
import { joinProviderDirectory } from '../src/client/store.ts'

describe('providerBrandName', () => {
  it('upgrades a known route key to its brand name', () => {
    expect(providerBrandName('amazon-bedrock', 'amazon-bedrock')).toBe('Amazon Bedrock')
    expect(providerBrandName('minimax-cn', 'minimax-cn')).toBe('MiniMax China')
  })

  it('keeps a name the route was given', () => {
    expect(providerBrandName('openai', 'Team gateway')).toBe('Team gateway')
  })

  it('keeps an unknown route key as it is', () => {
    expect(providerBrandName('plain', 'plain')).toBe('plain')
  })

  it('names undeclared live routes the same way', () => {
    expect(joinProviderDirectory([{ id: 'groq', name: 'groq' }], []))
      .toEqual([{ provider: 'groq', displayName: 'Groq', settingsNs: '', settingsPath: [], active: true }])
  })
})
