import type { EntryOptions } from '@eddym06/cordis-plugin-loader'
import type { PatchOptions } from '@eddym06/cordis-plugin-include'

/** Resolve a legacy Cordis id to its preferred TraceAgent spelling.
 * @param id - A configured plugin id.
 * @returns The `ta-` spelling for ids beginning with `dsh-`, otherwise `id`.
 */
export function taCordisId(id: string): string {
  return id.startsWith('dsh-') ? `ta-${id.slice('dsh-'.length)}` : id
}

/** Normalize legacy ids in patch selectors and inserted entries before composition.
 * @param patches - The profile patch layers to normalize in place.
 * @returns The same patch layers with legacy ids rewritten.
 */
export function normalizeCordisPatchAliases(patches: PatchOptions[]): PatchOptions[] {
  for (const patch of patches) {
    if (typeof patch.id === 'string') patch.id = taCordisId(patch.id)
    patch.insert?.forEach(normalizeEntry)
  }
  return patches
}

function normalizeEntry(entry: EntryOptions): void {
  if (typeof entry.id === 'string') entry.id = taCordisId(entry.id)
  if (entry.group && Array.isArray(entry.config)) entry.config.forEach(normalizeEntry)
}
