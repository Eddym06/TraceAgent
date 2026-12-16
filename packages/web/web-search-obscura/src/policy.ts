/**
 * The destination policy for pages Obscura is asked to read: the same rules as
 * `web-fetch-http` (http/https only, no embedded credentials, bounded length, public
 * unicast addresses only), enforced before Obscura is contacted. Obscura additionally
 * refuses private addresses on its own, which is the second layer; because the browser
 * resolves names itself, the address cannot be pinned the way `web-fetch-http` pins it,
 * so this check narrows the window rather than closing it.
 * @module @eddym06/traceagent-web-search-obscura/policy
 */

import { lookup } from 'node:dns/promises'
import { BlockList, isIP } from 'node:net'
import { WebError } from '@eddym06/traceagent-web'

/** Same bound as `web-fetch-http`. */
export const MAX_URL_LENGTH = 2048

const NON_PUBLIC = new BlockList()
for (const [net, prefix] of [
  ['0.0.0.0', 8], ['10.0.0.0', 8], ['100.64.0.0', 10], ['127.0.0.0', 8], ['169.254.0.0', 16],
  ['172.16.0.0', 12], ['192.0.0.0', 24], ['192.0.2.0', 24], ['192.168.0.0', 16], ['198.18.0.0', 15],
  ['198.51.100.0', 24], ['203.0.113.0', 24], ['224.0.0.0', 4], ['240.0.0.0', 4],
] as const) NON_PUBLIC.addSubnet(net, prefix, 'ipv4')
for (const [net, prefix] of [
  ['::', 128], ['::1', 128], ['fc00::', 7], ['fe80::', 10], ['ff00::', 8], ['2001:db8::', 32],
  ['64:ff9b::', 96], ['64:ff9b:1::', 48], ['2002::', 16], ['2001::', 32],
] as const) NON_PUBLIC.addSubnet(net, prefix, 'ipv6')

/**
 * True only for a globally routable unicast address (IPv4-mapped IPv6 judged by its IPv4).
 * @param address - IP address to check.
 * @returns whether the address is public.
 */
export function isPublicAddress(address: string): boolean {
  const bare = address.replace(/^\[|\]$/g, '')
  const family = isIP(bare)
  if (family === 0) return false
  const mapped = /^::ffff:(\d+\.\d+\.\d+\.\d+)$/i.exec(bare)
  if (mapped?.[1] !== undefined) return isPublicAddress(mapped[1])
  return !NON_PUBLIC.check(bare, family === 4 ? 'ipv4' : 'ipv6')
}

/**
 * Network-free half: parse and apply scheme/credential/length/host-name rules.
 * @param input - raw input to check.
 * @returns the parsed URL.
 */
export function parsePageUrl(input: string): URL {
  if (input.length > MAX_URL_LENGTH) {
    throw new WebError(`URL exceeds the maximum length of ${String(MAX_URL_LENGTH)}`, 'WEB_INVALID_URL')
  }
  let url: URL
  try {
    url = new URL(input)
  } catch (error: unknown) {
    throw new WebError(`invalid URL: ${input}`, 'WEB_INVALID_URL', { cause: error })
  }
  if (url.protocol !== 'http:' && url.protocol !== 'https:') {
    throw new WebError(`unsupported URL scheme "${url.protocol}" (only http and https are allowed)`, 'WEB_INVALID_URL')
  }
  if (url.username.length > 0 || url.password.length > 0) {
    throw new WebError('credentials in URLs are not allowed', 'WEB_BLOCKED_URL')
  }
  const host = url.hostname.toLowerCase().replace(/\.$/, '')
  if (host === 'localhost' || host.endsWith('.localhost') || host.endsWith('.local') || host.endsWith('.internal')) {
    throw new WebError(`URL hostname "${url.hostname}" is not a public host`, 'WEB_BLOCKED_URL')
  }
  if (isIP(host.replace(/^\[|\]$/g, '')) !== 0 && !isPublicAddress(host)) {
    throw new WebError(`URL address "${url.hostname}" is not a public address`, 'WEB_BLOCKED_URL')
  }
  return url
}

/** Resolver seam for tests. */
export type Resolver = (hostname: string) => Promise<readonly { address: string }[]>

const systemResolver: Resolver = hostname => lookup(hostname, { all: true, order: 'verbatim' })

/**
 * Full pre-navigation check: {@link parsePageUrl} plus a DNS answer set in which every address must be public.
 * @returns the parsed URL.
 * @throws {@link WebError} `WEB_INVALID_URL` / `WEB_BLOCKED_URL`.
 * @param input - raw input to check.
 * @param resolve - resolver used to look up the host address.
 */
export async function assertPublicPageUrl(input: string, resolve: Resolver = systemResolver): Promise<URL> {
  const url = parsePageUrl(input)
  const host = url.hostname.replace(/^\[|\]$/g, '')
  if (isIP(host) !== 0) return url
  let answers: readonly { address: string }[]
  try {
    answers = await resolve(host)
  } catch (error: unknown) {
    throw new WebError(`could not resolve "${host}"`, 'WEB_PROVIDER_ERROR', { cause: error })
  }
  if (answers.length === 0) throw new WebError(`hostname "${host}" resolved to no addresses`, 'WEB_PROVIDER_ERROR')
  for (const answer of answers) {
    if (!isPublicAddress(answer.address)) {
      throw new WebError(`URL hostname "${host}" resolves to a non-public IP address`, 'WEB_BLOCKED_URL')
    }
  }
  return url
}
