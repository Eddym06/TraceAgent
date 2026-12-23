/**
 * The compact presentation metadata that the audio tools attach to their results for a UI card: levels, the
 * timeline of segments, and the timed transcript. The model never reads it; it reads the text. Lists are already
 * bounded by `maxEvents` and `maxTranscriptChars`, so this adds no limit of its own.
 * @module
 */

/** A JSON value, as the tool registry stores presentation metadata. */
export type JsonValue = null | boolean | number | string | JsonValue[] | { [key: string]: JsonValue }

type Json = Record<string, unknown>

const isObject = (value: unknown): value is Json => typeof value === 'object' && value !== null && !Array.isArray(value)
const num = (value: unknown): number | null => typeof value === 'number' ? value : null

function levelsOf(metrics: unknown): JsonValue | undefined {
  if (!isObject(metrics)) return undefined
  const clipping = isObject(metrics.clipping) ? metrics.clipping : {}
  const dominantHz = num(metrics.dominantHz)
  return {
    rmsDb: num(metrics.rmsDb),
    peakDb: num(metrics.peakDb),
    clippedSamples: num(clipping.samples) ?? 0,
    ...dominantHz === null ? {} : { dominantHz },
  }
}

function segmentsOf(events: unknown): JsonValue | undefined {
  if (!isObject(events) || !Array.isArray(events.events)) return undefined
  const items = events.events.filter(isObject).map((event) => {
    const frequencyHz = num(event.frequencyHz)
    return {
      startMs: num(event.startMs) ?? 0,
      endMs: num(event.endMs) ?? 0,
      kind: typeof event.kind === 'string' ? event.kind : 'sound',
      ...frequencyHz === null ? {} : { frequencyHz },
    }
  })
  return { items, total: num(events.total) ?? items.length }
}

function transcriptOf(transcript: unknown): JsonValue | undefined {
  if (!isObject(transcript) || !Array.isArray(transcript.segments)) return undefined
  const items = transcript.segments.filter(isObject).map(segment => ({
    startMs: num(segment.startMs) ?? 0,
    endMs: num(segment.endMs) ?? 0,
    text: typeof segment.text === 'string' ? segment.text : '',
  }))
  return {
    items,
    truncated: transcript.truncated === true,
    ...typeof transcript.language === 'string' ? { language: transcript.language } : {},
  }
}

function analysedMs(result: Json): number | null {
  return isObject(result.metadata) ? num(result.metadata.analysedMs) : null
}

/**
 * Build the card metadata from one audio tool's structured result.
 * @param json - the tool value's `json` text: an inspection, an event list, a transcript, or a listen result.
 * @returns the card metadata, or `null` when the text is not a result this builder knows.
 */
export function audioCardMeta(json: string): JsonValue {
  let result: unknown
  try {
    result = JSON.parse(json)
  } catch {
    return null
  }
  if (!isObject(result)) return null
  if (typeof result.url === 'string') {
    const transcript = transcriptOf(result.transcript)
    return {
      source: result.url,
      durationMs: num(result.durationMs) ?? 0,
      levels: levelsOf(isObject(result.inspection) ? result.inspection.metrics : undefined) ?? null,
      segments: segmentsOf(result.events) ?? null,
      ...transcript === undefined ? {} : { transcript },
    }
  }
  if (Array.isArray(result.segments)) {
    const transcript = transcriptOf(result) as { items: { endMs: number }[] }
    return { durationMs: transcript.items.at(-1)?.endMs ?? 0, transcript }
  }
  const durationMs = analysedMs(result)
  if (durationMs === null) return null
  const levels = levelsOf(result.metrics)
  if (levels !== undefined) return { durationMs, levels }
  const segments = segmentsOf(result)
  return segments === undefined ? null : { durationMs, segments }
}
