import { describe, expect, it } from 'vitest'
import { resolveTaNamespace } from '../src/namespace.ts'

describe('resolveTaNamespace', () => {
  it('reads the ta namespace', () => {
    expect(resolveTaNamespace({ ta: { manifestVersion: 1 } })).toEqual({ manifestVersion: 1 })
  })

  it('reads the legacy dsh namespace when ta is absent', () => {
    expect(resolveTaNamespace({ dsh: { manifestVersion: 1 } })).toEqual({ manifestVersion: 1 })
  })

  it('prefers ta when both namespaces are present', () => {
    expect(resolveTaNamespace({ ta: { manifestVersion: 1 }, dsh: { client: undefined } })).toEqual({ manifestVersion: 1 })
  })

  it('returns undefined when neither namespace is present', () => {
    expect(resolveTaNamespace({})).toBeUndefined()
  })
})
