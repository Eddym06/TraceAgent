/** Public type-only surface for JSON-safe wire values. */
export type JsonValue = null | boolean | number | string | JsonValue[] | { [key: string]: JsonValue }
