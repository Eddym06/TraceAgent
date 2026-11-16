import { describe, expect, it } from 'vitest'
import { Context } from '@eddym06/cordis'
import { apply } from '../src/index.ts'
import { TunnelConfigSchema, assertTunnelConfig, resolveTunnelSpec } from '../src/tunnel.ts'

describe('resolveTunnelSpec', () => {
  it('launches the quick tunnel against the bound port by default', () => {
    const spec = resolveTunnelSpec({}, 3080)
    expect(spec.argv).toEqual([
      'cloudflared',
      'tunnel',
      '--url',
      'http://127.0.0.1:3080',
      '--no-autoupdate',
    ])
    expect(spec.originPattern.test('INF |  https://quiet-lab.trycloudflare.com  |')).toBe(true)
    expect(spec.originPattern.test('https://quiet-lab.example.com')).toBe(false)
    expect(spec.startTimeoutMs).toBe(30_000)
    expect(spec.graceMs).toBe(5_000)
  })

  it('substitutes the port in every argument and honours a named command', () => {
    const spec = resolveTunnelSpec({
      command: 'my-tunnel',
      args: ['--forward', 'localhost:{port}', '--origin', 'http://127.0.0.1:{port}'],
      startTimeoutMs: 1500,
      graceMs: 250,
    }, 4100)
    expect(spec.argv).toEqual([
      'my-tunnel',
      '--forward',
      'localhost:4100',
      '--origin',
      'http://127.0.0.1:4100',
    ])
    expect(spec.startTimeoutMs).toBe(1500)
    expect(spec.graceMs).toBe(250)
  })

  it('matches the origin with the deployment pattern', () => {
    const spec = resolveTunnelSpec({ urlPattern: String.raw`https://[a-z]+\.example\.net` }, 3080)
    expect(spec.originPattern.exec('open https://lab.example.net now')?.[0])
      .toBe('https://lab.example.net')
  })

  it('fills every field of the schema so cordis.yml documents the defaults', () => {
    expect(TunnelConfigSchema({})).toMatchObject({
      command: 'cloudflared',
      startTimeoutMs: 30_000,
      graceMs: 5_000,
    })
  })
})

describe('assertTunnelConfig', () => {
  it('accepts an empty configuration', () => {
    expect(() => { assertTunnelConfig({}) }).not.toThrow()
  })

  it('refuses a pattern that does not compile', () => {
    expect(() => { assertTunnelConfig({ urlPattern: '(' }) }).toThrow(
      'remote-access: tunnel urlPattern "(" is not a valid regular expression',
    )
  })

  it('refuses a non-positive timing', () => {
    expect(() => { assertTunnelConfig({ startTimeoutMs: 0 }) }).toThrow(/startTimeoutMs/u)
    expect(() => { assertTunnelConfig({ graceMs: -1 }) }).toThrow(/graceMs/u)
    expect(() => { assertTunnelConfig({ startTimeoutMs: 1.5 }) }).toThrow(/startTimeoutMs/u)
  })

  it('fails the plugin load instead of waiting for the first start', () => {
    expect(() => { apply(new Context(), { tunnel: { urlPattern: '[' } }) }).toThrow(
      'remote-access: tunnel urlPattern "[" is not a valid regular expression',
    )
  })
})
