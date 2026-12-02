/** Resolve the TA author namespace of a parsed package.json.
 *
 * The `ta` key is authoritative. The legacy `dsh` key is read only when `ta` is absent, so package.json files
 * written before the rename keep resolving. This is the only place that reads the legacy key.
 * @param manifest - The parsed package.json object.
 * @returns `manifest.ta` when present, otherwise `manifest.dsh`, otherwise `undefined`.
 */
export function resolveTaNamespace<T>(manifest: { ta?: T; dsh?: T }): T | undefined {
  return manifest.ta ?? manifest.dsh
}
