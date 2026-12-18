/**
 * `node:net` for the worker. Nothing accepts or dials a socket here: the fake
 * HTTP server never emits `upgrade`, so only the address predicates, a working
 * BlockList, and a constructible-but-loud Socket are reachable.
 */

const IPV4 = /^(\d{1,3}\.){3}\d{1,3}$/
const IPV6 = /^[0-9a-f:.]+$/i

/** Constructible placeholder: the WebSocket upgrade path never runs in the worker. */
export class Socket {
  /**
   * Sockets are never written to; reaching this means an upgrade path activated.
   * @returns Never — it throws naming the unavailable member.
   */
  write(): never {
    throw new Error('web-preview: node:net Socket.write is not available in the worker host')
  }

  /**
   * Counterpart of {@link write}.
   * @returns Never — it throws naming the unavailable member.
   */
  end(): never {
    throw new Error('web-preview: node:net Socket.end is not available in the worker host')
  }

  /** Teardown is accepted so disposal paths stay quiet. */
  destroy(): void {
    // No resource was ever held.
  }
}

/**
 * Whether a string is an IPv4 literal.
 * @param value - candidate.
 * @returns true for dotted-quad literals.
 */
export function isIPv4(value: string): boolean {
  return IPV4.test(value) && value.split('.').every(part => Number(part) <= 255)
}

/**
 * Whether a string is an IPv6 literal.
 * @param value - candidate.
 * @returns true for colon-hex literals, an embedded dotted quad included.
 */
export function isIPv6(value: string): boolean {
  return value.includes(':') && IPV6.test(value) && toBigInt(value, 'ipv6') !== undefined
}

/**
 * IP family of a literal.
 * @param value - candidate.
 * @returns 4, 6, or 0 when it is not an IP literal.
 */
export function isIP(value: string): number {
  if (isIPv4(value)) return 4
  if (isIPv6(value)) return 6
  return 0
}

type Family = 'ipv4' | 'ipv6'

/**
 * Parse an IP literal into its integer value.
 * @param address - IPv4 dotted-quad or IPv6 colon-hex literal.
 * @param family - the family the caller names.
 * @returns the address as a bigint, or undefined when it is not a literal of that family.
 */
function toBigInt(address: string, family: Family): bigint | undefined {
  if (family === 'ipv4') {
    if (!isIPv4(address)) return undefined
    return address.split('.').reduce((acc, part) => (acc << 8n) | BigInt(Number(part)), 0n)
  }
  if (!address.includes(':') || !IPV6.test(address)) return undefined
  let text = address.toLowerCase()
  // An embedded dotted quad fills the last two groups.
  const quad = /(\d+\.\d+\.\d+\.\d+)$/.exec(text)
  const dotted = quad?.[1]
  if (quad && dotted !== undefined) {
    const value = toBigInt(dotted, 'ipv4')
    if (value === undefined) return undefined
    text = `${text.slice(0, quad.index)}${(value >> 16n).toString(16)}:${(value & 0xffffn).toString(16)}`
  }
  const halves = text.split('::')
  if (halves.length > 2) return undefined
  const [first = '', second = ''] = halves
  const head = first === '' ? [] : first.split(':')
  const tail = halves.length === 2 && second !== '' ? second.split(':') : []
  const missing = 8 - head.length - tail.length
  if (halves.length === 1 ? missing !== 0 : missing < 1) return undefined
  const groups = [...head, ...Array<string>(halves.length === 2 ? missing : 0).fill('0'), ...tail]
  let value = 0n
  for (const group of groups) {
    if (!/^[0-9a-f]{1,4}$/.test(group)) return undefined
    value = (value << 16n) | BigInt(Number.parseInt(group, 16))
  }
  return value
}

/** One blocked range, inclusive at both ends. */
interface Rule {
  readonly family: Family
  readonly start: bigint
  readonly end: bigint
}

/**
 * Address rules over plain integers, with Node's `addAddress`, `addRange`,
 * `addSubnet` and `check`. A rule matches only addresses of its own family.
 */
export class BlockList {
  readonly #rules: Rule[] = []

  /**
   * Block one address.
   * @param address - the literal.
   * @param family - its family, 'ipv4' by default.
   */
  addAddress(address: string, family: Family = 'ipv4'): void {
    this.addRange(address, address, family)
  }

  /**
   * Block an inclusive range.
   * @param start - first address.
   * @param end - last address.
   * @param family - their family, 'ipv4' by default.
   */
  addRange(start: string, end: string, family: Family = 'ipv4'): void {
    const from = toBigInt(start, family)
    const to = toBigInt(end, family)
    if (from === undefined || to === undefined || from > to) throw new TypeError(`Invalid ${family} range: ${start} - ${end}`)
    this.#rules.push({ family, start: from, end: to })
  }

  /**
   * Block a subnet given as network address and prefix length.
   * @param network - the network address.
   * @param prefix - the prefix length.
   * @param family - its family, 'ipv4' by default.
   */
  addSubnet(network: string, prefix: number, family: Family = 'ipv4'): void {
    const bits = family === 'ipv4' ? 32n : 128n
    const base = toBigInt(network, family)
    if (base === undefined || !Number.isInteger(prefix) || prefix < 0 || BigInt(prefix) > bits) {
      throw new TypeError(`Invalid ${family} subnet: ${network}/${String(prefix)}`)
    }
    const hostBits = bits - BigInt(prefix)
    const start = (base >> hostBits) << hostBits
    this.#rules.push({ family, start, end: start + (1n << hostBits) - 1n })
  }

  /**
   * Whether an address falls in any rule of its family.
   * @param address - the literal.
   * @param family - its family, 'ipv4' by default.
   * @returns true when a rule matches; false for a non-literal.
   */
  check(address: string, family: Family = 'ipv4'): boolean {
    const value = toBigInt(address, family)
    if (value === undefined) return false
    return this.#rules.some(rule => rule.family === family && value >= rule.start && value <= rule.end)
  }
}

/**
 * TCP listening is the fake HTTP server's business; a bare net server is unreachable.
 * @returns Never — it throws naming the unavailable member.
 */
export function createServer(): never {
  throw new Error('web-preview: node:net.createServer is not available in the worker host')
}

/**
 * Outbound connections have no carrier in a worker.
 * @returns Never — it throws naming the unavailable member.
 */
export function connect(): never {
  throw new Error('web-preview: node:net.connect is not available in the worker host')
}

/** CommonJS interop marker: the worker loader hands `default` to default imports (see ./builtins.ts). */
export const __esModule = true

/**
 * The `node:net` declarations this module stands in for. `Socket` keeps this
 * module's own class: Node declares it as a duplex stream, and a placeholder
 * that holds no connection has no stream state to expose.
 */
type NodeFace = Partial<Omit<typeof import('node:net'), 'Socket' | 'BlockList'>> & Record<'Socket' | 'BlockList', unknown>

/** CommonJS default export: the members `require()` hands a caller of this module. */
export default { Socket, BlockList, isIP, isIPv4, isIPv6, createServer, connect } satisfies NodeFace
