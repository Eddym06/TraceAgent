import type { TaManifest } from './types.ts'
/** The package.json fields that carry the TA author namespace. */
export interface TaNamespaceCarrier {
  /** Current namespace, read first. */
  ta?: TaManifest
  /** Legacy namespace, read only when `ta` is absent. */
  dsh?: TaManifest
}
/** Resolve the TA author namespace of a parsed package.json.
 * @param manifest - The parsed package.json object.
 * @returns `manifest.ta` when present, otherwise the legacy `manifest.dsh`, otherwise `undefined`.
 */
export declare function resolveTaNamespace(manifest: TaNamespaceCarrier): TaManifest | undefined
//# sourceMappingURL=namespace.d.ts.map
