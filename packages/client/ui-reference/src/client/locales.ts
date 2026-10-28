/** `reference` namespace dictionaries for the unified `@` source. */

import type {} from '@eddym06/traceagent-client-ui-slots'

/** Dictionary namespace owned by this plugin. */
export const NS = 'reference'

/** The reference namespace key union. */
export type ReferenceKey = keyof typeof en

declare module '@eddym06/traceagent-client-ui-slots' {
  interface LocaleNamespaceMap {
    /** The unified `@` reference menu's copy. */
    reference: ReferenceKey
  }
}

/**
 * English dictionary (the key-set source of truth). The `time.*` bucket words are this namespace's own copy of the
 * session-row vocabulary: locale-owned copy keeps the words per plugin, while the bucketing they name is the one shared
 * {@link relativeTime} in ui-primitives. /
 */
export const en = {
  'section.files': 'Files & folders',
  'section.sessions': 'Sessions',
  'candidate.noCwd': '(no cwd)',
  'crumb.root': 'Workspace',
  'time.now': 'now',
  'time.minutes': '{n}min',
  'time.hours': '{n}h',
  'time.days': '{n}d',
  'time.months': '{n}mo',
  'time.years': '{n}y',
} satisfies Record<string, string>

/** Spanish dictionary, checked complete against the English key set. */
export const es: Record<keyof typeof en, string> = {
  'section.files': 'Archivos y carpetas',
  'section.sessions': 'Sesiones',
  'candidate.noCwd': '(sin directorio de trabajo)',
  'crumb.root': 'Espacio de trabajo',
  'time.now': 'ahora',
  'time.minutes': '{n} min',
  'time.hours': '{n} h',
  'time.days': '{n} d',
  'time.months': '{n} me',
  'time.years': '{n} a',
}
