/**
 * Name linking between provider model ids and benchmark catalog entries.
 * Providers, OpenRouter, and Artificial Analysis spell one model differently,
 * so both sides are reduced to a sorted token key. A key shared by two
 * creators stays unlinked unless the request names one of them.
 * @module @eddym06/traceagent-api-model-benchmarks/match
 */

const EFFORT_WORDS = ['minimal', 'low', 'medium', 'high', 'xhigh', 'max']
const ROUTE_SUFFIX = /:(free|batch|thinking|online|nitro|floor|extended|latest)\b/g
const DATE_TOKEN = /^(\d{4}|\d{6}|\d{8})$/

/**
 * Read the reasoning level a benchmark entry names in parentheses.
 * @param name - catalog display name, such as `Model (High)`.
 * @returns the level name, `none`, `reasoning`, or `default` when unstated.
 */
export function effortOf(name: string): string {
  const parts = [...name.matchAll(/\(([^)]*)\)/g)].flatMap(group => (group[1] ?? '').toLowerCase().split(','))
  for (const part of parts) {
    const word = part.trim().replace(/\s+effort$/, '')
    if (EFFORT_WORDS.includes(word)) return word
    if (word === 'non-reasoning') return 'none'
  }
  return parts.some(part => part.trim() === 'reasoning') ? 'reasoning' : 'default'
}

/**
 * Reduce one model name or id to its comparison key.
 * @param value - display name, catalog slug, or provider model id without its vendor prefix.
 * @param dropDates - whether release-date tokens are ignored.
 * @returns the sorted token key; empty when nothing identifying remains.
 */
export function nameKey(value: string, dropDates = false): string {
  const text = value.toLowerCase()
    .replace(ROUTE_SUFFIX, '')
    .replace(/\([^)]*\)/g, ' ')
    .replace(/\+/g, ' plus ')
    .replace(/(\d{4})-(\d{2})-(\d{2})/g, '$1$2$3')
    .replace(/(\d)\.(\d)/g, '$1p$2')
  const split = text.split(/[^a-z0-9]+/).filter(Boolean).flatMap((token) => {
    const parts = /^([a-z]{2,})(\d.*)$/.exec(token)
    return parts === null ? [token] : [parts[1] ?? '', parts[2] ?? '']
  })
  const tokens: string[] = []
  for (let index = 0; index < split.length; index += 1) {
    const token = split[index] ?? ''
    const next = split[index + 1]
    if (/^\d{1,2}$/.test(token) && next !== undefined && /^\d{1,2}$/.test(next)) {
      tokens.push(`${token}p${next}`)
      index += 1
    } else if (token !== 'instruct' && !(dropDates && DATE_TOKEN.test(token))) {
      tokens.push(token)
    }
  }
  return tokens.sort().join(' ')
}

/**
 * Candidate spellings of one requested model, most specific first.
 * @param model - provider-owned model id, possibly `vendor/name:route`.
 * @param name - display name, possibly `Vendor: Name (route)`.
 * @returns the spellings to key.
 */
export function spellings(model: string, name: string): string[] {
  const tail = model.slice(model.lastIndexOf('/') + 1)
  return [...new Set([name.replace(/^[^:/]{2,30}:\s+/, ''), tail])]
}

/** One catalog entry as the linker sees it. */
export interface Linkable {
  readonly creator: string
  /** Every spelling the entry goes by. */
  readonly names: readonly string[]
}

/** Keyed view of one catalog. */
export interface NameIndex<T extends Linkable> {
  readonly dated: ReadonlyMap<string, readonly T[]>
  readonly undated: ReadonlyMap<string, readonly T[]>
}

function keyed<T extends Linkable>(rows: readonly T[], dropDates: boolean): Map<string, T[]> {
  const map = new Map<string, T[]>()
  for (const row of rows) {
    for (const key of new Set(row.names.map(name => nameKey(name, dropDates)))) {
      if (key === '') continue
      const bucket = map.get(key)
      if (bucket === undefined) map.set(key, [row])
      else bucket.push(row)
    }
  }
  return map
}

/**
 * Index one catalog for linking.
 * @param rows - catalog entries.
 * @returns the dated and date-insensitive views.
 */
export function indexNames<T extends Linkable>(rows: readonly T[]): NameIndex<T> {
  return { dated: keyed(rows, false), undated: keyed(rows, true) }
}

const squash = (value: string): string => value.toLowerCase().replace(/[^a-z0-9]/g, '')

function oneCreator<T extends Linkable>(rows: readonly T[], hints: readonly string[]): readonly T[] {
  const creators = [...new Set(rows.map(row => squash(row.creator)))]
  if (creators.length <= 1) return rows
  const wanted = creators.find(creator => hints.some(hint => hint !== '' && (creator.startsWith(hint) || hint.startsWith(creator))))
  return wanted === undefined ? [] : rows.filter(row => squash(row.creator) === wanted)
}

/**
 * Find the catalog entries one provider model refers to.
 * @param index - keyed catalog.
 * @param provider - provider route id, used only to separate creators.
 * @param model - provider-owned model id.
 * @param name - advertised display name.
 * @returns the entries and how strict the link was, or undefined when none or ambiguous.
 */
export function linkModel<T extends Linkable>(
  index: NameIndex<T>, provider: string, model: string, name: string,
): { rows: readonly T[]; match: 'name' | 'undated' } | undefined {
  const vendor = model.includes('/') ? model.slice(0, model.indexOf('/')) : ''
  const hints = [squash(vendor), squash(provider)]
  for (const [map, match] of [[index.dated, 'name'], [index.undated, 'undated']] as const) {
    for (const spelling of spellings(model, name)) {
      const found = map.get(nameKey(spelling, match === 'undated'))
      if (found === undefined) continue
      const rows = oneCreator(found, hints)
      if (rows.length > 0) return { rows, match }
    }
  }
  return undefined
}
