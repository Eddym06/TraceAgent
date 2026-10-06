/**
 * The Material Icon Theme glyphs now live in the shared primitives, so the chat's file chips draw the same icons the
 * file tree does. This module keeps the tree's own import path working.
 */
export {
  ensureMaterialIconMap, FALLBACK_MATERIAL_MAP, getMaterialIconMap, MATERIAL_ICON_BASE, MaterialFileIcon,
  primeMaterialIconMap, resolveMaterialIcon, subscribeMaterialIconMap, useIsDarkTheme,
} from '@eddym06/traceagent-client-ui-primitives'
export type { MaterialFileIconProps, MaterialIconMap, MaterialIconQuery } from '@eddym06/traceagent-client-ui-primitives'
