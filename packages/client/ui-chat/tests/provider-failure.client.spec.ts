import { describe, expect, it } from 'vitest'
import { readProviderFailure } from '../src/client/chat/provider-failure.ts'

describe('readProviderFailure', () => {
  it('reads the status and sentence of a provider error body', () => {
    expect(readProviderFailure('404: {"message":"This model is unavailable for free.","code":404}'))
      .toEqual({ status: 404, detail: 'This model is unavailable for free.' })
    expect(readProviderFailure('{"error":{"message":"","code":404,"status":"Not Found"}}')).toEqual({ status: 404 })
    expect(readProviderFailure('{"error":{"message":"Overloaded","type":"overloaded_error"}}')).toEqual({ detail: 'Overloaded' })
  })

  it('leaves ordinary messages alone', () => {
    expect(readProviderFailure('plugin exploded')).toBeUndefined()
    expect(readProviderFailure('{not json}')).toBeUndefined()
    expect(readProviderFailure('{"ok":true}')).toBeUndefined()
  })
})
