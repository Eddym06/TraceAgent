import { describe, expect, it } from 'vitest'
import { planRequest } from '../src/http.ts'
import { meaningOf, SERVICE_IDS, serviceTest, verdictOf } from '../src/services.ts'
import type { KeyVerdict } from '../src/services.ts'

describe('serviceTest', () => {
  it.each([
    ['OPENAI_API_KEY', 'openai', 'api.openai.com'], ['openrouter_key', 'openrouter', 'openrouter.ai'], ['STRIPE_SECRET_KEY@web/.env', 'stripe', 'api.stripe.com'],
    ['TELEGRAM_BOT_TOKEN', 'telegram', 'api.telegram.org'], ['CLAUDE_KEY', 'anthropic', 'api.anthropic.com'], ['GH_TOKEN', 'github', 'api.github.com'],
  ])('recognizes the service of %s', (name, id, host) => {
    const test = serviceTest(name, undefined)
    expect(test.id).toBe(id)
    expect(planRequest(test.template)).toMatchObject({ host, names: ['KEY'] })
  })

  it('takes the service the caller names, and refuses a name that tells nothing', () => {
    expect(serviceTest('API_KEY', 'groq').id).toBe('groq')
    expect(() => serviceTest('API_KEY', undefined)).toThrow('no test is known for API_KEY')
  })

  it('sends every key over https and only once per request', () => {
    for (const id of SERVICE_IDS) {
      const { template } = serviceTest('X', id)
      expect(template.method).toBe('GET')
      expect(planRequest(template).template.url).toMatch(/^https:/)
      expect(JSON.stringify(template).split('<<KEY>>')).toHaveLength(2)
    }
  })
})

describe('verdictOf', () => {
  it.each<[number, string, KeyVerdict]>([
    [200, '{"data":[]}', 'works'],
    [200, '{"ok":true}', 'works'],
    [200, '{"ok":false,"error":"token_revoked"}', 'revoked'],
    [200, '{"ok": false,"error":"token_expired"}', 'expired'],
    [200, '{"ok":false,"error":"missing_scope"}', 'no-permission'],
    [401, '{"error":"Incorrect API key provided"}', 'rejected'],
    [401, '{"error":"Expired API Key provided"}', 'expired'],
    [401, '{"error":"this key is disabled"}', 'revoked'],
    [401, '{"message":"This API key is restricted to only send emails"}', 'no-permission'],
    [403, '{}', 'no-permission'],
    [400, '{"error":{"message":"API key not valid"}}', 'rejected'],
    [400, '{"error":"bad request"}', 'unclear'],
    [402, '{}', 'limit'],
    [429, '{}', 'limit'],
    [403, '{"code":"insufficient_quota"}', 'limit'],
    [404, '', 'unclear'],
    [503, '', 'unclear'],
  ])('reads HTTP %s %s as %s', (status, body, verdict) => {
    expect(verdictOf({ status, body })).toBe(verdict)
    expect(meaningOf(verdict)).toMatch(/\.$/)
  })
})
