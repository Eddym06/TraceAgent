import { describe, expect, it } from 'vitest'
import { assertPublicPageUrl, isPublicAddress, parsePageUrl } from '../src/policy.ts'

describe('isPublicAddress', () => {
  it.each([
    ['93.184.216.34', true], ['8.8.8.8', true], ['2606:4700:4700::1111', true],
    ['127.0.0.1', false], ['10.1.2.3', false], ['172.16.0.1', false], ['192.168.1.1', false], ['169.254.169.254', false],
    ['100.64.0.1', false], ['0.0.0.0', false], ['224.0.0.1', false],
    ['::1', false], ['fe80::1', false], ['fc00::1', false], ['::ffff:10.0.0.1', false], ['::ffff:8.8.8.8', true],
    ['not-an-ip', false],
  ])('%s -> %s', (address, expected) => {
    expect(isPublicAddress(address)).toBe(expected)
  })
})

describe('parsePageUrl', () => {
  it('accepts plain public http(s) URLs', () => {
    expect(parsePageUrl('https://nodejs.org/en').hostname).toBe('nodejs.org')
  })
  it.each([
    ['ftp://example.org/', 'WEB_INVALID_URL'], ['file:///etc/passwd', 'WEB_INVALID_URL'], ['javascript:alert(1)', 'WEB_INVALID_URL'], ['nonsense', 'WEB_INVALID_URL'],
    ['https://user:pw@example.org/', 'WEB_BLOCKED_URL'], ['http://localhost:3000/', 'WEB_BLOCKED_URL'], ['http://app.localhost/', 'WEB_BLOCKED_URL'],
    ['http://printer.local/', 'WEB_BLOCKED_URL'], ['http://db.internal/', 'WEB_BLOCKED_URL'],
    ['http://127.0.0.1:9222/json', 'WEB_BLOCKED_URL'], ['http://[::1]/', 'WEB_BLOCKED_URL'], ['http://169.254.169.254/latest/meta-data', 'WEB_BLOCKED_URL'],
    ['http://192.168.0.10/', 'WEB_BLOCKED_URL'], ['http://2130706433/', 'WEB_BLOCKED_URL'],
    [`https://example.org/${'a'.repeat(2100)}`, 'WEB_INVALID_URL'],
  ])('rejects %s', (url, code) => {
    expect(() => parsePageUrl(url)).toThrow(expect.objectContaining({ code }))
  })
})

describe('assertPublicPageUrl', () => {
  it('rejects a name that resolves to any private address (even mixed with public ones)', async () => {
    const resolve = async () => [{ address: '8.8.8.8' }, { address: '10.0.0.5' }]
    await expect(assertPublicPageUrl('https://rebind.example/', resolve)).rejects.toMatchObject({ code: 'WEB_BLOCKED_URL' })
  })
  it('accepts a name that resolves only to public addresses and skips DNS for literals', async () => {
    await expect(assertPublicPageUrl('https://ok.example/', async () => [{ address: '93.184.216.34' }])).resolves.toBeInstanceOf(URL)
    await expect(assertPublicPageUrl('https://8.8.8.8/', async () => { throw new Error('no dns for literals') })).resolves.toBeInstanceOf(URL)
  })
  it('turns a resolution failure into a provider error', async () => {
    await expect(assertPublicPageUrl('https://nx.example/', async () => { throw new Error('ENOTFOUND') })).rejects.toMatchObject({ code: 'WEB_PROVIDER_ERROR' })
  })
})
