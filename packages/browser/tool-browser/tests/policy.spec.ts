import { describe, expect, it } from 'vitest'
import { checkUrl, normalizeUrl } from '../src/policy.ts'

describe('checkUrl', () => {
  it.each([
    'http://169.254.169.254/latest/meta-data',
    'http://metadata.google.internal/computeMetadata/v1',
    'https://metadata.goog',
    'http://100.100.100.200/latest',
    'http://sub.metadata.google.internal/',
  ])('refuses the cloud metadata endpoint %s', (url) => {
    expect(checkUrl(url, {})).toMatch(/is blocked by policy/)
  })

  it('refuses metadata endpoints even when the allow list would admit the host', () => {
    expect(checkUrl('http://169.254.169.254/', { allowedHosts: ['169.254.169.254'] })).toMatch(/blocked/)
  })

  it('refuses file: URLs unless the deployment allows them', () => {
    expect(checkUrl('file:///etc/passwd', {})).toMatch(/file: URLs are disabled/)
    expect(checkUrl('file:///etc/passwd', { allowFileUrls: false })).toMatch(/disabled/)
    expect(checkUrl('file:///srv/report.html', { allowFileUrls: true })).toBeUndefined()
  })

  it.each(['chrome://settings', 'chrome-extension://x/page.html', 'devtools://devtools/bundled/inspector.html', 'view-source:https://a.test', 'edge://flags'])(
    'refuses the browser-internal scheme in %s',
    (url) => { expect(checkUrl(url, {})).toMatch(/not reachable/) },
  )

  it('allows local development servers, including IPv6 loopback', () => {
    expect(checkUrl('http://localhost:3000/app', {})).toBeUndefined()
    expect(checkUrl('http://127.0.0.1:8080', {})).toBeUndefined()
    expect(checkUrl('http://[::1]:5173/', {})).toBeUndefined()
  })

  it('applies an allow list to the host and its subdomains only', () => {
    const policy = { allowedHosts: ['example.com', '*.docs.test'] }
    expect(checkUrl('https://example.com/a', policy)).toBeUndefined()
    expect(checkUrl('https://a.example.com/', policy)).toBeUndefined()
    expect(checkUrl('https://x.docs.test/', policy)).toBeUndefined()
    expect(checkUrl('https://notexample.com/', policy)).toMatch(/not in the allowed hosts list \(example.com, \*.docs.test\)/)
    expect(checkUrl('https://evil.test/', policy)).toMatch(/not in the allowed hosts/)
  })

  it('does not apply the allow list to a page\'s own subresources', () => {
    expect(checkUrl('https://cdn.other.test/lib.js', { allowedHosts: ['example.com'] }, { subresource: true })).toBeUndefined()
  })

  it('applies the deployment block list on top of the built-in one', () => {
    expect(checkUrl('https://ads.tracker.test/', { blockedHosts: ['tracker.test'] })).toMatch(/blocked by policy/)
    expect(checkUrl('https://tracker.test.example/', { blockedHosts: ['tracker.test'] })).toBeUndefined()
  })

  it('opens about:blank but no other data-like scheme directly, while pages may create their own', () => {
    expect(checkUrl('about:blank', {})).toBeUndefined()
    expect(checkUrl('about:config', {})).toMatch(/cannot be opened directly/)
    expect(checkUrl('data:text/html,hi', {})).toMatch(/cannot be opened directly/)
    expect(checkUrl('blob:https://a.test/1', {})).toMatch(/cannot be opened directly/)
    expect(checkUrl('data:image/png;base64,AA', {}, { subresource: true })).toBeUndefined()
    expect(checkUrl('blob:https://a.test/1', {}, { subresource: true })).toBeUndefined()
  })

  it('accepts web sockets and rejects unsupported schemes and non-URLs', () => {
    expect(checkUrl('wss://a.test/socket', {})).toBeUndefined()
    expect(checkUrl('ws://localhost:9/socket', {})).toBeUndefined()
    expect(checkUrl('ftp://a.test/file', {})).toMatch(/ftp: URLs are not supported/)
    expect(checkUrl('not a url', {})).toMatch(/is not a valid absolute URL/)
  })
})

describe('normalizeUrl', () => {
  it('adds http:// to bare local addresses and https:// to other bare hosts', () => {
    expect(normalizeUrl('localhost:5173')).toBe('http://localhost:5173')
    expect(normalizeUrl(' 127.0.0.1:8080/app ')).toBe('http://127.0.0.1:8080/app')
    expect(normalizeUrl('[::1]/x')).toBe('http://[::1]/x')
    expect(normalizeUrl('example.com/a')).toBe('https://example.com/a')
  })

  it('keeps an address that already has a scheme', () => {
    expect(normalizeUrl('http://a.test')).toBe('http://a.test')
    expect(normalizeUrl('file:///tmp/x.html')).toBe('file:///tmp/x.html')
    expect(normalizeUrl('about:blank')).toBe('about:blank')
  })
})
