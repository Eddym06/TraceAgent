/**
 * The common-namespace dictionary pair. en is the source of truth for the
 * key set; es is checked complete against it — a missing or extra es key is a
 * compile error.
 */
export { en, type CommonKey } from './en.ts'
export { es } from './es.ts'
